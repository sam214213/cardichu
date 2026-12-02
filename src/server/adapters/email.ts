// Email delivery boundary with two logical streams (transactional vs bulk) as the PDF requires.
// The dev-outbox provider records every message in email_outbox (Admin > Outbox) and sends nothing externally.
import { db, type Executor } from '@/server/db/client';
import { emailOutbox } from '@/server/db/schema';

export interface OutgoingEmail { to: string; toName?: string | null; subject: string; html: string; text: string; stream: 'transactional' | 'bulk'; templateKey?: string; blastId?: string }
export interface EmailProvider { readonly name: string; readonly external: boolean; deliver(msg: OutgoingEmail): Promise<{ ok: boolean; error?: string }> }

class DevOutboxProvider implements EmailProvider {
  readonly name = 'dev-outbox';
  readonly external = false;
  async deliver() { return { ok: true }; }
}

let provider: EmailProvider | null = null;
export function emailProvider(): EmailProvider {
  // Postmark (transactional) and SES/SendGrid (bulk) adapters plug in here once credentials exist.
  if (!provider) provider = new DevOutboxProvider();
  return provider;
}

export async function sendEmail(msg: OutgoingEmail, x: Executor = db) {
  const p = emailProvider();
  const res = await p.deliver(msg);
  const [row] = await x.insert(emailOutbox).values({
    toEmail: msg.to, toName: msg.toName ?? null, subject: msg.subject, html: msg.html, text: msg.text, stream: msg.stream,
    templateKey: msg.templateKey ?? null, blastId: msg.blastId ?? null, provider: p.name,
    status: res.ok ? 'sent' : 'failed', error: res.error ?? null, sentAt: res.ok ? new Date() : null,
  }).returning();
  return row;
}
