import { Suspense } from 'react';
import { AuthCard, VerifyEmail } from '@/components/auth/forms';
export const metadata = { title: 'Confirm your email' };
export default function Page() { return <AuthCard title="Confirm your email"><Suspense><VerifyEmail /></Suspense></AuthCard>; }
