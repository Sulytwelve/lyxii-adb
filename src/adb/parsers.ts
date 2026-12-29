import type {
  AndroidUser,
  BatteryPluggedKind,
  BatteryStats,
  BatteryStatusKind,
  MemoryStats,
  StorageStats,
} from './types';
import { sanitizeUntrustedText, isValidUserId, normalizeDevicePath } from './shell-escape';

export function parseMemInfo(output: string): MemoryStats | null {
  const totalMatch = output.match(/MemTotal:\s+(\d+)\s*kB/i);
  if (!totalMatch?.[1]) {
    return null;
  }
  const totalKb = Number.parseInt(totalMatch[1], 10);
  if (!Number.isFinite(totalKb) || totalKb <= 0) {
    return null;
  }
  const availMatch = output.match(/MemAvailable:\s+(\d+)\s*kB/i);
  const freeMatch = output.match(/MemFree:\s+(\d+)\s*kB/i);
  const availKb = availMatch?.[1]
    ? Number.parseInt(availMatch[1], 10)
    : freeMatch?.[1]
      ? Number.parseInt(freeMatch[1], 10)
      : null;

  return {
    totalBytes: totalKb * 1024,
    availableBytes: availKb !== null && Number.isFinite(availKb) ? availKb * 1024 : null,
  };
}

export function parseDfOutput(output: string): StorageStats | null {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) {
    return null;
  }

  // Prefer /storage/emulated or /data/media, fallback to /data or first valid data row
  const candidates: StorageStats[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line || line.startsWith('Filesystem')) {
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length < 6) {
      continue;
    }
    const totalKb = Number.parseInt(parts[1] ?? '', 10);
    const usedKb = Number.parseInt(parts[2] ?? '', 10);
    const availKb = Number.parseInt(parts[3] ?? '', 10);
    const mountPoint = parts.slice(5).join(' ');
    if (
      !Number.isFinite(totalKb) ||
      !Number.isFinite(usedKb) ||
      !Number.isFinite(availKb) ||
      totalKb <= 0
    ) {
      continue;
    }
    candidates.push({
      mountPoint: sanitizeUntrustedText(mountPoint),
      totalBytes: totalKb * 1024,
      usedBytes: usedKb * 1024,
      availableBytes: availKb * 1024,
    });
  }

  if (candidates.length === 0) {
    return null;
  }

  const preferred =
    candidates.find((c) => c.mountPoint.startsWith('/storage/emulated')) ??
    candidates.find((c) => c.mountPoint.startsWith('/data')) ??
    candidates[0];

  return preferred ?? null;
}

const BATTERY_STATUS_MAP: Record<number, BatteryStatusKind> = {
  2: 'charging',
  3: 'discharging',
  4: 'not_charging',
  5: 'full',
};

const BATTERY_HEALTH_MAP: Record<number, string> = {
  1: 'unknown',
  2: 'good',
  3: 'overheat',
  4: 'dead',
  5: 'over_voltage',
  6: 'unspecified_failure',
  7: 'cold',
};

export function parseBatteryDump(output: string): BatteryStats | null {
  if (!output.trim()) {
    return null;
  }

  const map = new Map<string, string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const idx = rawLine.indexOf(':');
    if (idx <= 0) {
      continue;
    }
    const key = rawLine.slice(0, idx).trim().toLowerCase();
    const val = rawLine.slice(idx + 1).trim();
    if (key) {
      map.set(key, val);
    }
  }

  const levelRaw = map.get('level');
  const scaleRaw = map.get('scale');
  const tempRaw = map.get('temperature');
  const voltageRaw = map.get('voltage');
  const statusRaw = map.get('status');
  const healthRaw = map.get('health');

  if (!levelRaw && !statusRaw && !tempRaw) {
    return null;
  }

  const level = levelRaw !== undefined ? Number.parseInt(levelRaw, 10) : null;
  const scale = scaleRaw !== undefined ? Number.parseInt(scaleRaw, 10) : 100;
  const percent =
    level !== null && Number.isFinite(level) && scale !== null && scale > 0
      ? Math.max(0, Math.min(100, Math.round((level / scale) * 100)))
      : null;

  const tempDeci = tempRaw !== undefined ? Number.parseInt(tempRaw, 10) : null;
  const temperatureC =
    tempDeci !== null && Number.isFinite(tempDeci) ? Math.round(tempDeci) / 10 : null;

  const voltage = voltageRaw !== undefined ? Number.parseInt(voltageRaw, 10) : null;
  const voltageMv = voltage !== null && Number.isFinite(voltage) ? voltage : null;

  const statusCode = statusRaw !== undefined ? Number.parseInt(statusRaw, 10) : NaN;
  const status: BatteryStatusKind = BATTERY_STATUS_MAP[statusCode] ?? 'unknown';

  const healthCode = healthRaw !== undefined ? Number.parseInt(healthRaw, 10) : NaN;
  const health = BATTERY_HEALTH_MAP[healthCode] ?? null;

  let plugged: BatteryPluggedKind = 'none';
  if (map.get('ac powered')?.toLowerCase() === 'true') {
    plugged = 'ac';
  } else if (map.get('usb powered')?.toLowerCase() === 'true') {
    plugged = 'usb';
  } else if (map.get('wireless powered')?.toLowerCase() === 'true') {
    plugged = 'wireless';
  } else if (!map.has('ac powered') && !map.has('usb powered')) {
    plugged = 'unknown';
  }

  return {
    level: level !== null && Number.isFinite(level) ? level : null,
    scale: scale !== null && Number.isFinite(scale) ? scale : null,
    percent,
    temperatureC,
    voltageMv,
    status,
    plugged,
    health,
  };
}

export function parseUsersList(output: string): AndroidUser[] {
  const users: AndroidUser[] = [];
  const regex = /UserInfo\{(\d+):([^:]*):[^}]*\}(\s+running)?/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(output)) !== null) {
    const id = Number.parseInt(match[1] ?? '', 10);
    if (!isValidUserId(id) || users.some(user => user.id === id)) {
      continue;
    }
    users.push({
      id,
      name: sanitizeUntrustedText((match[2] ?? '').trim() || `User ${id}`),
      running: Boolean(match[3]),
    });
  }
  return users;
}

export function parsePackageList(output: string): Set<string> {
  const result = new Set<string>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('package:')) {
      continue;
    }
    const pkg = line.slice('package:'.length).trim();
    if (pkg) {
      result.add(pkg);
    }
  }
  return result;
}

export function parsePackagePaths(output: string): string[] {
  const paths: string[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('package:')) {
      continue;
    }
    const apkPath = line.slice('package:'.length).trim();
    if (apkPath.startsWith('/') && apkPath.endsWith('.apk') &&
        sanitizeUntrustedText(apkPath) === apkPath && normalizeDevicePath(apkPath) === apkPath) {
      paths.push(apkPath);
    }
  }
  return paths;
}

export interface ParsedDumpsysPackage {
  versionName: string | null;
  versionCode: string | null;
  codePath: string | null;
  nativeLibraryDir: string | null;
  primaryCpuAbi: string | null;
  isSystemFlag: boolean;
}

export function parseDumpsysPackage(output: string): ParsedDumpsysPackage {
  const versionNameMatch = output.match(/^\s*versionName=(.+)$/m);
  const versionCodeMatch = output.match(/^\s*versionCode=(\d+)/m);
  const codePathMatch = output.match(/^\s*codePath=(.+)$/m);
  const nativeLibMatch = output.match(/^\s*(?:legacyNativeLibraryDir|nativeLibraryDir)=(.+)$/m);
  const abiMatch = output.match(/^\s*primaryCpuAbi=(.+)$/m);
  const pkgFlagsMatch = output.match(/^\s*pkgFlags=\[\s*([^\]]+)\s*\]/m);
  const flagsMatch = output.match(/^\s*flags=\[\s*([^\]]+)\s*\]/m);

  const combinedFlags = `${pkgFlagsMatch?.[1] ?? ''} ${flagsMatch?.[1] ?? ''}`;
  const isSystemFlag = /\bSYSTEM\b/.test(combinedFlags);

  return {
    versionName: versionNameMatch?.[1]
      ? sanitizeUntrustedText(versionNameMatch[1].trim())
      : null,
    versionCode: versionCodeMatch?.[1] ? versionCodeMatch[1].trim() : null,
    codePath: codePathMatch?.[1] ? codePathMatch[1].trim() : null,
    nativeLibraryDir: nativeLibMatch?.[1] ? nativeLibMatch[1].trim() : null,
    primaryCpuAbi: abiMatch?.[1] && abiMatch[1].trim() !== 'null' ? abiMatch[1].trim() : null,
    isSystemFlag,
  };
}

/**
 * Maps Android primaryCpuAbi values to standard native library subdirectory names under `lib/`.
 */
export function abiToLibDir(abi: string | null): string[] {
  switch (abi) {
    case 'arm64-v8a':
      return ['arm64', 'arm'];
    case 'armeabi-v7a':
    case 'armeabi':
      return ['arm'];
    case 'x86_64':
      return ['x86_64', 'x86'];
    case 'x86':
      return ['x86'];
    default:
      return ['arm64', 'arm', 'x86_64', 'x86'];
  }
}

export function parseShizukuProcessOutput(output: string, processName = 'shizuku_server'): { running: boolean; pid: string | null } {
  const lines = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (const line of lines) {
    const cols = line.split(/\s+/);
    if (cols.at(-1) === processName) {
      // Typical ps -A columns: USER PID PPID ... NAME
      if (cols.length >= 2 && /^\d+$/.test(cols[1] ?? '')) {
        return { running: true, pid: cols[1] ?? null };
      }
      if (/^\d+$/.test(cols[0] ?? '')) {
        return { running: true, pid: cols[0] ?? null };
      }
      continue;
    }
  }

  return { running: false, pid: null };
}
