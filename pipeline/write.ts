// Writes the files the page loads: meta.json, one file per grid cell, and the name search index.

import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { CATEGORIES, type Category } from '../src/core/categories.ts';
import { DATA_VERSION, toRecord, type CellFile, type Meta, type PlaceRecord, type SearchRow } from '../src/core/data.ts';
import { cellKey, cellOf, type Polygon } from '../src/core/geo.ts';
import type { Place } from '../src/core/nearby.ts';

/** Douglas-Peucker on a ring of [lon, lat], tolerance in degrees. Keeps the ring closed. */
export function simplifyRing(ring: number[][], tol: number): number[][] {
  if (ring.length <= 4) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const stack: [number, number][] = [[0, ring.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = 0, idx = -1;
    const [ax, ay] = ring[a], [bx, by] = ring[b];
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = ring[i];
      let t = len2 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx >= 0 && maxD > tol) { keep[idx] = 1; stack.push([a, idx], [idx, b]); }
  }
  const out = ring.filter((_, i) => keep[i]).map(([x, y]) => [Math.round(x * 1e5) / 1e5, Math.round(y * 1e5) / 1e5]);
  return out.length >= 4 ? out : ring;
}

export type WriteResult = { cells: number; bytes: number; gzBytes: number; searchBytes: number; searchGzBytes: number; largestCell: { key: string; bytes: number; gz: number } };

export function writeData(outDir: string, places: Place[], boundary: Polygon[], dates: { osmDate: string; wikiDate: string; built?: string }): WriteResult {
  rmSync(join(outDir, 'cells'), { recursive: true, force: true });
  mkdirSync(join(outDir, 'cells'), { recursive: true });
  const sorted = [...places].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // The cell comes from the coordinates as written (rounded to 5 decimals), so a place a few centimetres from a cell
  // edge sits in the cell that the page computes for it.
  const cells = new Map<string, PlaceRecord[]>();
  for (const p of sorted) {
    const r = toRecord(p);
    const k = cellKey(cellOf({ lat: r.y, lon: r.x }));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k)!.push(r);
  }
  let bytes = 0, gzBytes = 0;
  let largest = { key: '', bytes: 0, gz: 0 };
  const cellCounts: Record<string, number> = {};
  for (const [k, list] of [...cells].sort()) {
    const file: CellFile = { v: DATA_VERSION, cell: k, places: list };
    const text = JSON.stringify(file);
    writeFileSync(join(outDir, 'cells', `${k}.json`), text);
    const gz = gzipSync(text).length;
    bytes += text.length;
    gzBytes += gz;
    if (gz > largest.gz) largest = { key: k, bytes: text.length, gz };
    cellCounts[k] = list.length;
  }
  const search: SearchRow[] = sorted
    .filter((p) => p.name)
    .map((p) => [p.name!, p.nameEn ?? p.nameHu ?? '', p.cat, Math.round(p.lat * 1e5) / 1e5, Math.round(p.lon * 1e5) / 1e5, p.id]);
  const searchText = JSON.stringify(search);
  const searchGz = gzipSync(searchText).length;
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Record<Category, number>;
  for (const p of places) counts[p.cat]++;
  const meta: Meta = {
    v: DATA_VERSION,
    built: dates.built ?? new Date().toISOString(),
    osmDate: dates.osmDate,
    wikiDate: dates.wikiDate,
    counts: { ...counts, total: places.length, articles: places.filter((p) => p.wiki && (p.wiki.hu || p.wiki.en)).length },
    boundary: boundary.map((poly) => poly.map((ring) => simplifyRing(ring, 0.0002))),
    cells: cellCounts,
    searchGz,
  };
  writeFileSync(join(outDir, 'meta.json'), JSON.stringify(meta));
  writeFileSync(join(outDir, 'search.json'), searchText);
  return { cells: cells.size, bytes, gzBytes, searchBytes: searchText.length, searchGzBytes: searchGz, largestCell: largest };
}
