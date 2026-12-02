import { notFound } from 'next/navigation';
import { requireVendorPage } from '@/server/page-auth';
import { assertVendorOwnsOrder, getOrderDetail } from '@/server/services/checkout';
import { currentPass, passToken, qrDataUrl } from '@/server/services/passes';
import { Card, Notice, PageHeader, StatusBadge } from '@/components/ui';
import { PrintButton } from '@/components/vendor/PrintButton';
import { dateTime, money } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Order' };
export default async function OrderPage({ params, searchParams }: { params: { id: string }; searchParams: { new?: string } }) {
  const a = await requireVendorPage();
  const d = await getOrderDetail(params.id).catch(() => null);
  if (!d) notFound();
  try { assertVendorOwnsOrder(a, d.order); } catch { notFound(); }
  const passes = await Promise.all(d.reservations.filter((r) => r.status === 'active').map(async (r) => { const p = await currentPass(r.id); return { r, qr: p ? await qrDataUrl(passToken(p)) : null }; }));
  return (
    <div className="max-w-3xl">
      {searchParams.new && <div className="mb-6"><Notice tone="green" title="You’re booked">Your receipt and QR passes are below and in your email.</Notice></div>}
      <PageHeader title={`Order ${d.order.number}`} description={`${d.event.name} · ${dateTime(d.order.createdAt, d.event.timezone)}`} back={{ href: '/vendor', label: 'Dashboard' }} actions={<PrintButton />} />
      <div className="grid sm:grid-cols-2 gap-4 mb-6">{passes.map(({ r, qr }) => (
        <div key={r.id} className="card p-5 flex items-center gap-4 break-inside-avoid">
          {qr && <div className="foil-edge rounded-[16px] bg-white p-2 shrink-0"><img src={qr} alt={`QR pass for table ${r.label}`} className="w-28 h-28" /></div>}
          <div><p className="text-sm text-muted">Vendor pass</p><p className="font-display text-3xl font-extrabold">{r.label}</p><p className="text-sm">{d.event.name}</p><p className="text-sm text-muted">Load-in {d.event.loadInAt ? dateTime(d.event.loadInAt, d.event.timezone) : 'TBA'}</p></div>
        </div>
      ))}</div>
      <Card>
        <div className="flex justify-between mb-3"><p className="font-semibold">Receipt</p><StatusBadge status={d.order.status} /></div>
        <table className="table-base"><tbody>
          {/* Lines at full price; the discount is shown once below. (item.totalCents is stored after its share of the
              discount, so showing it here and subtracting the discount again made the receipt not add up.) */}
          {d.items.map((i) => <tr key={i.id}><td>{i.description}{i.quantity > 1 ? ` × ${i.quantity}` : ''}</td><td className="text-right tabular">{money(i.unitPriceCents * i.quantity)}</td></tr>)}
          {d.order.discountCents > 0 && <tr><td className="text-success">Discount</td><td className="text-right tabular text-success">−{money(d.order.discountCents)}</td></tr>}
          {d.order.taxCents > 0 && <tr><td>Sales tax</td><td className="text-right tabular">{money(d.order.taxCents)}</td></tr>}
          <tr><td className="font-semibold">Total</td><td className="text-right tabular font-semibold">{money(d.order.totalCents)}</td></tr>
          {d.order.creditAppliedCents > 0 && <tr><td>Paid with account credit</td><td className="text-right tabular">−{money(d.order.creditAppliedCents)}</td></tr>}
          {d.order.creditAppliedCents > 0 && <tr><td>Paid by card</td><td className="text-right tabular">{money(d.order.amountDueCents)}</td></tr>}
          {d.order.refundedCents > 0 && <tr><td>Refunded</td><td className="text-right tabular">−{money(d.order.refundedCents)}</td></tr>}
        </tbody></table>
        <p className="text-xs text-muted mt-3">Paid via {d.order.paymentProvider === 'dev' ? 'development payment adapter (simulated — no money moved)' : d.order.paymentMethod}{d.order.paymentRef ? ` · ref ${d.order.paymentRef}` : ''}</p>
      </Card>
    </div>
  );
}
