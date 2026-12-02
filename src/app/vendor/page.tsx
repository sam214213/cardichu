import Link from 'next/link';
import { requireVendorPage } from '@/server/page-auth';
import { vendorDashboard } from '@/server/services/vendors';
import { qrDataUrl } from '@/server/services/passes';
import { ButtonLink, Card, EmptyState, PageHeader, Stat, StatusBadge } from '@/components/ui';
import { RequestChange } from '@/components/vendor/forms';
import { MiniMap } from '@/components/public/MiniMap';
import { mapState } from '@/server/services/booking';
import { dateTime, eventDateRange, money, shortDate } from '@/shared/format';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Vendor dashboard' };

export default async function VendorHome() {
  const actor = await requireVendorPage();
  if (actor.memberRole !== 'owner' && !actor.memberPermissions.viewReservations) return <EmptyState title="You’re on the team" body="The account owner hasn’t shared reservations with you yet." />;
  const d = await vendorDashboard(actor);
  const owner = actor.memberRole === 'owner';
  const withQr = await Promise.all(d.upcoming.map(async (u) => ({ ...u, qr: u.passToken ? await qrDataUrl(u.passToken) : null })));
  // One floor map per upcoming show with this vendor's tables highlighted (PDF Module 3: "table number, location on map").
  const showIds = [...new Set(withQr.map((u) => u.ev.id))];
  const maps = (await Promise.all(showIds.map(async (id) => {
    const s = await mapState(id, { kind: 'vendor', vendorId: actor.vendorId });
    return s.plan ? { ev: s.event, plan: s.plan, tables: s.tables, mine: s.tables.filter((t) => t.mine === 'booked').map((t) => t.label) } : null;
  }))).filter((m): m is NonNullable<typeof m> => !!m && m.mine.length > 0);
  return (
    <>
      <PageHeader title={d.vendor.businessName} description={`Signed in as ${actor.name}${owner ? '' : ' (team member)'}`} actions={<ButtonLink href="/events">Book another show</ButtonLink>} />
      <div className="grid sm:grid-cols-3 gap-3 mb-8">
        <Stat label="Upcoming tables" value={d.upcoming.length} />
        <Stat label="Account credit" value={money(d.vendor.creditBalanceCents)} sub="Applies automatically at checkout if you choose" />
        <Stat label="Orders" value={d.recentOrders.length} />
      </div>
      {d.announcements.length > 0 && <section className="mb-8"><h2 className="text-xl font-bold mb-3">From Cardichu</h2><div className="space-y-2">{d.announcements.map((a) => <Card key={a.id}><p className="font-semibold">{a.title}</p><p className="text-[15px] mt-1 whitespace-pre-line">{a.body}</p><p className="text-xs text-muted mt-2">{shortDate(a.createdAt)}</p></Card>)}</div></section>}
      <section className="mb-10">
        <h2 className="text-xl font-bold mb-3">Your upcoming shows</h2>
        {withQr.length ? <div className="grid md:grid-cols-2 gap-4">{withQr.map((u) => (
          <article key={u.r.id} className="card p-5 flex gap-5">
            <div className="flex-1 min-w-0">
              <p className="text-sm text-muted">{eventDateRange(u.ev.startsAt, u.ev.endsAt, u.ev.timezone)} · {u.ev.city}, {u.ev.state}</p>
              <h3 className="font-display text-lg font-bold leading-tight"><Link href={`/events/${u.ev.slug}`} className="hover:text-cobalt">{u.ev.name}</Link></h3>
              <p className="font-display text-4xl font-extrabold mt-2 tabular">{u.label}</p>
              <p className="text-sm mt-1">{u.venueName ?? ''}</p>
              <p className="text-sm text-muted">Load-in {u.ev.loadInAt ? dateTime(u.ev.loadInAt, u.ev.timezone) : 'TBA'}</p>
              {u.checkedInAt && <p className="text-sm text-success mt-1">Checked in {dateTime(u.checkedInAt, u.ev.timezone)}</p>}
              {u.r.status === 'pending' && <p className="text-sm text-warn mt-1">Waiting for payment</p>}
              {owner && u.r.status === 'active' && (u.openRequest
                ? <p className="text-sm text-warn mt-3" role="status">{u.openRequest.kind === 'refund' ? 'Refund' : 'Move'} requested {dateTime(u.openRequest.createdAt, u.ev.timezone)}. Cardichu staff will reply by email.</p>
                : <div className="mt-3"><RequestChange reservationId={u.r.id} label={u.label} /></div>)}
            </div>
            {u.qr && <div className="shrink-0 text-center"><div className="foil-edge rounded-[16px] bg-white p-2"><img src={u.qr} alt={`QR pass for table ${u.label}`} className="w-32 h-32" /></div><p className="text-xs text-muted mt-1.5">Show at the vendor door</p></div>}
          </article>
        ))}</div> : <EmptyState title="No shows booked yet" body="Pick a show, choose your table on the map and your pass shows up here." action={<ButtonLink href="/events">Browse shows</ButtonLink>} />}
        {maps.map((m) => (
          <Card key={m.ev.id} className="mt-4">
            <div className="flex flex-wrap justify-between gap-2 mb-3"><p className="font-semibold">Where you are at {m.ev.name}</p><p className="text-sm text-muted">Your table{m.mine.length > 1 ? 's' : ''}: <span className="font-semibold text-cobalt">{m.mine.join(', ')}</span></p></div>
            <div className="max-w-xl"><MiniMap doc={m.plan.document} widthFt={m.plan.widthFt} lengthFt={m.plan.lengthFt} tables={m.tables} highlightMine /></div>
            <Link href={`/events/${m.ev.slug}`} className="link text-sm mt-2 inline-block">Open the full show map</Link>
          </Card>
        ))}
      </section>
      <section>
        <h2 className="text-xl font-bold mb-3">Orders and receipts</h2>
        {d.recentOrders.length ? <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Order</th><th>Show</th><th>Date</th><th>Status</th><th className="text-right">Total</th></tr></thead><tbody>
          {d.recentOrders.map(({ o, eventName, eventTimezone }) => <tr key={o.id}><td className="whitespace-nowrap"><Link className="link font-medium" href={`/vendor/orders/${o.id}`}>{o.number}</Link></td><td>{eventName}</td><td className="whitespace-nowrap">{shortDate(o.createdAt, eventTimezone)}</td><td><StatusBadge status={o.status} /></td><td className="text-right tabular">{o.refundedCents > 0 ? <>{money(o.totalCents - o.refundedCents)}<span className="block text-xs text-muted">{money(o.refundedCents)} refunded</span></> : money(o.totalCents)}</td></tr>)}
        </tbody></table></div> : <p className="text-muted">No orders yet.</p>}
      </section>
    </>
  );
}
