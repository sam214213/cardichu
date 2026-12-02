import Link from 'next/link';
import { inArray } from 'drizzle-orm';
import { requireStaffPage } from '@/server/page-auth';
import { listPromos } from '@/server/services/promos';
import { db } from '@/server/db/client';
import { events } from '@/server/db/schema';
import { Card, PageHeader, StatusBadge, buttonClass } from '@/components/ui';
import { ActionButton } from '@/components/ui/client';
import { BulkPromoForm, PromoForm } from '@/components/admin/forms';
import { money, shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Promo codes' };
export default async function Promos({ searchParams }: { searchParams: { q?: string } }) {
  await requireStaffPage('promos.manage');
  const [rows, evs] = await Promise.all([listPromos(searchParams.q), db.select({ id: events.id, name: events.name }).from(events).where(inArray(events.status, ['draft', 'published', 'sales_open', 'sold_out']))]);
  const desc = (p: (typeof rows)[number]) => p.discountType === 'percent' ? `${p.amount}% off` : p.discountType === 'fixed' ? `${money(p.amount)} off` : p.discountType === 'free_table' ? 'Free table' : 'Free add-on';
  return (
    <>
      <PageHeader title="Promo codes" />
      <Card className="mb-6"><p className="font-semibold mb-3">New code</p><PromoForm events={evs} /></Card>
      <Card className="mb-6"><p className="font-semibold mb-3">Bulk single-use codes</p><BulkPromoForm /></Card>
      <form className="flex gap-2 mb-3"><input name="q" defaultValue={searchParams.q} className="input max-w-xs" placeholder="Search codes" /><button className={buttonClass('secondary')}>Search</button></form>
      <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Code</th><th>Discount</th><th>Used</th><th>Per vendor</th><th>Ends</th><th>Status</th><th /></tr></thead><tbody>
        {rows.map((p) => <tr key={p.id}><td><Link className="link font-medium" href={`/admin/promos/${p.id}`}>{p.code}</Link><span className="block text-xs text-muted">{p.description}</span></td><td>{desc(p)}</td><td className="tabular">{p.usesCount}{p.usageLimit != null ? ` / ${p.usageLimit}` : ' / ∞'}</td><td>{p.perVendorLimit ?? '∞'}</td><td>{p.endsAt ? shortDate(p.endsAt) : 'No expiry'}</td><td><StatusBadge status={p.status} /></td><td className="text-right"><ActionButton path={`admin/promos/${p.id}/pause`} body={{ paused: !p.paused }} label={p.paused ? 'Resume' : 'Pause'} success={p.paused ? 'Resumed' : 'Paused'} /></td></tr>)}
      </tbody></table></div>
    </>
  );
}
