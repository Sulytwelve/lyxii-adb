import { describe, expect, it } from 'vitest';
import { parseBinaryAndroidManifest } from '../../src/adb/archive/axml-parser';
import {
  analyzePackageFiles,
  type DeviceInstallProfile,
} from '../../src/adb/archive/bundle-analyzer';
import {
  buildBinaryManifestBytes,
  buildSyntheticApkBytes,
  buildZipBytes,
  makeFile,
} from './helpers/apk-fixtures';

const DEVICE_ARM64_ZH: DeviceInstallProfile = {
  apiLevel: 35,
  supportedAbis: ['arm64-v8a', 'armeabi-v7a', 'armeabi'],
  densityDpi: 440,
  locales: ['zh-CN', 'en-US'],
};

describe('Binary AndroidManifest.xml (AXML) parser', () => {
  it('parses UTF-8 and UTF-16LE manifests including 64-bit versionCodeMajor and split fields', () => {
    for (const utf16 of [false, true]) {
      const bytes = buildBinaryManifestBytes({
        packageName: 'dev.lyxii.sample',
        versionCode: 42,
        versionCodeMajor: 2,
        versionName: '3.1.4',
        minSdkVersion: 26,
        targetSdkVersion: 35,
        splitName: 'config.arm64_v8a',
        configForSplit: 'feature_camera',
        labelLiteral: 'Sample App',
        utf16,
      });

      const parsed = parseBinaryAndroidManifest(bytes);
      expect(parsed.packageName).toBe('dev.lyxii.sample');
      expect(parsed.versionCode).toBe(42);
      expect(parsed.versionCodeLong).toBe(((2n << 32n) | 42n).toString(10));
      expect(parsed.versionName).toBe('3.1.4');
      expect(parsed.minSdkVersion).toBe(26);
      expect(parsed.targetSdkVersion).toBe(35);
      expect(parsed.splitName).toBe('config.arm64_v8a');
      expect(parsed.configForSplit).toBe('feature_camera');
      expect(parsed.applicationLabel).toBe('Sample App');
    }
  });

  it('keeps applicationLabel null when manifest stores a @resource reference', () => {
    const bytes = buildBinaryManifestBytes({
      packageName: 'dev.lyxii.reslabel',
      versionCode: 10,
      labelResRef: 0x7f110001,
    });
    const parsed = parseBinaryAndroidManifest(bytes);
    expect(parsed.applicationLabel).toBeNull();
  });

  it('rejects non-AXML or truncated binary manifests', () => {
    expect(() => parseBinaryAndroidManifest(new TextEncoder().encode('<manifest/>'))).toThrow();
    expect(() => parseBinaryAndroidManifest(new Uint8Array([3, 0, 8, 0]))).toThrow();
  });
});

describe('Bundle analyzer & Split APK device compatibility matcher', () => {
  it('selects only compatible ABI, density, and locale splits from an .apks bundle', async () => {
    const baseApk = buildSyntheticApkBytes({
      packageName: 'org.example.app',
      versionCode: 500,
      versionName: '5.0.0',
      minSdkVersion: 24,
      targetSdkVersion: 35,
      labelLiteral: 'Example App',
    });
    const arm64Apk = buildSyntheticApkBytes(
      { packageName: 'org.example.app', versionCode: 500, splitName: 'config.arm64_v8a' },
      [{ name: 'lib/arm64-v8a/libcore.so', data: new Uint8Array([0x7f, 0x45, 0x4c, 0x46]) }],
    );
    const arm32Apk = buildSyntheticApkBytes(
      { packageName: 'org.example.app', versionCode: 500, splitName: 'config.armeabi_v7a' },
      [{ name: 'lib/armeabi-v7a/libcore.so', data: new Uint8Array([0x7f, 0x45, 0x4c, 0x46]) }],
    );
    const x86Apk = buildSyntheticApkBytes(
      { packageName: 'org.example.app', versionCode: 500, splitName: 'config.x86_64' },
      [{ name: 'lib/x86_64/libcore.so', data: new Uint8Array([0x7f, 0x45, 0x4c, 0x46]) }],
    );
    const xhdpiApk = buildSyntheticApkBytes({
      packageName: 'org.example.app',
      versionCode: 500,
      splitName: 'config.xhdpi',
    });
    const xxhdpiApk = buildSyntheticApkBytes({
      packageName: 'org.example.app',
      versionCode: 500,
      splitName: 'config.xxhdpi',
    });
    const xxxhdpiApk = buildSyntheticApkBytes({
      packageName: 'org.example.app',
      versionCode: 500,
      splitName: 'config.xxxhdpi',
    });
    const zhApk = buildSyntheticApkBytes({
      packageName: 'org.example.app',
      versionCode: 500,
      splitName: 'config.zh',
    });
    const jaApk = buildSyntheticApkBytes({
      packageName: 'org.example.app',
      versionCode: 500,
      splitName: 'config.ja',
    });

    const apksBytes = buildZipBytes([
      { name: 'splits/base-master.apk', data: baseApk, method: 0 },
      { name: 'splits/base-arm64_v8a.apk', data: arm64Apk, method: 0 },
      { name: 'splits/base-armeabi_v7a.apk', data: arm32Apk, method: 0 },
      { name: 'splits/base-x86_64.apk', data: x86Apk, method: 0 },
      { name: 'splits/base-xhdpi.apk', data: xhdpiApk, method: 0 },
      { name: 'splits/base-xxhdpi.apk', data: xxhdpiApk, method: 0 },
      { name: 'splits/base-xxxhdpi.apk', data: xxxhdpiApk, method: 0 },
      { name: 'splits/base-zh.apk', data: zhApk, method: 0 },
      { name: 'splits/base-ja.apk', data: jaApk, method: 0 },
    ]);

    const bundle = await analyzePackageFiles([makeFile(apksBytes, 'example.apks')], DEVICE_ARM64_ZH);
    expect(bundle.format).toBe('apks');
    expect(bundle.packageName).toBe('org.example.app');
    expect(bundle.appLabel).toBe('Example App');
    expect(bundle.hasBlockingError).toBe(false);

    const selectedNames = bundle.splits.filter((s) => s.selectedByDefault).map((s) => s.displayName);
    expect(selectedNames).toEqual([
      'splits/base-master.apk',
      'splits/base-arm64_v8a.apk',
      'splits/base-xxhdpi.apk',
      'splits/base-zh.apk',
    ]);

    const arm32 = bundle.splits.find((s) => s.displayName.includes('armeabi_v7a'))!;
    expect(arm32.reason).toBe('abi_lower_priority');
    const x86 = bundle.splits.find((s) => s.displayName.includes('x86_64'))!;
    expect(x86.reason).toBe('abi_mismatch');
    const ja = bundle.splits.find((s) => s.displayName.includes('base-ja'))!;
    expect(ja.reason).toBe('locale_not_needed');
  });

  it('parses .xapk bundles with OBB files and rejects mismatched OBB package directories', async () => {
    const baseApk = buildSyntheticApkBytes({
      packageName: 'com.game.demo',
      versionCode: 100,
      versionName: '1.0',
      minSdkVersion: 24,
      targetSdkVersion: 34,
    });
    const manifestJson = new TextEncoder().encode(
      JSON.stringify({
        package_name: 'com.game.demo',
        name: 'Demo Game',
        version_code: '100',
        version_name: '1.0',
      }),
    );

    const validXapk = buildZipBytes([
      { name: 'manifest.json', data: manifestJson, method: 8 },
      { name: 'com.game.demo.apk', data: baseApk, method: 0 },
      {
        name: 'Android/obb/com.game.demo/main.100.com.game.demo.obb',
        data: new Uint8Array([1, 2, 3, 4]),
        method: 0,
      },
    ]);

    const analyzed = await analyzePackageFiles([makeFile(validXapk, 'demo.xapk')], DEVICE_ARM64_ZH);
    expect(analyzed.format).toBe('xapk');
    expect(analyzed.appLabel).toBe('Demo Game');
    expect(analyzed.obbs).toHaveLength(1);
    expect(analyzed.obbs[0]!.deviceTargetPath).toBe(
      '/sdcard/Android/obb/com.game.demo/main.100.com.game.demo.obb',
    );

    const evilObbXapk = buildZipBytes([
      { name: 'com.game.demo.apk', data: baseApk, method: 0 },
      {
        name: 'Android/obb/com.other.app/main.100.com.other.app.obb',
        data: new Uint8Array([1, 2, 3]),
        method: 0,
      },
    ]);
    await expect(
      analyzePackageFiles([makeFile(evilObbXapk, 'bad-obb.xapk')], DEVICE_ARM64_ZH),
    ).rejects.toThrow(/does not match app package/i);
  });

  it('handles standard ZIP .apkm, rejects legacy encrypted .apkm and .aab, and flags SDK/ABI incompatibilities', async () => {
    const baseApk = buildSyntheticApkBytes(
      {
        packageName: 'com.vendor.tool',
        versionCode: 12,
        versionName: '1.2',
        minSdkVersion: 36,
        targetSdkVersion: 22,
      },
      [{ name: 'lib/x86_64/libonly.so', data: new Uint8Array([1, 2]) }],
    );
    const infoJson = new TextEncoder().encode(
      JSON.stringify({ pname: 'com.vendor.tool', app_name: 'Vendor Tool', release_version: '1.2' }),
    );
    const apkmBytes = buildZipBytes([
      { name: 'info.json', data: infoJson, method: 8 },
      { name: 'base.apk', data: baseApk, method: 8 },
    ]);

    const analyzed = await analyzePackageFiles([makeFile(apkmBytes, 'tool.apkm')], DEVICE_ARM64_ZH);
    expect(analyzed.format).toBe('apkm');
    expect(analyzed.hasBlockingError).toBe(true);
    expect(analyzed.issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['MIN_SDK_TOO_HIGH', 'LOW_TARGET_SDK_ANDROID_14', 'NO_MATCHING_ABI']),
    );

    const legacyApkm = makeFile(new Uint8Array(64).fill(0x99), 'old.apkm');
    await expect(analyzePackageFiles([legacyApkm], DEVICE_ARM64_ZH)).rejects.toThrow(/encrypted|standard ZIP/i);

    const aab = makeFile(new Uint8Array(64), 'app.aab');
    await expect(analyzePackageFiles([aab], DEVICE_ARM64_ZH)).rejects.toThrow(/\.aab/i);
  });

  it('blocks multi-APK selections with conflicting package names or missing base APK', async () => {
    const apkA = makeFile(buildSyntheticApkBytes({ packageName: 'com.one.app', versionCode: 1 }), 'a.apk');
    const apkB = makeFile(buildSyntheticApkBytes({ packageName: 'com.two.app', versionCode: 1 }), 'b.apk');
    const mismatch = await analyzePackageFiles([apkA, apkB], DEVICE_ARM64_ZH);
    expect(mismatch.hasBlockingError).toBe(true);
    expect(mismatch.issues.some((i) => i.code === 'PACKAGE_MISMATCH')).toBe(true);

    const splitOnly = makeFile(
      buildSyntheticApkBytes({ packageName: 'com.one.app', versionCode: 1, splitName: 'config.arm64_v8a' }),
      'split_config.arm64_v8a.apk',
    );
    const missingBase = await analyzePackageFiles([splitOnly, splitOnly], DEVICE_ARM64_ZH);
    expect(missingBase.hasBlockingError).toBe(true);
    expect(missingBase.issues.some((i) => i.code === 'MISSING_BASE_APK')).toBe(true);
  });
});
