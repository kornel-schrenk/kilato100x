import { test, expect, DEAK, south, openAt, rows } from './fixtures.ts';
import { gzipSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

test.use({ geolocation: DEAK, permissions: ['geolocation'] });

/** Ways a coordinate could appear in a request: 3 or more decimals, truncated or rounded, with a dot, a comma or URL-encoded. */
function patterns(v: number): RegExp[] {
  const out = new Set<string>();
  for (const s of [Math.trunc(v * 1000) / 1000, Math.round(v * 1000) / 1000].map((x) => x.toFixed(3))) {
    out.add(s.replace('.', '\\.'));
    out.add(s.replace('.', ','));
    out.add(s.replace('.', '%2C'));
  }
  return [...out].map((s) => new RegExp(s));
}

test('the detector itself: a request that carries the position is caught, one that names only a cell is not', () => {
  const leak = 'http://localhost/data/cells/4748_1269.json?near=47.4979,19.0540';
  const clean = 'http://localhost/data/cells/4748_1269.json';
  const found = (text: string) => [...patterns(DEAK.latitude), ...patterns(DEAK.longitude)].some((re) => re.test(text));
  expect(found(leak)).toBe(true);
  expect(found(encodeURIComponent('47,498 19,054'))).toBe(true); // a decimal comma, URL-encoded, rounded
  expect(found(clean)).toBe(false);
});

test('a three-step walk sends the position nowhere, and talks only to this site and the tile server', async ({ page, context, net }) => {
  const positions = [DEAK, south(DEAK, 300), south(DEAK, 600)];
  await openAt(page);
  for (const pos of positions.slice(1)) {
    await context.setGeolocation(pos);
    await expect.poll(async () => (await rows(page))[0]?.distance ?? 9999, { timeout: 15_000 }).toBeLessThan(200);
    await page.waitForTimeout(2500);
  }
  expect(net.requests.length).toBeGreaterThan(10);
  const host = new URL(page.url()).host;
  for (const r of net.requests) {
    const u = new URL(r.url);
    expect([host, 'tile.openstreetmap.org'], r.url).toContain(u.host);
    const text = [r.url, ...Object.values(r.headers), r.body].join('\n');
    for (const pos of positions) for (const re of [...patterns(pos.latitude), ...patterns(pos.longitude)]) expect(text, `${re} in a request to ${r.url}`).not.toMatch(re);
  }
});

test('a first load at Deák tér is light: the page, its code and the data, gzipped', async ({ page, net }) => {
  await openAt(page);
  await page.waitForLoadState('networkidle');
  // Bodies are read as the responses arrive: wait until every data cell asked for has one, or the sum comes up short.
  const isCell = (u: string) => u.includes('/data/cells/');
  await expect.poll(() => net.responses.filter((r) => isCell(r.url)).length).toBe(net.requests.filter((r) => isCell(r.url)).length);
  let total = 0;
  const parts: Record<string, number> = {};
  for (const r of net.responses) {
    const u = new URL(r.url);
    if (u.host === 'tile.openstreetmap.org') continue; // stubbed; tiles are the browser's own cached images
    const gz = gzipSync(r.body).length;
    total += gz;
    const kind = u.pathname.includes('/data/cells/') ? 'cells' : u.pathname.endsWith('meta.json') ? 'meta' : /\.(js|css|html)$|\/$/.test(u.pathname) ? 'code' : 'other';
    parts[kind] = (parts[kind] ?? 0) + gz;
  }
  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/first-load-bytes.json', JSON.stringify({ totalKB: Math.round(total / 1024), parts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v / 1024)])) }, null, 2));
  console.log(`first load at Deák tér: ${Math.round(total / 1024)} KB gzipped`, parts);
  expect(total).toBeLessThan(700 * 1024);
});
