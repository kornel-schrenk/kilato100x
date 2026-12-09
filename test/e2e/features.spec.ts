// The optional features in src/features. Each test names the feature it covers, so cutting a feature means deleting
// its test here too.
import { test, expect, DEAK, openAt, rows } from './fixtures.ts';

test.use({ geolocation: DEAK, permissions: ['geolocation'] });

test('open now (src/features/open-now.ts): the switch keeps only open places, and the switch shows their number', async ({ page }) => {
  await openAt(page);
  const all = await rows(page);
  const open = all.filter((r) => r.open === 'open');
  const chip = page.locator('.open-now');
  await expect(chip.locator('em')).toHaveText(String(open.length));
  await chip.click();
  await expect(page.locator('#count')).toHaveText(String(open.length));
  expect((await rows(page)).every((r) => r.open === 'open')).toBe(true);
  await chip.click();
  await expect(page.locator('#count')).toHaveText(String(all.length));
});

test('kinds (src/features/kinds.ts): with one category on, a kind chip narrows the list to that kind', async ({ page }) => {
  await openAt(page);
  await expect(page.locator('#tools .kind')).toHaveCount(0);
  await page.locator('#chips [data-cat=food]').click();
  const cafe = page.locator('#tools .kind[data-kind=cafe]');
  await expect(cafe).toBeVisible();
  const n = Number(await cafe.locator('em').textContent());
  await cafe.click();
  await expect(page.locator('#count')).toHaveText(String(n));
  expect((await rows(page)).every((r) => r.kind === 'cafe')).toBe(true);
  await page.locator('#chips [data-cat=sights]').click(); // two categories: no kind chips, no kind filter
  await expect(page.locator('#tools .kind')).toHaveCount(0);
  expect((await rows(page)).some((r) => r.cat === 'sights')).toBe(true);
});

test('kinds and open now: no chip count changes when Open now is tapped; Open now counts what is open in the selection', async ({ page }) => {
  await openAt(page);
  await page.locator('#chips [data-cat=food]').click();
  const cafe = page.locator('#tools .kind[data-kind=cafe]');
  await expect(cafe).toBeVisible();
  const counts = async () => page.locator('#chips .chip em, #tools .kind em').allTextContents();
  const before = await counts();
  await cafe.click();
  const cafes = await rows(page);
  await expect(page.locator('.open-now em')).toHaveText(String(cafes.filter((r) => r.open === 'open').length));
  await page.locator('.open-now').click();
  await expect(page.locator('.open-now')).toHaveAttribute('aria-pressed', 'true');
  expect(await counts()).toEqual(before);
});

test('directions (src/features/directions.ts): the link holds the place, and About says what it sends', async ({ page }) => {
  await openAt(page);
  const first = (await rows(page))[0];
  await page.locator('#list .row-main').first().click();
  const link = page.locator('#detail a.directions');
  await expect(link).toBeVisible();
  const href = await link.getAttribute('href');
  expect(href).toContain(`${first.lat.toFixed(5)},${first.lon.toFixed(5)}`); // the place's own position
  // Android offers its maps apps through a geo: link; an iPhone opens Apple Maps.
  expect(href).toMatch(test.info().project.name === 'iphone' ? /^https:\/\/maps\.apple\.com\/\?daddr=/ : /^geo:/);
  // Apple Maps reads q beside daddr as a search, not as the destination's label: the link asks only for the route.
  if (test.info().project.name === 'iphone') expect(href).toBe(`https://maps.apple.com/?daddr=${first.lat.toFixed(5)},${first.lon.toFixed(5)}`);
  // It hands over to the maps app in the same tab: a new tab would be left behind empty.
  expect(await link.getAttribute('target')).toBeNull();
  await page.locator('#btn-detail-close').click();
  await page.locator('#btn-about').click();
  await expect(page.locator('#about')).toContainText('Your own position is not in the link');
});
