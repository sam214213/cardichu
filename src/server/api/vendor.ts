import { z } from 'zod';
import { and, desc, eq } from 'drizzle-orm';
import { route } from '@/server/router';
import { db } from '@/server/db/client';
import { events, orders, reservations } from '@/server/db/schema';
import { badRequest, notFound } from '@/server/lib/errors';
import { requireVendor } from '@/server/auth/rbac';
import * as vendors from '@/server/services/vendors';
import { holdTables, releaseHolds, getCart } from '@/server/services/booking';
import { assertVendorOwnsOrder, getOrderDetail, placeOrder, quoteForCart } from '@/server/services/checkout';
import { currentPass, passToken, qrDataUrl } from '@/server/services/passes';
import { createVendorRequest, getTransferForVendor, payTransferLink } from '@/server/services/adjustments';
import { saveUpload } from '@/server/services/files';
import { creditHistory } from '@/server/services/credits';
import { payments } from '@/server/adapters/payments';

const profile = z.object({
  businessName: z.string().min(2).max(100), contactName: z.string().max(100).default(''), phone: z.string().max(30).default(''), bio: z.string().max(2000).default(''),
  specialties: z.array(z.string().max(40)).max(12).default([]), socials: z.record(z.string().max(60), z.string().max(200)).default({}),
  website: z.string().max(200).default(''), billingAddress: z.string().max(300).default(''), logoKey: z.string().max(300).nullable().optional(),
});
const addons = z.array(z.object({ addonId: z.string().uuid(), quantity: z.number().int().min(0).max(50) })).max(20).default([]);

export const vendorRoutes = [
  route({ method: 'POST', path: 'business', auth: 'vendor', body: profile, fn: async ({ vendor, body }) => vendors.createBusiness(vendor, body) }),
  route({ method: 'PUT', path: 'business', auth: 'vendor', body: profile, fn: async ({ vendor, body }) => vendors.updateProfile(vendor, body) }),
  route({ method: 'GET', path: 'business', auth: 'vendor', fn: async ({ vendor }) => vendors.getVendor(requireVendor(vendor)) }),
  route({ method: 'PUT', path: 'preferences', auth: 'vendor', body: z.object({ marketingOptIn: z.boolean(), notifyPrefs: z.record(z.string(), z.boolean()).default({}) }), fn: async ({ vendor, body }) => vendors.updatePreferences(vendor, body) }),
  route({ method: 'GET', path: 'dashboard', auth: 'vendor', fn: async ({ vendor }) => vendors.vendorDashboard(vendor) }),
  route({ method: 'GET', path: 'credit', auth: 'vendor', fn: async ({ vendor }) => creditHistory(requireVendor(vendor, { owner: true })) }),
  route({ method: 'GET', path: 'team', auth: 'vendor', fn: async ({ vendor }) => vendors.listTeam(vendor) }),
  route({ method: 'POST', path: 'team', auth: 'vendor', body: z.object({ email: z.string().email(), permissions: z.object({ viewReservations: z.boolean(), logSales: z.boolean() }) }), fn: async ({ vendor, body }) => vendors.inviteMember(vendor, body) }),
  route({ method: 'PATCH', path: 'team/:id', auth: 'vendor', body: z.object({ permissions: z.object({ viewReservations: z.boolean(), logSales: z.boolean() }) }), fn: async ({ vendor, params, body }) => vendors.updateMember(vendor, params.id, body) }),
  route({ method: 'DELETE', path: 'team/:id', auth: 'vendor', fn: async ({ vendor, params }) => vendors.updateMember(vendor, params.id, { remove: true }) }),
  route({ method: 'GET', path: 'documents', auth: 'vendor', fn: async ({ vendor }) => vendors.listDocuments(requireVendor(vendor, { owner: true })) }),
  route({ method: 'POST', path: 'uploads', auth: 'vendor', fn: async ({ vendor, req }) => {
    const form = await req.formData();
    const file = form.get('file'); const purpose = String(form.get('purpose') ?? '');
    if (!(file instanceof Blob)) throw badRequest('Choose a file to upload.');
    if (!['logo', 'banner', 'photo', 'vendor_document'].includes(purpose)) throw badRequest('Unknown upload purpose.');
    const up = await saveUpload({ data: Buffer.from(await file.arrayBuffer()), originalName: (file as File).name ?? 'upload', purpose: purpose as 'logo', ownerUserId: vendor.userId, vendorId: vendor.vendorId });
    if (purpose === 'vendor_document') {
      const kind = String(form.get('kind') ?? 'other');
      return vendors.addDocument(vendor, { kind: (['resale_certificate', 'tax_id'].includes(kind) ? kind : 'other') as 'other', fileKey: up.key, originalName: up.originalName, mimeType: up.mimeType, sizeBytes: up.sizeBytes });
    }
    return up;
  } }),
  route({ method: 'GET', path: 'events/:eventId/cart', auth: 'vendor', fn: async ({ vendor, params }) => getCart(requireVendor(vendor), params.eventId) }),
  route({ method: 'POST', path: 'events/:eventId/holds', auth: 'vendor', body: z.object({ tableIds: z.array(z.string().uuid()).min(1).max(20) }), fn: async ({ vendor, params, body }) => holdTables(vendor, params.eventId, body.tableIds) }),
  route({ method: 'DELETE', path: 'events/:eventId/holds', auth: 'vendor', fn: async ({ vendor, params, query }) => releaseHolds(vendor, params.eventId, query.get('tableId') ? [query.get('tableId')!] : undefined) }),
  route({ method: 'POST', path: 'events/:eventId/quote', auth: 'vendor', body: z.object({ addons, promoCode: z.string().max(40).nullable().optional(), useCredit: z.boolean().optional() }), fn: async ({ vendor, params, body }) => quoteForCart(vendor, params.eventId, body) }),
  route({ method: 'POST', path: 'events/:eventId/checkout', auth: 'vendor', body: z.object({ addons, promoCode: z.string().max(40).nullable().optional(), useCredit: z.boolean().optional(), acceptTerms: z.boolean(), paymentSourceToken: z.string().max(500).optional() }), fn: async ({ vendor, params, body }) => {
    const d = await placeOrder(vendor, params.eventId, body); return { orderId: d.order.id, number: d.order.number, simulated: !payments().movesMoney };
  } }),
  route({ method: 'POST', path: 'events/:eventId/apply', auth: 'vendor', body: z.object({ message: z.string().max(2000).default('') }), fn: async ({ vendor, params, body }) => vendors.applyToEvent(vendor, params.eventId, body.message) }),
  route({ method: 'POST', path: 'events/:eventId/waitlist', auth: 'vendor', fn: async ({ vendor, params }) => vendors.joinWaitlist(vendor, params.eventId) }),
  route({ method: 'GET', path: 'orders', auth: 'vendor', fn: async ({ vendor }) => {
    const vendorId = requireVendor(vendor, { permission: 'viewReservations' });
    return db.select({ o: orders, eventName: events.name }).from(orders).innerJoin(events, eq(events.id, orders.eventId)).where(eq(orders.vendorId, vendorId)).orderBy(desc(orders.createdAt));
  } }),
  route({ method: 'GET', path: 'orders/:id', auth: 'vendor', fn: async ({ vendor, params }) => { const d = await getOrderDetail(params.id); assertVendorOwnsOrder(vendor, d.order); return d; } }),
  route({ method: 'GET', path: 'passes/:reservationId', auth: 'vendor', fn: async ({ vendor, params }) => {
    const vendorId = requireVendor(vendor, { permission: 'viewReservations' });
    const [r] = await db.select().from(reservations).where(and(eq(reservations.id, params.reservationId), eq(reservations.vendorId, vendorId)));
    if (!r) throw notFound('Pass');
    const p = await currentPass(r.id);
    if (!p) return { status: r.status, token: null, qr: null };
    const token = passToken(p);
    return { status: r.status, token, qr: await qrDataUrl(token) };
  } }),
  route({ method: 'POST', path: 'requests', auth: 'vendor', body: z.object({ reservationId: z.string().uuid(), kind: z.enum(['refund', 'transfer']), message: z.string().min(3).max(2000), targetEventId: z.string().uuid().nullable().optional() }), fn: async ({ vendor, body }) => createVendorRequest(vendor, body) }),
  route({ method: 'GET', path: 'transfers/:id', auth: 'vendor', fn: async ({ vendor, params }) => getTransferForVendor(vendor, params.id) }),
  route({ method: 'POST', path: 'transfers/:id/pay', auth: 'vendor', body: z.object({ paymentSourceToken: z.string().max(500).optional() }), fn: async ({ vendor, params, body }) => payTransferLink(vendor, params.id, body.paymentSourceToken) }),
];
