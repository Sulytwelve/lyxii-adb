import { expect, test, type Page } from '@playwright/test';
import { buildSyntheticApkBytes } from '../unit/helpers/apk-fixtures';

async function connect(page: Page) {
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-drop-zone').waitFor();
}

async function shot(page: Page, name: string) {
  if (!process.env.LYXII_NEW_SHOTS_DIR) return;
  await page.waitForTimeout(400);
  await page.screenshot({ path: process.env.LYXII_NEW_SHOTS_DIR + '/shell-' + name + '.png' });
}

test('phone touch scrubbing previews without navigating until release and supports cancellation', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 }, locale: 'zh-CN' });
  await connect(page);
  const session = await page.context().newCDPSession(page);
  const bar = page.locator('.nav-rail__items');
  const buttons = bar.locator('button:visible');
  const hint = page.locator('.phone-nav-hint');
  const rect = (await bar.boundingBox())!;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', index = 0) =>
    session.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [
        { x: rect.x + rect.width * (index + 0.5) / 5, y: rect.y + rect.height / 2 },
      ],
    });
  await expect(buttons).toHaveCount(5);
  await touch('touchStart');
  await expect(hint).toHaveText('设备概览');
  await expect(hint).toBeInViewport({ ratio: 1 });
  await touch('touchMove', 4);
  await expect(hint).toHaveText('应用管理');
  await expect(hint).toBeInViewport({ ratio: 1 });
  await touch('touchMove', 3);
  await expect(hint).toHaveText('Shizuku 启动');
  await expect(page.getByTestId('overview-drop-zone')).toBeVisible();
  await shot(page, 'scrub');
  await touch('touchEnd');
  await expect(page.getByTestId('shizuku-page')).toBeVisible();
  await expect(hint).toHaveCount(0);
  await touch('touchStart', 3);
  await touch('touchMove', 0);
  await expect(hint).toHaveText('设备概览');
  await touch('touchCancel');
  await expect(hint).toHaveCount(0);
  await expect(page.getByTestId('shizuku-page')).toBeVisible();
  await buttons.nth(4).tap();
  await expect(page.getByTestId('apps-page')).toBeVisible();
  await shot(page, 'phonebar');
  await page.close();
});

test('tablet and desktop retain their navigation and keyboard transfer focus stays on controls', async ({ page }) => {
  await connect(page);
  for (const width of [600, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(page.locator('.phone-indicator')).toBeHidden();
    await expect(page.locator('.nav-rail__items button:visible')).toHaveCount(width === 600 ? 5 : 7);
  }
  const toggle = page.locator('.nav-rail__footer button');
  await toggle.press('Enter');
  const drawer = page.getByTestId('transfer-drawer');
  await expect(drawer.locator('.md-icon-btn')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(toggle).toBeFocused();
  await toggle.click();
  await expect(drawer).toBeVisible();
  await expect(drawer).not.toBeFocused();
  await expect(drawer).toHaveCSS('outline-style', 'none');
  await shot(page, 'drawer');
});

test('install review scrolls only in the body with the footer fully visible', async ({ page }) => {
  await connect(page);
  await page.locator('.nav-rail__items button').nth(4).click();
  await page.getByTestId('apps-install-btn').click();
  await page.getByTestId('bundle-file-input').setInputFiles({
    name: 'sample.apk', mimeType: 'application/octet-stream',
    buffer: Buffer.from(buildSyntheticApkBytes({ packageName: 'dev.lyxii.sample', versionCode: 1 })),
  });
  await page.getByTestId('install-bundle-review').waitFor();
  const dialog = page.getByRole('dialog');
  await dialog.locator('summary').filter({ hasText: /ADB/ }).click();
  for (const [width, height] of [[1440, 736], [390, 760], [680, 330]] as const) {
    await page.setViewportSize({ width, height });
    const body = dialog.locator('.md-dialog__body');
    await body.evaluate(e => { e.scrollTop = e.scrollHeight; });
    if (width === 390) expect(await body.evaluate(e => e.scrollTop)).toBeGreaterThan(0);
    const footer = dialog.locator('.md-dialog__footer');
    expect(await footer.evaluate(e => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1);
    await expect(dialog.locator('.md-dialog__footer')).toHaveCSS('overflow-y', 'visible');
    await expect(page.getByTestId('install-submit-btn')).toBeInViewport({ ratio: 1 });
    await expect(dialog.locator('.cmd-preview__code')).toBeInViewport();
    await shot(page, 'install-' + width);
  }
});
