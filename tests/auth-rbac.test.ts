import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { emailOutbox, userRoles, users } from '@/server/db/schema';
import { login, signUpVendor, verifyEmail, requestPasswordReset, resetPassword, beginVendorTotp, confirmVendorTotp, disableVendorTotp, trustDevice, forgetDevice, vendorSecurity } from '@/server/services/auth';
import { totpCode } from '@/server/auth/totp';
import { requireVendor, can, loadVendorActor } from '@/server/auth/rbac';
import { hashPassword } from '@/server/auth/password';
import { holdTables } from '@/server/services/booking';
import { staff, vendor, eventWithTables, lastEmailTo } from './helpers';

describe('authentication', () => {
  it('signs up a vendor, sends verification and verifies via the emailed token', async () => {
    const u = await signUpVendor({ name: 'Ada Card', email: 'Ada@Example.com', password: 'longenough-pw' });
    expect(u.email).toBe('ada@example.com');
    const mail = await lastEmailTo('ada@example.com');
    const token = /token=([\w-]+)/.exec(mail.html)![1];
    await verifyEmail(token);
    const [after] = await db.select().from(users).where(eq(users.id, u.id));
    expect(after.emailVerifiedAt).not.toBeNull();
    await expect(verifyEmail(token)).rejects.toThrow(/invalid or has expired/); // single use
  });
  it('rejects weak passwords, duplicate emails and wrong passwords', async () => {
    await expect(signUpVendor({ name: 'x', email: 'weak@t.dev', password: 'short' })).rejects.toThrow(/10 characters/);
    await signUpVendor({ name: 'Dup', email: 'dup@t.dev', password: 'longenough-pw' });
    await expect(signUpVendor({ name: 'Dup', email: 'dup@t.dev', password: 'longenough-pw' })).rejects.toThrow(/already exists/);
    await expect(login({ email: 'dup@t.dev', password: 'wrong-password', kind: 'vendor' })).rejects.toThrow(/incorrect/);
    await expect(login({ email: 'dup@t.dev', password: 'longenough-pw', kind: 'staff' })).rejects.toThrow(/incorrect/); // scopes are separate
  });
  it('rolls back a sign-up that fails part-way, so the same email can sign up again', async () => {
    // A bad invite token fails after the user row would have been inserted.
    await expect(signUpVendor({ name: 'Half Made', email: 'half@t.dev', password: 'longenough-pw', inviteToken: 'not-a-real-token' }))
      .rejects.toThrow(/invalid or has expired/);
    expect(await db.select().from(users).where(eq(users.email, 'half@t.dev'))).toHaveLength(0);
    expect(await db.select().from(emailOutbox).where(eq(emailOutbox.toEmail, 'half@t.dev'))).toHaveLength(0);
    const u = await signUpVendor({ name: 'Half Made', email: 'half@t.dev', password: 'longenough-pw' });
    expect(await db.select().from(userRoles).where(eq(userRoles.userId, u.id))).toEqual([{ userId: u.id, roleKey: 'vendor_owner' }]);
    expect(await lastEmailTo('half@t.dev')).toBeTruthy();
  });
  it('gives racing duplicate sign-ups the friendly duplicate message', async () => {
    const both = await Promise.allSettled([1, 2].map(() => signUpVendor({ name: 'Race', email: 'race@t.dev', password: 'longenough-pw' })));
    expect(both.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = both.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason.message).toMatch(/already exists/);
  });
  it('requires a valid TOTP code for staff with 2FA', async () => {
    const secret = 'JBSWY3DPEHPK3PXP';
    await db.insert(users).values({ email: 'mfa@t.dev', name: 'MFA', kind: 'staff', passwordHash: await hashPassword('longenough-pw'), totpSecret: secret, totpEnabled: true });
    await expect(login({ email: 'mfa@t.dev', password: 'longenough-pw', kind: 'staff' })).rejects.toMatchObject({ code: 'mfa_required' });
    await expect(login({ email: 'mfa@t.dev', password: 'longenough-pw', kind: 'staff', totp: '000000' })).rejects.toMatchObject({ code: 'mfa_invalid' });
    const ok = await login({ email: 'mfa@t.dev', password: 'longenough-pw', kind: 'staff', totp: totpCode(secret) });
    expect(ok.email).toBe('mfa@t.dev');
  });
  it('resets a password through a one-hour token', async () => {
    await signUpVendor({ name: 'Reset', email: 'reset@t.dev', password: 'longenough-pw' });
    await requestPasswordReset('reset@t.dev', 'vendor');
    const token = /token=([\w-]+)/.exec((await lastEmailTo('reset@t.dev')).html)![1];
    await resetPassword(token, 'brand-new-password');
    await expect(login({ email: 'reset@t.dev', password: 'brand-new-password', kind: 'vendor' })).resolves.toBeTruthy();
  });
});

describe('role-based access', () => {
  it('grants permissions per role as defined in the PDF', async () => {
    const fin = await staff('finance'), em = await staff('event_manager'), door = await staff('checkin_staff'), comms = await staff('communications');
    expect(can(fin, 'refunds.manage')).toBe(true);
    expect(can(fin, 'floorplans.manage')).toBe(false);
    expect(can(em, 'floorplans.manage')).toBe(true);
    expect(can(em, 'settings.manage')).toBe(false);
    expect(can(comms, 'refunds.manage')).toBe(false);
    expect([...door.permissions]).toEqual(['checkin.scan']);
  });
  it('limits vendor team members and unverified vendors', async () => {
    const admin = await staff();
    const { ev, t } = await eventWithTables(admin);
    const owner = await vendor();
    const member = { ...owner, memberRole: 'member' as const, memberPermissions: { viewReservations: true } };
    expect(() => requireVendor(member, { owner: true })).toThrow(/Only the account owner/);
    await expect(holdTables(member, ev.id, [t.A1])).rejects.toThrow(/Only the account owner/);
    const unverified = await vendor({ verified: false });
    await expect(holdTables(unverified, ev.id, [t.A1])).rejects.toThrow(/Confirm your email/);
  });
});

describe('vendor two-factor authentication', () => {
  let n = 0;
  async function vendorWith2fa() {
    const email = `mfa-${Date.now()}-${++n}@t.dev`, password = 'longenough-pw';
    const u = await signUpVendor({ name: 'Mfa Vendor', email, password });
    const actor = (await loadVendorActor(u.id))!;
    const { secret } = await beginVendorTotp(actor);
    await expect(confirmVendorTotp(actor, '000000')).rejects.toThrow(/did not match/);
    const { recoveryCodes } = await confirmVendorTotp(actor, totpCode(secret));
    return { email, password, actor, secret, recoveryCodes };
  }

  it('is optional: vendors without it sign in with just a password', async () => {
    await signUpVendor({ name: 'Plain', email: 'plain-2fa@t.dev', password: 'longenough-pw' });
    expect((await login({ email: 'plain-2fa@t.dev', password: 'longenough-pw', kind: 'vendor' })).secondFactor).toBe('none');
  });

  it('asks for a code once on, accepts the authenticator code, and refuses re-enrolment', async () => {
    const v = await vendorWith2fa();
    expect(v.recoveryCodes).toHaveLength(8);
    await expect(login({ email: v.email, password: v.password, kind: 'vendor' })).rejects.toMatchObject({ code: 'mfa_required' });
    await expect(login({ email: v.email, password: v.password, kind: 'vendor', totp: '000000' })).rejects.toMatchObject({ code: 'mfa_invalid' });
    expect((await login({ email: v.email, password: v.password, kind: 'vendor', totp: totpCode(v.secret) })).secondFactor).toBe('code');
    await expect(beginVendorTotp(v.actor)).rejects.toThrow(/already on/);
    expect((await vendorSecurity(v.actor)).recoveryCodesLeft).toBe(8);
  });

  it('accepts each recovery code exactly once', async () => {
    const v = await vendorWith2fa();
    const code = v.recoveryCodes[0].toLowerCase().replace('-', ' '); // forgiving about case and separators
    expect((await login({ email: v.email, password: v.password, kind: 'vendor', totp: code })).secondFactor).toBe('recovery_code');
    await expect(login({ email: v.email, password: v.password, kind: 'vendor', totp: v.recoveryCodes[0] })).rejects.toMatchObject({ code: 'mfa_invalid' });
    expect((await vendorSecurity(v.actor)).recoveryCodesLeft).toBe(7);
  });

  it('remembers a device for its own account only, until it is forgotten or the password is reset', async () => {
    const v = await vendorWith2fa(); const other = await vendorWith2fa();
    const { token } = await trustDevice(v.actor.userId, { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130.0' });
    expect((await login({ email: v.email, password: v.password, kind: 'vendor', trustedDeviceToken: token })).secondFactor).toBe('trusted_device');
    await expect(login({ email: other.email, password: other.password, kind: 'vendor', trustedDeviceToken: token })).rejects.toMatchObject({ code: 'mfa_required' });
    const s = await vendorSecurity(v.actor, token);
    expect(s.devices).toHaveLength(1); expect(s.devices[0].current).toBe(true);

    await forgetDevice(v.actor, s.devices[0].id);
    await expect(login({ email: v.email, password: v.password, kind: 'vendor', trustedDeviceToken: token })).rejects.toMatchObject({ code: 'mfa_required' });

    const again = await trustDevice(v.actor.userId, {});
    await requestPasswordReset(v.email, 'vendor');
    const reset = /token=([\w-]+)/.exec((await lastEmailTo(v.email)).html)![1];
    await resetPassword(reset, 'another-long-pw');
    await expect(login({ email: v.email, password: 'another-long-pw', kind: 'vendor', trustedDeviceToken: again.token })).rejects.toMatchObject({ code: 'mfa_required' });
  });

  it('turns off only with the password and a code, and clears recovery codes and devices', async () => {
    const v = await vendorWith2fa();
    await trustDevice(v.actor.userId, {});
    await expect(disableVendorTotp(v.actor, { password: 'wrong-password', code: totpCode(v.secret) })).rejects.toThrow(/password is incorrect/);
    await expect(disableVendorTotp(v.actor, { password: v.password, code: '000000' })).rejects.toThrow(/incorrect or expired/);
    await disableVendorTotp(v.actor, { password: v.password, code: totpCode(v.secret) });
    expect((await login({ email: v.email, password: v.password, kind: 'vendor' })).secondFactor).toBe('none');
    expect(await vendorSecurity(v.actor)).toMatchObject({ totpEnabled: false, recoveryCodesLeft: 0, devices: [] });
  });
});
