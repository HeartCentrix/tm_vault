// Run after vite build --manifest. Count all statically imported JS once.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? 'dist';
const manifest = JSON.parse(readFileSync(join(root, '.vite/manifest.json'), 'utf8'));
const initial = new Set();
function visit(key) {
  if (initial.has(key)) return;
  const chunk = manifest[key];
  assert(chunk, `Missing bundle for ${key}`);
  initial.add(key);
  for (const dependency of chunk.imports ?? []) visit(dependency);
}
visit('index.html');
const routes = [
  'Activity', 'Configuration', 'Docs', 'GlobalSearch', 'Health', 'Overview',
  'Protection', 'Recovery', 'Settings', 'SettingsStorage/index', 'Tenants',
];
for (const page of routes) {
  const key = `src/pages/${page}.tsx`;
  assert(manifest[key]?.isDynamicEntry, `${page} must have a route bundle`);
  assert(!initial.has(key), `${page} is loaded before navigation`);
  assert(statSync(join(root, manifest[key].file)).size > 0);
}
const bytes = [...initial].reduce((sum, key) => sum + statSync(join(root, manifest[key].file)).size, 0);
console.log(`Initial JS: ${bytes} bytes. Verified ${routes.length} deferred pages.`);
