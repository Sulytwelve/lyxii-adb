import { expect, test } from '@playwright/test';
import { buildSyntheticApkBytes, buildZipBytes } from '../unit/helpers/apk-fixtures';

test.describe('APK / APKS / XAPK / APKM installer & OBB E2E flows', () => {
  test('requires explicit consent for legacy app options and clears them on file change', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('connect-mock-btn').click();
    await page.getByTestId('overview-drop-zone').waitFor();
    await page.getByRole('navigation').getByRole('button', { name: /Apps|应用管理/ }).click();
    await page.getByTestId('apps-install-btn').click();
    const choose = (name: string) => page.getByTestId('bundle-file-input').setInputFiles({
      name: name + '.apk', mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildSyntheticApkBytes({ packageName: 'dev.lyxii.' + name, versionCode: 1, targetSdkVersion: 22 })),
    });
    await choose('first');
    const options = page.locator('.install-options-grid input');
    await expect(options).toHaveCount(4);
    await expect(options.nth(3)).not.toBeChecked();
    for (const i of [1, 2, 3]) await options.nth(i).check();
    await choose('second');
    await expect(page.getByTestId('install-bundle-review')).toContainText('dev.lyxii.second');
    for (const i of [1, 2, 3]) await expect(options.nth(i)).not.toBeChecked();
  });

  test('blocks immediate resubmission when Android committed but the response was lost', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('connect-mock-btn').click();
    await page.getByTestId('overview-drop-zone').waitFor();
    await page.evaluate(async () => {
      const path = '/src/adb/mock-client.ts';
      const { MockDeviceClient } = await import(path);
      const original = MockDeviceClient.prototype.exec;
      MockDeviceClient.prototype.exec = async function (args: string[]) {
        const result = await original.call(this, args);
        if (args[1] === 'install-commit') throw new Error('Mock response lost');
        return result;
      };
    });
    await page.getByRole('navigation').getByRole('button', { name: /Apps|应用管理/ }).click();
    await page.getByTestId('apps-install-btn').click();
    await page.getByTestId('bundle-file-input').setInputFiles({
      name: 'base.apk', mimeType: 'application/octet-stream',
      buffer: Buffer.from(buildSyntheticApkBytes({ packageName: 'dev.lyxii.lost', versionCode: 1, targetSdkVersion: 35 })),
    });
    await page.getByTestId('install-submit-btn').click();
    await expect(page.getByTestId('install-failure-banner')).toContainText(/Installation result unknown|安装结果未确认/);
    await expect(page.getByTestId('install-submit-btn')).toBeDisabled();
    await expect(page.getByTestId('install-retry-obb-btn')).toHaveCount(0);
  });

  test('filters compatible splits from .apks, handles .xapk OBB conflicts (overwrite/skip/cancel only), and rejects .aab', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/');
    await page.getByTestId('connect-mock-btn').click();
    await page.getByTestId('overview-drop-zone').waitFor();

    // Open App Manager
    await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: /Apps|应用管理/ }).click();
    await expect(page.getByTestId('apps-page')).toBeVisible();

    // Open Install Dialog
    await page.getByTestId('apps-install-btn').click();
    const input = page.getByTestId('bundle-file-input');

    // 1. Reject .aab cleanly
    await input.setInputFiles({
      name: 'release.aab',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('not-an-apk'),
    });
    await expect(page.getByTestId('install-analyze-error')).toBeVisible();
    await expect(page.getByTestId('install-submit-btn')).toBeDisabled();

    // 2. Analyze an .apks bundle with mixed ABIs, densities, and locales
    const baseApk = buildSyntheticApkBytes({
      packageName: 'dev.lyxii.e2eapp',
      versionCode: 10,
      versionName: '1.0.0',
      minSdkVersion: 24,
      targetSdkVersion: 35,
      labelLiteral: 'E2E Split App',
    });
    const arm64Apk = buildSyntheticApkBytes({
      packageName: 'dev.lyxii.e2eapp',
      versionCode: 10,
      splitName: 'config.arm64_v8a',
    });
    const x86Apk = buildSyntheticApkBytes({
      packageName: 'dev.lyxii.e2eapp',
      versionCode: 10,
      splitName: 'config.x86_64',
    });
    const xxhdpiApk = buildSyntheticApkBytes({
      packageName: 'dev.lyxii.e2eapp',
      versionCode: 10,
      splitName: 'config.xxhdpi',
    });
    const zhApk = buildSyntheticApkBytes({
      packageName: 'dev.lyxii.e2eapp',
      versionCode: 10,
      splitName: 'config.zh',
    });
    const jaApk = buildSyntheticApkBytes({
      packageName: 'dev.lyxii.e2eapp',
      versionCode: 10,
      splitName: 'config.ja',
    });
    const apksBytes = buildZipBytes([
      { name: 'splits/base-master.apk', data: baseApk, method: 0 },
      { name: 'splits/base-arm64_v8a.apk', data: arm64Apk, method: 0 },
      { name: 'splits/base-x86_64.apk', data: x86Apk, method: 0 },
      { name: 'splits/base-xxhdpi.apk', data: xxhdpiApk, method: 0 },
      { name: 'splits/base-zh.apk', data: zhApk, method: 0 },
      { name: 'splits/base-ja.apk', data: jaApk, method: 0 },
    ]);

    await input.setInputFiles({
      name: 'e2eapp.apks',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(apksBytes),
    });

    const review = page.getByTestId('install-bundle-review');
    await expect(review).toBeVisible();
    await expect(review).toContainText('dev.lyxii.e2eapp');
    await expect(review).toContainText('E2E Split App');
    await expect(review).toContainText('splits/base-arm64_v8a.apk');
    await expect(review).toContainText('splits/base-xxhdpi.apk');
    await expect(review).toContainText('splits/base-zh.apk');
    // Incompatible splits are collapsed in skipped details, not checked
    await expect(review.locator('[data-testid^="install-split-"]')).toHaveCount(4);
    if (process.env.LYXII_NEW_SHOTS_DIR) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${process.env.LYXII_NEW_SHOTS_DIR}/qa-installer-apks-review.png` });
    }

    // Install compatible splits cleanly
    await page.getByTestId('install-submit-btn').click();
    await expect(review).toBeHidden();

    // 3. Install an .xapk with OBB, then install again to verify OBB conflict Overwrite/Skip/Cancel
    const xapkBytes = buildZipBytes([
      { name: 'dev.lyxii.e2egame.apk', data: buildSyntheticApkBytes({
        packageName: 'dev.lyxii.e2egame',
        versionCode: 7,
        versionName: '0.7',
        minSdkVersion: 24,
        targetSdkVersion: 35,
      }), method: 0 },
      {
        name: 'Android/obb/dev.lyxii.e2egame/main.7.dev.lyxii.e2egame.obb',
        data: new Uint8Array(2048).fill(0x2a),
        method: 8,
      },
    ]);

    // First install writes OBB with no conflict
    await page.getByTestId('apps-install-btn').click();
    await page.getByTestId('bundle-file-input').setInputFiles({
      name: 'e2egame.xapk',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(xapkBytes),
    });
    await expect(page.getByTestId('install-obb-section')).toBeVisible();
    await expect(page.getByTestId('install-obb-toggle')).toBeChecked();
    await page.getByTestId('install-submit-btn').click();
    await expect(page.getByTestId('install-bundle-review')).toBeHidden();

    // Second install triggers OBB conflict dialog
    await page.getByTestId('apps-install-btn').click();
    await page.getByTestId('bundle-file-input').setInputFiles({
      name: 'e2egame.xapk',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(xapkBytes),
    });
    await expect(page.getByTestId('install-obb-section')).toBeVisible();
    await page.getByTestId('install-submit-btn').click();

    const conflictDialog = page.getByRole('dialog').last();
    await expect(conflictDialog).toBeVisible();
    await expect(conflictDialog).toContainText('main.7.dev.lyxii.e2egame.obb');
    // Strictly 3 actions: Overwrite / Skip / Cancel (no keep-both rename!)
    await expect(conflictDialog.locator('.md-dialog__footer button')).toHaveCount(3);
    // Click Cancel (first button) -> partial success banner + Retry OBB button appear
    await conflictDialog.locator('.md-dialog__footer button').first().click();
    await expect(page.getByTestId('install-partial-result')).toBeVisible();
    await expect(page.getByTestId('install-retry-obb-btn')).toBeVisible();

    // Retry OBB -> choose Overwrite (last button) -> finishes cleanly and closes dialog
    await page.getByTestId('install-retry-obb-btn').click();
    const conflictRetry = page.getByRole('dialog').last();
    await expect(conflictRetry).toBeVisible();
    await conflictRetry.locator('.md-dialog__footer button').last().click();
    await expect(page.getByTestId('install-bundle-review')).toBeHidden();
  });
});
