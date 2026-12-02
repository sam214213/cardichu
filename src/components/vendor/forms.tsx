'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Button, Field, FormError, useSubmit } from '@/components/ui/client';
import { Badge, StatusBadge } from '@/components/ui';

const SPECIALTIES = ['Vintage', 'Japanese', 'Graded slabs', 'Sealed product', 'Singles', 'Sports cards', 'One Piece', 'Magic: The Gathering', 'Lorcana', 'Supplies'];
export interface ProfileData { businessName: string; contactName: string; phone: string; bio: string; specialties: string[]; socials: Record<string, string>; website: string; billingAddress: string; logoKey?: string | null; logoUrl?: string | null }

export function ProfileForm({ initial, mode }: { initial: ProfileData; mode: 'create' | 'update' }) {
  const [v, setV] = useState(initial); const [logoUrl, setLogoUrl] = useState(initial.logoUrl ?? null);
  const { run, busy, error, setError } = useSubmit(); const router = useRouter();
  const set = (k: keyof ProfileData) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((s) => ({ ...s, [k]: e.target.value }));
  const upload = async (f: File) => { const form = new FormData(); form.append('file', f); form.append('purpose', 'logo'); try { const r = await api<{ key: string; url: string }>('vendor/uploads', { form }); setV((s) => ({ ...s, logoKey: r.key })); setLogoUrl(r.url); } catch (e) { setError((e as Error).message); } };
  return (
    <form className="space-y-5" onSubmit={async (e) => { e.preventDefault(); const { logoUrl: _l, ...body } = v; const r = await run(() => api(`vendor/business`, { method: mode === 'create' ? 'POST' : 'PUT', body }), { success: mode === 'create' ? 'Business profile created' : 'Profile saved' }); if (r && mode === 'create') router.push('/events'); }}>
      <div className="flex items-center gap-4">
        {logoUrl ? <img src={logoUrl} alt="Logo" className="w-16 h-16 rounded-[12px] object-cover border border-line" /> : <div className="w-16 h-16 rounded-[12px] bg-paper border border-dashed border-line-strong grid place-items-center text-xs text-muted">Logo</div>}
        <label className="text-sm"><span className="label">Logo</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} className="text-xs" /><span className="hint block">PNG, JPG or WebP, up to 5 MB.</span></label>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Business name"><input className="input" required minLength={2} value={v.businessName} onChange={set('businessName')} /></Field>
        <Field label="Contact name"><input className="input" value={v.contactName} onChange={set('contactName')} /></Field>
        <Field label="Phone"><input className="input" type="tel" value={v.phone} onChange={set('phone')} /></Field>
        <Field label="Website"><input className="input" value={v.website} onChange={set('website')} placeholder="yourshop.com" /></Field>
      </div>
      <Field label="About your business" hint="Shown on your public vendor page."><textarea className="input min-h-24" maxLength={2000} value={v.bio} onChange={set('bio')} /></Field>
      <fieldset><legend className="label">Specialties</legend><div className="flex flex-wrap gap-2">{SPECIALTIES.map((s) => { const on = v.specialties.includes(s); return <button type="button" key={s} aria-pressed={on} onClick={() => setV((x) => ({ ...x, specialties: on ? x.specialties.filter((y) => y !== s) : [...x.specialties, s] }))} className={`rounded-full border px-3 py-1 text-sm ${on ? 'bg-ink text-white border-ink' : 'bg-white border-line-strong hover:border-ink/40'}`}>{s}</button>; })}</div></fieldset>
      <div className="grid sm:grid-cols-3 gap-4">{['instagram', 'tiktok', 'whatnot'].map((k) => <Field key={k} label={k[0].toUpperCase() + k.slice(1)}><input className="input" value={v.socials[k] ?? ''} onChange={(e) => setV((s) => ({ ...s, socials: { ...s.socials, [k]: e.target.value } }))} placeholder="@handle" /></Field>)}</div>
      <Field label="Billing address"><input className="input" value={v.billingAddress} onChange={set('billingAddress')} /></Field>
      <FormError error={error} />
      <Button busy={busy}>{mode === 'create' ? 'Create business profile' : 'Save profile'}</Button>
    </form>
  );
}

export function PreferencesForm({ marketingOptIn }: { marketingOptIn: boolean }) {
  const [on, setOn] = useState(marketingOptIn); const { run, busy } = useSubmit();
  return <div className="flex items-center justify-between gap-4"><label className="flex items-center gap-2 text-[15px]"><input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />Email me about new shows and vendor perks</label><Button size="sm" variant="secondary" busy={busy} onClick={() => run(() => api('vendor/preferences', { method: 'PUT', body: { marketingOptIn: on, notifyPrefs: {} } }), { success: 'Preferences saved' })}>Save</Button></div>;
}

export function DocumentUpload() {
  const [kind, setKind] = useState('resale_certificate'); const [file, setFile] = useState<File | null>(null); const { run, busy, error } = useSubmit();
  return (
    <form className="flex flex-wrap gap-3 items-end" onSubmit={async (e) => { e.preventDefault(); if (!file) return; const f = new FormData(); f.append('file', file); f.append('purpose', 'vendor_document'); f.append('kind', kind); await run(() => api('vendor/uploads', { form: f }), { success: 'Document uploaded for review' }); setFile(null); (e.target as HTMLFormElement).reset(); }}>
      <Field label="Document type"><select className="input" value={kind} onChange={(e) => setKind(e.target.value)}><option value="resale_certificate">Resale certificate</option><option value="tax_id">Tax ID</option><option value="other">Other</option></select></Field>
      <Field label="File (PDF, PNG or JPG, up to 10 MB)"><input type="file" required accept="application/pdf,image/png,image/jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" /></Field>
      <Button busy={busy} disabled={!file}>Upload</Button>
      <div className="basis-full"><FormError error={error} /></div>
    </form>
  );
}

export function TeamManager({ members }: { members: { id: string; email: string; name: string | null; role: string; status: string; permissions: Record<string, boolean> }[] }) {
  const [email, setEmail] = useState(''); const [perm, setPerm] = useState({ viewReservations: true, logSales: false }); const { run, busy, error } = useSubmit();
  return (
    <div className="space-y-6">
      <form className="card p-5 space-y-3" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api('vendor/team', { body: { email, permissions: perm } }), { success: `Invite sent to ${email}` }); if (r) setEmail(''); }}>
        <p className="font-semibold">Invite a helper</p>
        <div className="flex flex-wrap gap-3 items-end"><Field label="Email" className="flex-1 min-w-[220px]"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field><Button busy={busy}>Send invite</Button></div>
        <div className="flex gap-5 text-sm"><label className="flex items-center gap-1.5"><input type="checkbox" checked={perm.viewReservations} onChange={(e) => setPerm((p) => ({ ...p, viewReservations: e.target.checked }))} />See reservations and QR passes</label><label className="flex items-center gap-1.5"><input type="checkbox" checked={perm.logSales} onChange={(e) => setPerm((p) => ({ ...p, logSales: e.target.checked }))} />Log sales</label></div>
        <p className="text-xs text-muted">Helpers can never buy tables, request refunds or change billing.</p>
        <FormError error={error} />
      </form>
      <div className="card overflow-x-auto"><table className="table-base"><thead><tr><th>Person</th><th>Role</th><th>Status</th><th>Access</th><th /></tr></thead><tbody>
        {members.map((m) => <tr key={m.id}><td><p className="font-medium">{m.name ?? '—'}</p><p className="text-muted text-xs">{m.email}</p></td><td><Badge tone={m.role === 'owner' ? 'blue' : 'neutral'}>{m.role === 'owner' ? 'Owner' : 'Helper'}</Badge></td><td><StatusBadge status={m.status} /></td>
          <td className="text-xs text-muted">{m.role === 'owner' ? 'Everything' : [m.permissions.viewReservations && 'Passes', m.permissions.logSales && 'Sales log'].filter(Boolean).join(', ') || 'None'}</td>
          <td className="text-right">{m.role !== 'owner' && <Button size="sm" variant="ghost" onClick={() => confirm(`Remove ${m.email}?`) && run(() => api(`vendor/team/${m.id}`, { method: 'DELETE' }), { success: 'Removed' })}>Remove</Button>}</td></tr>)}
      </tbody></table></div>
    </div>
  );
}

export function RequestChange({ reservationId, label }: { reservationId: string; label: string }) {
  const [open, setOpen] = useState(false); const [kind, setKind] = useState<'transfer' | 'refund'>('transfer'); const [msg, setMsg] = useState(''); const { run, busy, error } = useSubmit();
  const router = useRouter();
  if (!open) return <button className="link text-sm" onClick={() => setOpen(true)}>Request a move or refund</button>;
  return (
    <form className="mt-3 space-y-2 border-t border-line pt-3" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api('vendor/requests', { body: { reservationId, kind, message: msg } }), { success: 'Request sent to Cardichu staff' }); if (r) { setOpen(false); router.refresh(); } }}>
      <p className="text-sm font-medium">Table {label}</p>
      <div className="flex gap-4 text-sm"><label className="flex items-center gap-1.5"><input type="radio" checked={kind === 'transfer'} onChange={() => setKind('transfer')} />Move to another table or show</label><label className="flex items-center gap-1.5"><input type="radio" checked={kind === 'refund'} onChange={() => setKind('refund')} />Cancel and refund</label></div>
      <textarea className="input min-h-20" required minLength={3} maxLength={2000} placeholder={kind === 'transfer' ? 'Which table or show would you like?' : 'Why are you cancelling?'} value={msg} onChange={(e) => setMsg(e.target.value)} />
      <FormError error={error} />
      <div className="flex gap-2"><Button size="sm" busy={busy}>Send request</Button><Button size="sm" type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}

export function PayTransfer({ id, amount }: { id: string; amount: string }) {
  const { run, busy, error } = useSubmit(); const router = useRouter();
  return <div className="space-y-3"><FormError error={error} /><Button size="lg" busy={busy} onClick={async () => { const r = await run(() => api(`vendor/transfers/${id}/pay`, { body: { paymentSourceToken: 'dev-ok' } }), { success: 'Paid — your move is complete' }); if (r) router.push('/vendor'); }}>Pay {amount}</Button></div>;
}
