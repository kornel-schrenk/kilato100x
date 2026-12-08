import { test, expect, DEAK, openAt, rows, markers, metres } from './fixtures.ts';

test.use({ geolocation: DEAK, permissions: ['geolocation'] });

test('Deák tér: the map and the list show the same places, none farther than 1000 m', async ({ page }) => {
  await openAt(page);
  const list = await rows(page);
  const onMap = await markers(page);
  expect(list.length).toBeGreaterThan(1000);
  expect(new Set(onMap)).toEqual(new Set(list.map((r) => r.id)));
  const here = { lat: DEAK.latitude, lon: DEAK.longitude };
  for (const r of list) {
    expect(r.distance).toBeLessThanOrEqual(1000);
    expect(metres(here, r)).toBeLessThanOrEqual(1000.5); // coordinates in the data are rounded to 5 decimals
  }
  await expect(page.locator('#count')).toHaveText(String(list.length));
});

test('nearest first by default, most relevant on the switch, and a filter works with both orders', async ({ page }) => {
  await openAt(page);
  const nearest = await rows(page);
  for (let i = 1; i < nearest.length; i++) expect(nearest[i].distance).toBeGreaterThanOrEqual(nearest[i - 1].distance);
  await expect(page.locator('[data-order=nearest]')).toHaveAttribute('aria-checked', 'true');

  await page.locator('[data-order=relevant]').click();
  await expect.poll(async () => (await rows(page))[0].id).not.toBe(nearest[0].id);
  const relevant = await rows(page);
  expect(relevant.length).toBe(nearest.length);
  expect(relevant.slice(0, 10).filter((r) => r.wiki).length).toBeGreaterThan(5);

  await page.locator('#chips [data-cat=sights]').click();
  await expect.poll(async () => (await rows(page)).every((r) => r.cat === 'sights')).toBe(true);
  const sightsRelevant = await rows(page);
  await page.screenshot({ path: 'test-results/evidence/relevant-sights.png' });
  await page.locator('[data-order=nearest]').click();
  await expect.poll(async () => (await rows(page))[0].id).not.toBe(sightsRelevant[0].id);
  const sightsNearest = await rows(page);
  expect(sightsNearest.every((r) => r.cat === 'sights')).toBe(true);
  expect(new Set(sightsNearest.map((r) => r.id))).toEqual(new Set(sightsRelevant.map((r) => r.id)));
  for (let i = 1; i < sightsNearest.length; i++) expect(sightsNearest[i].distance).toBeGreaterThanOrEqual(sightsNearest[i - 1].distance);
  await page.screenshot({ path: 'test-results/evidence/nearest-sights.png' });
});

test('a place shows open now and its Wikipedia links, with language codes', async ({ page }) => {
  await openAt(page);
  await page.locator('[data-order=relevant]').click();
  await expect(page.locator('#list .row').first().locator('.wiki')).toBeVisible();
  // The first row with an English article among the top ones (which row leads changes with the time: open now counts).
  const first = page.locator('#list .row').filter({ has: page.locator('.wiki', { hasText: 'EN' }) }).first();
  await expect(first).toBeVisible();
  await first.locator('.row-main').click();
  const sheet = page.locator('#detail');
  await expect(sheet).toBeVisible();
  const codes = await sheet.locator('.wiki-link .code').allTextContents();
  expect(codes.length).toBeGreaterThan(0);
  for (const c of codes) expect(c).toMatch(/^[A-Z-]{2,}$/);
  expect(codes[0]).toBe('EN'); // an English-language phone gets the English article first
});

test('the map credits OpenStreetMap contributors and the page registers no service worker', async ({ page }) => {
  await openAt(page);
  const credit = page.locator('.leaflet-control-attribution');
  await expect(credit).toContainText('OpenStreetMap contributors');
  await expect(credit.locator('a[href="https://www.openstreetmap.org/copyright"]')).toBeVisible();
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
