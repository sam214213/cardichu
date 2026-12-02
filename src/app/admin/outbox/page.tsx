import Link from 'next/link';
import { requireStaffPage } from '@/server/page-auth';
import { listOutbox } from '@/server/services/comms';
import { Badge, PageHeader, StatusBadge, buttonClass } from '@/components/ui';
import { dateTime } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Email outbox' };
export default async function Outbox({ searchParams }: { searchParams: { q?: string } }) {
  await requireStaffPage('comms.manage');
  const rows = await listOutbox(searchParams.q);
  return (
    <>
      <PageHeader title="Email outbox" description="Every email the platform produced. With the development adapter nothing leaves this list — open a message to read it or follow its links." />
      <form className="flex gap-2 mb-3"><input name="q" defaultValue={searchParams.q} className="input max-w-xs" placeholder="Recipient or subject" /><button className={buttonClass('secondary')}>Search</button></form>
      <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Stream</th><th>Status</th></tr></thead><tbody>
        {rows.map((m) => <tr key={m.id}><td className="whitespace-nowrap">{dateTime(m.createdAt)}</td><td>{m.toEmail}</td><td><Link className="link" href={`/admin/outbox/${m.id}`}>{m.subject}</Link></td><td><Badge tone={m.stream === 'bulk' ? 'violet' : 'blue'}>{m.stream}</Badge></td><td><StatusBadge status={m.status} /> <span className="text-xs text-muted">{m.provider}</span></td></tr>)}
      </tbody></table></div>
    </>
  );
}
