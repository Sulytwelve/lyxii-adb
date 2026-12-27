import { describe, expect, it } from 'vitest';
import {
  abiToLibDir,
  parseBatteryDump,
  parseDfOutput,
  parseDumpsysPackage,
  parseMemInfo,
  parsePackageList,
  parsePackagePaths,
  parseShizukuProcessOutput,
  parseUsersList,
} from '../../src/adb/parsers';

describe('Android ADB output parsers', () => {
  it('parses /proc/meminfo accurately', () => {
    const sample = `
MemTotal:        7977020 kB
MemFree:           78700 kB
MemAvailable:    3789564 kB
Buffers:            6528 kB
`;
    const parsed = parseMemInfo(sample);
    expect(parsed).toEqual({
      totalBytes: 7977020 * 1024,
      availableBytes: 3789564 * 1024,
    });
    expect(parseMemInfo('')).toBeNull();
  });

  it('parses df -k output prioritizing /storage/emulated', () => {
    const sample = `
Filesystem       1K-blocks     Used Available Use% Mounted on
/dev/block/sdd74 114513920 88635776  25747072  78% /data/user/0
/dev/fuse        114493440 88766848  25726592  78% /storage/emulated
`;
    const parsed = parseDfOutput(sample);
    expect(parsed).toEqual({
      mountPoint: '/storage/emulated',
      totalBytes: 114493440 * 1024,
      usedBytes: 88766848 * 1024,
      availableBytes: 25726592 * 1024,
    });
  });

  it('parses dumpsys battery output including decicelsius temperature', () => {
    const sample = `
Current Battery Service state:
  AC powered: false
  USB powered: true
  Wireless powered: false
  status: 2
  health: 2
  level: 63
  scale: 100
  voltage: 3985
  temperature: 274
`;
    const parsed = parseBatteryDump(sample);
    expect(parsed).toEqual({
      level: 63,
      scale: 100,
      percent: 63,
      temperatureC: 27.4,
      voltageMv: 3985,
      status: 'charging',
      plugged: 'usb',
      health: 'good',
    });
    expect(parseBatteryDump('')).toBeNull();
  });

  it('parses pm list users and pm list packages', () => {
    const users = parseUsersList('Users:\n\tUserInfo{0:Owner:c13} running\n\tUserInfo{10:Work:30}\n');
    expect(users).toEqual([
      { id: 0, name: 'Owner', running: true },
      { id: 10, name: 'Work', running: false },
    ]);

    const pkgs = parsePackageList('package:com.android.settings\npackage:moe.shizuku.privileged.api\n');
    expect(pkgs.has('com.android.settings')).toBe(true);
    expect(pkgs.has('moe.shizuku.privileged.api')).toBe(true);
    expect(pkgs.size).toBe(2);

    const paths = parsePackagePaths(
      'package:/data/app/~~abc/pkg/base.apk\npackage:/data/app/~~abc/pkg/split_config.arm64_v8a.apk\n',
    );
    expect(paths).toHaveLength(2);
  });

  it('parses dumpsys package metadata and Shizuku process detection', () => {
    const dump = `
    codePath=/data/app/~~hash/moe.shizuku.privileged.api-hash
    legacyNativeLibraryDir=/data/app/~~hash/moe.shizuku.privileged.api-hash/lib
    primaryCpuAbi=arm64-v8a
    versionCode=1086 minSdk=24 targetSdk=36
    versionName=13.6.0.r1086
    pkgFlags=[ HAS_CODE ALLOW_BACKUP ]
`;
    const parsed = parseDumpsysPackage(dump);
    expect(parsed.versionName).toBe('13.6.0.r1086');
    expect(parsed.versionCode).toBe('1086');
    expect(parsed.primaryCpuAbi).toBe('arm64-v8a');
    expect(parsed.isSystemFlag).toBe(false);
    expect(abiToLibDir('arm64-v8a')).toEqual(['arm64', 'arm']);

    expect(
      parseShizukuProcessOutput('shell 19422 1 12345 4321 0 0 S shizuku_server\n'),
    ).toEqual({ running: true, pid: '19422' });
    expect(parseShizukuProcessOutput('system 512 1 100 100 0 0 S system_server\n')).toEqual({
      running: false,
      pid: null,
    });
  });
});
