'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Button } from '@/components/ui/client';
import { cx } from '@/components/ui';
import { dateTime } from '@/shared/format';

type Ev = { id: string; name: string; city: string; state: string; startsAt: string; timezone: string };
type Result = { result: string; label?: string; vendorName?: string; at?: string; by?: string; eventName?: string; checkinId?: string; offline?: boolean };
type Bundle = { eventId: string; generatedAt: string; entries: { reservationId: string; tokenHash: string; label: string; vendorName: string; email: string; checkedIn: boolean }[] };
type Queued = { clientScanId: string; token?: string; reservationId?: string; scannedAt: string };
const LS = (eventId: string) => ({ bundle: `cdc-ci-bundle-${eventId}`, queue: `cdc-ci-queue-${eventId}` });
const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or disabled */ } };
async function sha256(s: string) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s.trim())); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join(''); }

export function CheckinApp({ events, initialEvent, staffName }: { events: Ev[]; initialEvent?: string; staffName: string }) {
  const [eventId, setEventId] = useState(initialEvent && events.some((e) => e.id === initialEvent) ? initialEvent : '');
  const [tab, setTab] = useState<'scan' | 'search' | 'board'>('scan');
  const [online, setOnline] = useState(true);
  const [result, setResult] = useState<Result | null>(null);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const ev = events.find((e) => e.id === eventId);

  useEffect(() => { setOnline(navigator.onLine); const on = () => setOnline(true), off = () => setOnline(false); window.addEventListener('online', on); window.addEventListener('offline', off); if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined); return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); }; }, []);
  useEffect(() => { if (!eventId) return; setBundle(read(LS(eventId).bundle, null)); setQueue(read(LS(eventId).queue, [])); }, [eventId]);

  const download = useCallback(async () => { if (!eventId) return; try { const b = await api<Bundle>(`checkin/${eventId}/bundle`); write(LS(eventId).bundle, b); setBundle(b); setMsg(`Saved ${b.entries.length} passes for offline scanning.`); } catch (e) { setMsg((e as Error).message); } }, [eventId]);
  const sync = useCallback(async () => {
    if (!eventId || !queue.length) return;
    try { const r = await api<Result[]>(`checkin/${eventId}/sync`, { body: { scans: queue } }); write(LS(eventId).queue, []); setQueue([]); setMsg(`Synced ${r.length} offline scans (${r.filter((x) => x.result === 'ok').length} new check-ins).`); }
    catch (e) { setMsg(`Sync failed: ${(e as Error).message}. Scans stay queued.`); }
  }, [eventId, queue]);
  useEffect(() => { if (online && queue.length) sync(); }, [online]); // eslint-disable-line react-hooks/exhaustive-deps

  const enqueue = (q: Omit<Queued, 'clientScanId' | 'scannedAt'>) => { const item = { ...q, clientScanId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, scannedAt: new Date().toISOString() }; const next = [...queue, item]; setQueue(next); write(LS(eventId).queue, next); };
  const offlineResult = async (token: string): Promise<Result> => {
    if (!bundle) return { result: 'invalid', offline: true };
    const h = await sha256(token); const e = bundle.entries.find((x) => x.tokenHash === h);
    if (!e) return { result: 'invalid', offline: true };
    if (e.checkedIn || queue.some((q) => q.token && q.token === token)) return { result: 'already', label: e.label, vendorName: e.vendorName, offline: true };
    enqueue({ token }); return { result: 'ok', label: e.label, vendorName: e.vendorName, offline: true };
  };
  const handleToken = async (token: string) => {
    if (!eventId) return;
    if (!online) { setResult(await offlineResult(token)); return; }
    try { setResult(await api<Result>(`checkin/${eventId}/scan`, { body: { token } })); }
    catch (e) { if (e instanceof ApiError && e.status >= 500 || e instanceof TypeError) setResult(await offlineResult(token)); else setResult({ result: 'invalid' }); }
    if ('vibrate' in navigator) navigator.vibrate(60);
  };

  if (!ev) return (
    <div className="max-w-md mx-auto p-6">
      <h1 className="text-2xl font-bold text-white mb-1">Check-in</h1><p className="text-white/60 mb-6">Signed in as {staffName}. Pick today’s show.</p>
      <ul className="space-y-2">{events.map((e) => <li key={e.id}><button onClick={() => setEventId(e.id)} className="w-full text-left rounded-card bg-white/10 hover:bg-white/15 px-4 py-4 text-white"><p className="font-semibold">{e.name}</p><p className="text-sm text-white/60">{dateTime(e.startsAt, e.timezone)} · {e.city}, {e.state}</p></button></li>)}{!events.length && <li className="text-white/60">No upcoming events.</li>}</ul>
    </div>
  );

  return (
    <div className="max-w-lg mx-auto min-h-screen flex flex-col">
      <header className="px-4 py-3 flex items-center justify-between text-white">
        <button onClick={() => { setEventId(''); setResult(null); }} className="text-sm text-white/70">‹ Shows</button>
        <p className="font-semibold truncate px-2">{ev.name}</p>
        <span className={cx('text-xs rounded-full px-2 py-0.5', online ? 'bg-success/30 text-[#9FF0DC]' : 'bg-warn/40 text-[#FFE3A3]')}>{online ? 'Online' : 'Offline'}{queue.length ? ` · ${queue.length} queued` : ''}</span>
      </header>
      <nav className="px-4 flex gap-1" role="tablist">{(['scan', 'search', 'board'] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('flex-1 rounded-[10px] py-2 text-sm font-medium', tab === t ? 'bg-white text-ink' : 'text-white/70 bg-white/5')}>{t === 'scan' ? 'Scan' : t === 'search' ? 'Find vendor' : 'Arrivals'}</button>)}</nav>
      <main className="flex-1 p-4 space-y-4">
        {tab === 'scan' && <Scanner onToken={handleToken} paused={!!result} />}
        {result && <ResultCard r={result} onClose={() => setResult(null)} onUndo={result.checkinId && online ? async () => { await api(`checkin/records/${result.checkinId}`, { method: 'DELETE' }); setResult(null); setMsg('Check-in undone.'); } : undefined}
          onNote={result.checkinId && online ? async (n) => { await api(`checkin/records/${result.checkinId}`, { method: 'PATCH', body: { note: n } }); setMsg('Note saved.'); } : undefined} />}
        {tab === 'search' && <ManualSearch eventId={eventId} online={online} bundle={bundle} onResult={setResult} enqueue={(rid) => enqueue({ reservationId: rid })} />}
        {tab === 'board' && <Board eventId={eventId} online={online} />}
        <div className="rounded-card bg-white/5 p-4 text-sm text-white/80 space-y-2">
          <p className="font-medium text-white">Offline mode</p>
          <p>{bundle ? `${bundle.entries.length} passes saved ${dateTime(bundle.generatedAt)}.` : 'Download the vendor list before doors open so scanning works without signal.'}</p>
          <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={download} disabled={!online}>{bundle ? 'Refresh offline list' : 'Download for offline'}</Button>{queue.length > 0 && <Button size="sm" onClick={sync} disabled={!online}>Sync {queue.length} scans</Button>}</div>
          {msg && <p className="text-white">{msg}</p>}
        </div>
      </main>
    </div>
  );
}

function Scanner({ onToken, paused }: { onToken: (t: string) => void; paused: boolean }) {
  const video = useRef<HTMLVideoElement>(null); const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'idle' | 'running' | 'denied' | 'unsupported'>('idle'); const [manual, setManual] = useState('');
  const last = useRef<{ t: string; at: number }>({ t: '', at: 0 });
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setState('unsupported'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
      const v = video.current!; v.srcObject = stream; await v.play(); setState('running');
      type BD = { detect: (s: CanvasImageSource) => Promise<{ rawValue: string }[]> };
      const W = window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => BD };
      const detector = W.BarcodeDetector ? new W.BarcodeDetector({ formats: ['qr_code'] }) : null;
      const jsQR = detector ? null : (await import('jsqr')).default;
      const loop = async () => {
        if (!video.current?.srcObject) return;
        if (!pausedRef.current && v.readyState >= 2) {
          let text: string | null = null;
          if (detector) { const codes = await detector.detect(v).catch(() => []); text = codes[0]?.rawValue ?? null; }
          else if (jsQR && canvas.current) { const c = canvas.current, w = (c.width = v.videoWidth), h = (c.height = v.videoHeight); const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(v, 0, 0, w, h); const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'attemptBoth' }); text = r?.data ?? null; }
          if (text && (text !== last.current.t || Date.now() - last.current.at > 4000)) { last.current = { t: text, at: Date.now() }; onToken(text); }
        }
        requestAnimationFrame(loop);
      };
      loop();
    } catch { setState('denied'); }
  };
  useEffect(() => () => { const s = video.current?.srcObject as MediaStream | null; s?.getTracks().forEach((t) => t.stop()); }, []);
  return (
    <div className="space-y-3">
      <div className="relative aspect-square rounded-card overflow-hidden bg-black">
        <video ref={video} playsInline muted className="w-full h-full object-cover" />
        <canvas ref={canvas} className="hidden" />
        {state !== 'running' && <div className="absolute inset-0 grid place-items-center p-6 text-center text-white">
          {state === 'denied' ? <p>Camera access was blocked. Allow the camera in your browser settings, or type the pass code below.</p> : state === 'unsupported' ? <p>This browser can’t open the camera. Type the pass code below.</p> : <Button size="lg" onClick={start}>Start camera</Button>}
        </div>}
        {state === 'running' && <div className="absolute inset-[18%] border-2 border-white/80 rounded-[18px] pointer-events-none" aria-hidden />}
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { onToken(manual.trim()); setManual(''); } }}><input className="input" value={manual} onChange={(e) => setManual(e.target.value)} placeholder="Or paste a pass code (CDC1…)" aria-label="Pass code" /><Button variant="secondary">Check</Button></form>
    </div>
  );
}

function ResultCard({ r, onClose, onUndo, onNote }: { r: Result; onClose: () => void; onUndo?: () => Promise<void>; onNote?: (n: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const tone = r.result === 'ok' ? 'bg-[#0B7F6C]' : r.result === 'already' ? 'bg-[#B87500]' : 'bg-[#C8243F]';
  const title = { ok: 'Checked in', already: 'Already checked in', refunded: 'Refunded — not valid', transferred: 'Replaced — vendor has a new pass', void: 'Pass cancelled', wrong_event: 'Wrong event', invalid: 'Invalid code' }[r.result] ?? 'Invalid code';
  return (
    <div role="alert" className={cx('rounded-card p-5 text-white', tone)}>
      <p className="text-sm opacity-80">{r.offline ? 'Offline check · ' : ''}{title}</p>
      {r.label && <p className="font-display text-4xl font-extrabold mt-1">{r.label}</p>}
      {r.vendorName && <p className="text-lg">{r.vendorName}</p>}
      {r.result === 'already' && r.at && <p className="text-sm mt-1">at {dateTime(r.at)}{r.by ? ` by ${r.by}` : ''}</p>}
      {r.result === 'wrong_event' && <p className="text-sm mt-1">This pass is for {r.eventName}.</p>}
      {onNote && <form className="flex gap-2 mt-3" onSubmit={async (e) => { e.preventDefault(); await onNote(note); setNote(''); }}><input className="input text-ink" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note (arrived late…)" aria-label="Note" /><Button size="sm" variant="secondary">Save</Button></form>}
      <div className="flex gap-2 mt-4"><Button variant="secondary" onClick={onClose}>Next scan</Button>{onUndo && r.result === 'ok' && <Button variant="ghost" className="text-white hover:bg-white/10" onClick={onUndo}>Undo</Button>}</div>
    </div>
  );
}

function ManualSearch({ eventId, online, bundle, onResult, enqueue }: { eventId: string; online: boolean; bundle: Bundle | null; onResult: (r: Result) => void; enqueue: (rid: string) => void }) {
  const [q, setQ] = useState(''); const [rows, setRows] = useState<{ id: string; label: string; vendorName: string; email: string; checkedInAt: string | null }[]>([]);
  useEffect(() => {
    const t = setTimeout(async () => {
      if (online) { try { setRows(await api(`checkin/${eventId}/search?q=${encodeURIComponent(q)}`)); } catch { setRows([]); } }
      else setRows((bundle?.entries ?? []).filter((e) => `${e.vendorName} ${e.label} ${e.email}`.toLowerCase().includes(q.toLowerCase())).map((e) => ({ id: e.reservationId, label: e.label, vendorName: e.vendorName, email: e.email, checkedInAt: e.checkedIn ? 'earlier' : null })));
    }, 200);
    return () => clearTimeout(t);
  }, [q, eventId, online, bundle]);
  return (
    <div className="space-y-2">
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Vendor, business, email or table number" aria-label="Search vendors" autoFocus />
      <ul className="rounded-card bg-white divide-y divide-line overflow-hidden">{rows.map((r) => (
        <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="min-w-0"><span className="font-display font-bold text-lg mr-2">{r.label}</span><span className="truncate">{r.vendorName}</span><span className="block text-xs text-muted truncate">{r.email}</span></span>
          {r.checkedInAt ? <span className="text-sm text-success shrink-0">In</span> : <Button size="sm" onClick={async () => { if (online) onResult(await api<Result>(`checkin/${eventId}/manual`, { body: { reservationId: r.id } })); else { enqueue(r.id); onResult({ result: 'ok', label: r.label, vendorName: r.vendorName, offline: true }); } setQ((x) => x + ''); }}>Check in</Button>}
        </li>
      ))}{!rows.length && <li className="px-4 py-3 text-sm text-muted">No matching vendors.</li>}</ul>
    </div>
  );
}

function Board({ eventId, online }: { eventId: string; online: boolean }) {
  const [d, setD] = useState<{ expected: number; checkedIn: number; sections: { name: string; expected: number; checkedIn: number }[]; noShows: { id: string; label: string; vendorName: string; phone: string }[]; recent: { id: string; at: string; label: string; vendorName: string; by: string | null; method: string; note: string }[] } | null>(null);
  useEffect(() => { if (!online) return; const load = () => api<typeof d>(`checkin/${eventId}/arrivals`).then(setD).catch(() => undefined); load(); const t = setInterval(load, 10000); return () => clearInterval(t); }, [eventId, online]);
  if (!online) return <p className="text-white/70">The arrivals board needs a connection.</p>;
  if (!d) return <p className="text-white/70">Loading…</p>;
  return (
    <div className="space-y-4 text-white">
      <p className="font-display text-5xl font-extrabold tabular">{d.checkedIn}<span className="text-white/50 text-2xl"> / {d.expected} tables in</span></p>
      <div className="grid grid-cols-3 gap-2">{d.sections.map((s) => <div key={s.name} className="rounded-[10px] bg-white/10 px-3 py-2"><p className="text-xs text-white/60">Row {s.name}</p><p className="tabular font-semibold">{s.checkedIn}/{s.expected}</p></div>)}</div>
      <div><p className="font-semibold mb-1">Not here yet ({d.noShows.length})</p><ul className="text-sm text-white/80 space-y-1 max-h-48 overflow-y-auto">{d.noShows.map((n) => <li key={n.id}>{n.label} · {n.vendorName}{n.phone ? ` · ${n.phone}` : ''}</li>)}</ul></div>
      <div><p className="font-semibold mb-1">Latest</p><ul className="text-sm text-white/80 space-y-1">{d.recent.slice(0, 10).map((r) => <li key={r.id}>{r.label} {r.vendorName} · {dateTime(r.at)} · {r.by ?? 'staff'} ({r.method}){r.note ? ` — ${r.note}` : ''}</li>)}</ul></div>
    </div>
  );
}
