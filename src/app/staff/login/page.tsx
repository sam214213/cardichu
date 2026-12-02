import { Suspense } from 'react';
import { AuthCard, StaffLogin } from '@/components/auth/forms';
export const metadata = { title: 'Staff sign-in' };
export default function Page() { return <AuthCard title="Staff console" sub="Cardichu team members only."><Suspense><StaffLogin /></Suspense></AuthCard>; }
