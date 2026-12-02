import Link from 'next/link';
import { notFound } from 'next/navigation';
import { desc, eq, inArray, gte } from 'drizzle-orm';
import { requireStaffPage } from '@/server/page-auth';
import { getOrderDetail } from '@/server/services/checkout';
import { db } from '@/server/db/client';
import { events, refunds } from '@/server/db/schema';
import { Badge, Card, PageHeader, StatusBadge } from '@/components/ui';
import { ActionButton } from '@/components/ui/client';
import { RefundPanel, TransferPanel } from '@/components/admin/forms';
import { dateTime, money } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Order' };
export default async function OrderDetail({ params }: { params: { id: string } }) {
  const s = await requireStaffPage('orders.view');
  const d = await getOrderDetail(params.id).catch(() => null); if (!d) notFound();
  const refundRows = await db.select().from(refunds).where(eq(refunds.orderId, d.order.id)).orderBy(desc(refunds.createdAt));
  const upcoming = await db.select({ id: events.id, name: events.name, slug: events.slug }).from(events).where(inArray(events.status, ['published', 'sales_open', 'sold_out'])).then((r) => r);
  void gte;
  const active = d.reservations.filter((r) => r.status === 'active');
  return (
    <>
      <PageHeader title={`Order ${d.order.number}`} back={{ href: '/admin/orders', label: 'Orders' }} description={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={d.order.status} /><Link className="link" href={`/admin/vendors/${d.vendor.id}`}>{d.vendor.businessName}</Link> · {d.event.name} · {dateTime(d.order.createdAt, d.event.timezone)}</span>}
        actions={s.permissions.has('orders.manage') ? <ActionButton path={`admin/orders/${d.order.id}/resend`} label="Resend confirmation & QR" success="Confirmation resent" size="md" /> : undefined} />
      <div className="grid xl:grid-cols-[1fr_420px] gap-6">
        <div className="space-y-6">
          <Card>
            <table className="table-base"><thead><tr><th>Item</th><th className="text-right">Unit</th><th className="text-right">Discount</th><th className="text-right">Total</th></tr></thead><tbody>
              {d.items.map((i) => <tr key={i.id}><td>{i.description}{i.quantity > 1 ? ` × ${i.quantity}` : ''}</td><td className="text-right tabular">{money(i.unitPriceCents)}</td><td className="text-right tabular">{i.discountCents ? `−${money(i.discountCents)}` : ''}</td><td className="text-right tabular">{money(i.totalCents)}</td></tr>)}
              <tr><td colSpan={3} className="text-right">Tax</td><td className="text-right tabular">{money(d.order.taxCents)}</td></tr>
              <tr><td colSpan={3} className="text-right">Credit applied</td><td className="text-right tabular">{money(d.order.creditAppliedCents)}</td></tr>
              <tr><td colSpan={3} className="text-right font-semibold">Total</td><td className="text-right tabular font-semibold">{money(d.order.totalCents)}</td></tr>
              <tr><td colSpan={3} className="text-right">Refunded</td><td className="text-right tabular">{money(d.order.refundedCents)}</td></tr>
            </tbody></table>
            <p className="text-sm text-muted mt-3">Payment: {d.order.paymentProvider === 'dev' ? <Badge tone="amber">development adapter — simulated, no money moved</Badge> : `${d.order.paymentProvider} / ${d.order.paymentMethod}`} {d.order.paymentRef && `· ${d.order.paymentRef}`} · source {d.order.source}{d.order.notes ? ` · ${d.order.notes}` : ''}</p>
          </Card>
          <section><h2 className="text-lg font-bold mb-2">Tables</h2><Card pad={false} className="overflow-x-auto"><table className="table-base"><thead><tr><th>Table</th><th>Event</th><th>Status</th><th className="text-right">Paid (after discounts)</th></tr></thead><tbody>
            {d.reservations.map((r) => <tr key={r.id}><td className="font-medium">{r.label}</td><td>{r.eventName}</td><td><StatusBadge status={r.status} /></td><td className="text-right tabular">{money(r.amountPaidCents)}</td></tr>)}</tbody></table></Card></section>
          {refundRows.length > 0 && <section><h2 className="text-lg font-bold mb-2">Refund history</h2><ul className="text-sm space-y-1">{refundRows.map((r) => <li key={r.id}>{dateTime(r.createdAt, d.event.timezone)} ·{money(r.amountCents)} to {r.destination} · {r.reason}{r.overrideReason ? ` (override: ${r.overrideReason})` : ''}</li>)}</ul></section>}
        </div>
        <aside className="space-y-6">
          {s.permissions.has('refunds.manage') && ['paid', 'partially_refunded'].includes(d.order.status) && <Card><p className="font-semibold mb-3">Refund</p><RefundPanel orderId={d.order.id} reservations={d.reservations} remainingCents={d.order.totalCents - d.order.refundedCents} /></Card>}
          {s.permissions.has('transfers.manage') && active.map((r) => <Card key={r.id}><p className="font-semibold mb-3">Move {r.label} to another table</p><TransferPanel reservationId={r.id} currentEventId={r.eventId} events={upcoming} /></Card>)}
        </aside>
      </div>
    </>
  );
}
