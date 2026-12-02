import { requireStaffPage } from '@/server/page-auth';
import { auditLog } from '@/server/services/staff';
import { PageHeader, buttonClass } from '@/components/ui';
import { dateTime } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Audit log' };
export default async function Audit({ searchParams }: { searchParams: { q?: string; action?: string; actor?: string } }) {
  await requireStaffPage('audit.view');
  const rows = await auditLog(searchParams);
  return (
    <>
      <PageHeader title="Audit log" description="Refunds, transfers, price changes, role changes, manual check-ins and every other sensitive action." />
      <form className="flex flex-wrap gap-2 mb-3"><input name="q" defaultValue={searchParams.q} className="input max-w-xs" placeholder="Search summary" /><input name="actor" defaultValue={searchParams.actor} className="input w-48" placeholder="Staff or vendor" /><select name="action" defaultValue={searchParams.action ?? ''} className="input w-auto"><option value="">All actions</option>{['order', 'transfer', 'event', 'floorplan', 'promo', 'staff', 'roles', 'vendor', 'checkin', 'comms', 'credit'].map((a) => <option key={a} value={a}>{a}</option>)}</select><button className={buttonClass('secondary')}>Filter</button></form>
      <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>When</th><th>Who</th><th>Action</th><th>What happened</th></tr></thead><tbody>
        {rows.map((r) => <tr key={r.id}><td className="whitespace-nowrap">{dateTime(r.createdAt)}</td><td className="text-sm">{r.actorLabel}</td><td className="text-xs text-muted">{r.action}</td><td>{r.summary}</td></tr>)}
      </tbody></table></div>
    </>
  );
}
