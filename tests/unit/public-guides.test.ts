// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { markdownPath, onRequest } from '../../functions';

const zh = '/markdown/index.md';
const en = '/markdown/en/index.md';
it.each([
  ['', null], ['*/*', null], ['text/*', null], ['text/html', null],
  ['text/markdown;q=0', null], ['text/markdown;q=2', null],
  ['text/markdown;q=0.5,text/html;q=1', null],
  ['text/markdown;q=0.5,*/*', null],
  ['text/html;q=0.3, TEXT/MARKDOWN;Q=0.7', zh],
  ['text/html, text/markdown', zh], ['text/markdown, */*', zh],
])('negotiates %s', (header, expected) => expect(markdownPath(header ?? '')).toBe(expected));

function context(accept: string, method = 'GET', path = '/', asset = new Response('guide', {
  headers: { 'Content-Type': 'text/markdown', ETag: '"guide"' },
})) {
  return {
    request: new Request('https://adb.lyxii.dev' + path, { method, headers: {
      Accept: accept, 'Accept-Language': 'zh;q=0.1,en-GB;q=0.9',
      Cookie: 'example=value', 'If-None-Match': '"previous"',
    }}),
    env: { ASSETS: { fetch: vi.fn(async (_req: Request) => asset) } },
    next: vi.fn(async () => new Response('app', { headers: {
      'Content-Type': 'text/html', Vary: 'Accept-Encoding', 'Access-Control-Allow-Origin': '*',
    }})),
  };
}

it('returns the requested language without forwarding cookies or query parameters', async () => {
  const ctx = context('text/markdown', 'GET', '/?source=example');
  const response = await onRequest(ctx);
  const request = ctx.env.ASSETS.fetch.mock.calls[0]![0];
  expect(request.url).toBe('https://adb.lyxii.dev' + en);
  expect(request.headers.has('Cookie')).toBe(false);
  expect(request.headers.get('If-None-Match')).toBe('"previous"');
  expect(ctx.next).not.toHaveBeenCalled();
  expect(response.headers.get('Content-Language')).toBe('en');
  expect(response.headers.get('Content-Location')).toBe(en);
  expect(response.headers.get('Content-Type')).toBe('text/markdown; charset=utf-8');
  expect(await response.text()).toBe('guide');
  expect(markdownPath('text/markdown', 'zh-CN,en;q=0.7')).toBe(zh);
});

it.each(['text/html', 'text/markdown'])('preserves security headers on %s', async accept => {
  const ctx = context(accept);
  const { headers } = await onRequest(ctx);
  const global = readFileSync('public/_headers', 'utf8').split(/\r?\n\r?\n/)[0]!;
  for (const line of global.split(/\r?\n/).slice(1)) {
    const key = line.slice(0, line.indexOf(':')).trim();
    expect(headers.get(key)).toBe(line.slice(line.indexOf(':') + 1).trim());
  }
  expect(headers.has('Access-Control-Allow-Origin')).toBe(false);
  expect(headers.get('Vary')).toContain('Accept, Accept-Language');
  expect(headers.get('Link')).toContain('/llms.txt');
  for (const path of [zh, en]) {
    expect(headers.get('Link')).toContain('<https://adb.lyxii.dev' + path + '>');
  }
  if (accept === 'text/html') {
    expect(headers.get('Vary')).toContain('Accept-Encoding');
    expect(ctx.env.ASSETS.fetch).not.toHaveBeenCalled();
  }
});

it('preserves HEAD and 304 semantics and falls back to HTML for a missing guide', async () => {
  const head = await onRequest(context('text/markdown', 'HEAD'));
  expect(head.body).toBeNull();
  const cached = await onRequest(context('text/markdown', 'GET', '/', new Response(null, { status: 304 })));
  expect(cached.status).toBe(304);
  expect(cached.body).toBeNull();
  const missing = await onRequest(context('text/markdown', 'GET', '/', new Response('missing', { status: 404 })));
  expect(await missing.text()).toBe('app');
  expect(missing.headers.get('Content-Type')).toBe('text/html');
});

it('leaves assets, unknown routes and POST alone', async () => {
  for (const ctx of [context('text/markdown', 'POST'), context('text/markdown', 'GET', '/assets/a.js'),
    context('text/markdown', 'GET', '/missing')]) {
    await onRequest(ctx);
    expect(ctx.next).toHaveBeenCalledOnce();
    expect(ctx.env.ASSETS.fetch).not.toHaveBeenCalled();
  }
});
