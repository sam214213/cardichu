import Link from 'next/link';
import { requireStaffPage } from '@/server/page-auth';
import { listOpenRequests } from '@/server/services/adjustments';
import { Badge, EmptyState, PageHeader } from '@/components/ui';
import { RequestResolver } from '@/components/admin/forms';
import { shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Vendor requests' };
export default async function Requests() {
  const s = await requireStaffPage('orders.view');
  const rows = await listOpenRequests();
  return (
    <>
      <PageHeader title="Vendor requests" description="Transfer and refund requests from vendor dashboards. Open the order to move or refund, then mark the request." />
      {rows.length ? <div className="space-y-3">{rows.map(({ req, vendorName, label, eventName, orderId }) => (
        <div key={req.id} className="card p-4 flex flex-wrap gap-4 justify-between items-start">
          <div className="max-w-xl"><p className="font-semibold">{vendorName} <Badge tone={req.kind === 'refund' ? 'red' : 'blue'}>{req.kind}</Badge></p><p className="text-sm text-muted">{eventName} · table {label} · {shortDate(req.createdAt)}</p><p className="mt-2 text-[15px]">{req.message}</p><Link className="link text-sm" href={`/admin/orders/${orderId}`}>Open order</Link></div>
          {s.permissions.has('refunds.manage') && <RequestResolver id={req.id} />}
        </div>
      ))}</div> : <EmptyState title="No open requests" body="Requests vendors send from their dashboard show up here." />}
    </>
  );
}
