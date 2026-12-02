import { z } from 'zod';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { route } from '@/server/router';
import { db } from '@/server/db/client';
import { eventTables, events, orders, vendors } from '@/server/db/schema';
import { badRequest } from '@/server/lib/errors';
import { containsPattern } from '@/server/lib/util';
import { addonSchema, createEventSchema, eventInputSchema, promoSchema, savePlanSchema, tierSchema, venueSchema } from '@/server/validation';
import * as ev from '@/server/services/events';
import * as fp from '@/server/services/floorplans';
import { mapState } from '@/server/services/booking';
import * as vs from '@/server/services/vendors';
import { createManualOrder, getOrderDetail, sendConfirmation } from '@/server/services/checkout';
import { refundOrder, suggestRefund, quoteTransfer, transferReservation, listOpenRequests, resolveVendorRequest } from '@/server/services/adjustments';
import * as promos from '@/server/services/promos';
import * as comms from '@/server/services/comms';
import * as reports from '@/server/services/reports';
import * as staffSvc from '@/server/services/staff';
import { postCredit } from '@/server/services/credits';
import { saveUpload } from '@/server/services/files';
import { runDueJobs } from '@/server/services/jobs';
import { audit } from '@/server/services/audit';
import { STAFF_ROLES, ALL_PERMISSIONS } from '@/shared/permissions';

const segment = z.discriminatedUnion('type', [
  z.object({ type: z.literal('all_vendors') }), z.object({ type: z.literal('event_vendors'), eventId: z.string().uuid() }), z.object({ type: z.literal('unpaid'), eventId: z.string().uuid() }),
  z.object({ type: z.literal('not_checked_in'), eventId: z.string().uuid() }), z.object({ type: z.literal('tier'), eventId: z.string().uuid(), tierKey: z.string() }),
  z.object({ type: z.literal('past_not_booked'), pastEventId: z.string().uuid(), nextEventId: z.string().uuid() }),
]);
const blast = z.object({ name: z.string().min(2).max(120), subject: z.string().min(2).max(200), body: z.string().min(2).max(20000), segment, isMarketing: z.boolean().default(false) });
const automation = z.object({ name: z.string().min(2).max(120), trigger: z.enum(['before_event', 'after_event', 'abandoned_hold']), offsetHours: z.number().int().min(0).max(24 * 90), subject: z.string().min(2).max(200), body: z.string().min(2).max(20000), enabled: z.boolean(), disabledEventIds: z.array(z.string().uuid()).default([]) });
const csv = (name: string, rows: Record<string, unknown>[]) => new NextResponse(reports.toCsv(rows), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.csv"` } });

export const adminRoutes = [
  route({ method: 'GET', path: 'dashboard', auth: 'staff', permission: 'events.view', fn: async () => reports.dashboard() }),
  /* Events */
  route({ method: 'GET', path: 'events', auth: 'staff', permission: 'events.view', fn: async ({ query }) => ev.listStaffEvents({ q: query.get('q') ?? undefined, status: query.get('status') ?? undefined }) }),
  route({ method: 'POST', path: 'events', auth: 'staff', permission: 'events.manage', body: createEventSchema, fn: async ({ staff, body }) => ev.createEvent(staff, body) }),
  route({ method: 'GET', path: 'events/:id', auth: 'staff', permission: 'events.view', fn: async ({ params }) => ({ event: await ev.getEvent(params.id), tiers: await ev.listTiers(params.id), addons: await ev.listAddons(params.id) }) }),
  route({ method: 'PUT', path: 'events/:id', auth: 'staff', permission: 'events.manage', body: eventInputSchema, fn: async ({ staff, params, body }) => ev.updateEvent(staff, params.id, body) }),
  route({ method: 'POST', path: 'events/:id/status', auth: 'staff', permission: 'events.manage', body: z.object({ status: z.enum(['draft', 'published', 'sales_open', 'sold_out', 'completed', 'archived']) }), fn: async ({ staff, params, body }) => ev.setStatus(staff, params.id, body.status) }),
  route({ method: 'POST', path: 'events/:id/clone', auth: 'staff', permission: 'events.manage', body: z.object({ name: z.string().min(3).max(120), city: z.string().min(2), state: z.string().length(2).transform((s) => s.toUpperCase()), venueId: z.string().uuid().nullable().optional(), startsAt: z.string(), endsAt: z.string() }), fn: async ({ staff, params, body }) => ev.cloneEvent(staff, params.id, body) }),
  route({ method: 'PUT', path: 'events/:id/tiers', auth: 'staff', permission: 'floorplans.manage', body: z.object({ tiers: z.array(tierSchema).min(1).max(20) }), fn: async ({ staff, params, body }) => ev.saveTiers(staff, params.id, body.tiers) }),
  route({ method: 'POST', path: 'events/:id/addons', auth: 'staff', permission: 'events.manage', body: addonSchema, fn: async ({ staff, params, body }) => ev.upsertAddon(staff, params.id, null, body) }),
  route({ method: 'PUT', path: 'events/:id/addons/:addonId', auth: 'staff', permission: 'events.manage', body: addonSchema, fn: async ({ staff, params, body }) => ev.upsertAddon(staff, params.id, params.addonId, body) }),
  route({ method: 'GET', path: 'events/:id/tables', auth: 'staff', permission: 'events.view', fn: async ({ params }) => mapState(params.id, { kind: 'staff' }) }),
  route({ method: 'GET', path: 'events/:id/applications', auth: 'staff', permission: 'vendors.view', fn: async ({ params }) => vs.listApplications(params.id) }),
  route({ method: 'POST', path: 'applications/:id', auth: 'staff', permission: 'vendors.manage', body: z.object({ status: z.enum(['approved', 'declined']) }), fn: async ({ staff, params, body }) => vs.decideApplication(staff, params.id, body.status) }),
  /* Floor plans */
  route({ method: 'GET', path: 'floor-plans/:id', auth: 'staff', permission: 'events.view', fn: async ({ params }) => {
    const plan = await fp.getPlan(params.id);
    const tiers = plan.eventId ? await ev.listTiers(plan.eventId) : [];
    const [event] = plan.eventId ? await db.select({ id: events.id, name: events.name, slug: events.slug }).from(events).where(eq(events.id, plan.eventId)) : [];
    return { plan, tiers, event: event ?? null, versions: await fp.listVersions(params.id) };
  } }),
  route({ method: 'PUT', path: 'floor-plans/:id', auth: 'staff', permission: 'floorplans.manage', body: savePlanSchema, fn: async ({ staff, params, body }) => fp.savePlan(staff, params.id, body) }),
  route({ method: 'POST', path: 'floor-plans/:id/versions', auth: 'staff', permission: 'floorplans.manage', body: z.object({ name: z.string().min(1).max(80) }), fn: async ({ staff, params, body }) => fp.createVersion(staff, params.id, body.name) }),
  route({ method: 'POST', path: 'floor-plans/:id/versions/:versionId/restore', auth: 'staff', permission: 'floorplans.manage', fn: async ({ staff, params }) => fp.restoreVersion(staff, params.id, params.versionId) }),
  route({ method: 'POST', path: 'floor-plans/:id/template', auth: 'staff', permission: 'floorplans.manage', body: z.object({ name: z.string().min(2).max(120), venueId: z.string().uuid().nullable().optional() }), fn: async ({ staff, params, body }) => fp.saveAsTemplate(staff, params.id, body) }),
  route({ method: 'GET', path: 'templates', auth: 'staff', permission: 'events.view', fn: async () => fp.listTemplates() }),
  route({ method: 'POST', path: 'templates', auth: 'staff', permission: 'floorplans.manage', body: z.object({ name: z.string().min(2).max(120), venueId: z.string().uuid().nullable().optional(), widthFt: z.number().min(20).max(2000), lengthFt: z.number().min(20).max(2000) }), fn: async ({ staff, body }) => fp.createPlan(db, { ...body, isTemplate: true, updatedBy: staff.userId }) }),
  route({ method: 'DELETE', path: 'templates/:id', auth: 'staff', permission: 'floorplans.manage', fn: async ({ staff, params }) => { await fp.deleteTemplate(staff, params.id); return { ok: true }; } }),
  route({ method: 'POST', path: 'uploads', auth: 'staff', permission: 'events.manage', fn: async ({ staff, req }) => {
    const form = await req.formData(); const file = form.get('file'); const purpose = String(form.get('purpose') ?? '');
    if (!(file instanceof Blob)) throw badRequest('Choose a file to upload.');
    if (!['banner', 'floor_background', 'logo'].includes(purpose)) throw badRequest('Unknown upload purpose.');
    return saveUpload({ data: Buffer.from(await file.arrayBuffer()), originalName: (file as File).name ?? 'upload', purpose: purpose as 'banner', ownerUserId: staff.userId });
  } }),
  /* Venues */
  route({ method: 'GET', path: 'venues', auth: 'staff', permission: 'events.view', fn: async () => ev.listVenues() }),
  route({ method: 'POST', path: 'venues', auth: 'staff', permission: 'venues.manage', body: venueSchema, fn: async ({ staff, body }) => ev.saveVenue(staff, null, body) }),
  route({ method: 'PUT', path: 'venues/:id', auth: 'staff', permission: 'venues.manage', body: venueSchema, fn: async ({ staff, params, body }) => ev.saveVenue(staff, params.id, body) }),
  /* Vendors */
  route({ method: 'GET', path: 'vendors', auth: 'staff', permission: 'vendors.view', fn: async ({ query }) => vs.listVendorsForStaff({ q: query.get('q') ?? undefined, status: query.get('status') ?? undefined, tag: query.get('tag') ?? undefined }) }),
  route({ method: 'GET', path: 'vendors/:id', auth: 'staff', permission: 'vendors.view', fn: async ({ params }) => vs.vendorHistory(params.id) }),
  route({ method: 'PATCH', path: 'vendors/:id', auth: 'staff', permission: 'vendors.manage', body: z.object({ status: z.enum(['active', 'suspended', 'banned']).optional(), tags: z.array(z.string().max(30)).max(20).optional(), staffNotes: z.string().max(5000).optional() }), fn: async ({ staff, params, body }) => vs.staffUpdateVendor(staff, params.id, body) }),
  route({ method: 'POST', path: 'vendors/:id/credit', auth: 'staff', permission: 'credits.manage', body: z.object({ amountCents: z.number().int().min(-1_000_000).max(1_000_000).refine((n) => n !== 0), reason: z.string().min(3).max(200) }), fn: async ({ staff, params, body }) => {
    const balance = await postCredit(db, { vendorId: params.id, amountCents: body.amountCents, reason: body.reason, refType: 'manual', createdBy: staff.userId });
    await audit(null, { actor: staff, action: 'credit.adjust', entityType: 'vendor', entityId: params.id, summary: `Adjusted credit by ${body.amountCents / 100}: ${body.reason}` });
    return { balance };
  } }),
  route({ method: 'POST', path: 'documents/:id/review', auth: 'staff', permission: 'vendors.manage', body: z.object({ status: z.enum(['verified', 'rejected']), note: z.string().max(500).default('') }), fn: async ({ staff, params, body }) => vs.reviewDocument(staff, params.id, body.status, body.note) }),
  /* Orders, refunds, transfers */
  route({ method: 'GET', path: 'orders', auth: 'staff', permission: 'orders.view', fn: async ({ query }) => {
    const q = query.get('q'), eventId = query.get('eventId'), status = query.get('status');
    const conds = [];
    if (q) conds.push(or(ilike(orders.number, containsPattern(q)), ilike(vendors.businessName, containsPattern(q)))!);
    if (eventId) conds.push(eq(orders.eventId, eventId));
    if (status) conds.push(eq(orders.status, status as 'paid'));
    return db.select({ id: orders.id, number: orders.number, status: orders.status, totalCents: orders.totalCents, refundedCents: orders.refundedCents, paymentMethod: orders.paymentMethod, paymentProvider: orders.paymentProvider, source: orders.source, createdAt: orders.createdAt, vendorName: vendors.businessName, vendorId: vendors.id, eventName: events.name,
      tables: sql<string>`(select string_agg(t.label, ', ' order by t.label) from reservations r join event_tables t on t.id = r.event_table_id where r.order_id = ${orders.id} and r.status = 'active')` })
      .from(orders).innerJoin(vendors, eq(vendors.id, orders.vendorId)).innerJoin(events, eq(events.id, orders.eventId)).where(conds.length ? and(...conds) : undefined).orderBy(desc(orders.createdAt)).limit(300);
  } }),
  route({ method: 'POST', path: 'orders/manual', auth: 'staff', permission: 'orders.manage', body: z.object({ vendorId: z.string().uuid(), eventId: z.string().uuid(), tableIds: z.array(z.string().uuid()).min(1).max(20), method: z.enum(['cash', 'check', 'comp', 'phone']), note: z.string().max(500).default(''), priceOverrides: z.record(z.string(), z.number().int().min(0)).optional() }), fn: async ({ staff, body }) => createManualOrder(staff, body) }),
  route({ method: 'GET', path: 'orders/:id', auth: 'staff', permission: 'orders.view', fn: async ({ params }) => getOrderDetail(params.id) }),
  route({ method: 'POST', path: 'orders/:id/resend', auth: 'staff', permission: 'orders.manage', fn: async ({ staff, params }) => { await sendConfirmation(params.id); await audit(null, { actor: staff, action: 'order.resend', entityType: 'order', entityId: params.id, summary: 'Resent confirmation and QR passes' }); return { ok: true }; } }),
  route({ method: 'POST', path: 'orders/:id/refund-suggestion', auth: 'staff', permission: 'refunds.manage', body: z.object({ reservationIds: z.array(z.string().uuid()).default([]) }), fn: async ({ params, body }) => suggestRefund(params.id, body.reservationIds) }),
  route({ method: 'POST', path: 'orders/:id/refund', auth: 'staff', permission: 'refunds.manage', body: z.object({ amountCents: z.number().int().min(0), destination: z.enum(['card', 'credit']), reason: z.string().min(3).max(500), cancelReservationIds: z.array(z.string().uuid()).default([]), overrideReason: z.string().max(500).nullable().optional() }), fn: async ({ staff, params, body }) => refundOrder(staff, params.id, body) }),
  route({ method: 'GET', path: 'reservations/:id/transfer-quote', auth: 'staff', permission: 'transfers.manage', fn: async ({ params, query }) => quoteTransfer(params.id, query.get('to') ?? '') }),
  route({ method: 'POST', path: 'reservations/:id/transfer', auth: 'staff', permission: 'transfers.manage', body: z.object({ toEventTableId: z.string().uuid(), cheaper: z.enum(['refund_card', 'credit']), pricier: z.enum(['charge_card', 'payment_link']) }), fn: async ({ staff, params, body }) => transferReservation(staff, params.id, body.toEventTableId, body) }),
  route({ method: 'GET', path: 'requests', auth: 'staff', permission: 'orders.view', fn: async () => listOpenRequests() }),
  route({ method: 'POST', path: 'requests/:id', auth: 'staff', permission: 'refunds.manage', body: z.object({ status: z.enum(['approved', 'declined']), note: z.string().max(1000).default('') }), fn: async ({ staff, params, body }) => resolveVendorRequest(staff, params.id, body) }),
  route({ method: 'GET', path: 'event-tables', auth: 'staff', permission: 'events.view', fn: async ({ query }) => db.select({ id: eventTables.id, label: eventTables.label, tierKey: eventTables.tierKey }).from(eventTables).where(and(eq(eventTables.eventId, query.get('eventId') ?? ''), eq(eventTables.active, true))).orderBy(eventTables.label) }),
  /* Promos */
  route({ method: 'GET', path: 'promos', auth: 'staff', permission: 'promos.manage', fn: async ({ query }) => promos.listPromos(query.get('q') ?? undefined) }),
  route({ method: 'POST', path: 'promos', auth: 'staff', permission: 'promos.manage', body: promoSchema, fn: async ({ staff, body }) => promos.createPromo(staff, body) }),
  route({ method: 'PUT', path: 'promos/:id', auth: 'staff', permission: 'promos.manage', body: promoSchema, fn: async ({ staff, params, body }) => promos.updatePromo(staff, params.id, body) }),
  route({ method: 'POST', path: 'promos/:id/pause', auth: 'staff', permission: 'promos.manage', body: z.object({ paused: z.boolean() }), fn: async ({ staff, params, body }) => promos.setPaused(staff, params.id, body.paused) }),
  route({ method: 'GET', path: 'promos/:id/redemptions', auth: 'staff', permission: 'promos.manage', fn: async ({ params, query }) => { const rows = await promos.redemptionReport(params.id); return query.get('format') === 'csv' ? csv('redemptions', rows) : rows; } }),
  route({ method: 'POST', path: 'promos/bulk', auth: 'staff', permission: 'promos.manage', body: z.object({ prefix: z.string().min(2).max(12), count: z.number().int().min(1).max(500), description: z.string().max(200).default(''), discountType: z.enum(['percent', 'fixed', 'free_table', 'free_addon']), amount: z.number().int().min(0), eventIds: z.array(z.string().uuid()).default([]), tierKeys: z.array(z.string()).default([]), endsAt: z.string().nullable().optional() }), fn: async ({ staff, body }) => promos.bulkGenerate(staff, { ...body, perVendorLimit: 1, tableIds: [], eligibility: 'anyone', vendorIds: [], minSpendCents: null, minTables: null, stackable: true, restoreOnRefund: true }) }),
  route({ method: 'GET', path: 'promos/batch/:batchId', auth: 'staff', permission: 'promos.manage', fn: async ({ params }) => csv(`promo-batch-${params.batchId}`, await promos.batchCodes(params.batchId)) }),
  /* Communications */
  route({ method: 'GET', path: 'comms/blasts', auth: 'staff', permission: 'comms.manage', fn: async () => comms.listBlasts() }),
  route({ method: 'POST', path: 'comms/blasts', auth: 'staff', permission: 'comms.manage', body: blast, fn: async ({ staff, body }) => comms.saveBlast(staff, null, body) }),
  route({ method: 'PUT', path: 'comms/blasts/:id', auth: 'staff', permission: 'comms.manage', body: blast, fn: async ({ staff, params, body }) => comms.saveBlast(staff, params.id, body) }),
  route({ method: 'POST', path: 'comms/blasts/:id/send', auth: 'staff', permission: 'comms.manage', fn: async ({ staff, params }) => comms.sendBlastNow(staff, params.id) }),
  route({ method: 'POST', path: 'comms/blasts/:id/test', auth: 'staff', permission: 'comms.manage', fn: async ({ staff, params }) => comms.sendTestBlast(staff, params.id) }),
  route({ method: 'POST', path: 'comms/blasts/:id/schedule', auth: 'staff', permission: 'comms.manage', body: z.object({ scheduledFor: z.string().nullable() }), fn: async ({ staff, params, body }) => comms.scheduleBlast(staff, params.id, body.scheduledFor ? new Date(body.scheduledFor) : null) }),
  route({ method: 'POST', path: 'comms/segment-preview', auth: 'staff', permission: 'comms.manage', body: z.object({ segment }), fn: async ({ body }) => comms.previewSegment(body.segment) }),
  route({ method: 'GET', path: 'comms/automations', auth: 'staff', permission: 'comms.manage', fn: async () => comms.listAutomations() }),
  route({ method: 'POST', path: 'comms/automations', auth: 'staff', permission: 'comms.manage', body: automation, fn: async ({ staff, body }) => comms.saveAutomation(staff, null, body) }),
  route({ method: 'PUT', path: 'comms/automations/:id', auth: 'staff', permission: 'comms.manage', body: automation, fn: async ({ staff, params, body }) => comms.saveAutomation(staff, params.id, body) }),
  route({ method: 'GET', path: 'comms/outbox', auth: 'staff', permission: 'comms.manage', fn: async ({ query }) => comms.listOutbox(query.get('q') ?? undefined) }),
  route({ method: 'GET', path: 'comms/outbox/:id', auth: 'staff', permission: 'comms.manage', fn: async ({ params }) => comms.getOutboxMessage(params.id) }),
  route({ method: 'GET', path: 'comms/announcements', auth: 'staff', permission: 'comms.manage', fn: async () => comms.listAnnouncements() }),
  route({ method: 'POST', path: 'comms/announcements', auth: 'staff', permission: 'comms.manage', body: z.object({ eventId: z.string().uuid().nullable(), title: z.string().min(2).max(120), body: z.string().min(2).max(4000) }), fn: async ({ staff, body }) => comms.postAnnouncement(staff, body) }),
  route({ method: 'DELETE', path: 'comms/announcements/:id', auth: 'staff', permission: 'comms.manage', fn: async ({ staff, params }) => { await comms.deleteAnnouncement(staff, params.id); return { ok: true }; } }),
  /* Reports */
  route({ method: 'GET', path: 'reports/:kind', auth: 'staff', permission: 'reports.view', fn: async ({ params, query }) => {
    const map: Record<string, () => Promise<Record<string, unknown>[]>> = { revenue: reports.revenueByEvent, tiers: () => reports.revenueByTier(query.get('eventId') ?? undefined), promos: reports.revenueByPromo, occupancy: reports.occupancy, refunds: reports.refundsAndCredits, checkins: reports.checkinRates, email: reports.emailPerformance };
    const fn = map[params.kind]; if (!fn) throw badRequest('Unknown report.');
    const rows = await fn(); return query.get('format') === 'csv' ? csv(`cardichu-${params.kind}`, rows) : rows;
  } }),
  /* Staff, roles, audit, settings */
  route({ method: 'GET', path: 'staff', auth: 'staff', permission: 'staff.manage', fn: async () => staffSvc.listStaff() }),
  route({ method: 'POST', path: 'staff', auth: 'staff', permission: 'staff.manage', body: z.object({ email: z.string().email(), name: z.string().min(2).max(80), roles: z.array(z.enum(STAFF_ROLES as [string, ...string[]])).min(1) }), fn: async ({ staff, body }) => staffSvc.inviteStaff(staff, body as never) }),
  route({ method: 'PATCH', path: 'staff/:id', auth: 'staff', permission: 'staff.manage', body: z.object({ roles: z.array(z.enum(STAFF_ROLES as [string, ...string[]])).optional(), active: z.boolean().optional() }), fn: async ({ staff, params, body }) => {
    if (body.roles) await staffSvc.setStaffRoles(staff, params.id, body.roles as never);
    if (body.active !== undefined) await staffSvc.setStaffActive(staff, params.id, body.active);
    return { ok: true };
  } }),
  route({ method: 'GET', path: 'roles', auth: 'staff', permission: 'roles.manage', fn: async () => staffSvc.roleMatrix() }),
  route({ method: 'PUT', path: 'roles/:key', auth: 'staff', permission: 'roles.manage', body: z.object({ permissions: z.array(z.enum(ALL_PERMISSIONS as [string, ...string[]])) }), fn: async ({ staff, params, body }) => { await staffSvc.setRolePermissions(staff, params.key, body.permissions as never); return { ok: true }; } }),
  route({ method: 'GET', path: 'audit', auth: 'staff', permission: 'audit.view', fn: async ({ query }) => staffSvc.auditLog({ q: query.get('q') ?? undefined, action: query.get('action') ?? undefined, entityType: query.get('entityType') ?? undefined, actor: query.get('actor') ?? undefined }) }),
  route({ method: 'GET', path: 'settings', auth: 'staff', permission: 'settings.manage', fn: async () => staffSvc.getSettings() }),
  route({ method: 'PUT', path: 'settings', auth: 'staff', permission: 'settings.manage', body: z.object({ businessName: z.string().max(100), supportEmail: z.string().email(), defaultCancellationPolicy: z.string().max(4000), defaultTransferPolicy: z.string().max(4000), salesTaxNote: z.string().max(1000) }), fn: async ({ staff, body }) => staffSvc.saveSettings(staff, body) }),
  route({ method: 'POST', path: 'jobs/run', auth: 'staff', permission: 'settings.manage', fn: async () => runDueJobs() }),
];
