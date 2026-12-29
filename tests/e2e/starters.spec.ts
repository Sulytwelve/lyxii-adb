import { expect, test, type Page } from '@playwright/test';

async function enter(page: Page) {
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByRole('navigation').getByRole('button', { name: /Shizuku/ }).click();
  await expect(page.getByTestId('shizuku-start-btn')).toBeEnabled();
}
async function shot(page: Page, name: string) {
  if (!process.env.LYXII_NEW_SHOTS_DIR) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(350);
  await page.screenshot({ path: process.env.LYXII_NEW_SHOTS_DIR + '/shell-' + name + '.png' });
}

test('Shizuku loading glyph stays centered in its circle on phones', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-drop-zone').waitFor();
  // The mock inspection can finish before a second Playwright command runs.
  const [offset] = await Promise.all([
    page.evaluate(() => new Promise<number>(resolve => {
      const observer = new MutationObserver(() => {
        const glyph = document.querySelector('[data-testid="shizuku-page"] .m3-loading-indicator__glyph');
        if (!glyph) return;
        observer.disconnect();
        const circle = glyph.parentElement!.getBoundingClientRect();
        const shape = glyph.getBoundingClientRect();
        resolve(Math.hypot(shape.x + shape.width / 2 - circle.x - circle.width / 2,
          shape.y + shape.height / 2 - circle.y - circle.height / 2));
      });
      observer.observe(document.body, { childList: true, subtree: true });
    })),
    page.getByRole('navigation').getByRole('button', { name: /Shizuku/ }).click(),
  ]);
  expect(offset).toBeLessThan(0.5);
});

test('each USB starter previews and runs the selected manager, previous output is cleared', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await enter(page);
  const start = page.getByTestId('shizuku-start-btn');
  for (const [id, pkg, lib, proc, repo] of [
    ['next', 'moe.shizuku.privileged.api', 'libshizuku.so', 'shizuku_server', 'rushiranpise/Shizuku-Next'],
    ['monetsu', 'com.monetcarlos.monetsu', 'libmonetsu.so', 'monetsu_server', 'monetcarlos2026/MonetSU'],
    ['stellar', 'roro.stellar.manager', 'libstellar.so', 'stellar_server', 'roro2239/Stellar'],
    ['shevery', 'com.hamondev.shevery', 'libshizuku.so', 'shizuku_server', 'HmnDev-Tech/shevery'],
  ] as const) {
    await page.getByTestId('starter-' + id).click();
    await expect(page.getByTestId('shizuku-package')).toContainText(pkg);
    await expect(page.getByTestId('shizuku-output')).toHaveCount(0);
    await expect(page.getByTestId('shizuku-page').locator('.cmd-preview__code'))
      .toHaveText(`adb shell '/data/app/~~mock/${pkg}-abc/lib/arm64/${lib}'`);
    await expect(page.locator('input[name=shizuku-method]')).toHaveCount(1);
    await expect(page.getByTestId('shizuku-page').locator('a').last()).toHaveAttribute('href', 'https://github.com/' + repo);
    if (id === 'shevery') await expect(page.getByTestId('shizuku-page')).toContainText('same process');
    if (id === 'monetsu') await shot(page, 'monetsu');
    await start.click();
    await expect(page.getByTestId('starter-shizuku')).toBeDisabled();
    await expect(page.getByTestId('shizuku-output')).toContainText(proc + ' started');
    await expect(page.getByTestId('shizuku-service-badge')).toContainText('PID');
    await expect(start).toBeEnabled();
  }
  await page.getByTestId('starter-shizuku').click();
  await expect(page.locator('input[name=shizuku-method]')).toHaveCount(2);
  await page.locator('input[name=shizuku-method]').last().check();
  await start.click();
  await expect(page.getByRole('dialog')).toContainText('start.sh');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('shizuku-output')).toHaveCount(0);
});

test('compact project selector, stale query and absent packages', async ({ browser }) => {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 360, height: 780 }, colorScheme: 'dark' });
  await enter(page);
  await page.evaluate(async () => {
    const path = '/src/adb/mock-client.ts';
    const { MockDeviceClient } = await import(path);
    const exec = MockDeviceClient.prototype.exec;
    MockDeviceClient.prototype.exec = async function (args: string[]) {
      if (args[1] === 'path' && args.at(-1) === 'roro.stellar.manager') {
        await new Promise(resolve => setTimeout(resolve, 350));
        return { stdout: '', stderr: '', exitCode: 1 };
      }
      return exec.call(this, args);
    };
  });
  await page.getByTestId('starter-stellar').click();
  await page.getByTestId('starter-next').click();
  await expect(page.getByTestId('shizuku-package')).toContainText('moe.shizuku.privileged.api');
  await shot(page, 'next');
  for (const width of [320, 390, 600, 830, 960]) {
    await page.setViewportSize({ width, height: 840 });
    await expect(page.getByTestId('starter-shevery')).toBeInViewport({ ratio: 1 });
    expect(await page.locator('.starter-picker button').evaluateAll(list =>
      list.every(button => button.scrollWidth <= button.clientWidth + 1))).toBe(true);
  }
  await expect(page.getByTestId('shizuku-start-btn')).toContainText('Shizuku-Next');
  await page.getByTestId('starter-stellar').click();
  await expect(page.getByTestId('shizuku-page')).toContainText('设备上未检测到 Stellar');
  await expect(page.getByTestId('shizuku-start-btn')).toHaveCount(0);
  await expect(page.getByTestId('shizuku-page').locator('.cmd-preview__code')).toHaveCount(0);
  await page.close();
});
