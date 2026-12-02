import { Suspense } from 'react';
import { AuthCard, AcceptInvite } from '@/components/auth/forms';
export default function Page() { return <AuthCard title="Join a vendor team"><Suspense><AcceptInvite /></Suspense></AuthCard>; }
