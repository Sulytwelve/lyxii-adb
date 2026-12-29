import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Connect, Plugin } from 'vite';
import { documentHeaders, markdownPath } from '../functions/index.ts';
import { TELEMETRY_RULE_CATALOG as catalog } from '../src/rules/telemetry-rules.ts';

const guides = new Map([
  ['/markdown/index.md', 'zh-CN'],
  ['/markdown/en/index.md', 'en'],
] as const);

function renderGuide(locale: 'zh-CN' | 'en') {
  const intro = readFileSync(`docs/web-adb.${locale}.md`, 'utf8').trimEnd();
  const { catalogVersion, updatedAt, rules, attribution } = catalog;
  const version = locale === 'zh-CN'
    ? `版本 ${catalogVersion} · 更新日期 ${updatedAt} · 共 ${rules.length} 条规则`
    : `Version ${catalogVersion} · Updated ${updatedAt} · ${rules.length} rules`;
  const credit = `[${attribution.projectName}](${attribution.repositoryUrl}) · © ${attribution.copyrightHolder} · ${attribution.license}`;
  const entries = rules.map(rule => [
    `### ${rule.vendorLabel[locale]} · ${rule.componentName[locale]}`,
    '`' + rule.packageName + '`',
    rule.verifiedScope[locale],
    rule.knownLimitations[locale],
    rule.sources.map(s => `[${s.label[locale]}](${s.url})`).join(' · '),
  ].join('\n\n'));
  return [intro, version, credit, ...entries].join('\n\n') + '\n';
}

function serveGuides(dist?: string): Connect.NextHandleFunction {
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const path = req.url?.split('?')[0];
    const home = path === '/';
    if (home) {
      res.setHeader('Vary', 'Accept, Accept-Language');
      res.setHeader('Link', documentHeaders.Link);
    }
    const file = home ? markdownPath(req.headers.accept, req.headers['accept-language']) : path;
    for (const [route, locale] of guides) {
      if (file !== route) continue;
      const content = dist ? readFileSync(resolve(dist, route.slice(1))) : renderGuide(locale);
      if (dist) {
        for (const [key, value] of Object.entries(documentHeaders)) res.setHeader(key, value);
      }
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Language', locale);
      res.setHeader('Cache-Control', 'no-cache');
      if (home) res.setHeader('Content-Location', route);
      res.end(req.method === 'HEAD' ? undefined : content);
      return;
    }
    next();
  };
}

export function publicGuides(): Plugin {
  return {
    name: 'lyxii-public-guides',
    generateBundle() {
      for (const [route, locale] of guides) {
        this.emitFile({ type: 'asset', fileName: route.slice(1), source: renderGuide(locale) });
      }
    },
    configureServer(server) {
      server.middlewares.use(serveGuides());
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveGuides(server.config.build.outDir));
    },
  };
}
