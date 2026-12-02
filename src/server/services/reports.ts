import { sql } from 'drizzle-orm';
import { db } from '@/server/db/client';

type Rows<T> = { rows: T[] };
const q = async <T>(s: ReturnType<typeof sql>) => ((await db.execute(s)) as unknown as Rows<T>).rows;

export async function dashboard() {
  const [totals] = await q<{ revenue: number; refunds: number; orders: number; pending_orders: number; awaiting_transfers: number; open_requests: number; pending_docs: number; pending_apps: number; credit_outstanding: number }>(sql`
    select
      (select coalesce(sum(total_cents),0)::int from orders where status in ('paid','partially_refunded','refunded') and paid_at > now() - interval '90 days') revenue,
      (select coalesce(sum(amount_cents),0)::int from refunds where created_at > now() - interval '90 days') refunds,
      (select count(*)::int from orders where status in ('paid','partially_refunded') and paid_at > now() - interval '90 days') orders,
      (select count(*)::int from orders where status = 'pending') pending_orders,
      (select count(*)::int from transfers where status = 'awaiting_payment') awaiting_transfers,
      (select count(*)::int from vendor_requests where status = 'open') open_requests,
      (select count(*)::int from vendor_documents where status = 'pending') pending_docs,
      (select count(*)::int from vendor_applications where status = 'pending') pending_apps,
      (select coalesce(sum(credit_balance_cents),0)::int from vendors) credit_outstanding`);
  const upcoming = await q<{ id: string; name: string; slug: string; starts_at: Date; city: string; state: string; status: string; total: number; sold: number; held: number; revenue: number; timezone: string }>(sql`
    select e.id, e.name, e.slug, e.starts_at, e.city, e.state, e.status, e.timezone,
      (select count(*)::int from event_tables t where t.event_id = e.id and t.active and t.staff_status <> 'not_for_sale') total,
      (select count(*)::int from reservations r where r.event_id = e.id and r.status = 'active') sold,
      (select count(distinct h.event_table_id)::int from table_holds h where h.event_id = e.id and h.expires_at > now()) held,
      (select coalesce(sum(o.total_cents - o.refunded_cents),0)::int from orders o where o.event_id = e.id and o.status in ('paid','partially_refunded')) revenue
    from events e where e.ends_at > now() - interval '1 day' and e.status <> 'archived' order by e.starts_at limit 6`);
  const recentOrders = await q<{ id: string; number: string; total_cents: number; status: string; created_at: Date; business_name: string; event_name: string }>(sql`
    select o.id, o.number, o.total_cents, o.status, o.created_at, v.business_name, e.name event_name from orders o join vendors v on v.id = o.vendor_id join events e on e.id = o.event_id order by o.created_at desc limit 8`);
  return { totals, upcoming, recentOrders };
}

export async function revenueByEvent() {
  return q<{ event_id: string; name: string; starts_at: Date; gross: number; discounts: number; refunds: number; net: number; orders: number }>(sql`
    select e.id event_id, e.name, e.starts_at,
      coalesce(sum(o.subtotal_cents),0)::int gross, coalesce(sum(o.discount_cents),0)::int discounts, coalesce(sum(o.refunded_cents),0)::int refunds,
      coalesce(sum(o.total_cents - o.refunded_cents),0)::int net, count(o.id)::int orders
    from events e left join orders o on o.event_id = e.id and o.status in ('paid','partially_refunded','refunded')
    where e.status <> 'archived' group by e.id order by e.starts_at desc`);
}

export async function revenueByTier(eventId?: string) {
  return q<{ tier_key: string; tables: number; revenue: number }>(sql`
    select t.tier_key, count(*)::int tables, coalesce(sum(i.total_cents),0)::int revenue
    from order_items i join orders o on o.id = i.order_id join event_tables t on t.id = i.event_table_id
    where i.kind = 'table' and o.status in ('paid','partially_refunded','refunded') ${eventId ? sql`and o.event_id = ${eventId}` : sql``}
    group by t.tier_key order by revenue desc`);
}

export async function revenueByPromo() {
  return q<{ code: string; uses: number; discount: number; revenue: number }>(sql`
    select p.code, count(r.id) filter (where r.reversed_at is null)::int uses, coalesce(sum(r.discount_cents) filter (where r.reversed_at is null),0)::int discount,
      coalesce(sum(o.total_cents - o.refunded_cents) filter (where r.reversed_at is null),0)::int revenue
    from promo_codes p left join promo_redemptions r on r.promo_code_id = p.id left join orders o on o.id = r.order_id
    group by p.id having count(r.id) > 0 order by uses desc`);
}

export async function occupancy() {
  return q<{ event_id: string; name: string; starts_at: Date; total: number; sold: number; pct: number }>(sql`
    select e.id event_id, e.name, e.starts_at,
      (select count(*)::int from event_tables t where t.event_id = e.id and t.active and t.staff_status <> 'not_for_sale') total,
      (select count(*)::int from reservations r where r.event_id = e.id and r.status = 'active') sold, 0 pct
    from events e where e.status <> 'archived' order by e.starts_at desc`).then((rows) => rows.map((r) => ({ ...r, pct: r.total ? Math.round((r.sold / r.total) * 100) : 0 })));
}

export async function refundsAndCredits() {
  return q<{ month: string; card: number; credit: number; credit_used: number }>(sql`
    with m as (select to_char(date_trunc('month', created_at), 'YYYY-MM') as month, destination, amount_cents from refunds)
    select month, coalesce(sum(amount_cents) filter (where destination = 'card'),0)::int card, coalesce(sum(amount_cents) filter (where destination = 'credit'),0)::int credit,
      (select coalesce(-sum(amount_cents),0)::int from credit_ledger l where l.amount_cents < 0 and to_char(date_trunc('month', l.created_at), 'YYYY-MM') = m.month) credit_used
    from m group by month order by month desc`);
}

export async function checkinRates() {
  return q<{ event_id: string; name: string; expected: number; checked_in: number }>(sql`
    select e.id event_id, e.name,
      (select count(*)::int from reservations r where r.event_id = e.id and r.status = 'active') expected,
      (select count(distinct c.reservation_id)::int from checkins c join reservations r on r.id = c.reservation_id where c.event_id = e.id and c.undone_at is null and r.status = 'active') checked_in
    from events e where e.starts_at < now() + interval '2 days' and e.status <> 'archived' order by e.starts_at desc limit 20`);
}

export async function emailPerformance() {
  return q<{ id: string; name: string; sent_at: Date | null; recipients: number; delivered: number; failed: number }>(sql`
    select b.id, b.name, b.sent_at, b.recipient_count recipients,
      (select count(*)::int from email_outbox x where x.blast_id = b.id and x.status = 'sent') delivered,
      (select count(*)::int from email_outbox x where x.blast_id = b.id and x.status = 'failed') failed
    from email_blasts b where b.status = 'sent' order by b.sent_at desc limit 50`);
}

export function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const s = v instanceof Date ? v.toISOString() : v == null ? '' : String(v);
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // neutralise spreadsheet formula injection
    return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}
