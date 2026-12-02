import { and, eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { requireVendorPage } from '@/server/page-auth';
import { getEventBySlug, listAddons } from '@/server/services/events';
import { db } from '@/server/db/client';
import { vendorApplications } from '@/server/db/schema';
import { PageHeader } from '@/components/ui';
import { BookingFlow } from '@/components/vendor/BookingFlow';
import { eventDateRange } from '@/shared/format';
export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { slug: string } }) {
  const row = await getEventBySlug(params.slug).catch(() => null);
  return { title: row ? `Book a table · ${row.event.name}` : 'Book a table' };
}

export default async function Book({ params }: { params: { slug: string } }) {
  // Signed-out visitors come here from "Book a table" on the public show page: bring them back after signing in.
  const a = await requireVendorPage({ next: `/vendor/book/${params.slug}` });
  const row = await getEventBySlug(params.slug).catch(() => null);
  if (!row) notFound();
  const { event: ev, venue } = row;
  const [app] = await db.select().from(vendorApplications).where(and(eq(vendorApplications.eventId, ev.id), eq(vendorApplications.vendorId, a.vendorId!)));
  const addons = (await listAddons(ev.id, true)).map(({ id, name, description, priceCents, maxPerOrder }) => ({ id, name, description, priceCents, maxPerOrder }));
  const owner = a.memberRole === 'owner';
  // Say why the map can't be booked instead of showing an empty checkout panel.
  const blocked = !owner ? { kind: 'not_owner' as const } : !a.emailVerified ? { kind: 'unverified' as const, email: a.email } : null;
  return (
    <>
      <PageHeader title={ev.name} description={`${eventDateRange(ev.startsAt, ev.endsAt, ev.timezone)} · ${venue?.name ?? ev.city}`} back={{ href: `/events/${ev.slug}`, label: 'Show details' }} />
      <BookingFlow eventId={ev.id} slug={ev.slug} addons={addons} terms={[ev.cancellationPolicy, ev.transferPolicy].filter(Boolean).join('\n\n') || 'Standard Cardichu vendor terms.'} purchaseMode={ev.purchaseMode} application={app?.status ?? null} canBuy={owner && a.emailVerified} blocked={blocked} />
    </>
  );
}
