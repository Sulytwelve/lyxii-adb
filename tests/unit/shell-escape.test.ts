import { describe, expect, it } from 'vitest';
import {
  assertValidPackageName,
  assertValidUserId,
  buildShellCommand,
  escapePosixArg,
  isProtectedStorageRoot,
  isValidPackageName,
  isValidUserId,
  isWithinSharedStorage,
  joinDevicePath,
  normalizeDevicePath,
  parentDevicePath,
  sanitizeUntrustedText,
  validateEntryName,
} from '../../src/adb/shell-escape';

describe('shell-escape and path safety', () => {
  it('safely quotes shell injection payloads and special characters', () => {
    expect(escapePosixArg('simple-file_01.txt')).toBe('simple-file_01.txt');
    expect(escapePosixArg('file with spaces.png')).toBe("'file with spaces.png'");
    expect(escapePosixArg("it's $(rm -rf /) `id` ; reboot")).toBe(
      "'it'\\''s $(rm -rf /) `id` ; reboot'",
    );
    expect(escapePosixArg('中文 照片 (2026).jpg')).toBe("'中文 照片 (2026).jpg'");
    expect(escapePosixArg('')).toBe("''");
    expect(() => escapePosixArg('bad\0arg')).toThrow();
  });

  it('builds safe argv commands with `--` separation intact', () => {
    const cmd = buildShellCommand(['rm', '-rf', '--', '/sdcard/-rf $(evil)']);
    expect(cmd).toBe("rm -rf -- '/sdcard/-rf $(evil)'");
  });

  it('normalizes paths and collapses traversal segments', () => {
    expect(normalizeDevicePath('/sdcard//Download/./../DCIM/')).toBe('/sdcard/DCIM');
    expect(normalizeDevicePath('/sdcard/../../../etc/passwd')).toBe('/etc/passwd');
    expect(normalizeDevicePath('sdcard\\Download')).toBe('/sdcard/Download');
    expect(normalizeDevicePath('/')).toBe('/');
    expect(() => normalizeDevicePath('')).toThrow();
    expect(() => normalizeDevicePath('/sdcard/bad\nname')).toThrow();
  });

  it('validates entry names and joins paths strictly', () => {
    expect(validateEntryName('photo 2026.jpg').valid).toBe(true);
    expect(validateEntryName('..').valid).toBe(false);
    expect(validateEntryName('.').valid).toBe(false);
    expect(validateEntryName('a/b').valid).toBe(false);
    expect(validateEntryName('a\\b').valid).toBe(false);
    expect(validateEntryName('bad\x07bell').valid).toBe(false);
    expect(joinDevicePath('/sdcard/Download', '测试文件.txt')).toBe('/sdcard/Download/测试文件.txt');
    expect(() => joinDevicePath('/sdcard', '../system')).toThrow();
    expect(parentDevicePath('/sdcard/Download/a.txt')).toBe('/sdcard/Download');
    expect(parentDevicePath('/sdcard')).toBe('/');
    expect(parentDevicePath('/')).toBe('/');
  });

  it('enforces shared storage boundaries and protected roots', () => {
    expect(isWithinSharedStorage('/sdcard')).toBe(true);
    expect(isWithinSharedStorage('/sdcard/Download/Lyxii_ADB')).toBe(true);
    expect(isWithinSharedStorage('/storage/emulated/0/DCIM')).toBe(true);
    expect(isWithinSharedStorage('/system/app')).toBe(false);
    expect(isWithinSharedStorage('/sdcard2')).toBe(false);

    expect(isProtectedStorageRoot('/')).toBe(true);
    expect(isProtectedStorageRoot('/sdcard')).toBe(true);
    expect(isProtectedStorageRoot('/system')).toBe(true);
    expect(isProtectedStorageRoot('/sdcard/Download/tmp')).toBe(false);
  });

  it('validates package names and Android user IDs strictly', () => {
    expect(isValidPackageName('com.mobiletools.systemhelper')).toBe(true);
    expect(isValidPackageName('moe.shizuku.privileged.api')).toBe(true);
    expect(isValidPackageName('com.bad;rm -rf /')).toBe(false);
    expect(isValidPackageName('singleword')).toBe(false);
    expect(() => assertValidPackageName('bad pkg')).toThrow();

    expect(isValidUserId(0)).toBe(true);
    expect(isValidUserId(10)).toBe(true);
    expect(isValidUserId(-1)).toBe(false);
    expect(isValidUserId(1.5)).toBe(false);
    expect(() => assertValidUserId(-1)).toThrow();
  });

  it('strips BiDi override and NUL chars from untrusted device strings', () => {
    expect(sanitizeUntrustedText('safe\u202Egpj.exe\0')).toBe('safegpj.exe');
  });
});
