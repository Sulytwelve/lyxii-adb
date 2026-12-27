// Read the installed production dependency graph from pnpm. Do not ship local paths.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const read = file => readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trimEnd();
const [root] = JSON.parse(read(0));
const groups = new Map();
const visited = new Set();
function collect({ dependencies }) {
  for (const [name, dep] of Object.entries(dependencies ?? {})) {
    const key = `${name}@${dep.version}`;
    if (visited.has(key)) continue;
    visited.add(key);
    const { license } = JSON.parse(read(join(dep.path, 'package.json')));
    if (!['MIT', 'OFL-1.1', 'Apache-2.0'].includes(license)) {
      throw new Error(`Review new license for ${key} before distributing`);
    }
    const body = read(join(dep.path, 'LICENSE')).replace(/[ \t]+$/gm, '');
    if (!groups.has(body)) groups.set(body, []);
    groups.get(body).push(`${key} (${license})`);
    collect(dep);
  }
}
collect(root);
if (!visited.size) throw new Error('Missing production dependencies');
const output = [
  'Lyxii ADB\n\n' + read('LICENSE'),
  read('THIRD_PARTY_NOTICES.md'),
  'TelemetryCleaner rules reference\n\n' + read('scripts/telemetry-license.txt'),
  ...Array.from(groups, ([body, owners]) => owners.sort().join('\n') + '\n\n' + body).sort(),
].join('\n\n----------------------------------------\n\n') + '\n';
if (process.argv.includes('--check')) {
  if (read('public/notices.txt') !== output.trimEnd()) throw new Error('Run pnpm notices');
} else {
  writeFileSync('public/notices.txt', output);
}
