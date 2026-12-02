import Link from 'next/link';
import { money } from '@/shared/format';

export function EventCard({ e }: { e: { slug: string; name: string; city: string; state: string; startsAt: Date; endsAt: Date; timezone: string; status: string; venueName: string | null; totalTables: number; soldTables: number; fromPriceCents: number | null } }) {
  const d = new Date(e.startsAt);
  const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: e.timezone }).format(d);
  const day = new Intl.DateTimeFormat('en-US', { day: 'numeric', timeZone: e.timezone }).format(d);
  const wd = new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: e.timezone }).format(d);
  const left = Math.max(0, e.totalTables - e.soldTables);
  return (
    <Link href={`/events/${e.slug}`} className="group card p-0 overflow-hidden flex hover:border-ink/30 transition-colors">
      <div className="w-20 shrink-0 bg-ink text-white flex flex-col items-center justify-center py-4"><span className="text-xs uppercase tracking-wide text-white/60">{month}</span><span className="font-display text-3xl font-bold leading-none tabular">{day}</span></div>
      <div className="p-4 min-w-0 flex-1">
        <p className="text-sm text-muted">{wd} · {e.city}, {e.state}</p>
        <h3 className="font-display text-lg font-bold leading-snug mt-0.5 group-hover:text-cobalt">{e.name}</h3>
        <p className="text-sm text-muted truncate">{e.venueName ?? 'Venue to be announced'}</p>
        <div className="flex flex-wrap gap-x-3 mt-2 text-sm">
          {e.status === 'sales_open' ? <span className="text-success font-medium">{left} tables open</span> : e.status === 'sold_out' ? <span className="text-status-reserved font-medium">Sold out · waitlist</span> : <span className="text-muted">Table sales open soon</span>}
          {e.fromPriceCents != null && e.status !== 'sold_out' && <span className="text-muted">from {money(e.fromPriceCents)}</span>}
        </div>
      </div>
    </Link>
  );
}
