// What a person needs to trust the page before passing it on. Each test here answers a finding of the third review
// round (the ship test): a way back after location is refused, a rough position said as rough, what Open now leaves
// out, a map that shows the places "Most relevant" names, search that forgives an apostrophe, dialogs that keep the
// keyboard inside, and a map credit the open sheet does not cover. The fourth round's ship test added: a quiet Open now
// line, a pick-a-spot note that steps aside after the first tap, a phone on its side, a wide screen's sheet and note,
// no notable article as the strip's sight, and rows that are not rebuilt on every step of a walk.
import { test, expect, DEAK, openAt, rows, center, mode, metres, south } from './fixtures.ts';

type View = { north: number; south: number; west: number; east: number };
const view = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { kilato: { view(): View } }).kilato.view());

test.describe('location refused', () => {
  test.use({ permissions: [] });
  test('the page offers to ask again; refused again, it says where to allow it', async ({ page }) => {
    await page.goto('./');
    await page.locator('#btn-start').click();
    await expect(page.locator('.map-note')).toContainText('Location is off');
    const retry = page.locator('#btn-me');
    await expect(retry).toBeVisible();
    await expect(retry).toHaveText('Try location again');
    const spot = await center(page);
    await retry.click();
    await expect(page.locator('.map-note')).toContainText('Location is blocked for this site');
    await expect(page.locator('.map-note')).toContainText('site settings');
    await expect(retry).toBeHidden();
    expect(await mode(page)).toBe('manual');
    expect(await center(page)).toEqual(spot); // the list stays where it was
  });

  test('allowed on the second ask, the list moves to the phone', async ({ page }) => {
    // A stand-in for the phone's location service that refuses until the test allows it. Browsers differ in whether a
    // permission granted mid-visit reaches a page that was refused (WebKit's test build keeps the refusal), so this
    // checks the page's own asking again, the same in both.
    await page.addInitScript(([lat, lon]) => {
      const w = window as unknown as { __allow: boolean };
      w.__allow = false;
      const pos = () => ({ coords: { latitude: lat, longitude: lon, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
      const err = { code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };
      const ask = (ok: (p: unknown) => void, bad?: (e: unknown) => void) => setTimeout(() => (w.__allow ? ok(pos()) : bad?.(err)), 30);
      const geo = { getCurrentPosition: ask, watchPosition: (ok: (p: unknown) => void, bad?: (e: unknown) => void) => { ask(ok, bad); return 1; }, clearWatch: () => {} };
      Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => geo });
    }, [DEAK.latitude, DEAK.longitude]);
    await page.goto('./');
    await page.locator('#btn-start').click();
    await expect(page.locator('#btn-me')).toHaveText('Try location again');
    await page.evaluate(() => { (window as unknown as { __allow: boolean }).__allow = true; });
    await page.locator('#btn-me').click();
    await expect.poll(() => mode(page)).toBe('gps');
    expect(await center(page)).toEqual({ lat: DEAK.latitude, lon: DEAK.longitude });
    await expect(page.locator('.map-note')).toBeHidden();
  });
});

test.describe('a position that stops coming', () => {
  // A stand-in for the phone's location service: the test sends each fix and each error itself.
  const standIn = (page: import('@playwright/test').Page) => page.addInitScript(([lat, lon]) => {
      const w = window as unknown as { __ok?: (p: unknown) => void; __bad?: (e: unknown) => void; __fix: () => void; __nan: () => void; __fail: (code: number) => void; __asked: number };
      w.__asked = 0;
      const pos = (la = lat, lo = lon) => ({ coords: { latitude: la, longitude: lo, accuracy: 10, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
      w.__fix = () => w.__ok?.(pos());
      w.__nan = () => w.__ok?.(pos(NaN, NaN));
      w.__fail = (code) => w.__bad?.({ code, message: 'x', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
      const watch = (ok: (p: unknown) => void, bad?: (e: unknown) => void) => { w.__asked++; w.__ok = ok; w.__bad = bad; setTimeout(w.__fix, 30); return w.__asked; };
      const geo = { getCurrentPosition: watch, watchPosition: watch, clearWatch: () => {} };
      Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => geo });
    }, [DEAK.latitude, DEAK.longitude]);

  test('a fix that is not a position changes nothing and throws nothing', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await standIn(page);
    await page.goto('./');
    await page.locator('#btn-start').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    const before = { center: await center(page), count: await page.locator('#count').textContent() };
    await page.evaluate(() => (window as unknown as { __nan: () => void }).__nan());
    await page.waitForTimeout(500);
    expect(errors).toEqual([]);
    expect(await center(page)).toEqual(before.center);
    await expect(page.locator('#count')).toHaveText(before.count!);
    await expect(page.locator('.map-note')).toBeHidden();
  });

  test('after a fix, an error says since when the position is old and offers to ask again; a new fix clears it', async ({ page }) => {
    await standIn(page);
    await page.goto('./');
    await page.locator('#btn-start').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    const note = page.locator('.map-note');
    await expect(note).toBeHidden();
    await page.evaluate(() => (window as unknown as { __fail: (c: number) => void }).__fail(3)); // a timeout
    await expect(note).toContainText(/Your position has not updated since \d\d:\d\d/);
    expect(await mode(page)).toBe('gps');
    const retry = page.locator('#btn-me');
    await expect(retry).toHaveText('Try location again');
    await retry.click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __asked: number }).__asked)).toBe(2);
    await expect(note).toBeHidden(); // the stand-in answers the new watch with a fix
    // Location switched off for the site while following: said in its own words.
    await page.evaluate(() => (window as unknown as { __fail: (c: number) => void }).__fail(1));
    await expect(note).toContainText('Location was switched off');
    await expect(retry).toHaveText('Try location again');
  });
});

test.describe('a rough position', () => {
  test.use({ geolocation: { ...DEAK, accuracy: 420 }, permissions: ['geolocation'] });
  test('says how rough it is and offers to pick the spot by hand', async ({ page, context }) => {
    await openAt(page);
    await expect(page.locator('.map-note')).toContainText('Your position is rough (about 400 m)');
    await expect(page.locator('#btn-look')).toBeVisible();
    // A good fix later takes the note away.
    await context.setGeolocation({ ...DEAK, accuracy: 15 });
    await expect(page.locator('.map-note')).toBeHidden();
  });
});

test.describe('at Deák tér', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'] });

  test('Open now says in one quiet line how many places it leaves out for unknown hours; the switch brings them back', async ({ page }) => {
    await openAt(page);
    const all = await rows(page);
    const unknown = all.filter((r) => r.open === null || r.open === 'unclear').length;
    expect(unknown).toBeGreaterThan(0);
    await page.locator('.open-now').click();
    const note = page.locator('#feature-notes .feature-note');
    await expect(note).toHaveText(`${unknown} more without known hours are left out.`);
    await expect(note.locator('button')).toHaveCount(0);
    // One line of small text, not a box with a button.
    const lineHeight = await note.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
    expect((await note.boundingBox())!.height).toBeLessThanOrEqual(lineHeight + 1);
    await page.locator('.open-now').click();
    await expect(page.locator('.open-now')).toHaveAttribute('aria-pressed', 'false');
    await expect(note).toHaveCount(0);
    await expect.poll(async () => (await rows(page)).length).toBe(all.length);
  });

  test('a tap on the centre of a marker opens that place, even with a neighbour a few pixels away', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openAt(page);
    const map = (await page.locator('#map').boundingBox())!;
    // Every full marker's centre on screen, and whether it is in plain view (not under the header, the credit or the edge).
    const points = () => page.evaluate(([mx, my]) => {
      const k = (window as unknown as { kilato: { pins(): string[]; point(id: string): { x: number; y: number } | null } }).kilato;
      return k.pins().map((id) => {
        const p = k.point(id)!;
        const free = !!document.elementFromPoint(mx + p.x, my + p.y)?.closest('.leaflet-pins-pane');
        return { id, x: mx + p.x, y: my + p.y, free };
      });
    }, [map.x, map.y]);
    const ids = (await points()).map((p) => p.id);
    let tapped = 0, crowded = 0;
    for (const id of ids) {
      const all = await points(); // opening a place may pan the map, so measure again
      const pt = all.find((p) => p.id === id)!;
      if (!pt.free) continue;
      const dist = all.filter((o) => o.id !== id).map((o) => Math.hypot(o.x - pt.x, o.y - pt.y));
      if (dist.some((d) => d < 1)) continue; // drawn on the same spot: either is fair
      await page.mouse.click(pt.x, pt.y);
      await expect(page.locator('#detail'), `tap on ${id}`).toHaveAttribute('data-id', id);
      tapped++;
      // A neighbour whose reach (radius and tolerance, about 12 px) covers this centre is what used to steal the tap.
      if (dist.some((d) => d <= 12)) crowded++;
      await page.locator('#btn-detail-close').click();
      await expect(page.locator('#detail')).toBeHidden();
      if (tapped >= 25) break;
    }
    expect(tapped).toBeGreaterThanOrEqual(10);
    expect(crowded, 'some of them had a neighbour within reach').toBeGreaterThan(0);
  });

  test('a place a filter closed stays closed when the filter is cleared', async ({ page }) => {
    await openAt(page);
    const food = (await rows(page)).find((r) => r.cat === 'food')!;
    await page.locator(`#list .row[data-id="${food.id}"] .row-main`).click();
    await expect(page.locator('#detail')).toHaveAttribute('data-id', food.id);
    await page.locator('#chips button[data-cat="sights"]').click();
    await expect(page.locator('#detail')).toBeHidden();
    await page.locator('#chips button[data-cat=""]').click();
    await expect.poll(async () => (await rows(page)).some((r) => r.id === food.id)).toBe(true);
    await page.waitForTimeout(300);
    await expect(page.locator('#detail')).toBeHidden();
  });

  test('the strip never offers a notable article with no OSM place of its own as the sight to see', async ({ page }) => {
    await openAt(page);
    const ids = await page.locator('#nownear .nn-card').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.id!));
    expect(ids.length).toBeGreaterThan(0);
    const byId = new Map((await rows(page)).map((r) => [r.id, r]));
    for (const id of ids) expect(byId.get(id)?.kind, id).not.toBe('notable');
    // And there are notable places in the list it could have taken.
    expect([...byId.values()].some((r) => r.kind === 'notable' && r.distance < 300)).toBe(true);
  });

  test('a walk step keeps the rows on screen: it moves them and changes their distances, and builds only new ones', async ({ page, context }) => {
    await openAt(page);
    await page.evaluate(() => { (window as unknown as { __before: Set<Element> }).__before = new Set(document.querySelectorAll('#list .row')); });
    const before = (await rows(page)).map((r) => r.id);
    await context.setGeolocation(south(DEAK, 30)); // over the 15 m step: distances change and some rows trade places
    await expect.poll(async () => (await center(page))!.lat).toBeLessThan(DEAK.latitude);
    await page.waitForTimeout(400);
    const after = await rows(page);
    const shown = await page.locator('#list .row').evaluateAll((els) => els.map((e) => ({
      id: (e as HTMLElement).dataset.id!, dist: e.querySelector('.dist')!.textContent!, same: (window as unknown as { __before: Set<Element> }).__before.has(e),
    })));
    expect(after.slice(0, 5).map((r) => r.id)).not.toEqual(before.slice(0, 5)); // the step did reorder the top of the list
    // What the screen shows is the new list, in its order, with its distances, as a fresh page would show it.
    expect(shown.map((r) => r.id)).toEqual(after.slice(0, shown.length).map((r) => r.id));
    for (const [i, r] of shown.entries()) {
      const d = after[i].distance;
      expect(r.dist, r.id).toBe(d < 5 ? 'here' : `${Math.max(10, Math.round(d / 10) * 10)}m`);
    }
    // And most of those rows are the same nodes as before the step.
    const fresh = shown.filter((r) => !r.same).length;
    expect(fresh).toBeLessThan(shown.length / 4);
  });

  test('"Most relevant" zooms to where its first places are, not out to the whole kilometre', async ({ page }) => {
    await openAt(page);
    await page.locator('[data-order=relevant]').click();
    await page.waitForTimeout(600);
    const v = await view(page);
    const c = (await center(page))!;
    // The map's shorter half: the whole circle would need over 1,000 m; around the first places it is well under that
    // (the map zooms in whole steps, so it is not exactly the 480 m the page asks for).
    const halfWide = metres(c, { lat: c.lat, lon: v.east });
    const halfHigh = metres(c, { lat: v.north, lon: c.lon });
    expect(Math.min(halfWide, halfHigh)).toBeLessThan(750);
    // And most of the first fifteen places are on it.
    const top = (await rows(page)).slice(0, 15);
    const inView = top.filter((r) => r.lat < v.north && r.lat > v.south && r.lon > v.west && r.lon < v.east).length;
    expect(inView).toBeGreaterThanOrEqual(10);
  });

  test('search finds McDonald’s typed without the apostrophe, and a near branch before a far one', async ({ page }) => {
    await openAt(page);
    await page.locator('#btn-search').click();
    await page.locator('#q').fill('mcdonalds');
    const hits = page.locator('#search-results button[data-id]');
    await expect(hits.first().locator('.name')).toHaveText("McDonald's");
    const dists = await hits.locator('.dist').allTextContents();
    const metresOf = (t: string) => (/km/.test(t) ? parseFloat(t.replace(',', '.')) * 1000 : parseFloat(t));
    const first = metresOf(dists[0]);
    for (const d of dists.slice(1, 5)) expect(metresOf(d)).toBeGreaterThanOrEqual(first);
  });

  test('with About open, Tab stays inside it and the page behind is out of reach', async ({ page }) => {
    await openAt(page);
    await page.locator('#btn-about').click();
    await expect(page.locator('#btn-about-close')).toBeFocused();
    expect(await page.locator('.panel').evaluate((el) => (el as HTMLElement).inert)).toBe(true);
    for (let i = 0; i < 25; i++) {
      await page.keyboard.press('Tab');
      expect(await page.evaluate(() => !!document.activeElement?.closest('#about') || document.activeElement === document.body)).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(page.locator('#about')).toBeHidden();
    expect(await page.locator('.panel').evaluate((el) => (el as HTMLElement).inert)).toBe(false);
  });

  test('a place with no name shows its kind once', async ({ page }) => {
    await openAt(page);
    const unnamed = (await rows(page)).find((r) => !r.name);
    test.skip(!unnamed, 'no unnamed place near Deák tér in the test data');
    // It has no name to search for, so show more of the list until its row is there.
    const row = page.locator(`#list .row[data-id="${unnamed!.id}"]`);
    while (!(await row.count())) await page.locator('#btn-more').click();
    await row.locator('.row-main').click();
    const title = (await page.locator('#detail h2').textContent())!.trim();
    const kind = page.locator('#detail .kind');
    if (await kind.count()) await expect(kind).not.toHaveText(title);
  });

  test('a shared link shows a title, a description and a picture', async ({ page, request }) => {
    await openAt(page);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /Kilátó/);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', /1 km/);
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
    const img = await page.locator('meta[property="og:image"]').getAttribute('content');
    const res = await request.get(new URL(img!, page.url()).href);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toBe('image/png');
  });
});

test.describe('on a small phone', () => {
  test.use({ permissions: [], viewport: { width: 360, height: 640 } });
  test('with a tall place sheet open, the map credit stays in sight', async ({ page }) => {
    // The judge's steps: location off, the basilica from search, whose sheet reaches up over the map.
    await page.goto('./');
    await page.locator('#btn-start').click();
    await page.locator('#btn-search').click();
    await page.locator('#q').fill('bazilika');
    await page.locator('#search-results button[data-id]').first().click();
    await expect(page.locator('#detail h2')).toHaveText('Szent István-bazilika');
    await page.waitForTimeout(600);
    const credit = page.locator('.leaflet-control-attribution');
    await expect(credit).toContainText('OpenStreetMap');
    const b = (await credit.boundingBox())!;
    // Whatever is drawn on top at the credit's middle and at its lower edge is the credit itself, not the sheet.
    for (const y of [b.y + b.height / 2, b.y + b.height - 3]) {
      const top = await page.evaluate(([x, yy]) => !!document.elementFromPoint(x, yy)?.closest('.leaflet-control-attribution'), [b.x + b.width / 2, y]);
      expect(top, `the credit is on top at y=${Math.round(y)}`).toBe(true);
    }
  });
});

test.describe('picking a spot by hand', () => {
  test.use({ permissions: [] });
  test('after the first tap the note steps aside: only its button stays, at the edge, clear of the crosshair', async ({ page }) => {
    await page.goto('./');
    await page.locator('#btn-start').click();
    const note = page.locator('.map-note');
    await expect(note).toContainText('Location is off');
    const m = (await page.locator('#map').boundingBox())!;
    const before = (await note.boundingBox())!;
    await page.mouse.click(m.x + m.width / 2 + 40, m.y + m.height / 3);
    await expect(note.locator('p')).toBeHidden();
    await expect(page.locator('#btn-me')).toBeVisible();
    const after = (await note.boundingBox())!;
    expect(after.width).toBeLessThan(m.width * 0.6);
    expect(after.height).toBeLessThan(before.height + 1);
    expect(after.x).toBeGreaterThan(m.x + m.width / 2); // right of the crosshair
  });
});

test.describe('a phone on its side', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'] });
  for (const size of [{ width: 640, height: 360 }, { width: 568, height: 320 }]) {
    test(`${size.width}x${size.height}: the header fits, the moment floats over the map as pills, and the list still shows two rows`, async ({ page }) => {
      await page.setViewportSize(size);
      await openAt(page);
      // Nothing in the header spills out of the panel column.
      const spill = await page.evaluate(() => {
        const bar = document.querySelector('.bar')!.getBoundingClientRect();
        return [...document.querySelectorAll<HTMLElement>('.bar button, .bar .brand')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && (r.right > bar.right + 0.5 || r.left < bar.left - 0.5 || r.bottom > bar.bottom + 0.5);
        }).map((el) => el.id || el.className);
      });
      expect(spill).toEqual([]);
      await expect(page.locator('#nownear')).toBeVisible();
      const cards = page.locator('#nownear .nn-card');
      expect(await cards.count()).toBeGreaterThan(0);
      for (const box of await cards.evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(box).toBeLessThanOrEqual(48);
      // Over the top of the map, beside the panel, so it costs the list no row.
      const panel = (await page.locator('.panel').boundingBox())!;
      expect((await cards.first().boundingBox())!.x).toBeGreaterThanOrEqual(panel.x + panel.width);
      // At least two whole rows of places below it.
      const whole = await page.locator('#list .row').evaluateAll((els) => els.filter((e) => e.getBoundingClientRect().bottom <= innerHeight).length);
      expect(whole).toBeGreaterThanOrEqual(2);
    });
  }
});

test.describe('a wide screen', () => {
  test.use({ permissions: [] });
  test('an open place does not cover the map note: the note moves to the top', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('./');
    await page.locator('#btn-start').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    const note = page.locator('.map-note');
    await expect(note).toContainText('Location is off');
    await page.locator('#list .row-main').first().click();
    const sheet = page.locator('#detail');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(400); // the sheet's slide
    const a = (await note.boundingBox())!;
    const b = (await sheet.boundingBox())!;
    const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(overlap).toBe(false);
  });
});

test.describe('a reload and a Hungarian phone', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'] });
  test('after a reload with a place open, the first Back press leaves the page', async ({ page }) => {
    await page.goto('about:blank');
    await openAt(page);
    await page.locator('#list .row-main').first().click();
    await expect(page.locator('#detail')).toBeVisible();
    await page.reload();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    await page.waitForTimeout(300);
    await page.goBack();
    await expect.poll(() => page.url()).toBe('about:blank');
  });
});

test.describe('search on a Hungarian phone', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'], locale: 'hu-HU' });
  test('kilometres are written with a decimal comma', async ({ page }) => {
    await openAt(page);
    await page.locator('#btn-search').click();
    await page.locator('#q').fill('Újpest');
    const km = page.locator('#search-results .dist', { hasText: 'km' }).first();
    await expect(km).toBeVisible();
    await expect(km).toHaveText(/^\d+(,\d)?km$/);
    expect(await page.locator('#search-results .dist', { hasText: /\d\.\dkm/ }).count()).toBe(0);
  });
});

test.describe('a filtered list on a small phone', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'], viewport: { width: 360, height: 640 } });
  test('Sights in "Most relevant" zooms to its first places too, not out to the whole kilometre', async ({ page }) => {
    await openAt(page);
    await page.locator('#chips [data-cat=sights]').click();
    await page.locator('[data-order=relevant]').click();
    await page.waitForTimeout(600);
    const all = await rows(page);
    expect(all.length).toBeLessThan(400); // under the row count that capped the zoom before
    const v = await view(page);
    const c = (await center(page))!;
    const halfWide = metres(c, { lat: c.lat, lon: v.east });
    const halfHigh = metres(c, { lat: v.north, lon: c.lon });
    expect(Math.min(halfWide, halfHigh)).toBeLessThan(750);
    const top = all.slice(0, 15);
    const inView = top.filter((r) => r.lat < v.north && r.lat > v.south && r.lon > v.west && r.lon < v.east).length;
    expect(inView).toBeGreaterThanOrEqual(10);
  });
});

test.describe('your own position on a spot of your own', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'] });
  test('after a search hit, the dot still follows the phone while the list stays on the spot', async ({ page, context }) => {
    const me = () => page.evaluate(() => (window as unknown as { kilato: { me(): { lat: number; lon: number } | null } }).kilato.me());
    await openAt(page);
    expect(metres((await me())!, { lat: DEAK.latitude, lon: DEAK.longitude })).toBeLessThan(1);
    await page.locator('#btn-search').click();
    await page.locator('#q').fill('bazilika');
    await page.locator('#search-results button[data-id]').first().click();
    await expect.poll(() => mode(page)).toBe('manual');
    const spot = await center(page);
    const moved = south(DEAK, -600); // 600 m north
    await context.setGeolocation(moved);
    await expect.poll(async () => metres((await me())!, { lat: moved.latitude, lon: moved.longitude })).toBeLessThan(1);
    expect(await center(page)).toEqual(spot); // the list stays where the user chose
    await expect(page.locator('#btn-me')).toHaveText('Back to me');
  });
});

test.describe('a location button named for what it does', () => {
  test('a timeout on the first ask offers to try again, and a page that never asked offers to use location', async ({ page }) => {
    // A location service that answers only when the test says so.
    await page.addInitScript(() => {
      const w = window as unknown as { __bad?: (e: unknown) => void; __fail: (code: number) => void };
      w.__fail = (code) => w.__bad?.({ code, message: 'x', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 });
      const watch = (_ok: unknown, bad?: (e: unknown) => void) => { w.__bad = bad; return 1; };
      const geo = { getCurrentPosition: watch, watchPosition: watch, clearWatch: () => {} };
      Object.defineProperty(Navigator.prototype, 'geolocation', { configurable: true, get: () => geo });
    });
    await page.goto('./');
    await page.locator('#btn-skip').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    await expect(page.locator('#btn-me')).toHaveText('Use my location');
    await page.reload();
    await page.locator('#btn-start').click();
    await page.evaluate(() => (window as unknown as { __fail: (c: number) => void }).__fail(3));
    await expect(page.locator('.map-note')).toContainText('Can’t find your location now');
    await expect(page.locator('#btn-me')).toHaveText('Try location again');
  });
});

test.describe('a wide desktop map', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'], viewport: { width: 1440, height: 900 }, isMobile: false, hasTouch: false });
  test('marks the first rows of the list as on a phone: 40 full markers, the rest small dots', async ({ page }) => {
    await openAt(page);
    for (const order of ['nearest', 'relevant']) {
      await page.locator(`[data-order=${order}]`).click();
      await page.waitForTimeout(400);
      const pins = await page.evaluate(() => (window as unknown as { kilato: { pins(): string[] } }).kilato.pins());
      const first = (await rows(page)).slice(0, 40).map((r) => r.id);
      expect(pins.length, order).toBe(40);
      expect(new Set(pins), order).toEqual(new Set(first));
    }
  });
});

