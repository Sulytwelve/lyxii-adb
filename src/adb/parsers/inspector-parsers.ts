import { sanitizeUntrustedText } from '../shell-escape';

export function isPermissionDeniedOutput(stdout: string, stderr: string, exitCode: number | null): boolean {
  const combined = `${stdout}\n${stderr}`;
  if (/permission denied|securityexception|not allowed|operation not permitted|access denied|requires permission|does not have/i.test(combined)) {
    return true;
  }
  return exitCode === 13; // EACCES
}

export function isUnsupportedOutput(stdout: string, stderr: string): boolean {
  const combined = `${stdout}\n${stderr}`;
  return /no such file|not found|can't find service|could not find provider|unknown command|inaccessible or not found/i.test(combined);
}

/**
 * Parses `getprop` output (`[key]: [value]`, supporting multi-line values).
 */
export function parseGetPropDump(output: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = output.split(/\r?\n/);
  let currentKey: string | null = null;
  let currentVal = '';

  for (const rawLine of lines) {
    const match = rawLine.match(/^\[([^\]]+)\]: \[(.*)$/);
    if (match?.[1] !== undefined) {
      if (currentKey !== null) {
        map.set(currentKey, sanitizeUntrustedText(currentVal.replace(/\]$/, '')));
      }
      const rest = match[2] ?? '';
      if (rest.endsWith(']')) {
        map.set(match[1], sanitizeUntrustedText(rest.slice(0, -1)));
        currentKey = null;
        currentVal = '';
      } else {
        currentKey = match[1];
        currentVal = rest;
      }
    } else if (currentKey !== null) {
      currentVal += `\n${rawLine}`;
      if (rawLine.endsWith(']')) {
        map.set(currentKey, sanitizeUntrustedText(currentVal.slice(0, -1)));
        currentKey = null;
        currentVal = '';
      }
    }
  }
  if (currentKey !== null) {
    map.set(currentKey, sanitizeUntrustedText(currentVal.replace(/\]$/, '')));
  }
  return map;
}

export function parseGsfQueryOutput(
  stdout: string,
  stderr: string,
  exitCode: number | null,
): { status: 'raw' | 'restricted' | 'unsupported' | 'error'; decimalValue: string | null; detail?: string } {
  const combined = `${stdout}\n${stderr}`.trim();
  if (isPermissionDeniedOutput(stdout, stderr, exitCode)) {
    return { status: 'restricted', decimalValue: null, detail: sanitizeUntrustedText(combined) };
  }
  if (isUnsupportedOutput(stdout, stderr) || /no result found/i.test(combined)) {
    return { status: 'unsupported', decimalValue: null, detail: sanitizeUntrustedText(combined) };
  }
  const match = stdout.match(/\bvalue=(-?\d+)\b/);
  if (match?.[1]) {
    return { status: 'raw', decimalValue: match[1] };
  }
  if (exitCode && exitCode !== 0) {
    return { status: 'error', decimalValue: null, detail: sanitizeUntrustedText(combined) };
  }
  return { status: 'unsupported', decimalValue: null };
}

export function parseUptimeSeconds(output: string): { rawSeconds: number; formatted: string } | null {
  const first = output.trim().split(/\s+/)[0];
  if (!first) return null;
  const secs = Number.parseFloat(first);
  if (!Number.isFinite(secs) || secs < 0) return null;
  const total = Math.floor(secs);
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const remSecs = total % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${hours}h`);
  if (mins > 0 || hours > 0 || days > 0) parts.push(`${mins}m`);
  parts.push(`${remSecs}s`);
  return { rawSeconds: secs, formatted: parts.join(' ') };
}

export interface CpuClusterRaw {
  signature: string;
  cores: number[];
  implementer: string | null;
  architecture: string | null;
  variant: string | null;
  part: string | null;
  revision: string | null;
}

export interface ParsedCpuInfo {
  coreCount: number;
  hardware: string | null;
  features: string | null;
  clusters: CpuClusterRaw[];
}

export function parseCpuInfo(output: string): ParsedCpuInfo {
  const blocks = output.split(/\r?\n\r?\n/);
  let hardware: string | null = null;
  let features: string | null = null;
  const clusterMap = new Map<string, CpuClusterRaw>();
  let coreCount = 0;

  for (const block of blocks) {
    const kv = new Map<string, string>();
    for (const line of block.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx <= 0) continue;
      const k = line.slice(0, idx).trim().toLowerCase();
      const v = sanitizeUntrustedText(line.slice(idx + 1).trim());
      if (k && v) kv.set(k, v);
    }
    if (kv.has('hardware') && !hardware) hardware = kv.get('hardware')!;
    if (kv.has('features') && !features) features = kv.get('features')!;
    if (kv.has('flags') && !features) features = kv.get('flags')!;

    if (kv.has('processor') && /^\d+$/.test(kv.get('processor')!)) {
      const cpuIdx = Number.parseInt(kv.get('processor')!, 10);
      coreCount += 1;
      const impl = kv.get('cpu implementer') ?? null;
      const arch = kv.get('cpu architecture') ?? null;
      const variant = kv.get('cpu variant') ?? null;
      const part = kv.get('cpu part') ?? null;
      const rev = kv.get('cpu revision') ?? null;
      const sig = [impl, arch, variant, part, rev].map((x) => x ?? '?').join('|');
      let cluster = clusterMap.get(sig);
      if (!cluster) {
        cluster = {
          signature: sig,
          cores: [],
          implementer: impl,
          architecture: arch,
          variant,
          part,
          revision: rev,
        };
        clusterMap.set(sig, cluster);
      }
      cluster.cores.push(cpuIdx);
    }
  }

  return {
    coreCount,
    hardware,
    features,
    clusters: Array.from(clusterMap.values()),
  };
}

export interface CpuFreqNodeRaw {
  cpu: number;
  minKhz: number | null;
  maxKhz: number | null;
  curKhz: number | null;
  governor: string | null;
  restricted: boolean;
}

export interface CpuFreqClusterSummary {
  cpus: number[];
  minKhz: number | null;
  maxKhz: number | null;
  curKhz: number | null;
  governor: string | null;
  restricted: boolean;
}

/**
 * Parses lines emitted by our batched read-only cpufreq probe:
 * `CPU<n>\t<min>\t<max>\t<cur>\t<gov>` where missing/denied fields are `DENIED` or `NA`.
 */
export function parseCpuFreqBatch(output: string): CpuFreqClusterSummary[] {
  const nodes: CpuFreqNodeRaw[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const m = rawLine.match(/^CPU(\d+)\t([^\t]*)\t([^\t]*)\t([^\t]*)\t(.*)$/);
    if (!m?.[1]) continue;
    const cpu = Number.parseInt(m[1], 10);
    const parseK = (s: string | undefined): number | null => {
      if (!s || s === 'DENIED' || s === 'NA') return null;
      const v = Number.parseInt(s.trim(), 10);
      return Number.isFinite(v) && v > 0 ? v : null;
    };
    const fields = [m[2], m[3], m[4], m[5]];
    const anyDenied = fields.some((f) => f === 'DENIED');
    const minKhz = parseK(m[2]);
    const maxKhz = parseK(m[3]);
    const curKhz = parseK(m[4]);
    const govRaw = m[5]?.trim() ?? '';
    const governor = govRaw && govRaw !== 'DENIED' && govRaw !== 'NA' ? sanitizeUntrustedText(govRaw) : null;
    nodes.push({
      cpu,
      minKhz,
      maxKhz,
      curKhz,
      governor,
      restricted: anyDenied && minKhz === null && maxKhz === null && curKhz === null,
    });
  }

  // Group contiguous or identical-policy cores into clusters deterministically
  const groups = new Map<string, CpuFreqClusterSummary>();
  for (const n of nodes) {
    const key = n.restricted
      ? 'RESTRICTED'
      : `${n.minKhz ?? '?'}-${n.maxKhz ?? '?'}-${n.governor ?? '?'}`;
    let g = groups.get(key);
    if (!g) {
      g = {
        cpus: [],
        minKhz: n.minKhz,
        maxKhz: n.maxKhz,
        curKhz: n.curKhz,
        governor: n.governor,
        restricted: n.restricted,
      };
      groups.set(key, g);
    }
    g.cpus.push(n.cpu);
    if (g.curKhz === null && n.curKhz !== null) g.curKhz = n.curKhz;
  }
  return Array.from(groups.values());
}

export function parseSurfaceFlingerGles(output: string): {
  vendor: string | null;
  renderer: string | null;
  version: string | null;
  rawLine: string | null;
} {
  const match = output.match(/^\s*GLES:\s*(.+)$/m);
  if (!match?.[1]) {
    return { vendor: null, renderer: null, version: null, rawLine: null };
  }
  const rawLine = sanitizeUntrustedText(match[1].trim());
  const parts = rawLine.split(',').map((s) => s.trim());
  return {
    vendor: parts[0] || null,
    renderer: parts[1] || null,
    version: parts.slice(2).join(', ') || null,
    rawLine,
  };
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export interface ParsedWmSize {
  physicalWidth: number | null;
  physicalHeight: number | null;
  overrideWidth: number | null;
  overrideHeight: number | null;
  aspectRatio: string | null;
}

export function parseWmSize(output: string): ParsedWmSize {
  const phys = output.match(/Physical size:\s*(\d+)x(\d+)/i);
  const over = output.match(/Override size:\s*(\d+)x(\d+)/i);
  const pw = phys?.[1] ? Number.parseInt(phys[1], 10) : null;
  const ph = phys?.[2] ? Number.parseInt(phys[2], 10) : null;
  const ow = over?.[1] ? Number.parseInt(over[1], 10) : null;
  const oh = over?.[2] ? Number.parseInt(over[2], 10) : null;

  const w = ow ?? pw;
  const h = oh ?? ph;
  let aspectRatio: string | null = null;
  if (w && h && w > 0 && h > 0) {
    const g = gcd(w, h);
    const rw = w / g;
    const rh = h / g;
    const decimal = (Math.max(w, h) / Math.min(w, h)).toFixed(2);
    aspectRatio = `${rh}:${rw} (${decimal}:1)`;
  }
  return {
    physicalWidth: pw,
    physicalHeight: ph,
    overrideWidth: ow,
    overrideHeight: oh,
    aspectRatio,
  };
}

const HDR_TYPE_LABELS: Record<number, string> = {
  1: 'Dolby Vision',
  2: 'HDR10',
  3: 'HLG',
  4: 'HDR10+',
};

export interface ParsedDisplayDump {
  xDpi: number | null;
  yDpi: number | null;
  refreshRateFps: number | null;
  supportedFps: number[];
  hdrTypes: string[];
  colorMode: string | null;
  densityDpi: number | null;
  physicalWidthPx: number | null;
  physicalHeightPx: number | null;
  diagonalInchesDerived: number | null;
  ppiDerived: number | null;
}

export function parseDisplayDump(output: string, wmWidth?: number | null, wmHeight?: number | null): ParsedDisplayDump {
  const xDpiMatch = output.match(/\bxDpi\s*[=:\s]\s*(\d+(?:\.\d+)?)/i) ?? output.match(/(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)\s*dpi/i);
  const yDpiMatch = output.match(/\byDpi\s*[=:\s]\s*(\d+(?:\.\d+)?)/i);

  let xDpi: number | null = null;
  let yDpi: number | null = null;
  if (xDpiMatch?.[1]) {
    const v = Number.parseFloat(xDpiMatch[1]);
    if (Number.isFinite(v) && v > 0) xDpi = v;
  }
  if (yDpiMatch?.[1]) {
    const v = Number.parseFloat(yDpiMatch[1]);
    if (Number.isFinite(v) && v > 0) yDpi = v;
  } else if (xDpiMatch?.[2]) {
    const v = Number.parseFloat(xDpiMatch[2]);
    if (Number.isFinite(v) && v > 0) yDpi = v;
  }

  const fpsMatch =
    output.match(/\brenderFrameRate\s*[=:\s]\s*(\d+(?:\.\d+)?)/i) ??
    output.match(/\bfps\s*[=:\s]\s*(\d+(?:\.\d+)?)/i) ??
    output.match(/refreshRate\s*[=:\s]\s*(\d+(?:\.\d+)?)/i);
  const refreshRateFps = fpsMatch?.[1] ? Number.parseFloat(fpsMatch[1]) : null;

  const supportedFpsSet = new Set<number>();
  const modeRegex = /DisplayModeRecord\{[^}]*fps=(\d+(?:\.\d+)?)/g;
  let modeMatch: RegExpExecArray | null;
  while ((modeMatch = modeRegex.exec(output)) !== null) {
    const fps = Number.parseFloat(modeMatch[1]!);
    if (Number.isFinite(fps) && fps > 0) supportedFpsSet.add(Math.round(fps * 100) / 100);
  }
  const supportedFps = Array.from(supportedFpsSet).sort((a, b) => a - b);

  const hdrTypes: string[] = [];
  const hdrMatch = output.match(/mSupportedHdrTypes=\[([^\]]*)\]/);
  if (hdrMatch?.[1]) {
    for (const tok of hdrMatch[1].split(',')) {
      const code = Number.parseInt(tok.trim(), 10);
      if (Number.isFinite(code)) {
        hdrTypes.push(HDR_TYPE_LABELS[code] ?? `HDR(${code})`);
      }
    }
  }

  const colorModeMatch = output.match(/\bcolorMode\s*[=:\s]\s*(-?\d+|[A-Za-z0-9_]+)/);
  const colorMode = colorModeMatch?.[1] ? sanitizeUntrustedText(colorModeMatch[1]) : null;

  const densityMatch = output.match(/\bdensity\s+(\d+)\b/i) ?? output.match(/\bdensityDpi=(\d+)/i);
  const densityDpi = densityMatch?.[1] ? Number.parseInt(densityMatch[1], 10) : null;

  const realDimMatch = output.match(/\breal\s+(\d+)\s*x\s*(\d+)/i);
  const physicalWidthPx = wmWidth ?? (realDimMatch?.[1] ? Number.parseInt(realDimMatch[1], 10) : null);
  const physicalHeightPx = wmHeight ?? (realDimMatch?.[2] ? Number.parseInt(realDimMatch[2], 10) : null);

  let diagonalInchesDerived: number | null = null;
  let ppiDerived: number | null = null;
  if (physicalWidthPx && physicalHeightPx && xDpi && yDpi && xDpi >= 50 && yDpi >= 50) {
    const wIn = physicalWidthPx / xDpi;
    const hIn = physicalHeightPx / yDpi;
    const diag = Math.hypot(wIn, hIn);
    if (Number.isFinite(diag) && diag >= 1 && diag <= 30) {
      diagonalInchesDerived = Math.round(diag * 100) / 100;
      ppiDerived = Math.round(Math.hypot(physicalWidthPx, physicalHeightPx) / diag);
    }
  }

  return {
    xDpi,
    yDpi,
    refreshRateFps: refreshRateFps !== null && Number.isFinite(refreshRateFps) ? refreshRateFps : null,
    supportedFps,
    hdrTypes,
    colorMode,
    densityDpi,
    physicalWidthPx,
    physicalHeightPx,
    diagonalInchesDerived,
    ppiDerived,
  };
}

export interface ParsedMemInfoDetailed {
  totalBytes: number | null;
  availableBytes: number | null;
  freeBytes: number | null;
  cachedBytes: number | null;
  buffersBytes: number | null;
  swapTotalBytes: number | null;
  swapFreeBytes: number | null;
}

export function parseMemInfoDetailed(output: string): ParsedMemInfoDetailed {
  const readKb = (key: string): number | null => {
    const m = output.match(new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, 'im'));
    if (!m?.[1]) return null;
    const v = Number.parseInt(m[1], 10);
    return Number.isFinite(v) ? v * 1024 : null;
  };
  return {
    totalBytes: readKb('MemTotal'),
    availableBytes: readKb('MemAvailable'),
    freeBytes: readKb('MemFree'),
    cachedBytes: readKb('Cached'),
    buffersBytes: readKb('Buffers'),
    swapTotalBytes: readKb('SwapTotal'),
    swapFreeBytes: readKb('SwapFree'),
  };
}

export interface DfRow {
  filesystem: string;
  totalBytes: number;
  usedBytes: number;
  availableBytes: number;
  usePercent: number | null;
  mountPoint: string;
}

export function parseDfAll(output: string): Map<string, DfRow> {
  const map = new Map<string, DfRow>();
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.startsWith('Filesystem')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 6) continue;
    const totalKb = Number.parseInt(parts[1] ?? '', 10);
    const usedKb = Number.parseInt(parts[2] ?? '', 10);
    const availKb = Number.parseInt(parts[3] ?? '', 10);
    const pctMatch = (parts[4] ?? '').match(/^(\d+)%$/);
    const mountPoint = sanitizeUntrustedText(parts.slice(5).join(' '));
    if (!Number.isFinite(totalKb) || !Number.isFinite(usedKb) || !Number.isFinite(availKb)) continue;
    map.set(mountPoint, {
      filesystem: sanitizeUntrustedText(parts[0] ?? ''),
      totalBytes: totalKb * 1024,
      usedBytes: usedKb * 1024,
      availableBytes: availKb * 1024,
      usePercent: pctMatch?.[1] ? Number.parseInt(pctMatch[1], 10) : totalKb > 0 ? Math.round((usedKb / totalKb) * 100) : null,
      mountPoint,
    });
  }
  return map;
}

export interface MountEntry {
  device: string;
  mountPoint: string;
  fsType: string;
  readOnly: boolean;
  options: string;
  totalBytes: number | null;
  usedBytes: number | null;
  availableBytes: number | null;
  usePercent: number | null;
  isPrimary: boolean;
}

const PRIMARY_MOUNT_POINTS = new Set([
  '/',
  '/data',
  '/storage/emulated',
  '/storage/emulated/0',
  '/vendor',
  '/odm',
  '/system',
  '/system_ext',
  '/product',
  '/cache',
  '/metadata',
  '/dev',
]);

export function parseProcMounts(mountsOutput: string, dfMap: Map<string, DfRow>): MountEntry[] {
  const entries: MountEntry[] = [];
  for (const rawLine of mountsOutput.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;
    const device = sanitizeUntrustedText(parts[0]!);
    const mountPoint = sanitizeUntrustedText(parts[1]!);
    const fsType = sanitizeUntrustedText(parts[2]!);
    const options = sanitizeUntrustedText(parts[3]!);
    const optTokens = options.split(',');
    const readOnly = optTokens.includes('ro');
    const df = dfMap.get(mountPoint);
    entries.push({
      device,
      mountPoint,
      fsType,
      readOnly,
      options,
      totalBytes: df?.totalBytes ?? null,
      usedBytes: df?.usedBytes ?? null,
      availableBytes: df?.availableBytes ?? null,
      usePercent: df?.usePercent ?? null,
      isPrimary: PRIMARY_MOUNT_POINTS.has(mountPoint),
    });
  }
  return entries;
}

export interface ParsedBatteryDetailed {
  level: number | null;
  scale: number | null;
  status: string | null;
  plugged: string | null;
  health: string | null;
  technology: string | null;
  temperatureRaw: number | null;
  temperatureC: number | null;
  voltageMv: number | null;
  maxChargingCurrentUa: number | null;
  maxChargingVoltageUv: number | null;
  chargeCounterUah: number | null;
  sysfsCurrentNow: { value: string | null; restricted: boolean };
  sysfsChargeFullDesign: { value: string | null; restricted: boolean };
  sysfsChargeFull: { value: string | null; restricted: boolean };
  sysfsCycleCount: { value: string | null; restricted: boolean };
  sysfsTimeToFull: { value: string | null; restricted: boolean };
}

const BATTERY_STATUS_TEXT: Record<string, string> = {
  '1': 'Unknown',
  '2': 'Charging',
  '3': 'Discharging',
  '4': 'Not charging',
  '5': 'Full',
};

const BATTERY_HEALTH_TEXT: Record<string, string> = {
  '1': 'Unknown',
  '2': 'Good',
  '3': 'Overheat',
  '4': 'Dead',
  '5': 'Over voltage',
  '6': 'Unspecified failure',
  '7': 'Cold',
};

export function parseBatteryDetailed(
  batteryStdout: string,
  sysfsBatchStdout: string,
): ParsedBatteryDetailed {
  const map = new Map<string, string>();
  for (const line of batteryStdout.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = sanitizeUntrustedText(line.slice(idx + 1).trim());
    if (k) map.set(k, v);
  }

  const num = (key: string): number | null => {
    const raw = map.get(key);
    if (!raw) return null;
    const v = Number.parseInt(raw, 10);
    return Number.isFinite(v) ? v : null;
  };

  const pluggedParts: string[] = [];
  if (map.get('ac powered')?.toLowerCase() === 'true') pluggedParts.push('AC');
  if (map.get('usb powered')?.toLowerCase() === 'true') pluggedParts.push('USB');
  if (map.get('wireless powered')?.toLowerCase() === 'true') pluggedParts.push('Wireless');
  const plugged =
    pluggedParts.length > 0
      ? pluggedParts.join(' + ')
      : map.has('ac powered') || map.has('usb powered')
        ? 'Unplugged'
        : null;

  const statusRaw = map.get('status') ?? null;
  const healthRaw = map.get('health') ?? null;
  const tempRaw = num('temperature');

  const sysfs = new Map<string, { value: string | null; restricted: boolean }>();
  for (const line of sysfsBatchStdout.split(/\r?\n/)) {
    const m = line.match(/^([a-z0-9_]+)\t(.*)$/i);
    if (!m?.[1]) continue;
    const v = (m[2] ?? '').trim();
    if (v === 'DENIED') {
      sysfs.set(m[1], { value: null, restricted: true });
    } else if (v && v !== 'NA') {
      sysfs.set(m[1], { value: sanitizeUntrustedText(v), restricted: false });
    }
  }
  const getSys = (k: string) => sysfs.get(k) ?? { value: null, restricted: false };

  return {
    level: num('level'),
    scale: num('scale'),
    status: statusRaw ? BATTERY_STATUS_TEXT[statusRaw] ?? statusRaw : null,
    plugged,
    health: healthRaw ? BATTERY_HEALTH_TEXT[healthRaw] ?? healthRaw : null,
    technology: map.get('technology') ?? null,
    temperatureRaw: tempRaw,
    temperatureC: tempRaw !== null ? Math.round(tempRaw) / 10 : null,
    voltageMv: num('voltage'),
    maxChargingCurrentUa: num('max charging current'),
    maxChargingVoltageUv: num('max charging voltage'),
    chargeCounterUah: num('charge counter'),
    sysfsCurrentNow: getSys('current_now'),
    sysfsChargeFullDesign: getSys('charge_full_design'),
    sysfsChargeFull: getSys('charge_full'),
    sysfsCycleCount: getSys('cycle_count'),
    sysfsTimeToFull: getSys('time_to_full_now'),
  };
}

export interface ThermalZoneEntry {
  id: string;
  source: 'thermalservice' | 'sysfs';
  name: string;
  category: string | null;
  rawTemp: string | null;
  tempC: number | null;
  scaleNote: string | null;
  status: string | null;
  restricted: boolean;
}

export function parseThermalService(output: string): {
  throttlingStatus: string | null;
  zones: ThermalZoneEntry[];
} {
  const statusMatch = output.match(/Thermal Status:\s*(\S+)/i);
  const throttlingStatus = statusMatch?.[1] ? sanitizeUntrustedText(statusMatch[1]) : null;
  const zones: ThermalZoneEntry[] = [];
  const seen = new Set<string>();
  const tempRegex =
    /Temperature\{mValue=([^,]+),\s*mType=(\d+),\s*mName=([^,]+),\s*mStatus=(\d+)\}/g;

  const typeNames: Record<string, string> = {
    '0': 'CPU',
    '1': 'GPU',
    '2': 'BATTERY',
    '3': 'SKIN',
    '4': 'USB_PORT',
    '5': 'POWER_AMPLIFIER',
    '6': 'BCL_VOLTAGE',
    '7': 'BCL_CURRENT',
    '8': 'BCL_PERCENTAGE',
    '9': 'NPU',
  };

  let m: RegExpExecArray | null;
  while ((m = tempRegex.exec(output)) !== null) {
    const valStr = m[1]!.trim();
    const typeCode = m[2]!.trim();
    const name = sanitizeUntrustedText(m[3]!.trim());
    const statusCode = m[4]!.trim();
    if (seen.has(name)) continue;
    seen.add(name);
    const valNum = Number.parseFloat(valStr);
    zones.push({
      id: `hal-${name}`,
      source: 'thermalservice',
      name,
      category: typeNames[typeCode] ?? `TYPE_${typeCode}`,
      rawTemp: valStr,
      tempC: Number.isFinite(valNum) ? Math.round(valNum * 10) / 10 : null,
      scaleNote: null,
      status: statusCode,
      restricted: false,
    });
  }

  return { throttlingStatus, zones };
}

export function parseThermalZonesBatch(output: string): ThermalZoneEntry[] {
  const zones: ThermalZoneEntry[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    const m = rawLine.match(/^(thermal_zone\d+)\t([^\t]*)\t(.*)$/);
    if (!m?.[1]) continue;
    const zoneId = m[1];
    const typeRaw = (m[2] ?? '').trim();
    const tempRaw = (m[3] ?? '').trim();
    const restricted = typeRaw === 'DENIED' || tempRaw === 'DENIED';
    const name =
      typeRaw && typeRaw !== 'DENIED' && typeRaw !== 'NA'
        ? sanitizeUntrustedText(typeRaw)
        : zoneId;

    let tempC: number | null = null;
    let scaleNote: string | null = null;
    if (!restricted && /^-?\d+$/.test(tempRaw)) {
      const n = Number.parseInt(tempRaw, 10);
      if (Math.abs(n) >= 1000) {
        tempC = Math.round((n / 1000) * 10) / 10;
        scaleNote = `${tempRaw} ÷ 1000`;
      } else if (Math.abs(n) >= 150) {
        tempC = Math.round((n / 10) * 10) / 10;
        scaleNote = `${tempRaw} ÷ 10`;
      } else {
        tempC = n;
      }
    }

    zones.push({
      id: `sysfs-${zoneId}`,
      source: 'sysfs',
      name,
      category: zoneId,
      rawTemp: restricted ? null : tempRaw || null,
      tempC,
      scaleNote,
      status: null,
      restricted,
    });
  }
  return zones;
}

/**
 * Deterministic IEEE 802.11 frequency (MHz) -> channel conversion (2.4 GHz, 5 GHz, 6 GHz).
 */
export function deriveWifiChannelFromMhz(freqMhz: number): { channel: number; band: string } | null {
  if (!Number.isFinite(freqMhz)) return null;
  if (freqMhz === 2484) return { channel: 14, band: '2.4 GHz' };
  if (freqMhz >= 2412 && freqMhz <= 2472 && (freqMhz - 2407) % 5 === 0) {
    return { channel: (freqMhz - 2407) / 5, band: '2.4 GHz' };
  }
  if (freqMhz >= 5160 && freqMhz <= 5885 && (freqMhz - 5000) % 5 === 0) {
    return { channel: (freqMhz - 5000) / 5, band: '5 GHz' };
  }
  if (freqMhz >= 5955 && freqMhz <= 7115 && (freqMhz - 5950) % 5 === 0) {
    return { channel: (freqMhz - 5950) / 5, band: '6 GHz' };
  }
  return null;
}

export interface ParsedIpInterface {
  name: string;
  mac: string | null;
  ipv4: string[];
  ipv6: string[];
}

export function parseIpAddr(output: string): ParsedIpInterface[] {
  const byIface = new Map<string, ParsedIpInterface>();
  const ensure = (name: string): ParsedIpInterface => {
    let iface = byIface.get(name);
    if (!iface) {
      iface = { name, mac: null, ipv4: [], ipv6: [] };
      byIface.set(name, iface);
    }
    return iface;
  };

  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // Matches `ip -o addr show` format: `12: wlan0    inet 192.168.1.10/24 ...` or `link/ether aa:bb:...`
    const oneLine = line.match(/^\d+:\s+([^:\s@]+)(?:@[^\s]+)?\s+(link\/ether|inet6?)\s+([^\s]+)/);
    if (oneLine?.[1] && oneLine[2] && oneLine[3]) {
      const iface = ensure(sanitizeUntrustedText(oneLine[1]));
      const kind = oneLine[2];
      const val = sanitizeUntrustedText(oneLine[3]);
      if (kind === 'link/ether') iface.mac = val;
      else if (kind === 'inet') iface.ipv4.push(val);
      else if (kind === 'inet6') iface.ipv6.push(val);
    }
  }
  return Array.from(byIface.values());
}

export interface ParsedWifiDump {
  mac: string | null;
  linkSpeedMbps: number | null;
  frequencyMhz: number | null;
  rssiDbm: number | null;
  standard: string | null;
  supports5Ghz: boolean | null;
  supports6Ghz: boolean | null;
  supportsWpa3: boolean | null;
}

export function parseWifiDump(output: string): ParsedWifiDump {
  const macMatch = output.match(/\bMAC:\s*([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i);
  const speedMatch = output.match(/\bLink speed:\s*(\d+)\s*Mbps/i);
  const freqMatch = output.match(/\bFrequency:\s*(\d+)\s*MHz/i);
  const rssiMatch = output.match(/\bRSSI:\s*(-?\d+)/i);
  const stdMatch = output.match(/\b(?:Wi-Fi standard|standard):\s*([A-Za-z0-9._/-]+)/i);

  const readBool = (re: RegExp): boolean | null => {
    const m = output.match(re);
    if (!m?.[1]) return null;
    const v = m[1].toLowerCase();
    if (v === 'true' || v === 'yes' || v === '1') return true;
    if (v === 'false' || v === 'no' || v === '0') return false;
    return null;
  };

  return {
    mac: macMatch?.[1] ? macMatch[1].toLowerCase() : null,
    linkSpeedMbps: speedMatch?.[1] ? Number.parseInt(speedMatch[1], 10) : null,
    frequencyMhz: freqMatch?.[1] ? Number.parseInt(freqMatch[1], 10) : null,
    rssiDbm: rssiMatch?.[1] ? Number.parseInt(rssiMatch[1], 10) : null,
    standard: stdMatch?.[1] ? sanitizeUntrustedText(stdMatch[1]) : null,
    supports5Ghz: readBool(/\b(?:mIs5GHzBandSupported|5GHz(?:\s+band)?\s+supported)[=:\s]+(true|false|yes|no)/i),
    supports6Ghz: readBool(/\b(?:mIs6GHzBandSupported|6GHz(?:\s+band)?\s+supported)[=:\s]+(true|false|yes|no)/i),
    supportsWpa3: readBool(/\b(?:isWpa3SaeSupported|WPA3[-_\s]?SAE\s+supported)[=:\s]+(true|false|yes|no)/i),
  };
}

export interface CameraEntryRaw {
  id: string;
  facing: string | null;
  isLogicalMultiCamera: boolean;
  pixelWidth: number | null;
  pixelHeight: number | null;
  megapixelsDerived: number | null;
  apertures: string[];
  focalLengthsMm: number[];
  sensorWidthMm: number | null;
  sensorHeightMm: number | null;
  pixelPitchUmDerived: number | null;
  fovHorizontalDegDerived: number | null;
  eqFocalLength35mmDerived: number | null;
  afModes: string[];
  isoRange: string | null;
  maxZoom: string | null;
  oisModes: string[];
  hasFlash: boolean | null;
  orientationDeg: number | null;
  maxVideoDimension: string | null;
}

export function parseCameraDump(output: string): CameraEntryRaw[] {
  const cameras: CameraEntryRaw[] = [];
  // Split sections starting at `== Camera device <id>` or `Camera <id> static information:`
  const sectionRegex =
    /(?:==\s*Camera\s+(?:device\s+)?([A-Za-z0-9_-]+)|Camera\s+([A-Za-z0-9_-]+)\s+static\s+information:)/gi;
  const starts: Array<{ id: string; index: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = sectionRegex.exec(output)) !== null) {
    const id = m[1] ?? m[2];
    if (id && !starts.some((s) => s.id === id)) {
      starts.push({ id, index: m.index });
    }
  }

  for (let i = 0; i < starts.length; i += 1) {
    const curr = starts[i]!;
    const end = starts[i + 1]?.index ?? output.length;
    const chunk = output.slice(curr.index, end);

    const facingMatch = chunk.match(/android\.lens\.facing[^\n]*\n[^\[]*\[([A-Z_0-9]+)\]/i);
    const facing = facingMatch?.[1] ? sanitizeUntrustedText(facingMatch[1]) : null;

    const pixelMatch =
      chunk.match(/android\.sensor\.info\.pixelArraySize[^\n]*\n[^\[]*\[(\d+)\s*[x,\s]\s*(\d+)\]/i) ??
      chunk.match(/android\.sensor\.info\.activeArraySize[^\n]*\n[^\[]*\[\d+\s+\d+\s+(\d+)\s+(\d+)\]/i);
    const pixelWidth = pixelMatch?.[1] ? Number.parseInt(pixelMatch[1], 10) : null;
    const pixelHeight = pixelMatch?.[2] ? Number.parseInt(pixelMatch[2], 10) : null;
    const megapixelsDerived =
      pixelWidth && pixelHeight ? Math.round(((pixelWidth * pixelHeight) / 1_000_000) * 10) / 10 : null;

    const apMatch = chunk.match(/android\.lens\.info\.availableApertures[^\n]*\n[^\[]*\[([^\]]+)\]/i);
    const apertures = apMatch?.[1]
      ? apMatch[1].trim().split(/[\s,]+/).filter(Boolean).map((v) => `f/${v}`)
      : [];

    const flMatch = chunk.match(/android\.lens\.info\.availableFocalLengths[^\n]*\n[^\[]*\[([^\]]+)\]/i);
    const focalLengthsMm = flMatch?.[1]
      ? flMatch[1]
          .trim()
          .split(/[\s,]+/)
          .map((v) => Number.parseFloat(v))
          .filter((v) => Number.isFinite(v) && v > 0)
      : [];

    const physMatch = chunk.match(/android\.sensor\.info\.physicalSize[^\n]*\n[^\[]*\[(\d+(?:\.\d+)?)[\s,x]+(\d+(?:\.\d+)?)\]/i);
    const sensorWidthMm = physMatch?.[1] ? Number.parseFloat(physMatch[1]) : null;
    const sensorHeightMm = physMatch?.[2] ? Number.parseFloat(physMatch[2]) : null;

    let pixelPitchUmDerived: number | null = null;
    if (sensorWidthMm && pixelWidth && pixelWidth > 0) {
      pixelPitchUmDerived = Math.round(((sensorWidthMm * 1000) / pixelWidth) * 100) / 100;
    }

    let fovHorizontalDegDerived: number | null = null;
    let eqFocalLength35mmDerived: number | null = null;
    const primaryFocal = focalLengthsMm[0] ?? null;
    if (primaryFocal && sensorWidthMm && sensorHeightMm && sensorWidthMm > 0 && sensorHeightMm > 0) {
      fovHorizontalDegDerived =
        Math.round(2 * Math.atan(sensorWidthMm / (2 * primaryFocal)) * (180 / Math.PI) * 10) / 10;
      const sensorDiag = Math.hypot(sensorWidthMm, sensorHeightMm);
      if (sensorDiag > 0) {
        // Standard 35mm full-frame diagonal = sqrt(36^2 + 24^2) = 43.2666 mm
        eqFocalLength35mmDerived = Math.round(primaryFocal * (43.2666 / sensorDiag));
      }
    }

    const afMatch = chunk.match(/android\.control\.afAvailableModes[^\n]*\n[^\[]*\[([^\]]+)\]/i);
    const afModes = afMatch?.[1] ? afMatch[1].trim().split(/[\s,]+/).filter(Boolean) : [];

    const isoMatch = chunk.match(/android\.sensor\.info\.sensitivityRange[^\n]*\n[^\[]*\[(\d+)[\s,]+(\d+)\]/i);
    const isoRange = isoMatch?.[1] && isoMatch[2] ? `${isoMatch[1]} – ${isoMatch[2]}` : null;

    const zoomMatch =
      chunk.match(/android\.control\.zoomRatioRange[^\n]*\n[^\[]*\[([^\]]+)\]/i) ??
      chunk.match(/android\.scaler\.availableMaxDigitalZoom[^\n]*\n[^\[]*\[([^\]]+)\]/i);
    const maxZoom = zoomMatch?.[1] ? sanitizeUntrustedText(zoomMatch[1].trim()) : null;

    const oisMatch = chunk.match(/android\.lens\.info\.availableOpticalStabilization[^\n]*\n[^\[]*\[([^\]]+)\]/i);
    const oisModes = oisMatch?.[1] ? oisMatch[1].trim().split(/[\s,]+/).filter(Boolean) : [];

    const flashMatch = chunk.match(/android\.flash\.info\.available[^\n]*\n[^\[]*\[([A-Z0-9_]+)\]/i);
    const hasFlash = flashMatch?.[1]
      ? flashMatch[1].toUpperCase() === 'TRUE' || flashMatch[1] === '1'
      : null;

    const orientMatch = chunk.match(/android\.sensor\.orientation[^\n]*\n[^\[]*\[(\d+)\]/i);
    const orientationDeg = orientMatch?.[1] ? Number.parseInt(orientMatch[1], 10) : null;

    const isLogicalMultiCamera = /LOGICAL_MULTI_CAMERA/i.test(chunk);

    // Inspect highest reported stream width x height in availableStreamConfigurations (if present)
    let maxVideoDimension: string | null = null;
    const streamSection = chunk.match(/android\.scaler\.availableStreamConfigurations[^\n]*\n([\s\S]{0,4000}?)(?:\n\s*android\.|$)/i)?.[1];
    if (streamSection) {
      let bestArea = 0;
      let bestDim: string | null = null;
      const dimRe = /\[\s*(?:IMPLEMENTATION_DEFINED|YUV_420_888|34|35)\s+(\d+)\s+(\d+)\s+OUTPUT\s*\]/g;
      let dm: RegExpExecArray | null;
      while ((dm = dimRe.exec(streamSection)) !== null) {
        const w = Number.parseInt(dm[1]!, 10);
        const h = Number.parseInt(dm[2]!, 10);
        if (w * h > bestArea) {
          bestArea = w * h;
          bestDim = `${w} × ${h}`;
        }
      }
      maxVideoDimension = bestDim;
    }

    cameras.push({
      id: sanitizeUntrustedText(curr.id),
      facing,
      isLogicalMultiCamera,
      pixelWidth,
      pixelHeight,
      megapixelsDerived,
      apertures,
      focalLengthsMm,
      sensorWidthMm,
      sensorHeightMm,
      pixelPitchUmDerived,
      fovHorizontalDegDerived,
      eqFocalLength35mmDerived,
      afModes,
      isoRange,
      maxZoom,
      oisModes,
      hasFlash,
      orientationDeg,
      maxVideoDimension,
    });
  }

  return cameras;
}

export interface SensorEntryRaw {
  handle: string;
  name: string;
  vendor: string;
  type: string;
  maxRange: string | null;
  resolution: string | null;
  powerMa: string | null;
  minDelayUs: number | null;
  maxRateHzDerived: number | null;
}

export function parseSensorService(output: string): SensorEntryRaw[] {
  const sensors: SensorEntryRaw[] = [];
  const seen = new Set<string>();

  for (const rawLine of output.split(/\r?\n/)) {
    // Typical AOSP Sensor List line:
    // 0x00000001) invensense-icm20690 | InvenSense | ver: 1 | type: android.sensor.accelerometer(1) | ... | maxRange=39.2 | ...
    // OR newer AOSP format separated by `|`
    const handleMatch = rawLine.match(/^\s*(0x[0-9a-f]+)\)\s+(.+)$/i);
    if (!handleMatch?.[1] || !handleMatch[2]) continue;
    const handle = handleMatch[1];
    if (seen.has(handle)) continue;
    const parts = handleMatch[2].split('|').map((s) => s.trim());
    if (parts.length < 2) continue;

    const name = sanitizeUntrustedText(parts[0] ?? '');
    const vendor = sanitizeUntrustedText(parts[1] ?? '');
    if (!name) continue;
    seen.add(handle);

    const rest = parts.slice(2).join(' | ');
    const typeMatch = rest.match(/type:\s*([^\s|]+)/i);
    const maxRangeMatch = rest.match(/maxRange[=:\s]+([^|\s,]+)/i);
    const resMatch = rest.match(/resolution[=:\s]+([^|\s,]+)/i);
    const powerMatch = rest.match(/power[=:\s]+([^|\s,]+)/i);
    const minDelayMatch = rest.match(/minDelay[=:\s]+(-?\d+)/i);
    const minDelayUs = minDelayMatch?.[1] ? Number.parseInt(minDelayMatch[1], 10) : null;
    const maxRateHzDerived =
      minDelayUs !== null && minDelayUs > 0
        ? Math.round((1_000_000 / minDelayUs) * 10) / 10
        : null;

    sensors.push({
      handle,
      name,
      vendor,
      type: typeMatch?.[1] ? sanitizeUntrustedText(typeMatch[1]) : 'unknown',
      maxRange: maxRangeMatch?.[1] ? sanitizeUntrustedText(maxRangeMatch[1]) : null,
      resolution: resMatch?.[1] ? sanitizeUntrustedText(resMatch[1]) : null,
      powerMa: powerMatch?.[1] ? sanitizeUntrustedText(powerMatch[1]) : null,
      minDelayUs,
      maxRateHzDerived,
    });
  }

  return sensors;
}

export function parsePmFeatures(output: string): Map<string, string | true> {
  const features = new Map<string, string | true>();
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('feature:')) continue;
    const body = line.slice('feature:'.length);
    const eq = body.indexOf('=');
    if (eq > 0) {
      features.set(body.slice(0, eq), sanitizeUntrustedText(body.slice(eq + 1)));
    } else if (body) {
      features.set(body, true);
    }
  }
  return features;
}

/**
 * Deterministically decodes standard packed Android OpenGL ES / Vulkan version integers.
 * - GLES: high 16 bits = major, low 16 bits = minor (e.g. `0x30002` -> `3.2`).
 * - Vulkan: `(v >> 22) & 0x3ff`, `(v >> 12) & 0x3ff`, `v & 0xfff` (standard VK_MAKE_VERSION).
 */
export function decodeVulkanVersion(raw: string): string | null {
  const v = raw.startsWith('0x') ? Number.parseInt(raw, 16) : Number.parseInt(raw, 10);
  if (!Number.isFinite(v) || v <= 0) return null;
  const major = (v >>> 22) & 0x3ff;
  const minor = (v >>> 12) & 0x3ff;
  const patch = v & 0xfff;
  return `${major}.${minor}.${patch}`;
}
