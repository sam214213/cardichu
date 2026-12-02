import Link from 'next/link';
import { notFound } from 'next/navigation';
import { asc, eq } from 'drizzle-orm';
import { requireStaffPage } from '@/server/page-auth';
import { getEvent, listAddons, listVenues } from '@/server/services/events';
import { mapState } from '@/server/services/booking';
import { listApplications } from '@/server/services/vendors';
import { arrivals } from '@/server/services/checkin';
import { db } from '@/server/db/client';
import { vendors } from '@/server/db/schema';
import { ButtonLink, Card, PageHeader, Stat, StatusBadge } from '@/components/ui';
import { ActionButton } from '@/components/ui/client';
import { AddonManager, CloneEventButton, EventForm, TablesBoard } from '@/components/admin/forms';
import { eventToForm } from '@/components/admin/event-form';
import { money } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Event' };
const NEXT: Record<string, [string, string][]> = { draft: [['published', 'Publish'], ['sales_open', 'Publish and open sales']], published: [['sales_open', 'Open table sales'], ['draft', 'Back to draft']], sales_open: [['sold_out', 'Mark sold out'], ['published', 'Pause sales'], ['completed', 'Mark completed']], sold_out: [['sales_open', 'Reopen sales'], ['completed', 'Mark completed']], completed: [['archived', 'Archive']], archived: [['draft', 'Restore as draft']] };
export default async function EventDetail({ params }: { params: { id: string } }) {
  const s = await requireStaffPage('events.view');
  const ev = await getEvent(params.id).catch(() => null); if (!ev) notFound();
  const [state, addons, venues, apps, arr, vlist] = await Promise.all([mapState(ev.id, { kind: 'staff' }), listAddons(ev.id), listVenues(), listApplications(ev.id), arrivals(ev.id), db.select({ id: vendors.id, businessName: vendors.businessName }).from(vendors).where(eq(vendors.status, 'active')).orderBy(asc(vendors.businessName))]);
  const can = (p: Parameters<typeof s.permissions.has>[0]) => s.permissions.has(p);
  const revenue = state.tables.filter((t) => t.status === 'sold').reduce((a, t) => a + t.priceCents, 0);
  return (
    <>
      <PageHeader title={ev.name} back={{ href: '/admin/events', label: 'Events' }} description={<span className="inline-flex items-center gap-2"><StatusBadge status={ev.status} /> <Link className="link" href={`/events/${ev.slug}`}>Public page</Link></span>}
        actions={<>{ev.floorPlanId && <ButtonLink href={`/admin/floor-plans/${ev.floorPlanId}`}>Design floor plan</ButtonLink>}{can('events.manage') && (NEXT[ev.status] ?? []).map(([st, label]) => <ActionButton key={st} size="md" path={`admin/events/${ev.id}/status`} body={{ status: st }} label={label} success={`Event is now ${st.replace('_', ' ')}`} />)}{can('events.manage') && <CloneEventButton eventId={ev.id} name={ev.name} />}</>} />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
        <Stat label="Tables" value={state.tables.length} /><Stat label="Sold" value={state.counts.sold ?? 0} /><Stat label="On hold" value={state.counts.on_hold ?? 0} /><Stat label="Open" value={state.counts.available ?? 0} /><Stat label="Checked in" value={`${arr.checkedIn} / ${arr.expected}`} />
      </div>
      <section className="mb-8"><h2 className="text-xl font-bold mb-3">Tables and sales</h2><TablesBoard eventId={ev.id} plan={state.plan} tables={state.tables} vendors={vlist} canAssign={can('orders.manage')} /><p className="text-sm text-muted mt-2">Sold value at current prices: {money(revenue)}. Price phase: {state.phase}.</p></section>
      {ev.purchaseMode === 'approval' && <section className="mb-8"><h2 className="text-xl font-bold mb-3">Applications</h2><Card pad={false} className="overflow-x-auto"><table className="table-base"><thead><tr><th>Vendor</th><th>Message</th><th>Status</th><th /></tr></thead><tbody>
        {apps.map(({ a, vendorName }) => <tr key={a.id}><td>{vendorName}</td><td className="max-w-md">{a.message || '—'}</td><td><StatusBadge status={a.status} /></td><td className="text-right whitespace-nowrap">{a.status === 'pending' && can('vendors.manage') && <><ActionButton path={`admin/applications/${a.id}`} body={{ status: 'approved' }} label="Approve" success="Approved and emailed" /> <ActionButton path={`admin/applications/${a.id}`} body={{ status: 'declined' }} label="Decline" variant="ghost" success="Declined" /></>}</td></tr>)}
        {!apps.length && <tr><td colSpan={4} className="text-muted">No applications yet.</td></tr>}
      </tbody></table></Card></section>}
      <div className="grid xl:grid-cols-[1fr_380px] gap-6">
        <section><h2 className="text-xl font-bold mb-3">Event details</h2><Card><EventForm eventId={ev.id} canEdit={can('events.manage')} venues={venues} initial={eventToForm(ev as unknown as Record<string, unknown>, { cancellationPolicy: '', transferPolicy: '' })} /></Card></section>
        <section><h2 className="text-xl font-bold mb-3">Paid add-ons</h2><Card><AddonManager eventId={ev.id} addons={addons} canEdit={can('events.manage')} /></Card>
          <h2 className="text-xl font-bold mb-3 mt-6">Show day</h2><Card className="space-y-2 text-sm"><p>{arr.checkedIn} of {arr.expected} tables checked in.</p>{arr.sections.map((x) => <p key={x.name} className="tabular">Row {x.name}: {x.checkedIn}/{x.expected}</p>)}<Link className="link" href={`/checkin?event=${ev.id}`}>Open the check-in app</Link></Card></section>
      </div>
    </>
  );
}
