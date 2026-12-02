import Link from 'next/link';
import { notFound } from 'next/navigation';
import { PublicFooter, PublicHeader } from '@/components/layout/PublicChrome';
import { Badge } from '@/components/ui';
import { publicVendor } from '@/server/services/vendors';
import { eventDateRange } from '@/shared/format';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: { slug: string } }) {
  const data = await publicVendor(params.slug).catch(() => null);
  if (!data) return { title: 'Vendor not found' };
  return { title: data.vendor.businessName, description: (data.vendor.bio || `${data.vendor.businessName} sells at Cardichu trading card shows.`).slice(0, 160) };
}

// Social handles become profile links; anything that isn't a plain handle is shown as text, never put in a URL.
const SOCIAL_URL: Record<string, (handle: string) => string> = {
  instagram: (h) => `https://www.instagram.com/${h}/`,
  tiktok: (h) => `https://www.tiktok.com/@${h}`,
  whatnot: (h) => `https://www.whatnot.com/user/${h}`,
};
const handleOf = (raw: string) => { const h = raw.trim().replace(/^@/, ''); return /^[A-Za-z0-9._-]{1,60}$/.test(h) ? h : null; };

export default async function VendorShowcase({ params }: { params: { slug: string } }) {
  const data = await publicVendor(params.slug).catch(() => null);
  if (!data) notFound();
  const { vendor: v, shows } = data;
  return (
    <>
      <PublicHeader />
      <main className="max-w-3xl mx-auto px-4 py-12">
        <div className="flex items-center gap-5">
          {v.logoUrl ? <img src={v.logoUrl} alt="" className="w-20 h-20 rounded-card object-cover border border-line" /> : <div className="w-20 h-20 rounded-card bg-ink text-white grid place-items-center font-display text-3xl font-bold">{v.businessName[0]}</div>}
          <div><h1 className="text-3xl font-extrabold">{v.businessName}</h1><div className="flex flex-wrap gap-1.5 mt-2">{v.specialties.map((s) => <Badge key={s} tone="blue">{s}</Badge>)}</div></div>
        </div>
        {v.bio && <p className="mt-6 text-lg leading-relaxed">{v.bio}</p>}
        <div className="flex flex-wrap gap-4 mt-4 text-sm">{Object.entries(v.socials).filter(([, val]) => val.trim()).map(([k, val]) => {
          const h = handleOf(val); const url = h && SOCIAL_URL[k.toLowerCase()]?.(h);
          return <span key={k} className="text-muted capitalize">{k}: {url ? <a className="link normal-case" href={url} rel="nofollow noopener noreferrer" target="_blank">@{h}</a> : <span className="text-ink normal-case">{val}</span>}</span>;
        })}{v.website && <a className="link" href={v.website.startsWith('http') ? v.website : `https://${v.website}`} rel="nofollow noopener" target="_blank">Website</a>}</div>
        <h2 className="text-xl font-bold mt-10 mb-3">Catch us at</h2>
        {shows.length ? <ul className="space-y-2">{shows.map((s) => <li key={s.eventSlug + s.label}><Link href={`/events/${s.eventSlug}`} className="card p-4 flex justify-between gap-4 hover:border-ink/30"><span><span className="font-semibold">{s.eventName}</span><span className="block text-sm text-muted">{eventDateRange(s.startsAt, s.endsAt, s.timezone)} · {s.city}, {s.state}</span></span><span className="font-display font-bold text-xl tabular">{s.label}</span></Link></li>)}</ul> : <p className="text-muted">No upcoming shows booked yet.</p>}
      </main>
      <PublicFooter />
    </>
  );
}
