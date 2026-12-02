import { and, asc, desc, eq, gte, ilike, inArray, isNull, or } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { checkins, eventTables, events, passes, reservations, users, vendors } from '@/server/db/schema';
import { badRequest, notFound } from '@/server/lib/errors';
import { containsPattern } from '@/server/lib/util';
import type { StaffActor } from '@/server/auth/actors';
import { passToken, tokenHash, verifyToken } from './passes';
import { audit } from './audit';

export type ScanResult =
  | { result: 'ok'; checkinId: string; label: string; vendorName: string; reservationId: string }
  | { result: 'already'; at: string; by: string; label: string; vendorName: string; checkinId: string }
  | { result: 'refunded' | 'transferred' | 'void'; label: string; vendorName: string }
  | { result: 'wrong_event'; eventName: string; label: string; vendorName: string }
  | { result: 'invalid' };

export async function checkinEvents() {
  return db.select({ id: events.id, name: events.name, city: events.city, state: events.state, startsAt: events.startsAt, endsAt: events.endsAt, timezone: events.timezone, status: events.status })
    .from(events).where(and(inArray(events.status, ['published', 'sales_open', 'sold_out', 'completed']), gte(events.endsAt, new Date(Date.now() - 2 * 86_400_000))))
    .orderBy(asc(events.startsAt)).limit(20);
}

async function reservationInfo(reservationId: string) {
  const [row] = await db.select({ r: reservations, label: eventTables.label, vendorName: vendors.businessName, eventName: events.name })
    .from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(vendors, eq(vendors.id, reservations.vendorId)).innerJoin(events, eq(events.id, reservations.eventId))
    .where(eq(reservations.id, reservationId));
  return row ?? null;
}

async function activeCheckin(reservationId: string) {
  const [c] = await db.select({ c: checkins, by: users.name }).from(checkins).leftJoin(users, eq(users.id, checkins.staffUserId))
    .where(and(eq(checkins.reservationId, reservationId), isNull(checkins.undoneAt))).orderBy(desc(checkins.scannedAt)).limit(1);
  return c ?? null;
}

async function recordCheckin(actor: StaffActor, eventId: string, info: NonNullable<Awaited<ReturnType<typeof reservationInfo>>>, opts: { passId?: string | null; method: 'qr' | 'manual' | 'offline'; note?: string; clientScanId?: string; scannedAt?: Date }): Promise<ScanResult> {
  const existing = await activeCheckin(info.r.id);
  if (existing) return { result: 'already', at: existing.c.scannedAt.toISOString(), by: existing.by ?? 'staff', label: info.label, vendorName: info.vendorName, checkinId: existing.c.id };
  const [c] = await db.insert(checkins).values({
    eventId, reservationId: info.r.id, passId: opts.passId ?? null, method: opts.method, staffUserId: actor.userId, note: opts.note ?? '',
    clientScanId: opts.clientScanId ?? null, scannedAt: opts.scannedAt ?? new Date(),
  }).onConflictDoNothing({ target: checkins.clientScanId }).returning();
  if (!c) { // replayed offline scan
    const again = await activeCheckin(info.r.id);
    return again ? { result: 'already', at: again.c.scannedAt.toISOString(), by: again.by ?? 'staff', label: info.label, vendorName: info.vendorName, checkinId: again.c.id } : { result: 'invalid' };
  }
  if (opts.method !== 'qr') await audit(null, { actor, action: 'checkin.manual', entityType: 'reservation', entityId: info.r.id, summary: `${opts.method === 'offline' ? 'Offline' : 'Manual'} check-in: ${info.vendorName} at ${info.label}` });
  return { result: 'ok', checkinId: c.id, label: info.label, vendorName: info.vendorName, reservationId: info.r.id };
}

export async function scanPass(actor: StaffActor, eventId: string, token: string, opts: { clientScanId?: string; scannedAt?: Date; method?: 'qr' | 'offline' } = {}): Promise<ScanResult> {
  const pass = await verifyToken(token);
  if (!pass) return { result: 'invalid' };
  const info = await reservationInfo(pass.reservationId);
  if (!info) return { result: 'invalid' };
  if (pass.status === 'void' || info.r.status !== 'active') {
    const kind = info.r.status === 'cancelled' ? 'refunded' : info.r.status === 'transferred' ? 'transferred' : 'void';
    return { result: kind, label: info.label, vendorName: info.vendorName };
  }
  if (info.r.eventId !== eventId) return { result: 'wrong_event', eventName: info.eventName, label: info.label, vendorName: info.vendorName };
  return recordCheckin(actor, eventId, info, { passId: pass.id, method: opts.method ?? 'qr', clientScanId: opts.clientScanId, scannedAt: opts.scannedAt });
}

export async function manualCheckin(actor: StaffActor, eventId: string, reservationId: string, note = '', opts: { clientScanId?: string; scannedAt?: Date; method?: 'manual' | 'offline' } = {}) {
  const info = await reservationInfo(reservationId);
  if (!info || info.r.eventId !== eventId) throw notFound('Reservation');
  if (info.r.status !== 'active') return { result: info.r.status === 'cancelled' ? 'refunded' : 'void', label: info.label, vendorName: info.vendorName } as ScanResult;
  return recordCheckin(actor, eventId, info, { method: opts.method ?? 'manual', note, clientScanId: opts.clientScanId, scannedAt: opts.scannedAt });
}

export async function undoCheckin(actor: StaffActor, checkinId: string) {
  const [c] = await db.update(checkins).set({ undoneAt: new Date(), undoneBy: actor.userId }).where(and(eq(checkins.id, checkinId), isNull(checkins.undoneAt))).returning();
  if (!c) throw notFound('Check-in');
  await audit(null, { actor, action: 'checkin.undo', entityType: 'reservation', entityId: c.reservationId, summary: 'Undid a check-in' });
  return c;
}

export async function noteCheckin(actor: StaffActor, checkinId: string, note: string) {
  const [c] = await db.update(checkins).set({ note: note.slice(0, 300) }).where(eq(checkins.id, checkinId)).returning();
  if (!c) throw notFound('Check-in');
  await audit(null, { actor, action: 'checkin.note', entityType: 'reservation', entityId: c.reservationId, summary: `Check-in note: ${note.slice(0, 80)}` });
  return c;
}

export async function searchReservations(eventId: string, q: string) {
  const term = containsPattern(q.trim());
  const rows = await db.select({ id: reservations.id, label: eventTables.label, vendorName: vendors.businessName, contactName: vendors.contactName, email: vendors.contactEmail, status: reservations.status })
    .from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(vendors, eq(vendors.id, reservations.vendorId))
    .where(and(eq(reservations.eventId, eventId), eq(reservations.status, 'active'), q.trim() ? or(ilike(vendors.businessName, term), ilike(vendors.contactName, term), ilike(vendors.contactEmail, term), ilike(eventTables.label, term)) : undefined))
    .orderBy(asc(eventTables.label)).limit(50);
  const ids = rows.map((r) => r.id);
  const done = ids.length ? await db.select({ rid: checkins.reservationId, at: checkins.scannedAt, id: checkins.id }).from(checkins).where(and(inArray(checkins.reservationId, ids), isNull(checkins.undoneAt))) : [];
  const by = new Map(done.map((d) => [d.rid, d]));
  return rows.map((r) => ({ ...r, checkedInAt: by.get(r.id)?.at?.toISOString() ?? null, checkinId: by.get(r.id)?.id ?? null }));
}

/** Data the PWA caches before doors open. Only token HASHES leave the server, so the cache can't mint passes. */
export async function offlineBundle(eventId: string) {
  const rows = await db.select({ reservationId: reservations.id, passId: passes.id, nonce: passes.nonce, label: eventTables.label, vendorName: vendors.businessName, email: vendors.contactEmail })
    .from(reservations).innerJoin(passes, and(eq(passes.reservationId, reservations.id), eq(passes.status, 'valid')))
    .innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(vendors, eq(vendors.id, reservations.vendorId))
    .where(and(eq(reservations.eventId, eventId), eq(reservations.status, 'active')));
  const ids = rows.map((r) => r.reservationId);
  const done = ids.length ? await db.select({ rid: checkins.reservationId }).from(checkins).where(and(inArray(checkins.reservationId, ids), isNull(checkins.undoneAt))) : [];
  const doneSet = new Set(done.map((d) => d.rid));
  return {
    eventId, generatedAt: new Date().toISOString(),
    entries: rows.map((r) => ({ reservationId: r.reservationId, tokenHash: tokenHash(passToken({ id: r.passId, nonce: r.nonce })), label: r.label, vendorName: r.vendorName, email: r.email, checkedIn: doneSet.has(r.reservationId) })),
  };
}

export async function syncOffline(actor: StaffActor, eventId: string, scans: { clientScanId: string; token?: string; reservationId?: string; scannedAt: string; note?: string }[]) {
  if (scans.length > 1000) throw badRequest('Sync at most 1000 scans at a time.');
  const results = [];
  for (const s of scans) {
    const scannedAt = new Date(s.scannedAt);
    const r = s.token
      ? await scanPass(actor, eventId, s.token, { clientScanId: s.clientScanId, scannedAt, method: 'offline' })
      : s.reservationId ? await manualCheckin(actor, eventId, s.reservationId, s.note ?? '', { clientScanId: s.clientScanId, scannedAt, method: 'offline' }) : { result: 'invalid' as const };
    results.push({ clientScanId: s.clientScanId, ...r });
  }
  return results;
}

export async function arrivals(eventId: string) {
  const [ev] = await db.select().from(events).where(eq(events.id, eventId));
  if (!ev) throw notFound('Event');
  const res = await db.select({ id: reservations.id, label: eventTables.label, vendorName: vendors.businessName, vendorId: vendors.id, phone: vendors.phone })
    .from(reservations).innerJoin(eventTables, eq(eventTables.id, reservations.eventTableId)).innerJoin(vendors, eq(vendors.id, reservations.vendorId))
    .where(and(eq(reservations.eventId, eventId), eq(reservations.status, 'active'))).orderBy(asc(eventTables.label));
  const done = await db.select({ rid: checkins.reservationId, at: checkins.scannedAt, method: checkins.method, note: checkins.note, by: users.name, id: checkins.id })
    .from(checkins).leftJoin(users, eq(users.id, checkins.staffUserId)).where(and(eq(checkins.eventId, eventId), isNull(checkins.undoneAt))).orderBy(desc(checkins.scannedAt));
  const doneBy = new Map(done.map((d) => [d.rid, d]));
  const section = (label: string) => /^[A-Za-z]+/.exec(label)?.[0].toUpperCase() ?? 'Other';
  const sections = new Map<string, { expected: number; checkedIn: number }>();
  for (const r of res) {
    const s = sections.get(section(r.label)) ?? { expected: 0, checkedIn: 0 };
    s.expected++; if (doneBy.has(r.id)) s.checkedIn++;
    sections.set(section(r.label), s);
  }
  const resById = new Map(res.map((r) => [r.id, r]));
  return {
    event: { id: ev.id, name: ev.name, timezone: ev.timezone },
    expected: res.length, checkedIn: res.filter((r) => doneBy.has(r.id)).length,
    sections: [...sections].map(([name, v]) => ({ name, ...v })).sort((a, b) => a.name.localeCompare(b.name)),
    noShows: res.filter((r) => !doneBy.has(r.id)),
    recent: done.slice(0, 25).map((d) => ({ ...d, at: d.at.toISOString(), label: resById.get(d.rid)?.label ?? '?', vendorName: resById.get(d.rid)?.vendorName ?? '?' })),
  };
}
