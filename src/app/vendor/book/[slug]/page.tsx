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
export default async function Book({ params }: { params: { slug: string } }) {
  const a = await requireVendorPage();
  const row = await getEventBySlug(params.slug).catch(() => null);
  if (!row) notFound();
  const { event: ev, venue } = row;
  const [app] = await db.select().from(vendorApplications).where(and(eq(vendorApplications.eventId, ev.id), eq(vendorApplications.vendorId, a.vendorId!)));
  const addons = (await listAddons(ev.id, true)).map(({ id, name, description, priceCents, maxPerOrder }) => ({ id, name, description, priceCents, maxPerOrder }));
  return (
    <>
      <PageHeader title={ev.name} description={`${eventDateRange(ev.startsAt, ev.endsAt, ev.timezone)} · ${venue?.name ?? ev.city}`} back={{ href: `/events/${ev.slug}`, label: 'Show details' }} />
      <BookingFlow eventId={ev.id} slug={ev.slug} addons={addons} terms={[ev.cancellationPolicy, ev.transferPolicy].filter(Boolean).join('\n\n') || 'Standard Cardichu vendor terms.'} purchaseMode={ev.purchaseMode} application={app?.status ?? null} canBuy={a.memberRole === 'owner' && a.emailVerified} />
      {a.memberRole !== 'owner' && <p className="text-sm text-muted mt-4">Only the account owner can book tables.</p>}
    </>
  );
}
