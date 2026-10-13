import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve('dist');
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));
function requireFile(path) { if (!existsSync(resolve(root, path))) throw new Error(`Missing extension asset: ${path}`); }
if (manifest.manifest_version !== 3 || manifest.background.type !== 'module') throw new Error('Manifest V3 module worker is required');
if (manifest.host_permissions?.length) throw new Error('Host access must only be requested at runtime');
if (manifest.permissions.some(permission => !['storage', 'alarms'].includes(permission))) throw new Error('Unexpected mandatory permission');
for (const path of [manifest.background.service_worker, manifest.action.default_popup, manifest.options_ui.page, 'statistics.html', ...Object.values(manifest.icons)]) requireFile(path);
for (const page of ['popup.html', 'options.html', 'statistics.html']) {
  const html = readFileSync(resolve(root, page), 'utf8');
  for (const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
    if (/^https?:/.test(match[1])) throw new Error('Remote script or stylesheet is forbidden');
    requireFile(match[1].replace(/^\.\//, ''));
  }
}
for (const [size, path] of Object.entries(manifest.icons)) {
  const image = readFileSync(resolve(root, path));
  if (image.readUInt32BE(16) !== Number(size) || image.readUInt32BE(20) !== Number(size)) throw new Error('Icon dimensions do not match Manifest');
}
const background = readFileSync(resolve(root, manifest.background.service_worker), 'utf8');
for (const match of background.matchAll(/from["']([^"']+)["']/g)) requireFile(match[1].replace(/^\.\//, ''));
for (const file of readdirSync(resolve(root, 'assets')).filter(name => name.endsWith('.js'))) {
  if (/mock-valid-key|8787\.58848766|test-model-a/.test(readFileSync(resolve(root, 'assets', file), 'utf8'))) throw new Error('Test fixtures must not ship in production');
}
console.log('Extension package check passed: Manifest, permissions, pages, module imports, icons and fixture exclusion.');
