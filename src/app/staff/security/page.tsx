import { redirect } from 'next/navigation';
import { currentStaff } from '@/server/auth/session';
import { AuthCard, TwoFactorSetup } from '@/components/auth/forms';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Two-factor authentication' };
export default async function Page({ searchParams }: { searchParams: { required?: string } }) {
  const s = await currentStaff(); if (!s) redirect('/staff/login');
  // New staff land here right after activating. When 2FA is optional they need a way on to the console.
  const required = process.env.STAFF_REQUIRE_2FA === 'true';
  return <AuthCard title="Two-factor authentication" sub={searchParams.required ? 'Your organisation requires 2FA before you can use the console.' : 'Protect your staff account with a code from your phone.'}><TwoFactorSetup enabled={s.totpEnabled} skipHref={required ? null : '/admin'} /></AuthCard>;
}
