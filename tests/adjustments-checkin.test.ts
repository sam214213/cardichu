import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { reservations, vendors, transfers, orders } from '@/server/db/schema';
import { createManualOrder, placeOrder } from '@/server/services/checkout';
import { holdTables, mapState } from '@/server/services/booking';
import { refundOrder, suggestRefund, transferReservation, payTransferLink } from '@/server/services/adjustments';
import { scanPass, manualCheckin, undoCheckin, offlineBundle, syncOffline, arrivals } from '@/server/services/checkin';
import { currentPass, passToken, tokenHash } from '@/server/services/passes';
import { staff, vendor, eventWithTables } from './helpers';

async function bookedVendor(admin: Awaited<ReturnType<typeof staff>>, startsInDays = 40) {
  const { ev, t } = await eventWithTables(admin, ['A1', 'A2', 'A3', 'B1'], { startsInDays });
  const v = await vendor();
  await holdTables(v, ev.id, [t.A1]);
  const d = await placeOrder(v, ev.id, { addons: [], acceptTerms: true });
  return { ev, t, v, d, res: d.reservations[0] };
}

describe('refunds', () => {
  it('suggests by policy, requires an override reason above it, and releases tables', async () => {
    const admin = await staff('finance');
    const { ev, v, d, res } = await bookedVendor(admin, 20); // 14–29 days out → 50%
    const s = await suggestRefund(d.order.id, [res.id]);
    expect(s.percent).toBe(50);
    expect(s.suggestedCents).toBe(7500);
    await expect(refundOrder(admin, d.order.id, { amountCents: 15000, destination: 'card', reason: 'r', cancelReservationIds: [res.id] })).rejects.toThrow(/override reason/);
    await refundOrder(admin, d.order.id, { amountCents: 7500, destination: 'credit', reason: 'Vendor cancelled', cancelReservationIds: [res.id] });
    const [vv] = await db.select().from(vendors).where(eq(vendors.id, v.vendorId!));
    expect(vv.creditBalanceCents).toBe(7500);
    expect((await mapState(ev.id, { kind: 'guest' })).tables.find((x) => x.label === 'A1')!.status).toBe('available');
    const [o] = await db.select().from(orders).where(eq(orders.id, d.order.id));
    expect(o.status).toBe('partially_refunded');
  });
});

describe('transfers and price differences', () => {
  it('moves to a cheaper table and credits the difference', async () => {
    const admin = await staff('event_manager');
    const { t, v, res } = await bookedVendor(admin);
    // make A2 cheaper via override
    await db.execute(`update event_tables set price_override_cents = 10000 where id = '${t.A2}'`);
    const tr = await transferReservation(admin, res.id, t.A2, { cheaper: 'credit', pricier: 'payment_link' });
    expect(tr.differenceCents).toBe(-5000);
    const [vv] = await db.select().from(vendors).where(eq(vendors.id, v.vendorId!));
    expect(vv.creditBalanceCents).toBe(5000);
    const [old] = await db.select().from(reservations).where(eq(reservations.id, res.id));
    expect(old.status).toBe('transferred');
    expect(await currentPass(res.id)).toBeNull(); // old QR voided
  });
  it('holds a pricier move until the payment link is paid', async () => {
    const admin = await staff('event_manager');
    const { t, v, res } = await bookedVendor(admin);
    const tr = await transferReservation(admin, res.id, t.B1, { cheaper: 'credit', pricier: 'payment_link' });
    expect(tr.status).toBe('awaiting_payment');
    expect(tr.differenceCents).toBe(7500);
    await payTransferLink(v, tr.id);
    const [done] = await db.select().from(transfers).where(eq(transfers.id, tr.id));
    expect(done.status).toBe('completed');
    expect(await currentPass(done.toReservationId!)).not.toBeNull();
  });
});

describe('check-in and QR validation', () => {
  it('returns ok, already, wrong event, refunded and invalid results', async () => {
    const admin = await staff();
    const door = await staff('checkin_staff');
    const { ev, d, res } = await bookedVendor(admin);
    const token = passToken((await currentPass(res.id))!);
    expect((await scanPass(door, ev.id, token)).result).toBe('ok');
    const again = await scanPass(door, ev.id, token);
    expect(again.result).toBe('already');
    const other = await eventWithTables(admin, ['Z1']);
    expect((await scanPass(door, other.ev.id, token)).result).toBe('wrong_event');
    expect((await scanPass(door, ev.id, token.slice(0, -2) + 'xx')).result).toBe('invalid'); // forged signature
    expect((await scanPass(door, ev.id, 'hello')).result).toBe('invalid');
    if (again.result === 'already') await undoCheckin(door, again.checkinId);
    expect((await arrivals(ev.id)).checkedIn).toBe(0);
    await refundOrder(admin, d.order.id, { amountCents: 15000, destination: 'credit', reason: 'x', cancelReservationIds: [res.id], overrideReason: 'goodwill' });
    expect((await scanPass(door, ev.id, token)).result).toBe('refunded');
  });
  it('supports manual check-in, offline bundles and idempotent sync', async () => {
    const admin = await staff();
    const door = await staff('checkin_staff');
    const { ev, res } = await bookedVendor(admin);
    const extra = await vendor();
    const { t } = { t: Object.fromEntries((await mapState(ev.id, { kind: 'staff' })).tables.map((x) => [x.label, x.id])) };
    const d2 = await createManualOrder(admin, { vendorId: extra.vendorId!, eventId: ev.id, tableIds: [t.A3], method: 'comp', note: '' });
    const bundle = await offlineBundle(ev.id);
    const token = passToken((await currentPass(res.id))!);
    expect(bundle.entries.find((e) => e.reservationId === res.id)!.tokenHash).toBe(tokenHash(token));
    expect(JSON.stringify(bundle)).not.toContain(token); // raw tokens never leave the server
    const scans = [{ clientScanId: 'dev1-1', token, scannedAt: new Date().toISOString() }, { clientScanId: 'dev1-2', reservationId: d2.reservations[0].id, scannedAt: new Date().toISOString(), note: 'arrived late' }];
    const first = await syncOffline(door, ev.id, scans);
    expect(first.map((r) => r.result)).toEqual(['ok', 'ok']);
    const replay = await syncOffline(door, ev.id, scans);
    expect(replay.map((r) => r.result)).toEqual(['already', 'already']);
    expect((await arrivals(ev.id)).checkedIn).toBe(2);
    await expect(manualCheckin(door, ev.id, res.id)).resolves.toMatchObject({ result: 'already' });
  });
});
