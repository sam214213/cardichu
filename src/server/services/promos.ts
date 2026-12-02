import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type Executor, type Tx } from '@/server/db/client';
import { orders, promoCodes, promoRedemptions, vendors } from '@/server/db/schema';
import { badRequest, conflict, notFound } from '@/server/lib/errors';
import { randomToken } from '@/server/lib/crypto';
import { toDate } from '@/server/validation';
import type { StaffActor } from '@/server/auth/actors';
import type { PricePhase } from '@/shared/pricing';
import { audit } from './audit';

export type Promo = typeof promoCodes.$inferSelect;
export interface QuoteLine { key: string; kind: 'table' | 'addon'; refId: string; tierKey?: string; description: string; unitPriceCents: number; quantity: number; totalCents: number }
export type PromoEval = { ok: true; discountCents: number; perLine: Record<string, number>; summary: string } | { ok: false; reason: string };

export function promoStatus(p: Promo, now = new Date()) {
  if (p.paused) return 'paused';
  if (p.endsAt && now > p.endsAt) return 'expired';
  if (p.usageLimit != null && p.usesCount >= p.usageLimit) return 'exhausted';
  if (p.startsAt && now < p.startsAt) return 'scheduled';
  return 'active';
}

/** Pure rule evaluation — every condition from the PDF's promo table. Usage counts are re-checked under lock at redemption. */
export function evaluatePromo(p: Promo, ctx: { vendorId: string; eventId: string; lines: QuoteLine[]; phase: PricePhase; vendorUses: number; vendorHasPaidOrders: boolean; now?: Date }): PromoEval {
  const status = promoStatus(p, ctx.now);
  if (status !== 'active') return { ok: false, reason: { paused: 'This code is paused.', expired: 'This code has expired.', exhausted: 'This code has been fully used.', scheduled: 'This code is not active yet.' }[status] ?? 'Invalid code.' };
  if (p.perVendorLimit != null && ctx.vendorUses >= p.perVendorLimit) return { ok: false, reason: 'You have already used this code.' };
  if (p.eventIds.length && !p.eventIds.includes(ctx.eventId)) return { ok: false, reason: 'This code is not valid for this show.' };
  if (p.eligibility === 'specific_vendors' && !p.vendorIds.includes(ctx.vendorId)) return { ok: false, reason: 'This code is not available to your account.' };
  if (p.eligibility === 'new_vendors' && ctx.vendorHasPaidOrders) return { ok: false, reason: 'This code is for first-time vendors.' };
  if (!p.stackable && ctx.phase === 'early') return { ok: false, reason: "This code can't be combined with early-bird pricing." };

  const tableLines = ctx.lines.filter((l) => l.kind === 'table');
  const inScope = (l: QuoteLine) => l.kind === 'table'
    ? (!p.tierKeys.length || p.tierKeys.includes(l.tierKey ?? '')) && (!p.tableIds.length || p.tableIds.includes(l.refId))
    : true;
  const eligible = ctx.lines.filter(inScope);
  const subtotal = ctx.lines.reduce((s, l) => s + l.totalCents, 0);
  if (p.minSpendCents != null && subtotal < p.minSpendCents) return { ok: false, reason: `Spend at least $${(p.minSpendCents / 100).toFixed(2)} to use this code.` };
  if (p.minTables != null && tableLines.length < p.minTables) return { ok: false, reason: `Book at least ${p.minTables} tables to use this code.` };

  const perLine: Record<string, number> = {};
  const eligibleTables = eligible.filter((l) => l.kind === 'table');
  if (p.discountType === 'percent' || p.discountType === 'fixed') {
    if (!eligible.length || (p.tierKeys.length || p.tableIds.length) && !eligibleTables.length) return { ok: false, reason: 'None of your tables qualify for this code.' };
    const base = (p.tierKeys.length || p.tableIds.length ? eligibleTables : eligible);
    const baseTotal = base.reduce((s, l) => s + l.totalCents, 0);
    const total = p.discountType === 'percent' ? Math.round((baseTotal * p.amount) / 100) : Math.min(p.amount, baseTotal);
    // allocate proportionally so refunds and transfers know what each table really cost
    let left = total;
    base.forEach((l, i) => { const share = i === base.length - 1 ? left : Math.round((total * l.totalCents) / Math.max(baseTotal, 1)); perLine[l.key] = share; left -= share; });
    return { ok: true, discountCents: total, perLine, summary: p.discountType === 'percent' ? `${p.amount}% off` : `$${(total / 100).toFixed(2)} off` };
  }
  if (p.discountType === 'free_table') {
    const best = [...eligibleTables].sort((a, b) => b.unitPriceCents - a.unitPriceCents)[0];
    if (!best) return { ok: false, reason: 'None of your tables qualify for this code.' };
    perLine[best.key] = best.unitPriceCents;
    return { ok: true, discountCents: best.unitPriceCents, perLine, summary: `Free table (${best.description})` };
  }
  const addon = ctx.lines.filter((l) => l.kind === 'addon').sort((a, b) => b.unitPriceCents - a.unitPriceCents)[0];
  if (!addon) return { ok: false, reason: 'Add an add-on to your order to use this code.' };
  perLine[addon.key] = addon.unitPriceCents;
  return { ok: true, discountCents: addon.unitPriceCents, perLine, summary: `Free ${addon.description}` };
}

export async function findPromo(code: string, x: Executor = db) {
  const [p] = await x.select().from(promoCodes).where(eq(promoCodes.code, code.trim().toUpperCase()));
  return p ?? null;
}

export async function vendorPromoContext(vendorId: string, promoId: string, x: Executor = db) {
  const [{ uses }] = await x.select({ uses: sql<number>`count(*)::int` }).from(promoRedemptions).where(and(eq(promoRedemptions.promoCodeId, promoId), eq(promoRedemptions.vendorId, vendorId), isNull(promoRedemptions.reversedAt)));
  const [{ paid }] = await x.select({ paid: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.vendorId, vendorId), inArray(orders.status, ['paid', 'partially_refunded', 'refunded'])));
  return { vendorUses: uses, vendorHasPaidOrders: paid > 0 };
}

/** Race-safe redemption: the code row is locked, limits re-checked, then the counter is incremented. */
export async function redeem(tx: Tx, promoId: string, vendorId: string, orderId: string, discountCents: number) {
  const [p] = await tx.select().from(promoCodes).where(eq(promoCodes.id, promoId)).for('update');
  if (!p) throw notFound('Promo code');
  if (p.usageLimit != null && p.usesCount >= p.usageLimit) throw conflict('That promo code was just used up. Remove it to continue.');
  if (p.perVendorLimit != null) {
    const [{ uses }] = await tx.select({ uses: sql<number>`count(*)::int` }).from(promoRedemptions).where(and(eq(promoRedemptions.promoCodeId, promoId), eq(promoRedemptions.vendorId, vendorId), isNull(promoRedemptions.reversedAt)));
    if (uses >= p.perVendorLimit) throw conflict('You have already used this code.');
  }
  await tx.update(promoCodes).set({ usesCount: p.usesCount + 1 }).where(eq(promoCodes.id, promoId));
  await tx.insert(promoRedemptions).values({ promoCodeId: promoId, orderId, vendorId, discountCents });
}

/** Undo a redemption (failed payment always; full refund only when the code says restoreOnRefund). */
export async function reverseRedemption(tx: Tx, orderId: string, reason: 'payment_failed' | 'refund') {
  const [r] = await tx.select().from(promoRedemptions).where(and(eq(promoRedemptions.orderId, orderId), isNull(promoRedemptions.reversedAt)));
  if (!r) return false;
  const [p] = await tx.select().from(promoCodes).where(eq(promoCodes.id, r.promoCodeId)).for('update');
  if (reason === 'refund' && !p.restoreOnRefund) return false;
  await tx.update(promoRedemptions).set({ reversedAt: new Date() }).where(eq(promoRedemptions.id, r.id));
  await tx.update(promoCodes).set({ usesCount: Math.max(0, p.usesCount - 1) }).where(eq(promoCodes.id, p.id));
  return true;
}

/* ── Staff management ── */
type PromoInput = { code: string; description: string; discountType: Promo['discountType']; amount: number; usageLimit: number | null; perVendorLimit: number | null; eventIds: string[]; tierKeys: string[]; tableIds: string[]; eligibility: Promo['eligibility']; vendorIds: string[]; startsAt?: string | null; endsAt?: string | null; minSpendCents: number | null; minTables: number | null; stackable: boolean; restoreOnRefund: boolean };
const values = (i: PromoInput) => ({ ...i, startsAt: toDate(i.startsAt), endsAt: toDate(i.endsAt) });

export async function createPromo(actor: StaffActor, i: PromoInput, batchId?: string) {
  if (await findPromo(i.code)) throw conflict(`The code ${i.code} already exists.`);
  const [p] = await db.insert(promoCodes).values({ ...values(i), batchId: batchId ?? null, createdBy: actor.userId }).returning();
  if (!batchId) await audit(null, { actor, action: 'promo.create', entityType: 'promo', entityId: p.id, summary: `Created promo ${p.code}` });
  return p;
}

export async function updatePromo(actor: StaffActor, id: string, i: PromoInput) {
  const [p] = await db.update(promoCodes).set(values(i)).where(eq(promoCodes.id, id)).returning();
  if (!p) throw notFound('Promo code');
  await audit(null, { actor, action: 'promo.update', entityType: 'promo', entityId: id, summary: `Updated promo ${p.code}` });
  return p;
}

export async function setPaused(actor: StaffActor, id: string, paused: boolean) {
  const [p] = await db.update(promoCodes).set({ paused }).where(eq(promoCodes.id, id)).returning();
  if (!p) throw notFound('Promo code');
  await audit(null, { actor, action: paused ? 'promo.pause' : 'promo.resume', entityType: 'promo', entityId: id, summary: `${paused ? 'Paused' : 'Resumed'} ${p.code}` });
  return p;
}

/** Bulk generator for unique single-use codes (e.g. 50 sponsor codes). Returns the batch for CSV export. */
export async function bulkGenerate(actor: StaffActor, input: { prefix: string; count: number } & Omit<PromoInput, 'code' | 'usageLimit'>) {
  if (input.count < 1 || input.count > 500) throw badRequest('Generate between 1 and 500 codes.');
  const prefix = input.prefix.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'CDC';
  const batchId = randomToken(6);
  const created: Promo[] = [];
  const { prefix: _p, count, ...rest } = input;
  while (created.length < count) {
    const code = `${prefix}-${randomToken(5).toUpperCase().replace(/[^A-Z0-9]/g, 'X').slice(0, 6)}`;
    if (await findPromo(code)) continue;
    created.push(await createPromo(actor, { ...rest, code, usageLimit: 1, perVendorLimit: 1 }, batchId));
  }
  await audit(null, { actor, action: 'promo.bulk', entityType: 'promo', entityId: batchId, summary: `Generated ${count} single-use codes with prefix ${prefix}` });
  return { batchId, codes: created.map((c) => c.code) };
}

export async function listPromos(q?: string) {
  const rows = await db.select().from(promoCodes).where(q ? sql`${promoCodes.code} ilike ${'%' + q + '%'} or ${promoCodes.description} ilike ${'%' + q + '%'}` : undefined).orderBy(desc(promoCodes.createdAt)).limit(300);
  return rows.map((p) => ({ ...p, status: promoStatus(p) }));
}

export async function redemptionReport(promoId: string) {
  return db.select({ id: promoRedemptions.id, createdAt: promoRedemptions.createdAt, discountCents: promoRedemptions.discountCents, reversedAt: promoRedemptions.reversedAt, orderNumber: orders.number, orderTotal: orders.totalCents, orderId: orders.id, vendorName: vendors.businessName, vendorId: vendors.id })
    .from(promoRedemptions).innerJoin(orders, eq(orders.id, promoRedemptions.orderId)).innerJoin(vendors, eq(vendors.id, promoRedemptions.vendorId))
    .where(eq(promoRedemptions.promoCodeId, promoId)).orderBy(desc(promoRedemptions.createdAt));
}

export async function batchCodes(batchId: string) {
  return db.select({ code: promoCodes.code, usesCount: promoCodes.usesCount }).from(promoCodes).where(eq(promoCodes.batchId, batchId));
}
