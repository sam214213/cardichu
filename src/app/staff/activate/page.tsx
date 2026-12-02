import { Suspense } from 'react';
import { AuthCard, StaffActivate } from '@/components/auth/forms';
export const metadata = { title: 'Activate your staff account' };
export default function Page() { return <AuthCard title="Activate your staff account"><Suspense><StaffActivate /></Suspense></AuthCard>; }
