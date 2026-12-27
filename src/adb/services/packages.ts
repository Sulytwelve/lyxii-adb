import { AdbAppError } from '../errors';
import { blobToReadableStream } from './files';
import {
  parseDumpsysPackage,
  parsePackageList,
  parsePackagePaths,
} from '../parsers';
import {
  assertValidPackageName,
  assertValidUserId,
  buildShellCommand,
  isValidPackageName,
} from '../shell-escape';
import type {
  DeviceClient,
  PackageInstallState,
  PackageMetadata,
  ShellResult,
} from '../types';

// A refused query is not an empty package list. Some ROMs print errors on
// stdout and even return zero; never infer removal from those responses.
function checkedList(result: ShellResult): Set<string> {
  if ((result.exitCode !== null && result.exitCode !== 0) || result.stderr.trim() ||
      result.stdout.split(/\r?\n/).some(line => line.trim() && !/^package:[\w.]+$/.test(line.trim()))) {
    throw new AdbAppError('COMMAND_FAILED', 'Cannot verify package state for this Android user.');
  }
  return parsePackageList(result.stdout);
}

function checkInventory(known: Set<string>, installed: Set<string>, disabled: Set<string>) {
  if ([...installed].some(pkg => !known.has(pkg)) || [...disabled].some(pkg => !installed.has(pkg))) {
    throw new AdbAppError('COMMAND_FAILED', 'Package state changed during the query. Refresh and retry.');
  }
}

export interface PackageInventoryEntry {
  packageName: string;
  isSystem: boolean;
  state: PackageInstallState;
}

export interface PackageInventory {
  userId: number;
  entries: PackageInventoryEntry[];
  byName: Map<string, PackageInventoryEntry>;
}

/**
 * Queries package state strictly for the specified Android user ID.
 */
export async function listPackageInventory(
  client: DeviceClient,
  userId: number,
): Promise<PackageInventory> {
  const uid = assertValidUserId(userId);
  const uidStr = String(uid);

  const [allKnownRes, installedRes, systemAllRes, disabledRes] = await Promise.all([
    client.exec(['pm', 'list', 'packages', '-u', '--user', uidStr]),
    client.exec(['pm', 'list', 'packages', '--user', uidStr]),
    client.exec(['pm', 'list', 'packages', '-s', '-u', '--user', uidStr]),
    client.exec(['pm', 'list', 'packages', '-d', '--user', uidStr]),
  ]);

  const allKnown = checkedList(allKnownRes);
  const installed = checkedList(installedRes);
  const systemSet = checkedList(systemAllRes);
  const disabledSet = checkedList(disabledRes);

  checkInventory(allKnown, installed, disabledSet);
  if (!installed.size || !systemSet.size || [...systemSet].some(pkg => !allKnown.has(pkg))) {
    throw new AdbAppError('COMMAND_FAILED', 'Incomplete package inventory. Check Android user access.');
  }
  const entries: PackageInventoryEntry[] = [];
  const byName = new Map<string, PackageInventoryEntry>();

  const sortedNames = Array.from(allKnown).sort((a, b) => a.localeCompare(b));
  for (const pkg of sortedNames) {
    if (!isValidPackageName(pkg)) continue;
    const isSystem = systemSet.has(pkg);
    let state: PackageInstallState;
    if (disabledSet.has(pkg)) {
      state = 'disabled';
    } else if (installed.has(pkg)) {
      state = 'installed';
    } else {
      state = 'uninstalled_for_user';
    }
    const item: PackageInventoryEntry = { packageName: pkg, isSystem, state };
    entries.push(item);
    byName.set(pkg, item);
  }

  return { userId: uid, entries, byName };
}

export async function inspectSinglePackage(
  client: DeviceClient,
  packageName: string,
  userId: number,
): Promise<PackageMetadata> {
  const pkg = assertValidPackageName(packageName);
  const uid = assertValidUserId(userId);
  const uidStr = String(uid);

  const [pathRes, dumpRes, installedRes, disabledRes, allRes] = await Promise.all([
    client.exec(['pm', 'path', '--user', uidStr, pkg]),
    client.exec(['dumpsys', 'package', pkg]),
    client.exec(['pm', 'list', 'packages', '--user', uidStr, pkg]),
    client.exec(['pm', 'list', 'packages', '-d', '--user', uidStr, pkg]),
    client.exec(['pm', 'list', 'packages', '-u', '--user', uidStr, pkg]),
  ]);

  const apkPaths = pathRes.exitCode ? [] : parsePackagePaths(pathRes.stdout);
  const dump = parseDumpsysPackage(dumpRes.stdout);

  const installedSet = checkedList(installedRes);
  const disabledSet = checkedList(disabledRes);
  const allSet = checkedList(allRes);
  checkInventory(allSet, installedSet, disabledSet);

  let state: PackageInstallState = 'not_installed';
  if (disabledSet.has(pkg)) {
    state = 'disabled';
  } else if (installedSet.has(pkg)) {
    state = 'installed';
  } else if (allSet.has(pkg)) {
    state = 'uninstalled_for_user';
  }

  return {
    packageName: pkg,
    isSystem: dump.isSystemFlag,
    state,
    versionName: dump.versionName,
    versionCode: dump.versionCode,
    apkPaths: installedSet.has(pkg) ? apkPaths : [],
    codePath: dump.codePath,
    nativeLibraryDir: dump.nativeLibraryDir,
    primaryCpuAbi: dump.primaryCpuAbi,
  };
}

export type PackageActionKind =
  | 'uninstall_user'
  | 'disable_user'
  | 'enable_user'
  | 'restore_existing';

export function buildPackageActionArgv(
  action: PackageActionKind,
  packageName: string,
  userId: number,
): readonly string[] {
  const pkg = assertValidPackageName(packageName);
  const uidStr = String(assertValidUserId(userId));

  switch (action) {
    case 'uninstall_user':
      return ['pm', 'uninstall', '--user', uidStr, pkg];
    case 'disable_user':
      return ['pm', 'disable-user', '--user', uidStr, pkg];
    case 'enable_user':
      return ['pm', 'enable', '--user', uidStr, pkg];
    case 'restore_existing':
      return ['cmd', 'package', 'install-existing', '--user', uidStr, pkg];
  }
}

export function previewPackageActionCommand(
  action: PackageActionKind,
  packageName: string,
  userId: number,
): string {
  return `adb shell ${buildShellCommand(buildPackageActionArgv(action, packageName, userId))}`;
}

export interface VerifiedPackageActionResult {
  action: PackageActionKind;
  packageName: string;
  userId: number;
  commandPreview: string;
  shellResult: ShellResult;
  stateBefore: PackageInstallState;
  stateAfter: PackageInstallState;
  verifiedSuccess: boolean;
}

async function queryExactPackageStateForUser(
  client: DeviceClient,
  packageName: string,
  userId: number,
): Promise<PackageInstallState> {
  const pkg = assertValidPackageName(packageName);
  const uidStr = String(assertValidUserId(userId));
  const [installedRes, disabledRes, allRes] = await Promise.all([
    client.exec(['pm', 'list', 'packages', '--user', uidStr, pkg]),
    client.exec(['pm', 'list', 'packages', '-d', '--user', uidStr, pkg]),
    client.exec(['pm', 'list', 'packages', '-u', '--user', uidStr, pkg]),
  ]);

  const known = checkedList(allRes);
  const installed = checkedList(installedRes);
  const disabled = checkedList(disabledRes);
  checkInventory(known, installed, disabled);
  if (disabled.has(pkg)) return 'disabled';
  if (installed.has(pkg)) return 'installed';
  if (known.has(pkg)) return 'uninstalled_for_user';
  return 'not_installed';
}

function isExpectedStateAfterAction(
  action: PackageActionKind,
  stateAfter: PackageInstallState,
): boolean {
  switch (action) {
    case 'uninstall_user':
      return stateAfter === 'uninstalled_for_user' || stateAfter === 'not_installed';
    case 'disable_user':
      return stateAfter === 'disabled';
    case 'enable_user':
      return stateAfter === 'installed';
    case 'restore_existing':
      return stateAfter === 'installed' || stateAfter === 'disabled';
  }
}

/**
 * Executes a standard ADB package management action for a specific user and
 * re-queries actual package state afterward to verify true completion.
 */
export async function executeVerifiedPackageAction(
  client: DeviceClient,
  action: PackageActionKind,
  packageName: string,
  userId: number,
): Promise<VerifiedPackageActionResult> {
  const argv = buildPackageActionArgv(action, packageName, userId);
  const stateBefore = await queryExactPackageStateForUser(client, packageName, userId);
  const allowed = action === 'restore_existing' ? stateBefore === 'uninstalled_for_user'
    : action === 'enable_user' ? stateBefore === 'disabled'
    : action === 'disable_user' ? stateBefore === 'installed'
    : stateBefore === 'installed' || stateBefore === 'disabled';
  if (!allowed) {
    throw new AdbAppError('COMMAND_FAILED', 'Package state changed. Refresh before confirming again.');
  }
  if (action === 'restore_existing') {
    const system = checkedList(await client.exec([
      'pm', 'list', 'packages', '-s', '-u', '--user', String(userId), packageName,
    ]));
    if (!system.has(packageName)) {
      throw new AdbAppError('COMMAND_FAILED', 'Cannot confirm a restorable system package.');
    }
  }
  const shellResult = await client.exec(argv);
  const stateAfter = await queryExactPackageStateForUser(client, packageName, userId);
  // A broken shell may return blank output even with a successful exit code.
  // Verify absence against a populated inventory before reporting removal.
  if (action === 'uninstall_user' && stateAfter === 'not_installed') {
    const inventory = await listPackageInventory(client, userId);
    if (inventory.byName.has(packageName)) {
      throw new AdbAppError('COMMAND_FAILED', 'Package removal could not be confirmed.');
    }
  }
  const verifiedSuccess = (shellResult.exitCode === 0 || shellResult.exitCode === null)
    && !shellResult.stderr.trim() && !/failure|error|exception|denied/i.test(shellResult.stdout)
    && (action !== 'uninstall_user' || /^Success\s*$/m.test(shellResult.stdout))
    && isExpectedStateAfterAction(action, stateAfter);

  return {
    action,
    packageName,
    userId,
    commandPreview: `adb shell ${buildShellCommand(argv)}`,
    shellResult,
    stateBefore,
    stateAfter,
    verifiedSuccess,
  };
}

export interface ApkInstallProgress {
  stage: 'creating' | 'streaming' | 'committing';
  fileIndex: number;
  totalFiles: number;
  currentFileName: string;
  transferredBytes: number;
  totalBytes: number;
}

/**
 * Streams one or multiple APK files (Split APK supported) to `pm install-create / install-write / install-commit`.
 */
export async function installApkFiles(
  client: DeviceClient,
  files: readonly File[],
  options: {
    userId: number;
    allowDowngrade?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: ApkInstallProgress) => void;
  },
): Promise<{ sessionId: string; output: string }> {
  if (files.length === 0) {
    throw new AdbAppError('INVALID_ARGUMENT', 'Select at least one APK file to install.');
  }

  for (const file of files) {
    if (!file.size || !file.name.toLowerCase().endsWith('.apk')) {
      throw new AdbAppError(
        'INVALID_ARGUMENT',
        `Unsupported file "${file.name}". Only .apk files (single or split APKs) can be streamed to pm install-create.`,
      );
    }
  }

  const uid = assertValidUserId(options.userId);
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

  options.onProgress?.({
    stage: 'creating',
    fileIndex: 0,
    totalFiles: files.length,
    currentFileName: files[0]?.name ?? '',
    transferredBytes: 0,
    totalBytes,
  });

  const createArgv = ['pm', 'install-create', '--user', String(uid), '-S', String(totalBytes)];
  if (options.allowDowngrade) {
    createArgv.push('-d');
  }

  options.signal?.throwIfAborted();
  // Finish creating the session even if cancelled during this short call,
  // otherwise there is no session id with which to abandon it.
  const createRes = await client.exec(createArgv);
  const sessionId = createRes.stdout.trim().match(/^Success: created install session \[(\d+)\]$/)?.[1];
  if (createRes.exitCode || !sessionId) {
    throw new AdbAppError(
      'COMMAND_FAILED',
      createRes.stderr.trim() || createRes.stdout.trim() || 'Failed to create install session.',
    );
  }

  let transferredBytes = 0;

  try {
    for (let i = 0; i < files.length; i += 1) {
      const file = files[i];
      if (!file) {
        continue;
      }
      if (options.signal?.aborted) {
        throw new AdbAppError('ABORTED', 'APK installation cancelled.');
      }

      const splitName = `split_${i}.apk`;
      const reader = blobToReadableStream(file).getReader();
      const countingStream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          if (value && value.byteLength > 0) {
            transferredBytes += value.byteLength;
            options.onProgress?.({
              stage: 'streaming',
              fileIndex: i,
              totalFiles: files.length,
              currentFileName: file.name,
              transferredBytes,
              totalBytes,
            });
            controller.enqueue(value);
          }
        },
        async cancel(reason) {
          await reader.cancel(reason);
        },
      });

      const writeRes = await client.execWithStdin(
        ['pm', 'install-write', '-S', String(file.size), sessionId, splitName, '-'],
        countingStream,
        { signal: options.signal },
      );

      const writeCombined = `${writeRes.stdout}\n${writeRes.stderr}`.trim();
      if (
        (writeRes.exitCode !== null && writeRes.exitCode !== 0) ||
        !/^Success(?:: streamed \d+ bytes)?$/i.test(writeCombined)
      ) {
        throw new AdbAppError(
          'COMMAND_FAILED',
          writeCombined || `Failed to stream ${file.name}.`,
        );
      }
    }

    options.signal?.throwIfAborted();
    options.onProgress?.({
      stage: 'committing',
      fileIndex: files.length,
      totalFiles: files.length,
      currentFileName: files[files.length - 1]?.name ?? '',
      transferredBytes: totalBytes,
      totalBytes,
    });

    // Commit is irreversible. Once dispatched, wait for its actual response.
    options.signal?.throwIfAborted();
    const commitRes = await client.exec(['pm', 'install-commit', sessionId]);
    const commitCombined = `${commitRes.stdout}\n${commitRes.stderr}`.trim();
    if (
      (commitRes.exitCode !== null && commitRes.exitCode !== 0) ||
      !/^Success$/i.test(commitCombined)
    ) {
      throw new AdbAppError(
        'COMMAND_FAILED',
        commitCombined || 'Package install commit failed.',
      );
    }

    return { sessionId, output: commitCombined };
  } catch (error) {
    try {
      await client.exec(['pm', 'install-abandon', sessionId]);
    } catch {
      // ignore abandon cleanup error
    }
    throw error;
  }
}
