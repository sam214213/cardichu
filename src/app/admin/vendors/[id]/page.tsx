import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireStaffPage } from '@/server/page-auth';
import { vendorHistory } from '@/server/services/vendors';
import { creditHistory } from '@/server/services/credits';
import { fileUrl } from '@/server/services/files';
import { Badge, Card, PageHeader, StatusBadge } from '@/components/ui';
import { ActionButton } from '@/components/ui/client';
import { VendorStaffPanel } from '@/components/admin/forms';
import { dateTime, money, shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Vendor' };
export default async function VendorDetail({ params }: { params: { id: string } }) {
  const s = await requireStaffPage('vendors.view');
  const h = await vendorHistory(params.id).catch(() => null); if (!h) notFound();
  const credit = await creditHistory(params.id);
  const v = h.vendor;
  return (
    <>
      <PageHeader title={v.businessName} back={{ href: '/admin/vendors', label: 'Vendors' }} description={<span className="flex flex-wrap items-center gap-2"><StatusBadge status={v.status} /> {v.contactName} · {v.contactEmail} · {v.phone} · <Link className="link" href={`/v/${v.slug}`}>Public page</Link></span>} />
      <div className="grid xl:grid-cols-[1fr_360px] gap-6">
        <div className="space-y-6">
          <section><h2 className="text-lg font-bold mb-2">Bookings</h2><Card pad={false} className="overflow-x-auto"><table className="table-base"><thead><tr><th>Event</th><th>Table</th><th>Status</th><th className="text-right">Paid</th></tr></thead><tbody>
            {h.reservations.map(({ r, label, eventName }) => <tr key={r.id}><td>{eventName}</td><td className="font-medium">{label}</td><td><StatusBadge status={r.status} /></td><td className="text-right tabular">{money(r.amountPaidCents)}</td></tr>)}
            {!h.reservations.length && <tr><td colSpan={4} className="text-muted">No bookings.</td></tr>}</tbody></table></Card></section>
          <section><h2 className="text-lg font-bold mb-2">Orders</h2><Card pad={false} className="overflow-x-auto"><table className="table-base"><thead><tr><th>Order</th><th>Event</th><th>Date</th><th>Status</th><th className="text-right">Total</th></tr></thead><tbody>
            {h.orders.map(({ o, eventName }) => <tr key={o.id}><td className="whitespace-nowrap"><Link className="link" href={`/admin/orders/${o.id}`}>{o.number}</Link></td><td>{eventName}</td><td className="whitespace-nowrap">{shortDate(o.createdAt)}</td><td><StatusBadge status={o.status} /></td><td className="text-right tabular">{money(o.totalCents)}</td></tr>)}</tbody></table></Card></section>
          <section><h2 className="text-lg font-bold mb-2">Documents</h2><Card pad={false} className="overflow-x-auto"><table className="table-base"><tbody>
            {h.documents.map((d) => <tr key={d.id}><td><a className="link" href={fileUrl(d.fileKey)!} target="_blank" rel="noreferrer">{d.originalName}</a><span className="block text-xs text-muted">{d.kind.replace('_', ' ')} · {shortDate(d.createdAt)}</span></td><td><StatusBadge status={d.status} /></td><td className="text-right whitespace-nowrap">{d.status === 'pending' && s.permissions.has('vendors.manage') && <><ActionButton path={`admin/documents/${d.id}/review`} body={{ status: 'verified', note: '' }} label="Verify" success="Verified" /> <ActionButton path={`admin/documents/${d.id}/review`} body={{ status: 'rejected', note: 'Not legible' }} label="Reject" variant="ghost" success="Rejected" /></>}</td></tr>)}
            {!h.documents.length && <tr><td className="text-muted">No documents uploaded.</td></tr>}</tbody></table></Card></section>
          <section><h2 className="text-lg font-bold mb-2">Check-ins</h2><ul className="text-sm space-y-1">{h.checkins.map((c, i) => <li key={i}>{c.eventName} · {c.label} · {dateTime(c.at)} ({c.method})</li>)}{!h.checkins.length && <li className="text-muted">None yet.</li>}</ul></section>
        </div>
        <aside className="space-y-6">
          <Card><p className="font-semibold mb-3">Account</p><VendorStaffPanel vendor={v} canManage={s.permissions.has('vendors.manage')} canCredit={s.permissions.has('credits.manage')} /></Card>
          <Card><p className="font-semibold">Credit balance {money(v.creditBalanceCents)}</p><ul className="text-sm mt-2 space-y-1">{credit.map((c) => <li key={c.id} className="flex justify-between gap-2"><span className="truncate">{c.reason}</span><span className={`tabular ${c.amountCents < 0 ? 'text-danger' : 'text-success'}`}>{c.amountCents > 0 ? '+' : ''}{money(c.amountCents)}</span></li>)}</ul></Card>
          <Card><p className="font-semibold mb-2">Team</p><ul className="text-sm space-y-1">{h.team.map((m) => <li key={m.id}>{m.email} <Badge>{m.role}</Badge> <StatusBadge status={m.status} /></li>)}</ul></Card>
          <Card><p className="font-semibold mb-1">Profile</p><p className="text-sm">{v.bio || '—'}</p><div className="flex flex-wrap gap-1 mt-2">{v.specialties.map((x) => <Badge key={x} tone="blue">{x}</Badge>)}</div></Card>
        </aside>
      </div>
    </>
  );
}
