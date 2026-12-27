import { AdbAppError } from './errors';

const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
const BIDI_CHARS_RE = /[\u202a-\u202e\u2066-\u2069]/g;
const PACKAGE_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const SAFE_STORAGE_PREFIXES = ['/sdcard', '/storage/emulated/0', '/storage/self/primary'];

/**
 * Strict POSIX single-quote escaping. Prevents shell expansion of $, `, ", \, ;, |, &, spaces, globs, and newlines.
 */
export function escapePosixArg(arg: string): string {
  if (arg.includes('\0')) {
    throw new AdbAppError('INVALID_ARGUMENT', 'Argument contains NUL byte.');
  }
  if (arg.length === 0) {
    return "''";
  }
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(arg)) {
    return arg;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

/**
 * Builds a single POSIX-safe shell command line from an argument vector.
 */
export function buildShellCommand(argv: readonly string[]): string {
  if (argv.length === 0) {
    throw new AdbAppError('INVALID_ARGUMENT', 'Command argv cannot be empty.');
  }
  return argv.map((arg) => escapePosixArg(arg)).join(' ');
}

/**
 * Normalizes an Android POSIX path, collapsing `.` and `..` segments and preventing traversal or control characters.
 */
export function normalizeDevicePath(input: string): string {
  if (!input.trim()) {
    throw new AdbAppError('INVALID_PATH', 'Path cannot be empty.');
  }
  if (CONTROL_CHARS_RE.test(input) || sanitizeUntrustedText(input) !== input) {
    throw new AdbAppError('INVALID_PATH', 'Path contains invalid control characters.');
  }

  const normalizedSlashes = input.replace(/\\/g, '/');
  const absolute = normalizedSlashes.startsWith('/') ? normalizedSlashes : `/${normalizedSlashes}`;
  const rawSegments = absolute.split('/');
  const resolved: string[] = [];

  for (const segment of rawSegments) {
    if (!segment || segment === '.') {
      continue;
    }
    if (segment === '..') {
      resolved.pop();
      continue;
    }
    resolved.push(segment);
  }

  return resolved.length === 0 ? '/' : `/${resolved.join('/')}`;
}

export function validateEntryName(name: string): { valid: boolean; reason?: string } {
  if (!name || name.trim().length === 0) {
    return { valid: false, reason: 'empty' };
  }
  if (name === '.' || name === '..') {
    return { valid: false, reason: 'dot' };
  }
  if (name.includes('/') || name.includes('\\')) {
    return { valid: false, reason: 'separator' };
  }
  if (CONTROL_CHARS_RE.test(name) || sanitizeUntrustedText(name) !== name ||
      /[\uFFFD\uD800-\uDFFF]/u.test(name)) {
    return { valid: false, reason: 'control' };
  }
  if (new TextEncoder().encode(name).length > 255) {
    return { valid: false, reason: 'too-long' };
  }
  return { valid: true };
}

export function joinDevicePath(baseDir: string, entryName: string): string {
  const check = validateEntryName(entryName);
  if (!check.valid) {
    throw new AdbAppError('INVALID_PATH', `Invalid entry name: ${check.reason ?? 'unknown'}`);
  }
  const normalizedBase = normalizeDevicePath(baseDir);
  return normalizedBase === '/' ? `/${entryName}` : `${normalizedBase}/${entryName}`;
}

export function parentDevicePath(path: string): string {
  const normalized = normalizeDevicePath(path);
  if (normalized === '/') {
    return '/';
  }
  const idx = normalized.lastIndexOf('/');
  return idx <= 0 ? '/' : normalized.slice(0, idx);
}

export function baseNameDevicePath(path: string): string {
  const normalized = normalizeDevicePath(path);
  if (normalized === '/') {
    return '/';
  }
  const idx = normalized.lastIndexOf('/');
  return normalized.slice(idx + 1);
}

/**
 * Checks whether a path is inside standard shared user storage (safe default boundary).
 */
export function isWithinSharedStorage(path: string): boolean {
  const normalized = normalizeDevicePath(path);
  return SAFE_STORAGE_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

/**
 * Blocks destructive operations directly targeting critical system roots or storage root itself.
 */
export function isProtectedStorageRoot(path: string): boolean {
  const normalized = normalizeDevicePath(path);
  return (
    normalized === '/' ||
    SAFE_STORAGE_PREFIXES.includes(normalized) ||
    /^\/(?:storage\/[^/]+|storage\/emulated\/\d+|data\/media(?:\/\d+)?|mnt(?:\/media_rw(?:\/[^/]+)?|\/user\/\d+\/primary)?)$/.test(normalized) ||
    normalized === '/storage' ||
    normalized === '/storage/emulated' ||
    normalized === '/system' ||
    normalized === '/system_ext' ||
    normalized === '/vendor' ||
    normalized === '/product' ||
    normalized === '/data'
  );
}

export function isValidPackageName(packageName: string): boolean {
  if (!packageName || packageName.length > 255) {
    return false;
  }
  return PACKAGE_NAME_RE.test(packageName);
}

export function assertValidPackageName(packageName: string): string {
  if (!isValidPackageName(packageName)) {
    throw new AdbAppError('INVALID_ARGUMENT', `Invalid Android package name: ${packageName}`);
  }
  return packageName;
}

export function isValidUserId(userId: number): boolean {
  return Number.isInteger(userId) && userId >= 0 && userId <= 99999;
}

export function assertValidUserId(userId: number): number {
  if (!isValidUserId(userId)) {
    throw new AdbAppError('INVALID_ARGUMENT', `Invalid Android user ID: ${String(userId)}`);
  }
  return userId;
}

/**
 * Strips NUL bytes and Unicode BiDi override characters from untrusted device strings before display.
 */
export function sanitizeUntrustedText(text: string): string {
  return text.replace(/\0/g, '').replace(BIDI_CHARS_RE, '');
}
