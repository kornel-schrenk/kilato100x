// Every browser test starts at one fixed clock (DEFAULT_CLOCK in fixtures.ts), so the weekly publish run, Monday 04:17
// or 05:17 in Budapest, sees the same city as a run in the daytime. This file runs the open-now checks again at the
// moments a real visitor meets that the daytime clock never shows: the publish run's own hour, a public holiday in
// summer time, and Christmas Day, when hours that do not name PH give no answer.
import { test, expect, DEAK, DEFAULT_CLOCK, openAt, rows } from './fixtures.ts';

test.use({ geolocation: DEAK, permissions: ['geolocation'] });

test("the page starts at the tests' fixed clock, and its time runs on", async ({ page }) => {
  await openAt(page);
  const now = await page.evaluate(() => Date.now());
  expect(now - Date.parse(DEFAULT_CLOCK)).toBeGreaterThanOrEqual(0);
  expect(now - Date.parse(DEFAULT_CLOCK)).toBeLessThan(5 * 60_000);
  await page.waitForTimeout(1100);
  expect(await page.evaluate(() => Date.now())).toBeGreaterThan(now + 1000);
});

const MOMENTS = [
  ['a Monday at 04:17, when the weekly publish runs in winter', '2026-12-14T04:17:00+01:00', false],
  ['Easter Monday at 05:17, in summer time', '2027-03-29T05:17:00+02:00', true],
  ['Christmas Day at noon', '2026-12-25T12:00:00+01:00', true],
] as const;

for (const [name, at, holiday] of MOMENTS) {
  test.describe(name, () => {
    test.use({ clockAt: at });

    test('Open now keeps only open places, says how many it leaves out, and the switch brings them back', async ({ page }) => {
      await openAt(page);
      const all = await rows(page);
      expect(all.length).toBeGreaterThan(0);
      const open = all.filter((r) => r.open === 'open');
      const unknown = all.filter((r) => r.open === null || r.open === 'unclear').length;
      const chip = page.locator('.open-now');
      await expect(chip.locator('em')).toHaveText(String(open.length));
      await chip.click();
      await expect(page.locator('#count')).toHaveText(String(open.length));
      expect((await rows(page)).every((r) => r.open === 'open')).toBe(true);
      const note = page.locator('#feature-notes .feature-note');
      // On a holiday most of them have hours that say nothing about the holiday: the line says so, not "without hours".
      if (unknown) await expect(note).toHaveText(holiday ? `${unknown} more are left out: no hours, or hours that are not sure on a public holiday.` : `${unknown} more without known hours are left out.`);
      await chip.click();
      await expect(page.locator('#count')).toHaveText(String(all.length));
      await expect(note).toHaveCount(0);
    });

    test('the strip offers nothing closed: food and shops only when open, a sight only when not closed', async ({ page }) => {
      await openAt(page);
      const byId = new Map((await rows(page)).map((r) => [r.id, r]));
      const ids = await page.locator('#nownear .nn-card').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.id!));
      for (const id of ids) {
        const r = byId.get(id)!;
        if (r.cat === 'food' || r.cat === 'shops') expect(r.open, `${r.name} on the strip`).toBe('open');
        else expect(r.open, `${r.name} on the strip`).not.toBe('closed');
      }
      // Nothing to offer is said by an empty strip, never by a card for a closed place: the list is there either way.
      await expect(page.locator('#list .row:not(.skel)').first()).toBeVisible();
    });
  });
}
