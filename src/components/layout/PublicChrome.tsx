import Link from 'next/link';
import { currentVendor } from '@/server/auth/session';
import { Logo, ButtonLink } from '@/components/ui';

export async function PublicHeader() {
  const vendor = await currentVendor();
  return (
    <header className="sticky top-0 z-40 bg-paper/90 backdrop-blur border-b border-line">
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center gap-6">
        <Link href="/" aria-label="Cardichu home"><Logo /></Link>
        {/* "Shows" stays visible on phones too: without it, deeper pages had no route back to the show list. */}
        <nav className="flex gap-5 text-[15px] text-ink/80">
          <Link href="/events" className="hover:text-ink">Shows</Link>
          <Link href="/#vendors" className="hidden sm:inline hover:text-ink">For vendors</Link>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {vendor ? <ButtonLink href="/vendor" size="sm">My dashboard</ButtonLink> : <>
            <Link href="/login" className="text-[15px] px-2 sm:px-3 py-1.5 whitespace-nowrap hover:text-cobalt">Sign in</Link>
            <ButtonLink href="/signup" size="sm"><span className="sm:hidden">Join</span><span className="hidden sm:inline">Become a vendor</span></ButtonLink>
          </>}
        </div>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-line mt-20">
      <div className="max-w-6xl mx-auto px-4 py-10 grid gap-6 sm:grid-cols-3 text-sm text-muted">
        <div><Logo /><p className="mt-3 max-w-xs">Trading card shows across the country. Tables, tickets and show-day tools in one place.</p></div>
        <div className="flex flex-col gap-2"><Link href="/events" className="hover:text-ink">Upcoming shows</Link><Link href="/signup" className="hover:text-ink">Vendor sign-up</Link><Link href="/login" className="hover:text-ink">Vendor sign-in</Link></div>
        <div className="flex flex-col gap-2"><Link href="/staff/login" className="hover:text-ink">Staff console</Link><Link href="/checkin" className="hover:text-ink">Check-in app</Link></div>
      </div>
    </footer>
  );
}
