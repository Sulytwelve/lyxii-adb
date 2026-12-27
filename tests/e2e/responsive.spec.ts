import { expect, test } from '@playwright/test';

const MOBILE_VIEWPORTS = [
  { name: '360', width: 360, height: 780 },
  { name: '390', width: 390, height: 844 },
  { name: '430', width: 430, height: 932 },
  { name: '600', width: 600, height: 860 },
] as const;

test.describe('Responsive mobile & narrow viewport verification (360–600px)', () => {
  for (const vp of MOBILE_VIEWPORTS) {
    test(`renders cleanly without title truncation or horizontal overflow at ${vp.width}x${vp.height}`, async ({
      page,
    }) => {
      const shotsDir = process.env.LYXII_MOBILE_SHOTS_DIR;
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/');
      await page.evaluate(() => document.fonts.ready);

      // Force zh-CN + Dark mode to directly compare against mobile dark inspection
      const options = page.getByTestId('options-trigger');
      const langToggle = page.getByTestId('compact-lang-toggle');
      if ((await page.locator('html').getAttribute('lang')) !== 'zh-CN') {
        await options.click();
        await langToggle.click();
        await page.keyboard.press('Escape');
      }
      await page.evaluate(() => {
        document.documentElement.dataset.theme = 'dark';
      });

      // 1. Check TopAppBar title is NOT truncated
      const titleEl = page.locator('.top-app-bar__title');
      await expect(titleEl).toBeVisible();
      const titleMetrics = await titleEl.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        text: el.textContent?.trim() ?? '',
      }));
      expect(titleMetrics.scrollWidth).toBeLessThanOrEqual(titleMetrics.clientWidth + 2);

      // 2. Check no horizontal overflow on Disconnected Connection Gate
      const docOverflowDisconnected = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(docOverflowDisconnected).toBeLessThanOrEqual(1);

      // 3. Check Connection Hero height is compact so content below is visible above the fold
      const heroBox = await page.locator('.conn-hero').boundingBox();
      expect(heroBox).not.toBeNull();
      // With test-mode mock button also present, keep total hero compact (<= 430px even on 360px)
      expect(heroBox!.height).toBeLessThanOrEqual(430);

      if (shotsDir) {
        await page.waitForTimeout(380);
        await page.screenshot({ path: `${shotsDir}/mobile-${vp.name}-disconnected-dark.png` });
      }

      // 4. Connect mock device -> check Connected Overview & Mobile Device Strip
      await page.getByTestId('connect-mock-btn').click();
      await expect(page.getByTestId('overview-page')).toBeVisible();
      await expect(page.getByTestId('mobile-device-strip')).toBeHidden();
      await options.click();
      await expect(page.getByTestId('mobile-device-strip')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(options).toBeFocused();

      const docOverflowOverview = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(docOverflowOverview).toBeLessThanOrEqual(1);

      if (shotsDir && (vp.width === 390 || vp.width === 600)) {
        await page.waitForTimeout(380);
        await page.screenshot({ path: `${shotsDir}/mobile-${vp.name}-overview-dark.png` });
      }

      // 5. File Manager + Floating Vibrant Toolbar fit inside narrow viewport
      await page.getByRole('button', { name: '文件管理' }).click();
      await expect(page.getByTestId('file-manager-page')).toBeVisible();
      await page.getByText('Download', { exact: true }).click();
      await expect(page.getByTestId('fm-selection-bar')).toBeVisible();
      const floatingBox = await page.getByTestId('fm-selection-bar').boundingBox();
      expect(floatingBox).not.toBeNull();
      expect(floatingBox!.x).toBeGreaterThanOrEqual(0);
      expect(floatingBox!.x + floatingBox!.width).toBeLessThanOrEqual(vp.width + 2);

      if (shotsDir && vp.width === 390) {
        await page.waitForTimeout(380);
        await page.screenshot({ path: `${shotsDir}/mobile-390-files-dark.png` });
      }

      // 6. Telemetry page title & zero overflow check (longest Chinese title: "厂商遥测组件管理")
      await page.getByRole('button', { name: '遥测组件' }).click();
      await expect(page.getByTestId('telemetry-page')).toBeVisible();
      const telemetryTitle = await titleEl.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(telemetryTitle.scrollWidth).toBeLessThanOrEqual(telemetryTitle.clientWidth + 2);

      if (shotsDir && vp.width === 390) {
        await page.evaluate(() => {
          document.documentElement.dataset.theme = 'light';
        });
        await page.waitForTimeout(380);
        await page.screenshot({ path: `${shotsDir}/mobile-390-telemetry-light.png` });
      }

      // 7. Bottom navigation bar pill press never flashes 0px sharp corner on mobile either
      const shizukuBtn = page
        .getByRole('navigation', { name: 'Primary navigation' })
        .getByRole('button', { name: 'Shizuku 启动' });
      const pill = shizukuBtn.locator('.nav-rail__item-pill');
      const btnBox = await shizukuBtn.boundingBox();
      expect(btnBox).not.toBeNull();
      await page.mouse.move(btnBox!.x + btnBox!.width / 2, btnBox!.y + btnBox!.height / 2);
      await page.mouse.down();
      const radii = await pill.evaluate(async (el) => {
        const out: number[] = [];
        for (let i = 0; i < 12; i += 1) {
          out.push(Number.parseFloat(getComputedStyle(el).borderTopLeftRadius));
          await new Promise((r) => requestAnimationFrame(r));
        }
        return out;
      });
      await page.mouse.up();
      expect(Math.min(...radii)).toBeGreaterThanOrEqual(8);
    });
  }
});
