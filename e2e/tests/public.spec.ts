import { test, expect, api } from '../support/fixtures';

test.describe('public site', () => {
  test('health endpoint reports a healthy database and config', async ({ request }) => {
    const res = await request.get('/api/v1/health');
    expect(res.status()).toBe(200);
    expect(res.headers()['cache-control']).toBe('no-store');
    const body = await res.json();
    expect(body).toMatchObject({ status: 'ok', checks: { database: { ok: true }, config: { ok: true } } });
    // In CI the server runs the build made from this commit; the revision proves it.
    if (process.env.EXPECT_REVISION) expect(body.revision).toBe(process.env.EXPECT_REVISION);
  });

  test('home page shows the hero and a live mini map', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Pick your spot on the show floor.' })).toBeVisible();
    await expect(page.locator('svg[role=img]').first()).toBeVisible();
  });

  test('events directory lists published shows and hides drafts', async ({ page }) => {
    await page.goto('/events');
    await expect(page.getByText('Cardichu Dallas Winter Show').first()).toBeVisible();
    await expect(page.getByText('Cardichu Houston Spring Show').first()).toBeVisible();
    await expect(page.getByText('Cardichu Dallas Fall Show')).toHaveCount(0); // sample past show, never published
  });

  test('event page renders the guest floor map and schema.org Event markup', async ({ page, request }) => {
    const { body } = await api(request, 'GET', 'events');
    const dallas = body.data.find((e: { name: string }) => e.name === 'Cardichu Dallas Winter Show');
    expect(dallas, 'seeded Dallas show is listed by the API').toBeTruthy();
    await page.goto(`/events/${dallas.slug}`);
    await expect(page.getByRole('heading', { name: 'Cardichu Dallas Winter Show' })).toBeVisible();
    await expect(page.locator('canvas').first()).toBeVisible({ timeout: 20_000 });
    const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').first().textContent()) ?? '{}');
    expect(ld).toMatchObject({ '@type': 'Event', name: 'Cardichu Dallas Winter Show' });
  });

  test('vendor showcase page is public', async ({ page }) => {
    const res = await page.goto('/v/holo-haven');
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('heading', { name: 'Holo Haven' })).toBeVisible();
  });

  test('unknown pages and endpoints return 404, wrong methods 405', async ({ page, request }) => {
    const res = await page.goto('/this-page-does-not-exist');
    expect(res?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'That page isn’t here' })).toBeVisible();
    expect((await page.goto('/events/no-such-show-e2e'))?.status()).toBe(404);

    const missing = await api(request, 'GET', 'no-such-endpoint');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
    expect((await api(request, 'DELETE', 'events')).status).toBe(405);
  });

  test('security headers are sent and the framework is not advertised', async ({ request }) => {
    const h = (await request.get('/')).headers();
    expect(h['x-content-type-options']).toBe('nosniff');
    expect(h['x-frame-options']).toBe('SAMEORIGIN');
    expect(h['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(h['x-powered-by']).toBeUndefined();
  });

  test('the unused image optimizer endpoint is switched off', async ({ request }) => {
    // next.config.mjs sets images.unoptimized: the /_next/image endpoint carries critical Next 14 advisories.
    const res = await request.get('/_next/image?url=%2Ficon.svg&w=64&q=75');
    expect(res.status()).toBe(404);
  });
});
