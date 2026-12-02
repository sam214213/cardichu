import type { MetadataRoute } from 'next';
import { appUrl, isIndexable } from '@/server/lib/util';
import { listPublicEvents } from '@/server/services/events';
import { listShowcaseVendors } from '@/server/services/vendors';

// Built per request from the database, so a show appears as soon as it is published (and only in production).
export const dynamic = 'force-dynamic';

/** The public pages: home, the show list, every upcoming public show, vendor showcases and vendor sign-up. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!isIndexable()) return [];
  const [shows, showcases] = await Promise.all([listPublicEvents({ limit: 1000 }), listShowcaseVendors()]);
  return [
    { url: appUrl('/'), changeFrequency: 'daily', priority: 1 },
    { url: appUrl('/events'), changeFrequency: 'daily', priority: 0.9 },
    ...shows.map((e) => ({ url: appUrl(`/events/${encodeURIComponent(e.slug)}`), changeFrequency: 'daily' as const, priority: 0.8 })),
    ...showcases.map((v) => ({ url: appUrl(`/v/${encodeURIComponent(v.slug)}`), lastModified: v.updatedAt, changeFrequency: 'weekly' as const, priority: 0.5 })),
    { url: appUrl('/signup'), changeFrequency: 'monthly', priority: 0.3 },
  ];
}
