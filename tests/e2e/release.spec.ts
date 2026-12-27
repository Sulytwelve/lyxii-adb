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
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }
});
