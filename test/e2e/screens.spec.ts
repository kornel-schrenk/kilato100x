// The screens a person sees first, at the sizes the asks name, and the ways out of every layer. Each test here answers a
// finding of the second review round (the UI and UX).
import { test, expect, DEAK, DEBRECEN, openAt, rows, center, mode, metres } from './fixtures.ts';

const pins = (page: import('@playwright/test').Page) => page.evaluate(() => (window as unknown as { kilato: { pins(): string[] } }).kilato.pins());
const point = (page: import('@playwright/test').Page, id: string) => page.evaluate((i) => (window as unknown as { kilato: { point(id: string): { x: number; y: number } | null } }).kilato.point(i), id);

test.describe('the first screen', () => {
  test.use({ permissions: [] });
  for (const vp of [{ width: 360, height: 640 }, { width: 360, height: 560 }, { width: 640, height: 360 }]) {
    test(`at ${vp.width} by ${vp.height} the start button and the skip link are on screen`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.goto('./');
      for (const sel of ['#btn-start', '#btn-skip']) {
        const b = (await page.locator(sel).boundingBox())!;
        expect(b.y, `${sel} starts on screen`).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height, `${sel} ends on screen`).toBeLessThanOrEqual(vp.height);
      }
    });
  }

  test('while the place data is on its way, the panel says it is loading, not "0"', async ({ page }) => {
    await page.route('**/data/meta.json', async (route) => { await new Promise((r) => setTimeout(r, 3000)); await route.fallback(); });
    await page.goto('./');
    await page.locator('#btn-skip').click();
    await expect(page.locator('#loading-text')).toBeVisible();
    await expect(page.locator('#loading-text')).toHaveText('Loading the places…');
    await expect(page.locator('#count')).toBeHidden();
    await expect(page.locator('#results .order')).toBeHidden();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.locator('#loading-text')).toBeHidden();
    await expect(page.locator('#count')).toBeVisible();
  });
});

test.describe('near here now', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'], viewport: { width: 360, height: 640 } });
  test('the nearest open place to eat or drink is on the first screen, and a filter puts the plain list back', async ({ page }) => {
    await openAt(page);
    const food = (await rows(page)).find((r) => r.cat === 'food' && r.open === 'open'); // rows come nearest first
    const cards = page.locator('#nownear .nn-card');
    if (!food) {
      await expect(page.locator('#nownear .nn-card[style*="#D9731F"]')).toHaveCount(0); // nothing open to eat: no food card
      return;
    }
    await expect(cards.first()).toHaveAttribute('data-id', food.id);
    const box = (await cards.first().boundingBox())!;
    expect(box.y + box.height, 'the card ends on the first screen').toBeLessThanOrEqual(640);
    await expect(cards.first()).toContainText(/until \d\d:\d\d|Open all day|Open/);
    await cards.first().click();
    await expect(page.locator('#detail')).toHaveAttribute('data-id', food.id);
    await page.locator('#btn-detail-close').click();
    await page.locator('#chips button[data-cat="sights"]').click();
    await expect(page.locator('#nownear')).toBeHidden();
  });
});

test.describe('picking a spot', () => {
  test.use({ permissions: [], viewport: { width: 360, height: 640 } });
  test('a tap on a list row far off the map opens it and leaves the spot where it was', async ({ page }) => {
    await page.goto('./');
    await page.locator('#btn-skip').click();
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    await page.locator('#chips button[data-cat="stay"]').click();
    await expect.poll(async () => (await rows(page)).every((r) => r.cat === 'stay')).toBe(true);
    // Zoom in around the spot with the keyboard, so the farthest rows lie off the map.
    await page.locator('#map').focus();
    await page.keyboard.press('Equal');
    await page.keyboard.press('Equal');
    await page.waitForTimeout(800);
    const before = await center(page);
    const shown = (await rows(page)).slice(0, await page.locator('#list .row').count());
    const far = shown.reduce((a, b) => (b.distance > a.distance ? b : a));
    expect(far.distance, 'a row far enough to be off the zoomed map').toBeGreaterThan(300);
    const li = page.locator(`#list .row[data-id="${far.id}"]`);
    const said = await li.locator('.dist').textContent();
    await li.locator('.row-main').click();
    await expect(page.locator('#detail')).toHaveAttribute('data-id', far.id);
    await page.waitForTimeout(2500); // a moved spot would rebuild the list within 2 s
    expect(await center(page)).toEqual(before);
    await expect(page.locator('#detail .dist-line')).toHaveText(said!.replace(/\s+/g, ''));
  });
});

test.describe('following the phone', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'] });
  test('a drag on the map only looks around; "Look around here" moves the list there', async ({ page }) => {
    await openAt(page);
    const before = await center(page);
    const m = (await page.locator('#map').boundingBox())!;
    await page.mouse.move(m.x + m.width / 2, m.y + m.height / 2);
    await page.mouse.down();
    await page.mouse.move(m.x + m.width / 2 - 120, m.y + m.height / 2 - 60, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.map-note')).toContainText('The list is still around you');
    expect(await mode(page)).toBe('gps');
    await page.waitForTimeout(2500);
    expect(await center(page)).toEqual(before);
    await page.locator('#btn-look').click();
    await expect.poll(() => mode(page)).toBe('manual');
    const after = (await center(page))!;
    expect(metres(after, before!)).toBeGreaterThan(20);
    await page.locator('#btn-me').click();
    await expect.poll(() => mode(page)).toBe('gps');
    expect(await center(page)).toEqual(before);
  });

  test('a tap on a small dot opens nothing: only the full markers take taps', async ({ page }) => {
    await openAt(page);
    const big = new Set(await pins(page));
    const pinPts = (await Promise.all([...big].map((id) => point(page, id)))).filter((p): p is { x: number; y: number } => !!p);
    const box = (await page.locator('#map').boundingBox())!;
    let target: { x: number; y: number } | null = null;
    for (const r of (await rows(page)).slice(40, 600)) {
      if (big.has(r.id)) continue;
      const p = await point(page, r.id);
      if (!p || p.x < 30 || p.y < 70 || p.x > box.width - 30 || p.y > box.height - 30) continue;
      if (pinPts.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 20)) { target = p; break; }
    }
    expect(target, 'a dot on screen clear of every full marker').toBeTruthy();
    await page.mouse.click(box.x + target!.x, box.y + target!.y);
    await page.waitForTimeout(500);
    await expect(page.locator('#detail')).toBeHidden();
  });
});

test.describe('outside Budapest', () => {
  test.use({ geolocation: DEBRECEN, permissions: ['geolocation'], viewport: { width: 360, height: 640 } });
  test('the message leads the panel, with no row of zeros above it', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#notice')).toContainText('Budapest only');
    await expect(page.locator('#count')).toBeHidden();
    await expect(page.locator('#chips')).toBeHidden();
    await expect(page.locator('#results .order')).toBeHidden();
  });
});

test.describe('ways out', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'] });
  test("the phone's Back button closes the open place, search and About, and stays on the page", async ({ page }) => {
    await openAt(page);
    const url = page.url();
    await page.locator('#list .row .row-main').nth(1).click();
    await expect(page.locator('#detail')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#detail')).toBeHidden();
    await page.locator('#btn-search').click();
    await expect(page.locator('#search')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#search')).toBeHidden();
    await page.locator('#btn-about').click();
    await expect(page.locator('#about')).toBeVisible();
    await page.goBack();
    await expect(page.locator('#about')).toBeHidden();
    // Closed with their own buttons, they leave nothing behind for Back to undo.
    await page.locator('#list .row .row-main').nth(2).click();
    await page.locator('#btn-detail-close').click();
    await expect(page.locator('#detail')).toBeHidden();
    expect(page.url()).toBe(url);
    await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
  });

  test('with the keyboard: Enter on a row moves focus into the place, Esc brings it back to the row', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAt(page);
    const row = page.locator('#list .row .row-main').nth(3);
    const id = await page.locator('#list .row').nth(3).getAttribute('data-id');
    await row.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('#detail-title')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.locator('#detail')).toBeHidden();
    await expect(page.locator(`#list .row[data-id="${id}"] .row-main`)).toBeFocused();
    // About opens with focus on its close button, and a click on the dark area beside it closes it.
    await page.locator('#btn-about').click();
    await expect(page.locator('#btn-about-close')).toBeFocused();
    await page.mouse.click(30, 450);
    await expect(page.locator('#about')).toBeHidden();
    await expect(page.locator('#btn-about')).toBeFocused();
  });
});

test.describe('search', () => {
  test.use({ geolocation: DEAK, permissions: ['geolocation'] });
  test('Enter opens the first hit, and a failed name index offers to try again', async ({ page }) => {
    let fail = true;
    await page.route('**/data/search.json', async (route) => { if (fail) { fail = false; await route.fulfill({ status: 503, body: '' }); } else await route.fallback(); });
    await openAt(page);
    await page.locator('#btn-search').click();
    await expect(page.locator('#search-hint')).toContainText('The place names could not be loaded.');
    await page.locator('#btn-search-retry').click();
    await expect(page.locator('#search-hint')).toContainText('Searches Kilátó');
    await page.locator('#q').fill('bazilika');
    await expect(page.locator('#search-results button[data-id]').first()).toBeVisible();
    await page.locator('#q').press('Enter');
    await expect(page.locator('#search')).toBeHidden();
    await expect(page.locator('#detail h2')).toHaveText('Szent István-bazilika');
    // The spot is the basilica now: the sheet says how far it is from you, not "here".
    await expect(page.locator('#detail .dist-line')).toContainText('from you');
  });
});
