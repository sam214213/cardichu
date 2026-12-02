'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { FloorMapClient, MapLegend } from '@/components/floorplan';
import type { MapTableState } from '@/components/floorplan/FloorMap';
import { Button, Countdown, Field, FormError } from '@/components/ui/client';
import { DevPaymentNotice, Notice, cx } from '@/components/ui';
import { INCLUSION_LABELS, type PlanBackground, type PlanDocument } from '@/shared/floorplan';
import { money } from '@/shared/format';

interface MapResp { plan: { document: PlanDocument; widthFt: number; lengthFt: number; background: PlanBackground | null } | null; tables: MapTableState[]; sales: { open: boolean; reason: string }; phase: string; event: { status: string; maxTablesPerVendor: number }; serverTime: string; nextChangeAt: string | null }
interface Quote { lines: { key: string; description: string; totalCents: number; discountCents: number; kind: string }[]; subtotalCents: number; discountCents: number; taxCents: number; totalCents: number; creditAppliedCents: number; amountDueCents: number; promo: { code: string; ok: boolean; message: string } | null; creditBalanceCents: number; holdExpiresAt: string | null }
interface Addon { id: string; name: string; description: string; priceCents: number; maxPerOrder: number }

type Blocked = { kind: 'unverified'; email: string } | { kind: 'not_owner' } | null;

export function BookingFlow({ eventId, slug, addons, terms, purchaseMode, application, canBuy, blocked = null }: { eventId: string; slug: string; addons: Addon[]; terms: string; purchaseMode: 'instant' | 'approval'; application: string | null; canBuy: boolean; blocked?: Blocked }) {
  const router = useRouter();
  const [map, setMap] = useState<MapResp | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [inspect, setInspect] = useState<MapTableState | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [promo, setPromo] = useState(''); const [applied, setApplied] = useState<string | null>(null);
  const [useCredit, setUseCredit] = useState(false); const [agree, setAgree] = useState(false);
  const [sim, setSim] = useState<'approve' | 'decline'>('approve');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState<string | null>(null); const [error, setError] = useState<string | null>(null); const [note, setNote] = useState<string | null>(null);
  const [appMsg, setAppMsg] = useState('');

  // Map loads can overlap (live updates, timers, after an action). Only the newest request may update the
  // screen, so a slow older response can't overwrite fresher data (e.g. hide a hold that just succeeded).
  const loadSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try { const m = await api<MapResp>(`events/${slug}/map?as=vendor`); if (seq === loadSeq.current) setMap(m); }
    catch (e) { if (seq === loadSeq.current) setError((e as Error).message); }
  }, [slug]);
  const held = useMemo(() => map?.tables.filter((t) => t.mine === 'held') ?? [], [map]);
  const booked = useMemo(() => map?.tables.filter((t) => t.mine === 'booked') ?? [], [map]);
  const refreshQuote = useCallback(async (code = applied) => {
    if (!held.length) { setQuote(null); return; }
    try { setQuote(await api<Quote>(`vendor/events/${eventId}/quote`, { body: { addons: Object.entries(qty).map(([addonId, quantity]) => ({ addonId, quantity })), promoCode: code, useCredit } })); } catch (e) { setError((e as Error).message); }
  }, [applied, eventId, held.length, qty, useCredit]);

  const live = useLiveMap(slug, load);
  // Time-based changes (a hold expiring, sales opening or closing) send no signal, so re-check right after the
  // next one. Measured against the server's clock, so a wrong clock on this device doesn't matter.
  useEffect(() => {
    if (!map?.nextChangeAt) return;
    const ms = new Date(map.nextChangeAt).getTime() - new Date(map.serverTime).getTime() + 500;
    if (ms > 2 ** 31 - 1) return;
    const t = setTimeout(load, Math.max(ms, 0)); return () => clearTimeout(t);
  }, [map?.nextChangeAt, map?.serverTime, load]);
  useEffect(() => { refreshQuote(); }, [refreshQuote, held.map((h) => h.id).join()]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (map) setPicked((p) => p.filter((id) => map.tables.find((t) => t.id === id)?.status === 'available')); }, [map]);

  const toggle = (t: MapTableState) => { setInspect(t); if (t.mine === 'held' || t.status !== 'available') return; setError(null); setPicked((p) => (p.includes(t.id) ? p.filter((x) => x !== t.id) : [...p, t.id])); };
  // Stay busy until the refreshed map has arrived; otherwise the button and cart briefly show the old state
  // (after "Hold" the selection cleared but the cart hadn't loaded yet, with no spinner, for several seconds).
  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label); setError(null); setNote(null);
    try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.'); }
    finally { try { await load(); } finally { setBusy(null); } }
  };

  if (!map) return <div className="h-[420px] card grid place-items-center text-muted">Loading the floor map…</div>;
  if (!map.plan) return <Notice>The floor plan for this show isn’t published yet.</Notice>;
  const selectable = canBuy && map.sales.open && (purchaseMode === 'instant' || application === 'approved');

  return (
    <div className="grid lg:grid-cols-[1fr_360px] gap-6 items-start">
      <div className="min-w-0">
        <FloorMapClient document={map.plan.document} widthFt={map.plan.widthFt} lengthFt={map.plan.lengthFt} background={map.plan.background} tables={map.tables} mode="vendor" selectedIds={picked} onTableClick={toggle} onTableHover={(t) => t && setInspect(t)} />
        <div className="mt-2 flex flex-wrap justify-between gap-2"><MapLegend mode="vendor" /><span className="text-xs text-muted inline-flex items-center gap-1.5" aria-live="polite"><span className={cx('w-2 h-2 rounded-full', live ? 'bg-success' : 'bg-warn')} aria-hidden />{live ? 'Live: tables update as they sell' : 'Reconnecting… checking every few seconds'}</span></div>
        {inspect && (
          <div className="card p-4 mt-4 flex flex-wrap gap-x-8 gap-y-2 items-center">
            <div><p className="text-sm text-muted">Table</p><p className="font-display text-2xl font-bold">{inspect.label}</p></div>
            <div><p className="text-sm text-muted">Tier</p><p className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full" style={{ background: inspect.tierColor }} />{inspect.tierName}</p></div>
            <div><p className="text-sm text-muted">Size</p><p className="tabular">{inspect.widthFt} × {inspect.depthFt} ft{inspect.chairs ? ` · ${inspect.chairs} chairs` : ''}</p></div>
            <div><p className="text-sm text-muted">Price</p><p className="font-semibold tabular">{money(inspect.priceCents)}</p></div>
            <div className="basis-full text-sm text-muted">{inspect.inclusions.length ? `Includes ${inspect.inclusions.map((i) => INCLUSION_LABELS[i] ?? i).join(', ').toLowerCase()}.` : 'No extras included.'} {inspect.status !== 'available' && !inspect.mine && <span className="text-ink">This table is {inspect.status.replace('_', ' ')}.</span>}</div>
          </div>
        )}
      </div>

      <aside className="space-y-4 lg:sticky lg:top-20">
        {!map.sales.open && <Notice tone="amber">{map.sales.reason}</Notice>}
        {map.sales.open && blocked?.kind === 'unverified' && (
          <div className="card p-4 space-y-2" role="status">
            <p className="font-semibold">Confirm your email to book</p>
            <p className="text-sm text-muted">We sent a confirmation link to {blocked.email}. Open it, then come back to pick your tables. You can look around the map in the meantime.</p>
            <a className="link text-sm" href="/verify-email?resend=1">Send a new link</a>
          </div>
        )}
        {map.sales.open && blocked?.kind === 'not_owner' && <Notice tone="amber">Only the account owner can book tables for your business.</Notice>}
        {map.event.status === 'sold_out' && <Button variant="secondary" className="w-full" busy={busy === 'wait'} onClick={() => act('wait', async () => { await api(`vendor/events/${eventId}/waitlist`, { body: {} }); setNote('You’re on the waitlist. We’ll email you when a table opens.'); })}>Join the waitlist</Button>}
        {purchaseMode === 'approval' && application !== 'approved' && (
          <div className="card p-4 space-y-3">
            <p className="font-semibold">This show reviews vendors first</p>
            {application ? <p className="text-sm">Your application is <strong>{application}</strong>. We’ll email you when staff decide.</p> : <>
              <Field label="Tell the organisers what you’ll bring"><textarea className="input min-h-24" value={appMsg} onChange={(e) => setAppMsg(e.target.value)} maxLength={2000} /></Field>
              <Button busy={busy === 'apply'} onClick={() => act('apply', async () => { await api(`vendor/events/${eventId}/apply`, { body: { message: appMsg } }); router.refresh(); })}>Send application</Button>
            </>}
          </div>
        )}
        {booked.length > 0 && <Notice tone="green">You already have {booked.map((b) => b.label).join(', ')} at this show.</Notice>}

        {selectable && held.length === 0 && (
          <div className="card p-4">
            <p className="font-semibold">Choose your tables</p>
            <p className="text-sm text-muted mt-1">Tap open tables on the map. Up to {map.event.maxTablesPerVendor} per vendor. We hold them for 10 minutes while you check out.</p>
            {picked.length > 0 && <ul className="mt-3 text-sm space-y-1">{picked.map((id) => { const t = map.tables.find((x) => x.id === id)!; return <li key={id} className="flex justify-between"><span>{t.label} · {t.tierName}</span><span className="tabular">{money(t.priceCents)}</span></li>; })}</ul>}
            <Button className="w-full mt-3" disabled={!picked.length} busy={busy === 'hold'} onClick={() => act('hold', async () => { await api(`vendor/events/${eventId}/holds`, { body: { tableIds: picked } }); setPicked([]); })}>{picked.length ? `Hold ${picked.length} ${picked.length === 1 ? 'table' : 'tables'}` : 'Select a table on the map'}</Button>
          </div>
        )}

        {held.length > 0 && quote && (
          <div className="card p-4 space-y-4">
            <div className="flex items-center justify-between"><p className="font-semibold">Your hold</p>{quote.holdExpiresAt && <span className="text-sm">Expires in <Countdown until={quote.holdExpiresAt} onExpire={load} /></span>}</div>
            <ul className="text-sm space-y-1.5">{quote.lines.map((l) => <li key={l.key} className="flex justify-between gap-2"><span>{l.description}</span><span className="tabular">{money(l.totalCents)}</span></li>)}</ul>
            <button className="link text-sm" disabled={!!busy} onClick={() => act('release', async () => { await api(`vendor/events/${eventId}/holds`, { method: 'DELETE' }); })}>Release hold</button>
            {addons.length > 0 && <fieldset className="space-y-2"><legend className="label">Add-ons</legend>{addons.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 text-sm"><span>{a.name} <span className="text-muted">{money(a.priceCents)}</span></span>
                <select aria-label={`${a.name} quantity`} className="input w-20 py-1" value={qty[a.id] ?? 0} onChange={(e) => setQty((q) => ({ ...q, [a.id]: Number(e.target.value) }))}>{Array.from({ length: a.maxPerOrder + 1 }, (_, i) => <option key={i} value={i}>{i}</option>)}</select></div>
            ))}</fieldset>}
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const c = promo.trim().toUpperCase() || null; setApplied(c); refreshQuote(c); }}>
              <input className="input uppercase" placeholder="Promo code" value={promo} onChange={(e) => setPromo(e.target.value)} aria-label="Promo code" /><Button variant="secondary" size="sm">Apply</Button>
            </form>
            {quote.promo && <p className={cx('text-sm', quote.promo.ok ? 'text-success' : 'text-danger')}>{quote.promo.code}: {quote.promo.message}</p>}
            {quote.creditBalanceCents > 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={useCredit} onChange={(e) => setUseCredit(e.target.checked)} />Use account credit ({money(quote.creditBalanceCents)} available)</label>}
            <dl className="text-sm space-y-1 border-t border-line pt-3">
              <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular">{money(quote.subtotalCents)}</dd></div>
              {quote.discountCents > 0 && <div className="flex justify-between text-success"><dt>Discount</dt><dd className="tabular">−{money(quote.discountCents)}</dd></div>}
              {quote.taxCents > 0 && <div className="flex justify-between"><dt>Sales tax</dt><dd className="tabular">{money(quote.taxCents)}</dd></div>}
              {quote.creditAppliedCents > 0 && <div className="flex justify-between"><dt>Account credit</dt><dd className="tabular">−{money(quote.creditAppliedCents)}</dd></div>}
              <div className="flex justify-between font-semibold text-base pt-1"><dt>Due now</dt><dd className="tabular">{money(quote.amountDueCents)}</dd></div>
            </dl>
            <details className="text-sm"><summary className="cursor-pointer text-muted">Cancellation and transfer policy</summary><p className="mt-2 whitespace-pre-line">{terms}</p></details>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={agree} onChange={(e) => setAgree(e.target.checked)} />I agree to the cancellation and transfer policy.</label>
            <DevPaymentNotice />
            <fieldset className="text-sm flex gap-4"><legend className="sr-only">Simulated card result</legend><label className="flex items-center gap-1.5"><input type="radio" checked={sim === 'approve'} onChange={() => setSim('approve')} />Simulate approval</label><label className="flex items-center gap-1.5"><input type="radio" checked={sim === 'decline'} onChange={() => setSim('decline')} />Simulate decline</label></fieldset>
            <FormError error={error} />
            <Button className="w-full" size="lg" disabled={!agree} busy={busy === 'pay'} onClick={() => act('pay', async () => {
              const r = await api<{ orderId: string }>(`vendor/events/${eventId}/checkout`, { body: { addons: Object.entries(qty).map(([addonId, quantity]) => ({ addonId, quantity })), promoCode: applied, useCredit, acceptTerms: agree, paymentSourceToken: sim === 'decline' ? 'dev-decline' : 'dev-ok' } });
              router.push(`/vendor/orders/${r.orderId}?new=1`);
            })}>{quote.amountDueCents ? `Pay ${money(quote.amountDueCents)}` : 'Confirm booking'}</Button>
          </div>
        )}
        {!(held.length > 0 && quote) && <FormError error={error} />}
        {note && <Notice tone="green">{note}</Notice>}
      </aside>
    </div>
  );
}

/**
 * Keeps the map current. Listens on the server's live stream and re-fetches the map when it says something
 * changed. While the stream is down (or unsupported) it falls back to checking every 5 seconds, and a slow
 * 60-second check plus a refresh when the tab comes back to the front cover anything missed.
 */
function useLiveMap(slug: string, load: () => Promise<void>) {
  const [live, setLive] = useState(false);
  useEffect(() => {
    void load();
    let fallback: ReturnType<typeof setInterval> | null = null;
    const startFallback = () => { if (!fallback) fallback = setInterval(load, 5000); };
    const stopFallback = () => { if (fallback) { clearInterval(fallback); fallback = null; } };
    let es: EventSource | null = null; let connectedBefore = false;
    if (typeof EventSource !== 'undefined') {
      es = new EventSource(`/api/v1/events/${encodeURIComponent(slug)}/map/live`);
      es.addEventListener('ready', () => { setLive(true); stopFallback(); if (connectedBefore) void load(); connectedBefore = true; }); // catch up after a reconnect
      es.addEventListener('change', () => { void load(); });
      es.onerror = () => { setLive(false); startFallback(); }; // the browser reconnects on its own
    } else startFallback();
    const slow = setInterval(load, 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { es?.close(); stopFallback(); clearInterval(slow); document.removeEventListener('visibilitychange', onVisible); };
  }, [slug, load]);
  return live;
}

