// robots.txt and sitemap.xml: production is indexable and lists its public pages; staging asks crawlers to stay out.
import { afterEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { db } from '@/server/db/client';
import { vendors } from '@/server/db/schema';
import { eventWithTables, staff, vendor } from './helpers';

const BASE = 'http://localhost:3000'; // APP_URL in vitest.config.ts

afterEach(() => { delete process.env.APP_ENV; });

describe('robots.txt', () => {
  it('production: lets crawlers in, keeps signed-in areas and the API out, points at the sitemap', () => {
    const r = robots();
    expect(r.sitemap).toBe(`${BASE}/sitemap.xml`);
    expect(r.rules).toMatchObject({ userAgent: '*', allow: '/' });
    expect((r.rules as { disallow: string[] }).disallow).toEqual(expect.arrayContaining(['/admin', '/staff', '/vendor', '/checkin', '/api/']));
  });

  it('staging: disallows everything and advertises no sitemap', () => {
    process.env.APP_ENV = 'staging';
    expect(robots()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
  });
});

describe('sitemap.xml', () => {
  it('lists home, the show list, each upcoming public show and active vendor showcases', async () => {
    const admin = await staff();
    const { ev } = await eventWithTables(admin, ['A1']);
    const { ev: draft } = await eventWithTables(admin, ['A1'], { open: false }); // never published
    await setDraft(draft.id);
    const shown = await vendor({ name: 'Sitemap Cards' });
    const suspended = await vendor({ name: 'Suspended Cards' });
    await db.update(vendors).set({ status: 'suspended' }).where(eq(vendors.id, suspended.vendorId!));

    const urls = (await sitemap()).map((e) => e.url);
    expect(urls).toEqual(expect.arrayContaining([`${BASE}/`, `${BASE}/events`, `${BASE}/events/${ev.slug}`, `${BASE}/signup`]));
    expect(urls).toContain(`${BASE}/v/${await slugOf(shown.vendorId!)}`);
    expect(urls).not.toContain(`${BASE}/v/${await slugOf(suspended.vendorId!)}`);
    expect(urls).not.toContain(`${BASE}/events/${draft.slug}`);
    expect(urls.some((u) => /\/(admin|vendor|staff|api)\b/.test(u))).toBe(false);
  });

  it('is empty on staging', async () => {
    process.env.APP_ENV = 'staging';
    expect(await sitemap()).toEqual([]);
  });
});

async function slugOf(vendorId: string) {
  const [v] = await db.select({ slug: vendors.slug }).from(vendors).where(eq(vendors.id, vendorId));
  return v.slug;
}

async function setDraft(eventId: string) {
  const { events } = await import('@/server/db/schema');
  await db.update(events).set({ status: 'draft' }).where(eq(events.id, eventId));
}
