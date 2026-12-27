import { expect, test } from '@playwright/test';

test.describe('Lyxii ADB end-to-end UI & workflow verification', () => {
  test('verifies zero external requests, bilingual & theme switches, and core pages via isolated mock harness', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const externalRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('request', (req) => {
      const url = req.url();
      if (!url.startsWith('http://127.0.0.1:4174') && !url.startsWith('blob:') && !url.startsWith('data:')) {
        externalRequests.push(url);
      }
    });

    const shotsDir = process.env.LYXII_SHOTS_DIR;
    await page.setViewportSize({ width: 1366, height: 860 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);

    // 1. Disconnected state renders cleanly with zero external network calls
    await expect(page.getByTestId('connection-gate')).toBeVisible();
    await expect(page.getByTestId('connect-mock-btn')).toBeVisible();
    if (shotsDir) {
      await page.screenshot({ path: `${shotsDir}/01-disconnected.png` });
    }

    // 2. Toggle theme & language (zh-CN <-> en)
    const themeToggle = page.getByTestId('theme-toggle');
    await themeToggle.click();
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await themeToggle.click(); // back to system/light

    const langToggle = page.getByTestId('lang-toggle');
    const initialLang = await page.locator('html').getAttribute('lang');
    await langToggle.click();
    const toggledLang = await page.locator('html').getAttribute('lang');
    expect(toggledLang).not.toBe(initialLang);
    // Switch to zh-CN for consistent screenshot & checks
    if (toggledLang !== 'zh-CN') {
      await langToggle.click();
    }
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');

    // 3. Connect isolated mock device & inspect Overview
    await page.getByTestId('connect-mock-btn').click();
    await expect(page.getByTestId('overview-page')).toBeVisible();
    await expect(page.getByTestId('device-status-pill')).toContainText('MockTest-13');
    await expect(page.getByTestId('overview-drop-zone')).toBeVisible();
    if (shotsDir) {
      await page.screenshot({ path: `${shotsDir}/02-overview-light.png` });
    }

    // 4. File Manager workflow: browse, create folder, switch grid/list, preview PNG, delete folder
    await page.getByRole('button', { name: '文件管理' }).click();
    await expect(page.getByTestId('file-manager-page')).toBeVisible();
    await expect(page.getByText('Download', { exact: true })).toBeVisible();
    if (shotsDir) {
      await page.screenshot({ path: `${shotsDir}/03-files-light.png` });
    }

    // Create folder via dialog with command preview
    await page.getByTestId('fm-new-folder-btn').click();
    const folderInput = page.locator('.md-dialog input[type="text"]');
    await folderInput.fill('LyxiiTestFolder');
    await expect(page.locator('.cmd-preview__code')).toContainText('mkdir -p -- /sdcard/LyxiiTestFolder');
    await page.locator('.md-dialog').getByRole('button', { name: '确认执行' }).click();
    await expect(page.getByText('LyxiiTestFolder')).toBeVisible();

    // Switch to Grid view and back to List view
    await page.getByRole('button', { name: '网格视图' }).click();
    await expect(page.locator('.fm-grid')).toBeVisible();
    await page.getByRole('button', { name: '列表视图' }).click();

    // Open DCIM and preview sample-photo.png
    await page.getByText('DCIM', { exact: true }).dblclick();
    await expect(page.getByText('sample-photo.png', { exact: true })).toBeVisible();
    await page.getByText('sample-photo.png', { exact: true }).dblclick();
    await expect(page.locator('.md-dialog img')).toBeVisible();
    await page.locator('.md-dialog').getByRole('button', { name: '关闭' }).click();

    // 5. Telemetry Manager workflow: OEM protection notice + exact rule verification (Dark mode check)
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    await page.getByRole('button', { name: '遥测组件' }).click();
    await expect(page.getByTestId('telemetry-page')).toBeVisible();
    await expect(page.getByTestId('oem-protection-notice')).toBeVisible();
    await expect(page.getByTestId('telemetry-rule-cross-vendor-systemhelper')).toBeVisible();
    await expect(page.getByTestId('telemetry-rule-coloros-olc')).toBeVisible();
    if (shotsDir) {
      await page.screenshot({ path: `${shotsDir}/04-telemetry-dark.png` });
    }

    // Attempt uninstalling ROM-protected com.oplus.olc -> must honestly show verification failure
    await page
      .getByTestId('telemetry-rule-coloros-olc')
      .getByRole('button', { name: '为当前用户卸载' })
      .click();
    await expect(page.locator('.cmd-preview__code')).toContainText('pm uninstall --user 0 com.oplus.olc');
    await page.locator('.md-dialog').getByRole('button', { name: '为当前用户卸载' }).click();
    await expect(page.locator('.md-dialog')).toContainText('状态校验未通过');
    await page.locator('.md-dialog').getByRole('button', { name: '关闭' }).click();

    // 6. Shizuku One-Click Starter workflow
    await page
      .getByRole('navigation', { name: 'Primary navigation' })
      .getByRole('button', { name: 'Shizuku 启动' })
      .click();
    await expect(page.getByTestId('shizuku-page')).toBeVisible();
    await expect(page.getByTestId('shizuku-service-badge')).toContainText('未运行');
    await page.getByTestId('shizuku-start-btn').click();
    await expect(page.getByTestId('shizuku-output')).toContainText('shizuku_server started');
    await expect(page.getByTestId('shizuku-service-badge')).toContainText('运行中');
    if (shotsDir) {
      await page.screenshot({ path: `${shotsDir}/05-shizuku-dark.png` });
    }

    // 7. App Manager workflow
    await page.getByRole('button', { name: '应用管理' }).click();
    await expect(page.getByTestId('apps-page')).toBeVisible();
    await expect(page.getByText('org.mozilla.firefox')).toBeVisible();
    await page.getByRole('button', { name: '系统应用' }).click();
    await expect(page.getByText('com.android.settings')).toBeVisible();

    // 8. Disconnect cleanly
    await page.getByRole('button', { name: '断开连接' }).click();
    await expect(page.getByTestId('connection-gate')).toBeVisible();

    expect(externalRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
