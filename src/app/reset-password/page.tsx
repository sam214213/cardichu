import { Suspense } from 'react';
import { AuthCard, ResetPassword } from '@/components/auth/forms';
export default function Page() { return <AuthCard title="Choose a new password"><Suspense><ResetPassword /></Suspense></AuthCard>; }
