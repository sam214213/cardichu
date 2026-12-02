import { requireVendorPage } from '@/server/page-auth';
import { trustedDeviceToken } from '@/server/auth/session';
import { vendorSecurity } from '@/server/services/auth';
import { PageHeader } from '@/components/ui';
import { VendorSecurity } from '@/components/vendor/security';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign-in security' };

// Per person, so owners and team members each manage their own sign-in.
export default async function Security() {
  const v = await requireVendorPage({ needsBusiness: false });
  const state = await vendorSecurity(v, trustedDeviceToken());
  return (
    <div className="max-w-2xl">
      <PageHeader title="Sign-in security" description={`Protect ${v.email} with a code from your phone.`} />
      <VendorSecurity state={state} />
    </div>
  );
}
