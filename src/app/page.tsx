import Link from 'next/link';
import { PublicFooter, PublicHeader } from '@/components/layout/PublicChrome';
import { ButtonLink } from '@/components/ui';
import { EventCard } from '@/components/public/EventCard';
import { MiniMap } from '@/components/public/MiniMap';
import { listPublicEvents } from '@/server/services/events';
import { mapState } from '@/server/services/booking';
import { eventDateRange } from '@/shared/format';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const events = await listPublicEvents({ limit: 6 });
  const featured = events.find((e) => e.status === 'sales_open') ?? events[0];
  const live = featured ? await mapState(featured.id, { kind: 'guest' }) : null;
  return (
    <>
      <PublicHeader />
      <main>
        <section className="max-w-6xl mx-auto px-4 pt-12 pb-16 grid lg:grid-cols-[1fr_1.15fr] gap-10 items-center">
          <div>
            <h1 className="text-[44px] sm:text-[56px] leading-[1.02] font-extrabold">Pick your spot on the show floor.</h1>
            <p className="text-lg text-muted mt-5 max-w-[46ch]">Cardichu runs trading card shows across the country. Vendors choose a table on the live map and pay in a minute; collectors see who’s coming and where to find them.</p>
            <div className="flex flex-wrap gap-3 mt-8"><ButtonLink href="/events" size="lg">See upcoming shows</ButtonLink><ButtonLink href="/signup" size="lg" variant="secondary">Sell at a show</ButtonLink></div>
          </div>
          {featured && live?.plan ? (
            <Link href={`/events/${featured.slug}`} className="card p-4 sm:p-5 block hover:border-ink/30 transition-colors" aria-label={`Open the live map for ${featured.name}`}>
              <div className="flex items-baseline justify-between gap-3 mb-3">
                <div><p className="font-display font-bold text-lg leading-tight">{featured.name}</p><p className="text-sm text-muted">{eventDateRange(featured.startsAt, featured.endsAt, featured.timezone)} · {featured.city}, {featured.state}</p></div>
                <p className="text-right shrink-0"><span className="font-display text-3xl font-bold tabular text-success">{live.counts.available ?? 0}</span><span className="block text-xs text-muted">tables open now</span></p>
              </div>
              <MiniMap doc={live.plan.document} widthFt={live.plan.widthFt} lengthFt={live.plan.lengthFt} tables={live.tables} />
              <div className="flex gap-4 mt-3 text-xs text-muted"><span className="inline-flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm border-2 border-status-available bg-white" />Open</span><span className="inline-flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm bg-cobalt" />Booked</span><span className="inline-flex items-center gap-1.5"><span className="w-3 h-2.5 rounded-sm bg-[#FFF1D6] border-2 border-status-hold" />Someone is checking out</span></div>
            </Link>
          ) : <div className="card p-10 text-center text-muted">The next show floor appears here once it is published.</div>}
        </section>

        <section className="max-w-6xl mx-auto px-4">
          <div className="flex items-end justify-between mb-4"><h2 className="text-2xl font-bold">Upcoming shows</h2><Link href="/events" className="link text-[15px]">All shows</Link></div>
          {events.length ? <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">{events.map((e) => <EventCard key={e.id} e={e} />)}</div> : <p className="text-muted">New shows are announced soon.</p>}
        </section>

        <section id="vendors" className="max-w-6xl mx-auto px-4 mt-20 grid md:grid-cols-3 gap-8">
          <div className="md:col-span-1"><h2 className="text-2xl font-bold">For vendors</h2><p className="text-muted mt-2">Everything about your table lives in one dashboard, from booking to load-in.</p><ButtonLink href="/signup" className="mt-5">Create a vendor account</ButtonLink></div>
          <ol className="md:col-span-2 grid sm:grid-cols-3 gap-4">
            {[['Choose your table', 'See every table’s size, tier, price and what’s included. Your pick is held for 10 minutes while you check out.'], ['Pay and get your pass', 'You get a receipt and a QR pass per table straight away. Need to move or cancel? Ask from your dashboard.'], ['Walk in on show day', 'Staff scan your pass at the vendor door. Load-in time, map and announcements are on your dashboard.']].map(([t, b], i) => (
              <li key={t} className="card p-5"><span className="font-display text-sm font-bold text-cobalt">Step {i + 1}</span><h3 className="font-display font-bold text-lg mt-1">{t}</h3><p className="text-sm text-muted mt-1.5">{b}</p></li>
            ))}
          </ol>
        </section>
      </main>
      <PublicFooter />
    </>
  );
}
