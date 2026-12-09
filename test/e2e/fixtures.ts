// Shared test setup. Every request the page makes is recorded. Map tiles get a local image, `data/*` comes from
// test/fixtures/data (a slice of a real build), and a request to any other host is refused and fails the test.
import { test as base, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEAK = { latitude: 47.4979, longitude: 19.054 };
export const UJPEST = { latitude: 47.56, longitude: 19.089 };
export const CSEPEL = { latitude: 47.43, longitude: 19.07 };
export const DEBRECEN = { latitude: 47.5316, longitude: 21.6273 };
/** `m` metres south of a point (one metre of latitude is 1 / 111195.08 degrees on the sphere the page uses). */
export const south = (p: { latitude: number; longitude: number }, m: number) => ({ latitude: p.latitude - m / 111195.08, longitude: p.longitude });

const FIXTURES = join(import.meta.dirname, '..', 'fixtures');
const TILE = readFileSync(join(FIXTURES, 'tile.png'));

export type Recorded = { url: string; method: string; headers: Record<string, string>; body: string };

/**
 * The clock every test starts at: a working Tuesday, early afternoon in Budapest. Without it the tests would see a
 * different city at the weekly publish run (Monday 04:17 or 05:17 in Budapest) than in the daytime, and on a holiday.
 * test/e2e/clock.spec.ts runs the open-now checks again at night and on holidays.
 */
export const DEFAULT_CLOCK = '2026-12-08T13:00:00+01:00';

type Fixtures = {
  /** Where the page's clock starts (an ISO time); it then runs on as usual, so timers and throttles behave. null: the real clock. */
  clockAt: string | null;
  /** Milliseconds from the real clock to the page's clock, set from clockAt. */
  clockShift: number;
  /** Days the data's dates are set back from the page's now; the fixture's own dates would make the page look stale later. */
  dataAgeDays: number;
  net: { requests: Recorded[]; foreign: string[]; responses: { url: string; body: Buffer; type: string }[] };
};

export const test = base.extend<Fixtures>({
  clockAt: [DEFAULT_CLOCK, { option: true }],
  clockShift: [
    async ({ context, clockAt }, use) => {
      const shift = clockAt ? Date.parse(clockAt) - Date.now() : 0;
      // Only Date moves: setTimeout, requestAnimationFrame and performance.now stay real, so nothing waits differently.
      if (shift) {
        await context.addInitScript((ms) => {
          const Real = Date;
          const Shifted = function (this: unknown, ...a: unknown[]) {
            if (!new.target) return new Real(Real.now() + ms).toString();
            return a.length ? new (Real as unknown as new (...b: unknown[]) => Date)(...a) : new Real(Real.now() + ms);
          } as unknown as DateConstructor;
          Object.defineProperties(Shifted, { now: { value: () => Real.now() + ms }, parse: { value: Real.parse }, UTC: { value: Real.UTC }, prototype: { value: Real.prototype } });
          (globalThis as { Date: DateConstructor }).Date = Shifted;
        }, shift);
      }
      await use(shift);
    },
    { auto: true },
  ],
  dataAgeDays: [1, { option: true }],
  net: [
    async ({ context, dataAgeDays, clockShift }, use) => {
      const requests: Recorded[] = [];
      const foreign: string[] = [];
      const responses: Fixtures['net']['responses'] = [];
      await context.route('**/*', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        requests.push({ url: req.url(), method: req.method(), headers: await req.allHeaders(), body: req.postData() ?? '' });
        if (url.protocol === 'data:' || url.protocol === 'blob:') return route.continue();
        if (url.hostname === 'tile.openstreetmap.org') return route.fulfill({ body: TILE, contentType: 'image/png' });
        if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
          const m = /\/data\/([\w./-]+)$/.exec(url.pathname);
          if (!m) return route.continue();
          let body: Buffer;
          try {
            body = readFileSync(join(FIXTURES, 'data', m[1]));
          } catch {
            return route.fulfill({ status: 404, body: 'not in the fixtures' });
          }
          if (m[1] === 'meta.json') {
            const meta = JSON.parse(body.toString('utf8'));
            const at = new Date(Date.now() + clockShift - dataAgeDays * 86400_000).toISOString();
            meta.built = at;
            meta.osmDate = at;
            meta.wikiDate = at;
            body = Buffer.from(JSON.stringify(meta));
          }
          return route.fulfill({ body, contentType: 'application/json' });
        }
        foreign.push(req.url());
        return route.abort('blockedbyclient');
      });
      context.on('response', async (res) => {
        try {
          responses.push({ url: res.url(), body: await res.body(), type: res.headers()['content-type'] ?? '' });
        } catch {
          /* redirects and aborted requests have no body */
        }
      });
      await use({ requests, foreign, responses });
      expect(foreign, 'requests to hosts other than this site and tile.openstreetmap.org').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

type Row = { id: string; name: string; lat: number; lon: number; cat: string; kind: string; open: string | null; wiki: boolean; distance: number };
export const rows = (page: Page) => page.evaluate(() => (window as unknown as { kilato: { rows(): Row[] } }).kilato.rows());
export const markers = (page: Page) => page.evaluate(() => (window as unknown as { kilato: { markers(): string[] } }).kilato.markers());

/** Open the page with location already allowed, and wait for the first list. */
export async function openAt(page: Page) {
  await page.goto('./');
  await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
}

/** Haversine distance in metres, written out again here so the test does not trust the page's own function. */
export function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const mode = (page: Page) => page.evaluate(() => (window as unknown as { kilato: { mode(): string } }).kilato.mode());

/** Tap a place's marker on the map, where the page draws it. Returns false when it is not on screen. */
export async function tapMarker(page: Page, id: string): Promise<boolean> {
  const pt = await page.evaluate((i) => (window as unknown as { kilato: { point(id: string): { x: number; y: number } | null } }).kilato.point(i), id);
  const box = (await page.locator('#map').boundingBox())!;
  if (!pt || pt.x < 10 || pt.y < 10 || pt.x > box.width - 10 || pt.y > box.height - 10) return false;
  await page.mouse.click(box.x + pt.x, box.y + pt.y);
  return true;
}

/**
 * Tap the map where no place is drawn, as near as possible to a point given as fractions of the map's size. Small dots
 * cover about a fifth of the circle on purpose, so a fixed point would sometimes land on a place and open it instead.
 */
export async function tapEmptyMap(page: Page, fx: number, fy: number, how: 'tap' | 'click' = 'click') {
  const pts = await page.evaluate(() => {
    const k = (window as unknown as { kilato: { markers(): string[]; point(id: string): { x: number; y: number } | null } }).kilato;
    return k.markers().map((id) => k.point(id)).filter((p): p is { x: number; y: number } => !!p);
  });
  const box = (await page.locator('#map').boundingBox())!;
  const want = { x: box.width * fx, y: box.height * fy };
  const free: { x: number; y: number }[] = [];
  for (let x = 30; x < box.width - 30; x += 4) for (let y = 30; y < box.height - 30; y += 4) {
    if (pts.every((p) => Math.hypot(p.x - x, p.y - y) >= 16)) free.push({ x, y });
  }
  free.sort((a, b) => Math.hypot(a.x - want.x, a.y - want.y) - Math.hypot(b.x - want.x, b.y - want.y));
  expect(free.length, 'an empty spot on the map').toBeGreaterThan(0);
  const at = { x: box.x + free[0].x, y: box.y + free[0].y };
  if (how === 'tap') await page.touchscreen.tap(at.x, at.y);
  else await page.mouse.click(at.x, at.y);
}

/** A place among the full-size markers (the first 40 rows) that is clear of the position marker in the middle. */
export async function placeToTap(page: Page) {
  const r = (await rows(page)).slice(0, 40).find((x) => x.distance > 40);
  expect(r, 'a place more than 40 m away among the first 40 rows').toBeTruthy();
  return r!;
}

export const center = (page: Page) => page.evaluate(() => (window as unknown as { kilato: { center(): { lat: number; lon: number } | null } }).kilato.center());
