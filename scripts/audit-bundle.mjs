// Audit dist/ against the YouTube Playables budgets.
// Run after `npm run build`:  npm run audit
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = new URL('../dist', import.meta.url).pathname;
const MiB = 1024 * 1024;

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

const files = walk(DIST);
let total = 0;
let initialGzip = 0; // everything here loads before gameReady in the starter
const problems = [];

for (const f of files) {
  const size = statSync(f).size;
  total += size;
  initialGzip += gzipSync(readFileSync(f)).length;
  const name = relative(DIST, f);
  if (size >= 30 * MiB) problems.push(`FILE OVER 30 MiB: ${name}`);
  if (!/^[A-Za-z0-9._/-]+$/.test(name)) problems.push(`BAD FILENAME CHARS: ${name}`);
}
if (files.length > 8000) problems.push(`FILE COUNT OVER 8000: ${files.length}`);
if (total >= 250 * MiB) problems.push('TOTAL BUNDLE OVER 250 MiB');
if (initialGzip >= 30 * MiB) problems.push('INITIAL BUNDLE (gzip) OVER 30 MiB');

console.log(`Files:            ${files.length}  (limit 8000)`);
console.log(`Total bundle:     ${(total / MiB).toFixed(2)} MiB  (limit 250)`);
console.log(`Initial (gzip):   ${(initialGzip / MiB).toFixed(2)} MiB  (limit 30, should be < 15)`);
console.log(
  initialGzip < 15 * MiB
    ? 'Initial bundle:   under the 15 MiB SHOULD target ✓'
    : 'Initial bundle:   over the 15 MiB SHOULD target (still under the 30 MiB MUST)',
);
if (problems.length) {
  console.log('\nPROBLEMS:\n' + problems.map((p) => ' - ' + p).join('\n'));
  process.exit(1);
}
console.log('\nBundle audit: PASS');
