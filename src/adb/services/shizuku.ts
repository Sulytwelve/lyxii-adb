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
  StarterId,
  ShizukuStartCandidate,
  ShizukuStartResult,
} from '../types';

// Public USB entry points are documented in docs/architecture.md.
// The manager's internal --apk and root commands are separate entry points.
const original = {
  packageName: 'moe.shizuku.privileged.api',
  binary: 'libshizuku.so',
  process: 'shizuku_server',
};
export const starters = {
  shizuku: { ...original, name: 'Shizuku', repo: 'https://github.com/RikkaApps/Shizuku' },
  next: { ...original, name: 'Shizuku-Next', repo: 'https://github.com/rushiranpise/Shizuku-Next' },
  monetsu: {
    name: 'MonetSU', packageName: 'com.monetcarlos.monetsu', binary: 'libmonetsu.so',
    process: 'monetsu_server', repo: 'https://github.com/monetcarlos2026/MonetSU',
  },
  stellar: {
    name: 'Stellar', packageName: 'roro.stellar.manager', binary: 'libstellar.so',
    process: 'stellar_server', repo: 'https://github.com/roro2239/Stellar',
  },
  shevery: {
    name: 'Shevery', packageName: 'com.hamondev.shevery', binary: 'libshizuku.so',
    process: 'shizuku_server', repo: 'https://github.com/HmnDev-Tech/shevery',
  },
} as const satisfies Record<StarterId, typeof original & { name: string; repo: string }>;

const legacyScript = '/storage/emulated/0/Android/data/moe.shizuku.privileged.api/start.sh';

async function checkRemoteExecutable(client: DeviceClient, path: string): Promise<boolean> {
  const res = await client.exec(['sh', '-c', `test -x ${buildShellCommand([path])} && echo YES`]);
  return !res.exitCode && res.stdout.trim() === 'YES';
}

async function checkRemoteFileExists(client: DeviceClient, path: string): Promise<boolean> {
  const res = await client.exec(['sh', '-c', `test -f ${buildShellCommand([path])} && echo YES`]);
  return !res.exitCode && res.stdout.trim() === 'YES';
}

async function queryShizukuProcess(
  client: DeviceClient, processName: string,
): Promise<{ running: boolean | null; pid: string | null }> {
  try {
    const psRes = await client.exec(['ps', '-A']);
    if (!psRes.exitCode && /(?:\bPID\b|^\S+\s+\d+\s)/m.test(psRes.stdout)) {
      return parseShizukuProcessOutput(psRes.stdout, processName);
    }
    const fallback = await client.exec(['ps']);
    if (!fallback.exitCode && /(?:\bPID\b|^\S+\s+\d+\s)/m.test(fallback.stdout)) {
      return parseShizukuProcessOutput(fallback.stdout, processName);
    }
    return { running: null, pid: null };
  } catch {
    return { running: null, pid: null };
  }
}

export async function inspectShizuku(
  client: DeviceClient, project: StarterId = 'shizuku',
): Promise<ShizukuInspection> {
  if (!Object.hasOwn(starters, project)) throw new AdbAppError('INVALID_ARGUMENT', 'Unknown starter.');
  const { packageName, process, binary } = starters[project];
  const pathRes = await client.exec(['pm', 'path', '--user', '0', packageName]);
  const apkPaths = parsePackagePaths(pathRes.stdout);
  if (pathRes.stderr.trim() || (pathRes.stdout.trim() && (pathRes.exitCode || !apkPaths.length))) {
    throw new AdbAppError('COMMAND_FAILED', 'Package query failed.');
  }
  const apkPath = apkPaths.find(path => path.endsWith('/base.apk')) ?? apkPaths[0] ?? null;
  if (!apkPath) {
    return {
      installed: false, packageName, versionName: null, versionCode: null, apkPath: null,
      nativeLibPath: null, startScriptPath: null, candidates: [], recommendedMethod: null,
      serviceRunning: null, servicePid: null,
    };
  }
  const [dumpRes, procState] = await Promise.all([
    client.exec(['dumpsys', 'package', packageName]),
    queryShizukuProcess(client, process),
  ]);
  const dump = parseDumpsysPackage(dumpRes.stdout);

  // Only derive a native executable from the exact manager's /data/app directory.
  const dir = parentDevicePath(apkPath);
  const match = /^\/data\/app\/(?:~~[\w+=-]+\/)?([\w.]+)-[\w+=-]+$/.exec(dir);
  let nativeLibPath: string | null = null;
  if (match?.[1] === packageName && apkPath.endsWith('/base.apk')) {
    for (const abi of abiToLibDir(dump.primaryCpuAbi)) {
      const path = `${dir}/lib/${abi}/${binary}`;
      if (await checkRemoteExecutable(client, path)) {
        nativeLibPath = path;
        break;
      }
    }
  }
  const candidates: ShizukuStartCandidate[] = [];
  const addMethod = (kind: ShizukuStartCandidate['kind'], command: string[]) => {
    candidates.push({
      project, kind, command, available: command.length > 0,
      commandPreview: command.length ? 'adb shell ' + buildShellCommand(command) : '',
    });
  };
  addMethod('native', nativeLibPath ? [nativeLibPath] : []);
  let startScriptPath: string | null = null;
  if (project === 'shizuku') {
    if (await checkRemoteFileExists(client, legacyScript)) startScriptPath = legacyScript;
    addMethod('start-sh', startScriptPath ? ['sh', startScriptPath] : []);
  }
  return {
    installed: true, packageName, versionName: dump.versionName, versionCode: dump.versionCode,
    apkPath, nativeLibPath, startScriptPath, candidates,
    recommendedMethod: candidates.find(c => c.available)?.kind ?? null,
    serviceRunning: procState.running, servicePid: procState.pid,
  };
}

/**
 * Recheck the chosen manager and its command before invoking the starter.
 */
export async function startShizukuService(
  client: DeviceClient,
  candidate: ShizukuStartCandidate,
): Promise<ShizukuStartResult> {
  const current = await inspectShizuku(client, candidate.project);
  const verified = current.candidates.find(c => c.available && c.kind === candidate.kind);
  if (!candidate.available || !verified || verified.project !== candidate.project || verified.commandPreview !== candidate.commandPreview ||
      buildShellCommand(candidate.command) !== buildShellCommand(verified.command)) {
    throw new AdbAppError('COMMAND_FAILED', 'The starter changed. Refresh before starting.');
  }
  const execRes = await client.exec(verified.command);

  // Let the selected daemon start before comparing process IDs.
  await new Promise((resolve) => setTimeout(resolve, 600));
  const procAfter = await queryShizukuProcess(client, starters[verified.project].process);

  return {
    verifiedSuccess: execRes.exitCode === 0 && procAfter.running === true &&
      (current.serviceRunning === false ||
        (current.servicePid !== null && procAfter.pid !== null && current.servicePid !== procAfter.pid)),
    method: candidate.kind,
    commandPreview: candidate.commandPreview,
    stdout: execRes.stdout,
    stderr: execRes.stderr,
    exitCode: execRes.exitCode,
    serviceRunningAfter: procAfter.running,
    servicePidAfter: procAfter.pid,
  };
}
