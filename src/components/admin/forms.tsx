'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Field, FormError, Modal, useSubmit } from '@/components/ui/client';
import { Notice } from '@/components/ui';
import { FloorMapClient } from '@/components/floorplan';
import type { MapTableState } from '@/components/floorplan/FloorMap';
import { centsToDollars, dollarsToCents, money } from '@/shared/format';
import { PERMISSIONS, ROLE_DEFINITIONS, type RoleKey } from '@/shared/permissions';
import type { PlanDocument } from '@/shared/floorplan';
import type { EventFormValue } from './event-form';

const iso = (v: string) => (v ? new Date(v).toISOString() : null);

/* ── Events ── */
export function EventForm({ initial, eventId, venues, templates, canEdit }: { initial: EventFormValue; eventId?: string; venues: { id: string; name: string; city: string; state: string }[]; templates?: { id: string; name: string }[]; canEdit: boolean }) {
  const [v, setV] = useState(initial); const [tpl, setTpl] = useState(''); const [dims, setDims] = useState({ w: 150, l: 100 });
  const { run, busy, error } = useSubmit(); const router = useRouter();
  const set = (k: keyof EventFormValue) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value }));
  const body = () => ({ ...v, venueId: v.venueId || null, startsAt: iso(v.startsAt), endsAt: iso(v.endsAt), loadInAt: iso(v.loadInAt), loadOutAt: iso(v.loadOutAt), salesOpenAt: iso(v.salesOpenAt), salesCloseAt: iso(v.salesCloseAt), earlyBirdEndsAt: iso(v.earlyBirdEndsAt), lateStartsAt: iso(v.lateStartsAt) });
  return (
    <form className="space-y-6" onSubmit={async (e) => {
      e.preventDefault();
      if (eventId) await run(() => api(`admin/events/${eventId}`, { method: 'PUT', body: body() }), { success: 'Event saved' });
      else { const r = await run(() => api<{ id: string; floorPlanId: string }>('admin/events', { body: { ...body(), templatePlanId: tpl || null, widthFt: dims.w, lengthFt: dims.l } }), { success: 'Event created' }); if (r) router.push(`/admin/events/${r.id}`); }
    }}>
      <fieldset disabled={!canEdit} className="space-y-6">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Show name" className="sm:col-span-2"><input className="input" required minLength={3} value={v.name} onChange={set('name')} /></Field>
          <Field label="Venue"><select className="input" value={v.venueId ?? ''} onChange={(e) => { const ven = venues.find((x) => x.id === e.target.value); setV((s) => ({ ...s, venueId: e.target.value || null, city: ven?.city ?? s.city, state: ven?.state ?? s.state })); }}><option value="">No venue yet</option>{venues.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <div className="grid grid-cols-[1fr_80px] gap-2"><Field label="City"><input className="input" required value={v.city} onChange={set('city')} /></Field><Field label="State"><input className="input uppercase" required maxLength={2} value={v.state} onChange={set('state')} /></Field></div>
          <Field label="Starts"><input className="input" type="datetime-local" required value={v.startsAt} onChange={set('startsAt')} /></Field>
          <Field label="Ends"><input className="input" type="datetime-local" required value={v.endsAt} onChange={set('endsAt')} /></Field>
          <Field label="Vendor load-in"><input className="input" type="datetime-local" value={v.loadInAt} onChange={set('loadInAt')} /></Field>
          <Field label="Load-out"><input className="input" type="datetime-local" value={v.loadOutAt} onChange={set('loadOutAt')} /></Field>
          <Field label="Show hours (shown to guests)"><input className="input" value={v.showHours} onChange={set('showHours')} placeholder="Sat 10:00 AM – 5:00 PM" /></Field>
          <Field label="Time zone"><select className="input" value={v.timezone} onChange={set('timezone')}>{['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles'].map((t) => <option key={t}>{t}</option>)}</select></Field>
        </div>
        <Field label="Description"><textarea className="input min-h-24" value={v.description} onChange={set('description')} maxLength={5000} /></Field>
        <div><h3 className="font-semibold mb-2">Table sales</h3><div className="grid sm:grid-cols-3 gap-4">
          <Field label="Sales open"><input className="input" type="datetime-local" value={v.salesOpenAt} onChange={set('salesOpenAt')} /></Field>
          <Field label="Sales close"><input className="input" type="datetime-local" value={v.salesCloseAt} onChange={set('salesCloseAt')} /></Field>
          <Field label="Max tables per vendor"><input className="input" type="number" min={1} max={50} value={v.maxTablesPerVendor} onChange={set('maxTablesPerVendor')} /></Field>
          <Field label="Early-bird price ends"><input className="input" type="datetime-local" value={v.earlyBirdEndsAt} onChange={set('earlyBirdEndsAt')} /></Field>
          <Field label="Late price starts"><input className="input" type="datetime-local" value={v.lateStartsAt} onChange={set('lateStartsAt')} /></Field>
          <Field label="Buying"><select className="input" value={v.purchaseMode} onChange={set('purchaseMode')}><option value="instant">Instant purchase</option><option value="approval">Application and approval first</option></select></Field>
          <Field label="Sales tax on tables (%)" hint="Leave 0 if you don’t collect tax on table fees."><input className="input" type="number" step={0.01} min={0} max={30} value={v.taxRateBps / 100} onChange={(e) => setV((s) => ({ ...s, taxRateBps: Math.round(Number(e.target.value) * 100) }))} /></Field>
        </div></div>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Cancellation policy (shown at checkout)"><textarea className="input min-h-20" value={v.cancellationPolicy} onChange={set('cancellationPolicy')} /></Field>
          <Field label="Transfer policy"><textarea className="input min-h-20" value={v.transferPolicy} onChange={set('transferPolicy')} /></Field>
        </div>
        <fieldset><legend className="font-semibold mb-2">Refund rules (suggest the refund amount)</legend>
          {v.refundRules.map((r, i) => <div key={i} className="flex items-center gap-2 mb-2 text-sm"><input className="input w-20" type="number" min={0} value={r.percent} onChange={(e) => setV((s) => ({ ...s, refundRules: s.refundRules.map((x, j) => (j === i ? { ...x, percent: Number(e.target.value) } : x)) }))} aria-label="Percent" />% refund if cancelled at least<input className="input w-20" type="number" min={0} value={r.daysBefore} onChange={(e) => setV((s) => ({ ...s, refundRules: s.refundRules.map((x, j) => (j === i ? { ...x, daysBefore: Number(e.target.value) } : x)) }))} aria-label="Days before" />days before<button type="button" className="link" onClick={() => setV((s) => ({ ...s, refundRules: s.refundRules.filter((_, j) => j !== i) }))}>Remove</button></div>)}
          <button type="button" className="link text-sm" onClick={() => setV((s) => ({ ...s, refundRules: [...s.refundRules, { daysBefore: 7, percent: 25 }] }))}>Add rule</button>
          <p className="hint">Within the last window, the suggested refund is 0%. Staff can override with a reason.</p>
        </fieldset>
        {!eventId && <div className="card p-4 bg-paper/60"><h3 className="font-semibold mb-2">Floor plan</h3><div className="grid sm:grid-cols-3 gap-4">
          <Field label="Start from"><select className="input" value={tpl} onChange={(e) => setTpl(e.target.value)}><option value="">Blank canvas</option>{templates?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>
          {!tpl && <><Field label="Venue width (ft)"><input className="input" type="number" min={20} value={dims.w} onChange={(e) => setDims((d) => ({ ...d, w: Number(e.target.value) }))} /></Field><Field label="Venue length (ft)"><input className="input" type="number" min={20} value={dims.l} onChange={(e) => setDims((d) => ({ ...d, l: Number(e.target.value) }))} /></Field></>}
        </div></div>}
      </fieldset>
      <FormError error={error} />
      {canEdit && <Button busy={busy}>{eventId ? 'Save event' : 'Create event'}</Button>}
    </form>
  );
}

export function CloneEventButton({ eventId, name }: { eventId: string; name: string }) {
  const [open, setOpen] = useState(false); const [v, setV] = useState({ name: `${name} (copy)`, city: '', state: '', startsAt: '', endsAt: '' }); const { run, busy, error } = useSubmit(); const router = useRouter();
  return <>
    <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>Clone to next city</Button>
    <Modal open={open} onClose={() => setOpen(false)} title="Clone this event">
      <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api<{ id: string }>(`admin/events/${eventId}/clone`, { body: { ...v, startsAt: iso(v.startsAt), endsAt: iso(v.endsAt) } }), { success: 'Event cloned' }); if (r) router.push(`/admin/events/${r.id}`); }}>
        <p className="text-sm text-muted">Copies settings, tiers, add-ons and the floor plan. Sales dates shift with the new show date. Bookings are not copied.</p>
        <Field label="Name"><input className="input" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
        <div className="grid grid-cols-[1fr_80px] gap-2"><Field label="City"><input className="input" required value={v.city} onChange={(e) => setV({ ...v, city: e.target.value })} /></Field><Field label="State"><input className="input uppercase" required maxLength={2} value={v.state} onChange={(e) => setV({ ...v, state: e.target.value })} /></Field></div>
        <div className="grid grid-cols-2 gap-2"><Field label="Starts"><input className="input" type="datetime-local" required value={v.startsAt} onChange={(e) => setV({ ...v, startsAt: e.target.value })} /></Field><Field label="Ends"><input className="input" type="datetime-local" required value={v.endsAt} onChange={(e) => setV({ ...v, endsAt: e.target.value })} /></Field></div>
        <FormError error={error} /><div className="flex justify-end"><Button busy={busy}>Clone event</Button></div>
      </form>
    </Modal>
  </>;
}

export function AddonManager({ eventId, addons, canEdit }: { eventId: string; addons: { id: string; name: string; description: string; priceCents: number; maxPerOrder: number; active: boolean }[]; canEdit: boolean }) {
  const [n, setN] = useState({ name: '', price: '', max: 4 }); const { run, busy, error } = useSubmit();
  return (
    <div className="space-y-3">
      <ul className="divide-y divide-line">{addons.map((a) => <li key={a.id} className="py-2 flex items-center justify-between gap-3 text-sm"><span>{a.name} <span className="text-muted">· {money(a.priceCents)} · max {a.maxPerOrder}</span></span>{canEdit && <Button size="sm" variant="ghost" onClick={() => run(() => api(`admin/events/${eventId}/addons/${a.id}`, { method: 'PUT', body: { ...a, active: !a.active } }), { success: a.active ? 'Add-on hidden' : 'Add-on offered' })}>{a.active ? 'Stop offering' : 'Offer again'}</Button>}</li>)}{!addons.length && <li className="py-2 text-sm text-muted">No paid add-ons yet.</li>}</ul>
      {canEdit && <form className="flex flex-wrap gap-2 items-end" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api(`admin/events/${eventId}/addons`, { body: { name: n.name, description: '', priceCents: dollarsToCents(n.price), maxPerOrder: n.max, active: true } }), { success: 'Add-on added' }); if (r) setN({ name: '', price: '', max: 4 }); }}>
        <Field label="Add-on"><input className="input" required value={n.name} onChange={(e) => setN({ ...n, name: e.target.value })} placeholder="Electricity drop" /></Field>
        <Field label="Price ($)"><input className="input w-24" required inputMode="decimal" value={n.price} onChange={(e) => setN({ ...n, price: e.target.value })} /></Field>
        <Field label="Max"><input className="input w-20" type="number" min={1} value={n.max} onChange={(e) => setN({ ...n, max: Number(e.target.value) })} /></Field>
        <Button busy={busy} variant="secondary">Add</Button>
      </form>}
      <FormError error={error} />
    </div>
  );
}

export function VenueForm({ venue }: { venue?: { id: string; name: string; address: string; city: string; state: string; zip: string; mapUrl: string | null; loadInInstructions: string; parking: string } }) {
  const [v, setV] = useState({ name: venue?.name ?? '', address: venue?.address ?? '', city: venue?.city ?? '', state: venue?.state ?? '', zip: venue?.zip ?? '', mapUrl: venue?.mapUrl ?? '', loadInInstructions: venue?.loadInInstructions ?? '', parking: venue?.parking ?? '' });
  const { run, busy, error } = useSubmit();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  return (
    <form className="grid sm:grid-cols-2 gap-3" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api(venue ? `admin/venues/${venue.id}` : 'admin/venues', { method: venue ? 'PUT' : 'POST', body: v }), { success: 'Venue saved' }); if (r && !venue) setV({ name: '', address: '', city: '', state: '', zip: '', mapUrl: '', loadInInstructions: '', parking: '' }); }}>
      <Field label="Venue name"><input className="input" required value={v.name} onChange={set('name')} /></Field>
      <Field label="Street address"><input className="input" value={v.address} onChange={set('address')} /></Field>
      <div className="grid grid-cols-[1fr_70px_90px] gap-2"><Field label="City"><input className="input" required value={v.city} onChange={set('city')} /></Field><Field label="State"><input className="input uppercase" required maxLength={2} value={v.state} onChange={set('state')} /></Field><Field label="ZIP"><input className="input" value={v.zip} onChange={set('zip')} /></Field></div>
      <Field label="Map link"><input className="input" type="url" value={v.mapUrl} onChange={set('mapUrl')} placeholder="https://maps…" /></Field>
      <Field label="Load-in instructions"><textarea className="input" value={v.loadInInstructions} onChange={set('loadInInstructions')} /></Field>
      <Field label="Parking"><textarea className="input" value={v.parking} onChange={set('parking')} /></Field>
      <div className="sm:col-span-2 flex items-center gap-3"><Button busy={busy}>{venue ? 'Save venue' : 'Add venue'}</Button><FormError error={error} /></div>
    </form>
  );
}

export function NewTemplateForm({ venues }: { venues: { id: string; name: string }[] }) {
  const [v, setV] = useState({ name: '', venueId: '', w: 150, l: 100 }); const { run, busy, error } = useSubmit(); const router = useRouter();
  return (
    <form className="flex flex-wrap gap-2 items-end" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api<{ id: string }>('admin/templates', { body: { name: v.name, venueId: v.venueId || null, widthFt: v.w, lengthFt: v.l } }), { success: 'Template created' }); if (r) router.push(`/admin/floor-plans/${r.id}`); }}>
      <Field label="Template name"><input className="input" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
      <Field label="Venue"><select className="input" value={v.venueId} onChange={(e) => setV({ ...v, venueId: e.target.value })}><option value="">Any venue</option>{venues.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      <Field label="Width (ft)"><input className="input w-24" type="number" min={20} value={v.w} onChange={(e) => setV({ ...v, w: Number(e.target.value) })} /></Field>
      <Field label="Length (ft)"><input className="input w-24" type="number" min={20} value={v.l} onChange={(e) => setV({ ...v, l: Number(e.target.value) })} /></Field>
      <Button busy={busy}>Create and design</Button><FormError error={error} />
    </form>
  );
}

/* ── Tables, manual orders ── */
interface PlanView { document: PlanDocument; widthFt: number; lengthFt: number }
export function TablesBoard({ eventId, plan, tables, vendors, canAssign }: { eventId: string; plan: PlanView | null; tables: MapTableState[]; vendors: { id: string; businessName: string }[]; canAssign: boolean }) {
  const [picked, setPicked] = useState<string[]>([]); const [vendorId, setVendorId] = useState(''); const [method, setMethod] = useState<'cash' | 'check' | 'comp' | 'phone'>('phone'); const [note, setNote] = useState('');
  const { run, busy, error } = useSubmit();
  const sel = tables.filter((t) => picked.includes(t.id));
  return (
    <div className="grid xl:grid-cols-[1fr_320px] gap-4">
      {plan ? <FloorMapClient document={plan.document} widthFt={plan.widthFt} lengthFt={plan.lengthFt} tables={tables} mode="staff" selectedIds={picked} onTableClick={(t) => { if (t.status === 'sold' || t.status === 'on_hold') return; setPicked((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id])); }} /> : <Notice>No floor plan yet.</Notice>}
      <div className="card p-4 space-y-3 h-fit">
        <p className="font-semibold">Assign tables manually</p>
        <p className="text-sm text-muted">For phone sales, comps, sponsors, cash or check. Click open or staff-reserved tables on the map.</p>
        {sel.length > 0 && <p className="text-sm">Selected: {sel.map((s) => s.label).join(', ')} · {money(sel.reduce((a, b) => a + b.priceCents, 0))}</p>}
        <Field label="Vendor"><select className="input" value={vendorId} onChange={(e) => setVendorId(e.target.value)}><option value="">Choose a vendor…</option>{vendors.map((v) => <option key={v.id} value={v.id}>{v.businessName}</option>)}</select></Field>
        <Field label="Paid by"><select className="input" value={method} onChange={(e) => setMethod(e.target.value as 'cash')}><option value="phone">Phone sale (paid elsewhere)</option><option value="cash">Cash</option><option value="check">Check</option><option value="comp">Comp / sponsor (free)</option></select></Field>
        <Field label="Note"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <FormError error={error} />
        <Button className="w-full" disabled={!canAssign || !sel.length || !vendorId} busy={busy} onClick={async () => { const r = await run(() => api('admin/orders/manual', { body: { vendorId, eventId, tableIds: picked, method, note } }), { success: 'Tables assigned and confirmation sent' }); if (r) setPicked([]); }}>Assign {sel.length || ''} {sel.length === 1 ? 'table' : 'tables'}</Button>
      </div>
    </div>
  );
}

/* ── Refunds & transfers ── */
export function RefundPanel({ orderId, reservations, remainingCents }: { orderId: string; reservations: { id: string; label: string; status: string; amountPaidCents: number }[]; remainingCents: number }) {
  const active = reservations.filter((r) => r.status === 'active');
  // Pre-select a table only when it is the only one. With several, staff pick explicitly, so a request to refund
  // one table can't release (and void the passes of) all of them by default.
  const [cancel, setCancel] = useState<string[]>(active.length === 1 ? [active[0].id] : []);
  const [s, setS] = useState<{ percent: number; suggestedCents: number; daysUntilEvent: number } | null>(null);
  const [amount, setAmount] = useState(''); const [dest, setDest] = useState<'card' | 'credit'>('card'); const [reason, setReason] = useState(''); const [override, setOverride] = useState('');
  const { run, busy, error } = useSubmit();
  useEffect(() => {
    // The suggestion endpoint reads an empty list as "the whole order", which no longer matches an empty selection.
    if (!cancel.length && active.length) { setS(null); setAmount(''); return; }
    api<{ percent: number; suggestedCents: number; daysUntilEvent: number }>(`admin/orders/${orderId}/refund-suggestion`, { body: { reservationIds: cancel } }).then((r) => { setS(r); setAmount(centsToDollars(r.suggestedCents)); }).catch(() => undefined);
  }, [orderId, cancel, active.length]);
  const cents = dollarsToCents(amount || '0');
  return (
    <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); await run(() => api(`admin/orders/${orderId}/refund`, { body: { amountCents: cents, destination: dest, reason, cancelReservationIds: cancel, overrideReason: override || null } }), { success: 'Refund issued' }); }}>
      {active.length > 1 && !cancel.length && <p className="text-sm bg-paper rounded-[8px] px-3 py-2">Tick the tables to release to see the policy refund, or type an amount to refund money without releasing a table.</p>}
      {active.length > 0 && <fieldset><legend className="label">Release these tables</legend><div className="flex flex-wrap gap-3">{active.map((r) => <label key={r.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={cancel.includes(r.id)} onChange={(e) => setCancel((c) => (e.target.checked ? [...c, r.id] : c.filter((x) => x !== r.id)))} />{r.label} ({money(r.amountPaidCents)})</label>)}</div><p className="hint">Released tables go back on sale, their QR passes stop working and the waitlist is emailed.</p></fieldset>}
      {s && <p className="text-sm bg-paper rounded-[8px] px-3 py-2">Policy: {s.daysUntilEvent} days before the show → <strong>{s.percent}%</strong>, suggested <strong>{money(s.suggestedCents)}</strong>. Left to refund: {money(remainingCents)}.</p>}
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Amount ($)"><input className="input tabular" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label="Refund to"><select className="input" value={dest} onChange={(e) => setDest(e.target.value as 'card')}><option value="card">Original card</option><option value="credit">Account credit</option></select></Field>
      </div>
      <Field label="Reason"><input className="input" required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Vendor cancelled" /></Field>
      {s && cents > s.suggestedCents && <Field label="Override reason (required above the policy amount)"><input className="input" required value={override} onChange={(e) => setOverride(e.target.value)} /></Field>}
      <FormError error={error} /><Button variant="danger" busy={busy}>Refund {money(cents)}</Button>
    </form>
  );
}

export function TransferPanel({ reservationId, currentEventId, events }: { reservationId: string; currentEventId: string; events: { id: string; name: string; slug: string }[] }) {
  const [eventId, setEventId] = useState(currentEventId); const [map, setMap] = useState<{ plan: PlanView | null; tables: MapTableState[] } | null>(null);
  const [to, setTo] = useState<MapTableState | null>(null); const [q, setQ] = useState<{ originalPaidCents: number; newPriceCents: number; differenceCents: number } | null>(null);
  const [cheaper, setCheaper] = useState<'credit' | 'refund_card'>('credit'); const [pricier, setPricier] = useState<'payment_link' | 'charge_card'>('payment_link');
  const { run, busy, error } = useSubmit();
  useEffect(() => { const ev = events.find((e) => e.id === eventId); if (!ev) return; setTo(null); setQ(null); api<{ plan: PlanView | null; tables: MapTableState[] }>(`admin/events/${eventId}/tables`).then(setMap).catch(() => setMap(null)); }, [eventId, events]);
  useEffect(() => { if (!to) return; api<{ originalPaidCents: number; newPriceCents: number; differenceCents: number }>(`admin/reservations/${reservationId}/transfer-quote?to=${to.id}`).then(setQ).catch(() => setQ(null)); }, [to, reservationId]);
  return (
    <div className="space-y-3">
      <Field label="Move to show"><select className="input" value={eventId} onChange={(e) => setEventId(e.target.value)}>{events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>
      {map?.plan && <FloorMapClient document={map.plan.document} widthFt={map.plan.widthFt} lengthFt={map.plan.lengthFt} tables={map.tables} mode="pick" height={360} selectedIds={to ? [to.id] : []} onTableClick={(t) => (t.status === 'available' || t.status === 'reserved') && setTo(t)} />}
      {to && q && <div className="text-sm bg-paper rounded-[8px] px-3 py-2">New table <strong>{to.label}</strong> costs {money(q.newPriceCents)}; vendor paid {money(q.originalPaidCents)}. {q.differenceCents > 0 ? <>They owe <strong>{money(q.differenceCents)}</strong>.</> : q.differenceCents < 0 ? <>They get back <strong>{money(-q.differenceCents)}</strong>.</> : 'Same price — moves immediately.'}</div>}
      {q && q.differenceCents > 0 && <Field label="Collect the difference by"><select className="input" value={pricier} onChange={(e) => setPricier(e.target.value as 'payment_link')}><option value="payment_link">Email a payment link (move completes when paid)</option><option value="charge_card">Charge the card on file</option></select></Field>}
      {q && q.differenceCents < 0 && <Field label="Return the difference as"><select className="input" value={cheaper} onChange={(e) => setCheaper(e.target.value as 'credit')}><option value="credit">Account credit</option><option value="refund_card">Refund to card</option></select></Field>}
      <FormError error={error} />
      <Button disabled={!to} busy={busy} onClick={() => run(() => api(`admin/reservations/${reservationId}/transfer`, { body: { toEventTableId: to!.id, cheaper, pricier } }), { success: 'Transfer processed — vendor emailed' })}>Move vendor{to ? ` to ${to.label}` : ''}</Button>
    </div>
  );
}

/* ── Vendor CRM ── */
export function VendorStaffPanel({ vendor, canManage, canCredit }: { vendor: { id: string; status: string; tags: string[]; staffNotes: string }; canManage: boolean; canCredit: boolean }) {
  const [tags, setTags] = useState(vendor.tags.join(', ')); const [notes, setNotes] = useState(vendor.staffNotes); const [credit, setCredit] = useState({ amount: '', reason: '' });
  const { run, busy, error } = useSubmit();
  return (
    <div className="space-y-4">
      {canManage && <div className="flex flex-wrap gap-2">{(['active', 'suspended', 'banned'] as const).filter((s) => s !== vendor.status).map((s) => <Button key={s} size="sm" variant={s === 'active' ? 'secondary' : 'danger'} onClick={() => confirm(`Set this vendor to ${s}?`) && run(() => api(`admin/vendors/${vendor.id}`, { method: 'PATCH', body: { status: s } }), { success: `Vendor ${s}` })}>{s === 'active' ? 'Reactivate' : s === 'suspended' ? 'Suspend' : 'Ban'}</Button>)}</div>}
      <Field label="Tags (comma separated)"><input className="input" value={tags} disabled={!canManage} onChange={(e) => setTags(e.target.value)} /></Field>
      <Field label="Staff notes (private)"><textarea className="input min-h-20" value={notes} disabled={!canManage} onChange={(e) => setNotes(e.target.value)} /></Field>
      {canManage && <Button size="sm" variant="secondary" busy={busy} onClick={() => run(() => api(`admin/vendors/${vendor.id}`, { method: 'PATCH', body: { tags: tags.split(',').map((t) => t.trim()).filter(Boolean), staffNotes: notes } }), { success: 'Saved' })}>Save tags and notes</Button>}
      {canCredit && <form className="border-t border-line pt-3 flex flex-wrap gap-2 items-end" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api(`admin/vendors/${vendor.id}/credit`, { body: { amountCents: dollarsToCents(credit.amount), reason: credit.reason } }), { success: 'Credit adjusted' }); if (r) setCredit({ amount: '', reason: '' }); }}>
        <Field label="Adjust credit ($, negative to deduct)"><input className="input w-36" inputMode="decimal" required value={credit.amount} onChange={(e) => setCredit({ ...credit, amount: e.target.value })} /></Field>
        <Field label="Reason"><input className="input" required minLength={3} value={credit.reason} onChange={(e) => setCredit({ ...credit, reason: e.target.value })} /></Field>
        <Button size="sm" variant="secondary">Apply</Button>
      </form>}
      <FormError error={error} />
    </div>
  );
}

export function RequestResolver({ id }: { id: string }) {
  const [note, setNote] = useState(''); const { run, busy, error } = useSubmit();
  return <div className="flex flex-wrap gap-2 items-center"><input className="input w-56 py-1.5 text-sm" placeholder="Note to file" value={note} onChange={(e) => setNote(e.target.value)} /><Button size="sm" variant="secondary" busy={busy} onClick={() => run(() => api(`admin/requests/${id}`, { body: { status: 'approved', note } }), { success: 'Marked approved' })}>Approve</Button><Button size="sm" variant="ghost" onClick={() => run(() => api(`admin/requests/${id}`, { body: { status: 'declined', note } }), { success: 'Declined' })}>Decline</Button><FormError error={error} /></div>;
}

/* ── Promo codes ── */
export function PromoForm({ events }: { events: { id: string; name: string }[] }) {
  const [v, setV] = useState({ code: '', description: '', discountType: 'percent', amount: '10', usageLimit: '', perVendorLimit: '1', eventIds: [] as string[], tierKeys: '', eligibility: 'anyone', startsAt: '', endsAt: '', minSpend: '', minTables: '', stackable: false, restoreOnRefund: true });
  const { run, busy, error } = useSubmit();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV((s) => ({ ...s, [k]: e.target.type === 'checkbox' ? (e.target as HTMLInputElement).checked : e.target.value }));
  const amountCents = v.discountType === 'percent' ? Number(v.amount) : v.discountType === 'fixed' ? dollarsToCents(v.amount || '0') : 0;
  return (
    <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api('admin/promos', { body: { code: v.code, description: v.description, discountType: v.discountType, amount: amountCents, usageLimit: v.usageLimit ? Number(v.usageLimit) : null, perVendorLimit: v.perVendorLimit ? Number(v.perVendorLimit) : null, eventIds: v.eventIds, tierKeys: v.tierKeys.split(',').map((s) => s.trim()).filter(Boolean), tableIds: [], eligibility: v.eligibility, vendorIds: [], startsAt: iso(v.startsAt), endsAt: iso(v.endsAt), minSpendCents: v.minSpend ? dollarsToCents(v.minSpend) : null, minTables: v.minTables ? Number(v.minTables) : null, stackable: v.stackable, restoreOnRefund: v.restoreOnRefund } }), { success: `Code ${v.code.toUpperCase()} created` }); if (r) setV((s) => ({ ...s, code: '', description: '' })); }}>
      <div className="grid sm:grid-cols-4 gap-3">
        {/* Browsers compile `pattern` with the regex v flag, where an unescaped "-" in a class is a syntax error and the whole rule is silently ignored. */}
        <Field label="Code"><input className="input uppercase" required pattern="[A-Za-z0-9_\-]{3,32}" value={v.code} onChange={set('code')} /></Field>
        <Field label="Discount"><select className="input" value={v.discountType} onChange={set('discountType')}><option value="percent">Percent off</option><option value="fixed">Amount off</option><option value="free_table">Free table</option><option value="free_addon">Free add-on</option></select></Field>
        {(v.discountType === 'percent' || v.discountType === 'fixed') && <Field label={v.discountType === 'percent' ? 'Percent' : 'Amount ($)'}><input className="input" required value={v.amount} onChange={set('amount')} /></Field>}
        <Field label="Description"><input className="input" value={v.description} onChange={set('description')} /></Field>
        <Field label="Total uses" hint="Empty = unlimited"><input className="input" type="number" min={1} value={v.usageLimit} onChange={set('usageLimit')} /></Field>
        <Field label="Uses per vendor" hint="Empty = unlimited"><input className="input" type="number" min={1} value={v.perVendorLimit} onChange={set('perVendorLimit')} /></Field>
        <Field label="Who can use it"><select className="input" value={v.eligibility} onChange={set('eligibility')}><option value="anyone">Anyone</option><option value="new_vendors">First-time vendors</option></select></Field>
        <Field label="Tiers" hint="e.g. standard, premium — empty = all"><input className="input" value={v.tierKeys} onChange={set('tierKeys')} /></Field>
        <Field label="Starts"><input className="input" type="datetime-local" value={v.startsAt} onChange={set('startsAt')} /></Field>
        <Field label="Ends"><input className="input" type="datetime-local" value={v.endsAt} onChange={set('endsAt')} /></Field>
        <Field label="Minimum spend ($)"><input className="input" inputMode="decimal" value={v.minSpend} onChange={set('minSpend')} /></Field>
        <Field label="Minimum tables"><input className="input" type="number" min={1} value={v.minTables} onChange={set('minTables')} /></Field>
      </div>
      <fieldset><legend className="label">Shows (none = all shows)</legend><div className="flex flex-wrap gap-3">{events.map((e) => <label key={e.id} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={v.eventIds.includes(e.id)} onChange={(x) => setV((s) => ({ ...s, eventIds: x.target.checked ? [...s.eventIds, e.id] : s.eventIds.filter((i) => i !== e.id) }))} />{e.name}</label>)}</div></fieldset>
      <div className="flex flex-wrap gap-5 text-sm"><label className="flex items-center gap-1.5"><input type="checkbox" checked={v.stackable} onChange={set('stackable')} />Can combine with early-bird pricing</label><label className="flex items-center gap-1.5"><input type="checkbox" checked={v.restoreOnRefund} onChange={set('restoreOnRefund')} />Give the use back if the order is fully refunded</label></div>
      <p className="text-xs text-muted">Only one code can be used per order.</p>
      <FormError error={error} /><Button busy={busy}>Create code</Button>
    </form>
  );
}

export function BulkPromoForm() {
  const [v, setV] = useState({ prefix: 'SPONSOR', count: 50, discountType: 'free_table', amount: '' }); const [batch, setBatch] = useState<{ batchId: string; codes: string[] } | null>(null);
  const { run, busy, error } = useSubmit();
  return (
    <div className="space-y-3">
      <form className="flex flex-wrap gap-2 items-end" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api<{ batchId: string; codes: string[] }>('admin/promos/bulk', { body: { prefix: v.prefix, count: v.count, discountType: v.discountType, amount: v.discountType === 'percent' ? Number(v.amount) : v.discountType === 'fixed' ? dollarsToCents(v.amount || '0') : 0 } }), { success: 'Codes generated' }); if (r) setBatch(r); }}>
        <Field label="Prefix"><input className="input w-32 uppercase" required value={v.prefix} onChange={(e) => setV({ ...v, prefix: e.target.value })} /></Field>
        <Field label="How many"><input className="input w-24" type="number" min={1} max={500} value={v.count} onChange={(e) => setV({ ...v, count: Number(e.target.value) })} /></Field>
        <Field label="Discount"><select className="input" value={v.discountType} onChange={(e) => setV({ ...v, discountType: e.target.value })}><option value="free_table">Free table</option><option value="percent">Percent off</option><option value="fixed">Amount off</option></select></Field>
        {v.discountType !== 'free_table' && <Field label={v.discountType === 'percent' ? 'Percent' : 'Amount ($)'}><input className="input w-24" required value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></Field>}
        <Button busy={busy} variant="secondary">Generate single-use codes</Button>
      </form>
      {batch && <p className="text-sm">{batch.codes.length} codes created ({batch.codes.slice(0, 3).join(', ')}…). <a className="link" href={`/api/v1/admin/promos/batch/${batch.batchId}`}>Download CSV</a></p>}
      <FormError error={error} />
    </div>
  );
}

/* ── Communications ── */
export function BlastComposer({ events }: { events: { id: string; name: string; tiers: { key: string; name: string }[] }[] }) {
  const [v, setV] = useState({ name: '', subject: '', body: 'Hi {first_name},\n\n', type: 'event_vendors', eventId: events[0]?.id ?? '', tierKey: 'standard', nextEventId: events[1]?.id ?? '', isMarketing: false, when: '' });
  const [preview, setPreview] = useState<{ count: number; sample: { email: string }[] } | null>(null);
  const { run, busy, error } = useSubmit();
  const segment = () => v.type === 'all_vendors' ? { type: 'all_vendors' } : v.type === 'tier' ? { type: 'tier', eventId: v.eventId, tierKey: v.tierKey } : v.type === 'past_not_booked' ? { type: 'past_not_booked', pastEventId: v.eventId, nextEventId: v.nextEventId } : { type: v.type, eventId: v.eventId };
  useEffect(() => { api<{ count: number; sample: { email: string }[] }>('admin/comms/segment-preview', { body: { segment: segment() } }).then(setPreview).catch(() => setPreview(null)); }, [v.type, v.eventId, v.tierKey, v.nextEventId]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = () => api<{ id: string }>('admin/comms/blasts', { body: { name: v.name, subject: v.subject, body: v.body, segment: segment(), isMarketing: v.isMarketing } });
  const tiers = events.find((e) => e.id === v.eventId)?.tiers ?? [];
  return (
    <form className="space-y-3" onSubmit={(e) => e.preventDefault()}>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Internal name"><input className="input" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Dallas — load-in reminder" /></Field>
        <Field label="Audience"><select className="input" value={v.type} onChange={(e) => setV({ ...v, type: e.target.value })}><option value="event_vendors">Vendors booked at a show</option><option value="not_checked_in">Booked but not checked in</option><option value="unpaid">Unpaid or failed payment</option><option value="tier">Booked in a tier</option><option value="past_not_booked">Past vendors not booked for the next show</option><option value="all_vendors">All active vendors</option></select></Field>
        {v.type !== 'all_vendors' && <Field label={v.type === 'past_not_booked' ? 'Past show' : 'Show'}><select className="input" value={v.eventId} onChange={(e) => setV({ ...v, eventId: e.target.value })}>{events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>}
        {v.type === 'tier' && <Field label="Tier"><select className="input" value={v.tierKey} onChange={(e) => setV({ ...v, tierKey: e.target.value })}>{tiers.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field>}
        {v.type === 'past_not_booked' && <Field label="Next show"><select className="input" value={v.nextEventId} onChange={(e) => setV({ ...v, nextEventId: e.target.value })}>{events.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></Field>}
      </div>
      {preview && <p className="text-sm text-muted">{preview.count} recipients{preview.sample.length ? ` (e.g. ${preview.sample.map((s) => s.email).join(', ')})` : ''}.</p>}
      <Field label="Subject"><input className="input" required value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} /></Field>
      <Field label="Message" hint="Merge tags: {first_name} {business_name} {event_name} {table_number} {load_in_time}. Blank lines start new paragraphs."><textarea className="input min-h-40" required value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.isMarketing} onChange={(e) => setV({ ...v, isMarketing: e.target.checked })} />Marketing email (adds an unsubscribe link and skips people who opted out)</label>
      <div className="flex flex-wrap gap-2 items-end">
        <Button type="button" variant="secondary" busy={busy} onClick={async () => { const b = await run(save, { refresh: false }); if (b) await run(() => api(`admin/comms/blasts/${b.id}/test`, { body: {} }), { success: 'Saved as draft and sent a test to you' }); }}>Save and send me a test</Button>
        <Button type="button" busy={busy} onClick={async () => { if (!confirm(`Send to ${preview?.count ?? 0} recipients now?`)) return; const b = await run(save, { refresh: false }); if (b) await run(() => api(`admin/comms/blasts/${b.id}/send`, { body: {} }), { success: 'Blast sent' }); }}>Send now</Button>
        <Field label="or schedule for"><input className="input" type="datetime-local" value={v.when} onChange={(e) => setV({ ...v, when: e.target.value })} /></Field>
        <Button type="button" variant="secondary" disabled={!v.when} busy={busy} onClick={async () => { const b = await run(save, { refresh: false }); if (b) await run(() => api(`admin/comms/blasts/${b.id}/schedule`, { body: { scheduledFor: iso(v.when) } }), { success: 'Blast scheduled' }); }}>Schedule</Button>
      </div>
      <FormError error={error} />
    </form>
  );
}

export function AutomationRow({ rule }: { rule: { id: string; name: string; trigger: 'before_event' | 'after_event' | 'abandoned_hold'; offsetHours: number; subject: string; body: string; enabled: boolean; disabledEventIds: string[] } }) {
  const { run, busy } = useSubmit();
  return <Button size="sm" variant={rule.enabled ? 'secondary' : 'primary'} busy={busy} onClick={() => run(() => api(`admin/comms/automations/${rule.id}`, { method: 'PUT', body: { ...rule, enabled: !rule.enabled } }), { success: rule.enabled ? 'Automation off' : 'Automation on' })}>{rule.enabled ? 'Turn off' : 'Turn on'}</Button>;
}

export function AnnouncementForm({ events }: { events: { id: string; name: string }[] }) {
  const [v, setV] = useState({ eventId: '', title: '', body: '' }); const { run, busy, error } = useSubmit();
  return <form className="space-y-2" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api('admin/comms/announcements', { body: { ...v, eventId: v.eventId || null } }), { success: 'Posted to vendor dashboards' }); if (r) setV({ eventId: '', title: '', body: '' }); }}>
    <div className="grid sm:grid-cols-2 gap-2"><Field label="Title"><input className="input" required value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field><Field label="Shown to"><select className="input" value={v.eventId} onChange={(e) => setV({ ...v, eventId: e.target.value })}><option value="">All vendors</option>{events.map((e) => <option key={e.id} value={e.id}>Vendors at {e.name}</option>)}</select></Field></div>
    <Field label="Message"><textarea className="input" required value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} /></Field>
    <FormError error={error} /><Button size="sm" busy={busy}>Post announcement</Button>
  </form>;
}

/* ── Staff, roles, settings ── */
export function StaffInvite() {
  const [v, setV] = useState({ name: '', email: '', role: 'event_manager' }); const { run, busy, error } = useSubmit();
  return <form className="flex flex-wrap gap-2 items-end" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api('admin/staff', { body: { name: v.name, email: v.email, roles: [v.role] } }), { success: `Invite sent to ${v.email}` }); if (r) setV({ ...v, name: '', email: '' }); }}>
    <Field label="Name"><input className="input" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></Field>
    <Field label="Email"><input className="input" type="email" required value={v.email} onChange={(e) => setV({ ...v, email: e.target.value })} /></Field>
    <Field label="Role"><select className="input" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}>{(['super_admin', 'event_manager', 'finance', 'communications', 'checkin_staff'] as RoleKey[]).map((r) => <option key={r} value={r}>{ROLE_DEFINITIONS[r].name}</option>)}</select></Field>
    <Button busy={busy}>Invite</Button><FormError error={error} />
  </form>;
}

export function StaffRow({ id, roles, active, self }: { id: string; roles: string[]; active: boolean; self: boolean }) {
  const { run, busy, error } = useSubmit();
  return <span className="flex flex-wrap gap-2 items-center justify-end">
    <select aria-label="Role" className="input w-auto py-1 text-sm" defaultValue={roles[0]} disabled={self} onChange={(e) => run(() => api(`admin/staff/${id}`, { method: 'PATCH', body: { roles: [e.target.value] } }), { success: 'Role updated' })}>{(['super_admin', 'event_manager', 'finance', 'communications', 'checkin_staff'] as RoleKey[]).map((r) => <option key={r} value={r}>{ROLE_DEFINITIONS[r].name}</option>)}</select>
    {!self && <Button size="sm" variant={active ? 'ghost' : 'secondary'} busy={busy} onClick={() => run(() => api(`admin/staff/${id}`, { method: 'PATCH', body: { active: !active } }), { success: active ? 'Access revoked' : 'Reactivated' })}>{active ? 'Revoke access' : 'Reactivate'}</Button>}
    {error && <span className="text-xs text-danger">{error}</span>}
  </span>;
}

export function RolesMatrix({ roles, grants }: { roles: { key: string; name: string }[]; grants: { roleKey: string; permissionKey: string }[] }) {
  const [g, setG] = useState(() => new Set(grants.map((x) => `${x.roleKey}:${x.permissionKey}`))); const { run, busy, error } = useSubmit();
  const editable = roles.filter((r) => r.key !== 'super_admin');
  return (
    <div className="space-y-3">
      <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Permission</th>{roles.map((r) => <th key={r.key} className="text-center">{r.name}</th>)}</tr></thead><tbody>
        {Object.entries(PERMISSIONS).map(([p, d]) => <tr key={p}><td><span className="font-medium">{p}</span><span className="block text-xs text-muted">{d}</span></td>{roles.map((r) => { const k = `${r.key}:${p}`; return <td key={r.key} className="text-center"><input type="checkbox" aria-label={`${r.name}: ${p}`} checked={r.key === 'super_admin' || g.has(k)} disabled={r.key === 'super_admin'} onChange={(e) => setG((s) => { const n = new Set(s); if (e.target.checked) n.add(k); else n.delete(k); return n; })} /></td>; })}</tr>)}
      </tbody></table></div>
      <Button busy={busy} onClick={() => run(async () => { for (const r of editable) await api(`admin/roles/${r.key}`, { method: 'PUT', body: { permissions: [...g].filter((x) => x.startsWith(`${r.key}:`)).map((x) => x.split(':')[1]) } }); }, { success: 'Role permissions saved' })}>Save permissions</Button>
      <FormError error={error} />
    </div>
  );
}

export function SettingsForm({ initial }: { initial: { businessName: string; supportEmail: string; defaultCancellationPolicy: string; defaultTransferPolicy: string; salesTaxNote: string } }) {
  const [v, setV] = useState(initial); const { run, busy, error } = useSubmit();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  return <form className="space-y-3" onSubmit={async (e) => { e.preventDefault(); await run(() => api('admin/settings', { method: 'PUT', body: v }), { success: 'Settings saved' }); }}>
    <div className="grid sm:grid-cols-2 gap-3"><Field label="Business name"><input className="input" value={v.businessName} onChange={set('businessName')} /></Field><Field label="Support email"><input className="input" type="email" value={v.supportEmail} onChange={set('supportEmail')} /></Field></div>
    <Field label="Default cancellation policy (new events)"><textarea className="input" value={v.defaultCancellationPolicy} onChange={set('defaultCancellationPolicy')} /></Field>
    <Field label="Default transfer policy"><textarea className="input" value={v.defaultTransferPolicy} onChange={set('defaultTransferPolicy')} /></Field>
    <Field label="Sales tax note"><input className="input" value={v.salesTaxNote} onChange={set('salesTaxNote')} /></Field>
    <FormError error={error} /><Button busy={busy}>Save settings</Button>
  </form>;
}

export function RunJobsButton() {
  const { run, busy } = useSubmit(); const [r, setR] = useState<string | null>(null);
  return <span className="inline-flex items-center gap-3"><Button size="sm" variant="secondary" busy={busy} onClick={async () => { const x = await run(() => api<Record<string, number | string>>('admin/jobs/run', { body: {} })); if (x) setR(`Released ${x.purgedHolds} old holds, sent ${x.blastsSent} scheduled blasts and ${x.automationEmails} automation emails.`); }}>Run scheduled jobs now</Button>{r && <span className="text-sm text-muted">{r}</span>}</span>;
}
