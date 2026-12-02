import { Suspense } from 'react';
import { AuthCard, ForgotPassword } from '@/components/auth/forms';
export const metadata = { title: 'Reset your password' };
export default function Page() { return <AuthCard title="Reset your password"><Suspense><ForgotPassword /></Suspense></AuthCard>; }
