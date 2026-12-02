import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { promoCodes } from '@/server/db/schema';
import { evaluatePromo, type Promo, type QuoteLine } from '@/server/services/promos';
import type { PricePhase } from '@/shared/pricing';
import { holdTables } from '@/server/services/booking';
import { placeOrder } from '@/server/services/checkout';
import { staff, vendor, eventWithTables } from './helpers';

const base: Promo = { id: 'p', code: 'X', description: '', discountType: 'percent', amount: 10, usageLimit: null, perVendorLimit: null, usesCount: 0, eventIds: [], tierKeys: [], tableIds: [], eligibility: 'anyone', vendorIds: [], startsAt: null, endsAt: null, minSpendCents: null, minTables: null, stackable: true, restoreOnRefund: true, paused: false, batchId: null, createdBy: null, createdAt: new Date() };
const lines: QuoteLine[] = [
  { key: 't:1', kind: 'table', refId: '1', tierKey: 'standard', description: 'A1', unitPriceCents: 10000, quantity: 1, totalCents: 10000 },
  { key: 't:2', kind: 'table', refId: '2', tierKey: 'premium', description: 'B1', unitPriceCents: 20000, quantity: 1, totalCents: 20000 },
  { key: 'a:1', kind: 'addon', refId: 'x', description: 'Chair', unitPriceCents: 1000, quantity: 2, totalCents: 2000 },
];
const ctx = { vendorId: 'v', eventId: 'e', lines, phase: 'regular' as PricePhase, vendorUses: 0, vendorHasPaidOrders: false };

describe('promo rules', () => {
  it('computes each discount type', () => {
    expect(evaluatePromo(base, ctx)).toMatchObject({ ok: true, discountCents: 3200 });
    expect(evaluatePromo({ ...base, discountType: 'fixed', amount: 5000 }, ctx)).toMatchObject({ ok: true, discountCents: 5000 });
    expect(evaluatePromo({ ...base, discountType: 'free_table' }, ctx)).toMatchObject({ ok: true, discountCents: 20000 });
    expect(evaluatePromo({ ...base, discountType: 'free_addon' }, ctx)).toMatchObject({ ok: true, discountCents: 1000 });
    expect(evaluatePromo({ ...base, tierKeys: ['premium'] }, ctx)).toMatchObject({ ok: true, discountCents: 2000 });
  });
  it('enforces limits, scope, eligibility, dates, minimums and stacking', () => {
    const no = (p: Partial<Promo>, c: Partial<typeof ctx> = {}) => (evaluatePromo({ ...base, ...p }, { ...ctx, ...c }) as { ok: false; reason: string }).reason;
    expect(no({ usageLimit: 1, usesCount: 1 })).toMatch(/fully used/);
    expect(no({ perVendorLimit: 1 }, { vendorUses: 1 })).toMatch(/already used/);
    expect(no({ eventIds: ['other'] })).toMatch(/not valid for this show/);
    expect(no({ eligibility: 'specific_vendors', vendorIds: ['someone'] })).toMatch(/not available to your account/);
    expect(no({ eligibility: 'new_vendors' }, { vendorHasPaidOrders: true })).toMatch(/first-time/);
    expect(no({ endsAt: new Date(Date.now() - 1000) })).toMatch(/expired/);
    expect(no({ startsAt: new Date(Date.now() + 1e6) })).toMatch(/not active yet/);
    expect(no({ minTables: 3 })).toMatch(/at least 3 tables/);
    expect(no({ minSpendCents: 100000 })).toMatch(/Spend at least/);
    expect(no({ stackable: false }, { phase: 'early' })).toMatch(/early-bird/);
    expect(no({ paused: true })).toMatch(/paused/);
  });
  it('cannot be redeemed twice at the same moment (single use)', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin, ['A1', 'A2', 'A3']);
    const code = `ONCE${Date.now()}`;
    await db.insert(promoCodes).values({ code, discountType: 'fixed', amount: 1000, usageLimit: 1, stackable: true });
    const [a, b] = [await vendor(), await vendor()];
    await holdTables(a, ev.id, [t.A1]); await holdTables(b, ev.id, [t.A2]);
    const r = await Promise.allSettled([placeOrder(a, ev.id, { addons: [], acceptTerms: true, promoCode: code }), placeOrder(b, ev.id, { addons: [], acceptTerms: true, promoCode: code })]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    const [p] = await db.select().from(promoCodes).where(eq(promoCodes.code, code));
    expect(p.usesCount).toBe(1);
  });
});
