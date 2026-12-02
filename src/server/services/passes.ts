// Tamper-proof QR passes: token = CDC1.<passId>.<HMAC(passId.nonce)>. The nonce lives only in the DB,
// so a token can't be forged without APP_SECRET, and re-issuing (transfer) rotates it.
import { and, eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { db, type Executor } from '@/server/db/client';
import { passes } from '@/server/db/schema';
import { hmac, randomToken, safeEqual, sha256 } from '@/server/lib/crypto';

const PREFIX = 'CDC1';
const sig = (passId: string, nonce: string) => hmac(`${passId}.${nonce}`, 'pass').slice(0, 32);

export async function issuePass(x: Executor, reservationId: string) {
  const [p] = await x.insert(passes).values({ reservationId, nonce: randomToken(16) }).returning();
  return p;
}
export const passToken = (p: { id: string; nonce: string }) => `${PREFIX}.${p.id}.${sig(p.id, p.nonce)}`;
export const tokenHash = (token: string) => sha256(token.trim());

export function parseToken(token: string): { passId: string; signature: string } | null {
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  if (!/^[0-9a-f-]{36}$/.test(parts[1])) return null;
  return { passId: parts[1], signature: parts[2] };
}

/** Returns the pass row only when the signature matches its stored nonce. Status (valid/void) is checked by the caller. */
export async function verifyToken(token: string, x: Executor = db) {
  const parsed = parseToken(token);
  if (!parsed) return null;
  const [p] = await x.select().from(passes).where(eq(passes.id, parsed.passId));
  if (!p || !safeEqual(parsed.signature, sig(p.id, p.nonce))) return null;
  return p;
}

export async function voidPasses(x: Executor, reservationId: string, reason: string) {
  await x.update(passes).set({ status: 'void', voidReason: reason, voidedAt: new Date() }).where(and(eq(passes.reservationId, reservationId), eq(passes.status, 'valid')));
}

export async function currentPass(reservationId: string, x: Executor = db) {
  const [p] = await x.select().from(passes).where(and(eq(passes.reservationId, reservationId), eq(passes.status, 'valid')));
  return p ?? null;
}

export const qrDataUrl = (token: string) => QRCode.toDataURL(token, { errorCorrectionLevel: 'M', margin: 1, width: 320, color: { dark: '#171A33', light: '#FFFFFF' } });
