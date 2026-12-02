import { and, asc, desc, eq, gte, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { eventAddons, eventTables, eventTiers, events, floorPlans, venues, type EventStatus } from '@/server/db/schema';
import { badRequest, conflict, notFound } from '@/server/lib/errors';
import { containsPattern, slugify, shortId } from '@/server/lib/util';
import { dateTime } from '@/shared/format';
import { DEFAULT_TIERS, emptyPlan } from '@/shared/floorplan';
import { DEFAULT_REFUND_RULES } from '@/shared/pricing';
import { toDate } from '@/server/validation';
import type { StaffActor } from '@/server/auth/actors';
import { audit } from './audit';
import { createPlan, getPlan, resetCommerce, syncEventTables } from './floorplans';
import { notifyMapChanged } from './realtime';

const DEFAULT_PRICES: Record<string, number> = { standard: 15000, premium: 22500, corner: 25000, endcap: 25000, featured: 40000 };

type EventInput = {
  name: string; city: string; state: string; venueId?: string | null; timezone: string; startsAt: string; endsAt: string; showHours: string;
  loadInAt?: string | null; loadOutAt?: string | null; description: string; bannerKey?: string | null; salesOpenAt?: string | null; salesCloseAt?: string | null;
  maxTablesPerVendor: number; purchaseMode: 'instant' | 'approval'; cancellationPolicy: string; transferPolicy: string;
  refundRules?: { daysBefore: number; percent: number }[]; earlyBirdEndsAt?: string | null; lateStartsAt?: string | null; taxRateBps: number;
};

function eventValues(i: EventInput) {
  const startsAt = new Date(i.startsAt), endsAt = new Date(i.endsAt);
  if (endsAt <= startsAt) throw badRequest('The show must end after it starts.');
  const salesOpenAt = toDate(i.salesOpenAt), salesCloseAt = toDate(i.salesCloseAt);
  if (salesOpenAt && salesCloseAt && salesCloseAt <= salesOpenAt) throw badRequest('Sales must close after they open.');
  return {
    name: i.name.trim(), city: i.city.trim(), state: i.state, venueId: i.venueId ?? null, timezone: i.timezone, startsAt, endsAt, showHours: i.showHours,
    loadInAt: toDate(i.loadInAt), loadOutAt: toDate(i.loadOutAt), description: i.description, bannerKey: i.bannerKey ?? null,
    salesOpenAt, salesCloseAt, maxTablesPerVendor: i.maxTablesPerVendor, purchaseMode: i.purchaseMode,
    cancellationPolicy: i.cancellationPolicy, transferPolicy: i.transferPolicy, refundRules: i.refundRules ?? DEFAULT_REFUND_RULES,
    earlyBirdEndsAt: toDate(i.earlyBirdEndsAt), lateStartsAt: toDate(i.lateStartsAt), taxRateBps: i.taxRateBps,
  };
}

async function uniqueSlug(base: string) {
  let slug = slugify(base);
  for (let i = 0; i < 5; i++) {
    const [hit] = await db.select({ id: events.id }).from(events).where(eq(events.slug, slug));
    if (!hit) return slug;
    slug = `${slugify(base)}-${shortId()}`;
  }
  return `${slugify(base)}-${Date.now()}`;
}

export async function createEvent(actor: StaffActor, input: EventInput & { templatePlanId?: string | null; widthFt: number; lengthFt: number }) {
  const v = eventValues(input);
  const slug = await uniqueSlug(`${v.name} ${v.startsAt.toISOString().slice(0, 10)}`);
  const template = input.templatePlanId ? await getPlan(input.templatePlanId) : null;
  return db.transaction(async (tx) => {
    const [ev] = await tx.insert(events).values({ ...v, slug, createdBy: actor.userId }).returning();
    await tx.insert(eventTiers).values(DEFAULT_TIERS.map((t, i) => ({ eventId: ev.id, key: t.key, name: t.name, color: t.color, priceRegularCents: DEFAULT_PRICES[t.key], priceEarlyCents: Math.round(DEFAULT_PRICES[t.key] * 0.85), priceLateCents: Math.round(DEFAULT_PRICES[t.key] * 1.1), sortOrder: i })));
    const doc = template ? resetCommerce(template.document) : emptyPlan();
    const plan = await createPlan(tx, { name: `${v.name} floor plan`, venueId: v.venueId, eventId: ev.id, widthFt: template?.widthFt ?? input.widthFt, lengthFt: template?.lengthFt ?? input.lengthFt, document: doc, background: template?.background ?? null, updatedBy: actor.userId });
    await tx.update(events).set({ floorPlanId: plan.id }).where(eq(events.id, ev.id));
    await syncEventTables(tx, ev.id, doc);
    await audit(tx, { actor, action: 'event.create', entityType: 'event', entityId: ev.id, summary: `Created event ${v.name}${template ? ` from template ${template.name}` : ''}` });
    return { ...ev, floorPlanId: plan.id };
  });
}

export async function updateEvent(actor: StaffActor, id: string, input: EventInput) {
  const v = eventValues(input);
  const [ev] = await db.update(events).set({ ...v, updatedAt: new Date() }).where(eq(events.id, id)).returning();
  if (!ev) throw notFound('Event');
  await notifyMapChanged(db, id); // sales dates, limits and early-bird cut-offs change what the map shows
  await audit(null, { actor, action: 'event.update', entityType: 'event', entityId: id, summary: `Updated event ${ev.name}` });
  return ev;
}

const TRANSITIONS: Record<EventStatus, EventStatus[]> = {
  draft: ['published', 'sales_open', 'archived'],
  published: ['draft', 'sales_open', 'archived'],
  sales_open: ['published', 'sold_out', 'completed', 'archived'],
  sold_out: ['sales_open', 'completed', 'archived'],
  completed: ['archived'],
  archived: ['draft'],
};

export async function setStatus(actor: StaffActor, id: string, status: EventStatus) {
  const ev = await getEvent(id);
  if (!TRANSITIONS[ev.status].includes(status)) throw badRequest(`An event can't go from ${ev.status.replace('_', ' ')} to ${status.replace('_', ' ')}.`);
  if (status === 'sales_open') {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(eventTables).where(and(eq(eventTables.eventId, id), eq(eventTables.active, true)));
    if (n === 0) throw badRequest('Add at least one sellable table to the floor plan before opening sales.');
  }
  const [u] = await db.update(events).set({ status, updatedAt: new Date() }).where(eq(events.id, id)).returning();
  await notifyMapChanged(db, id);
  await audit(null, { actor, action: 'event.status', entityType: 'event', entityId: id, summary: `${ev.name}: ${ev.status} → ${status}` });
  return u;
}

export async function cloneEvent(actor: StaffActor, id: string, input: { name: string; city: string; state: string; venueId?: string | null; startsAt: string; endsAt: string }) {
  const src = await getEvent(id);
  const shift = new Date(input.startsAt).getTime() - src.startsAt.getTime();
  const sh = (d: Date | null) => (d ? new Date(d.getTime() + shift).toISOString() : null);
  const created = await createEvent(actor, {
    name: input.name, city: input.city, state: input.state, venueId: input.venueId ?? src.venueId, timezone: src.timezone,
    startsAt: input.startsAt, endsAt: input.endsAt, showHours: src.showHours, loadInAt: sh(src.loadInAt), loadOutAt: sh(src.loadOutAt),
    description: src.description, bannerKey: src.bannerKey, salesOpenAt: sh(src.salesOpenAt), salesCloseAt: sh(src.salesCloseAt),
    maxTablesPerVendor: src.maxTablesPerVendor, purchaseMode: src.purchaseMode, cancellationPolicy: src.cancellationPolicy,
    transferPolicy: src.transferPolicy, refundRules: src.refundRules, earlyBirdEndsAt: sh(src.earlyBirdEndsAt), lateStartsAt: sh(src.lateStartsAt),
    taxRateBps: src.taxRateBps, widthFt: 120, lengthFt: 80,
  });
  // Copy pricing, add-ons and the layout (commerce state reset)
  const tiers = await db.select().from(eventTiers).where(eq(eventTiers.eventId, id));
  await db.delete(eventTiers).where(eq(eventTiers.eventId, created.id));
  if (tiers.length) await db.insert(eventTiers).values(tiers.map(({ id: _i, eventId: _e, ...t }) => ({ ...t, eventId: created.id })));
  const addons = await db.select().from(eventAddons).where(eq(eventAddons.eventId, id));
  if (addons.length) await db.insert(eventAddons).values(addons.map(({ id: _i, eventId: _e, ...a }) => ({ ...a, eventId: created.id })));
  if (src.floorPlanId) {
    const plan = await getPlan(src.floorPlanId);
    const doc = resetCommerce(plan.document);
    await db.transaction(async (tx) => {
      await tx.update(floorPlans).set({ document: doc, widthFt: plan.widthFt, lengthFt: plan.lengthFt, background: plan.background, revision: sql`${floorPlans.revision} + 1` }).where(eq(floorPlans.id, created.floorPlanId));
      await syncEventTables(tx, created.id, doc);
    });
  }
  await audit(null, { actor, action: 'event.clone', entityType: 'event', entityId: created.id, summary: `Cloned ${src.name} → ${input.name}` });
  return created;
}

export async function getEvent(id: string) {
  const [ev] = await db.select().from(events).where(eq(events.id, id));
  if (!ev) throw notFound('Event');
  return ev;
}

export async function getEventBySlug(slug: string, opts: { includeUnpublished?: boolean } = {}) {
  const [row] = await db.select({ event: events, venue: venues }).from(events).leftJoin(venues, eq(venues.id, events.venueId)).where(eq(events.slug, slug));
  if (!row) throw notFound('Event');
  if (!opts.includeUnpublished && ['draft', 'archived'].includes(row.event.status)) throw notFound('Event');
  return row;
}

export const PUBLIC_STATUSES: EventStatus[] = ['published', 'sales_open', 'sold_out', 'completed'];

export async function listPublicEvents(f: { q?: string; state?: string; from?: Date; to?: Date; limit?: number } = {}) {
  const conds = [inArray(events.status, PUBLIC_STATUSES), gte(events.endsAt, f.from ?? new Date(Date.now() - 86_400_000))];
  if (f.to) conds.push(sql`${events.startsAt} <= ${f.to}`);
  if (f.state) conds.push(eq(events.state, f.state.toUpperCase()));
  if (f.q) conds.push(or(ilike(events.name, containsPattern(f.q)), ilike(events.city, containsPattern(f.q)))!);
  return db.select({
    id: events.id, slug: events.slug, name: events.name, city: events.city, state: events.state, startsAt: events.startsAt, endsAt: events.endsAt,
    timezone: events.timezone, status: events.status, bannerKey: events.bannerKey, venueName: venues.name,
    totalTables: sql<number>`(select count(*)::int from event_tables t where t.event_id = ${events.id} and t.active and t.staff_status = 'available')`,
    soldTables: sql<number>`(select count(*)::int from reservations r where r.event_id = ${events.id} and r.status in ('pending','active'))`,
    // "From" price for the current pricing phase (was always the early-bird price, even after early-bird ended).
    fromPriceCents: sql<number | null>`(select min(case
        when ${events.earlyBirdEndsAt} > now() and et.price_early_cents is not null then et.price_early_cents
        when ${events.lateStartsAt} <= now() and et.price_late_cents is not null then et.price_late_cents
        else et.price_regular_cents end) from event_tiers et where et.event_id = ${events.id})`,
  }).from(events).leftJoin(venues, eq(venues.id, events.venueId)).where(and(...conds)).orderBy(asc(events.startsAt)).limit(f.limit ?? 60);
}

export async function listStaffEvents(f: { q?: string; status?: string } = {}) {
  const conds = [];
  if (f.status && f.status !== 'all') conds.push(eq(events.status, f.status as EventStatus));
  else conds.push(ne(events.status, 'archived'));
  if (f.q) conds.push(or(ilike(events.name, containsPattern(f.q)), ilike(events.city, containsPattern(f.q)))!);
  return db.select({
    id: events.id, slug: events.slug, name: events.name, city: events.city, state: events.state, startsAt: events.startsAt, endsAt: events.endsAt, status: events.status,
    timezone: events.timezone, floorPlanId: events.floorPlanId,
    totalTables: sql<number>`(select count(*)::int from event_tables t where t.event_id = ${events.id} and t.active)`,
    soldTables: sql<number>`(select count(*)::int from reservations r where r.event_id = ${events.id} and r.status in ('pending','active'))`,
    revenueCents: sql<number>`(select coalesce(sum(o.total_cents - o.refunded_cents),0)::int from orders o where o.event_id = ${events.id} and o.status in ('paid','partially_refunded'))`,
  }).from(events).where(and(...conds)).orderBy(asc(events.startsAt));
}

export function salesState(ev: { status: EventStatus; salesOpenAt: Date | null; salesCloseAt: Date | null; timezone?: string }, now = new Date()): { open: boolean; reason: string } {
  // Vendors plan around the opening date, so say when it is (in the show's time zone) whenever it's still ahead.
  const opensLater = ev.salesOpenAt && now < ev.salesOpenAt ? `Table sales open ${dateTime(ev.salesOpenAt, ev.timezone ?? 'America/Chicago')}.` : null;
  if (ev.status === 'sold_out') return { open: false, reason: 'This show is sold out. Join the waitlist to hear when a table opens.' };
  if (ev.status !== 'sales_open') return { open: false, reason: opensLater ?? 'Table sales are not open yet.' };
  if (opensLater) return { open: false, reason: opensLater };
  if (ev.salesCloseAt && now > ev.salesCloseAt) return { open: false, reason: 'Table sales have closed for this show.' };
  return { open: true, reason: '' };
}

/* Tiers & add-ons */
export const listTiers = (eventId: string) => db.select().from(eventTiers).where(eq(eventTiers.eventId, eventId)).orderBy(asc(eventTiers.sortOrder));

export async function saveTiers(actor: StaffActor, eventId: string, tiers: { key: string; name: string; color: string; priceEarlyCents: number | null; priceRegularCents: number; priceLateCents: number | null }[]) {
  if (new Set(tiers.map((t) => t.key)).size !== tiers.length) throw badRequest('Each tier needs a unique key.');
  const used = await db.selectDistinct({ k: eventTables.tierKey }).from(eventTables).where(and(eq(eventTables.eventId, eventId), eq(eventTables.active, true)));
  const missing = used.map((u) => u.k).filter((k) => !tiers.some((t) => t.key === k));
  if (missing.length) throw conflict(`Tables on the floor plan still use tier ${missing.join(', ')}. Reassign them first.`);
  await db.transaction(async (tx) => {
    await tx.delete(eventTiers).where(eq(eventTiers.eventId, eventId));
    if (tiers.length) await tx.insert(eventTiers).values(tiers.map((t, i) => ({ ...t, eventId, sortOrder: i })));
    await notifyMapChanged(tx, eventId); // tier prices are shown on the map
    await audit(tx, { actor, action: 'event.tiers', entityType: 'event', entityId: eventId, summary: `Updated pricing tiers (${tiers.map((t) => `${t.name} ${t.priceRegularCents / 100}`).join(', ')})` });
  });
  return listTiers(eventId);
}

export const listAddons = (eventId: string, activeOnly = false) =>
  db.select().from(eventAddons).where(activeOnly ? and(eq(eventAddons.eventId, eventId), eq(eventAddons.active, true)) : eq(eventAddons.eventId, eventId)).orderBy(asc(eventAddons.name));

export async function upsertAddon(actor: StaffActor, eventId: string, addonId: string | null, a: { name: string; description: string; priceCents: number; maxPerOrder: number; active: boolean }) {
  const row = addonId
    ? (await db.update(eventAddons).set(a).where(and(eq(eventAddons.id, addonId), eq(eventAddons.eventId, eventId))).returning())[0]
    : (await db.insert(eventAddons).values({ ...a, eventId }).returning())[0];
  if (!row) throw notFound('Add-on');
  await audit(null, { actor, action: 'event.addon', entityType: 'event', entityId: eventId, summary: `${addonId ? 'Updated' : 'Added'} add-on ${a.name}` });
  return row;
}

/* Venues */
export const listVenues = () => db.select().from(venues).orderBy(asc(venues.name));
export async function getVenue(id: string) { const [v] = await db.select().from(venues).where(eq(venues.id, id)); if (!v) throw notFound('Venue'); return v; }
export async function saveVenue(actor: StaffActor, id: string | null, v: { name: string; address: string; city: string; state: string; zip: string; mapUrl?: string | null; loadInInstructions: string; parking: string }) {
  const row = id
    ? (await db.update(venues).set({ ...v, mapUrl: v.mapUrl ?? null, updatedAt: new Date() }).where(eq(venues.id, id)).returning())[0]
    : (await db.insert(venues).values({ ...v, mapUrl: v.mapUrl ?? null }).returning())[0];
  if (!row) throw notFound('Venue');
  await audit(null, { actor, action: id ? 'venue.update' : 'venue.create', entityType: 'venue', entityId: row.id, summary: `${id ? 'Updated' : 'Added'} venue ${v.name}` });
  return row;
}
export const recentEvents = () => db.select().from(events).orderBy(desc(events.startsAt)).limit(100);
