import Link from 'next/link';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { requireStaffPage } from '@/server/page-auth';
import { db } from '@/server/db/client';
import { events, orders, vendors } from '@/server/db/schema';
import { EmptyState, PageHeader, StatusBadge, Badge, buttonClass } from '@/components/ui';
import { money, shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Orders' };
export default async function Orders({ searchParams }: { searchParams: { q?: string; status?: string } }) {
  await requireStaffPage('orders.view');
  const c = [];
  if (searchParams.q) c.push(or(ilike(orders.number, `%${searchParams.q}%`), ilike(vendors.businessName, `%${searchParams.q}%`))!);
  if (searchParams.status) c.push(eq(orders.status, searchParams.status as 'paid'));
  const rows = await db.select({ o: orders, vendorName: vendors.businessName, eventName: events.name, tables: sql<string>`(select string_agg(t.label, ', ' order by t.label) from reservations r join event_tables t on t.id = r.event_table_id where r.order_id = ${orders.id} and r.status = 'active')` })
    .from(orders).innerJoin(vendors, eq(vendors.id, orders.vendorId)).innerJoin(events, eq(events.id, orders.eventId)).where(c.length ? and(...c) : undefined).orderBy(desc(orders.createdAt)).limit(300);
  return (
    <>
      <PageHeader title="Orders" />
      <form className="flex flex-wrap gap-2 mb-4"><input name="q" defaultValue={searchParams.q} className="input max-w-xs" placeholder="Order number or vendor" /><select name="status" defaultValue={searchParams.status ?? ''} className="input w-auto"><option value="">Any status</option>{['paid', 'pending', 'partially_refunded', 'refunded', 'failed', 'cancelled'].map((s) => <option key={s} value={s}>{s.replace('_', ' ')}</option>)}</select><button className={buttonClass('secondary')}>Filter</button></form>
      {rows.length ? <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Order</th><th>Vendor</th><th>Event</th><th>Tables</th><th>Paid via</th><th>Date</th><th>Status</th><th className="text-right">Total</th></tr></thead><tbody>
        {rows.map(({ o, vendorName, eventName, tables }) => <tr key={o.id}><td className="whitespace-nowrap"><Link className="link font-medium" href={`/admin/orders/${o.id}`}>{o.number}</Link></td><td>{vendorName}</td><td>{eventName}</td><td>{tables ?? '—'}</td><td>{o.paymentProvider === 'dev' ? <Badge tone="amber">dev (simulated)</Badge> : o.paymentMethod}</td><td className="whitespace-nowrap">{shortDate(o.createdAt)}</td><td><StatusBadge status={o.status} /></td><td className="text-right tabular">{money(o.totalCents)}</td></tr>)}
      </tbody></table></div> : <EmptyState title="No orders match" />}
    </>
  );
}
