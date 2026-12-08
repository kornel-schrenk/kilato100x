import { test, expect, DEBRECEN, openAt, rows, center, metres } from './fixtures.ts';

test.describe('in Debrecen', () => {
  test.use({ geolocation: DEBRECEN, permissions: ['geolocation'] });
  test('the page says it covers Budapest only, and offers a look around Deák tér', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#notice')).toContainText('Budapest only');
    expect(await rows(page)).toEqual([]);
    await page.locator('#btn-deak').click();
    await expect(page.locator('#list .row').first()).toBeVisible();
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
    await expect(page.locator('#list .row').first()).toBeVisible();

    await page.locator('#btn-detail-close').click();
    const before = await center(page);
    const box = (await page.locator('#map').boundingBox())!;
    await page.locator('#map').tap({ position: { x: box.width * 0.3, y: box.height * 0.7 } });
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
  });
  test.describe('12 days old', () => {
    test.use({ dataAgeDays: 12 });
    test('shows a warning', async ({ page }) => {
      await openAt(page);
      await expect(page.locator('#age')).toHaveClass(/stale/);
      await expect(page.locator('#age')).toContainText('12 days old');
      await expect(page.locator('#age')).toContainText('may have stalled');
    });
  });
});
