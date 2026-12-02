import { test, expect, api } from '../support/fixtures';
import { ACCOUNTS, BASE_URL, storageStatePath } from '../support/env';

test.describe('access control', () => {
  test('anonymous visitors are sent to the right sign-in page', async ({ page }) => {
    const cases: [string, RegExp][] = [
      ['/vendor', /\/login$/], ['/vendor/profile', /\/login$/], ['/vendor/team', /\/login$/],
      ['/admin', /\/staff\/login$/], ['/admin/orders', /\/staff\/login$/], ['/checkin', /\/staff\/login$/],
    ];
    for (const [path, target] of cases) {
      await page.goto(path);
      await expect(page, `${path} must redirect to sign-in`).toHaveURL(target);
    }
  });

  test('anonymous API calls are rejected with 401', async ({ request }) => {
    for (const path of ['admin/events', 'admin/orders', 'vendor/dashboard', 'vendor/orders', 'checkin/events', 'auth/me']) {
      const r = await api(request, 'GET', path);
      expect(r.status, path).toBe(401);
      expect(r.body.error.code, path).toBe('unauthorized');
    }
  });

  test('cross-site requests are blocked (CSRF)', async ({ playwright }) => {
    const ctx = await playwright.request.newContext({ baseURL: BASE_URL });
    const body = { email: ACCOUNTS.vendor1, password: 'wrong-password-e2e' };
    // no Origin and no x-cardichu-client header: not a browser on our origin and not a known client
    expect((await ctx.post('/api/v1/auth/vendor/login', { data: body })).status()).toBe(403);
    expect((await ctx.post('/api/v1/auth/vendor/login', { data: body, headers: { origin: 'https://evil.example' } })).status()).toBe(403);
    // same origin gets through to authentication (and fails it: wrong password)
    expect((await ctx.post('/api/v1/auth/vendor/login', { data: body, headers: { origin: BASE_URL } })).status()).toBe(401);
    await ctx.dispose();
  });

  test.describe('signed in as a vendor', () => {
    test.use({ storageState: storageStatePath('vendor1') });

    test('a vendor session cannot use the staff API or open the console', async ({ page }) => {
      expect((await api(page.request, 'GET', 'admin/events')).status).toBe(401);
      await page.goto('/admin');
      await expect(page).toHaveURL(/\/staff\/login$/);
    });

    test('a vendor cannot read another vendor’s order', async ({ page, db }) => {
      // Sample vendor "Pocket Monsters Plus" (vendor6) booked table B4 in the seed data.
      const other = await db.one<{ id: string }>(
        "select o.id from orders o join vendors v on v.id = o.vendor_id where v.business_name = 'Pocket Monsters Plus' limit 1");
      expect((await api(page.request, 'GET', `vendor/orders/${other.id}`)).status).toBe(404);
      expect((await page.goto(`/vendor/orders/${other.id}`))?.status()).toBe(404);
    });
  });

  test.describe('signed in as check-in staff', () => {
    test.use({ storageState: storageStatePath('door') });

    test('role permissions limit check-in staff to check-in', async ({ page }) => {
      expect((await api(page.request, 'GET', 'admin/orders')).status).toBe(403);
      expect((await api(page.request, 'GET', 'admin/vendors')).status).toBe(403);
      expect((await api(page.request, 'GET', 'checkin/events')).status).toBe(200);
      await page.goto('/admin/orders');
      await expect(page).toHaveURL(/\/admin\?denied=1$/);
    });
  });
});
