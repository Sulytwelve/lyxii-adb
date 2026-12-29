import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, mobile = false) {
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-drop-zone').waitFor();
  if (mobile) await page.getByTestId('overview-open-terminal-btn').click();
  else await page.getByRole('navigation').getByRole('button', { name: /Terminal|终端/ }).click();
  await expect(page.getByTestId('terminal-start')).toBeVisible();
  await expect(page.locator('.xterm')).toHaveCount(0);
}

async function shot(page: Page, name: string) {
  const dir = process.env.LYXII_NEW_SHOTS_DIR;
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: dir + '/shell-' + name + '.png' });
}

async function start(page: Page) {
  await page.getByTestId('terminal-start').click();
  await expect(page.locator('.xterm-rows')).toContainText('MockShell');
  await expect(page.locator('.xterm-screen')).toBeVisible();
}

test('persistent interactive shell, presets, streaming, history, interrupt and teardown', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await shot(page, 'desktop');
  await page.getByTestId('shell-cmd-battery').click();
  await start(page);
  const rows = page.locator('.xterm-rows');
  await expect(rows).toContainText('dumpsys battery');
  await expect(rows).not.toContainText('mock:');
  await page.keyboard.press('Enter');
  await expect(rows).toContainText('mock: dumpsys battery');
  await page.keyboard.type('cd /sdcard');
  await page.keyboard.press('Enter');
  await expect(rows).toContainText('MockShell:/sdcard');
  await page.getByRole('navigation').getByRole('button', { name: /Overview|概览/ }).click();
  await expect(rows).toBeHidden();
  await page.getByTestId('overview-open-terminal-btn').click();
  await page.keyboard.type('pwd');
  await page.keyboard.press('Enter');
  await expect(rows.locator('div').filter({ hasText: /^\/sdcard\s*$/ })).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await expect(rows).toContainText(/pwd.*pwd/);
  await page.keyboard.press('Control+c');
  await expect(rows).toContainText('^C');
  await page.getByTestId('shell-library').click();
  await shot(page, 'library');
  await page.getByTestId('shell-cmd-logs').click();
  await expect(rows).toContainText('logcat');
  await page.keyboard.press('Enter');
  await expect(rows).toContainText('mock stream 2');
  await page.getByTestId('shell-interrupt').click();
  await expect(rows).toContainText(/\^C.*\^C.*MockShell/);
  await shot(page, 'live');
  await page.getByTestId('shell-clear').click();
  await expect(rows).not.toContainText('mock stream');
  await page.getByTestId('shell-stop').click();
  await page.keyboard.press('Escape');
  await expect(rows).toBeVisible();
  await page.getByTestId('shell-stop').click();
  await page.getByTestId('shell-stop-confirm').click();
  await expect(rows).toHaveCount(0);
  await start(page);
  await expect(rows).not.toContainText('/sdcard');
  await page.keyboard.type('exit');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('terminal-page')).toHaveAttribute('data-phase', 'ended');
  await expect(page.locator('.shell-ended')).toContainText('exit 0');
});

test('paste requires review and never submits a newline, disconnect drops scrollback', async ({ page }) => {
  await open(page);
  await start(page);
  const rows = page.locator('.xterm-rows');
  const paste = (value: string) => page.locator('.xterm-helper-textarea').evaluate((input, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }));
  }, value);
  await paste('adb shell echo hello\r\npwd\r\n');
  await expect(page.getByTestId('shell-insert')).toBeDisabled();
  await expect(rows).not.toContainText('hello');
  await page.locator('.shell-lines button').first().click();
  await expect(page.locator('.shell-preview')).toHaveText('echo hello');
  await page.getByTestId('shell-insert').click();
  await expect(rows).toContainText('echo hello');
  await expect(rows).not.toContainText(/hello.*hello/);
  await page.keyboard.press('Enter');
  await expect(rows).toContainText(/hello.*hello/);
  await paste('echo fake\x03');
  await expect(page.getByTestId('shell-insert')).toBeDisabled();
  await page.keyboard.press('Escape');
  await paste('adb devices');
  await page.getByRole('dialog').getByRole('button', { name: /Overview|概览/ }).click();
  await expect(rows).toBeHidden();
  await page.getByRole('button', { name: /^(Disconnect|断开连接)$/ }).click();
  await expect(rows).toHaveCount(0);
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-open-terminal-btn').click();
  await start(page);
  await expect(rows).not.toContainText('hello');
});

test('portrait keeps five destinations, fits after rotation, offers touch keys and fullscreen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, true);
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await shot(page, 'portrait');
  const nav = page.locator('.nav-rail__items > button:visible');
  await expect(nav).toHaveCount(5);
  await page.getByTestId('terminal-mobile-back-btn').click();
  await shot(page, 'overview');
  await page.getByTestId('overview-open-terminal-btn').click();
  await start(page);
  const rows = page.locator('.xterm-rows');
  const keys = page.locator('.shell-keys');
  await keys.getByText('Ctrl').click();
  await page.keyboard.press('c');
  await expect(rows).toContainText('^C');
  await expect(keys.getByText('Ctrl')).toHaveAttribute('aria-pressed', 'false');
  await shot(page, 'portrait-live');
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: 370 });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(nav).toHaveCount(0);
  await expect(keys.getByText('↵')).toBeInViewport();
  await expect.poll(() => keys.evaluate(element => element.getBoundingClientRect().bottom)).toBeLessThan(370);
  await shot(page, 'keyboard');
  await page.evaluate(() => {
    Reflect.deleteProperty(window.visualViewport!, 'height');
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await expect(nav).toHaveCount(5);
  const original = await page.locator('.shell-status code').innerText();
  await expect(keys.getByText('↵')).toBeInViewport({ ratio: 1 });
  for (const [width, height] of [[320, 568], [740, 380], [600, 800]] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('.shell-status code')).not.toHaveText(original);
    await expect(nav).toHaveCount(5);
    await expect(page.getByTestId('shell-stop')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.xterm-screen')).toBeInViewport({ ratio: 0.95 });
    await shot(page, 'width-' + width);
  }
  await page.getByTestId('shell-expand').click();
  await expect(nav).toHaveCount(0);
  await page.getByTestId('shell-library').click();
  await page.getByTestId('shell-cmd-storage').click();
  await expect(rows).toContainText('df -h');
  await page.getByTestId('shell-expand').click();
  await expect(nav).toHaveCount(5);
  await page.getByTestId('terminal-mobile-back-btn').click();
  await expect(rows).toBeHidden();
});

test('touch shortcuts in Chinese, toolbar clipboard review and session disposal', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 360, height: 740 }, locale: 'zh-CN' });
  await open(page, true);
  await shot(page, 'zh');
  await start(page);
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      readText: async () => 'adb shell echo 中文\r\n',
      writeText: async (value: string) => { document.body.dataset.copied = value; },
    } });
  });
  await page.getByTestId('shell-paste').tap();
  await expect(page.locator('.shell-preview')).toHaveText('echo 中文');
  await page.getByTestId('shell-insert').tap();
  await page.locator('.shell-keys').getByText('↵').tap();
  await expect(page.locator('.xterm-rows')).toContainText(/中文.*中文/);
  await page.getByTestId('shell-copy').tap();
  await expect(page.locator('body')).toHaveAttribute('data-copied', /中文[\r\n]+中文/);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect(page.locator('.xterm')).toHaveCount(0);
  await expect(page.getByTestId('terminal-start')).toBeVisible();
  await page.close();
});

test('failed startup is recoverable, a disconnect closes a running stream and its dialog', async ({ page }) => {
  await open(page);
  await page.evaluate(async () => {
    const path = '/src/adb/mock-client.ts';
    const { MockDeviceClient } = await import(path);
    const original = MockDeviceClient.prototype.openShell;
    MockDeviceClient.prototype.openShell = function () {
      Object.assign(window, { simulateDisconnect: () => this.disconnect() });
      MockDeviceClient.prototype.openShell = original;
      return Promise.reject(new Error('no shell'));
    };
  });
  await page.getByTestId('terminal-start').click();
  await expect(page.getByTestId('terminal-page')).toHaveAttribute('data-phase', 'failed');
  await start(page);
  await page.keyboard.type('top');
  await page.keyboard.press('Enter');
  await expect(page.locator('.xterm-rows')).toContainText('mock stream');
  await page.getByTestId('shell-library').click();
  await page.evaluate(() => (window as Window & { simulateDisconnect?: () => void }).simulateDisconnect!());
  await expect(page.getByTestId('connection-gate')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.xterm')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
});
