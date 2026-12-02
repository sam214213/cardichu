'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { Logo, cx } from '@/components/ui';
import { LogoutButton } from '@/components/ui/client';

export interface NavItem { href: string; label: string }
export function AdminNav({ items, name, roles }: { items: NavItem[]; name: string; roles: string }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (h: string) => (h === '/admin' ? path === '/admin' : path.startsWith(h));
  return (
    <>
      <div className="lg:hidden sticky top-0 z-40 bg-ink text-white h-14 flex items-center px-4 gap-3">
        <button onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Menu" className="text-2xl leading-none">☰</button>
        <Logo dark />
      </div>
      <aside className={cx('bg-ink text-white/80 w-60 shrink-0 flex-col fixed lg:sticky top-0 lg:top-0 h-screen z-50', open ? 'flex' : 'hidden lg:flex')}>
        <div className="px-5 h-16 flex items-center justify-between"><Link href="/admin"><Logo dark /></Link><button className="lg:hidden text-xl" onClick={() => setOpen(false)} aria-label="Close menu">×</button></div>
        <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5">
          {items.map((i) => <Link key={i.href} href={i.href} onClick={() => setOpen(false)} className={cx('block rounded-[8px] px-3 py-2 text-[15px]', active(i.href) ? 'bg-white/10 text-white font-medium' : 'hover:bg-white/5 hover:text-white')}>{i.label}</Link>)}
        </nav>
        <div className="px-5 py-4 border-t border-white/10 text-sm"><p className="text-white font-medium truncate">{name}</p><p className="text-white/50 text-xs truncate">{roles}</p><div className="mt-2 flex gap-3"><Link href="/staff/security" className="text-white/60 hover:text-white">Security</Link><LogoutButton scope="staff" className="text-white/60 hover:text-white" /></div></div>
      </aside>
    </>
  );
}
