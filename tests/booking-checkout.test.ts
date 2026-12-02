import { describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { orders, passes, reservations, tableHolds, promoCodes } from '@/server/db/schema';
import { holdTables, mapState, releaseHolds } from '@/server/services/booking';
import { placeOrder, quoteForCart, createManualOrder } from '@/server/services/checkout';
import { staff, vendor, eventWithTables } from './helpers';

describe('table holds and booking conflicts', () => {
  it('stops a second vendor holding a table that is already held', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin);
    const a = await vendor(), b = await vendor();
    await holdTables(a, ev.id, [t.A1]);
    await expect(holdTables(b, ev.id, [t.A1, t.A2])).rejects.toThrow(/A1 is no longer available/);
    const state = await mapState(ev.id, { kind: 'vendor', vendorId: b.vendorId });
    expect(state.tables.find((x) => x.label === 'A1')!.status).toBe('on_hold');
    expect(state.tables.find((x) => x.label === 'A2')!.status).toBe('available'); // failed request held nothing
  });
  it('lets exactly one of many simultaneous vendors win the same table', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin);
    const vs = await Promise.all(Array.from({ length: 6 }, () => vendor()));
    const results = await Promise.allSettled(vs.map((v) => holdTables(v, ev.id, [t.A3])));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const holds = await db.select().from(tableHolds).where(eq(tableHolds.eventTableId, t.A3));
    expect(holds).toHaveLength(1);
  });
  it('releases expired holds and enforces max tables per vendor', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin);
    const a = await vendor(), b = await vendor();
    await holdTables(a, ev.id, [t.A1]);
    await db.update(tableHolds).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(tableHolds.eventTableId, t.A1));
    await expect(holdTables(b, ev.id, [t.A1])).resolves.toBeTruthy(); // expired hold no longer blocks
    await expect(holdTables(b, ev.id, [t.A2, t.A3, t.A4])).rejects.toThrow(/allows 3 tables per vendor/);
    const cart = await releaseHolds(b, ev.id);
    expect(cart.tables).toHaveLength(0);
  });
  it('refuses holds when sales are not open', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin, ['A1'], { open: false });
    await expect(holdTables(await vendor(), ev.id, [t.A1])).rejects.toThrow(/not open/);
  });
});

describe('checkout', () => {
  it('turns holds into a paid order with reservations and one QR pass per table', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin);
    const v = await vendor();
    await holdTables(v, ev.id, [t.A1, t.B1]);
    const q = await quoteForCart(v, ev.id, { addons: [] });
    expect(q.subtotalCents).toBe(15000 + 22500); // standard + premium regular prices
    await expect(placeOrder(v, ev.id, { addons: [], acceptTerms: false })).rejects.toThrow(/Accept the cancellation/);
    const d = await placeOrder(v, ev.id, { addons: [], acceptTerms: true });
    expect(d.order.status).toBe('paid');
    expect(d.order.paymentProvider).toBe('dev');
    const res = await db.select().from(reservations).where(eq(reservations.orderId, d.order.id));
    expect(res.every((r) => r.status === 'active')).toBe(true);
    const ps = await db.select().from(passes).where(inArray(passes.reservationId, res.map((r) => r.id)));
    expect(ps).toHaveLength(2);
    expect((await mapState(ev.id, { kind: 'guest' })).tables.find((x) => x.label === 'A1')!.vendor?.name).toBe(v.name.replace('Vendor', 'Biz'));
  });
  it('applies early-bird pricing and promo codes server-side', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin, ['A1', 'A2'], { earlyBird: true });
    await db.insert(promoCodes).values({ code: `PCT${Date.now()}`, discountType: 'percent', amount: 20, stackable: true });
    const [p] = await db.select().from(promoCodes).where(eq(promoCodes.discountType, 'percent'));
    const v = await vendor();
    await holdTables(v, ev.id, [t.A1, t.A2]);
    const q = await quoteForCart(v, ev.id, { addons: [], promoCode: p.code });
    expect(q.phase).toBe('early');
    expect(q.subtotalCents).toBe(2 * 12750);
    expect(q.discountCents).toBe(Math.round(2 * 12750 * 0.2));
    const d = await placeOrder(v, ev.id, { addons: [], acceptTerms: true, promoCode: p.code });
    expect(d.order.totalCents).toBe(q.totalCents);
  });
  it('releases tables when the (simulated) card is declined', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin);
    const v = await vendor();
    await holdTables(v, ev.id, [t.A2]);
    await expect(placeOrder(v, ev.id, { addons: [], acceptTerms: true, paymentSourceToken: 'dev-decline' })).rejects.toMatchObject({ code: 'payment_failed' });
    const [o] = await db.select().from(orders).where(and(eq(orders.vendorId, v.vendorId!), eq(orders.eventId, ev.id)));
    expect(o.status).toBe('failed');
    expect((await mapState(ev.id, { kind: 'guest' })).tables.find((x) => x.label === 'A2')!.status).toBe('available');
  });
  it('database refuses a second live reservation for one table', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin);
    const a = await vendor(), b = await vendor();
    await createManualOrder(admin, { vendorId: a.vendorId!, eventId: ev.id, tableIds: [t.A4], method: 'cash', note: '' });
    await expect(createManualOrder(admin, { vendorId: b.vendorId!, eventId: ev.id, tableIds: [t.A4], method: 'cash', note: '' })).rejects.toThrow(/already sold/);
    const [o] = await db.select().from(orders).where(eq(orders.vendorId, a.vendorId!));
    await expect(db.insert(reservations).values({ orderId: o.id, vendorId: b.vendorId!, eventId: ev.id, eventTableId: t.A4, status: 'active' })).rejects.toMatchObject({ code: '23505' });
  });
});
