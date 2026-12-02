import { and, desc, eq, gt, inArray, lte, sql } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { announcements, automationRules, automationRuns, emailBlasts, emailOutbox, events, users, type Segment } from '@/server/db/schema';
import { badRequest, conflict, notFound } from '@/server/lib/errors';
import { sign, verifySigned } from '@/server/lib/crypto';
import { appUrl } from '@/server/lib/util';
import { sendEmail } from '@/server/adapters/email';
import { dateTime } from '@/shared/format';
import type { StaffActor } from '@/server/auth/actors';
import { layout, mergeTags } from './email-templates';
import { audit } from './audit';

export interface Recipient { email: string; name: string; vendorId: string; vars: Record<string, string> }

/** Resolve a segment to recipients with merge-tag values. All queries are parameterised. */
export async function resolveSegment(seg: Segment): Promise<Recipient[]> {
  type Row = { vendor_id: string; email: string; business_name: string; contact_name: string; tables: string | null; event_name: string | null; load_in: Date | null; tz: string | null };
  let q;
  switch (seg.type) {
    case 'all_vendors':
      q = sql`select v.id vendor_id, v.contact_email email, v.business_name, v.contact_name, null tables, null event_name, null load_in, null tz from vendors v where v.status = 'active'`; break;
    case 'event_vendors':
      q = sql`select v.id vendor_id, v.contact_email email, v.business_name, v.contact_name, string_agg(t.label, ', ' order by t.label) tables, e.name event_name, e.load_in_at load_in, e.timezone tz
        from reservations r join vendors v on v.id = r.vendor_id join event_tables t on t.id = r.event_table_id join events e on e.id = r.event_id
        where r.event_id = ${seg.eventId} and r.status = 'active' group by v.id, e.id`; break;
    case 'tier':
      q = sql`select v.id vendor_id, v.contact_email email, v.business_name, v.contact_name, string_agg(t.label, ', ' order by t.label) tables, e.name event_name, e.load_in_at load_in, e.timezone tz
        from reservations r join vendors v on v.id = r.vendor_id join event_tables t on t.id = r.event_table_id join events e on e.id = r.event_id
        where r.event_id = ${seg.eventId} and r.status = 'active' and t.tier_key = ${seg.tierKey} group by v.id, e.id`; break;
    case 'not_checked_in':
      q = sql`select v.id vendor_id, v.contact_email email, v.business_name, v.contact_name, string_agg(t.label, ', ' order by t.label) tables, e.name event_name, e.load_in_at load_in, e.timezone tz
        from reservations r join vendors v on v.id = r.vendor_id join event_tables t on t.id = r.event_table_id join events e on e.id = r.event_id
        where r.event_id = ${seg.eventId} and r.status = 'active' and not exists (select 1 from checkins c where c.reservation_id = r.id and c.undone_at is null) group by v.id, e.id`; break;
    case 'unpaid':
      q = sql`select distinct v.id vendor_id, v.contact_email email, v.business_name, v.contact_name, null tables, e.name event_name, e.load_in_at load_in, e.timezone tz
        from orders o join vendors v on v.id = o.vendor_id join events e on e.id = o.event_id
        where o.event_id = ${seg.eventId} and o.status in ('pending','failed')
          and not exists (select 1 from orders p where p.vendor_id = v.id and p.event_id = e.id and p.status in ('paid','partially_refunded'))`; break;
    case 'past_not_booked':
      q = sql`select distinct v.id vendor_id, v.contact_email email, v.business_name, v.contact_name, null tables, (select name from events where id = ${seg.nextEventId}) event_name, null load_in, null tz
        from reservations r join vendors v on v.id = r.vendor_id
        where r.event_id = ${seg.pastEventId} and r.status in ('active','transferred') and v.status = 'active'
          and not exists (select 1 from reservations n where n.vendor_id = v.id and n.event_id = ${seg.nextEventId} and n.status in ('pending','active'))`; break;
    default: throw badRequest('Unknown segment.');
  }
  const { rows } = await db.execute(q) as unknown as { rows: Row[] };
  return rows.map((r) => ({
    email: r.email, name: r.contact_name || r.business_name, vendorId: r.vendor_id,
    vars: { first_name: (r.contact_name || r.business_name).split(' ')[0], business_name: r.business_name, event_name: r.event_name ?? '', table_number: r.tables ?? '', load_in_time: r.load_in ? dateTime(r.load_in, r.tz ?? undefined) : '' },
  }));
}

async function optedOut(emails: string[]) {
  if (!emails.length) return new Set<string>();
  const rows = await db.select({ email: users.email }).from(users).where(and(inArray(users.email, emails), eq(users.kind, 'vendor'), eq(users.marketingOptIn, false)));
  return new Set(rows.map((r) => r.email));
}

export const unsubscribeUrl = (email: string) => appUrl(`/unsubscribe?token=${encodeURIComponent(sign(email, 'unsubscribe'))}`);

function renderBody(body: string, vars: Record<string, string>) {
  const html = mergeTags(body, vars, true).split(/\n{2,}/).map((para) => `<p style="font-size:15px;line-height:1.55;margin:0 0 12px">${para.replace(/\n/g, '<br>')}</p>`).join('');
  return { html, text: mergeTags(body, vars) };
}

async function deliver(subject: string, body: string, recipients: Recipient[], opts: { marketing: boolean; blastId?: string; templateKey: string }) {
  const out = opts.marketing ? await optedOut(recipients.map((r) => r.email)) : new Set<string>();
  let sent = 0;
  for (const r of recipients) {
    if (out.has(r.email)) continue;
    const b = renderBody(body, r.vars);
    const footer = opts.marketing ? `You can <a href="${unsubscribeUrl(r.email)}">unsubscribe from marketing email</a>. Booking and show-day emails will still arrive.` : undefined;
    await sendEmail({ to: r.email, toName: r.name, subject: mergeTags(subject, r.vars), html: layout({ heading: mergeTags(subject, r.vars), bodyHtml: b.html, footerHtml: footer }), text: b.text + (opts.marketing ? `\n\nUnsubscribe: ${unsubscribeUrl(r.email)}` : ''), stream: 'bulk', templateKey: opts.templateKey, blastId: opts.blastId });
    sent++;
  }
  return sent;
}

/* Blasts */
type BlastInput = { name: string; subject: string; body: string; segment: Segment; isMarketing: boolean };
export async function saveBlast(actor: StaffActor, id: string | null, i: BlastInput) {
  if (id) {
    const [b] = await db.update(emailBlasts).set(i).where(and(eq(emailBlasts.id, id), sql`${emailBlasts.status} <> 'sent'`)).returning();
    if (!b) throw conflict('Sent blasts cannot be edited.');
    return b;
  }
  const [b] = await db.insert(emailBlasts).values({ ...i, createdBy: actor.userId }).returning();
  return b;
}
export async function previewSegment(seg: Segment) { const r = await resolveSegment(seg); return { count: r.length, sample: r.slice(0, 5) }; }

export async function sendBlastNow(actor: StaffActor | null, id: string) {
  const [b] = await db.select().from(emailBlasts).where(eq(emailBlasts.id, id));
  if (!b) throw notFound('Blast');
  if (b.status === 'sent') throw conflict('This blast was already sent.');
  const [claimed] = await db.update(emailBlasts).set({ status: 'sent', sentAt: new Date() }).where(and(eq(emailBlasts.id, id), sql`${emailBlasts.status} <> 'sent'`)).returning();
  if (!claimed) throw conflict('This blast was already sent.');
  const count = await deliver(b.subject, b.body, await resolveSegment(b.segment), { marketing: b.isMarketing, blastId: b.id, templateKey: 'blast' });
  await db.update(emailBlasts).set({ recipientCount: count }).where(eq(emailBlasts.id, id));
  await audit(null, { actor, action: 'comms.blast_sent', entityType: 'blast', entityId: id, summary: `Sent "${b.name}" to ${count} recipients` });
  return { recipientCount: count };
}

export async function scheduleBlast(actor: StaffActor, id: string, when: Date | null) {
  if (when && when.getTime() < Date.now() - 60_000) throw badRequest('Pick a time in the future.');
  const [b] = await db.update(emailBlasts).set({ status: when ? 'scheduled' : 'draft', scheduledFor: when }).where(and(eq(emailBlasts.id, id), sql`${emailBlasts.status} <> 'sent'`)).returning();
  if (!b) throw conflict('Sent blasts cannot be rescheduled.');
  await audit(null, { actor, action: 'comms.blast_scheduled', entityType: 'blast', entityId: id, summary: when ? `Scheduled "${b.name}" for ${when.toISOString()}` : `Unscheduled "${b.name}"` });
  return b;
}

export async function sendTestBlast(actor: StaffActor, id: string) {
  const [b] = await db.select().from(emailBlasts).where(eq(emailBlasts.id, id));
  if (!b) throw notFound('Blast');
  const sample = (await resolveSegment(b.segment))[0]?.vars ?? { first_name: actor.name.split(' ')[0], business_name: 'Sample Cards Co.', event_name: 'Sample Show', table_number: 'B12', load_in_time: 'Sat 7:00 AM' };
  await deliver(`[Test] ${b.subject}`, b.body, [{ email: actor.email, name: actor.name, vendorId: '', vars: sample }], { marketing: false, blastId: b.id, templateKey: 'blast_test' });
  return { to: actor.email };
}

export async function runDueBlasts() {
  const due = await db.select({ id: emailBlasts.id }).from(emailBlasts).where(and(eq(emailBlasts.status, 'scheduled'), lte(emailBlasts.scheduledFor, new Date())));
  let n = 0;
  for (const b of due) { try { await sendBlastNow(null, b.id); n++; } catch { /* already claimed by another worker */ } }
  return n;
}

export const listBlasts = () => db.select().from(emailBlasts).orderBy(desc(emailBlasts.createdAt)).limit(100);
export async function blastStats(id: string) {
  const [s] = await db.select({ sent: sql<number>`count(*) filter (where status = 'sent')::int`, failed: sql<number>`count(*) filter (where status = 'failed')::int` }).from(emailOutbox).where(eq(emailOutbox.blastId, id));
  return s;
}

/* Automations */
export async function runAutomations(now = new Date()) {
  const rules = await db.select().from(automationRules).where(eq(automationRules.enabled, true));
  let sent = 0;
  for (const rule of rules) {
    const H = rule.offsetHours * 3600_000;
    let targets: { eventId: string; recipients: Recipient[] }[] = [];
    if (rule.trigger === 'before_event') {
      const evs = await db.select().from(events).where(and(inArray(events.status, ['sales_open', 'sold_out', 'published']), lte(events.startsAt, new Date(now.getTime() + H)), gt(events.startsAt, now)));
      targets = await Promise.all(evs.map(async (e) => ({ eventId: e.id, recipients: await resolveSegment({ type: 'event_vendors', eventId: e.id }) })));
    } else if (rule.trigger === 'after_event') {
      const evs = await db.select().from(events).where(and(lte(events.endsAt, new Date(now.getTime() - H)), gt(events.endsAt, new Date(now.getTime() - H - 7 * 86_400_000))));
      targets = await Promise.all(evs.map(async (e) => ({ eventId: e.id, recipients: await resolveSegment({ type: 'event_vendors', eventId: e.id }) })));
    } else if (rule.trigger === 'abandoned_hold') {
      const { rows } = await db.execute(sql`select distinct h.event_id, v.id vendor_id, v.contact_email email, v.business_name, v.contact_name, e.name event_name
        from table_holds h join vendors v on v.id = h.vendor_id join events e on e.id = h.event_id
        where h.expires_at <= ${new Date(now.getTime() - H)} and h.expires_at > ${new Date(now.getTime() - H - 86_400_000)}
          and not exists (select 1 from orders o where o.vendor_id = v.id and o.event_id = h.event_id and o.status in ('paid','partially_refunded'))`) as unknown as { rows: { event_id: string; vendor_id: string; email: string; business_name: string; contact_name: string; event_name: string }[] };
      const byEvent = new Map<string, Recipient[]>();
      for (const r of rows) byEvent.set(r.event_id, [...(byEvent.get(r.event_id) ?? []), { email: r.email, name: r.contact_name || r.business_name, vendorId: r.vendor_id, vars: { first_name: (r.contact_name || r.business_name).split(' ')[0], business_name: r.business_name, event_name: r.event_name, table_number: '', load_in_time: '' } }]);
      targets = [...byEvent].map(([eventId, recipients]) => ({ eventId, recipients }));
    }
    for (const t of targets) {
      if (rule.disabledEventIds.includes(t.eventId)) continue;
      for (const r of t.recipients) {
        const [run] = await db.insert(automationRuns).values({ ruleId: rule.id, dedupeKey: `${rule.id}:${t.eventId}:${r.vendorId}` }).onConflictDoNothing().returning();
        if (!run) continue; // already sent for this event/vendor
        sent += await deliver(rule.subject, rule.body, [r], { marketing: rule.trigger !== 'before_event', templateKey: `automation:${rule.trigger}` });
      }
    }
  }
  return sent;
}

export const listAutomations = () => db.select().from(automationRules).orderBy(automationRules.createdAt);
export async function saveAutomation(actor: StaffActor, id: string | null, i: { name: string; trigger: 'before_event' | 'after_event' | 'abandoned_hold'; offsetHours: number; subject: string; body: string; enabled: boolean; disabledEventIds?: string[] }) {
  const row = id ? (await db.update(automationRules).set(i).where(eq(automationRules.id, id)).returning())[0] : (await db.insert(automationRules).values(i).returning())[0];
  if (!row) throw notFound('Automation');
  await audit(null, { actor, action: 'comms.automation', entityType: 'automation', entityId: row.id, summary: `${id ? 'Updated' : 'Created'} automation "${i.name}" (${i.enabled ? 'on' : 'off'})` });
  return row;
}

export async function unsubscribe(token: string) {
  const email = verifySigned(token, 'unsubscribe');
  if (!email) throw badRequest('This unsubscribe link is invalid.');
  await db.update(users).set({ marketingOptIn: false }).where(eq(users.email, email));
  return email;
}

export const listOutbox = (q?: string) => db.select({ id: emailOutbox.id, toEmail: emailOutbox.toEmail, subject: emailOutbox.subject, stream: emailOutbox.stream, templateKey: emailOutbox.templateKey, status: emailOutbox.status, provider: emailOutbox.provider, createdAt: emailOutbox.createdAt })
  .from(emailOutbox).where(q ? sql`${emailOutbox.toEmail} ilike ${'%' + q + '%'} or ${emailOutbox.subject} ilike ${'%' + q + '%'}` : undefined).orderBy(desc(emailOutbox.createdAt)).limit(200);
export async function getOutboxMessage(id: string) { const [m] = await db.select().from(emailOutbox).where(eq(emailOutbox.id, id)); if (!m) throw notFound('Email'); return m; }

/* Announcements */
export async function postAnnouncement(actor: StaffActor, i: { eventId: string | null; title: string; body: string }) {
  const [a] = await db.insert(announcements).values({ ...i, createdBy: actor.userId }).returning();
  await audit(null, { actor, action: 'comms.announcement', entityType: 'announcement', entityId: a.id, summary: `Posted announcement "${i.title}"` });
  return a;
}
export const listAnnouncements = () => db.select({ a: announcements, eventName: events.name }).from(announcements).leftJoin(events, eq(events.id, announcements.eventId)).orderBy(desc(announcements.createdAt)).limit(50);
export async function deleteAnnouncement(actor: StaffActor, id: string) { await db.delete(announcements).where(eq(announcements.id, id)); await audit(null, { actor, action: 'comms.announcement_delete', entityType: 'announcement', entityId: id, summary: 'Deleted an announcement' }); }
