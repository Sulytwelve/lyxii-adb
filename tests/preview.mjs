import { preview } from 'vite';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

// Apply the global Pages rules to the production build on loopback.
// Cache and CDN behavior must still be checked on the deployed host.
export async function withBuild(run, { interactive = false } = {}) {
  const rules = readFileSync('dist/_headers', 'utf8').split(/\r?\n\r?\n/)[0];
  const headers = Object.fromEntries(rules.split(/\r?\n/).slice(1).map(line => {
    const i = line.indexOf(':');
    return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
  }));
  const server = await preview({ preview: { port: 4188, strictPort: true, host: '127.0.0.1', headers } });
  let browser;
  try {
    browser = await chromium.launch(interactive ? { channel: 'chrome', headless: false } : {});
    await run(browser, 'http://127.0.0.1:4188');
  } finally {
    try { await browser?.close(); } finally { await server.close(); }
  }
}
