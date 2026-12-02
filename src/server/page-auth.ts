import { redirect } from 'next/navigation';
import { currentStaff, currentVendor } from '@/server/auth/session';
import type { Permission } from '@/shared/permissions';

export async function requireStaffPage(permission?: Permission) {
  const s = await currentStaff();
  if (!s) redirect('/staff/login');
  if (process.env.STAFF_REQUIRE_2FA === 'true' && !s.totpEnabled) redirect('/staff/security?required=1');
  if (permission && !s.permissions.has(permission)) redirect('/admin?denied=1');
  return s;
}

export async function requireVendorPage(opts: { needsBusiness?: boolean } = { needsBusiness: true }) {
  const v = await currentVendor();
  if (!v) redirect('/login');
  if (opts.needsBusiness !== false && !v.vendorId) redirect('/vendor/onboarding');
  return v;
}
