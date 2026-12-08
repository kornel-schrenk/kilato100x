import { test, expect, DEAK, openAt } from './fixtures.ts';

test.use({ geolocation: DEAK, permissions: ['geolocation'] });

for (const [locale, ui, nearest] of [['hu-HU', 'hu', 'Legközelebbi'], ['en-GB', 'en', 'Nearest'], ['de-DE', 'en', 'Nearest']] as const) {
  test.describe(`a phone set to ${locale}`, () => {
    test.use({ locale });
    test(`shows the page in ${ui === 'hu' ? 'Hungarian' : 'English'}`, async ({ page }) => {
      await openAt(page);
      await expect(page.locator('html')).toHaveAttribute('lang', ui);
      await expect(page.locator('[data-order=nearest]')).toHaveText(nearest);
    });
  });
}

test.describe('a German phone', () => {
  test.use({ locale: 'de-DE' });
  test('gets the German article first when there is one, then the Hungarian one', async ({ page }) => {
    await openAt(page);
    await page.locator('#btn-search').click();
    await page.locator('#q').fill('Szent István-bazilika');
    await page.locator('#search-results button[data-id]').first().click();
    const codes = page.locator('#detail .wiki-link .code');
    await expect(codes.first()).toBeVisible();
    expect(await codes.allTextContents()).toEqual(['DE', 'HU']);
  });
});

test('the language switch changes the page and is remembered', async ({ page }) => {
  await openAt(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.locator('#btn-lang').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hu');
  await expect(page.locator('[data-order=nearest]')).toHaveText('Legközelebbi');
  await page.reload();
  await expect(page.locator('#list .row').first()).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hu');
});
