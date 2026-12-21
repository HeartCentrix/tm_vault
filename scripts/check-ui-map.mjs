import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const registered = new Set(Array.from(
  read('../src/App.tsx').matchAll(/<Route\s+path="([^"]+)"/g), match => match[1],
));
const documented = Array.from(read('../UI_API.md').matchAll(/^\| `([^`]+)` \|/gm), match => match[1]);
assert(registered.has('*') && registered.has('/signin'));
assert.deepEqual(documented.sort(), [...registered].sort(), 'Update UI_API.md for changed routes');
console.log(`Verified ${registered.size} UI paths`);
