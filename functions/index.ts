// Only the homepage negotiates documents. The APK, USB and shell code stays in the browser.
interface PageContext {
  request: Request;
  env: { ASSETS: { fetch(request: Request): Promise<Response> } };
  next(): Promise<Response>;
}

function preferences(header: string) {
  const weights = new Map<string, number>();
  for (const part of header.toLowerCase().split(',')) {
    const [range, ...params] = part.split(';').map(s => s.trim());
    if (!range) continue;
    const q = params.find(s => /^q\s*=/.test(s))?.split('=')[1]?.trim();
    const weight = q === undefined ? 1 : /^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(q) ? Number(q) : 0;
    weights.set(range, Math.max(weight, weights.get(range) ?? 0));
  }
  return weights;
}

export function markdownPath(accept = '', languages = '') {
  const types = preferences(accept);
  const md = types.get('text/markdown') ?? 0;
  const html = types.get('text/html') ?? types.get('text/*') ?? types.get('*/*') ?? 0;
  if (!md || md < html) return null;
  let best = 0;
  let english = false;
  for (const [tag, weight] of preferences(languages)) {
    if (weight > best && /^(zh|en)(-|$)/.test(tag)) {
      best = weight;
      english = tag.startsWith('en');
    }
  }
  return english ? '/markdown/en/index.md' : '/markdown/index.md';
}

// Pages does not apply _headers to Function responses. Tests compare these with public/_headers.
export const documentHeaders = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'none'; media-src 'none'; object-src 'none'; worker-src 'none'; frame-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Permissions-Policy': 'usb=(self), camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=(), payment=()',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-cache',
  Link: '</llms.txt>; rel="describedby", <https://adb.lyxii.dev/markdown/index.md>; rel="alternate"; type="text/markdown"; hreflang="zh-CN", <https://adb.lyxii.dev/markdown/en/index.md>; rel="alternate"; type="text/markdown"; hreflang="en"',
};

export async function onRequest({ request, env, next }: PageContext) {
  const url = new URL(request.url);
  if (url.pathname !== '/' || !['GET', 'HEAD'].includes(request.method)) return next();
  const path = markdownPath(request.headers.get('Accept') ?? '', request.headers.get('Accept-Language') ?? '');
  let response: Response | undefined;
  if (path) {
    const headers = new Headers();
    const tag = request.headers.get('If-None-Match');
    if (tag) headers.set('If-None-Match', tag);
    const asset = await env.ASSETS.fetch(new Request(new URL(path, url), { method: request.method, headers }));
    if (asset.status === 304 || (asset.status === 200 && /^text\/markdown\b/i.test(asset.headers.get('Content-Type') ?? ''))) {
      response = asset;
    } else {
      await asset.body?.cancel();
    }
  }
  const isMarkdown = Boolean(response);
  response ??= await next();
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(documentHeaders)) headers.set(key, value);
  headers.delete('Access-Control-Allow-Origin');
  headers.append('Vary', 'Accept, Accept-Language');
  if (isMarkdown && path) {
    headers.set('Content-Type', 'text/markdown; charset=utf-8');
    headers.set('Content-Language', path.includes('/en/') ? 'en' : 'zh-CN');
    headers.set('Content-Location', path);
  }
  return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers });
}
