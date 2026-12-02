import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm';
import { db, type Executor } from '@/server/db/client';
import { eventAddons, eventTables, events, orderItems, orders, reservations, tableHolds, vendors, users, type OrderStatus } from '@/server/db/schema';
import { AppError, badRequest, conflict, forbidden, notFound } from '@/server/lib/errors';
import { appUrl, orderNumber } from '@/server/lib/util';
import { payments } from '@/server/adapters/payments';
import { sendEmail } from '@/server/adapters/email';
import { pricePhase, resolveTablePrice, type PricePhase } from '@/shared/pricing';
import { money, dateTime } from '@/shared/format';
import { requireVendor } from '@/server/auth/rbac';
import type { StaffActor, VendorActor } from '@/server/auth/actors';
import { listTiers, salesState } from './events';
import { evaluatePromo, findPromo, redeem, reverseRedemption, vendorPromoContext, type QuoteLine } from './promos';
import { postCredit } from './credits';
import { issuePass } from './passes';
import { templates } from './email-templates';
import { audit } from './audit';
import { notifyMapChanged } from './realtime';

export interface AddonSel { addonId: string; quantity: number }
export interface Quote {
  lines: (QuoteLine & { discountCents: number })[];
  subtotalCents: number; discountCents: number; taxCents: number; totalCents: number; creditAppliedCents: number; amountDueCents: number;
  promo: { code: string; ok: boolean; message: string; promoId?: string } | null;
  phase: PricePhase; creditBalanceCents: number; holdExpiresAt: string | null;
}

async function buildQuote(x: Executor, vendorId: string, eventId: string, tableIds: string[], addonSel: AddonSel[], promoCode: string | null | undefined, useCredit: boolean, opts: { now?: Date } = {}): Promise<Quote> {
  const [ev] = await x.select().from(events).where(eq(events.id, eventId));
  if (!ev) throw notFound('Event');
  const phase = pricePhase(ev, opts.now);
  const tiers = new Map((await listTiers(eventId)).map((t) => [t.key, t]));
  const tables = tableIds.length ? await x.select().from(eventTables).where(and(eq(eventTables.eventId, eventId), inArray(eventTables.id, tableIds))).orderBy(asc(eventTables.label)) : [];
  const lines: QuoteLine[] = tables.map((t) => {
    const p = resolveTablePrice(t, tiers.get(t.tierKey), phase);
    return { key: `t:${t.id}`, kind: 'table', refId: t.id, tierKey: t.tierKey, description: `Table ${t.label} · ${tiers.get(t.tierKey)?.name ?? t.tierKey}${p.source === 'early' ? ' (early bird)' : p.source === 'late' ? ' (late)' : ''}`, unitPriceCents: p.cents, quantity: 1, totalCents: p.cents };
  });
  const wanted = addonSel.filter((a) => a.quantity > 0);
  if (wanted.length) {
    const addons = await x.select().from(eventAddons).where(and(eq(eventAddons.eventId, eventId), inArray(eventAddons.id, wanted.map((w) => w.addonId)), eq(eventAddons.active, true)));
    for (const w of wanted) {
      const a = addons.find((r) => r.id === w.addonId);
      if (!a) throw badRequest('One of the add-ons is no longer offered.');
      if (w.quantity > a.maxPerOrder) throw badRequest(`You can add at most ${a.maxPerOrder} × ${a.name}.`);
      lines.push({ key: `a:${a.id}`, kind: 'addon', refId: a.id, description: a.name, unitPriceCents: a.priceCents, quantity: w.quantity, totalCents: a.priceCents * w.quantity });
    }
  }
  const subtotal = lines.reduce((s, l) => s + l.totalCents, 0);
  let discount = 0, perLine: Record<string, number> = {}, promo: Quote['promo'] = null;
  if (promoCode?.trim()) {
    const p = await findPromo(promoCode, x);
    if (!p) promo = { code: promoCode.toUpperCase(), ok: false, message: "We couldn't find that code." };
    else {
      const ctx = await vendorPromoContext(vendorId, p.id, x);
      const r = evaluatePromo(p, { vendorId, eventId, lines, phase, ...ctx, now: opts.now });
      if (r.ok) { discount = r.discountCents; perLine = r.perLine; promo = { code: p.code, ok: true, message: r.summary, promoId: p.id }; }
      else promo = { code: p.code, ok: false, message: r.reason };
    }
  }
  const taxable = subtotal - discount;
  const tax = Math.round((taxable * ev.taxRateBps) / 10_000);
  const total = taxable + tax;
  const [v] = await x.select({ credit: vendors.creditBalanceCents }).from(vendors).where(eq(vendors.id, vendorId));
  const creditApplied = useCredit ? Math.min(v?.credit ?? 0, total) : 0;
  return {
    lines: lines.map((l) => ({ ...l, discountCents: perLine[l.key] ?? 0 })),
    subtotalCents: subtotal, discountCents: discount, taxCents: tax, totalCents: total, creditAppliedCents: creditApplied, amountDueCents: total - creditApplied,
    promo, phase, creditBalanceCents: v?.credit ?? 0, holdExpiresAt: null,
  };
}

async function activeHolds(x: Executor, vendorId: string, eventId: string, lock = false) {
  const q = x.select().from(tableHolds).where(and(eq(tableHolds.vendorId, vendorId), eq(tableHolds.eventId, eventId), gt(tableHolds.expiresAt, new Date())));
  return lock ? q.for('update') : q;
}

export async function quoteForCart(actor: VendorActor, eventId: string, input: { addons: AddonSel[]; promoCode?: string | null; useCredit?: boolean }) {
  const vendorId = requireVendor(actor);
  const holds = await activeHolds(db, vendorId, eventId);
  const q = await buildQuote(db, vendorId, eventId, holds.map((h) => h.eventTableId), input.addons, input.promoCode, !!input.useCredit);
  q.holdExpiresAt = holds.length ? new Date(Math.min(...holds.map((h) => h.expiresAt.getTime()))).toISOString() : null;
  return q;
}

export async function placeOrder(actor: VendorActor, eventId: string, input: { addons: AddonSel[]; promoCode?: string | null; useCredit?: boolean; acceptTerms: boolean; paymentSourceToken?: string }) {
  const vendorId = requireVendor(actor, { owner: true });
  if (!input.acceptTerms) throw badRequest('Accept the cancellation and transfer policy to continue.');

  // Phase A — reserve: convert holds to pending reservations atomically (the unique index guards double sales).
  const pending = await db.transaction(async (tx) => {
    const [ev] = await tx.select().from(events).where(eq(events.id, eventId));
    if (!ev) throw notFound('Event');
    const s = salesState(ev);
    if (!s.open) throw badRequest(s.reason);
    const holds = await activeHolds(tx, vendorId, eventId, true);
    if (!holds.length) {
      // A double-click, or a retry after a slow response, lands here because the first request already turned the
      // holds into an order. Point the vendor at that order rather than claiming the hold expired.
      const [recent] = await tx.select({ id: orders.id, number: orders.number, status: orders.status }).from(orders)
        .where(and(eq(orders.vendorId, vendorId), eq(orders.eventId, eventId), eq(orders.source, 'online'), inArray(orders.status, ['pending', 'paid']), gt(orders.createdAt, new Date(Date.now() - 5 * 60_000))))
        .orderBy(desc(orders.createdAt)).limit(1);
      if (recent) throw conflict(`This booking was already submitted as order ${recent.number}${recent.status === 'pending' ? ' and is still processing' : ''}. Check your dashboard.`, { orderId: recent.id, orderNumber: recent.number, duplicate: true });
      throw conflict('Your table hold expired. Select your tables again.');
    }
    const tableIds = holds.map((h) => h.eventTableId);
    await tx.select({ id: eventTables.id }).from(eventTables).where(inArray(eventTables.id, tableIds)).orderBy(asc(eventTables.id)).for('update');
    const q = await buildQuote(tx, vendorId, eventId, tableIds, input.addons, input.promoCode, !!input.useCredit);
    if (q.promo && !q.promo.ok) throw badRequest(q.promo.message);
    const terms = [ev.cancellationPolicy, ev.transferPolicy].filter(Boolean).join('\n\n') || 'Standard Cardichu vendor terms.';
    const [order] = await tx.insert(orders).values({
      number: orderNumber(), vendorId, eventId, status: 'pending', subtotalCents: q.subtotalCents, discountCents: q.discountCents, taxCents: q.taxCents,
      totalCents: q.totalCents, creditAppliedCents: q.creditAppliedCents, amountDueCents: q.amountDueCents, promoCodeId: q.promo?.promoId ?? null,
      termsAcceptedAt: new Date(), termsSnapshot: terms, paymentProvider: payments().name, paymentMethod: q.amountDueCents === 0 ? (q.creditAppliedCents ? 'credit' : 'none') : 'card',
      source: 'online', createdBy: actor.userId,
    }).returning();
    await tx.insert(orderItems).values(q.lines.map((l) => ({
      orderId: order.id, kind: l.kind, eventTableId: l.kind === 'table' ? l.refId : null, addonId: l.kind === 'addon' ? l.refId : null,
      description: l.description, unitPriceCents: l.unitPriceCents, quantity: l.quantity, discountCents: l.discountCents, totalCents: l.totalCents - l.discountCents,
    })));
    for (const l of q.lines.filter((x) => x.kind === 'table')) {
      await tx.insert(reservations).values({ orderId: order.id, vendorId, eventId, eventTableId: l.refId, status: 'pending', amountPaidCents: l.totalCents - l.discountCents });
    }
    if (q.promo?.promoId) await redeem(tx, q.promo.promoId, vendorId, order.id, q.discountCents);
    if (q.creditAppliedCents) await postCredit(tx, { vendorId, amountCents: -q.creditAppliedCents, reason: `Applied to order ${order.number}`, refType: 'order', refId: order.id, createdBy: actor.userId });
    await tx.delete(tableHolds).where(and(eq(tableHolds.vendorId, vendorId), eq(tableHolds.eventId, eventId)));
    await notifyMapChanged(tx, eventId);
    return order;
  });

  // Phase B — charge outside any transaction (idempotent on the order id).
  const pay = pending.amountDueCents > 0
    ? await payments().charge({ amountCents: pending.amountDueCents, idempotencyKey: pending.id, description: `Cardichu ${pending.number}`, sourceToken: input.paymentSourceToken })
    : { ok: true as const, ref: 'no_charge' };

  // Phase C — finalise.
  if (!pay.ok) {
    await db.transaction(async (tx) => {
      await tx.update(orders).set({ status: 'failed', notes: pay.error }).where(eq(orders.id, pending.id));
      await tx.update(reservations).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(reservations.orderId, pending.id));
      await notifyMapChanged(tx, eventId);
      await reverseRedemption(tx, pending.id, 'payment_failed');
      if (pending.creditAppliedCents) await postCredit(tx, { vendorId, amountCents: pending.creditAppliedCents, reason: `Returned: payment failed on ${pending.number}`, refType: 'order', refId: pending.id });
      await audit(tx, { actor, action: 'order.payment_failed', entityType: 'order', entityId: pending.id, summary: `Payment failed for ${pending.number}: ${pay.error}` });
    });
    const [ev] = await db.select().from(events).where(eq(events.id, eventId));
    await sendEmail({ to: actor.email, toName: actor.name, ...templates.paymentFailed({ event: ev.name, reason: pay.error, url: appUrl(`/vendor/book/${ev.slug}`) }), stream: 'transactional', templateKey: 'payment_failed' });
    throw new AppError(402, 'payment_failed', `Payment failed: ${pay.error}. Your tables were released.`);
  }
  await finalizePaid(pending.id, pay.ref, actor);
  return getOrderDetail(pending.id);
}

async function finalizePaid(orderId: string, paymentRef: string, actor: VendorActor | StaffActor | null) {
  await db.transaction(async (tx) => {
    const [o] = await tx.update(orders).set({ status: 'paid', paymentRef, paidAt: new Date() }).where(eq(orders.id, orderId)).returning();
    const res = await tx.update(reservations).set({ status: 'active' }).where(and(eq(reservations.orderId, orderId), eq(reservations.status, 'pending'))).returning();
    for (const r of res) await issuePass(tx, r.id);
    await notifyMapChanged(tx, o.eventId); // paid tables now show the vendor's name on the public map
    await audit(tx, { actor, action: 'order.paid', entityType: 'order', entityId: orderId, summary: `${o.number} paid (${money(o.totalCents)}) via ${o.paymentProvider}` });
  });
  await sendConfirmation(orderId);
}

export async function sendConfirmation(orderId: string) {
  const d = await getOrderDetail(orderId);
  const [owner] = await db.select().from(users).where(eq(users.email, d.vendor.contactEmail));
  await sendEmail({
    to: d.vendor.contactEmail, toName: owner?.name ?? d.vendor.businessName, stream: 'transactional', templateKey: 'order_confirmation',
    ...templates.orderConfirmation({
      name: owner?.name ?? d.vendor.businessName, event: d.event.name, orderNumber: d.order.number,
      tables: d.reservations.filter((r) => r.status === 'active').map((r) => r.label).join(', ') || '—', total: money(d.order.totalCents),
      loadIn: d.event.loadInAt ? dateTime(d.event.loadInAt, d.event.timezone) : 'see event page', url: appUrl(`/vendor/orders/${orderId}`),
      simulated: d.order.paymentProvider === 'dev' && d.order.paymentMethod === 'card',
    }),
  });
}

/** Staff-side manual orders: phone sales, comps, cash or check marked as paid outside the payment processor. */
export async function createManualOrder(actor: StaffActor, input: { vendorId: string; eventId: string; tableIds: string[]; method: 'cash' | 'check' | 'comp' | 'phone'; priceOverrides?: Record<string, number>; note: string }) {
  if (!input.tableIds.length) throw badRequest('Pick at least one table.');
  const orderId = await db.transaction(async (tx) => {
    const [ev] = await tx.select().from(events).where(eq(events.id, input.eventId));
    if (!ev) throw notFound('Event');
    const [v] = await tx.select().from(vendors).where(eq(vendors.id, input.vendorId));
    if (!v) throw notFound('Vendor');
    if (v.status === 'banned') throw forbidden('This vendor is banned.');
    const locked = await tx.select().from(eventTables).where(and(eq(eventTables.eventId, input.eventId), inArray(eventTables.id, input.tableIds))).orderBy(asc(eventTables.id)).for('update');
    if (locked.length !== input.tableIds.length) throw notFound('Table');
    const bad = locked.filter((t) => !t.active || ['blocked', 'not_for_sale'].includes(t.staffStatus));
    if (bad.length) throw conflict(`${bad.map((b) => b.label).join(', ')} can't be assigned (blocked or not for sale).`);
    const live = await tx.select({ id: reservations.eventTableId }).from(reservations).where(and(inArray(reservations.eventTableId, input.tableIds), inArray(reservations.status, ['pending', 'active'])));
    const held = await tx.select({ id: tableHolds.eventTableId }).from(tableHolds).where(and(inArray(tableHolds.eventTableId, input.tableIds), gt(tableHolds.expiresAt, new Date())));
    const taken = locked.filter((t) => [...live, ...held].some((r) => r.id === t.id));
    if (taken.length) throw conflict(`${taken.map((t) => t.label).join(', ')} ${taken.length > 1 ? 'are' : 'is'} already sold or on hold.`);
    const q = await buildQuote(tx, input.vendorId, input.eventId, input.tableIds, [], null, false);
    const lines = q.lines.map((l) => {
      const override = input.priceOverrides?.[l.refId];
      const unit = input.method === 'comp' ? 0 : override ?? l.unitPriceCents;
      return { ...l, unitPriceCents: unit, totalCents: unit };
    });
    const subtotal = lines.reduce((s, l) => s + l.totalCents, 0);
    const tax = Math.round((subtotal * ev.taxRateBps) / 10_000);
    const [o] = await tx.insert(orders).values({
      number: orderNumber(), vendorId: input.vendorId, eventId: input.eventId, status: 'paid', subtotalCents: subtotal, taxCents: tax, totalCents: subtotal + tax, amountDueCents: 0,
      paymentProvider: 'offline', paymentMethod: input.method, source: 'staff', notes: input.note, createdBy: actor.userId, paidAt: new Date(), termsSnapshot: 'Staff-entered order', termsAcceptedAt: null,
    }).returning();
    await tx.insert(orderItems).values(lines.map((l) => ({ orderId: o.id, kind: 'table' as const, eventTableId: l.refId, description: l.description, unitPriceCents: l.unitPriceCents, quantity: 1, totalCents: l.totalCents })));
    for (const l of lines) {
      const [r] = await tx.insert(reservations).values({ orderId: o.id, vendorId: input.vendorId, eventId: input.eventId, eventTableId: l.refId, status: 'active', amountPaidCents: l.totalCents }).returning();
      await issuePass(tx, r.id);
    }
    await notifyMapChanged(tx, input.eventId);
    await audit(tx, { actor, action: 'order.manual', entityType: 'order', entityId: o.id, summary: `Manual ${input.method} order ${o.number}: ${locked.map((t) => t.label).join(', ')} → ${v.businessName}` });
    return o.id;
  });
  await sendConfirmation(orderId);
  return getOrderDetail(orderId);
}

export async function getOrderDetail(orderId: string, x: Executor = db) {
  const [row] = await x.select({ order: orders, event: events, vendor: vendors }).from(orders).innerJoin(events, eq(events.id, orders.eventId)).innerJoin(vendors, eq(vendors.id, orders.vendorId)).where(eq(orders.id, orderId));
  if (!row) throw notFound('Order');
  const items = await x.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  const res = await x.select({ r: reservations, label: eventTables.label, tierKey: eventTables.tierKey, eventName: events.name, eventSlug: events.slug })
    .from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(events, eq(events.id, reservations.eventId))
    .where(eq(reservations.orderId, orderId)).orderBy(asc(eventTables.label));
  return { ...row, items, reservations: res.map((r) => ({ ...r.r, label: r.label, tierKey: r.tierKey, eventName: r.eventName, eventSlug: r.eventSlug })) };
}

export function assertVendorOwnsOrder(actor: VendorActor, order: { vendorId: string }) {
  const vendorId = requireVendor(actor, { permission: 'viewReservations' });
  if (order.vendorId !== vendorId) throw notFound('Order'); // never reveal another vendor's order exists
}

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = { pending: 'Pending', paid: 'Paid', partially_refunded: 'Partly refunded', refunded: 'Refunded', cancelled: 'Cancelled', failed: 'Payment failed' };
