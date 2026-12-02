import { z } from 'zod';
import { route } from '@/server/router';
import { NextResponse } from 'next/server';
import { currentStaff, currentVendor } from '@/server/auth/session';
import { getEventBySlug, listPublicEvents, listAddons } from '@/server/services/events';
import { mapState } from '@/server/services/booking';
import { mapChangeStream } from '@/server/services/realtime';
import { publicVendor } from '@/server/services/vendors';
import { readUpload } from '@/server/services/files';
import { unsubscribe } from '@/server/services/comms';
import { healthResponse } from '@/server/services/health';
import { db } from '@/server/db/client';
import { vendorDocuments } from '@/server/db/schema';
import { and, eq } from 'drizzle-orm';
import { notFound } from '@/server/lib/errors';

export const publicRoutes = [
  // Liveness + readiness (database reachable, config sane) and the running revision. Used by the deploy pipeline,
  // Docker HEALTHCHECK and uptime monitors. 200 when healthy, 503 otherwise.
  route({ method: 'GET', path: 'health', auth: 'none', summary: 'Health check', fn: async () => healthResponse() }),
  route({ method: 'GET', path: 'events', auth: 'none', fn: async ({ query }) => listPublicEvents({ q: query.get('q') ?? undefined, state: query.get('state') ?? undefined, from: query.get('from') ? new Date(query.get('from')!) : undefined, to: query.get('to') ? new Date(query.get('to')!) : undefined }) }),
  route({ method: 'GET', path: 'events/:slug', auth: 'none', fn: async ({ params }) => {
    const { event, venue } = await getEventBySlug(params.slug);
    return { event, venue, addons: await listAddons(event.id, true) };
  } }),
  route({ method: 'GET', path: 'events/:slug/map', auth: 'none', fn: async ({ params, query }) => {
    // The vendor booking page asks for ?as=vendor. Without it, someone signed in to both the staff console and a
    // vendor account (same browser) got the staff view, so their own holds never showed as "yours" and the cart
    // stayed empty even though the hold succeeded.
    const vendor = await currentVendor();
    const asVendor = query.get('as') === 'vendor' && !!vendor;
    const staff = asVendor ? null : await currentStaff();
    const { event } = await getEventBySlug(params.slug, { includeUnpublished: !!staff });
    const viewer = staff ? { kind: 'staff' as const } : vendor ? { kind: 'vendor' as const, vendorId: vendor.vendorId } : { kind: 'guest' as const };
    const s = await mapState(event.id, viewer);
    return { ...s, event: { id: s.event.id, slug: s.event.slug, name: s.event.name, status: s.event.status, maxTablesPerVendor: s.event.maxTablesPerVendor, purchaseMode: s.event.purchaseMode } };
  } }),
  // Live updates: a Server-Sent Events stream that says only "this map changed". Browsers then re-fetch
  // /events/:slug/map, so each viewer still gets exactly what that endpoint allows them to see.
  route({ method: 'GET', path: 'events/:slug/map/live', auth: 'none', fn: async ({ params, req }) => {
    const staff = await currentStaff();
    const { event } = await getEventBySlug(params.slug, { includeUnpublished: !!staff });
    return mapChangeStream(event.id, req.signal);
  } }),
  route({ method: 'GET', path: 'vendors/:slug', auth: 'none', fn: async ({ params }) => publicVendor(params.slug) }),
  route({ method: 'POST', path: 'unsubscribe', auth: 'none', body: z.object({ token: z.string().max(500) }), fn: async ({ body }) => ({ email: await unsubscribe(body.token) }) }),
  route({ method: 'GET', path: 'files/:a/:b/:c/:d', auth: 'none', fn: async ({ params }) => {
    const key = `${params.a}/${params.b}/${params.c}/${params.d}`;
    const f = await readUpload(key);
    if (!f) throw notFound('File');
    if (f.row.visibility === 'private') {
      // private vendor documents: owning vendor or staff with vendors.view only
      const staff = await currentStaff();
      const vendor = staff ? null : await currentVendor();
      const okStaff = staff?.permissions.has('vendors.view');
      const [doc] = vendor?.vendorId ? await db.select({ id: vendorDocuments.id }).from(vendorDocuments).where(and(eq(vendorDocuments.fileKey, key), eq(vendorDocuments.vendorId, vendor.vendorId))) : [];
      if (!okStaff && !doc && f.row.ownerUserId !== vendor?.userId) throw notFound('File');
    }
    return new NextResponse(new Uint8Array(f.data), { headers: {
      'Content-Type': f.row.mimeType, 'Content-Length': String(f.data.length), 'X-Content-Type-Options': 'nosniff',
      'Cache-Control': f.row.visibility === 'public' ? 'public, max-age=31536000, immutable' : 'private, no-store',
      'Content-Disposition': f.row.mimeType === 'application/pdf' ? `inline; filename="${f.row.originalName.replace(/[^\w.-]/g, '_')}"` : 'inline',
    } });
  } }),
];
