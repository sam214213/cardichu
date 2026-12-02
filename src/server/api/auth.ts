import { z } from 'zod';
import { route } from '@/server/router';
import { clearTrustedDeviceCookie, endSession, setTrustedDeviceCookie, startSession, trustedDeviceToken } from '@/server/auth/session';
import * as auth from '@/server/services/auth';
import { badRequest, unauthorized } from '@/server/lib/errors';

const email = z.string().email().max(200);
export const authRoutes = [
  route({ method: 'POST', path: 'vendor/signup', auth: 'none', body: z.object({ name: z.string().min(2).max(80), email, password: z.string().min(1).max(200), inviteToken: z.string().max(200).optional() }), fn: async ({ body }) => {
    const u = await auth.signUpVendor(body); await startSession(u.id, 'vendor'); return { id: u.id, needsVerification: !body.inviteToken };
  } }),
  route({ method: 'POST', path: 'vendor/login', auth: 'none', body: z.object({ email, password: z.string().max(200), totp: z.string().max(20).optional(), rememberDevice: z.boolean().optional() }), fn: async ({ body, ip, req }) => {
    const u = await auth.login({ email: body.email, password: body.password, totp: body.totp, kind: 'vendor', ip, trustedDeviceToken: trustedDeviceToken() });
    await startSession(u.id, 'vendor');
    // Only a device that just proved the second factor can be remembered.
    if (body.rememberDevice && (u.secondFactor === 'code' || u.secondFactor === 'recovery_code')) {
      const d = await auth.trustDevice(u.id, { userAgent: req.headers.get('user-agent'), ip });
      setTrustedDeviceCookie(d.token, d.expiresAt);
    }
    return { id: u.id };
  } }),
  /* Vendor 2FA (optional) and remembered devices — available to owners and team members alike */
  route({ method: 'GET', path: 'vendor/security', auth: 'vendor', fn: async ({ vendor }) => auth.vendorSecurity(vendor!, trustedDeviceToken()) }),
  route({ method: 'POST', path: 'vendor/2fa', auth: 'vendor', fn: async ({ vendor }) => {
    const r = await auth.beginVendorTotp(vendor!); const QR = (await import('qrcode')).default;
    return { secret: r.secret, qr: await QR.toDataURL(r.uri, { margin: 1, width: 240 }) };
  } }),
  route({ method: 'PUT', path: 'vendor/2fa', auth: 'vendor', body: z.object({ code: z.string().min(6).max(8) }), fn: async ({ vendor, body }) => auth.confirmVendorTotp(vendor!, body.code) }),
  route({ method: 'POST', path: 'vendor/2fa/disable', auth: 'vendor', body: z.object({ password: z.string().max(200), code: z.string().min(6).max(20) }), fn: async ({ vendor, body }) => {
    await auth.disableVendorTotp(vendor!, body); clearTrustedDeviceCookie(); return { ok: true };
  } }),
  route({ method: 'DELETE', path: 'vendor/devices/:id', auth: 'vendor', fn: async ({ vendor, params }) => {
    const all = params.id === 'all';
    if (all) clearTrustedDeviceCookie();
    await auth.forgetDevice(vendor!, all ? 'all' : z.string().uuid().parse(params.id));
    return { ok: true };
  } }),
  route({ method: 'POST', path: 'staff/login', auth: 'none', body: z.object({ email, password: z.string().max(200), totp: z.string().max(10).optional() }), fn: async ({ body, ip }) => {
    const u = await auth.login({ ...body, kind: 'staff', ip }); await startSession(u.id, 'staff'); return { id: u.id, totpEnabled: u.totpEnabled };
  } }),
  route({ method: 'POST', path: 'logout', auth: 'none', body: z.object({ scope: z.enum(['staff', 'vendor']) }), fn: async ({ body }) => { await endSession(body.scope); return { ok: true }; } }),
  route({ method: 'GET', path: 'me', auth: 'any', allowWithout2fa: true, fn: async ({ staff, vendor }) => ({
    staff: staff && { id: staff.userId, name: staff.name, email: staff.email, roles: staff.roles, permissions: [...staff.permissions], totpEnabled: staff.totpEnabled },
    vendor: vendor && { id: vendor.userId, name: vendor.name, email: vendor.email, vendorId: vendor.vendorId, memberRole: vendor.memberRole, emailVerified: vendor.emailVerified },
  }) }),
  route({ method: 'POST', path: 'verify-email', auth: 'none', body: z.object({ token: z.string().max(200) }), fn: async ({ body }) => ({ userId: await auth.verifyEmail(body.token) }) }),
  route({ method: 'POST', path: 'resend-verification', auth: 'vendor', fn: async ({ vendor }) => {
    if (vendor.emailVerified) throw badRequest('Your email is already confirmed.'); await auth.sendVerification(vendor.userId, vendor.name, vendor.email); return { ok: true };
  } }),
  route({ method: 'POST', path: 'forgot-password', auth: 'none', body: z.object({ email, kind: z.enum(['staff', 'vendor']) }), fn: async ({ body }) => { await auth.requestPasswordReset(body.email, body.kind); return { ok: true }; } }),
  route({ method: 'POST', path: 'reset-password', auth: 'none', body: z.object({ token: z.string().max(200), password: z.string().max(200) }), fn: async ({ body }) => { await auth.resetPassword(body.token, body.password); return { ok: true }; } }),
  route({ method: 'POST', path: 'invite/accept', auth: 'vendor', body: z.object({ token: z.string().max(200) }), fn: async ({ body, vendor }) => {
    if (vendor.vendorId) throw badRequest('This account already belongs to a business. Sign in with the invited email instead.');
    await auth.acceptVendorInvite(vendor.userId, vendor.email, body.token); return { ok: true };
  } }),
  route({ method: 'POST', path: 'staff/activate', auth: 'none', body: z.object({ token: z.string().max(200), password: z.string().max(200) }), fn: async ({ body }) => {
    const id = await auth.activateStaff(body.token, body.password); await startSession(id, 'staff'); return { ok: true };
  } }),
  route({ method: 'POST', path: 'staff/2fa', auth: 'staff', allowWithout2fa: true, fn: async ({ staff }) => {
    const r = await auth.beginTotpEnrollment(staff); const QR = (await import('qrcode')).default;
    return { secret: r.secret, qr: await QR.toDataURL(r.uri, { margin: 1, width: 240 }) };
  } }),
  route({ method: 'PUT', path: 'staff/2fa', auth: 'staff', allowWithout2fa: true, body: z.object({ code: z.string().min(6).max(8) }), fn: async ({ staff, body }) => { if (!staff) throw unauthorized(); await auth.confirmTotpEnrollment(staff, body.code); return { ok: true }; } }),
];
