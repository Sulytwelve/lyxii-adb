import { expect, test, type Page } from '@playwright/test';

test.use({ locale: 'zh-CN', viewport: { width: 393, height: 852 } });

async function openTelemetry(page: Page, update = false) {
  // Override only the mock transport. Keep command building, state reads and UI intact.
  await page.route('**/mock-client.ts*', async route => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({ response, body: body + `
      const original = MockDeviceClient.prototype.exec;
      const pkg = 'com.xiaomi.registration';
      let reads = 0;
      MockDeviceClient.prototype.exec = async function(args) {
        if (!this.packages.has(pkg)) this.packages.set(pkg, {
          packageName: pkg, isSystem: true, state: 'installed', versionCode: '69', apkPaths: [],
        });
        if (args.includes('--show-versioncode') && ++reads === 2 && ${update}) {
          this.packages.get(pkg).versionCode = '70';
        }
        if (args[1] === 'uninstall' || args[1] === 'disable-user') window.writes.push(args);
        if (args[1] === 'uninstall') return {
          stdout: 'Failure [only root can delete system app for a particular user]',
          exitCode: 1, stderr: 'PRIVATE_RAW_TEXT', protocol: 'shell-v2', commandPreview: '',
        };
        return original.call(this, args);
      };
    ` });
  });
  await page.addInitScript(() => {
    const copies: string[] = [];
    Object.assign(window, { copies, writes: [] });
    Object.defineProperty(navigator, 'clipboard', {value: { writeText: async (s: string) => copies.push(s) }});
  });
  await page.goto('/');
  await page.getByTestId('connect-mock-btn').click();
  await page.locator('.nav-rail__items button').nth(2).click();
  const rule = page.getByTestId('telemetry-rule-xiaomi-registration');
  await expect(rule).toContainText('依系统与操作方式而异');
  await rule.getByRole('button', {name:'为当前用户卸载'}).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('--versionCode 69 com.xiaomi.registration');
  await dialog.getByRole('button', {name:'为当前用户卸载'}).click();
  return dialog;
}

test('root refusal, opt-in diagnostic copy and separately confirmed disable', async ({ page }) => {
  const outside: string[] = [];
  page.on('request', req => { if (!req.url().startsWith('http://127.0.0.1:4174/')) outside.push(req.url()); });
  const dialog = await openTelemetry(page);
  await expect(dialog).toContainText('系统明确要求 Root');
  await expect(dialog).toContainText('PRIVATE_RAW_TEXT');
  if (process.env.LYXII_NEW_SHOTS_DIR) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: process.env.LYXII_NEW_SHOTS_DIR + '/shell-refusal.png' });
  }
  const report = page.getByTestId('telemetry-report');
  await report.locator('summary').click();
  const preview = await report.locator('pre').innerText();
  expect(JSON.parse(preview)).toMatchObject({outcome:'root',after:'installed',versionCode:'69'});
  expect(preview).not.toMatch(/PRIVATE_RAW_TEXT|MOCK-TEST|serial|android_id|userId/i);
  expect(await page.evaluate('window.copies')).toEqual([]);
  await report.getByRole('button', {name:'复制'}).click();
  expect(await page.evaluate('window.copies')).toEqual([preview]);
  if (process.env.LYXII_NEW_SHOTS_DIR) {
    await report.locator('pre').scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.LYXII_NEW_SHOTS_DIR + '/shell-diagnostic.png' });
  }
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const review = dialog.getByRole('button', { name:'查看停用方案' });
  await review.click();
  await expect(dialog).toContainText('pm disable-user --user 0 com.xiaomi.registration');
  expect(await page.evaluate('window.writes')).toHaveLength(1);
  await dialog.getByRole('button', {name:'停用',exact:true}).click();
  await expect(dialog).toContainText('操作成功');
  expect(await page.evaluate('window.writes.map(a=>a[1])')).toEqual(['uninstall','disable-user']);
  expect(outside).toEqual([]);
});

test('version change after confirmation prevents all writes', async ({page}) => {
  const dialog = await openTelemetry(page, true);
  await expect(dialog).toContainText('组件版本与确认时不一致');
  await expect(dialog).toContainText('未发送变更命令');
  await expect(dialog.getByRole('button', {name:'查看停用方案'})).toHaveCount(0);
  expect(await page.evaluate('window.writes')).toEqual([]);
  const report = page.getByTestId('telemetry-report');
  await report.locator('summary').click();
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied'); }; });
  await report.getByRole('button', {name:'复制'}).click();
  await expect(report.getByRole('alert')).toContainText('手动选中');
  expect(await page.evaluate('window.copies')).toEqual([]);
});
