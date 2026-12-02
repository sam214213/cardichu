import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

function secret() {
  const s = process.env.APP_SECRET;
  if (!s || s.length < 32) throw new Error('APP_SECRET must be set to at least 32 characters');
  return s;
}
export const hmac = (data: string, purpose: string) => createHmac('sha256', `${secret()}:${purpose}`).update(data).digest('base64url');
export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}
/** Compact signed value: base64url(payload).signature — used for unsubscribe links etc. */
export function sign(payload: string, purpose: string) { return `${Buffer.from(payload).toString('base64url')}.${hmac(payload, purpose)}`; }
export function verifySigned(token: string, purpose: string): string | null {
  const [p, sig] = token.split('.');
  if (!p || !sig) return null;
  const payload = Buffer.from(p, 'base64url').toString();
  return safeEqual(sig, hmac(payload, purpose)) ? payload : null;
}
