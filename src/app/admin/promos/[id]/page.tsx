import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { requireStaffPage } from '@/server/page-auth';
import { redemptionReport } from '@/server/services/promos';
import { db } from '@/server/db/client';
import { promoCodes } from '@/server/db/schema';
import { ButtonLink, Card, PageHeader, Stat } from '@/components/ui';
import { dateTime, money } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Promo code' };
export default async function PromoDetail({ params }: { params: { id: string } }) {
  await requireStaffPage('promos.manage');
  const [p] = await db.select().from(promoCodes).where(eq(promoCodes.id, params.id)); if (!p) notFound();
  const rows = await redemptionReport(p.id); const live = rows.filter((r) => !r.reversedAt);
  return (
    <>
      <PageHeader title={p.code} description={p.description} back={{ href: '/admin/promos', label: 'Promo codes' }} actions={<ButtonLink variant="secondary" href={`/api/v1/admin/promos/${p.id}/redemptions?format=csv`}>Export CSV</ButtonLink>} />
      <div className="grid grid-cols-3 gap-3 mb-6"><Stat label="Redemptions" value={live.length} /><Stat label="Discount given" value={money(live.reduce((a, r) => a + r.discountCents, 0))} /><Stat label="Revenue from these orders" value={money(live.reduce((a, r) => a + r.orderTotal, 0))} /></div>
      <Card pad={false} className="overflow-x-auto"><table className="table-base"><thead><tr><th>When</th><th>Vendor</th><th>Order</th><th className="text-right">Discount</th><th>Note</th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.id}><td>{dateTime(r.createdAt)}</td><td>{r.vendorName}</td><td><Link className="link" href={`/admin/orders/${r.orderId}`}>{r.orderNumber}</Link></td><td className="text-right tabular">{money(r.discountCents)}</td><td className="text-muted">{r.reversedAt ? 'Use restored (refund or failed payment)' : ''}</td></tr>)}
        {!rows.length && <tr><td colSpan={5} className="text-muted">Not used yet.</td></tr>}
      </tbody></table></Card>
    </>
  );
}
