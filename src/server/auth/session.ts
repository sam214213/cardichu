import { cookies, headers } from 'next/headers';
import { and, eq, gt, lt } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { sessions } from '@/server/db/schema';
import { randomToken, sha256 } from '@/server/lib/crypto';
import { loadStaffActor, loadVendorActor } from './rbac';
import type { StaffActor, VendorActor } from './actors';

export type Scope = 'staff' | 'vendor';
// Separate cookies = separate session scopes. Staff sessions are short-lived.
const COOKIE: Record<Scope, string> = { staff: 'cdc_staff', vendor: 'cdc_vendor' };
const TTL_MS: Record<Scope, number> = { staff: 8 * 3600_000, vendor: 30 * 86_400_000 };

export async function createSessionToken(userId: string, scope: Scope, meta: { ip?: string | null; userAgent?: string | null } = {}) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + TTL_MS[scope]);
  await db.insert(sessions).values({ id: sha256(token), userId, scope, expiresAt, ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null });
  return { token, expiresAt };
}

export async function startSession(userId: string, scope: Scope) {
  const h = headers();
  const { token, expiresAt } = await createSessionToken(userId, scope, { ip: clientIp(), userAgent: h.get('user-agent') });
  cookies().set(COOKIE[scope], token, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', expires: expiresAt,
  });
}

export async function endSession(scope: Scope) {
  const token = cookies().get(COOKIE[scope])?.value;
  if (token) await db.delete(sessions).where(eq(sessions.id, sha256(token)));
  cookies().delete(COOKIE[scope]);
}

export async function resolveSessionUser(token: string | undefined, scope: Scope): Promise<string | null> {
  if (!token) return null;
  const [s] = await db.select().from(sessions).where(and(eq(sessions.id, sha256(token)), eq(sessions.scope, scope), gt(sessions.expiresAt, new Date())));
  if (!s) return null;
  if (Date.now() - s.lastSeenAt.getTime() > 5 * 60_000) await db.update(sessions).set({ lastSeenAt: new Date() }).where(eq(sessions.id, s.id));
  return s.userId;
}

export async function currentStaff(): Promise<StaffActor | null> {
  const uid = await resolveSessionUser(cookies().get(COOKIE.staff)?.value, 'staff');
  return uid ? loadStaffActor(uid) : null;
}
export async function currentVendor(): Promise<VendorActor | null> {
  const uid = await resolveSessionUser(cookies().get(COOKIE.vendor)?.value, 'vendor');
  return uid ? loadVendorActor(uid) : null;
}

// "Remember this device" for vendor 2FA. The cookie holds a random token; the database holds only its hash.
const TRUSTED_DEVICE_COOKIE = 'cdc_trusted_device';
export const trustedDeviceToken = () => cookies().get(TRUSTED_DEVICE_COOKIE)?.value ?? null;
export function setTrustedDeviceCookie(token: string, expiresAt: Date) {
  cookies().set(TRUSTED_DEVICE_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', expires: expiresAt });
}
export const clearTrustedDeviceCookie = () => cookies().delete(TRUSTED_DEVICE_COOKIE);

export async function revokeUserSessions(userId: string) { await db.delete(sessions).where(eq(sessions.userId, userId)); }
export async function purgeExpiredSessions() { await db.delete(sessions).where(lt(sessions.expiresAt, new Date())); }

export function clientIp() {
  const h = headers();
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? h.get('x-real-ip') ?? null;
}
