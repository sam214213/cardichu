import { PublicFooter, PublicHeader } from '@/components/layout/PublicChrome';
import { EmptyState, buttonClass } from '@/components/ui';
import { EventCard } from '@/components/public/EventCard';
import { listPublicEvents } from '@/server/services/events';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Upcoming card shows' };
const STATES = ['AL','AZ','CA','CO','CT','FL','GA','IL','IN','MA','MD','MI','MN','MO','NC','NJ','NV','NY','OH','OK','OR','PA','SC','TN','TX','UT','VA','WA','WI'];

export default async function EventsPage({ searchParams }: { searchParams: { q?: string; state?: string; when?: string } }) {
  const now = Date.now();
  const to = searchParams.when === '30' ? new Date(now + 30 * 86_400_000) : searchParams.when === '90' ? new Date(now + 90 * 86_400_000) : undefined;
  const events = await listPublicEvents({ q: searchParams.q?.slice(0, 80), state: searchParams.state, to });
  return (
    <>
      <PublicHeader />
      <main className="max-w-6xl mx-auto px-4 py-10">
        <h1 className="text-4xl font-extrabold">Upcoming shows</h1>
        <form className="mt-6 card p-3 flex flex-wrap gap-2 items-end" role="search">
          <label className="flex-1 min-w-[200px]"><span className="sr-only">Search shows</span><input name="q" defaultValue={searchParams.q} className="input" placeholder="Search by show or city" /></label>
          <label><span className="sr-only">State</span><select name="state" defaultValue={searchParams.state ?? ''} className="input w-auto"><option value="">All states</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select></label>
          <label><span className="sr-only">When</span><select name="when" defaultValue={searchParams.when ?? ''} className="input w-auto"><option value="">Any date</option><option value="30">Next 30 days</option><option value="90">Next 90 days</option></select></label>
          <button className={buttonClass('dark')}>Search</button>
        </form>
        <p className="text-sm text-muted mt-4">{events.length} {events.length === 1 ? 'show' : 'shows'}</p>
        <div className="mt-3 grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{events.map((e) => <EventCard key={e.id} e={e} />)}</div>
        {!events.length && <EmptyState title="No shows match those filters" body="Try another state or clear the search." action={<a href="/events" className={buttonClass('secondary', 'sm')}>Clear filters</a>} />}
      </main>
      <PublicFooter />
    </>
  );
}
