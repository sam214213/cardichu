// Regression tests for bugs found in the 2026-11-13 end-to-end vendor booking test (docs/e2e-booking-test-report.md).
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { events, orderItems } from '@/server/db/schema';
import { listPublicEvents } from '@/server/services/events';
import { holdTables, mapState } from '@/server/services/booking';
import { placeOrder } from '@/server/services/checkout';
import { staff, vendor, eventWithTables } from './helpers';

describe('event listing price', () => {
  it('shows the current phase price, not the early-bird price after early-bird has ended', async () => {
    const admin = await staff();
    const live = await eventWithTables(admin, ['A1'], { earlyBird: true });
    const ended = await eventWithTables(admin, ['A1'], { earlyBird: true });
    await db.update(events).set({ earlyBirdEndsAt: new Date(Date.now() - 86_400_000) }).where(eq(events.id, ended.ev.id));
    const list = await listPublicEvents({ limit: 500 });
    const tiersLive = (await mapState(live.ev.id, { kind: 'guest' })).tiers;
    const minEarly = Math.min(...tiersLive.map((t) => t.priceEarlyCents ?? t.priceRegularCents));
    const minRegular = Math.min(...tiersLive.map((t) => t.priceRegularCents));
    expect(minEarly).toBeLessThan(minRegular); // the default tiers do have early-bird prices
    expect(list.find((e) => e.id === live.ev.id)!.fromPriceCents).toBe(minEarly);
    expect(list.find((e) => e.id === ended.ev.id)!.fromPriceCents).toBe(minRegular);
  });
});

describe('vendor view of the map', () => {
  it("marks the vendor's own holds as theirs (the booking page depends on it to show the cart)", async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin, ['A1', 'A2']);
    const v = await vendor();
    await holdTables(v, ev.id, [t.A1]);
    const asVendor = await mapState(ev.id, { kind: 'vendor', vendorId: v.vendorId });
    expect(asVendor.tables.find((x) => x.id === t.A1)).toMatchObject({ status: 'on_hold', mine: 'held' });
    // The staff view never claims a hold as "mine". The API used to pick this view whenever a staff
    // session cookie was also present, which left the vendor's cart empty. It now honours ?as=vendor.
    const asStaff = await mapState(ev.id, { kind: 'staff' });
    expect(asStaff.tables.find((x) => x.id === t.A1)!.mine).toBeNull();
  });
});

describe('receipt data', () => {
  it('stores line totals after their share of the discount, so receipts must show unit × quantity at full price', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin, ['A1', 'A2']);
    const v = await vendor();
    await holdTables(v, ev.id, [t.A1, t.A2]);
    const d = await placeOrder(v, ev.id, { addons: [], acceptTerms: true, promoCode: null });
    const items = await db.select().from(orderItems).where(eq(orderItems.orderId, d.order.id));
    const gross = items.reduce((s, i) => s + i.unitPriceCents * i.quantity, 0);
    expect(gross).toBe(d.order.subtotalCents);
    expect(gross - d.order.discountCents + d.order.taxCents).toBe(d.order.totalCents);
  });
});

describe('duplicate checkout submission', () => {
  it('creates one order and tells the second request which order it already became', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin, ['A1']);
    const v = await vendor();
    await holdTables(v, ev.id, [t.A1]);
    const both = await Promise.allSettled([1, 2].map(() => placeOrder(v, ev.id, { addons: [], acceptTerms: true })));
    const ok = both.filter((r) => r.status === 'fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<typeof placeOrder>>>[];
    expect(ok).toHaveLength(1);
    const lost = both.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason.message).toContain(`already submitted as order ${ok[0].value.order.number}`);
  });
});
