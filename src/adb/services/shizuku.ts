import {
  abiToLibDir,
  parseDumpsysPackage,
  parsePackagePaths,
  parseShizukuProcessOutput,
} from '../parsers';
import { AdbAppError } from '../errors';
import { buildShellCommand, parentDevicePath } from '../shell-escape';
import type {
  DeviceClient,
  ShizukuInspection,
  ShizukuMethodKind,
  ShizukuStartCandidate,
  ShizukuStartResult,
} from '../types';

export const SHIZUKU_PACKAGE_NAME = 'moe.shizuku.privileged.api';
export const SHIZUKU_LEGACY_SCRIPT_PATH =
  '/storage/emulated/0/Android/data/moe.shizuku.privileged.api/start.sh';

export const SHIZUKU_OFFICIAL_LINKS = {
  repo: 'https://github.com/RikkaApps/Shizuku',
  releases: 'https://github.com/RikkaApps/Shizuku/releases/latest',
  setupGuide: 'https://shizuku.rikka.app/guide/setup/',
  apiRepo: 'https://github.com/RikkaApps/Shizuku-API',
} as const;

async function checkRemoteExecutable(client: DeviceClient, path: string): Promise<boolean> {
  const res = await client.exec(['sh', '-c', `test -x ${buildShellCommand([path])} && echo YES`]);
  return !res.exitCode && res.stdout.trim() === 'YES';
}

async function checkRemoteFileExists(client: DeviceClient, path: string): Promise<boolean> {
  const res = await client.exec(['sh', '-c', `test -f ${buildShellCommand([path])} && echo YES`]);
  return !res.exitCode && res.stdout.trim() === 'YES';
}

async function queryShizukuProcess(
  client: DeviceClient,
): Promise<{ running: boolean | null; pid: string | null }> {
  try {
    const psRes = await client.exec(['ps', '-A']);
    if (!psRes.exitCode && /(?:\bPID\b|^\S+\s+\d+\s)/m.test(psRes.stdout)) {
      return parseShizukuProcessOutput(psRes.stdout);
    }
    const fallback = await client.exec(['ps']);
    if (!fallback.exitCode && /(?:\bPID\b|^\S+\s+\d+\s)/m.test(fallback.stdout)) {
      return parseShizukuProcessOutput(fallback.stdout);
    }
    return { running: null, pid: null };
  } catch {
    return { running: null, pid: null };
  }
}

/**
 * Inspects whether Shizuku is installed, reads its version & paths,
 * detects which starter method(s) exist on this device, and checks if shizuku_server is running.
 */
export async function inspectShizuku(client: DeviceClient): Promise<ShizukuInspection> {
  const [pathRes, dumpRes, procState] = await Promise.all([
    client.exec(['pm', 'path', '--user', '0', SHIZUKU_PACKAGE_NAME]),
    client.exec(['dumpsys', 'package', SHIZUKU_PACKAGE_NAME]),
    queryShizukuProcess(client),
  ]);

  const apkPaths = parsePackagePaths(pathRes.stdout);
  if (pathRes.stderr.trim() || (pathRes.exitCode && pathRes.stdout.trim())) {
    throw new AdbAppError('COMMAND_FAILED', 'Shizuku package query failed.');
  }
  const apkPath = apkPaths.find(path => path.endsWith('/base.apk')) ?? apkPaths[0] ?? null;
  const dump = parseDumpsysPackage(dumpRes.stdout);
  const installed = apkPath !== null && !pathRes.exitCode;

  if (!installed) {
    return {
      installed: false,
      packageName: SHIZUKU_PACKAGE_NAME,
      versionName: null,
      versionCode: null,
      apkPath: null,
      nativeLibPath: null,
      startScriptPath: null,
      candidates: [],
      recommendedMethod: null,
      serviceRunning: procState.running,
      servicePid: procState.pid,
    };
  }

  // Locate native libshizuku.so (Shizuku v13.5+ Starter.kt path)
  let verifiedNativeBinary: string | null = null;
  // Derive executable paths from the installed APK, never from arbitrary
  // dumpsys text or user-writable directories.
  const candidateDirs: string[] = [];
  const packageDir = parentDevicePath(apkPath);
  if (/^\/data\/app\/(?:~~[\w+=-]+\/)?moe\.shizuku\.privileged\.api-[\w+=-]+$/.test(packageDir)) {
    for (const abi of abiToLibDir(dump.primaryCpuAbi)) {
      candidateDirs.push(`${packageDir}/lib/${abi}`);
    }
  }

  const seenPaths = new Set<string>();
  for (const dir of candidateDirs) {
    const binaryPath = `${dir.replace(/\/+$/, '')}/libshizuku.so`;
    if (seenPaths.has(binaryPath)) {
      continue;
    }
    seenPaths.add(binaryPath);
    if (await checkRemoteExecutable(client, binaryPath)) {
      verifiedNativeBinary = binaryPath;
      break;
    }
  }

  const hasLegacyScript = await checkRemoteFileExists(client, SHIZUKU_LEGACY_SCRIPT_PATH);

  const candidates: ShizukuStartCandidate[] = [];

  if (verifiedNativeBinary) {
    const argv = [verifiedNativeBinary];
    candidates.push({
      kind: 'libshizuku',
      command: argv,
      commandPreview: `adb shell ${buildShellCommand(argv)}`,
      available: true,
    });
  } else {
    candidates.push({
      kind: 'libshizuku',
      command: [],
      commandPreview: '',
      available: false,
      reason: 'libshizuku.so not found in nativeLibraryDir',
    });
  }

  const scriptArgv = ['sh', SHIZUKU_LEGACY_SCRIPT_PATH];
  candidates.push({
    kind: 'start-sh',
    command: scriptArgv,
    commandPreview: `adb shell ${buildShellCommand(scriptArgv)}`,
    available: hasLegacyScript,
    reason: hasLegacyScript
      ? undefined
      : 'start.sh not found (open Shizuku app once on older versions to generate it)',
  });

  let recommendedMethod: ShizukuMethodKind | null = null;
  if (verifiedNativeBinary) {
    recommendedMethod = 'libshizuku';
  } else if (hasLegacyScript) {
    recommendedMethod = 'start-sh';
  }

  return {
    installed: true,
    packageName: SHIZUKU_PACKAGE_NAME,
    versionName: dump.versionName,
    versionCode: dump.versionCode,
    apkPath,
    nativeLibPath: verifiedNativeBinary,
    startScriptPath: hasLegacyScript ? SHIZUKU_LEGACY_SCRIPT_PATH : null,
    candidates,
    recommendedMethod,
    serviceRunning: procState.running,
    servicePid: procState.pid,
  };
}

/**
 * Starts Shizuku via the chosen verified ADB command and verifies process presence afterward.
 */
export async function startShizukuService(
  client: DeviceClient,
  candidate: ShizukuStartCandidate,
): Promise<ShizukuStartResult> {
  const current = await inspectShizuku(client);
  const verified = current.candidates.find(c => c.available && c.kind === candidate.kind);
  if (!candidate.available || !verified || verified.commandPreview !== candidate.commandPreview ||
      buildShellCommand(candidate.command) !== buildShellCommand(verified.command)) {
    throw new AdbAppError('COMMAND_FAILED', 'Shizuku starter changed. Refresh before starting.');
  }
  const execRes = await client.exec(verified.command);

  // Allow brief settle window for shizuku_server daemon to spawn before probing `ps`
  await new Promise((resolve) => setTimeout(resolve, 600));
  const procAfter = await queryShizukuProcess(client);

  return {
    verifiedSuccess: execRes.exitCode === 0 && procAfter.running === true &&
      (current.serviceRunning === false || (procAfter.pid !== null && current.servicePid !== procAfter.pid)),
    method: candidate.kind,
    commandPreview: candidate.commandPreview,
    stdout: execRes.stdout,
    stderr: execRes.stderr,
    exitCode: execRes.exitCode,
    serviceRunningAfter: procAfter.running,
    servicePidAfter: procAfter.pid,
  };
}
