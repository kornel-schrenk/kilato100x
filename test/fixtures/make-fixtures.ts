// Cuts the recorded test slice from a real build in public/data: the cells around Deák tér (and 600 m south of it, for
// the walk), Újpest centre and Csepel centre, a meta.json that lists only those cells, and the search rows inside them.
// Run after `npm run data`: node test/fixtures/make-fixtures.ts
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { cellKey, cellsForCircle, distanceM } from '../../src/core/geo.ts';
import type { Meta, SearchRow } from '../../src/core/data.ts';

const SRC = 'public/data';
const OUT = 'test/fixtures/data';
const POINTS = [
  { lat: 47.4979, lon: 19.054 }, // Deák tér
  { lat: 47.4952, lon: 19.054 }, // 300 m south
  { lat: 47.4925, lon: 19.054 }, // 600 m south
  { lat: 47.56, lon: 19.089 }, // Újpest centre
  { lat: 47.43, lon: 19.07 }, // Csepel centre
];

const meta = JSON.parse(readFileSync(join(SRC, 'meta.json'), 'utf8')) as Meta;
const keys = new Set(POINTS.flatMap((p) => cellsForCircle(p).map(cellKey)).filter((k) => meta.cells[k]));
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'cells'), { recursive: true });
let bytes = 0;
for (const k of keys) {
  const text = readFileSync(join(SRC, 'cells', `${k}.json`), 'utf8');
  writeFileSync(join(OUT, 'cells', `${k}.json`), text);
  bytes += text.length;
}
const cells: Meta['cells'] = {};
for (const k of [...keys].sort()) cells[k] = meta.cells[k];
const counts = { ...meta.counts };
const outMeta = { ...meta, cells, counts };
writeFileSync(join(OUT, 'meta.json'), JSON.stringify(outMeta));
if (existsSync(join(SRC, 'search.json'))) {
  const rows = JSON.parse(readFileSync(join(SRC, 'search.json'), 'utf8')) as SearchRow[];
  // Search rows only within 1 km of the test points: enough for the search tests, and it keeps the slice small.
  const kept = rows.filter((r) => POINTS.some((p) => distanceM(p, { lat: r[3], lon: r[4] }) <= 1000));
  const text = JSON.stringify(kept);
  writeFileSync(join(OUT, 'search.json'), text);
  bytes += text.length;
  console.log(`search rows ${kept.length} of ${rows.length}`);
}
console.log(`${keys.size} cells, ${(bytes / 1024).toFixed(0)} KB`);
