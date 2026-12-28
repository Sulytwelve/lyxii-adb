import { expect, test } from '@playwright/test';

test.use({ locale: 'en-US', reducedMotion: 'reduce', deviceScaleFactor: 1.5 });

test('compact navigation, floating actions, keyboard preview and URL cleanup', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 630 });
  await page.addInitScript(() => {
    const active = new Set<string>();
    const create = URL.createObjectURL;
    const revoke = URL.revokeObjectURL;
    URL.createObjectURL = source => {
      const url = create(source);
      if (source instanceof Blob && source.type.startsWith('image/')) active.add(url);
      document.documentElement.dataset.urls = String(active.size);
      return url;
    };
    URL.revokeObjectURL = url => {
      active.delete(url);
      document.documentElement.dataset.urls = String(active.size);
      revoke(url);
    };
  });
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-drop-zone').waitFor();
  await page.locator('.nav-rail__items button').nth(1).click();
  const folder = page.locator('.fm-row').filter({ hasText: 'DCIM' });
  await folder.press('Space');
  await expect(folder.getByRole('checkbox')).toBeChecked();
  const actions = page.getByTestId('fm-selection-bar');
  await expect(actions).toBeInViewport({ ratio: 1 });
  const bar = (await actions.boundingBox())!;
  expect(bar.y + bar.height).toBeLessThan((await page.locator('.nav-rail__items').boundingBox())!.y);
  await folder.press('Enter');
  await page.locator('.fm-row').filter({ hasText: 'sample-photo.png' }).press('Enter');
  const preview = page.getByRole('dialog');
  await expect(preview.locator('img')).toHaveJSProperty('complete', true);
  await expect(page.locator('html')).toHaveAttribute('data-urls', '1');
  await expect(preview).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Tab');
  expect(await preview.evaluate(e => e.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(preview).toBeHidden();
  await expect(page.locator('html')).toHaveAttribute('data-urls', '0');
  await page.locator('.top-app-bar__mobile-transfer').click();
  await expect(page.getByTestId('transfer-drawer')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('transfer-drawer')).toBeHidden();
});

test('conflict cancellation, untrusted file names and session history isolation', async ({ page }) => {
  await page.goto('/');
  const connect = page.getByTestId('connect-mock-btn');
  await connect.click();
  await page.getByTestId('overview-drop-zone').waitFor();
  await page.locator('.nav-rail__items button').nth(1).click();
  await page.locator('.fm-row').filter({ has: page.getByRole('checkbox', { name: 'Download', exact: true }) }).press('Enter');
  const input = page.getByTestId('file-manager-page').locator('input[type=file]').first();
  const upload = (name: string) => input.setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from('test') });
  await page.getByText('sample-note.txt', { exact: true }).first().waitFor();
  await upload('sample-note.txt');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  const name = "<em data-danger> & ' note.txt";
  await upload(name);
  await expect(page.locator('.fm-row').filter({ hasText: name })).toBeVisible();
  await expect(page.locator('[data-danger]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await connect.click();
  await page.getByTestId('overview-drop-zone').waitFor();
  await page.getByRole('button', { name: 'Transfers', exact: true }).click();
  await expect(page.getByTestId('transfer-drawer')).toContainText('No transfer tasks yet');
});

test('compact options work in both languages at tablet and landscape sizes', async ({ page }) => {
  await page.goto('/');
  for (const [width, height] of [[768, 1024], [640, 320]] as const) {
    await page.setViewportSize({ width, height });
    await page.getByTestId('options-trigger').click();
    const options = page.locator('#workspace-options');
    await expect(options).toBeInViewport({ ratio: 1 });
    await page.getByTestId('compact-lang-toggle').click();
    await options.getByRole('button').last().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByRole('link').first()).toHaveAttribute('href',
      width === 768 ? 'https://lyxii.dev/zh/' : 'https://lyxii.dev/');
    await expect(dialog.getByRole('link', { name: /GitHub/ })).toHaveAttribute(
      'href',
      'https://github.com/sulytwelve/lyxii-adb',
    );
    await expect(dialog.getByRole('link', { name: /GitHub/ })).toHaveAttribute('target', '_blank');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});

test('failed device queries allow retry and a lost connection dismisses stale controls', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-drop-zone').waitFor();
  await page.evaluate(async () => {
    const path = '/src/adb/mock-client.ts';
    const { MockDeviceClient } = await import(path);
    const original = MockDeviceClient.prototype.exec;
    MockDeviceClient.prototype.exec = function (args: string[]) {
      if (args[0] === 'pm' && args[1] === 'list') {
        Object.assign(window, { restoreQuery: () => { MockDeviceClient.prototype.exec = original; } });
        Object.assign(window, { simulateDisconnect: () => this.disconnect() });
        return Promise.reject(new Error('test query refused'));
      }
      return original.call(this, args);
    };
  });
  await page.getByRole('button', { name: 'Apps', exact: true }).click();
  await expect(page.locator('main [role=alert]')).toContainText('Could not verify');
  await page.evaluate(() => (window as Window & { restoreQuery?: () => void }).restoreQuery!());
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(page.getByText('org.mozilla.firefox')).toBeVisible();
  await page.getByTestId('options-trigger').click();
  await page.evaluate(() => (window as Window & { simulateDisconnect?: () => void }).simulateDisconnect!());
  await expect(page.getByTestId('connection-gate')).toBeVisible();
  await expect(page.locator('#workspace-options')).toBeHidden();
  await expect(page.locator('.nav-rail')).toHaveCount(0);
});

test('touch navigation opens directories and a large portrait preview with one tap', async ({ browser }) => {
  const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 }, locale: 'en-US' });
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').tap();
  await page.getByTestId('overview-drop-zone').waitFor();
  await page.getByRole('button', { name: 'Files', exact: true }).tap();
  await page.getByText('DCIM', { exact: true }).tap();
  await expect(page.getByText('sample-photo.png', { exact: true })).toBeVisible();
  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#00786f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL().split(',')[1]!;
  });
  await page.getByTestId('file-manager-page').locator('input[type=file]').first().setInputFiles({
    name: 'portrait.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64'),
  });
  const row = page.getByText('portrait.png', { exact: true });
  await expect(row).toBeVisible();
  if (await page.getByTestId('transfer-drawer').isVisible()) await page.keyboard.press('Escape');
  await row.tap();
  const image = page.getByRole('dialog').locator('img');
  await expect(image).toHaveJSProperty('naturalWidth', 1080);
  await expect(image).toBeInViewport({ ratio: 0.99 });
  expect((await image.boundingBox())!.height).toBeGreaterThan(430);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(image).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Close' })).toBeInViewport();
  await page.close();
});

test('a damaged local record can be cleared without connecting', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('connection-gate').waitFor();
  await page.evaluate(async () => {
    localStorage.setItem('lyxii-adb:key-persistence-mode', 'persistent');
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open('LyxiiADB_Credentials', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('rsa_keys');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('rsa_keys', 'readwrite');
        tx.objectStore('rsa_keys').put({ damaged: true }, 'primary');
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
      };
    });
  });
  await page.reload();
  await expect(page.getByText(/Key storage failed/)).toBeVisible();
  const clear = page.getByRole('button', { name: 'Clear browser key' });
  await clear.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Clear browser key' }).click();
  await expect(clear).toBeDisabled();
  await expect(page.getByText(/Not generated yet/)).toBeVisible();
});

test('private key persistence requires confirmation and the preference survives reload', async ({ page }) => {
  await page.goto('/');
  const session = page.getByRole('button', { name: 'This tab', exact: true });
  const save = page.getByRole('button', { name: 'Save in browser', exact: true });
  await save.click();
  const prompt = page.getByRole('dialog');
  await expect(prompt).toContainText('unencrypted');
  await page.keyboard.press('Escape');
  await expect(session).toHaveAttribute('aria-pressed', 'true');
  await save.click();
  await prompt.getByRole('button', { name: 'Save in browser' }).click();
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(save).toHaveAttribute('aria-pressed', 'true');
  await session.click();
  await expect(session).toHaveAttribute('aria-pressed', 'true');
});

test('landscape file actions stay reachable while scrolling the whole pane', async ({ page }) => {
  await page.setViewportSize({ width: 720, height: 320 });
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-drop-zone').waitFor();
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  const pane = page.getByTestId('file-manager-page');
  await pane.getByRole('checkbox', { name: 'DCIM' }).check();
  const dock = page.getByTestId('fm-selection-bar');
  await expect(dock).toBeInViewport({ ratio: 1 });
  await pane.evaluate(e => e.scrollTop = e.scrollHeight);
  await expect(dock).toBeInViewport({ ratio: 1 });
  const last = (await pane.locator('.fm-row').last().boundingBox())!;
  expect(last.y + last.height).toBeLessThanOrEqual((await dock.boundingBox())!.y + 1);
});

test('transfer drawer auto-collapses after completion and never floats across pages', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.getByTestId('overview-drop-zone').waitFor();

  // Navigate to Files and upload a small file
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Files' }).click();
  await expect(page.getByTestId('file-manager-page')).toBeVisible();
  const input = page.getByTestId('file-manager-page').locator('input[type=file]').first();
  await input.setInputFiles({ name: 'auto-collapse.txt', mimeType: 'text/plain', buffer: Buffer.from('ok') });
  await expect(page.getByTestId('transfer-drawer')).toBeVisible();
  await expect(page.getByTestId('transfer-drawer')).toContainText('Completed');

  // Switching pages after completion immediately collapses the drawer
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Shizuku' }).click();
  await expect(page.getByTestId('shizuku-page')).toBeVisible();
  await expect(page.getByTestId('transfer-drawer')).toBeHidden();

  // Verify Shizuku version pill is separated onto its own row above package name
  const versionBox = (await page.getByTestId('shizuku-version').boundingBox())!;
  const pkgBox = (await page.getByTestId('shizuku-package').boundingBox())!;
  expect(versionBox.y + versionBox.height).toBeLessThanOrEqual(pkgBox.y + 1);

  // Staying on the same page: drawer auto-collapses after completion delay
  await page.getByRole('navigation', { name: 'Primary navigation' }).getByRole('button', { name: 'Files' }).click();
  await input.setInputFiles({ name: 'auto-collapse-2.txt', mimeType: 'text/plain', buffer: Buffer.from('ok2') });
  await expect(page.getByTestId('transfer-drawer')).toBeVisible();
  await expect(page.getByTestId('transfer-drawer')).toBeHidden({ timeout: 5000 });
});
