// Count every script, preload and stylesheet shipped by the production entry.
// Preview builds are verified by hash before reading files from disk.
const { strict: assert } = require('node:assert');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { gzipSync } = require('node:zlib');
const dist = require('../preview/server.cjs').previewDist();
const html = readFileSync(join(dist, 'index.html'), 'utf8');
const paths = new Set([...html.matchAll(/(?:src|href)="(\/assets\/[\w.-]+\.(?:js|css))"/g)].map(match => match[1]));
const bytes = {js: 0, css: 0};
for (const file of paths) {
  const ext = file.split('.').pop();
  bytes[ext] += gzipSync(readFileSync(join(dist, file)), {level: 9}).length;
}
console.log('Initial compressed bytes', bytes);
assert(bytes.js && bytes.css, 'Entry files missing from budget');
assert(bytes.js <= 400000, 'Load secondary tools on demand to keep the initial JS within 400 kB');
assert(bytes.css <= 43000, 'Load secondary styles with their tools to keep initial CSS within 43 kB');
