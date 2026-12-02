// robots.txt and sitemap.xml as a crawler sees them. Read-only, so it also runs against the deployed staging site
// (CI's "Smoke tests on staging"), where both must keep search engines out.
import { test, expect, api } from '../support/fixtures';
import { BASE_URL, TARGET_ENV } from '../support/env';

test.describe('search engines', () => {
  test('robots.txt fits the environment', async ({ request }) => {
    const res = await request.get('/robots.txt');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/plain');
    const text = await res.text();
    if (TARGET_ENV === 'staging') {
      expect(text).toMatch(/^Disallow: \/$/m);
      expect(text).not.toContain('Sitemap:');
    } else {
      expect(text).toMatch(/^Allow: \/$/m);
      expect(text).toMatch(/^Disallow: \/admin$/m);
      expect(text).toContain(`Sitemap: ${BASE_URL}/sitemap.xml`);
    }
  });

  test('sitemap.xml lists the public shows, and nothing on staging', async ({ request }) => {
    const res = await request.get('/sitemap.xml');
    expect(res.status()).toBe(200);
    const xml = await res.text();
    expect(xml).toContain('<urlset');
    if (TARGET_ENV === 'staging') {
      expect(xml).not.toContain('<loc>');
      return;
    }
    const { body } = await api(request, 'GET', 'events');
    const dallas = body.data.find((e: { name: string }) => e.name === 'Cardichu Dallas Winter Show');
    expect(xml).toContain(`<loc>${BASE_URL}/events/${dallas.slug}</loc>`);
    expect(xml).toContain(`<loc>${BASE_URL}/v/holo-haven</loc>`);
    expect(xml).not.toMatch(/<loc>[^<]*\/(admin|vendor|staff|api)\b/);
  });
});
