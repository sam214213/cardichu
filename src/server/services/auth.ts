import { randomBytes } from 'node:crypto';
import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import { db, type Executor } from '@/server/db/client';
import { authTokens, users, vendorMembers, userRoles } from '@/server/db/schema';
import { hashPassword, isStrongEnough, PASSWORD_RULE, verifyPassword } from '@/server/auth/password';
import { base32Encode, newTotpSecret, otpauthUri, verifyTotp } from '@/server/auth/totp';
import { randomToken, sha256 } from '@/server/lib/crypto';
import { AppError, badRequest, conflict, notFound, tooMany, unauthorized } from '@/server/lib/errors';
import { appUrl, rateLimit } from '@/server/lib/util';
import { sendEmail } from '@/server/adapters/email';
import { templates } from './email-templates';
import { audit } from './audit';
import type { StaffActor, VendorActor } from '@/server/auth/actors';

const norm = (e: string) => e.trim().toLowerCase();

async function issueToken(kind: 'verify_email' | 'reset_password' | 'vendor_invite' | 'staff_invite' | 'trusted_device', userId: string | null, ttlMs: number, data: Record<string, unknown> = {}, x: Executor = db) {
  const token = randomToken(32);
  await x.insert(authTokens).values({ kind, userId, tokenHash: sha256(token), data, expiresAt: new Date(Date.now() + ttlMs) });
  return token;
}

export async function consumeToken(kind: string, token: string, x: Executor = db) {
  const [row] = await x.select().from(authTokens)
    .where(and(eq(authTokens.tokenHash, sha256(token)), eq(authTokens.kind, kind as never), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())));
  if (!row) throw badRequest('This link is invalid or has expired. Request a new one.');
  await x.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, row.id));
  return row;
}

export async function peekToken(kind: string, token: string) {
  const [row] = await db.select().from(authTokens)
    .where(and(eq(authTokens.tokenHash, sha256(token)), eq(authTokens.kind, kind as never), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())));
  return row ?? null;
}

const DUPLICATE_ACCOUNT = 'An account with this email already exists. Sign in instead.';

/**
 * Creates a vendor login. Every database write (user, role, invite acceptance, verification token, audit entry)
 * commits together or not at all, so a failure part-way can never leave a half-created account that blocks
 * signing up again. The verification email is delivered only after the commit, because a real provider
 * sends immediately and must never email an account that was rolled back.
 */
export async function signUpVendor(input: { name: string; email: string; password: string; inviteToken?: string }) {
  const email = norm(input.email);
  if (!isStrongEnough(input.password)) throw badRequest(PASSWORD_RULE);
  const [existing] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), eq(users.kind, 'vendor')));
  if (existing) throw conflict(DUPLICATE_ACCOUNT);
  const passwordHash = await hashPassword(input.password); // slow; keep it outside the transaction

  let created: { user: typeof users.$inferSelect; verifyToken: string | null };
  try {
    created = await db.transaction(async (tx) => {
      const [u] = await tx.insert(users).values({ email, name: input.name.trim(), kind: 'vendor', passwordHash }).returning();
      await tx.insert(userRoles).values({ userId: u.id, roleKey: 'vendor_owner' }).onConflictDoNothing();
      let verifyToken: string | null = null;
      if (input.inviteToken) {
        await acceptVendorInvite(u.id, email, input.inviteToken, tx);
        await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, u.id)); // invite link proves the inbox
      } else {
        verifyToken = await issueToken('verify_email', u.id, VERIFY_TTL_MS, {}, tx);
      }
      await audit(tx, { actor: null, action: 'vendor.signup', entityType: 'user', entityId: u.id, summary: `Vendor account created for ${email}` });
      return { user: u, verifyToken };
    });
  } catch (e) {
    // Two sign-ups for the same email racing past the check above: the unique index decides, show the same message.
    if ((e as { code?: string; constraint?: string }).code === '23505' && (e as { constraint?: string }).constraint === 'users_email_kind_uq') throw conflict(DUPLICATE_ACCOUNT);
    throw e;
  }

  if (created.verifyToken) {
    // The account is committed. If delivery fails, the vendor can use "Send a new link" on /verify-email.
    try { await deliverVerification(created.user.name, created.user.email, created.verifyToken); }
    catch (e) { console.error('[auth] verification email failed after sign-up', created.user.id, e); }
  }
  return created.user;
}

const VERIFY_TTL_MS = 48 * 3600_000;

async function deliverVerification(name: string, email: string, token: string) {
  const t = templates.verifyEmail({ name, url: appUrl(`/verify-email?token=${token}`) });
  await sendEmail({ to: email, toName: name, ...t, stream: 'transactional', templateKey: 'verify_email' });
}

export async function sendVerification(userId: string, name: string, email: string) {
  const token = await issueToken('verify_email', userId, VERIFY_TTL_MS);
  await deliverVerification(name, email, token);
}

export async function verifyEmail(token: string) {
  const row = await consumeToken('verify_email', token);
  await db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, row.userId!));
  return row.userId!;
}

/** How the second factor was satisfied on this sign-in ('none' when the account has no 2FA). */
export type SecondFactor = 'none' | 'code' | 'recovery_code' | 'trusted_device';

export async function login(input: { email: string; password: string; kind: 'staff' | 'vendor'; totp?: string; trustedDeviceToken?: string | null; ip?: string | null }) {
  const email = norm(input.email);
  if (!rateLimit(`login:${input.kind}:${email}`, 8, 60_000) || !rateLimit(`login-ip:${input.ip ?? 'unknown'}`, 30, 60_000)) throw tooMany();
  const [u] = await db.select().from(users).where(and(eq(users.email, email), eq(users.kind, input.kind)));
  const ok = u && u.status === 'active' && (await verifyPassword(input.password, u.passwordHash));
  if (!ok) throw unauthorized('Email or password is incorrect.');
  let secondFactor: SecondFactor = 'none';
  if (u.totpEnabled) {
    // "Remember this device" and recovery codes are vendor features; staff always enter a code (PDF: Roles item 2).
    if (u.kind === 'vendor' && input.trustedDeviceToken && (await useTrustedDevice(u.id, input.trustedDeviceToken))) secondFactor = 'trusted_device';
    else {
      if (!input.totp) throw new AppError(401, 'mfa_required', 'Enter the 6-digit code from your authenticator app.');
      if (u.totpSecret && verifyTotp(u.totpSecret, input.totp)) secondFactor = 'code';
      else if (u.kind === 'vendor' && (await consumeRecoveryCode(u.id, input.totp))) {
        secondFactor = 'recovery_code';
        await audit(null, { actor: null, action: 'vendor.2fa_recovery_code_used', entityType: 'user', entityId: u.id, summary: `Signed in with a 2FA recovery code (${email})`, ip: input.ip });
      } else throw new AppError(401, 'mfa_invalid', 'That code is incorrect or expired.');
    }
  }
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, u.id));
  return Object.assign(u, { secondFactor });
}

/* ── Vendor 2FA (optional), recovery codes and "remember this device" ── */

export const TRUSTED_DEVICE_TTL_MS = 30 * 86_400_000;
const RECOVERY_CODE_COUNT = 8;
const FAR_FUTURE = () => new Date(Date.now() + 100 * 365 * 86_400_000);
const normRecovery = (code: string) => code.toUpperCase().replace(/[^A-Z2-7]/g, '');
// Hash includes the user id so codes are only valid for their own account.
const recoveryHash = (userId: string, code: string) => sha256(`totp_recovery:${userId}:${normRecovery(code)}`);

function newRecoveryCodes() {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => { const s = base32Encode(randomBytes(7)).slice(0, 10); return `${s.slice(0, 5)}-${s.slice(5)}`; });
}

/** Marks one unused recovery code as used. Atomic, so a code can never be used twice. */
async function consumeRecoveryCode(userId: string, code: string) {
  if (normRecovery(code).length !== 10) return false;
  const used = await db.update(authTokens).set({ usedAt: new Date() })
    .where(and(eq(authTokens.userId, userId), eq(authTokens.kind, 'totp_recovery'), eq(authTokens.tokenHash, recoveryHash(userId, code)), isNull(authTokens.usedAt)))
    .returning({ id: authTokens.id });
  return used.length === 1;
}

/** True when the cookie token is a live trusted device for this user; records when it was last used. */
async function useTrustedDevice(userId: string, token: string) {
  const [row] = await db.select().from(authTokens)
    .where(and(eq(authTokens.tokenHash, sha256(token)), eq(authTokens.kind, 'trusted_device'), eq(authTokens.userId, userId), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())));
  if (!row) return false;
  await db.update(authTokens).set({ data: { ...row.data, lastUsedAt: new Date().toISOString() } }).where(eq(authTokens.id, row.id));
  return true;
}

export async function trustDevice(userId: string, meta: { userAgent?: string | null; ip?: string | null }) {
  const token = await issueToken('trusted_device', userId, TRUSTED_DEVICE_TTL_MS, { userAgent: meta.userAgent?.slice(0, 300) ?? null, ip: meta.ip ?? null, lastUsedAt: new Date().toISOString() });
  return { token, expiresAt: new Date(Date.now() + TRUSTED_DEVICE_TTL_MS) };
}

async function forgetAllDevices(userId: string, x: Executor = db) {
  await x.delete(authTokens).where(and(eq(authTokens.userId, userId), eq(authTokens.kind, 'trusted_device')));
}

export async function vendorSecurity(actor: VendorActor, currentDeviceToken?: string | null) {
  const [u] = await db.select({ totpEnabled: users.totpEnabled }).from(users).where(eq(users.id, actor.userId));
  const rows = await db.select().from(authTokens).where(and(eq(authTokens.userId, actor.userId), inArray(authTokens.kind, ['trusted_device', 'totp_recovery'])));
  const now = Date.now(); const current = currentDeviceToken ? sha256(currentDeviceToken) : null;
  return {
    totpEnabled: u.totpEnabled,
    recoveryCodesLeft: rows.filter((r) => r.kind === 'totp_recovery' && !r.usedAt).length,
    devices: rows.filter((r) => r.kind === 'trusted_device' && !r.usedAt && r.expiresAt.getTime() > now)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({ id: r.id, userAgent: (r.data.userAgent as string | null) ?? null, createdAt: r.createdAt.toISOString(), lastUsedAt: (r.data.lastUsedAt as string | null) ?? null, expiresAt: r.expiresAt.toISOString(), current: r.tokenHash === current })),
  };
}

export async function beginVendorTotp(actor: VendorActor) {
  const [u] = await db.select({ totpEnabled: users.totpEnabled }).from(users).where(eq(users.id, actor.userId));
  // Re-enrolling while 2FA is on would let anyone holding a session silently replace the authenticator.
  if (u.totpEnabled) throw badRequest('Two-factor authentication is already on. Turn it off first to move it to a new phone.');
  const secret = newTotpSecret();
  await db.update(users).set({ totpSecret: secret }).where(eq(users.id, actor.userId));
  return { secret, uri: otpauthUri(secret, actor.email) };
}

/** Turns 2FA on and returns fresh recovery codes. They are shown once; only their hashes are stored. */
export async function confirmVendorTotp(actor: VendorActor, code: string) {
  const [u] = await db.select().from(users).where(eq(users.id, actor.userId));
  if (u.totpEnabled) throw badRequest('Two-factor authentication is already on.');
  if (!u.totpSecret || !verifyTotp(u.totpSecret, code)) throw badRequest('That code did not match. Check the time on your phone and try again.');
  const codes = newRecoveryCodes();
  await db.transaction(async (tx) => {
    await tx.update(users).set({ totpEnabled: true }).where(eq(users.id, actor.userId));
    await tx.delete(authTokens).where(and(eq(authTokens.userId, actor.userId), eq(authTokens.kind, 'totp_recovery')));
    await tx.insert(authTokens).values(codes.map((c) => ({ userId: actor.userId, kind: 'totp_recovery' as const, tokenHash: recoveryHash(actor.userId, c), expiresAt: FAR_FUTURE() })));
    await forgetAllDevices(actor.userId, tx);
    await audit(tx, { actor, action: 'vendor.2fa_enabled', entityType: 'user', entityId: actor.userId, summary: 'Turned on two-factor authentication' });
  });
  return { recoveryCodes: codes };
}

/** Turning 2FA off needs the password and a current code (or a recovery code), not just a session. */
export async function disableVendorTotp(actor: VendorActor, input: { password: string; code: string }) {
  if (!rateLimit(`2fa-off:${actor.userId}`, 5, 15 * 60_000)) throw tooMany();
  const [u] = await db.select().from(users).where(eq(users.id, actor.userId));
  if (!u.totpEnabled) throw badRequest('Two-factor authentication is already off.');
  if (!(await verifyPassword(input.password, u.passwordHash))) throw badRequest('Your password is incorrect.');
  const codeOk = (u.totpSecret && verifyTotp(u.totpSecret, input.code)) || (await consumeRecoveryCode(u.id, input.code));
  if (!codeOk) throw badRequest('That code is incorrect or expired.');
  await db.transaction(async (tx) => {
    await tx.update(users).set({ totpEnabled: false, totpSecret: null }).where(eq(users.id, actor.userId));
    await tx.delete(authTokens).where(and(eq(authTokens.userId, actor.userId), inArray(authTokens.kind, ['totp_recovery', 'trusted_device'])));
    await audit(tx, { actor, action: 'vendor.2fa_disabled', entityType: 'user', entityId: actor.userId, summary: 'Turned off two-factor authentication' });
  });
}

export async function forgetDevice(actor: VendorActor, deviceId: string | 'all') {
  if (deviceId === 'all') await forgetAllDevices(actor.userId);
  else await db.delete(authTokens).where(and(eq(authTokens.id, deviceId), eq(authTokens.userId, actor.userId), eq(authTokens.kind, 'trusted_device')));
  await audit(null, { actor, action: 'vendor.device_forgotten', entityType: 'user', entityId: actor.userId, summary: deviceId === 'all' ? 'Forgot all remembered devices' : 'Forgot a remembered device' });
}

export async function requestPasswordReset(email: string, kind: 'staff' | 'vendor') {
  const e = norm(email);
  if (!rateLimit(`reset:${e}`, 3, 15 * 60_000)) throw tooMany();
  const [u] = await db.select().from(users).where(and(eq(users.email, e), eq(users.kind, kind), eq(users.status, 'active')));
  if (!u) return; // never reveal whether an account exists
  const token = await issueToken('reset_password', u.id, 3600_000);
  const t = templates.resetPassword({ url: appUrl(`/reset-password?token=${token}`) });
  await sendEmail({ to: u.email, toName: u.name, ...t, stream: 'transactional', templateKey: 'reset_password' });
}

export async function resetPassword(token: string, password: string) {
  if (!isStrongEnough(password)) throw badRequest(PASSWORD_RULE);
  const row = await consumeToken('reset_password', token);
  await db.update(users).set({ passwordHash: await hashPassword(password) }).where(eq(users.id, row.userId!));
  await forgetAllDevices(row.userId!); // a new password means devices must prove 2FA again
  return row.userId!;
}

/* ── Vendor team invites ── */
export async function createVendorInviteToken(vendorId: string, memberId: string, email: string) {
  return issueToken('vendor_invite', null, 7 * 86_400_000, { vendorId, memberId, email });
}
export async function acceptVendorInvite(userId: string, userEmail: string, token: string, x: Executor = db) {
  const row = await consumeToken('vendor_invite', token, x);
  const { memberId, email } = row.data as { memberId: string; email: string };
  if (norm(email) !== norm(userEmail)) throw badRequest('This invite was sent to a different email address.');
  const [m] = await x.update(vendorMembers).set({ userId, status: 'active' }).where(eq(vendorMembers.id, memberId)).returning();
  if (!m) throw notFound('Invite');
  await x.insert(userRoles).values({ userId, roleKey: 'vendor_member' }).onConflictDoNothing();
  return m;
}

/* ── Staff invites & 2FA ── */
export async function createStaffInviteToken(userId: string) { return issueToken('staff_invite', userId, 7 * 86_400_000); }
export async function activateStaff(token: string, password: string) {
  if (!isStrongEnough(password)) throw badRequest(PASSWORD_RULE);
  const row = await consumeToken('staff_invite', token);
  await db.update(users).set({ passwordHash: await hashPassword(password), status: 'active', emailVerifiedAt: new Date() }).where(eq(users.id, row.userId!));
  return row.userId!;
}

export async function beginTotpEnrollment(actor: StaffActor) {
  const secret = newTotpSecret();
  await db.update(users).set({ totpSecret: secret, totpEnabled: false }).where(eq(users.id, actor.userId));
  return { secret, uri: otpauthUri(secret, actor.email) };
}
export async function confirmTotpEnrollment(actor: StaffActor, code: string) {
  const [u] = await db.select().from(users).where(eq(users.id, actor.userId));
  if (!u?.totpSecret || !verifyTotp(u.totpSecret, code)) throw badRequest('That code did not match. Check the time on your phone and try again.');
  await db.update(users).set({ totpEnabled: true }).where(eq(users.id, actor.userId));
  await audit(null, { actor, action: 'staff.2fa_enabled', entityType: 'user', entityId: actor.userId, summary: 'Enabled two-factor authentication' });
}
