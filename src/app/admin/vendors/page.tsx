import Link from 'next/link';
import { requireStaffPage } from '@/server/page-auth';
import { listVendorsForStaff } from '@/server/services/vendors';
import { Badge, EmptyState, PageHeader, StatusBadge, buttonClass } from '@/components/ui';
import { money } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Vendors' };
export default async function Vendors({ searchParams }: { searchParams: { q?: string; status?: string; tag?: string } }) {
  await requireStaffPage('vendors.view');
  const rows = await listVendorsForStaff(searchParams);
  return (
    <>
      <PageHeader title="Vendors" description={`${rows.length} vendors`} />
      <form className="flex flex-wrap gap-2 mb-4"><input name="q" defaultValue={searchParams.q} className="input max-w-xs" placeholder="Business, contact or email" /><select name="status" defaultValue={searchParams.status ?? ''} className="input w-auto"><option value="">Any status</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="banned">Banned</option></select><input name="tag" defaultValue={searchParams.tag} className="input w-36" placeholder="Tag" /><button className={buttonClass('secondary')}>Filter</button></form>
      {rows.length ? <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Business</th><th>Contact</th><th>Status</th><th>Active tables</th><th>Credit</th><th>Tags</th></tr></thead><tbody>
        {rows.map((v) => <tr key={v.id}><td><Link className="link font-medium" href={`/admin/vendors/${v.id}`}>{v.businessName}</Link>{v.pendingDocs > 0 && <span className="ml-2"><Badge tone="amber">{v.pendingDocs} doc to review</Badge></span>}</td><td>{v.contactName}<span className="block text-xs text-muted">{v.contactEmail}</span></td><td><StatusBadge status={v.status} /></td><td className="tabular">{v.bookings}</td><td className="tabular">{money(v.creditBalanceCents)}</td><td className="space-x-1">{v.tags.map((t) => <Badge key={t}>{t}</Badge>)}</td></tr>)}
      </tbody></table></div> : <EmptyState title="No vendors match" />}
    </>
  );
}
