// Live floor-map updates (PDF Module 1, vendor-facing map item 3: "the map changes as tables sell").
//
// Every write that changes a table's availability calls notifyMapChanged() inside its transaction. Postgres
// delivers NOTIFY only when that transaction commits (and drops it on rollback), so listeners never hear about
// changes that did not happen. One LISTEN connection per server process fans the signal out to open
// Server-Sent Event streams. The stream carries only "this event's map changed"; each browser then re-fetches
// the map through the normal endpoint, so it only ever sees what that viewer is allowed to see.
// NOTIFY works across processes, so several app servers stay in sync without Redis.
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import type { Executor } from '@/server/db/client';

const CHANNEL = 'cardichu_map';

/** Signal that the given events' maps changed. Inside a transaction it is sent on commit. */
export async function notifyMapChanged(x: Executor, ...eventIds: (string | null | undefined)[]) {
  for (const id of new Set(eventIds.filter((e): e is string => !!e))) {
    await x.execute(sql`select pg_notify(${CHANNEL}, ${id})`);
  }
}

type Listener = () => void;
interface Hub { client: Client | null; connecting: Promise<void> | null; subs: Map<string, Set<Listener>>; retryMs: number }
// Survives Next.js hot reloads in development, so we don't open a new LISTEN connection on every edit.
const g = globalThis as unknown as { __cdcMapHub?: Hub };
const hub: Hub = (g.__cdcMapHub ??= { client: null, connecting: null, subs: new Map(), retryMs: 1000 });

const MAX_STREAMS = 5000; // per process; beyond this clients fall back to polling

function connect(): Promise<void> {
  if (hub.client) return Promise.resolve();
  if (hub.connecting) return hub.connecting;
  hub.connecting = (async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    c.on('notification', (n) => { if (n.channel === CHANNEL && n.payload) hub.subs.get(n.payload)?.forEach((fn) => fn()); });
    c.on('error', (e) => { console.error('[realtime] listener connection lost', e.message); drop(c); });
    c.on('end', () => drop(c));
    await c.connect();
    await c.query(`LISTEN ${CHANNEL}`);
    hub.client = c; hub.retryMs = 1000;
  })().catch((e) => {
    console.error('[realtime] could not start listener', (e as Error).message);
    scheduleReconnect();
  }).finally(() => { hub.connecting = null; });
  return hub.connecting;
}

function drop(c: Client) {
  if (hub.client !== c) return;
  hub.client = null;
  c.removeAllListeners(); c.end().catch(() => {});
  // Anything that changed while we were disconnected: tell every open map to re-fetch once we're back.
  scheduleReconnect(() => hub.subs.forEach((set) => set.forEach((fn) => fn())));
}

function scheduleReconnect(after?: () => void) {
  if (!hub.subs.size) return; // nobody is watching; reconnect lazily on the next subscribe
  const wait = hub.retryMs; hub.retryMs = Math.min(hub.retryMs * 2, 30_000);
  setTimeout(() => { connect().then(() => { if (hub.client) after?.(); }); }, wait).unref?.();
}

function streamCount() { let n = 0; hub.subs.forEach((s) => { n += s.size; }); return n; }

function subscribe(eventId: string, fn: Listener) {
  let set = hub.subs.get(eventId);
  if (!set) hub.subs.set(eventId, (set = new Set()));
  set.add(fn);
  void connect();
  return () => {
    set!.delete(fn);
    if (!set!.size) hub.subs.delete(eventId);
    if (!hub.subs.size && hub.client) { const c = hub.client; hub.client = null; c.removeAllListeners(); c.end().catch(() => {}); }
  };
}

/**
 * A text/event-stream response for one event's map. Sends `change` (debounced) when the map changed,
 * a comment heartbeat so proxies keep the connection open, and closes after a few minutes so the
 * browser reconnects (EventSource does this automatically) instead of holding connections forever.
 */
export function mapChangeStream(eventId: string, signal: AbortSignal): Response {
  if (streamCount() >= MAX_STREAMS) return new Response('Too many live connections; polling instead.', { status: 503, headers: { 'Retry-After': '30' } });
  const enc = new TextEncoder();
  let cleanup = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(ctrl) {
      let closed = false; let pending: ReturnType<typeof setTimeout> | null = null;
      const send = (s: string) => { if (!closed) { try { ctrl.enqueue(enc.encode(s)); } catch { close(); } } };
      const close = () => {
        if (closed) return; closed = true;
        unsubscribe(); clearInterval(beat); clearTimeout(life); if (pending) clearTimeout(pending);
        try { ctrl.close(); } catch { /* already closed */ }
      };
      cleanup = close;
      const unsubscribe = subscribe(eventId, () => {
        if (pending) return; // several changes in quick succession → one re-fetch
        pending = setTimeout(() => { pending = null; send(`event: change\ndata: ${Date.now()}\n\n`); }, 250);
      });
      const beat = setInterval(() => send(`: keep-alive\n\n`), 25_000);
      const life = setTimeout(close, 5 * 60_000);
      signal.addEventListener('abort', close);
      send(`retry: 3000\nevent: ready\ndata: ${Date.now()}\n\n`);
    },
    cancel() { cleanup(); },
  });
  return new Response(body, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' },
  });
}

/** For tests and diagnostics. */
export const realtimeStats = () => ({ listening: !!hub.client, events: hub.subs.size, streams: streamCount() });
