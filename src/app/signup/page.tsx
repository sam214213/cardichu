import { Suspense } from 'react';
import { AuthCard, VendorSignup } from '@/components/auth/forms';
export const metadata = { title: 'Create a vendor account' };
export default function Page() { return <AuthCard title="Create a vendor account" sub="Free to join. You only pay when you book a table."><Suspense><VendorSignup /></Suspense></AuthCard>; }
