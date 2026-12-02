// Regressions for bugs found while QA-testing the live site and a local production build (December 2026).
import { test, expect, api } from '../support/fixtures';
import { BASE_URL, storageStatePath } from '../support/env';
import { bookViaApi, createOpenEvent, readyVendor, roleContext, signUpVendor } from '../support/data';

test.describe('sign-in redirects', () => {
  test('a ?next pointing to another site is ignored after signing in (open redirect)', async ({ page }) => {
    const v = await signUpVendor(page.request, 'Rex Redirect');
    await api(page.request, 'POST', 'auth/logout', { scope: 'vendor' });
    await page.goto('/login?next=//example.com/phish');
    await page.getByLabel('Email').fill(v.email);
    await page.getByLabel('Password').fill(v.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL('**/vendor/onboarding'); // stayed on Cardichu (no business yet, so onboarding)
    expect(new URL(page.url()).origin).toBe(BASE_URL);
  });

  test('"Book a table" while signed out returns to the booking page after signing in', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const event = await createOpenEvent(staff);
    const v = await readyVendor(page.request, db);
    await api(page.request, 'POST', 'auth/logout', { scope: 'vendor' });

    await page.goto(`/events/${event.slug}`);
    await page.getByRole('link', { name: 'Book a table' }).click();
    await expect(page).toHaveURL(new RegExp(`/login\\?next=${encodeURIComponent(`/vendor/book/${event.slug}`)}$`));
    await page.getByLabel('Email').fill(v.email);
    await page.getByLabel('Password').fill(v.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(`**/vendor/book/${event.slug}`);
    await expect(page.getByText('Choose your tables')).toBeVisible();
    await staff.dispose();
  });
});

test.describe('booking and dashboard', () => {
  test('an unverified vendor is told why they cannot book yet', async ({ page, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const event = await createOpenEvent(staff);
    await signUpVendor(page.request, 'Una Unverified');
    expect((await api(page.request, 'POST', 'vendor/business', { businessName: `Unverified Cards ${Date.now()}` })).status).toBe(200);
    await page.goto(`/vendor/book/${event.slug}`);
    await expect(page.getByText('Confirm your email to book')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Send a new link' })).toBeVisible();
    await expect(page.getByText('Choose your tables')).toHaveCount(0);
    await staff.dispose();
  });

  test('after asking for a refund the dashboard shows the request instead of the form', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const event = await createOpenEvent(staff);
    await readyVendor(page.request, db);
    const { reservationId } = await bookViaApi(page.request, event, 'T1');
    expect((await api(page.request, 'POST', 'vendor/requests', { reservationId, kind: 'refund', message: 'E2E: cannot attend' })).status).toBe(200);
    await page.goto('/vendor');
    await expect(page.getByText(/^Refund requested /)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Request a move or refund' })).toHaveCount(0);
    await staff.dispose();
  });
});

test.describe('staff console', () => {
  test.use({ storageState: storageStatePath('admin') });

  test('the reports page and every CSV export load (refunds report was a 500)', async ({ page }) => {
    const res = await page.goto('/admin/reports');
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Reports', exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Refunds and credit' })).toBeVisible();
    for (const kind of ['revenue', 'tiers', 'promos', 'occupancy', 'refunds', 'checkins', 'email']) {
      const csv = await page.request.get(`/api/v1/admin/reports/${kind}?format=csv`, { headers: { 'x-cardichu-client': '1' } });
      expect(csv.status(), kind).toBe(200);
    }
  });

  test('with several tables on an order, the refund panel releases none until staff choose', async ({ page, db, playwright }) => {
    const staff = await roleContext(playwright, 'admin');
    const vendorCtx = await playwright.request.newContext({ baseURL: BASE_URL });
    const event = await createOpenEvent(staff);
    await readyVendor(vendorCtx, db);
    expect((await api(vendorCtx, 'POST', `vendor/events/${event.id}/holds`, { tableIds: [event.tables.T1, event.tables.T2] })).status).toBe(200);
    const order = await api(vendorCtx, 'POST', `vendor/events/${event.id}/checkout`, { addons: [], acceptTerms: true, paymentSourceToken: 'dev-ok' });

    await page.goto(`/admin/orders/${order.body.data.orderId}`);
    const release = page.locator('fieldset').filter({ hasText: 'Release these tables' });
    await expect(release.getByRole('checkbox')).toHaveCount(2);
    for (const box of await release.getByRole('checkbox').all()) await expect(box).not.toBeChecked();
    await expect(page.getByText('Tick the tables to release to see the policy refund')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Refund \$/ })).toHaveText('Refund $0.00'); // no whole-order amount for an empty selection
    await release.getByText(/^T1 /).click();
    await expect(release.getByRole('checkbox').first()).toBeChecked();
    await expect(page.getByRole('button', { name: /^Refund \$/ })).not.toHaveText('Refund $0.00');
    await staff.dispose();
    await vendorCtx.dispose();
  });

  test('new staff can skip optional 2FA and reach the console', async ({ page }) => {
    await page.goto('/staff/security');
    const skip = page.getByRole('link', { name: 'Skip for now and go to the console' });
    await expect(skip).toHaveAttribute('href', '/admin');
  });
});

test.describe('public pages', () => {
  test('a show that is not on sale yet says when sales open', async ({ page, request }) => {
    const { body } = await api(request, 'GET', 'events');
    const houston = body.data.find((e: { name: string }) => e.name === 'Cardichu Houston Spring Show'); // published, sales open in ~20 days
    await page.goto(`/events/${houston.slug}`);
    await expect(page.getByText(/^Table sales open [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2} [AP]M\.$/).first()).toBeVisible();
  });

  test('scrolling over the floor map scrolls the page instead of zooming the map', async ({ page, request }) => {
    const { body } = await api(request, 'GET', 'events');
    const dallas = body.data.find((e: { name: string }) => e.name === 'Cardichu Dallas Winter Show');
    await page.goto(`/events/${dallas.slug}`);
    const canvas = page.locator('canvas').first();
    await expect(canvas).toBeVisible({ timeout: 20_000 });
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 200));
    const before = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 500);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
    await expect(page.getByText(/Hold (⌘|Ctrl) and scroll to zoom the map/)).toBeVisible();
  });

  test('a search for "%" matches nothing instead of every show', async ({ page }) => {
    await page.goto('/events?q=%25');
    await expect(page.getByText('0 shows')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/events');
  });

  test('a vendor showcase has its own title and links the vendor socials', async ({ page }) => {
    await page.goto('/v/holo-haven');
    await expect(page).toHaveTitle('Holo Haven · Cardichu');
    await expect(page.getByRole('link', { name: '@holohaven' })).toHaveAttribute('href', 'https://www.instagram.com/holohaven/');
  });
});
