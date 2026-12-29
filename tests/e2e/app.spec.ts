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
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await page.evaluate(() => document.fonts.ready);

    // 1. Disconnected state renders cleanly with zero external network calls
    await expect(page.getByTestId('connection-gate')).toBeVisible();
    await expect(page.getByTestId('connect-mock-btn')).toBeVisible();
    // Desktop must hide mobile-only transfer trigger in TopAppBar
    await expect(page.locator('.top-app-bar__mobile-transfer')).toBeHidden();

    // Ensure Light theme + zh-CN for first pass screenshots
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
    const langToggle = page.getByTestId('lang-toggle');
    await expect(page).toHaveTitle(/Web ADB for Android/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /install APKs/);
    const initialLang = await page.locator('html').getAttribute('lang');
    await langToggle.click();
    const toggledLang = await page.locator('html').getAttribute('lang');
    expect(toggledLang).not.toBe(initialLang);
    if (toggledLang !== 'zh-CN') {
      await langToggle.click();
    }
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await expect(page).toHaveTitle(/Web ADB 在线安卓设备管理工具/);
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /安装 APK/);
    await expect(page.locator('h1')).toHaveCount(1);

    if (shotsDir) {
      await page.screenshot({ path: `${shotsDir}/m3e-01-disconnected-light-zh.png` });
    }

    // 2. Toggle theme button check
    const themeToggle = page.getByTestId('theme-toggle');
    await themeToggle.click();
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await themeToggle.click(); // back to system/light
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });

    // 3. Connect isolated mock device & inspect Expressive Bento Overview (Light zh-CN + Expanded Rail)
    await page.getByTestId('connect-mock-btn').click();
    await expect(page.getByTestId('overview-page')).toBeVisible();
    await expect(page.locator('h1')).toHaveCount(1);
    await expect(page.locator('h1.top-app-bar__title')).toBeVisible();
    await expect(page.getByTestId('device-status-pill')).toContainText('MockTest-13');
    await expect(page.getByTestId('overview-drop-zone')).toBeVisible();
    if (shotsDir) {
      await page.waitForTimeout(450);
      await page.screenshot({ path: `${shotsDir}/m3e-02-overview-light-zh.png` });
    }

    // Check English + Dark theme on Overview & expanded rail
    await page.getByRole('button', { name: '展开导航栏' }).click();
    await langToggle.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    if (shotsDir) {
      await page.waitForTimeout(480);
      await page.screenshot({ path: `${shotsDir}/m3e-03-overview-dark-en-expanded.png` });
    }
    // Restore collapsed rail, Light theme, zh-CN for remaining checks
    await page.getByRole('button', { name: 'Collapse navigation rail' }).click();
    await page.waitForFunction(() => {
      const rail = document.querySelector('.nav-rail');
      return rail !== null && rail.getBoundingClientRect().width <= 96;
    });
    await langToggle.click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });

    // 4. File Manager workflow: also verify Navigation Rail press & switch NEVER overshoots border-radius to 0px
    const filesNavBtn = page.getByRole('button', { name: '文件管理' });
    const filesPill = filesNavBtn.locator('.nav-rail__item-pill');
    const box = await filesNavBtn.boundingBox();
    expect(box).not.toBeNull();

    // Press, hold through peak fast-spatial overshoot, release, and sample computed border-radius every frame
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.down();
    const pressRadii = await filesPill.evaluate(async (el) => {
      const samples: number[] = [];
      for (let i = 0; i < 16; i += 1) {
        samples.push(Number.parseFloat(getComputedStyle(el).borderTopLeftRadius));
        await new Promise((r) => requestAnimationFrame(r));
      }
      return samples;
    });
    await page.mouse.up();
    const releaseRadii = await filesPill.evaluate(async (el) => {
      const samples: number[] = [];
      for (let i = 0; i < 16; i += 1) {
        samples.push(Number.parseFloat(getComputedStyle(el).borderTopLeftRadius));
        await new Promise((r) => requestAnimationFrame(r));
      }
      return samples;
    });
    expect(Math.min(...pressRadii, ...releaseRadii)).toBeGreaterThanOrEqual(8);
    await expect(page.getByTestId('file-manager-page')).toBeVisible();
    await expect(page.getByText('Download', { exact: true })).toBeVisible();

    // Select Download -> Expressive Floating Toolbar appears at bottom-center with zero row shift
    await page.getByText('Download', { exact: true }).click();
    await expect(page.getByTestId('fm-selection-bar')).toBeVisible();
    if (shotsDir) {
      await page.waitForTimeout(420);
      await page.screenshot({ path: `${shotsDir}/m3e-04-files-light-floating-bar.png` });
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

    // 5. Telemetry Manager workflow (Dark mode)
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark';
    });
    await page.getByRole('button', { name: '遥测组件' }).click();
    await expect(page.getByTestId('telemetry-page')).toBeVisible();
    const telemetryLeftBefore = (await page.getByTestId('telemetry-page').boundingBox())!.x;
    await expect(page.getByTestId('oem-protection-notice')).toBeVisible();
    await expect(page.getByTestId('telemetry-rule-cross-vendor-systemhelper')).toBeVisible();
    await expect(page.getByTestId('telemetry-rule-coloros-olc')).toBeVisible();
    // Verify zero horizontal shift (scrollbar-gutter: stable) as async scan populates tall list
    const telemetryLeftAfter = (await page.getByTestId('telemetry-page').boundingBox())!.x;
    expect(Math.abs(telemetryLeftAfter - telemetryLeftBefore)).toBeLessThanOrEqual(0.5);
    if (shotsDir) {
      await page.waitForTimeout(420);
      await page.screenshot({ path: `${shotsDir}/m3e-05-telemetry-dark-zh.png` });
    }

    // Attempt uninstalling ROM-protected com.oplus.olc -> must honestly show verification failure
    await page
      .getByTestId('telemetry-rule-coloros-olc')
      .getByRole('button', { name: '为当前用户卸载' })
      .click();
    await expect(page.locator('.cmd-preview__code')).toContainText('pm uninstall --user 0 --versionCode 150000021 com.oplus.olc');
    await page.locator('.md-dialog').getByRole('button', { name: '为当前用户卸载' }).click();
    await expect(page.locator('.md-dialog')).toContainText('系统明确拦截了对受保护组件的操作');
    await page.locator('.md-dialog').getByRole('button', { name: '关闭' }).click();

    // 6. Shizuku One-Click Starter workflow (Light mode)
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light';
    });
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
      await page.screenshot({ path: `${shotsDir}/m3e-06-shizuku-light-running.png` });
    }

    // 7. App Manager workflow + Narrow viewport (1024x768) check
    await page.getByRole('button', { name: '应用管理' }).click();
    await expect(page.getByTestId('apps-page')).toBeVisible();
    await expect(page.getByText('org.mozilla.firefox')).toBeVisible();
    if (shotsDir) {
      await page.waitForTimeout(420);
      await page.screenshot({ path: `${shotsDir}/m3e-07-apps-light.png` });
    }
    await page.getByRole('button', { name: '系统应用' }).click();
    await expect(page.getByText('com.android.settings')).toBeVisible();

    // Narrow viewport check on Overview
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.getByRole('button', { name: '设备概览' }).click();
    await expect(page.getByTestId('overview-page')).toBeVisible();
    if (shotsDir) {
      await page.waitForTimeout(420);
      await page.screenshot({ path: `${shotsDir}/m3e-08-overview-1024.png` });
    }

    // 8. Disconnect cleanly
    await page.getByRole('button', { name: '断开连接' }).click();
    await expect(page.getByTestId('connection-gate')).toBeVisible();

    expect(externalRequests).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
