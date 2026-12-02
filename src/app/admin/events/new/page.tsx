import { requireStaffPage } from '@/server/page-auth';
import { listVenues } from '@/server/services/events';
import { listTemplates } from '@/server/services/floorplans';
import { getSettings } from '@/server/services/staff';
import { Card, PageHeader } from '@/components/ui';
import { EventForm } from '@/components/admin/forms';
import { eventToForm } from '@/components/admin/event-form';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'New event' };
export default async function NewEvent() {
  await requireStaffPage('events.manage');
  const [venues, templates, st] = await Promise.all([listVenues(), listTemplates(), getSettings()]);
  return <><PageHeader title="New event" back={{ href: '/admin/events', label: 'Events' }} /><Card><EventForm canEdit initial={eventToForm(null, { cancellationPolicy: st.defaultCancellationPolicy, transferPolicy: st.defaultTransferPolicy })} venues={venues} templates={templates} /></Card></>;
}
