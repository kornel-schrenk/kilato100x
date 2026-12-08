// What a person needs to trust the page before passing it on. Each test here answers a finding of the third review
// round (the ship test): a way back after location is refused, a rough position said as rough, what Open now leaves
// out, a map that shows the places "Most relevant" names, search that forgives an apostrophe, dialogs that keep the
// keyboard inside, and a map credit the open sheet does not cover.
import { test, expect, DEAK, openAt, rows, center, mode, metres } from './fixtures.ts';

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

  test('Open now says how many places it leaves out for unknown hours, and one tap shows them all again', async ({ page }) => {
    await openAt(page);
    const all = await rows(page);
    const unknown = all.filter((r) => r.open === null || r.open === 'unclear').length;
    expect(unknown).toBeGreaterThan(0);
    await page.locator('.open-now').click();
    const note = page.locator('#feature-notes .notice');
    await expect(note).toContainText(`${unknown} more places have no clear opening hours`);
    await note.locator('button').click();
    await expect(page.locator('.open-now')).toHaveAttribute('aria-pressed', 'false');
    await expect(note).toHaveCount(0);
    await expect.poll(async () => (await rows(page)).length).toBe(all.length);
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
