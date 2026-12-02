import { Suspense } from 'react';
import { AuthCard, VerifyEmail } from '@/components/auth/forms';
export default function Page() { return <AuthCard title="Confirm your email"><Suspense><VerifyEmail /></Suspense></AuthCard>; }
