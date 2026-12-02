import Link from 'next/link';
import { requireStaffPage } from '@/server/page-auth';
import { dashboard } from '@/server/services/reports';
import { Notice, PageHeader, Stat, StatusBadge, ButtonLink } from '@/components/ui';
import { eventDateRange, money, shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Home' };
export default async function AdminHome({ searchParams }: { searchParams: { denied?: string } }) {
  const s = await requireStaffPage();
  if (!s.permissions.has('events.view')) return <><PageHeader title={`Hi ${s.name.split(' ')[0]}`} /><Notice>Your role only uses the check-in app. <Link className="underline" href="/checkin">Open check-in</Link></Notice></>;
  const d = await dashboard();
  return (
    <>
      {searchParams.denied && <div className="mb-4"><Notice tone="amber">Your role doesn’t include that page.</Notice></div>}
      <PageHeader title="Home" description="How every show is selling right now." actions={s.permissions.has('events.manage') ? <ButtonLink href="/admin/events/new">New event</ButtonLink> : undefined} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
        <Stat label="Revenue, last 90 days" value={money(d.totals.revenue - d.totals.refunds)} sub={`${d.totals.orders} paid orders · ${money(d.totals.refunds)} refunded`} />
        <Stat label="Waiting on payment" value={d.totals.pending_orders + d.totals.awaiting_transfers} sub="Pending orders and transfer payment links" />
        <Stat label="Needs a decision" value={d.totals.open_requests + d.totals.pending_apps + d.totals.pending_docs} sub={`${d.totals.open_requests} requests · ${d.totals.pending_apps} applications · ${d.totals.pending_docs} documents`} />
        <Stat label="Vendor credit outstanding" value={money(d.totals.credit_outstanding)} />
      </div>
      <h2 className="text-xl font-bold mb-3">Upcoming events</h2>
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4 mb-10">{d.upcoming.map((e) => {
        const pct = e.total ? Math.round((e.sold / e.total) * 100) : 0;
        return <Link key={e.id} href={`/admin/events/${e.id}`} className="card p-5 hover:border-ink/30">
          <div className="flex justify-between gap-2"><p className="text-sm text-muted">{eventDateRange(e.starts_at, e.starts_at, e.timezone)} · {e.city}, {e.state}</p><StatusBadge status={e.status} /></div>
          <p className="font-display text-lg font-bold mt-1">{e.name}</p>
          <div className="mt-4 h-2 rounded-full bg-paper overflow-hidden" role="img" aria-label={`${pct}% sold`}><div className="h-full bg-cobalt" style={{ width: `${pct}%` }} /></div>
          <p className="text-sm mt-2 tabular"><strong>{e.sold}</strong> of {e.total} tables sold{e.held ? ` · ${e.held} on hold` : ''} · {money(e.revenue)}</p>
        </Link>;
      })}{!d.upcoming.length && <p className="text-muted">No upcoming events.</p>}</div>
      <h2 className="text-xl font-bold mb-3">Latest orders</h2>
      <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Order</th><th>Vendor</th><th>Event</th><th>Date</th><th>Status</th><th className="text-right">Total</th></tr></thead><tbody>
        {d.recentOrders.map((o) => <tr key={o.id}><td className="whitespace-nowrap"><Link className="link" href={`/admin/orders/${o.id}`}>{o.number}</Link></td><td>{o.business_name}</td><td>{o.event_name}</td><td className="whitespace-nowrap">{shortDate(o.created_at)}</td><td><StatusBadge status={o.status} /></td><td className="text-right tabular">{money(o.total_cents)}</td></tr>)}
      </tbody></table></div>
    </>
  );
}
