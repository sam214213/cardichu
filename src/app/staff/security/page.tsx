import { redirect } from 'next/navigation';
import { currentStaff } from '@/server/auth/session';
import { AuthCard, TwoFactorSetup } from '@/components/auth/forms';
export const dynamic = 'force-dynamic';
export default async function Page({ searchParams }: { searchParams: { required?: string } }) {
  const s = await currentStaff(); if (!s) redirect('/staff/login');
  return <AuthCard title="Two-factor authentication" sub={searchParams.required ? 'Your organisation requires 2FA before you can use the console.' : 'Protect your staff account with a code from your phone.'}><TwoFactorSetup enabled={s.totpEnabled} /></AuthCard>;
}
