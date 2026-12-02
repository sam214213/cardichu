// Runs in the "mobile-chromium" project (Pixel 7 viewport, touch, mobile user agent).
import { test, expect, api } from '../support/fixtures';
import { ACCOUNTS, SAMPLE_PASSWORD } from '../support/env';

const fitsScreen = () => document.documentElement.scrollWidth <= window.innerWidth + 1;

test.describe('phone layout', () => {
  for (const [path, heading] of [['/', 'Pick your spot on the show floor.'], ['/events', null], ['/signup', 'Create a vendor account'], ['/login', null]] as const) {
    test(`${path} fits a phone screen without sideways scrolling`, async ({ page }) => {
      await page.goto(path);
      if (heading) await expect(page.getByRole('heading', { name: heading })).toBeVisible();
      else await expect(page.locator('main').first()).toBeVisible();
      expect(await page.evaluate(fitsScreen)).toBe(true);
    });
  }

  test('an event page with its floor map fits a phone screen', async ({ page, request }) => {
    const { body } = await api(request, 'GET', 'events');
    const show = body.data.find((e: { name: string }) => e.name === 'Cardichu Dallas Winter Show');
    await page.goto(`/events/${show.slug}`);
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(fitsScreen)).toBe(true);
  });

  test('a vendor can sign in and see their dashboard on a phone', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill(ACCOUNTS.vendor2);
    await page.getByLabel('Password').fill(SAMPLE_PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/vendor');
    await expect(page.getByRole('heading', { name: 'Slab City Collectibles' })).toBeVisible();
    expect(await page.evaluate(fitsScreen)).toBe(true);

    // The menu has its own row: every link is fully on screen and on one line. It used to be squeezed next to
    // "Sign out", wrapping "Book a show" over three lines and pushing the last links off-screen.
    const width = page.viewportSize()!.width;
    const links = await page.locator('header nav').first().getByRole('link').all();
    expect(links.length).toBeGreaterThanOrEqual(3);
    for (const link of links) {
      const name = await link.textContent();
      const box = (await link.boundingBox())!;
      expect(box.x, `${name} starts on screen`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${name} ends on screen`).toBeLessThanOrEqual(width);
      expect(box.height, `${name} is on one line`).toBeLessThan(30);
    }
    expect((await page.getByRole('button', { name: 'Sign out' }).boundingBox())!.height, 'Sign out is on one line').toBeLessThan(30);
  });
});
