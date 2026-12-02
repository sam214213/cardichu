import { and, asc, eq, gt, inArray, lt, ne, sql } from 'drizzle-orm';
import { db, type Executor } from '@/server/db/client';
import { eventTables, events, reservations, tableHolds, vendorApplications, vendors, floorPlans } from '@/server/db/schema';
import { badRequest, conflict, forbidden, notFound } from '@/server/lib/errors';
import { pricePhase, resolveTablePrice, type TierPrice } from '@/shared/pricing';
import { requireVendor } from '@/server/auth/rbac';
import type { VendorActor } from '@/server/auth/actors';
import { listTiers, salesState } from './events';
import { fileUrl } from './files';
import { notifyMapChanged } from './realtime';

export const HOLD_MINUTES = 10;

export type PublicTableStatus = 'available' | 'on_hold' | 'sold' | 'reserved' | 'blocked' | 'not_for_sale';

export interface MapTable {
  id: string; unitKey: string; label: string; tierKey: string; tierName: string; tierColor: string;
  widthFt: number; depthFt: number; chairs: number; inclusions: string[];
  priceCents: number; priceSource: string;
  status: PublicTableStatus; mine: 'held' | 'booked' | null; holdExpiresAt: string | null;
  vendor: { name: string; slug: string; logoUrl: string | null } | null;
}

/** Computed table state for one event. viewer decides what is revealed: vendors see their own holds; guests see vendor names on sold tables. */
export async function mapState(eventId: string, viewer: { kind: 'guest' } | { kind: 'vendor'; vendorId: string | null } | { kind: 'staff' }, x: Executor = db) {
  const [ev] = await x.select().from(events).where(eq(events.id, eventId));
  if (!ev) throw notFound('Event');
  const [plan] = ev.floorPlanId ? await x.select().from(floorPlans).where(eq(floorPlans.id, ev.floorPlanId)) : [];
  const tiers = await listTiers(eventId);
  const tierMap = new Map<string, TierPrice>(tiers.map((t) => [t.key, t]));
  const phase = pricePhase(ev);
  const tables = await x.select().from(eventTables).where(and(eq(eventTables.eventId, eventId), eq(eventTables.active, true))).orderBy(asc(eventTables.label));
  const live = await x.select({ tableId: reservations.eventTableId, vendorId: reservations.vendorId, status: reservations.status, name: vendors.businessName, slug: vendors.slug, logoKey: vendors.logoKey })
    .from(reservations).innerJoin(vendors, eq(vendors.id, reservations.vendorId))
    .where(and(eq(reservations.eventId, eventId), inArray(reservations.status, ['pending', 'active'])));
  const holds = await x.select().from(tableHolds).where(and(eq(tableHolds.eventId, eventId), gt(tableHolds.expiresAt, new Date())));
  const liveBy = new Map(live.map((r) => [r.tableId, r]));
  const holdBy = new Map(holds.map((h) => [h.eventTableId, h]));
  const myVendor = viewer.kind === 'vendor' ? viewer.vendorId : null;

  const out: MapTable[] = tables.map((t) => {
    const tier = tierMap.get(t.tierKey);
    const price = resolveTablePrice(t, tier, phase);
    const r = liveBy.get(t.id), h = holdBy.get(t.id);
    let status: PublicTableStatus = t.staffStatus === 'available' ? 'available' : t.staffStatus;
    let mine: MapTable['mine'] = null;
    if (r) { status = 'sold'; if (myVendor && r.vendorId === myVendor) mine = 'booked'; }
    else if (h) { status = 'on_hold'; if (myVendor && h.vendorId === myVendor) mine = 'held'; }
    const revealVendor = !!r && r.status === 'active'; // booked vendor names are public on the show map
    return {
      id: t.id, unitKey: t.unitKey, label: t.label, tierKey: t.tierKey, tierName: tier?.name ?? t.tierKey, tierColor: tier?.color ?? '#5B6378',
      widthFt: t.widthFt, depthFt: t.depthFt, chairs: t.chairs, inclusions: t.inclusions,
      priceCents: price.cents, priceSource: price.source, status, mine,
      holdExpiresAt: mine === 'held' && h ? h.expiresAt.toISOString() : null,
      vendor: revealVendor && r ? { name: r.name, slug: r.slug, logoUrl: fileUrl(r.logoKey) } : null,
    };
  });
  const counts = out.reduce((acc, t) => { acc[t.status] = (acc[t.status] ?? 0) + 1; return acc; }, {} as Record<string, number>);
  // Time-based changes send no database signal, so tell the client when to look again: the next hold
  // expiry (anyone's; only the time is shared) or the sales window opening or closing.
  const now = Date.now();
  const upcoming = [...holds.map((h) => h.expiresAt), ev.salesOpenAt, ev.salesCloseAt].filter((d): d is Date => !!d && d.getTime() > now).map((d) => d.getTime());
  const nextChangeAt = upcoming.length ? new Date(Math.min(...upcoming)).toISOString() : null;
  return { event: ev, plan: plan ? { id: plan.id, widthFt: plan.widthFt, lengthFt: plan.lengthFt, document: plan.document, background: plan.background, revision: plan.revision } : null, tables: out, tiers, phase, counts, sales: salesState(ev), serverTime: new Date().toISOString(), nextChangeAt };
}

async function assertCanBuy(actor: VendorActor, ev: typeof events.$inferSelect, x: Executor) {
  const vendorId = requireVendor(actor, { owner: true });
  if (!actor.emailVerified) throw forbidden('Confirm your email address before booking a table. Check your inbox for the link.');
  const [v] = await x.select().from(vendors).where(eq(vendors.id, vendorId));
  if (!v || v.status !== 'active') throw forbidden('This vendor account is not able to book tables. Contact Cardichu staff.');
  const s = salesState(ev);
  if (!s.open) throw badRequest(s.reason);
  if (ev.purchaseMode === 'approval') {
    const [app] = await x.select().from(vendorApplications).where(and(eq(vendorApplications.eventId, ev.id), eq(vendorApplications.vendorId, vendorId)));
    if (app?.status !== 'approved') throw forbidden('This show requires an approved application before you can book.');
  }
  return vendorId;
}

/** Place 10-minute holds. Rows are locked (FOR UPDATE, stable order) so two vendors can never hold or buy the same table. */
export async function holdTables(actor: VendorActor, eventId: string, tableIds: string[]) {
  const ids = [...new Set(tableIds)];
  if (!ids.length) throw badRequest('Select at least one table.');
  return db.transaction(async (tx) => {
    const [ev] = await tx.select().from(events).where(eq(events.id, eventId));
    if (!ev) throw notFound('Event');
    const vendorId = await assertCanBuy(actor, ev, tx);
    const locked = await tx.select().from(eventTables).where(and(eq(eventTables.eventId, eventId), inArray(eventTables.id, ids))).orderBy(asc(eventTables.id)).for('update');
    if (locked.length !== ids.length) throw notFound('Table');
    const unavailable: string[] = [];
    for (const t of locked) if (!t.active || t.staffStatus !== 'available') unavailable.push(t.label);
    const live = await tx.select({ id: reservations.eventTableId }).from(reservations).where(and(inArray(reservations.eventTableId, ids), inArray(reservations.status, ['pending', 'active'])));
    const othersHolds = await tx.select({ id: tableHolds.eventTableId }).from(tableHolds).where(and(inArray(tableHolds.eventTableId, ids), gt(tableHolds.expiresAt, new Date()), ne(tableHolds.vendorId, vendorId)));
    const taken = new Set([...live, ...othersHolds].map((r) => r.id));
    for (const t of locked) if (taken.has(t.id)) unavailable.push(t.label);
    if (unavailable.length) throw conflict(`${[...new Set(unavailable)].join(', ')} ${unavailable.length > 1 ? 'are' : 'is'} no longer available. Pick another table.`, { labels: [...new Set(unavailable)] });

    const mine = await tx.select().from(tableHolds).where(and(eq(tableHolds.vendorId, vendorId), eq(tableHolds.eventId, eventId), gt(tableHolds.expiresAt, new Date())));
    const mineIds = new Set(mine.map((h) => h.eventTableId));
    const [{ n: booked }] = await tx.select({ n: sql<number>`count(*)::int` }).from(reservations).where(and(eq(reservations.vendorId, vendorId), eq(reservations.eventId, eventId), inArray(reservations.status, ['pending', 'active'])));
    const fresh = ids.filter((i) => !mineIds.has(i));
    if (booked + mineIds.size + fresh.length > ev.maxTablesPerVendor) throw badRequest(`This show allows ${ev.maxTablesPerVendor} tables per vendor. You have ${booked} booked and ${mineIds.size} on hold.`);

    await tx.delete(tableHolds).where(and(eq(tableHolds.vendorId, vendorId), eq(tableHolds.eventId, eventId), lt(tableHolds.expiresAt, new Date())));
    const expiresAt = new Date(Date.now() + HOLD_MINUTES * 60_000);
    if (fresh.length) await tx.insert(tableHolds).values(fresh.map((eventTableId) => ({ eventTableId, eventId, vendorId, expiresAt })));
    if (fresh.length) await notifyMapChanged(tx, eventId);
    return getCart(vendorId, eventId, tx);
  });
}

export async function releaseHolds(actor: VendorActor, eventId: string, tableIds?: string[]) {
  const vendorId = requireVendor(actor);
  const conds = [eq(tableHolds.vendorId, vendorId), eq(tableHolds.eventId, eventId)];
  if (tableIds?.length) conds.push(inArray(tableHolds.eventTableId, tableIds));
  const gone = await db.delete(tableHolds).where(and(...conds)).returning({ id: tableHolds.id });
  if (gone.length) await notifyMapChanged(db, eventId);
  return getCart(vendorId, eventId);
}

export async function getCart(vendorId: string, eventId: string, x: Executor = db) {
  const rows = await x.select({ hold: tableHolds, table: eventTables }).from(tableHolds)
    .innerJoin(eventTables, eq(eventTables.id, tableHolds.eventTableId))
    .where(and(eq(tableHolds.vendorId, vendorId), eq(tableHolds.eventId, eventId), gt(tableHolds.expiresAt, new Date())))
    .orderBy(asc(eventTables.label));
  const expiresAt = rows.length ? new Date(Math.min(...rows.map((r) => r.hold.expiresAt.getTime()))).toISOString() : null;
  return { tables: rows.map((r) => ({ holdId: r.hold.id, tableId: r.table.id, label: r.table.label, tierKey: r.table.tierKey })), expiresAt };
}

/** Expired holds are ignored everywhere; rows are kept 48h so abandoned-hold automations can see them. */
export async function purgeExpiredHolds() {
  const res = await db.delete(tableHolds).where(lt(tableHolds.expiresAt, new Date(Date.now() - 2 * 86_400_000))).returning({ id: tableHolds.id });
  return res.length;
}
