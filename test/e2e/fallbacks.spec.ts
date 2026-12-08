import { test, expect, DEBRECEN, openAt, rows, center, metres, mode, tapMarker, tapEmptyMap, placeToTap } from './fixtures.ts';

test.describe('in Debrecen', () => {
  test.use({ geolocation: DEBRECEN, permissions: ['geolocation'] });
  test('the page says it covers Budapest only, and offers a look around Deák tér', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#notice')).toContainText('Budapest only');
    expect(await rows(page)).toEqual([]);
    await page.locator('#btn-deak').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
  });
});

test.describe('with location refused', () => {
  test.use({ permissions: [] });
  test('a place is found by name, and a tapped point lists the places around it', async ({ page }) => {
    await page.goto('./');
    await page.locator('#btn-start').click();
    await expect(page.locator('.map-note')).toContainText('Location is off');

    await page.locator('#btn-search').click();
    await page.locator('#q').fill('bazilika');
    const hit = page.locator('#search-results button[data-id]').first();
    await expect(hit.locator('.name')).toHaveText('Szent István-bazilika'); // the basilica itself comes before its treasury
    await hit.click();
    await expect(page.locator('#detail h2')).toHaveText('Szent István-bazilika');
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();

    await page.locator('#btn-detail-close').click();
    const before = await center(page);
    await tapEmptyMap(page, 0.3, 0.7, 'tap');
    await expect.poll(async () => JSON.stringify(await center(page))).not.toBe(JSON.stringify(before));
    const c = (await center(page))!;
    await expect.poll(async () => (await rows(page)).length).toBeGreaterThan(0);
    for (const r of await rows(page)) expect(metres(c, r)).toBeLessThanOrEqual(1000.5);
  });
});

test.describe('data age', () => {
  test.use({ permissions: ['geolocation'], geolocation: { latitude: 47.4979, longitude: 19.054 } });
  test('fresh data shows its date and no warning', async ({ page }) => {
    await openAt(page);
    await expect(page.locator('#age')).toContainText('1 day old');
    await expect(page.locator('#age')).not.toHaveClass(/stale/);
    await expect(page.locator('#stale')).toBeHidden();
  });
  test.describe('12 days old', () => {
    test.use({ dataAgeDays: 12 });
    test('shows a warning', async ({ page }) => {
      await openAt(page);
      await expect(page.locator('#age')).toHaveClass(/stale/);
      await expect(page.locator('#age')).toContainText('12 days old');
      await expect(page.locator('#age')).toContainText('may have stalled');
      // Said above the list too, on the first screen of results, not only in the footer under every row.
      const top = page.locator('#stale');
      await expect(top).toBeVisible();
      await expect(top).toContainText('may have stalled');
      const box = (await top.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
    });
  });
});

test.describe('a slow start', () => {
  test.use({ permissions: [] });
  test('a tap before the place data has arrived still gets its list as soon as the data comes', async ({ page }) => {
    await page.route('**/data/meta.json', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.fallback(); });
    await page.goto('./');
    await page.locator('#btn-skip').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible({ timeout: 10_000 }); // not at the next minute tick
  });
});

test.describe('a late first fix', () => {
  test('after the location times out, the first fix takes over from Deák tér', async ({ page }) => {
    const BRIDGE = { latitude: 47.5143, longitude: 19.0448 }; // Margit híd, Pest end
    await page.addInitScript((pos) => {
      const geo = {
        watchPosition(ok: PositionCallback, fail: PositionErrorCallback) {
          setTimeout(() => fail({ code: 3, message: 'Timeout expired', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError), 300);
          setTimeout(() => ok({ coords: { latitude: pos.latitude, longitude: pos.longitude, accuracy: 20 }, timestamp: Date.now() } as GeolocationPosition), 2500);
          return 1;
        },
        clearWatch() {},
        getCurrentPosition() {},
      };
      Object.defineProperty(navigator, 'geolocation', { value: geo });
    }, BRIDGE);
    await page.goto('./');
    await page.locator('#btn-start').click();
    await expect.poll(() => mode(page)).toBe('manual'); // first the fallback to Deák tér
    await expect.poll(() => mode(page), { timeout: 10_000 }).toBe('gps');
    const c = (await center(page))!;
    expect(metres(c, { lat: BRIDGE.latitude, lon: BRIDGE.longitude })).toBeLessThan(1);
    await expect(page.locator('.map-note')).toBeHidden();
  });
});

test.describe('picking a spot', () => {
  test.use({ permissions: [] });
  test('a tap on a place on the map opens it and leaves the spot where it was', async ({ page }) => {
    await page.goto('./');
    await page.locator('#btn-skip').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    const before = await center(page);
    const r = await placeToTap(page);
    expect(await tapMarker(page, r.id)).toBe(true);
    await expect(page.locator('#detail')).toBeVisible();
    await page.waitForTimeout(2500); // a moved spot would rebuild the list within 2 s
    expect(await center(page)).toEqual(before);
  });

  test('a search hit shows the place even when a filter would hide it', async ({ page }) => {
    await page.goto('./');
    await page.locator('#btn-skip').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    await page.locator('#chips button[data-cat="stay"]').click();
    await page.locator('#btn-search').click();
    await page.locator('#q').fill('bazilika');
    await page.locator('#search-results button[data-id]').first().click();
    await expect(page.locator('#detail h2')).toHaveText('Szent István-bazilika');
    await expect(page.locator('#chips button[data-cat="stay"]')).toHaveAttribute('aria-pressed', 'false');
  });
});
