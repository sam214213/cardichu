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
        {/* On phones the menu gets its own full-width row that scrolls sideways; it used to be squeezed next to
            "Sign out", wrapping labels and pushing Profile, Team and Security off-screen where they couldn't be reached. */}
        <div className="max-w-6xl mx-auto px-4 py-2 sm:py-0 sm:h-16 flex flex-wrap sm:flex-nowrap items-center gap-x-5 gap-y-1">
          <Link href="/vendor" aria-label="Vendor dashboard" className="shrink-0"><Logo /></Link>
          {v?.vendorId && <nav aria-label="Vendor menu" className="order-last sm:order-none basis-full sm:basis-auto min-w-0 flex gap-3 sm:gap-4 text-sm sm:text-[15px] text-ink/75 overflow-x-auto whitespace-nowrap py-1 sm:py-0">
            <Link href="/vendor" className="hover:text-ink">Dashboard</Link>
            <Link href="/events" className="hover:text-ink">Book a show</Link>
            {owner && <Link href="/vendor/profile" className="hover:text-ink">Profile</Link>}
            {owner && <Link href="/vendor/team" className="hover:text-ink">Team</Link>}
            <Link href="/vendor/security" className="hover:text-ink">Security</Link>
          </nav>}
          <div className="ml-auto flex items-center gap-3 text-sm whitespace-nowrap">{v && <span className="hidden sm:inline text-muted">{v.name}</span>}{v && <LogoutButton scope="vendor" />}</div>
        </div>
      </header>
      {v && !v.emailVerified && <div className="bg-warn-tint border-b border-warn/20 text-warn text-sm"><div className="max-w-6xl mx-auto px-4 py-2">Confirm your email to book tables. We sent a link to {v.email}. <Link href="/verify-email?resend=1" className="underline">Resend it</Link></div></div>}
      <main className="max-w-6xl mx-auto px-4 py-8">{children}</main>
    </ToastProvider>
  );
}
