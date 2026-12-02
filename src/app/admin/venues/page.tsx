import Link from 'next/link';
import { requireStaffPage } from '@/server/page-auth';
import { listVenues } from '@/server/services/events';
import { listTemplates } from '@/server/services/floorplans';
import { Card, PageHeader } from '@/components/ui';
import { ActionButton } from '@/components/ui/client';
import { NewTemplateForm, VenueForm } from '@/components/admin/forms';
import { shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Venues and templates' };
export default async function Venues() {
  const s = await requireStaffPage('events.view');
  const [venues, templates] = await Promise.all([listVenues(), listTemplates()]);
  return (
    <>
      <PageHeader title="Venues & templates" description="Saved venues and reusable floor plan layouts." />
      <h2 className="text-xl font-bold mb-3">Floor plan templates</h2>
      <Card pad={false} className="overflow-x-auto mb-4"><table className="table-base"><thead><tr><th>Template</th><th>Venue</th><th>Size</th><th>Objects</th><th>Updated</th><th /></tr></thead><tbody>
        {templates.map((t) => <tr key={t.id}><td><Link className="link font-medium" href={`/admin/floor-plans/${t.id}`}>{t.name}</Link></td><td>{t.venueName ?? 'Any'}</td><td className="tabular">{t.widthFt} × {t.lengthFt} ft</td><td className="tabular">{t.objectCount}</td><td>{shortDate(t.updatedAt)}</td><td className="text-right">{s.permissions.has('floorplans.manage') && <ActionButton path={`admin/templates/${t.id}`} method="DELETE" label="Delete" variant="ghost" confirm={`Delete template ${t.name}? Events already created from it keep their own copy.`} success="Template deleted" />}</td></tr>)}
        {!templates.length && <tr><td colSpan={6} className="text-muted">No templates yet. Save one from any floor plan.</td></tr>}
      </tbody></table></Card>
      {s.permissions.has('floorplans.manage') && <Card className="mb-10"><p className="font-semibold mb-3">New blank template</p><NewTemplateForm venues={venues} /></Card>}
      <h2 className="text-xl font-bold mb-3">Venues</h2>
      <div className="space-y-3">{venues.map((v) => <details key={v.id} className="card p-4"><summary className="cursor-pointer font-semibold">{v.name} <span className="font-normal text-muted">· {v.city}, {v.state}</span></summary><div className="mt-4"><VenueForm venue={v} /></div></details>)}</div>
      {s.permissions.has('venues.manage') && <Card className="mt-4"><p className="font-semibold mb-3">Add a venue</p><VenueForm /></Card>}
    </>
  );
}
