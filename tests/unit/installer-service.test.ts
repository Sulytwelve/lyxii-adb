import { describe, expect, it, vi } from 'vitest';
import { analyzePackageFiles, type DeviceInstallProfile } from '../../src/adb/archive/bundle-analyzer';
import { MockDeviceClient } from '../../src/adb/mock-client';
import {
  installPackageBundle,
  parseInstallFailure,
  parseWmDensityOutput,
  previewBundleInstallCommands,
} from '../../src/adb/services/installer';
import { buildSyntheticApkBytes, buildZipBytes, makeFile } from './helpers/apk-fixtures';

const PROFILE: DeviceInstallProfile = {
  apiLevel: 35,
  supportedAbis: ['arm64-v8a', 'armeabi-v7a'],
  densityDpi: 440,
  locales: ['zh-CN', 'en-US'],
};

function makeXapkWithObb() {
  const baseApk = buildSyntheticApkBytes({
    packageName: 'com.lyxii.testgame',
    versionCode: 200,
    versionName: '2.0.0',
    minSdkVersion: 24,
    targetSdkVersion: 35,
    labelLiteral: 'Test Game',
  });
  const arm64Split = buildSyntheticApkBytes({
    packageName: 'com.lyxii.testgame',
    versionCode: 200,
    splitName: 'config.arm64_v8a',
  });
  const x86Split = buildSyntheticApkBytes({
    packageName: 'com.lyxii.testgame',
    versionCode: 200,
    splitName: 'config.x86_64',
  });
  const obbBytes = new Uint8Array(4096).fill(0x5a);
  const zip = buildZipBytes([
    { name: 'com.lyxii.testgame.apk', data: baseApk, method: 0 },
    { name: 'config.arm64_v8a.apk', data: arm64Split, method: 8 },
    { name: 'config.x86_64.apk', data: x86Split, method: 8 },
    { name: 'Android/obb/com.lyxii.testgame/main.200.com.lyxii.testgame.obb', data: obbBytes, method: 8 },
  ]);
  return { file: makeFile(zip, 'testgame.xapk'), obbBytes };
}

describe('Bundle installer & OBB transfer service', () => {
  it('streams only compatible splits and writes XAPK OBB cleanly', async () => {
    const client = new MockDeviceClient();
    const { file, obbBytes } = makeXapkWithObb();
    const bundle = await analyzePackageFiles([file], PROFILE);

    const selected = new Set(bundle.splits.filter((s) => s.selectedByDefault).map((s) => s.id));
    expect(selected.size).toBe(2); // base + arm64_v8a, x86_64 excluded

    const preview = previewBundleInstallCommands({
      userId: 0,
      selectedSplits: bundle.splits.filter((s) => selected.has(s.id)),
      obbs: bundle.obbs,
      installObbs: true,
    });
    expect(preview).toContain('pm install-create --user 0');
    expect(preview).toContain('base.apk');
    expect(preview).not.toContain('x86_64');
    expect(preview).toContain('/sdcard/Android/obb/com.lyxii.testgame/main.200.com.lyxii.testgame.obb');

    const stages: string[] = [];
    const result = await installPackageBundle(client, bundle, {
      userId: 0,
      selectedSplitIds: selected,
      installObbs: true,
      onProgress: (p) => {
        if (stages[stages.length - 1] !== p.stage) stages.push(p.stage);
      },
    });

    expect(result.apkCommitted).toBe(true);
    expect(result.installedSplits).toBe(2);
    expect(result.obbSummary).toMatchObject({
      attempted: true,
      total: 1,
      written: 1,
      skipped: 0,
      cancelled: false,
    });
    expect(stages).toEqual(['creating', 'streaming_apk', 'committing', 'transferring_obb']);

    const obbStat = await client.stat('/sdcard/Android/obb/com.lyxii.testgame/main.200.com.lyxii.testgame.obb');
    expect(obbStat?.size).toBe(obbBytes.byteLength);
  });

  it('handles OBB conflicts with skip, overwrite, and cancel (returning partial success on cancel)', async () => {
    const client = new MockDeviceClient();
    const { file, obbBytes } = makeXapkWithObb();
    const bundle = await analyzePackageFiles([file], PROFILE);
    const selected = new Set(bundle.splits.filter((s) => s.selectedByDefault).map((s) => s.id));

    // Pre-seed an existing OBB file with different content
    await client.writeFileStream({
      filename: '/sdcard/Android/obb/com.lyxii.testgame/main.200.com.lyxii.testgame.obb',
      stream: new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([9, 9, 9]));
          c.close();
        },
      }),
    });

    // 1. Skip preserves existing file
    const skipped = await installPackageBundle(client, bundle, {
      userId: 0,
      selectedSplitIds: selected,
      installObbs: true,
      resolveObbConflict: async () => ({ action: 'skip', applyToAll: false }),
    });
    expect(skipped.apkCommitted).toBe(true);
    expect(skipped.obbSummary.skipped).toBe(1);
    expect(skipped.obbSummary.written).toBe(0);
    expect((await client.stat('/sdcard/Android/obb/com.lyxii.testgame/main.200.com.lyxii.testgame.obb'))?.size).toBe(3);

    // 2. Cancel reports partial success (APK committed, OBB cancelled)
    const cancelled = await installPackageBundle(client, bundle, {
      userId: 0,
      selectedSplitIds: selected,
      installObbs: true,
      resolveObbConflict: async () => ({ action: 'cancel', applyToAll: false }),
    });
    expect(cancelled.apkCommitted).toBe(true);
    expect(cancelled.obbSummary.cancelled).toBe(true);
    expect((await client.stat('/sdcard/Android/obb/com.lyxii.testgame/main.200.com.lyxii.testgame.obb'))?.size).toBe(3);

    // 3. Overwrite replaces existing file atomically
    const overwritten = await installPackageBundle(client, bundle, {
      userId: 0,
      selectedSplitIds: selected,
      installObbs: true,
      resolveObbConflict: async () => ({ action: 'overwrite', applyToAll: false }),
    });
    expect(overwritten.obbSummary.written).toBe(1);
    expect((await client.stat('/sdcard/Android/obb/com.lyxii.testgame/main.200.com.lyxii.testgame.obb'))?.size).toBe(
      obbBytes.byteLength,
    );
  });

  it('abandons install session when streaming fails or is cancelled mid-transfer', async () => {
    const client = new MockDeviceClient();
    const { file } = makeXapkWithObb();
    const bundle = await analyzePackageFiles([file], PROFILE);
    const selected = new Set(bundle.splits.filter((s) => s.selectedByDefault).map((s) => s.id));

    const execSpy = vi.spyOn(client, 'exec');
    const origWrite = client.execWithStdin.bind(client);
    vi.spyOn(client, 'execWithStdin').mockImplementationOnce(async () => ({
      stdout: 'Failure [INSTALL_FAILED_INSUFFICIENT_STORAGE]',
      stderr: '',
      exitCode: 1,
      protocol: 'shell-v2',
      commandPreview: 'adb shell pm install-write ...',
    }));

    await expect(
      installPackageBundle(client, bundle, { userId: 0, selectedSplitIds: selected }),
    ).rejects.toThrow(/INSTALL_FAILED_INSUFFICIENT_STORAGE/);

    const abandoned = execSpy.mock.calls.some(
      (call) => call[0]?.[0] === 'pm' && call[0]?.[1] === 'install-abandon',
    );
    expect(abandoned).toBe(true);

    // Also test cancellation during streaming
    vi.spyOn(client, 'execWithStdin').mockImplementation(origWrite);
    const abortCtrl = new AbortController();
    execSpy.mockClear();
    await expect(
      installPackageBundle(client, bundle, {
        userId: 0,
        selectedSplitIds: selected,
        signal: abortCtrl.signal,
        onProgress: (p) => {
          if (p.stage === 'streaming_apk') abortCtrl.abort();
        },
      }),
    ).rejects.toThrow(/cancel/i);
    expect(
      execSpy.mock.calls.some(
        (call) => call[0]?.[0] === 'pm' && call[0]?.[1] === 'install-abandon',
      ),
    ).toBe(true);
  });

  it('parses INSTALL_FAILED codes and wm density output accurately', () => {
    expect(parseInstallFailure('Failure [INSTALL_FAILED_VERSION_DOWNGRADE]').code).toBe('VERSION_DOWNGRADE');
    expect(parseInstallFailure('Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Signatures do not match]').code).toBe(
      'UPDATE_INCOMPATIBLE',
    );
    expect(parseInstallFailure('Failure [INSTALL_FAILED_DEPRECATED_SDK_VERSION: targetSdk]').code).toBe(
      'DEPRECATED_SDK_VERSION',
    );
    expect(parseWmDensityOutput('Physical density: 480\nOverride density: 420\n')).toBe(420);
    expect(parseWmDensityOutput('Physical density: 440\n')).toBe(440);
  });
});
