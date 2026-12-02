import { and, asc, desc, eq, gte, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '@/server/db/client';
import {
  announcements, checkins, eventTables, events, orders, reservations, users, vendorApplications, vendorDocuments, vendorMembers, vendorRequests, vendors, waitlistEntries, venues,
} from '@/server/db/schema';
import { badRequest, conflict, forbidden, notFound } from '@/server/lib/errors';
import { appUrl, containsPattern, shortId, slugify } from '@/server/lib/util';
import { sendEmail } from '@/server/adapters/email';
import { requireVendor } from '@/server/auth/rbac';
import { revokeUserSessions } from '@/server/auth/session';
import type { StaffActor, VendorActor } from '@/server/auth/actors';
import { createVendorInviteToken } from './auth';
import { templates } from './email-templates';
import { fileUrl } from './files';
import { currentPass, passToken } from './passes';
import { audit } from './audit';

export const SPECIALTIES = ['Vintage', 'Japanese', 'Graded slabs', 'Sealed product', 'Singles', 'Sports cards', 'One Piece', 'Magic: The Gathering', 'Supplies', 'Lorcana'];

export interface ProfileInput { businessName: string; contactName: string; phone: string; bio: string; specialties: string[]; socials: Record<string, string>; website: string; billingAddress: string; logoKey?: string | null }

async function uniqueVendorSlug(name: string) {
  const base = slugify(name);
  const [hit] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.slug, base));
  return hit ? `${base}-${shortId()}` : base;
}

export async function createBusiness(actor: VendorActor, input: ProfileInput) {
  if (actor.vendorId) throw conflict('Your account already has a business profile.');
  return db.transaction(async (tx) => {
    const [v] = await tx.insert(vendors).values({ ...input, logoKey: input.logoKey ?? null, slug: await uniqueVendorSlug(input.businessName), contactEmail: actor.email, onboardedAt: new Date() }).returning();
    await tx.insert(vendorMembers).values({ vendorId: v.id, userId: actor.userId, email: actor.email, role: 'owner', status: 'active', permissions: { viewReservations: true, logSales: true } });
    await audit(tx, { actor, action: 'vendor.onboard', entityType: 'vendor', entityId: v.id, summary: `Created business ${v.businessName}` });
    return v;
  });
}

export async function updateProfile(actor: VendorActor, input: ProfileInput) {
  const vendorId = requireVendor(actor, { owner: true });
  const [v] = await db.update(vendors).set({ ...input, logoKey: input.logoKey === undefined ? undefined : input.logoKey, updatedAt: new Date() }).where(eq(vendors.id, vendorId)).returning();
  await audit(null, { actor, action: 'vendor.profile', entityType: 'vendor', entityId: vendorId, summary: 'Updated business profile' });
  return v;
}

export async function updatePreferences(actor: VendorActor, prefs: { marketingOptIn: boolean; notifyPrefs: Record<string, boolean> }) {
  await db.update(users).set(prefs).where(eq(users.id, actor.userId));
  return prefs;
}

export async function getVendor(id: string) {
  const [v] = await db.select().from(vendors).where(eq(vendors.id, id));
  if (!v) throw notFound('Vendor');
  return { ...v, logoUrl: fileUrl(v.logoKey) };
}

/* Team */
export async function listTeam(actor: VendorActor) {
  const vendorId = requireVendor(actor);
  return db.select({ id: vendorMembers.id, email: vendorMembers.email, role: vendorMembers.role, status: vendorMembers.status, permissions: vendorMembers.permissions, name: users.name })
    .from(vendorMembers).leftJoin(users, eq(users.id, vendorMembers.userId)).where(and(eq(vendorMembers.vendorId, vendorId), ne(vendorMembers.status, 'removed'))).orderBy(asc(vendorMembers.createdAt));
}

export async function inviteMember(actor: VendorActor, input: { email: string; permissions: Record<string, boolean> }) {
  const vendorId = requireVendor(actor, { owner: true });
  const email = input.email.trim().toLowerCase();
  if (email === actor.email) throw badRequest('You are already the owner of this account.');
  const [existing] = await db.select().from(vendorMembers).where(and(eq(vendorMembers.vendorId, vendorId), eq(vendorMembers.email, email)));
  let member = existing;
  if (existing && existing.status === 'active') throw conflict('That person is already on your team.');
  if (existing) [member] = await db.update(vendorMembers).set({ status: 'invited', permissions: input.permissions, role: 'member' }).where(eq(vendorMembers.id, existing.id)).returning();
  else [member] = await db.insert(vendorMembers).values({ vendorId, email, role: 'member', status: 'invited', permissions: input.permissions }).returning();
  const v = await getVendor(vendorId);
  const token = await createVendorInviteToken(vendorId, member.id, email);
  const [existingUser] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), eq(users.kind, 'vendor')));
  const url = appUrl(existingUser ? `/invite?token=${token}` : `/signup?invite=${token}&email=${encodeURIComponent(email)}`);
  await sendEmail({ to: email, stream: 'transactional', templateKey: 'team_invite', ...templates.teamInvite({ business: v.businessName, inviter: actor.name, url }) });
  await audit(null, { actor, action: 'vendor.team_invite', entityType: 'vendor', entityId: vendorId, summary: `Invited ${email} to the team` });
  return member;
}

export async function updateMember(actor: VendorActor, memberId: string, input: { permissions?: Record<string, boolean>; remove?: boolean }) {
  const vendorId = requireVendor(actor, { owner: true });
  const [m] = await db.select().from(vendorMembers).where(and(eq(vendorMembers.id, memberId), eq(vendorMembers.vendorId, vendorId)));
  if (!m) throw notFound('Team member');
  if (m.role === 'owner') throw forbidden('The owner cannot be changed here.');
  const [u] = await db.update(vendorMembers).set(input.remove ? { status: 'removed' } : { permissions: input.permissions ?? m.permissions }).where(eq(vendorMembers.id, memberId)).returning();
  if (input.remove && m.userId) await revokeUserSessions(m.userId);
  await audit(null, { actor, action: input.remove ? 'vendor.team_remove' : 'vendor.team_update', entityType: 'vendor', entityId: vendorId, summary: `${input.remove ? 'Removed' : 'Updated'} team member ${m.email}` });
  return u;
}

/* Documents */
export async function addDocument(actor: VendorActor, input: { kind: 'resale_certificate' | 'tax_id' | 'other'; fileKey: string; originalName: string; mimeType: string; sizeBytes: number }) {
  const vendorId = requireVendor(actor, { owner: true });
  const [d] = await db.insert(vendorDocuments).values({ vendorId, ...input }).returning();
  await audit(null, { actor, action: 'vendor.document', entityType: 'vendor', entityId: vendorId, summary: `Uploaded ${input.kind.replace('_', ' ')}` });
  return d;
}
export const listDocuments = (vendorId: string) => db.select().from(vendorDocuments).where(eq(vendorDocuments.vendorId, vendorId)).orderBy(desc(vendorDocuments.createdAt));

export async function reviewDocument(actor: StaffActor, docId: string, status: 'verified' | 'rejected', note: string) {
  const [d] = await db.update(vendorDocuments).set({ status, reviewNote: note, reviewedBy: actor.userId, reviewedAt: new Date() }).where(eq(vendorDocuments.id, docId)).returning();
  if (!d) throw notFound('Document');
  await audit(null, { actor, action: 'vendor.document_review', entityType: 'vendor', entityId: d.vendorId, summary: `${status === 'verified' ? 'Verified' : 'Rejected'} ${d.kind.replace('_', ' ')}` });
  return d;
}

/* Applications & waitlist */
export async function applyToEvent(actor: VendorActor, eventId: string, message: string) {
  const vendorId = requireVendor(actor, { owner: true });
  const [ev] = await db.select().from(events).where(eq(events.id, eventId));
  if (!ev) throw notFound('Event');
  if (ev.purchaseMode !== 'approval') throw badRequest('This show does not need an application. Book a table directly.');
  const [a] = await db.insert(vendorApplications).values({ eventId, vendorId, message }).onConflictDoNothing().returning();
  if (!a) throw conflict('You already applied to this show.');
  return a;
}

export async function decideApplication(actor: StaffActor, applicationId: string, status: 'approved' | 'declined') {
  const [a] = await db.update(vendorApplications).set({ status, decidedBy: actor.userId, decidedAt: new Date() }).where(eq(vendorApplications.id, applicationId)).returning();
  if (!a) throw notFound('Application');
  const [row] = await db.select({ v: vendors, e: events }).from(vendors).innerJoin(events, eq(events.id, a.eventId)).where(eq(vendors.id, a.vendorId));
  await sendEmail({ to: row.v.contactEmail, toName: row.v.businessName, stream: 'transactional', templateKey: 'application_decision', ...templates.applicationDecision({ event: row.e.name, approved: status === 'approved', url: appUrl(`/vendor/book/${row.e.slug}`) }) });
  await audit(null, { actor, action: 'application.decide', entityType: 'event', entityId: a.eventId, summary: `${status === 'approved' ? 'Approved' : 'Declined'} ${row.v.businessName}` });
  return a;
}

export async function listApplications(eventId: string) {
  return db.select({ a: vendorApplications, vendorName: vendors.businessName, vendorSlug: vendors.slug, specialties: vendors.specialties }).from(vendorApplications)
    .innerJoin(vendors, eq(vendors.id, vendorApplications.vendorId)).where(eq(vendorApplications.eventId, eventId)).orderBy(desc(vendorApplications.createdAt));
}

export async function joinWaitlist(actor: VendorActor, eventId: string) {
  const vendorId = requireVendor(actor);
  await db.insert(waitlistEntries).values({ eventId, vendorId }).onConflictDoNothing();
  return { ok: true };
}

/* Dashboard */
export async function vendorDashboard(actor: VendorActor) {
  const vendorId = requireVendor(actor, { permission: 'viewReservations' });
  const v = await getVendor(vendorId);
  const upcoming = await db.select({ r: reservations, label: eventTables.label, tierKey: eventTables.tierKey, unitKey: eventTables.unitKey, ev: events, venueName: venues.name, venueAddress: venues.address })
    .from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(events, eq(events.id, reservations.eventId)).leftJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(reservations.vendorId, vendorId), inArray(reservations.status, ['active', 'pending']), gte(events.endsAt, new Date(Date.now() - 86_400_000))))
    .orderBy(asc(events.startsAt), asc(eventTables.label));
  const withPasses = await Promise.all(upcoming.map(async (u) => {
    const pass = u.r.status === 'active' ? await currentPass(u.r.id) : null;
    const [ci] = await db.select({ at: checkins.scannedAt }).from(checkins).where(and(eq(checkins.reservationId, u.r.id), sql`${checkins.undoneAt} is null`)).limit(1);
    return { ...u, passToken: pass ? passToken(pass) : null, checkedInAt: ci?.at ?? null };
  }));
  const recentOrders = await db.select({ o: orders, eventName: events.name, eventTimezone: events.timezone }).from(orders).innerJoin(events, eq(events.id, orders.eventId)).where(eq(orders.vendorId, vendorId)).orderBy(desc(orders.createdAt)).limit(20);
  const eventIds = [...new Set(upcoming.map((u) => u.ev.id))];
  const news = await db.select().from(announcements).where(eventIds.length ? or(sql`${announcements.eventId} is null`, inArray(announcements.eventId, eventIds)) : sql`${announcements.eventId} is null`).orderBy(desc(announcements.createdAt)).limit(10);
  // Open move/refund requests per table, so the dashboard shows "requested" instead of offering the form again.
  const openRequests = await db.select({ reservationId: vendorRequests.reservationId, kind: vendorRequests.kind, createdAt: vendorRequests.createdAt })
    .from(vendorRequests).where(and(eq(vendorRequests.vendorId, vendorId), eq(vendorRequests.status, 'open')));
  const requestByReservation = new Map(openRequests.map((r) => [r.reservationId, r]));
  return { vendor: v, upcoming: withPasses.map((u) => ({ ...u, openRequest: requestByReservation.get(u.r.id) ?? null })), recentOrders, announcements: news };
}

/* Staff CRM */
export async function listVendorsForStaff(f: { q?: string; status?: string; tag?: string } = {}) {
  const conds = [];
  if (f.q) conds.push(or(ilike(vendors.businessName, containsPattern(f.q)), ilike(vendors.contactEmail, containsPattern(f.q)), ilike(vendors.contactName, containsPattern(f.q)))!);
  if (f.status && f.status !== 'all') conds.push(eq(vendors.status, f.status as 'active'));
  if (f.tag) conds.push(sql`${vendors.tags} ? ${f.tag}`);
  return db.select({
    id: vendors.id, slug: vendors.slug, businessName: vendors.businessName, contactName: vendors.contactName, contactEmail: vendors.contactEmail, status: vendors.status, tags: vendors.tags, creditBalanceCents: vendors.creditBalanceCents, createdAt: vendors.createdAt,
    bookings: sql<number>`(select count(*)::int from reservations r where r.vendor_id = ${vendors.id} and r.status = 'active')`,
    pendingDocs: sql<number>`(select count(*)::int from vendor_documents d where d.vendor_id = ${vendors.id} and d.status = 'pending')`,
  }).from(vendors).where(conds.length ? and(...conds) : undefined).orderBy(asc(vendors.businessName)).limit(500);
}

export async function vendorHistory(vendorId: string) {
  const v = await getVendor(vendorId);
  const ord = await db.select({ o: orders, eventName: events.name }).from(orders).innerJoin(events, eq(events.id, orders.eventId)).where(eq(orders.vendorId, vendorId)).orderBy(desc(orders.createdAt));
  const res = await db.select({ r: reservations, label: eventTables.label, eventName: events.name, eventStart: events.startsAt }).from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(events, eq(events.id, reservations.eventId)).where(eq(reservations.vendorId, vendorId)).orderBy(desc(events.startsAt));
  const docs = await listDocuments(vendorId);
  const team = await db.select().from(vendorMembers).where(eq(vendorMembers.vendorId, vendorId));
  const ci = await db.select({ at: checkins.scannedAt, method: checkins.method, label: eventTables.label, eventName: events.name }).from(checkins).innerJoin(reservations, eq(reservations.id, checkins.reservationId)).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(events, eq(events.id, checkins.eventId)).where(and(eq(reservations.vendorId, vendorId), sql`${checkins.undoneAt} is null`)).orderBy(desc(checkins.scannedAt));
  return { vendor: v, orders: ord, reservations: res, documents: docs, team, checkins: ci };
}

export async function staffUpdateVendor(actor: StaffActor, vendorId: string, input: { status?: 'active' | 'suspended' | 'banned'; tags?: string[]; staffNotes?: string }) {
  const [v] = await db.update(vendors).set({ ...input, updatedAt: new Date() }).where(eq(vendors.id, vendorId)).returning();
  if (!v) throw notFound('Vendor');
  if (input.status && input.status !== 'active') {
    const members = await db.select({ u: vendorMembers.userId }).from(vendorMembers).where(eq(vendorMembers.vendorId, vendorId));
    for (const m of members) if (m.u) await revokeUserSessions(m.u);
  }
  await audit(null, { actor, action: 'vendor.staff_update', entityType: 'vendor', entityId: vendorId, summary: `Updated ${v.businessName}${input.status ? ` (status: ${input.status})` : ''}`, data: input });
  return v;
}

/* Public showcase */
/** Every active vendor's public showcase page (/v/<slug>), for the sitemap. */
export async function listShowcaseVendors() {
  return db.select({ slug: vendors.slug, updatedAt: vendors.updatedAt }).from(vendors).where(eq(vendors.status, 'active')).orderBy(asc(vendors.slug));
}

export async function publicVendor(slug: string) {
  const [v] = await db.select().from(vendors).where(and(eq(vendors.slug, slug), eq(vendors.status, 'active')));
  if (!v) throw notFound('Vendor');
  const shows = await db.select({ label: eventTables.label, eventName: events.name, eventSlug: events.slug, startsAt: events.startsAt, endsAt: events.endsAt, city: events.city, state: events.state, timezone: events.timezone })
    .from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(events, eq(events.id, reservations.eventId))
    .where(and(eq(reservations.vendorId, v.id), eq(reservations.status, 'active'), gte(events.endsAt, new Date()), inArray(events.status, ['published', 'sales_open', 'sold_out'])))
    .orderBy(asc(events.startsAt));
  return { vendor: { id: v.id, slug: v.slug, businessName: v.businessName, bio: v.bio, specialties: v.specialties, socials: v.socials, website: v.website, logoUrl: fileUrl(v.logoKey) }, shows };
}
