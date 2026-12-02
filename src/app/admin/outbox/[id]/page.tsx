import { notFound } from 'next/navigation';
import { requireStaffPage } from '@/server/page-auth';
import { getOutboxMessage } from '@/server/services/comms';
import { Card, PageHeader } from '@/components/ui';
import { dateTime } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Email' };
export default async function OutboxMessage({ params }: { params: { id: string } }) {
  await requireStaffPage('comms.manage');
  const m = await getOutboxMessage(params.id).catch(() => null); if (!m) notFound();
  return (
    <>
      <PageHeader title={m.subject} back={{ href: '/admin/outbox', label: 'Email outbox' }} description={`To ${m.toEmail} · ${dateTime(m.createdAt)} · ${m.stream} · ${m.provider}`} />
      <Card pad={false}><iframe title="Email preview" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={m.html.replace('<head>', '<head><base target="_blank">')} className="w-full h-[640px] rounded-card" /></Card>
      <details className="mt-4"><summary className="cursor-pointer text-sm text-muted">Plain-text version</summary><pre className="mt-2 text-sm whitespace-pre-wrap card p-4">{m.text}</pre></details>
    </>
  );
}
