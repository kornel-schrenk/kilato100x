import { test, expect, DEAK, south, openAt, rows } from './fixtures.ts';

test.use({ geolocation: DEAK, permissions: ['geolocation'] });

test('the list and the distances follow you as you walk, without a reload', async ({ page, context }) => {
  await openAt(page);
  await page.evaluate(() => { (window as unknown as { sameLoad: boolean }).sameLoad = true; });
  let before = await rows(page);
  for (const step of [1, 2, 3]) {
    const pos = south(DEAK, 300 * step);
    await context.setGeolocation(pos);
    await expect
      .poll(async () => {
        const now = await rows(page);
        return now.length > 0 && now[0].id !== before[0].id && now.slice(0, 5).map((r) => r.distance).join() !== before.slice(0, 5).map((r) => r.distance).join();
      }, { timeout: 15_000, message: `step ${step}: the first row and the distances change` })
      .toBe(true);
    const after = await rows(page);
    // The list is now measured from the new position.
    const firstText = await page.locator('#list .row').first().locator('.dist').textContent();
    expect(firstText?.replace(/\s/g, '')).toMatch(/^(\d+m|here)$/); // under 5 m the page says "here"
    expect(after[0].distance).toBeLessThan(200);
    before = after;
  }
  expect(await page.evaluate(() => (window as unknown as { sameLoad?: boolean }).sameLoad)).toBe(true);
});
