import { Suspense } from 'react';
import { AuthCard, StaffActivate } from '@/components/auth/forms';
export default function Page() { return <AuthCard title="Activate your staff account"><Suspense><StaffActivate /></Suspense></AuthCard>; }
