import { Suspense } from 'react';
import { AuthCard, Unsubscribe } from '@/components/auth/forms';
export const metadata = { title: 'Email preferences' };
export default function Page() { return <AuthCard title="Email preferences"><Suspense><Unsubscribe /></Suspense></AuthCard>; }
