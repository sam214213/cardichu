import { Suspense } from 'react';
import { AuthCard, VendorLogin } from '@/components/auth/forms';
export const metadata = { title: 'Vendor sign-in' };
export default function Page() { return <AuthCard title="Vendor sign-in" sub="Book tables and manage your passes."><Suspense><VendorLogin /></Suspense></AuthCard>; }
