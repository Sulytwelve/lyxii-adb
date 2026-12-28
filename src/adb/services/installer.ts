import {
  type AnalyzedApkEntry,
  type AnalyzedObbEntry,
  type AnalyzedPackageBundle,
  type DeviceInstallProfile,
} from '../archive/bundle-analyzer';
import { AdbAppError } from '../errors';
import {
  assertValidPackageName,
  assertValidUserId,
  buildShellCommand,
  joinDevicePath,
  validateEntryName,
} from '../shell-escape';
import type { DeviceClient, DeviceOverview } from '../types';
import { blobToReadableStream, checkDirectory, ensureDeviceDirectory } from './files';

export type ObbConflictAction = 'overwrite' | 'skip' | 'cancel';

export interface ObbConflictDecision {
  action: ObbConflictAction;
  applyToAll: boolean;
}

export type ObbConflictResolver = (info: {
  fileName: string;
  targetPath: string;
  remainingCount: number;
}) => Promise<ObbConflictDecision>;

export interface BundleInstallOptions {
  userId: number;
  selectedSplitIds: ReadonlySet<string>;
  replaceExisting?: boolean;
  allowDowngrade?: boolean;
  allowTestPackages?: boolean;
  bypassLowTargetSdkBlock?: boolean;
  installObbs?: boolean;
  resolveObbConflict?: ObbConflictResolver;
  signal?: AbortSignal;
  onProgress?: (progress: BundleInstallProgress) => void;
}

export interface BundleInstallProgress {
  stage: 'creating' | 'streaming_apk' | 'committing' | 'transferring_obb';
  currentIndex: number;
  totalItems: number;
  currentName: string;
  transferredBytes: number;
  totalBytes: number;
}

export interface ObbTransferSummary {
  attempted: boolean;
  total: number;
  written: number;
  skipped: number;
  cancelled: boolean;
  failedFile?: string;
  errorMessage?: string;
}

export interface BundleInstallResult {
  sessionId: string;
  packageName: string;
  apkCommitted: boolean;
  installedSplits: number;
  commitOutput: string;
  obbSummary: ObbTransferSummary;
}

export function canTransferBundleObbs(bundle: AnalyzedPackageBundle, userId: number): boolean {
  // ADB Sync sees system-user shared storage. Container metadata alone cannot authorize that write.
  return userId === 0 &&
    !bundle.hasBlockingError &&
    bundle.obbs.length > 0 &&
    bundle.splits.some((split) => split.role === 'base' && split.manifest?.packageName === bundle.packageName) &&
    bundle.obbs.every((obb) => obb.packageName === bundle.packageName);
}

export type InstallFailureReasonCode =
  | 'VERSION_DOWNGRADE'
  | 'UPDATE_INCOMPATIBLE'
  | 'NO_MATCHING_ABIS'
  | 'INSUFFICIENT_STORAGE'
  | 'DEPRECATED_SDK_VERSION'
  | 'OLDER_SDK'
  | 'MISSING_SPLIT'
  | 'USER_RESTRICTED'
  | 'TEST_ONLY'
  | 'INVALID_APK'
  | 'VERIFICATION_FAILURE'
  | 'ABORTED'
  | 'UNKNOWN';

export interface ParsedInstallFailure {
  code: InstallFailureReasonCode;
  rawCode: string | null;
  rawOutput: string;
}

export function parseInstallFailure(rawOutput: string): ParsedInstallFailure {
  const match = rawOutput.match(/\b(INSTALL_(?:FAILED|PARSE_FAILED)_[A-Z0-9_]+)\b/);
  const rawCode = match?.[1] ?? null;

  let code: InstallFailureReasonCode = 'UNKNOWN';
  if (rawCode) {
    if (rawCode.includes('VERSION_DOWNGRADE')) code = 'VERSION_DOWNGRADE';
    else if (rawCode.includes('UPDATE_INCOMPATIBLE')) code = 'UPDATE_INCOMPATIBLE';
    else if (rawCode.includes('NO_MATCHING_ABIS')) code = 'NO_MATCHING_ABIS';
    else if (rawCode.includes('INSUFFICIENT_STORAGE')) code = 'INSUFFICIENT_STORAGE';
    else if (rawCode.includes('DEPRECATED_SDK_VERSION')) code = 'DEPRECATED_SDK_VERSION';
    else if (rawCode.includes('OLDER_SDK')) code = 'OLDER_SDK';
    else if (rawCode.includes('MISSING_SPLIT')) code = 'MISSING_SPLIT';
    else if (rawCode.includes('USER_RESTRICTED')) code = 'USER_RESTRICTED';
    else if (rawCode.includes('TEST_ONLY')) code = 'TEST_ONLY';
    else if (rawCode.includes('VERIFICATION_FAILURE') || rawCode.includes('VERIFICATION_TIMEOUT')) {
      code = 'VERIFICATION_FAILURE';
    } else if (rawCode.includes('ABORTED')) code = 'ABORTED';
    else if (rawCode.includes('INVALID_APK') || rawCode.startsWith('INSTALL_PARSE_FAILED_')) {
      code = 'INVALID_APK';
    }
  }
  return { code, rawCode, rawOutput: rawOutput.trim() };
}

export function parseWmDensityOutput(output: string): number | null {
  const overrideMatch = output.match(/Override density:\s*(\d+)/i);
  if (overrideMatch?.[1]) {
    const v = Number.parseInt(overrideMatch[1], 10);
    if (Number.isFinite(v) && v > 0) return v;
  }
  const physicalMatch = output.match(/Physical density:\s*(\d+)/i);
  if (physicalMatch?.[1]) {
    const v = Number.parseInt(physicalMatch[1], 10);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return null;
}

export function parseLocalesList(rawValues: readonly (string | null | undefined)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawValues) {
    if (!raw) continue;
    const cleaned = raw.trim();
    if (!cleaned || cleaned === 'null') continue;
    for (const part of cleaned.split(',')) {
      const token = part.trim();
      if (!token || token === 'null') continue;
      const key = token.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(token);
      }
    }
  }
  return out;
}

async function safeExecStdout(client: DeviceClient, argv: readonly string[]): Promise<string | null> {
  try {
    const res = await client.exec(argv);
    return res.exitCode ? null : res.stdout;
  } catch {
    return null;
  }
}

async function safeProp(client: DeviceClient, key: string): Promise<string | null> {
  try {
    const val = (await client.getProp(key)).trim();
    return val.length > 0 ? val : null;
  } catch {
    return null;
  }
}

/**
 * Queries read-only device capabilities needed to select compatible Split APKs.
 */
export async function queryDeviceInstallProfile(
  client: DeviceClient,
  overview: DeviceOverview | null,
): Promise<DeviceInstallProfile> {
  const [wmDensityRaw, lcdDensityProp, systemLocalesRaw, persistLocaleProp, productLocaleProp] =
    await Promise.all([
      safeExecStdout(client, ['wm', 'density']),
      safeProp(client, 'ro.sf.lcd_density'),
      safeExecStdout(client, ['settings', 'get', 'system', 'system_locales']),
      safeProp(client, 'persist.sys.locale'),
      safeProp(client, 'ro.product.locale'),
    ]);

  let densityDpi = wmDensityRaw ? parseWmDensityOutput(wmDensityRaw) : null;
  if (densityDpi === null && lcdDensityProp) {
    const parsed = Number.parseInt(lcdDensityProp, 10);
    if (Number.isFinite(parsed) && parsed > 0) densityDpi = parsed;
  }

  let supportedAbis = overview?.supportedAbis ?? [];
  if (supportedAbis.length === 0) {
    const abiListProp = await safeProp(client, 'ro.product.cpu.abilist');
    const primaryAbi = await safeProp(client, 'ro.product.cpu.abi');
    supportedAbis = abiListProp
      ? abiListProp.split(',').map((s) => s.trim()).filter(Boolean)
      : primaryAbi
        ? [primaryAbi]
        : [];
  }

  let apiLevel = overview?.apiLevel ?? null;
  if (apiLevel === null) {
    const sdkRaw = await safeProp(client, 'ro.build.version.sdk');
    const parsed = sdkRaw ? Number.parseInt(sdkRaw, 10) : NaN;
    if (Number.isFinite(parsed)) apiLevel = parsed;
  }

  const locales = parseLocalesList([systemLocalesRaw, persistLocaleProp, productLocaleProp]);

  return {
    apiLevel,
    supportedAbis,
    densityDpi,
    locales,
  };
}

export function buildInstallCreateArgv(params: {
  userId: number;
  totalApkBytes: number;
  replaceExisting?: boolean;
  allowDowngrade?: boolean;
  allowTestPackages?: boolean;
  bypassLowTargetSdkBlock?: boolean;
}): string[] {
  const uid = assertValidUserId(params.userId);
  const argv = ['pm', 'install-create', '--user', String(uid), '-S', String(params.totalApkBytes)];
  if (params.replaceExisting !== false) argv.push('-r');
  if (params.allowDowngrade) argv.push('-d');
  if (params.allowTestPackages) argv.push('-t');
  if (params.bypassLowTargetSdkBlock) argv.push('--bypass-low-target-sdk-block');
  return argv;
}

export function previewBundleInstallCommands(params: {
  userId: number;
  selectedSplits: readonly AnalyzedApkEntry[];
  obbs: readonly AnalyzedObbEntry[];
  installObbs: boolean;
  replaceExisting?: boolean;
  allowDowngrade?: boolean;
  allowTestPackages?: boolean;
  bypassLowTargetSdkBlock?: boolean;
}): string {
  const totalApkBytes = params.selectedSplits.reduce((s, item) => s + item.sizeBytes, 0);
  const createArgv = buildInstallCreateArgv({
    userId: params.userId,
    totalApkBytes,
    replaceExisting: params.replaceExisting,
    allowDowngrade: params.allowDowngrade,
    allowTestPackages: params.allowTestPackages,
    bypassLowTargetSdkBlock: params.bypassLowTargetSdkBlock,
  });

  const lines: string[] = [`adb shell ${buildShellCommand(createArgv)}`];
  for (const split of params.selectedSplits) {
    lines.push(
      `adb shell ${buildShellCommand([
        'pm',
        'install-write',
        '-S',
        String(split.sizeBytes),
        '<SESSION_ID>',
        split.safeSplitFileName,
        '-',
      ])}  # ${split.displayName}`,
    );
  }
  lines.push('adb shell pm install-commit <SESSION_ID>');
  if (params.installObbs && params.obbs.length > 0) {
    for (const obb of params.obbs) {
      lines.push(`# ADB Sync stream -> ${obb.deviceTargetPath} (${obb.sizeBytes} bytes)`);
    }
  }
  return lines.join('\n');
}

async function openSplitReadableStream(
  split: AnalyzedApkEntry,
  signal?: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  if (split.source.kind === 'file') {
    return blobToReadableStream(split.source.file);
  }
  if (!split.source.zipReader || !split.source.zipEntry) {
    throw new AdbAppError('INVALID_ARGUMENT', `Missing archive stream source for ${split.displayName}.`);
  }
  return split.source.zipReader.openEntryStream(split.source.zipEntry, {
    verifyCrc: true,
    signal,
  });
}

function createCountingStream(
  source: ReadableStream<Uint8Array>,
  expectedBytes: number,
  onDelta: (delta: number) => void,
  signal?: AbortSignal,
): ReadableStream<Uint8Array> {
  const reader = source.getReader();
  let seen = 0;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (signal?.aborted) {
        await reader.cancel();
        controller.error(new AdbAppError('ABORTED', 'Installation cancelled.'));
        return;
      }
      const { done, value } = await reader.read();
      if (done) {
        if (seen !== expectedBytes) {
          controller.error(
            new AdbAppError(
              'COMMAND_FAILED',
              `Stream ended after ${seen} bytes (expected ${expectedBytes} bytes).`,
            ),
          );
          return;
        }
        controller.close();
        return;
      }
      if (value && value.byteLength > 0) {
        seen += value.byteLength;
        if (seen > expectedBytes) {
          await reader.cancel();
          controller.error(
            new AdbAppError('STREAM_LIMIT_EXCEEDED', 'Split APK stream exceeded declared byte size.'),
          );
          return;
        }
        onDelta(value.byteLength);
        controller.enqueue(value);
      }
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
}

/**
 * Streams XAPK OBB entries directly to `/sdcard/Android/obb/<pkg>/` using staged atomic writes.
 * Conflict handling strictly supports overwrite / skip / cancel (no auto-rename that breaks OBB loading).
 */
export async function transferBundleObbs(
  client: DeviceClient,
  bundle: AnalyzedPackageBundle,
  options: {
    userId: number;
    resolveConflict?: ObbConflictResolver;
    signal?: AbortSignal;
    baseTransferredBytes?: number;
    totalBytesOverride?: number;
    onProgress?: (progress: BundleInstallProgress) => void;
  },
): Promise<ObbTransferSummary> {
  const { obbs } = bundle;
  const total = obbs.length;
  if (total === 0) {
    return { attempted: false, total: 0, written: 0, skipped: 0, cancelled: false };
  }

  let transferredBytes = options.baseTransferredBytes ?? 0;
  const totalBytes =
    options.totalBytesOverride ??
    transferredBytes + obbs.reduce((sum, o) => sum + o.sizeBytes, 0);

  let written = 0;
  let skipped = 0;
  let stickyAction: Exclude<ObbConflictAction, 'cancel'> | null = null;
  let currentFileName = obbs[0]?.fileName ?? '';

  try {
    if (!canTransferBundleObbs(bundle, options.userId)) {
      throw new AdbAppError('INVALID_ARGUMENT', 'OBB transfer requires Android user 0 and a verified base APK package.');
    }

    for (let i = 0; i < obbs.length; i += 1) {
      const obb = obbs[i]!;
      currentFileName = obb.fileName;
      if (options.signal?.aborted) {
        return {
          attempted: true,
          total,
          written,
          skipped,
          cancelled: true,
        };
      }

      const pkg = assertValidPackageName(obb.packageName);
      if (!validateEntryName(obb.fileName).valid) {
        throw new AdbAppError('INVALID_PATH', `Invalid OBB filename: ${obb.fileName}`);
      }
      const obbDir = `/sdcard/Android/obb/${pkg}`;
      const targetPath = joinDevicePath(obbDir, obb.fileName);

      options.onProgress?.({
        stage: 'transferring_obb',
        currentIndex: i,
        totalItems: total,
        currentName: obb.fileName,
        transferredBytes,
        totalBytes,
      });

      await ensureDeviceDirectory(client, obbDir, options.signal);

      const existing = await client.stat(targetPath);
      options.signal?.throwIfAborted();

      let overwrite = false;
      if (existing) {
        let action: ObbConflictAction | null = stickyAction;
        if (!action) {
          if (!options.resolveConflict) {
            throw new AdbAppError(
              'ALREADY_EXISTS',
              `OBB file already exists at ${targetPath} and no conflict handler was provided.`,
            );
          }
          const decision = await options.resolveConflict({
            fileName: obb.fileName,
            targetPath,
            remainingCount: obbs.length - i,
          });
          options.signal?.throwIfAborted();
          action = decision.action;
          if (decision.applyToAll && (decision.action === 'overwrite' || decision.action === 'skip')) {
            stickyAction = decision.action;
          }
        }

        if (action === 'cancel') {
          return {
            attempted: true,
            total,
            written,
            skipped,
            cancelled: true,
          };
        }
        if (action === 'skip') {
          skipped += 1;
          options.onProgress?.({
            stage: 'transferring_obb',
            currentIndex: i + 1,
            totalItems: total,
            currentName: obb.fileName,
            transferredBytes,
            totalBytes,
          });
          continue;
        }
        if (existing.type !== 'file') {
          throw new AdbAppError(
            'INVALID_PATH',
            `Cannot overwrite non-file destination at ${targetPath}.`,
          );
        }
        overwrite = true;
      }

      const tempPath = joinDevicePath(obbDir, `.lyxii-obb-${crypto.randomUUID()}.part`);

      try {
        const entryStream = await obb.zipReader.openEntryStream(obb.zipEntry, {
          verifyCrc: true,
          signal: options.signal,
        });
        const counting = createCountingStream(
          entryStream,
          obb.sizeBytes,
          (delta) => {
            transferredBytes += delta;
            options.onProgress?.({
              stage: 'transferring_obb',
              currentIndex: i,
              totalItems: total,
              currentName: obb.fileName,
              transferredBytes,
              totalBytes,
            });
          },
          options.signal,
        );

        await client.writeFileStream({
          filename: tempPath,
          stream: counting,
          permission: 0o644,
          signal: options.signal,
        });

        await checkDirectory(client, obbDir, false, options.signal);
        const staged = await client.stat(tempPath);
        if (staged?.type !== 'file' || staged.size !== obb.sizeBytes) {
          throw new AdbAppError('COMMAND_FAILED', `Incomplete OBB transfer for ${obb.fileName}.`);
        }

        const destination = await client.stat(targetPath);
        if (destination && (!overwrite || destination.type !== 'file' ||
            destination.size !== existing?.size || destination.mtime !== existing.mtime)) {
          throw new AdbAppError('ALREADY_EXISTS', `OBB destination changed during transfer: ${obb.fileName}.`);
        }
        options.signal?.throwIfAborted();
        const mvRes = await client.exec(['mv', overwrite ? '-f' : '-n', '--', tempPath, targetPath]);
        if (mvRes.exitCode || mvRes.stderr.trim()) {
          throw new AdbAppError(
            'COMMAND_FAILED',
            mvRes.stderr.trim() || mvRes.stdout.trim() || `Failed to finalize OBB ${obb.fileName}.`,
          );
        }
        const finalStat = await client.stat(targetPath);
        if (await client.stat(tempPath) || finalStat?.type !== 'file' || finalStat.size !== obb.sizeBytes) {
          throw new AdbAppError('COMMAND_FAILED', `Could not verify written OBB ${obb.fileName}.`);
        }
      } catch (err) {
        if (!client.isDisconnected) {
          try {
            await checkDirectory(client, obbDir);
            if ((await client.stat(tempPath))?.type === 'file') {
              await client.exec(['rm', '-f', '--', tempPath]);
            }
          } catch {
            // ignore cleanup error
          }
        }
        throw err;
      }

      written += 1;
    }

    return { attempted: true, total, written, skipped, cancelled: false };
  } catch (err) {
    if (options.signal?.aborted || (err instanceof AdbAppError && err.code === 'ABORTED')) {
      return { attempted: true, total, written, skipped, cancelled: true };
    }
    return {
      attempted: true,
      total,
      written,
      skipped,
      cancelled: false,
      failedFile: currentFileName,
      errorMessage: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Installs selected splits from an analyzed APK / APKS / XAPK / APKM bundle using streaming
 * `pm install-create / install-write / install-commit`, guarantees `pm install-abandon` on error
 * or cancellation, and optionally streams XAPK OBB files with conflict resolution.
 */
export async function installPackageBundle(
  client: DeviceClient,
  bundle: AnalyzedPackageBundle,
  options: BundleInstallOptions,
): Promise<BundleInstallResult> {
  const selectedSplits = bundle.splits.filter((s) => options.selectedSplitIds.has(s.id));
  if (bundle.hasBlockingError || !selectedSplits.some((split) => split.role === 'base')) {
    throw new AdbAppError('INVALID_ARGUMENT', 'Installation requires a valid bundle with its base APK selected.');
  }

  const installObbs = Boolean(options.installObbs && bundle.obbs.length > 0);
  if (installObbs && !canTransferBundleObbs(bundle, options.userId)) {
    throw new AdbAppError('INVALID_ARGUMENT', 'OBB transfer requires Android user 0 and a verified base APK package.');
  }
  const totalApkBytes = selectedSplits.reduce((sum, s) => sum + s.sizeBytes, 0);
  const totalObbBytes = installObbs ? bundle.obbs.reduce((sum, o) => sum + o.sizeBytes, 0) : 0;
  const grandTotalBytes = totalApkBytes + totalObbBytes;

  options.onProgress?.({
    stage: 'creating',
    currentIndex: 0,
    totalItems: selectedSplits.length,
    currentName: selectedSplits[0]?.displayName ?? '',
    transferredBytes: 0,
    totalBytes: grandTotalBytes,
  });

  const createArgv = buildInstallCreateArgv({
    userId: options.userId,
    totalApkBytes,
    replaceExisting: options.replaceExisting,
    allowDowngrade: options.allowDowngrade,
    allowTestPackages: options.allowTestPackages,
    bypassLowTargetSdkBlock: options.bypassLowTargetSdkBlock,
  });

  options.signal?.throwIfAborted();
  const createRes = await client.exec(createArgv);
  const sessionId = createRes.stdout.trim().match(/^Success: created install session \[(\d+)\]$/)?.[1];
  if (createRes.exitCode || !sessionId) {
    const raw = [createRes.stdout.trim(), createRes.stderr.trim()].filter(Boolean).join('\n');
    throw new AdbAppError(
      'COMMAND_FAILED',
      raw || 'Failed to create install session.',
      raw ? { detail: raw } : undefined,
    );
  }

  let transferredBytes = 0;
  let commitOutput = '';

  try {
    for (let i = 0; i < selectedSplits.length; i += 1) {
      const split = selectedSplits[i]!;
      if (options.signal?.aborted) {
        throw new AdbAppError('ABORTED', 'Installation cancelled.');
      }

      const rawStream = await openSplitReadableStream(split, options.signal);
      const counting = createCountingStream(
        rawStream,
        split.sizeBytes,
        (delta) => {
          transferredBytes += delta;
          options.onProgress?.({
            stage: 'streaming_apk',
            currentIndex: i,
            totalItems: selectedSplits.length,
            currentName: split.displayName,
            transferredBytes,
            totalBytes: grandTotalBytes,
          });
        },
        options.signal,
      );

      const writeRes = await client.execWithStdin(
        [
          'pm',
          'install-write',
          '-S',
          String(split.sizeBytes),
          sessionId,
          split.safeSplitFileName,
          '-',
        ],
        counting,
        { signal: options.signal },
      );

      const writeCombined = `${writeRes.stdout}\n${writeRes.stderr}`.trim();
      if (
        (writeRes.exitCode !== null && writeRes.exitCode !== 0) ||
        !/^Success(?:: streamed \d+ bytes)?$/i.test(writeCombined)
      ) {
        throw new AdbAppError(
          'COMMAND_FAILED',
          writeCombined || `Failed to stream ${split.displayName}.`,
          writeCombined ? { detail: writeCombined } : undefined,
        );
      }
    }

    options.signal?.throwIfAborted();
    options.onProgress?.({
      stage: 'committing',
      currentIndex: selectedSplits.length,
      totalItems: selectedSplits.length,
      currentName: selectedSplits[selectedSplits.length - 1]?.displayName ?? '',
      transferredBytes: totalApkBytes,
      totalBytes: grandTotalBytes,
    });

    const commitRes = await client.exec(['pm', 'install-commit', sessionId]);
    commitOutput = `${commitRes.stdout}\n${commitRes.stderr}`.trim();
    if (
      (commitRes.exitCode !== null && commitRes.exitCode !== 0) ||
      !/^Success$/i.test(commitOutput)
    ) {
      throw new AdbAppError(
        'COMMAND_FAILED',
        commitOutput || 'Package install commit failed.',
        commitOutput ? { detail: commitOutput } : undefined,
      );
    }
  } catch (error) {
    if (!client.isDisconnected) {
      try {
        await client.exec(['pm', 'install-abandon', sessionId]);
      } catch {
        // ignore abandon failure
      }
    }
    throw error;
  }

  // APK session is committed! Now handle optional OBB transfer with distinct partial-success outcome.
  const obbSummary = installObbs
    ? await transferBundleObbs(client, bundle, {
        userId: options.userId,
        resolveConflict: options.resolveObbConflict,
        signal: options.signal,
        baseTransferredBytes: totalApkBytes,
        totalBytesOverride: grandTotalBytes,
        onProgress: options.onProgress,
      })
    : { attempted: false, total: bundle.obbs.length, written: 0, skipped: 0, cancelled: false };

  return {
    sessionId,
    packageName: bundle.packageName,
    apkCommitted: true,
    installedSplits: selectedSplits.length,
    commitOutput,
    obbSummary,
  };
}
