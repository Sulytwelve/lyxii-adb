import { describe, expect, it, vi } from 'vitest';
import { analyzePackageFiles, type DeviceInstallProfile } from '../../src/adb/archive/bundle-analyzer';
import { MockDeviceClient } from '../../src/adb/mock-client';
import {
  installPackageBundle,
  parseInstallFailure,
  parseWmDensityOutput,
  previewBundleInstallCommands,
  queryDeviceInstallProfile,
  transferBundleObbs,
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
  it('warns about target API 23 on Android 15 but not Android 14', async () => {
    const file = makeFile(buildSyntheticApkBytes({
      packageName: 'dev.lyxii.legacy', versionCode: 1, targetSdkVersion: 23,
    }), 'legacy.apk');
    for (const apiLevel of [34, 35]) {
      const bundle = await analyzePackageFiles([file], { ...PROFILE, apiLevel });
      expect(bundle.issues.some(issue => issue.code === 'LOW_TARGET_SDK_ANDROID_14')).toBe(apiLevel === 35);
    }
  });

  it('queries locale for the installation user', async () => {
    const client = new MockDeviceClient();
    const exec = vi.spyOn(client, 'exec');
    await queryDeviceInstallProfile(client, null, 10);
    expect(exec).toHaveBeenCalledWith(['settings', '--user', '10', 'get', 'system', 'system_locales']);
  });

  it('rejects short write acknowledgements and abandons before commit', async () => {
    const client = new MockDeviceClient();
    const bundle = await analyzePackageFiles([makeXapkWithObb().file], PROFILE);
    const exec = vi.spyOn(client, 'exec');
    vi.spyOn(client, 'execWithStdin').mockResolvedValueOnce({
      stdout: 'Success: streamed 1 bytes', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: '',
    });
    await expect(installPackageBundle(client, bundle, {
      userId: 0, selectedSplitIds: new Set(bundle.splits.map(s => s.id)),
    })).rejects.toThrow('Incomplete write');
    expect(exec.mock.calls.some(([argv]) => argv[1] === 'install-commit')).toBe(false);
    expect(exec).toHaveBeenCalledWith(['pm', 'install-abandon', expect.any(String)]);
  });

  it('explicitly disallows replacement in both preview and execution', async () => {
    const client = new MockDeviceClient();
    const bundle = await analyzePackageFiles([makeXapkWithObb().file], PROFILE);
    const selectedSplits = bundle.splits.filter(s => s.selectedByDefault);
    const options = { userId: 10, replaceExisting: false, installObbs: false };
    const preview = previewBundleInstallCommands({ ...options, selectedSplits, obbs: [] });
    const exec = vi.spyOn(client, 'exec');
    await installPackageBundle(client, bundle, { ...options, selectedSplitIds: new Set(selectedSplits.map(s => s.id)) });
    expect(exec.mock.calls[0]![0]).toContain('-R');
    expect(exec.mock.calls[0]![0]).not.toContain('-r');
    expect(preview.split('\n')[0]).toContain(' -R');
  });

  it.each(['lost', 'blank'])('does not abandon or write OBB after a %s commit response', async mode => {
    const client = new MockDeviceClient();
    const bundle = await analyzePackageFiles([makeXapkWithObb().file], PROFILE);
    const run = client.exec.bind(client);
    const exec = vi.spyOn(client, 'exec').mockImplementation(async argv => {
      const result = await run(argv);
      if (argv[1] !== 'install-commit') return result;
      if (mode === 'lost') throw new Error('Connection lost');
      return { ...result, stdout: '' };
    });
    const write = vi.spyOn(client, 'writeFileStream');
    await expect(installPackageBundle(client, bundle, {
      userId: 0, selectedSplitIds: new Set(bundle.splits.map(s => s.id)), installObbs: true,
    })).rejects.toMatchObject({ code: 'INSTALL_COMMIT_UNKNOWN' });
    expect(exec.mock.calls.filter(([argv]) => argv[1] === 'install-commit')).toHaveLength(1);
    expect(exec.mock.calls.some(([argv]) => argv[1] === 'install-abandon')).toBe(false);
    expect(write).not.toHaveBeenCalled();
  });

  it('honors cancellation at the final pre-commit callback', async () => {
    const client = new MockDeviceClient();
    const bundle = await analyzePackageFiles([makeXapkWithObb().file], PROFILE);
    const exec = vi.spyOn(client, 'exec');
    const controller = new AbortController();
    await expect(installPackageBundle(client, bundle, {
      userId: 0, selectedSplitIds: new Set(bundle.splits.map(s => s.id)), signal: controller.signal,
      onProgress: p => { if (p.stage === 'committing') controller.abort(); },
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(exec.mock.calls.some(([argv]) => argv[1] === 'install-commit')).toBe(false);
    expect(exec).toHaveBeenCalledWith(['pm', 'install-abandon', expect.any(String)]);
  });

  it.each(['secondary user', 'unverified package'])('blocks OBB writes for a %s, including retries', async (reason) => {
    const client = new MockDeviceClient();
    const bundle = await analyzePackageFiles([makeXapkWithObb().file], PROFILE);
    const userId = reason === 'secondary user' ? 10 : 0;
    if (reason === 'unverified package') {
      bundle.splits.find((split) => split.role === 'base')!.manifest = null;
    }
    const exec = vi.spyOn(client, 'exec');
    const write = vi.spyOn(client, 'writeFileStream');
    const selectedSplitIds = new Set(bundle.splits.filter((split) => split.selectedByDefault).map((split) => split.id));

    await expect(installPackageBundle(client, bundle, { userId, selectedSplitIds, installObbs: true }))
      .rejects.toThrow(/verified base APK package/);
    await expect(transferBundleObbs(client, bundle, { userId }))
      .resolves.toMatchObject({ written: 0, errorMessage: expect.stringContaining('verified base APK') });
    expect(exec).not.toHaveBeenCalled();

    await expect(installPackageBundle(client, bundle, { userId, selectedSplitIds }))
      .resolves.toMatchObject({ apkCommitted: true, obbSummary: { attempted: false } });
    expect(write).not.toHaveBeenCalled();
  });

  it('does not report success when a same-size OBB arrives and no-clobber leaves the staged file', async () => {
    const client = new MockDeviceClient();
    const { file, obbBytes } = makeXapkWithObb();
    const bundle = await analyzePackageFiles([file], PROFILE);
    const target = bundle.obbs[0]!.deviceTargetPath;
    const otherBytes = new Uint8Array(obbBytes.length).fill(9);
    const exec = client.exec.bind(client);
    let stagedPath: string | undefined;
    vi.spyOn(client, 'exec').mockImplementation(async (argv) => {
      if (argv[0] !== 'mv') return exec(argv);
      stagedPath = argv[argv.length - 2];
      await client.writeFileStream({
        filename: target,
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(otherBytes);
            controller.close();
          },
        }),
      });
      return { stdout: '', stderr: '', exitCode: 0, protocol: 'shell-v2', commandPreview: '' };
    });

    await expect(transferBundleObbs(client, bundle, { userId: 0 })).resolves.toMatchObject({
      written: 0,
      failedFile: bundle.obbs[0]!.fileName,
    });
    expect(stagedPath).toBeDefined();
    expect(await client.stat(stagedPath!)).toBeNull();
    expect(await client.stat(target)).toMatchObject({ size: otherBytes.length });
  });

  it('cleans the staged OBB when cancelled during final verification', async () => {
    const client = new MockDeviceClient();
    const bundle = await analyzePackageFiles([makeXapkWithObb().file], PROFILE);
    const controller = new AbortController();
    const stat = client.stat.bind(client);
    const exec = vi.spyOn(client, 'exec');
    let stagedPath: string | undefined;
    vi.spyOn(client, 'stat').mockImplementation(async (path) => {
      const entry = await stat(path);
      if (entry?.type === 'file' && path.endsWith('.part')) {
        stagedPath = path;
        controller.abort();
      }
      return entry;
    });

    await expect(transferBundleObbs(client, bundle, { userId: 0, signal: controller.signal }))
      .resolves.toMatchObject({ written: 0, cancelled: true });
    expect(stagedPath).toBeDefined();
    expect(await stat(stagedPath!)).toBeNull();
    expect(exec.mock.calls.some(([argv]) => argv[0] === 'mv')).toBe(false);
  });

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
