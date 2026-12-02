import { eq } from 'drizzle-orm';
import { notFound } from 'next/navigation';
import { requireStaffPage } from '@/server/page-auth';
import { getPlan, listVersions } from '@/server/services/floorplans';
import { listTiers } from '@/server/services/events';
import { db } from '@/server/db/client';
import { events } from '@/server/db/schema';
import { PageHeader } from '@/components/ui';
import { DesignerClient } from '@/components/floorplan';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Floor plan' };
export default async function FloorPlanPage({ params }: { params: { id: string } }) {
  const s = await requireStaffPage('events.view');
  const plan = await getPlan(params.id).catch(() => null); if (!plan) notFound();
  const [event] = plan.eventId ? await db.select({ id: events.id, name: events.name, slug: events.slug }).from(events).where(eq(events.id, plan.eventId)) : [];
  const tiers = plan.eventId ? await listTiers(plan.eventId) : [];
  const versions = (await listVersions(plan.id)).map((v) => ({ ...v, createdAt: v.createdAt.toISOString() }));
  return (
    <>
      <PageHeader title={plan.name} back={event ? { href: `/admin/events/${event.id}`, label: event.name } : { href: '/admin/venues', label: 'Venues & templates' }} description={plan.isTemplate ? 'Venue template — reused when you create events at this venue.' : 'Changes save automatically and update the vendor map.'} />
      <DesignerClient plan={{ id: plan.id, name: plan.name, widthFt: plan.widthFt, lengthFt: plan.lengthFt, document: plan.document, background: plan.background, revision: plan.revision, isTemplate: plan.isTemplate, eventId: plan.eventId }} tiers={tiers} event={event ?? null} versions={versions} canEdit={s.permissions.has('floorplans.manage')} />
    </>
  );
}
