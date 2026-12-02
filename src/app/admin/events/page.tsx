import Link from 'next/link';
import { requireStaffPage } from '@/server/page-auth';
import { listStaffEvents } from '@/server/services/events';
import { ButtonLink, EmptyState, PageHeader, StatusBadge, buttonClass } from '@/components/ui';
import { eventDateRange, money } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Events' };
export default async function Events({ searchParams }: { searchParams: { q?: string; status?: string } }) {
  const s = await requireStaffPage('events.view');
  const rows = await listStaffEvents(searchParams);
  return (
    <>
      <PageHeader title="Events" actions={s.permissions.has('events.manage') ? <ButtonLink href="/admin/events/new">New event</ButtonLink> : undefined} />
      <form className="flex flex-wrap gap-2 mb-4"><input name="q" defaultValue={searchParams.q} className="input max-w-xs" placeholder="Search name or city" /><select name="status" defaultValue={searchParams.status ?? ''} className="input w-auto"><option value="">All but archived</option>{['draft', 'published', 'sales_open', 'sold_out', 'completed', 'archived', 'all'].map((x) => <option key={x} value={x}>{x.replace('_', ' ')}</option>)}</select><button className={buttonClass('secondary')}>Filter</button></form>
      {rows.length ? <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Event</th><th>Dates</th><th>Status</th><th>Tables sold</th><th className="text-right">Net revenue</th><th /></tr></thead><tbody>
        {rows.map((e) => <tr key={e.id}><td><Link className="link font-medium" href={`/admin/events/${e.id}`}>{e.name}</Link><span className="block text-xs text-muted">{e.city}, {e.state}</span></td><td className="whitespace-nowrap">{eventDateRange(e.startsAt, e.endsAt, e.timezone)}</td><td><StatusBadge status={e.status} /></td><td className="tabular">{e.soldTables} / {e.totalTables}</td><td className="text-right tabular">{money(e.revenueCents)}</td><td className="text-right">{e.floorPlanId && <Link className="link text-sm" href={`/admin/floor-plans/${e.floorPlanId}`}>Floor plan</Link>}</td></tr>)}
      </tbody></table></div> : <EmptyState title="No events yet" body="Create your first show, then design its floor plan." action={<ButtonLink href="/admin/events/new">New event</ButtonLink>} />}
    </>
  );
}
