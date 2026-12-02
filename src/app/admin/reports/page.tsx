import { requireStaffPage } from '@/server/page-auth';
import * as r from '@/server/services/reports';
import { ButtonLink, Card, PageHeader } from '@/components/ui';
import { money, shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Reports' };
function Section({ title, kind, children }: { title: string; kind: string; children: React.ReactNode }) {
  return <section className="mb-8"><div className="flex justify-between items-end mb-2"><h2 className="text-lg font-bold">{title}</h2><ButtonLink size="sm" variant="secondary" href={`/api/v1/admin/reports/${kind}?format=csv`}>CSV</ButtonLink></div><Card pad={false} className="overflow-x-auto">{children}</Card></section>;
}
export default async function Reports() {
  await requireStaffPage('reports.view');
  const [rev, tiers, promos, occ, ref, ci] = await Promise.all([r.revenueByEvent(), r.revenueByTier(), r.revenueByPromo(), r.occupancy(), r.refundsAndCredits(), r.checkinRates()]);
  return (
    <>
      <PageHeader title="Reports" description="All figures include development-adapter orders, which moved no real money." />
      <Section title="Revenue by event" kind="revenue"><table className="table-base"><thead><tr><th>Event</th><th>Date</th><th className="text-right">Orders</th><th className="text-right">Gross</th><th className="text-right">Discounts</th><th className="text-right">Refunds</th><th className="text-right">Net</th></tr></thead><tbody>{rev.map((x) => <tr key={x.event_id}><td>{x.name}</td><td>{shortDate(x.starts_at)}</td><td className="text-right tabular">{x.orders}</td><td className="text-right tabular">{money(x.gross)}</td><td className="text-right tabular">{money(x.discounts)}</td><td className="text-right tabular">{money(x.refunds)}</td><td className="text-right tabular font-semibold">{money(x.net)}</td></tr>)}</tbody></table></Section>
      <div className="grid lg:grid-cols-2 gap-x-6">
        <Section title="Occupancy" kind="occupancy"><table className="table-base"><thead><tr><th>Event</th><th className="text-right">Sold</th><th className="text-right">Sell-through</th></tr></thead><tbody>{occ.map((x) => <tr key={x.event_id}><td>{x.name}</td><td className="text-right tabular">{x.sold} / {x.total}</td><td className="text-right tabular">{x.pct}%</td></tr>)}</tbody></table></Section>
        <Section title="Revenue by tier" kind="tiers"><table className="table-base"><thead><tr><th>Tier</th><th className="text-right">Tables</th><th className="text-right">Revenue</th></tr></thead><tbody>{tiers.map((x) => <tr key={x.tier_key}><td className="capitalize">{x.tier_key}</td><td className="text-right tabular">{x.tables}</td><td className="text-right tabular">{money(x.revenue)}</td></tr>)}</tbody></table></Section>
        <Section title="Promo codes" kind="promos"><table className="table-base"><thead><tr><th>Code</th><th className="text-right">Uses</th><th className="text-right">Discount</th><th className="text-right">Revenue</th></tr></thead><tbody>{promos.map((x) => <tr key={x.code}><td>{x.code}</td><td className="text-right tabular">{x.uses}</td><td className="text-right tabular">{money(x.discount)}</td><td className="text-right tabular">{money(x.revenue)}</td></tr>)}{!promos.length && <tr><td colSpan={4} className="text-muted">No redemptions yet.</td></tr>}</tbody></table></Section>
        <Section title="Check-in rate" kind="checkins"><table className="table-base"><thead><tr><th>Event</th><th className="text-right">Checked in</th></tr></thead><tbody>{ci.map((x) => <tr key={x.event_id}><td>{x.name}</td><td className="text-right tabular">{x.checked_in} / {x.expected}</td></tr>)}</tbody></table></Section>
        <Section title="Refunds and credit" kind="refunds"><table className="table-base"><thead><tr><th>Month</th><th className="text-right">To card</th><th className="text-right">As credit</th><th className="text-right">Credit used</th></tr></thead><tbody>{ref.map((x) => <tr key={x.month}><td>{x.month}</td><td className="text-right tabular">{money(x.card)}</td><td className="text-right tabular">{money(x.credit)}</td><td className="text-right tabular">{money(x.credit_used)}</td></tr>)}{!ref.length && <tr><td colSpan={4} className="text-muted">No refunds yet.</td></tr>}</tbody></table></Section>
      </div>
    </>
  );
}
