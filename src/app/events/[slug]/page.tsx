import { notFound } from 'next/navigation';
import { PublicFooter, PublicHeader } from '@/components/layout/PublicChrome';
import { ButtonLink, Notice } from '@/components/ui';
import { GuestMap } from '@/components/public/GuestMap';
import { getEventBySlug } from '@/server/services/events';
import { mapState } from '@/server/services/booking';
import { AppError } from '@/server/lib/errors';
import { dateTime, eventDateRange, money } from '@/shared/format';
import { fileUrl } from '@/server/services/files';

export const dynamic = 'force-dynamic';

async function load(slug: string) {
  try { return await getEventBySlug(slug); } catch (e) { if (e instanceof AppError && e.status === 404) notFound(); throw e; }
}
export async function generateMetadata({ params }: { params: { slug: string } }) {
  const { event } = await load(params.slug); return { title: event.name, description: event.description.replace('[Sample data] ', '').slice(0, 160) };
}

export default async function EventPage({ params }: { params: { slug: string } }) {
  const { event: ev, venue } = await load(params.slug);
  const s = await mapState(ev.id, { kind: 'guest' });
  const open = s.counts.available ?? 0;
  // Price range of the tables actually on sale now (current pricing phase and per-table overrides), not regular tier prices.
  const forSale = s.tables.filter((t) => t.status === 'available');
  const prices = (forSale.length ? forSale : s.tables).map((t) => t.priceCents);
  const jsonLd = { '@context': 'https://schema.org', '@type': 'Event', name: ev.name, startDate: ev.startsAt.toISOString(), endDate: ev.endsAt.toISOString(), eventStatus: 'https://schema.org/EventScheduled', eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode', location: { '@type': 'Place', name: venue?.name ?? ev.city, address: { '@type': 'PostalAddress', streetAddress: venue?.address, addressLocality: ev.city, addressRegion: ev.state, postalCode: venue?.zip } }, description: ev.description, organizer: { '@type': 'Organization', name: 'Cardichu' } };
  return (
    <>
      <PublicHeader />
      <main>
        <section className="bg-ink text-white">
          <div className="max-w-6xl mx-auto px-4 py-10 grid md:grid-cols-[1fr_auto] gap-6 items-end" style={ev.bannerKey ? { backgroundImage: `linear-gradient(90deg,#171A33 35%,rgba(23,26,51,.6)),url(${fileUrl(ev.bannerKey)})`, backgroundSize: 'cover' } : undefined}>
            <div>
              <p className="text-white/70">{eventDateRange(ev.startsAt, ev.endsAt, ev.timezone)} · {ev.city}, {ev.state}</p>
              <h1 className="text-4xl sm:text-5xl font-extrabold mt-1">{ev.name}</h1>
              <p className="text-white/80 mt-3 max-w-2xl">{ev.description}</p>
            </div>
            <div className="flex flex-col gap-2 md:items-end">
              {s.sales.open ? <ButtonLink href={`/vendor/book/${ev.slug}`} size="lg">{ev.purchaseMode === 'approval' ? 'Apply for a table' : 'Book a table'}</ButtonLink>
                : ev.status === 'sold_out' ? <ButtonLink href={`/vendor/book/${ev.slug}`} size="lg" variant="secondary">Join the waitlist</ButtonLink> : null}
              <p className="text-sm text-white/70">{s.sales.open ? `${open} of ${s.tables.length} tables open${prices.length ? ` · ${money(Math.min(...prices))}–${money(Math.max(...prices))}` : ''}` : s.sales.reason}</p>
            </div>
          </div>
        </section>
        <div className="max-w-6xl mx-auto px-4 py-8 grid lg:grid-cols-[1fr_320px] gap-8">
          <section aria-labelledby="map-h">
            <h2 id="map-h" className="text-2xl font-bold mb-3">Vendor map</h2>
            {s.plan ? <GuestMap plan={s.plan} tables={s.tables} /> : <Notice>The floor plan will be published soon.</Notice>}
          </section>
          <aside className="space-y-4">
            <div className="card p-5 space-y-3 text-[15px]">
              <div><p className="text-sm text-muted">Show hours</p><p>{ev.showHours || `${dateTime(ev.startsAt, ev.timezone)} – ${dateTime(ev.endsAt, ev.timezone)}`}</p></div>
              {venue && <div><p className="text-sm text-muted">Venue</p><p className="font-medium">{venue.name}</p><p>{venue.address}, {venue.city}, {venue.state} {venue.zip}</p>{venue.parking && <p className="text-sm text-muted mt-1">Parking: {venue.parking}</p>}</div>}
              {ev.loadInAt && <div><p className="text-sm text-muted">Vendor load-in</p><p>{dateTime(ev.loadInAt, ev.timezone)}</p></div>}
              {ev.loadOutAt && <div><p className="text-sm text-muted">Vendor load-out</p><p>{dateTime(ev.loadOutAt, ev.timezone)}</p></div>}
              <div><p className="text-sm text-muted">Table sales</p><p>{s.sales.open ? <>Open{ev.salesCloseAt ? ` until ${dateTime(ev.salesCloseAt, ev.timezone)}` : ''}</> : s.sales.reason}</p></div>
            </div>
            <div className="card p-5"><p className="font-semibold mb-2">Table prices</p><ul className="text-sm space-y-1.5">{s.tiers.map((t) => <li key={t.key} className="flex justify-between gap-2"><span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: t.color }} />{t.name}</span><span className="tabular">{money(s.phase === 'early' && t.priceEarlyCents != null ? t.priceEarlyCents : s.phase === 'late' && t.priceLateCents != null ? t.priceLateCents : t.priceRegularCents)}</span></li>)}</ul>{s.phase === 'early' && <p className="text-xs text-success mt-2">Early-bird prices are live.</p>}</div>
          </aside>
        </div>
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }} />
      </main>
      <PublicFooter />
    </>
  );
}
