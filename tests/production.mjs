import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { withBuild } from './preview.mjs';

const rules = readFileSync('dist/_headers', 'utf8');
assert.match(rules, /\/assets\/\*\s+Cache-Control: public, max-age=31536000, immutable/);
assert.match(rules, /\n\/\s+Cache-Control: no-cache/);
const assets = readdirSync('dist/assets');
for (const file of assets) {
  assert.doesNotMatch(file, /\.map$|mock-client/i);
  if (!file.endsWith('.js')) continue;
  const js = readFileSync('dist/assets/' + file, 'utf8');
  if (/MockTest-13|MOCK-TEST|connect-mock-btn|connectMockDevice|mock-client|测试模拟设备|[A-Z]:\\(?:Users|Develop)\\|BEGIN .*PRIVATE KEY/i.test(js)) {
    throw new Error('Unexpected fixture, path or secret in ' + file);
  }
}
const notices = readFileSync('dist/notices.txt', 'utf8');
for (const credit of ['BSD 2-Clause', 'Apache License', 'SIL OPEN FONT LICENSE', 'Eynnzerr', 'Meta Platforms', 'Simon Chan']) {
  assert.ok(notices.toLowerCase().includes(credit.toLowerCase()), credit);
}

await withBuild(async (browser, url) => {
  for (const [width, height, locale, colorScheme, deviceScaleFactor] of [
    [1440, 900, 'zh-CN', 'light', 1],
    [1152, 640, 'en-US', 'light', 1],
    [390, 844, 'en-US', 'dark', 2],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, locale, colorScheme, deviceScaleFactor });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' || /Permissions-Policy|Content Security Policy/.test(m.text())) errors.push(m.text().slice(0, 150)); });
    page.on('request', r => { if (new URL(r.url()).origin !== url) errors.push(r.url()); });
    await page.addInitScript(() => {
      const stats = { cls: 0, lcp: 0, maxEvent: 0, longTasks: 0 };
      window.measurements = stats;
      for (const type of ['layout-shift', 'largest-contentful-paint', 'event', 'longtask']) {
        new PerformanceObserver(list => {
          for (const e of list.getEntries()) {
            if (type === 'layout-shift' && !e.hadRecentInput) stats.cls += e.value;
            if (type === 'largest-contentful-paint') stats.lcp = Math.round(e.startTime);
            if (type === 'event' && e.interactionId) stats.maxEvent = Math.max(stats.maxEvent, e.duration);
            if (type === 'longtask') stats.longTasks++;
          }
        }).observe({ type, buffered: true, durationThreshold: 16 });
      }
    });
    const response = await page.goto(url);
    assert.match(response.headers()['content-security-policy'], /connect-src 'none'/);
    assert.match(response.headers()['permissions-policy'], /usb=\(self\)/);
    await page.getByTestId('connection-gate').waitFor();
    assert.equal(await page.getByTestId('connect-mock-btn').count(), 0);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(600);
    await page.getByTestId('options-trigger').click();
    await page.locator('#workspace-options button').last().click();
    await page.getByRole('dialog').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const stats = await page.evaluate(() => window.measurements);
    console.log({ width, ...stats });
    assert.deepEqual(errors, []);
    assert.ok(stats.lcp > 0 && stats.cls < 0.1);
    await page.close();
  }
});
