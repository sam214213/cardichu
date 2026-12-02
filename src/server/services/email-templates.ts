// Built-in transactional templates and the shared Cardichu email layout. Merge tags: {first_name} etc.
import { appUrl } from '@/server/lib/util';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export function mergeTags(tpl: string, vars: Record<string, string | number | null | undefined>, escapeHtml = false) {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? (escapeHtml ? esc(String(vars[k] ?? '')) : String(vars[k] ?? '')) : m));
}

export function layout(opts: { heading: string; bodyHtml: string; cta?: { label: string; url: string }; footerHtml?: string }) {
  const cta = opts.cta
    ? `<p style="margin:28px 0"><a href="${esc(opts.cta.url)}" style="background:#2B36D9;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:600">${esc(opts.cta.label)}</a></p>` : '';
  return `<!doctype html><html><body style="margin:0;background:#F3F4F8;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#171A33">
<table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:16px;padding:32px;border:1px solid #DEE1EA">
<tr><td><div style="font-weight:800;font-size:20px;letter-spacing:-.02em">Cardichu</div>
<h1 style="font-size:22px;margin:24px 0 12px">${esc(opts.heading)}</h1>${opts.bodyHtml}${cta}
<hr style="border:none;border-top:1px solid #DEE1EA;margin:28px 0 16px"><div style="font-size:12px;color:#5F6684">${opts.footerHtml ?? 'Cardichu card shows · You are receiving this because of activity on your account.'}</div></td></tr>
</table></td></tr></table></body></html>`;
}

const p = (s: string) => `<p style="font-size:15px;line-height:1.55;margin:0 0 12px">${s}</p>`;

type Rendered = { subject: string; html: string; text: string };
export const templates = {
  verifyEmail: (v: { name: string; url: string }): Rendered => ({
    subject: 'Confirm your email for Cardichu',
    html: layout({ heading: `Welcome, ${v.name}`, bodyHtml: p('Confirm your email address to finish creating your vendor account.'), cta: { label: 'Confirm email', url: v.url } }),
    text: `Welcome ${v.name}. Confirm your email: ${v.url}`,
  }),
  resetPassword: (v: { url: string }): Rendered => ({
    subject: 'Reset your Cardichu password',
    html: layout({ heading: 'Reset your password', bodyHtml: p('This link expires in one hour. If you did not ask for it, ignore this email.'), cta: { label: 'Choose a new password', url: v.url } }),
    text: `Reset your password (expires in 1 hour): ${v.url}`,
  }),
  teamInvite: (v: { business: string; inviter: string; url: string }): Rendered => ({
    subject: `${v.inviter} invited you to ${v.business} on Cardichu`,
    html: layout({ heading: `Join ${esc(v.business)}`, bodyHtml: p(`${esc(v.inviter)} added you as a team member. You will be able to see reservations and QR passes the owner shares with you.`), cta: { label: 'Accept invite', url: v.url } }),
    text: `${v.inviter} invited you to ${v.business}: ${v.url}`,
  }),
  staffInvite: (v: { role: string; url: string }): Rendered => ({
    subject: 'You have been invited to the Cardichu staff console',
    html: layout({ heading: 'Staff invitation', bodyHtml: p(`You have been given the ${esc(v.role)} role. Set a password to activate your account.`), cta: { label: 'Activate account', url: v.url } }),
    text: `Activate your Cardichu staff account (${v.role}): ${v.url}`,
  }),
  orderConfirmation: (v: { name: string; event: string; orderNumber: string; tables: string; total: string; loadIn: string; url: string; simulated: boolean }): Rendered => ({
    subject: `You're booked: ${v.event} (${v.orderNumber})`,
    html: layout({
      heading: `Table ${esc(v.tables)} is yours`,
      bodyHtml: p(`Hi ${esc(v.name)}, your booking for <strong>${esc(v.event)}</strong> is confirmed.`) +
        p(`Order ${esc(v.orderNumber)} · Total ${esc(v.total)}${v.simulated ? ' · <em>development payment, no money was charged</em>' : ''}`) +
        p(`Load-in: ${esc(v.loadIn)}. Your QR pass is in your dashboard; show it at the vendor entrance.`),
      cta: { label: 'View QR pass', url: v.url },
    }),
    text: `Booked: ${v.event}, tables ${v.tables}, order ${v.orderNumber}, total ${v.total}. Load-in ${v.loadIn}. QR pass: ${v.url}`,
  }),
  paymentFailed: (v: { event: string; reason: string; url: string }): Rendered => ({
    subject: `Payment didn't go through for ${v.event}`,
    html: layout({ heading: 'Payment failed', bodyHtml: p(`Reason: ${esc(v.reason)}. Your tables were released. You can try again while they are still available.`), cta: { label: 'Back to the map', url: v.url } }),
    text: `Payment failed for ${v.event}: ${v.reason}. ${v.url}`,
  }),
  refundIssued: (v: { orderNumber: string; amount: string; destination: string }): Rendered => ({
    subject: `Refund issued for ${v.orderNumber}`,
    html: layout({ heading: 'Refund issued', bodyHtml: p(`We refunded ${esc(v.amount)} ${v.destination === 'credit' ? 'as account credit you can use on any future show' : 'to your original card'}.`) }),
    text: `Refund of ${v.amount} issued for ${v.orderNumber} (${v.destination}).`,
  }),
  transferConfirmed: (v: { from: string; to: string; event: string; note: string; url: string }): Rendered => ({
    subject: `Your table moved to ${v.to}`,
    html: layout({ heading: `You're now at ${esc(v.to)}`, bodyHtml: p(`We moved you from ${esc(v.from)} to ${esc(v.to)} at ${esc(v.event)}.`) + p(esc(v.note)) + p('Your old QR pass no longer works. Use the new one in your dashboard.'), cta: { label: 'View new pass', url: v.url } }),
    text: `Moved from ${v.from} to ${v.to} at ${v.event}. ${v.note} New pass: ${v.url}`,
  }),
  priceDifferenceLink: (v: { amount: string; to: string; url: string }): Rendered => ({
    subject: `Pay ${v.amount} to complete your move to ${v.to}`,
    html: layout({ heading: 'One step left', bodyHtml: p(`Your new table ${esc(v.to)} costs ${esc(v.amount)} more than you paid. Pay the difference to complete the move.`), cta: { label: `Pay ${v.amount}`, url: v.url } }),
    text: `Pay ${v.amount} to complete your move to ${v.to}: ${v.url}`,
  }),
  applicationDecision: (v: { event: string; approved: boolean; url: string }): Rendered => ({
    subject: v.approved ? `Approved: book your table for ${v.event}` : `Update on your application for ${v.event}`,
    html: layout({ heading: v.approved ? 'You are approved' : 'Application update', bodyHtml: p(v.approved ? 'Your application was approved. Pick your table before they sell out.' : 'We could not offer you a table at this show. We hope to see you at a future event.'), cta: v.approved ? { label: 'Pick your table', url: v.url } : undefined }),
    text: v.approved ? `Approved for ${v.event}: ${v.url}` : `Your application for ${v.event} was declined.`,
  }),
  waitlistOpen: (v: { event: string; url: string }): Rendered => ({
    subject: `A table opened up at ${v.event}`,
    html: layout({ heading: 'A table is available', bodyHtml: p(`A table just opened at ${esc(v.event)}. Tables go to whoever books first.`), cta: { label: 'See the map', url: v.url } }),
    text: `A table opened at ${v.event}: ${v.url}`,
  }),
};
export const absolute = appUrl;
