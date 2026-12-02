import { test, expect, api } from '../support/fixtures';
import { BASE_URL } from '../support/env';
import { bookViaApi, clickTable, createOpenEvent, readyVendor, roleContext } from '../support/data';

test.describe('error states and network failures', () => {
  test('the login form explains a dropped connection and lets the user retry', async ({ page }) => {
    await page.route('**/api/v1/auth/vendor/login', (route) => route.abort('failed'));
    await page.goto('/login');
    await page.getByLabel('Email').fill('nobody@example.test');
    await page.getByLabel('Password').fill('whatever-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Something went wrong.')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });

  test('a server error message reaches the user instead of being swallowed', async ({ page }) => {
    await page.route('**/api/v1/auth/vendor/login', (route) => route.fulfill({
      status: 500, contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'internal', message: 'Something failed on our side. The error was logged.' } }),
    }));
    await page.goto('/login');
    await page.getByLabel('Email').fill('nobody@example.test');
    await page.getByLabel('Password').fill('whatever-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Something failed on our side. The error was logged.')).toBeVisible();
  });

  test('the booking map falls back to polling when live updates are blocked', async ({ page, db, playwright }) => {
    let streamAttempts = 0, mapLoads = 0;
    await page.route('**/map/live', (route) => { streamAttempts++; return route.abort('failed'); }); // e.g. a proxy dropping event streams
    page.on('request', (r) => { if (/\/api\/v1\/events\/[^/]+\/map\?as=vendor$/.test(r.url())) mapLoads++; });
    const staff = await roleContext(playwright, 'admin');
    const rival = await playwright.request.newContext({ baseURL: BASE_URL });
    const event = await createOpenEvent(staff);
    await readyVendor(page.request, db);
    await readyVendor(rival, db);

    await page.goto(`/vendor/book/${event.slug}`);
    await expect(page.locator('canvas').first()).toBeVisible();
    await expect(page.getByText('Reconnecting… checking every few seconds')).toBeVisible();
    expect(streamAttempts).toBeGreaterThan(0);
    // The page polls the map every 5 s while the stream is down (the normal background refresh is 60 s).
    await expect.poll(() => mapLoads, { timeout: 15_000 }).toBeGreaterThanOrEqual(3);

    await bookViaApi(rival, event, 'T3'); // sold elsewhere while this page is open
    await expect(async () => {
      await page.mouse.move(2, 2); // leave the table: the info card is filled on hover
      await clickTable(page, 'T3');
      await expect(page.getByText('This table is sold.')).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 25_000 });
    await staff.dispose();
    await rival.dispose();
  });

  test('malformed or invalid API input gets a 400 with a clear error, never a 500', async ({ request }) => {
    const bad = await request.post('/api/v1/auth/vendor/login', { // a Buffer is sent as-is (a string would be JSON-encoded)
      data: Buffer.from('{not json'), headers: { 'content-type': 'application/json', 'x-cardichu-client': '1' },
    });
    expect(bad.status()).toBe(400);
    expect((await bad.json()).error.code).toBe('bad_json');

    const invalid = await api(request, 'POST', 'auth/vendor/signup', { name: 'X', email: 'not-an-email', password: 'short' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('validation');
  });
});
