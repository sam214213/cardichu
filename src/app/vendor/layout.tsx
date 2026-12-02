import Link from 'next/link';
import { currentVendor } from '@/server/auth/session';
import { Logo } from '@/components/ui';
import { LogoutButton, ToastProvider } from '@/components/ui/client';

export default async function VendorLayout({ children }: { children: React.ReactNode }) {
  const v = await currentVendor();
  const owner = v?.memberRole === 'owner';
  return (
    <ToastProvider>
      <header className="bg-white border-b border-line sticky top-0 z-40">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center gap-5">
          <Link href="/vendor" aria-label="Vendor dashboard"><Logo /></Link>
          {v?.vendorId && <nav className="flex gap-4 text-[15px] text-ink/75 overflow-x-auto">
            <Link href="/vendor" className="hover:text-ink">Dashboard</Link>
            <Link href="/events" className="hover:text-ink">Book a show</Link>
            {owner && <Link href="/vendor/profile" className="hover:text-ink">Profile</Link>}
            {owner && <Link href="/vendor/team" className="hover:text-ink">Team</Link>}
            <Link href="/vendor/security" className="hover:text-ink">Security</Link>
          </nav>}
          <div className="ml-auto flex items-center gap-3 text-sm">{v && <span className="hidden sm:inline text-muted">{v.name}</span>}{v && <LogoutButton scope="vendor" />}</div>
        </div>
      </header>
      {v && !v.emailVerified && <div className="bg-warn-tint border-b border-warn/20 text-warn text-sm"><div className="max-w-6xl mx-auto px-4 py-2">Confirm your email to book tables. We sent a link to {v.email}. <Link href="/verify-email?resend=1" className="underline">Resend it</Link></div></div>}
      <main className="max-w-6xl mx-auto px-4 py-8">{children}</main>
    </ToastProvider>
  );
}
