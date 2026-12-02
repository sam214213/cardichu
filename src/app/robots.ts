import type { MetadataRoute } from 'next';
import { appUrl, isIndexable } from '@/server/lib/util';

// Decided per request from the running environment, never baked in at build time: the same build serves staging,
// which must stay out of search results, and production, which should be found.
export const dynamic = 'force-dynamic';

/** Signed-in areas, the API and one-time-link pages have nothing to offer a search engine. */
const PRIVATE = ['/admin', '/staff', '/vendor', '/checkin', '/api/', '/login', '/forgot-password', '/reset-password', '/verify-email', '/invite', '/unsubscribe'];

export default function robots(): MetadataRoute.Robots {
  if (!isIndexable()) return { rules: { userAgent: '*', disallow: '/' } };
  return { rules: { userAgent: '*', allow: '/', disallow: PRIVATE }, sitemap: appUrl('/sitemap.xml') };
}
