import { describe, expect, it } from 'vitest';
import { Client } from 'pg';
import { db } from '@/server/db/client';
import { holdTables, releaseHolds } from '@/server/services/booking';
import { mapChangeStream, notifyMapChanged } from '@/server/services/realtime';
import { staff, vendor, eventWithTables } from './helpers';

/** Collects cardichu_map notifications on a separate connection, like the app's listener does. */
async function listen() {
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  const got: string[] = [];
  c.on('notification', (n) => { if (n.channel === 'cardichu_map' && n.payload) got.push(n.payload); });
  await c.connect(); await c.query('LISTEN cardichu_map');
  const settle = () => new Promise((r) => setTimeout(r, 300));
  return { got, settle, close: () => c.end() };
}

describe('live map signals', () => {
  it('signals on hold and release, only after commit, and never for a rolled-back change', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin, ['A1', 'A2']);
    const v = await vendor();
    const l = await listen();
    try {
      await holdTables(v, ev.id, [t.A1]); await l.settle();
      expect(l.got).toEqual([ev.id]);
      await releaseHolds(v, ev.id); await l.settle();
      expect(l.got).toEqual([ev.id, ev.id]);
      // A transaction that fails after notifying must not be announced.
      await expect(db.transaction(async (tx) => { await notifyMapChanged(tx, ev.id); throw new Error('boom'); })).rejects.toThrow('boom');
      await l.settle();
      expect(l.got).toHaveLength(2);
      // A hold that fails (table already taken by someone else) sends nothing either.
      await holdTables(await vendor(), ev.id, [t.A2]); await l.settle();
      await expect(holdTables(v, ev.id, [t.A2])).rejects.toThrow(/no longer available/); await l.settle();
      expect(l.got).toHaveLength(3);
    } finally { await l.close(); }
  });

  it('streams a change event to subscribers of that event only', async () => {
    const admin = await staff();
    const a = await eventWithTables(admin, ['A1']); const b = await eventWithTables(admin, ['A1']);
    const ctrl = new AbortController();
    const res = mapChangeStream(a.ev.id, ctrl.signal);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    const reader = res.body!.getReader(); const dec = new TextDecoder(); let text = '';
    // Keep an unfinished read across timeouts: abandoning it would silently swallow the next chunk.
    let pendingRead: ReturnType<typeof reader.read> | null = null;
    const readFor = async (ms: number) => {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        pendingRead ??= reader.read();
        const r = await Promise.race([pendingRead, new Promise<null>((ok) => setTimeout(() => ok(null), end - Date.now()))]);
        if (!r) break;
        pendingRead = null;
        if (r.done) break;
        text += dec.decode(r.value);
      }
    };
    await readFor(1500); // ready, and give the listener time to connect
    expect(text).toContain('event: ready');
    await notifyMapChanged(db, b.ev.id); await readFor(800);
    expect(text).not.toContain('event: change');
    await notifyMapChanged(db, a.ev.id); await notifyMapChanged(db, a.ev.id); await readFor(800);
    expect(text.match(/event: change/g)?.length).toBeGreaterThanOrEqual(1);
    ctrl.abort();
  });
});
