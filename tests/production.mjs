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
  if (/MockShell|MockTest-13|MOCK-TEST|connect-mock-btn|connectMockDevice|mock-client|测试模拟设备|[A-Z]:\\(?:Users|Develop)\\|BEGIN .*PRIVATE KEY/i.test(js)) {
    throw new Error('Unexpected fixture, path or secret in ' + file);
  }
}
const notices = readFileSync('dist/notices.txt', 'utf8');
for (const credit of ['BSD 2-Clause', 'Apache License', 'SIL OPEN FONT LICENSE', 'Eynnzerr', 'Meta Platforms', 'Simon Chan', '@xterm/xterm', '@xterm/addon-fit']) {
  assert.ok(notices.toLowerCase().includes(credit.toLowerCase()), credit);
}

await withBuild(async (browser, url) => {
  const staticPage = await browser.newPage({ javaScriptEnabled: false });
  await staticPage.goto(url);
  const app = JSON.parse(await staticPage.locator('script[type="application/ld+json"]').textContent());
  assert.equal(app['@type'], 'SoftwareApplication');
  assert.equal(app.url, 'https://adb.lyxii.dev/');
  assert.equal(app.offers.price, '0');
  assert.deepEqual(JSON.parse(readFileSync('dist/_routes.json', 'utf8')).include, ['/']);
  const index = await staticPage.request.get(url + '/llms.txt');
  assert.match(index.headers()['content-type'], /text\/plain/);
  for (const language of ['zh-CN', 'en']) {
    const href = await staticPage.locator('link[rel="alternate"][hreflang="' + language + '"]').getAttribute('href');
    const path = language === 'en' ? '/markdown/en/index.md' : '/markdown/index.md';
    assert.equal(href, 'https://adb.lyxii.dev' + path);
    assert.ok((await index.text()).includes(href));
    const guide = readFileSync('dist' + path, 'utf8');
    assert.ok(guide.includes('com.xiaomi.registration'));
    const headers = { Accept: 'text/markdown', 'Accept-Language': language };
    const response = await staticPage.request.get(url, { headers });
    assert.equal(response.status(), 200);
    assert.ok(response.headers().link.includes('<' + href + '>; rel="alternate"; type="text/markdown"; hreflang="' + language + '"'));
    assert.equal(response.headers()['content-location'], path);
    assert.equal(response.headers()['content-language'], language);
    assert.match(response.headers().vary, /Accept, Accept-Language/i);
    assert.match(response.headers()['content-security-policy'], /connect-src 'none'/);
    assert.equal(await response.text(), guide);
    const direct = await staticPage.request.get(url + path);
    assert.match(direct.headers()['content-type'], /text\/markdown/);
    assert.equal(await direct.text(), guide);
    const head = await staticPage.request.head(url, { headers });
    assert.match(head.headers()['content-type'], /text\/markdown/);
    assert.equal((await head.body()).length, 0);
  }
  const html = await staticPage.request.get(url, { headers: { Accept: 'text/html,text/markdown;q=0.5' } });
  assert.match(html.headers()['content-type'], /text\/html/);
  console.log('PASS structured data, llms.txt, direct and negotiated guides');
  const defaultTitle = await staticPage.title();
  assert.match(defaultTitle, /Web ADB 在线安卓设备管理工具/);
  assert.match(await staticPage.locator('h1').innerText(), /网页 ADB/);
  assert.equal(await staticPage.locator('link[rel="canonical"]').getAttribute('href'), 'https://adb.lyxii.dev/');
  const summary = await staticPage.locator('meta[name="description"]').getAttribute('content');
  assert.match(summary, /安装 APK/);
  assert.match(await staticPage.locator('meta[property="og:description"]').getAttribute('content'), /WebUSB/);
  assert.equal(await staticPage.locator('meta[name="robots"]').getAttribute('content'), 'index, follow');
  const imageUrl = await staticPage.locator('meta[property="og:image"]').getAttribute('content');
  assert.equal(imageUrl, 'https://adb.lyxii.dev/og-cover.png');
  assert.equal(await staticPage.locator('meta[name="twitter:image"]').getAttribute('content'), imageUrl);
  assert.equal(await staticPage.locator('meta[name="twitter:card"]').getAttribute('content'), 'summary_large_image');
  const image = await staticPage.request.get(url + new URL(imageUrl).pathname);
  assert.equal(image.status(), 200);
  assert.match(image.headers()['content-type'], /image\/png/);
  const png = await image.body();
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert.equal(await staticPage.locator('meta[property="og:title"]').getAttribute('content'), defaultTitle);
  await staticPage.close();
  console.log('PASS static title, H1, description and sharing metadata without JavaScript');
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
    assert.deepEqual(await page.getByRole('heading').evaluateAll(nodes => nodes.map(n => n.tagName)), ['H1', 'H2', 'H2']);
    assert.match(await page.locator('h1').innerText(), locale === 'zh-CN' ? /网页 ADB/ : /Web ADB/);
    assert.equal(await page.locator('meta[property="og:title"]').getAttribute('content'), await page.title());
    assert.equal(await page.locator('meta[property="og:locale"]').getAttribute('content'), locale.replace('-', '_'));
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
    assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
      .some(entry => entry.name.includes('/assets/emulator-'))), false);
    if (width === 1440) {
      // Exercise the actual lazy chunk with a local byte stream under the Pages CSP.
      const chunk = assets.find(file => /^emulator-.*\.js$/.test(file));
      const style = assets.find(file => /^emulator-.*\.css$/.test(file));
      assert.ok(chunk && style);
      await page.addStyleTag({ url: '/assets/' + style });
      const rendered = await page.evaluate(async file => {
        const { mountTerminal } = await import('/assets/' + file);
        const before = document.adoptedStyleSheets.length;
        const host = document.createElement('div');
        Object.assign(host.style, { width: '590px', height: '300px' });
        document.body.append(host);
        const controller = new AbortController();
        const sizes = [];
        const chunks = [new TextEncoder().encode(
          '\x1b[32mready\x1b[0m\x1b]8;;https://example.org\x07link\x1b]8;;\x07\x1b]52;c;dGVzdA==\x07'
        )];
        const terminal = mountTerminal({
          host, signal: controller.signal, onError: () => { throw new Error('terminal error'); },
          onResize: (cols, rows) => sizes.push([cols, rows]),
          shell: { read: async () => chunks.shift(), resize: async () => {}, exited: Promise.resolve(0) },
        });
        terminal.fit();
        await terminal.pump();
        host.style.width = '320px';
        terminal.fit();
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const ok = host.querySelector('.xterm-rows').textContent.includes('readylink')
          && !host.querySelector('a') && sizes[0][0] > sizes.at(-1)[0] && sizes[0][1] > 5;
        controller.abort();
        return ok && host.childElementCount === 0 && document.adoptedStyleSheets.length === before;
      }, chunk);
      assert.deepEqual(errors, []);
      assert.ok(rendered);
      console.log('PASS lazy terminal, CSP, ANSI, resize and cleanup');
    }
    await page.close();
  }
});
