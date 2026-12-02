import { and, desc, eq, gt, inArray, ne, sql } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { eventTables, events, orderItems, orders, refunds, reservations, tableHolds, transfers, vendorRequests, vendors, waitlistEntries } from '@/server/db/schema';
import { badRequest, conflict, notFound } from '@/server/lib/errors';
import { appUrl, orderNumber } from '@/server/lib/util';
import { payments } from '@/server/adapters/payments';
import { sendEmail } from '@/server/adapters/email';
import { money } from '@/shared/format';
import { pricePhase, resolveTablePrice, suggestedRefundPercent } from '@/shared/pricing';
import { requireVendor } from '@/server/auth/rbac';
import type { StaffActor, VendorActor } from '@/server/auth/actors';
import { listTiers } from './events';
import { postCredit } from './credits';
import { issuePass, voidPasses } from './passes';
import { reverseRedemption } from './promos';
import { templates } from './email-templates';
import { audit } from './audit';
import { notifyMapChanged } from './realtime';

/* ───────────── Refunds ───────────── */

export async function suggestRefund(orderId: string, reservationIds: string[]) {
  const [o] = await db.select({ order: orders, event: events }).from(orders).innerJoin(events, eq(events.id, orders.eventId)).where(eq(orders.id, orderId));
  if (!o) throw notFound('Order');
  const res = await db.select().from(reservations).where(eq(reservations.orderId, orderId));
  const chosen = reservationIds.length ? res.filter((r) => reservationIds.includes(r.id)) : res.filter((r) => r.status === 'active');
  const basis = reservationIds.length ? chosen.reduce((s, r) => s + r.amountPaidCents, 0) : o.order.totalCents - o.order.refundedCents;
  const percent = suggestedRefundPercent(o.event.refundRules, o.event.startsAt);
  const remaining = o.order.totalCents - o.order.refundedCents;
  return { percent, basisCents: basis, suggestedCents: Math.min(remaining, Math.round((basis * percent) / 100)), remainingCents: remaining, rules: o.event.refundRules, daysUntilEvent: Math.floor((o.event.startsAt.getTime() - Date.now()) / 86_400_000) };
}

export async function refundOrder(actor: StaffActor, orderId: string, input: { amountCents: number; destination: 'card' | 'credit'; reason: string; cancelReservationIds: string[]; overrideReason?: string | null }) {
  if (input.amountCents < 0) throw badRequest('Refund amount cannot be negative.');
  const suggestion = await suggestRefund(orderId, input.cancelReservationIds);
  if (input.amountCents > suggestion.suggestedCents && !input.overrideReason?.trim()) {
    throw badRequest(`The policy suggests ${money(suggestion.suggestedCents)}. Add an override reason to refund more.`, { suggestion });
  }
  const result = await db.transaction(async (tx) => {
    const [o] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!o) throw notFound('Order');
    if (!['paid', 'partially_refunded'].includes(o.status)) throw conflict('Only paid orders can be refunded.');
    const remaining = o.totalCents - o.refundedCents;
    if (input.amountCents > remaining) throw badRequest(`Only ${money(remaining)} is left to refund on this order.`);
    let providerRef: string | null = null;
    if (input.amountCents > 0 && input.destination === 'card') {
      const [{ cardRefunded }] = await tx.select({ cardRefunded: sql<number>`coalesce(sum(${refunds.amountCents}),0)::int` }).from(refunds).where(and(eq(refunds.orderId, orderId), eq(refunds.destination, 'card')));
      const charged = o.paymentProvider === 'offline' ? 0 : o.totalCents - o.creditAppliedCents;
      if (input.amountCents > charged - cardRefunded) throw badRequest(`Only ${money(Math.max(0, charged - cardRefunded))} can go back to the card${o.paymentProvider === 'offline' ? ' (this was paid offline)' : ''}. Refund the rest as account credit.`);
      const r = await payments().refund({ paymentRef: o.paymentRef, amountCents: input.amountCents, idempotencyKey: `refund:${orderId}:${o.refundedCents}:${input.amountCents}`, reason: input.reason });
      if (!r.ok) throw badRequest(`The payment processor refused the refund: ${r.error}`);
      providerRef = r.ref;
    }
    if (input.amountCents > 0 && input.destination === 'credit') {
      await postCredit(tx, { vendorId: o.vendorId, amountCents: input.amountCents, reason: `Refund as credit for ${o.number}`, refType: 'order', refId: orderId, createdBy: actor.userId });
    }
    const cancelled: string[] = [];
    if (input.cancelReservationIds.length) {
      const res = await tx.select().from(reservations).where(and(eq(reservations.orderId, orderId), inArray(reservations.id, input.cancelReservationIds), eq(reservations.status, 'active')));
      if (res.length !== input.cancelReservationIds.length) throw badRequest('Some of those tables are no longer active on this order.');
      for (const r of res) {
        await tx.update(reservations).set({ status: 'cancelled', cancelledAt: new Date() }).where(eq(reservations.id, r.id));
        await voidPasses(tx, r.id, 'refunded');
        cancelled.push(r.id);
      }
    }
    if (cancelled.length) await notifyMapChanged(tx, o.eventId); // refunded tables are available again
    const refundedCents = o.refundedCents + input.amountCents;
    const [{ live }] = await tx.select({ live: sql<number>`count(*)::int` }).from(reservations).where(and(eq(reservations.orderId, orderId), inArray(reservations.status, ['active', 'pending'])));
    let status = o.status;
    if (o.totalCents > 0 && refundedCents >= o.totalCents) status = 'refunded';
    else if (refundedCents > 0) status = 'partially_refunded';
    else if (live === 0) status = 'cancelled';
    await tx.update(orders).set({ refundedCents, status }).where(eq(orders.id, orderId));
    if (live === 0) await reverseRedemption(tx, orderId, 'refund');
    const [ref] = await tx.insert(refunds).values({ orderId, amountCents: input.amountCents, destination: input.destination, reason: input.reason, suggestedCents: suggestion.suggestedCents, overrideReason: input.overrideReason ?? null, providerRef, reservationIds: cancelled, createdBy: actor.userId }).returning();
    await audit(tx, { actor, action: 'order.refund', entityType: 'order', entityId: orderId, summary: `Refunded ${money(input.amountCents)} to ${input.destination} on ${o.number}${cancelled.length ? `, released ${cancelled.length} table(s)` : ''}`, data: { reason: input.reason, overrideReason: input.overrideReason, suggested: suggestion.suggestedCents } });
    return { refund: ref, order: o, cancelled };
  });
  const [v] = await db.select().from(vendors).where(eq(vendors.id, result.order.vendorId));
  if (input.amountCents > 0) await sendEmail({ to: v.contactEmail, toName: v.businessName, stream: 'transactional', templateKey: 'refund_issued', ...templates.refundIssued({ orderNumber: result.order.number, amount: money(input.amountCents), destination: input.destination }) });
  if (result.cancelled.length) await notifyWaitlist(result.order.eventId);
  return result.refund;
}

export async function notifyWaitlist(eventId: string) {
  const [ev] = await db.select().from(events).where(eq(events.id, eventId));
  if (!ev) return 0;
  const rows = await db.select({ w: waitlistEntries, v: vendors }).from(waitlistEntries).innerJoin(vendors, eq(vendors.id, waitlistEntries.vendorId)).where(and(eq(waitlistEntries.eventId, eventId), sql`${waitlistEntries.notifiedAt} is null`));
  for (const r of rows) {
    await sendEmail({ to: r.v.contactEmail, toName: r.v.businessName, stream: 'transactional', templateKey: 'waitlist_open', ...templates.waitlistOpen({ event: ev.name, url: appUrl(`/vendor/book/${ev.slug}`) }) });
    await db.update(waitlistEntries).set({ notifiedAt: new Date() }).where(eq(waitlistEntries.id, r.w.id));
  }
  if (ev.status === 'sold_out' && rows.length) await db.update(events).set({ status: 'sales_open' }).where(eq(events.id, eventId));
  return rows.length;
}

/* ───────────── Transfers ───────────── */

async function tablePriceNow(eventTableId: string) {
  const [t] = await db.select({ table: eventTables, event: events }).from(eventTables).innerJoin(events, eq(events.id, eventTables.eventId)).where(eq(eventTables.id, eventTableId));
  if (!t) throw notFound('Table');
  const tiers = await listTiers(t.event.id);
  return { ...t, priceCents: resolveTablePrice(t.table, tiers.find((x) => x.key === t.table.tierKey), pricePhase(t.event)).cents };
}

export async function quoteTransfer(reservationId: string, toEventTableId: string) {
  const [r] = await db.select({ r: reservations, label: eventTables.label }).from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).where(eq(reservations.id, reservationId));
  if (!r) throw notFound('Reservation');
  const to = await tablePriceNow(toEventTableId);
  return { fromLabel: r.label, toLabel: to.table.label, toEvent: to.event.name, originalPaidCents: r.r.amountPaidCents, newPriceCents: to.priceCents, differenceCents: to.priceCents - r.r.amountPaidCents };
}

type Resolutions = { cheaper: 'refund_card' | 'credit'; pricier: 'charge_card' | 'payment_link' };

export async function transferReservation(actor: StaffActor, reservationId: string, toEventTableId: string, res: Resolutions) {
  const to = await tablePriceNow(toEventTableId);
  const out = await db.transaction(async (tx) => {
    const [r] = await tx.select().from(reservations).where(eq(reservations.id, reservationId)).for('update');
    if (!r || r.status !== 'active') throw conflict('Only active reservations can be moved.');
    if (r.eventTableId === toEventTableId) throw badRequest('Pick a different table.');
    const [toT] = await tx.select().from(eventTables).where(eq(eventTables.id, toEventTableId)).for('update');
    if (!toT?.active || ['blocked', 'not_for_sale'].includes(toT.staffStatus)) throw conflict(`Table ${toT?.label ?? ''} can't be sold.`);
    const [live] = await tx.select({ id: reservations.id }).from(reservations).where(and(eq(reservations.eventTableId, toEventTableId), inArray(reservations.status, ['pending', 'active'])));
    const [held] = await tx.select({ id: tableHolds.id }).from(tableHolds).where(and(eq(tableHolds.eventTableId, toEventTableId), gt(tableHolds.expiresAt, new Date()), ne(tableHolds.vendorId, r.vendorId)));
    if (live || held) throw conflict(`Table ${toT.label} is already sold or on hold.`);
    const [fromT] = await tx.select().from(eventTables).where(eq(eventTables.id, r.eventTableId));
    const [order] = await tx.select().from(orders).where(eq(orders.id, r.orderId)).for('update');
    const diff = to.priceCents - r.amountPaidCents;
    const resolution = diff > 0 ? res.pricier : diff < 0 ? res.cheaper : 'none';
    let providerRef: string | null = null;

    if (diff > 0 && resolution === 'payment_link') {
      const [newRes] = await tx.insert(reservations).values({ orderId: r.orderId, vendorId: r.vendorId, eventId: to.event.id, eventTableId: toEventTableId, status: 'pending', amountPaidCents: to.priceCents }).returning();
      const [t] = await tx.insert(transfers).values({ fromReservationId: r.id, toReservationId: newRes.id, fromEventTableId: r.eventTableId, toEventTableId, fromEventId: r.eventId, toEventId: to.event.id, originalPaidCents: r.amountPaidCents, newPriceCents: to.priceCents, differenceCents: diff, resolution, status: 'awaiting_payment', createdBy: actor.userId }).returning();
      const link = await payments().createPaymentLink({ amountCents: diff, description: `Move ${fromT.label} → ${toT.label}`, referenceId: t.id });
      await tx.update(transfers).set({ providerRef: link.ref }).where(eq(transfers.id, t.id));
      await audit(tx, { actor, action: 'transfer.awaiting_payment', entityType: 'reservation', entityId: r.id, summary: `Move ${fromT.label} → ${toT.label} awaiting ${money(diff)} payment` });
      await notifyMapChanged(tx, to.event.id); // the new table is now reserved pending payment
      return { transfer: t, vendorId: r.vendorId, fromLabel: fromT.label, toLabel: toT.label, link: link.url, diff };
    }
    if (diff > 0 && resolution === 'charge_card') {
      const c = await payments().chargeCardOnFile({ amountCents: diff, idempotencyKey: `transfer:${r.id}:${toEventTableId}`, description: `Price difference ${fromT.label} → ${toT.label}`, vendorId: r.vendorId });
      if (!c.ok) throw badRequest(`The card on file was declined: ${c.error}. Send a payment link instead.`);
      providerRef = c.ref;
      const [supp] = await tx.insert(orders).values({ number: orderNumber(), vendorId: r.vendorId, eventId: to.event.id, status: 'paid', subtotalCents: diff, totalCents: diff, amountDueCents: 0, paymentProvider: payments().name, paymentMethod: 'card', paymentRef: c.ref, source: 'staff', notes: `Price difference for move ${fromT.label} → ${toT.label}`, createdBy: actor.userId, paidAt: new Date() }).returning();
      await tx.insert(orderItems).values({ orderId: supp.id, kind: 'table', eventTableId: toEventTableId, description: `Price difference ${fromT.label} → ${toT.label}`, unitPriceCents: diff, quantity: 1, totalCents: diff });
    }
    if (diff < 0) {
      const amount = -diff;
      if (resolution === 'refund_card') {
        const rf = await payments().refund({ paymentRef: order.paymentRef, amountCents: amount, idempotencyKey: `transfer-refund:${r.id}:${toEventTableId}`, reason: 'Transfer to a cheaper table' });
        if (!rf.ok) throw badRequest(`Refund failed: ${rf.error}. Choose account credit instead.`);
        providerRef = rf.ref;
      } else {
        await postCredit(tx, { vendorId: r.vendorId, amountCents: amount, reason: `Price difference ${fromT.label} → ${toT.label}`, refType: 'reservation', refId: r.id, createdBy: actor.userId });
      }
      await tx.update(orders).set({ refundedCents: order.refundedCents + amount, status: 'partially_refunded' }).where(eq(orders.id, order.id));
      await tx.insert(refunds).values({ orderId: order.id, amountCents: amount, destination: resolution === 'refund_card' ? 'card' : 'credit', reason: `Transfer ${fromT.label} → ${toT.label} (cheaper table)`, providerRef, createdBy: actor.userId });
    }
    await tx.update(reservations).set({ status: 'transferred', cancelledAt: new Date() }).where(eq(reservations.id, r.id));
    await voidPasses(tx, r.id, 'transferred');
    const [newRes] = await tx.insert(reservations).values({ orderId: r.orderId, vendorId: r.vendorId, eventId: to.event.id, eventTableId: toEventTableId, status: 'active', amountPaidCents: to.priceCents }).returning();
    await issuePass(tx, newRes.id);
    const [t] = await tx.insert(transfers).values({ fromReservationId: r.id, toReservationId: newRes.id, fromEventTableId: r.eventTableId, toEventTableId, fromEventId: r.eventId, toEventId: to.event.id, originalPaidCents: r.amountPaidCents, newPriceCents: to.priceCents, differenceCents: diff, resolution, status: 'completed', providerRef, createdBy: actor.userId, completedAt: new Date() }).returning();
    await audit(tx, { actor, action: 'transfer.completed', entityType: 'reservation', entityId: r.id, summary: `Moved ${fromT.label} → ${toT.label} (${to.event.name}); difference ${money(diff)} via ${resolution}` });
    await notifyMapChanged(tx, r.eventId, to.event.id);
    return { transfer: t, vendorId: r.vendorId, fromLabel: fromT.label, toLabel: toT.label, link: null as string | null, diff, newReservationId: newRes.id };
  });
  const [v] = await db.select().from(vendors).where(eq(vendors.id, out.vendorId));
  if (out.transfer.status === 'awaiting_payment' && out.link) {
    await sendEmail({ to: v.contactEmail, toName: v.businessName, stream: 'transactional', templateKey: 'price_difference', ...templates.priceDifferenceLink({ amount: money(out.diff), to: out.toLabel, url: appUrl(out.link) }) });
  } else {
    const note = out.diff > 0 ? `We charged the ${money(out.diff)} difference to your card on file.` : out.diff < 0 ? `The ${money(-out.diff)} difference was ${out.transfer.resolution === 'credit' ? 'added as account credit' : 'refunded to your card'}.` : 'No price difference.';
    await sendEmail({ to: v.contactEmail, toName: v.businessName, stream: 'transactional', templateKey: 'transfer_confirmed', ...templates.transferConfirmed({ from: out.fromLabel, to: out.toLabel, event: to.event.name, note, url: appUrl('/vendor') }) });
  }
  if (out.transfer.status === 'completed') await notifyWaitlist(out.transfer.fromEventId);
  return out.transfer;
}

/** Completes a payment-link transfer. With the dev adapter the vendor's "Pay" click simulates the payment. */
export async function payTransferLink(actor: VendorActor, transferId: string, sourceToken?: string) {
  const vendorId = requireVendor(actor, { owner: true });
  const [t] = await db.select().from(transfers).where(eq(transfers.id, transferId));
  if (!t) throw notFound('Payment');
  const [from] = await db.select().from(reservations).where(eq(reservations.id, t.fromReservationId));
  if (from.vendorId !== vendorId) throw notFound('Payment');
  if (t.status !== 'awaiting_payment') throw conflict('This payment link has already been used.');
  const c = await payments().charge({ amountCents: t.differenceCents, idempotencyKey: `transfer-link:${t.id}`, description: 'Table move price difference', sourceToken });
  if (!c.ok) throw badRequest(`Payment failed: ${c.error}`);
  await db.transaction(async (tx) => {
    const [fresh] = await tx.select().from(transfers).where(eq(transfers.id, t.id)).for('update');
    if (fresh.status !== 'awaiting_payment') throw conflict('This payment link has already been used.');
    await tx.update(reservations).set({ status: 'transferred', cancelledAt: new Date() }).where(eq(reservations.id, t.fromReservationId));
    await voidPasses(tx, t.fromReservationId, 'transferred');
    await tx.update(reservations).set({ status: 'active' }).where(eq(reservations.id, t.toReservationId!));
    await notifyMapChanged(tx, t.fromEventId, t.toEventId);
    await issuePass(tx, t.toReservationId!);
    const [supp] = await tx.insert(orders).values({ number: orderNumber(), vendorId, eventId: t.toEventId, status: 'paid', subtotalCents: t.differenceCents, totalCents: t.differenceCents, amountDueCents: 0, paymentProvider: payments().name, paymentMethod: 'card', paymentRef: c.ref, source: 'online', notes: 'Price difference for table move', paidAt: new Date(), createdBy: actor.userId }).returning();
    await tx.insert(orderItems).values({ orderId: supp.id, kind: 'table', eventTableId: t.toEventTableId, description: 'Price difference for table move', unitPriceCents: t.differenceCents, quantity: 1, totalCents: t.differenceCents });
    await tx.update(transfers).set({ status: 'completed', completedAt: new Date(), providerRef: c.ref }).where(eq(transfers.id, t.id));
    await audit(tx, { actor, action: 'transfer.paid', entityType: 'reservation', entityId: t.fromReservationId, summary: `Vendor paid ${money(t.differenceCents)} to complete a table move` });
  });
  await notifyWaitlist(t.fromEventId);
  return { ok: true };
}

export async function getTransferForVendor(actor: VendorActor, transferId: string) {
  const vendorId = requireVendor(actor);
  const [row] = await db.select({ t: transfers, fromLabel: sql<string>`(select label from event_tables where id = ${transfers.fromEventTableId})`, toLabel: sql<string>`(select label from event_tables where id = ${transfers.toEventTableId})`, vendorId: reservations.vendorId })
    .from(transfers).innerJoin(reservations, eq(reservations.id, transfers.fromReservationId)).where(eq(transfers.id, transferId));
  if (!row || row.vendorId !== vendorId) throw notFound('Payment');
  return row;
}

/* ───────────── Vendor self-service requests ───────────── */

export async function createVendorRequest(actor: VendorActor, input: { reservationId: string; kind: 'refund' | 'transfer'; message: string; targetEventId?: string | null }) {
  const vendorId = requireVendor(actor, { owner: true });
  const [r] = await db.select().from(reservations).where(eq(reservations.id, input.reservationId));
  if (!r || r.vendorId !== vendorId) throw notFound('Reservation');
  if (r.status !== 'active') throw conflict('This reservation is no longer active.');
  const [open] = await db.select({ id: vendorRequests.id }).from(vendorRequests).where(and(eq(vendorRequests.reservationId, r.id), eq(vendorRequests.status, 'open')));
  if (open) throw conflict('You already have an open request for this table. Staff will reply soon.');
  const [req] = await db.insert(vendorRequests).values({ vendorId, reservationId: r.id, kind: input.kind, message: input.message, targetEventId: input.targetEventId ?? null }).returning();
  await audit(null, { actor, action: `request.${input.kind}`, entityType: 'reservation', entityId: r.id, summary: `Vendor requested a ${input.kind}` });
  return req;
}

export async function resolveVendorRequest(actor: StaffActor, id: string, input: { status: 'approved' | 'declined'; note: string }) {
  const [req] = await db.update(vendorRequests).set({ status: input.status, resolutionNote: input.note, resolvedBy: actor.userId, resolvedAt: new Date() }).where(and(eq(vendorRequests.id, id), eq(vendorRequests.status, 'open'))).returning();
  if (!req) throw notFound('Open request');
  await audit(null, { actor, action: 'request.resolve', entityType: 'vendor_request', entityId: id, summary: `${input.status === 'approved' ? 'Approved' : 'Declined'} ${req.kind} request` });
  return req;
}

export async function listOpenRequests() {
  return db.select({ req: vendorRequests, vendorName: vendors.businessName, label: eventTables.label, eventName: events.name, orderId: reservations.orderId })
    .from(vendorRequests).innerJoin(vendors, eq(vendors.id, vendorRequests.vendorId)).innerJoin(reservations, eq(reservations.id, vendorRequests.reservationId))
    .innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(events, eq(events.id, reservations.eventId))
    .where(eq(vendorRequests.status, 'open')).orderBy(desc(vendorRequests.createdAt));
}
