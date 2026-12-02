import { inArray } from 'drizzle-orm';
import { requireStaffPage } from '@/server/page-auth';
import { listAnnouncements, listAutomations, listBlasts } from '@/server/services/comms';
import { listTiers } from '@/server/services/events';
import { db } from '@/server/db/client';
import { events } from '@/server/db/schema';
import { Card, PageHeader, StatusBadge, Notice } from '@/components/ui';
import { ActionButton } from '@/components/ui/client';
import { AnnouncementForm, AutomationRow, BlastComposer, RunJobsButton } from '@/components/admin/forms';
import { dateTime } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Communications' };
export default async function Comms() {
  const s = await requireStaffPage('comms.manage');
  const evs = await db.select({ id: events.id, name: events.name }).from(events).where(inArray(events.status, ['published', 'sales_open', 'sold_out', 'completed']));
  const withTiers = await Promise.all(evs.map(async (e) => ({ ...e, tiers: (await listTiers(e.id)).map((t) => ({ key: t.key, name: t.name })) })));
  const [blasts, rules, ann] = await Promise.all([listBlasts(), listAutomations(), listAnnouncements()]);
  const trig = { before_event: 'before the show', after_event: 'after the show', abandoned_hold: 'after a hold expires' };
  return (
    <>
      <PageHeader title="Communications" description="Blasts, automations and dashboard announcements." actions={s.permissions.has('settings.manage') ? <RunJobsButton /> : undefined} />
      <div className="mb-6"><Notice tone="amber" title="Email is in development mode">Messages are recorded in the Email outbox and not sent to real inboxes. Postmark (transactional) and SES/SendGrid (bulk) need accounts and domain DNS before go-live.</Notice></div>
      <Card className="mb-8"><p className="font-semibold mb-3">New blast</p><BlastComposer events={withTiers} /></Card>
      <h2 className="text-xl font-bold mb-3">Blasts</h2>
      <div className="card overflow-x-auto mb-8"><table className="table-base"><thead><tr><th>Name</th><th>Audience</th><th>Status</th><th>When</th><th>Recipients</th><th /></tr></thead><tbody>
        {blasts.map((b) => <tr key={b.id}><td>{b.name}<span className="block text-xs text-muted">{b.subject}</span></td><td className="text-sm">{b.segment.type.replace(/_/g, ' ')}</td><td><StatusBadge status={b.status} /></td><td>{dateTime(b.sentAt ?? b.scheduledFor)}</td><td className="tabular">{b.recipientCount}</td><td className="text-right">{b.status !== 'sent' && <ActionButton path={`admin/comms/blasts/${b.id}/send`} label="Send now" confirm="Send this blast now?" success="Blast sent" />}</td></tr>)}
        {!blasts.length && <tr><td colSpan={6} className="text-muted">No blasts yet.</td></tr>}
      </tbody></table></div>
      <h2 className="text-xl font-bold mb-3">Automations</h2>
      <div className="card overflow-x-auto mb-8"><table className="table-base"><thead><tr><th>Rule</th><th>Runs</th><th>Subject</th><th>Status</th><th /></tr></thead><tbody>
        {rules.map((r) => <tr key={r.id}><td className="font-medium">{r.name}</td><td>{r.offsetHours} h {trig[r.trigger]}</td><td className="text-sm">{r.subject}</td><td><StatusBadge status={r.enabled ? 'active' : 'paused'} /></td><td className="text-right"><AutomationRow rule={r} /></td></tr>)}
      </tbody></table></div>
      <p className="text-sm text-muted -mt-6 mb-8">Automations and scheduled blasts run when the job worker runs (<code>npm run jobs</code>, every minute) or when you press “Run scheduled jobs now”. Each vendor gets each automation once per show.</p>
      <h2 className="text-xl font-bold mb-3">Dashboard announcements</h2>
      <Card className="mb-4"><AnnouncementForm events={evs} /></Card>
      <ul className="space-y-2">{ann.map(({ a, eventName }) => <li key={a.id} className="card p-4 flex justify-between gap-4"><div><p className="font-semibold">{a.title} <span className="text-sm font-normal text-muted">· {eventName ?? 'All vendors'}</span></p><p className="text-sm">{a.body}</p></div><ActionButton path={`admin/comms/announcements/${a.id}`} method="DELETE" label="Delete" variant="ghost" success="Deleted" /></li>)}</ul>
    </>
  );
}
