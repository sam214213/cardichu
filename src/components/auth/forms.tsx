'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { Button, Field, FormError } from '@/components/ui/client';
import { Logo } from '@/components/ui';
import { safeNextPath } from '@/shared/paths';

export function AuthCard({ title, sub, children }: { title: string; sub?: React.ReactNode; children: React.ReactNode }) {
  return (
    <main className="min-h-screen grid place-items-center px-4 py-12">
      <div className="w-full max-w-md">
        <Link href="/" className="inline-block mb-6"><Logo /></Link>
        <div className="card p-7"><h1 className="text-2xl font-bold">{title}</h1>{sub && <p className="text-muted mt-1 text-[15px]">{sub}</p>}<div className="mt-6">{children}</div></div>
      </div>
    </main>
  );
}

function useForm<T extends Record<string, string>>(init: T) {
  const [v, setV] = useState(init);
  const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const bind = (k: keyof T) => ({ value: v[k], onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV((s) => ({ ...s, [k]: e.target.value })) });
  const go = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Something went wrong.'); } finally { setBusy(false); } };
  return { v, bind, busy, error, setError, go };
}

export function VendorLogin() {
  const f = useForm({ email: '', password: '', totp: '' }); const router = useRouter(); const next = useSearchParams().get('next');
  const [needCode, setNeedCode] = useState(false); const [remember, setRemember] = useState(false);
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); f.go(async () => {
      try {
        await api('auth/vendor/login', { body: { email: f.v.email, password: f.v.password, totp: f.v.totp || undefined, rememberDevice: needCode ? remember : undefined } });
        router.push(safeNextPath(next, '/vendor')); router.refresh();
      } catch (x) { if (x instanceof ApiError && x.code === 'mfa_required') { setNeedCode(true); f.setError(null); return; } throw x; }
    }); }}>
      <Field label="Email"><input className="input" type="email" autoComplete="email" required readOnly={needCode} {...f.bind('email')} /></Field>
      <Field label="Password"><input className="input" type="password" autoComplete="current-password" required readOnly={needCode} {...f.bind('password')} /></Field>
      {needCode && <>
        <Field label="6-digit code from your authenticator" hint="Lost your phone? Enter one of your recovery codes instead.">
          <input className="input tabular tracking-widest" autoComplete="one-time-code" maxLength={20} autoFocus required {...f.bind('totp')} />
        </Field>
        <label className="flex items-center gap-2 text-[15px]"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />Remember this device for 30 days</label>
      </>}
      <FormError error={f.error} />
      <Button className="w-full" busy={f.busy}>{needCode ? 'Verify and sign in' : 'Sign in'}</Button>
      <div className="flex justify-between text-sm"><Link className="link" href="/forgot-password">Forgot password?</Link><Link className="link" href="/signup">Create an account</Link></div>
    </form>
  );
}

export function VendorSignup() {
  const sp = useSearchParams(); const invite = sp.get('invite') ?? undefined;
  const f = useForm({ name: '', email: sp.get('email') ?? '', password: '' }); const router = useRouter();
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); f.go(async () => { await api('auth/vendor/signup', { body: { ...f.v, inviteToken: invite } }); router.push(invite ? '/vendor' : '/vendor/onboarding'); router.refresh(); }); }}>
      {invite && <p className="text-sm bg-cobalt-tint text-cobalt-dark rounded-[10px] px-3 py-2">You were invited to join a vendor team. Create your login to accept.</p>}
      <Field label="Your name"><input className="input" autoComplete="name" required minLength={2} {...f.bind('name')} /></Field>
      <Field label="Email"><input className="input" type="email" autoComplete="email" required readOnly={!!invite} {...f.bind('email')} /></Field>
      <Field label="Password" hint="At least 10 characters."><input className="input" type="password" autoComplete="new-password" required minLength={10} {...f.bind('password')} /></Field>
      <FormError error={f.error} />
      <Button className="w-full" busy={f.busy}>Create account</Button>
      <p className="text-xs text-muted">Google and Apple sign-in need an auth provider account and aren’t connected yet.</p>
      <p className="text-sm text-center">Already have an account? <Link className="link" href="/login">Sign in</Link></p>
    </form>
  );
}

export function VerifyEmail() {
  const sp = useSearchParams(); const token = sp.get('token'); const router = useRouter();
  const [state, setState] = useState<'idle' | 'working' | 'done' | 'error' | 'sent'>(token ? 'working' : 'idle'); const [msg, setMsg] = useState('');
  useEffect(() => { if (!token) return; api('auth/verify-email', { body: { token } }).then(() => { setState('done'); router.refresh(); }).catch((e) => { setState('error'); setMsg(e.message); }); }, [token, router]);
  if (state === 'working') return <p className="text-muted">Confirming your email…</p>;
  if (state === 'done') return <div className="space-y-4"><p>Your email is confirmed. You can book tables now.</p><Link className="link" href="/vendor">Go to your dashboard</Link></div>;
  return (
    <div className="space-y-4">
      {state === 'error' && <FormError error={msg} />}
      {state === 'sent' ? <p className="text-success">We sent a new link. Check your inbox (in development: Admin › Email outbox).</p> : <p className="text-muted">Didn’t get the email? Send a new link to the address on your account.</p>}
      <Button onClick={async () => { try { await api('auth/resend-verification', { body: {} }); setState('sent'); } catch (e) { setState('error'); setMsg((e as Error).message); } }}>Send a new link</Button>
    </div>
  );
}

export function ForgotPassword() {
  const staff = useSearchParams().get('staff') === '1'; const f = useForm({ email: '' }); const [sent, setSent] = useState(false);
  if (sent) return <p>If an account exists for {f.v.email}, a reset link is on its way. It expires in one hour.</p>;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); f.go(async () => { await api('auth/forgot-password', { body: { email: f.v.email, kind: staff ? 'staff' : 'vendor' } }); setSent(true); }); }}>
      <Field label="Email"><input className="input" type="email" required {...f.bind('email')} /></Field>
      <FormError error={f.error} /><Button className="w-full" busy={f.busy}>Email me a reset link</Button>
    </form>
  );
}

export function ResetPassword() {
  const token = useSearchParams().get('token') ?? ''; const f = useForm({ password: '' }); const [done, setDone] = useState(false);
  if (done) return <p>Password changed. <Link className="link" href="/login">Sign in</Link> (staff: <Link className="link" href="/staff/login">staff sign-in</Link>).</p>;
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); f.go(async () => { await api('auth/reset-password', { body: { token, password: f.v.password } }); setDone(true); }); }}>
      <Field label="New password" hint="At least 10 characters."><input className="input" type="password" autoComplete="new-password" required minLength={10} {...f.bind('password')} /></Field>
      <FormError error={f.error} /><Button className="w-full" busy={f.busy}>Change password</Button>
    </form>
  );
}

export function AcceptInvite() {
  const token = useSearchParams().get('token') ?? ''; const router = useRouter(); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-4">
      <p className="text-muted">Sign in with the email address the invite was sent to, then accept.</p>
      <FormError error={err} />
      <div className="flex gap-2"><Button busy={busy} onClick={async () => { setBusy(true); setErr(null); try { await api('auth/invite/accept', { body: { token } }); router.push('/vendor'); router.refresh(); } catch (e) { const x = e as ApiError; setErr(x.status === 401 ? 'Sign in first, then open the invite link again.' : x.message); } finally { setBusy(false); } }}>Accept invite</Button>
        <Link className="link self-center text-sm" href={`/login?next=${encodeURIComponent(`/invite?token=${token}`)}`}>Sign in</Link></div>
    </div>
  );
}

export function StaffLogin() {
  const f = useForm({ email: '', password: '', totp: '' }); const [needCode, setNeedCode] = useState(false); const router = useRouter();
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); f.go(async () => {
      try { await api('auth/staff/login', { body: { email: f.v.email, password: f.v.password, totp: f.v.totp || undefined } }); router.push('/admin'); router.refresh(); }
      catch (x) { if (x instanceof ApiError && x.code === 'mfa_required') { setNeedCode(true); f.setError(null); return; } throw x; }
    }); }}>
      <Field label="Work email"><input className="input" type="email" autoComplete="username" required {...f.bind('email')} /></Field>
      <Field label="Password"><input className="input" type="password" autoComplete="current-password" required {...f.bind('password')} /></Field>
      {needCode && <Field label="6-digit code from your authenticator"><input className="input tabular tracking-widest" inputMode="numeric" autoComplete="one-time-code" maxLength={8} autoFocus required {...f.bind('totp')} /></Field>}
      <FormError error={f.error} />
      <Button className="w-full" variant="dark" busy={f.busy}>{needCode ? 'Verify and sign in' : 'Sign in to the console'}</Button>
      <Link className="link text-sm" href="/forgot-password?staff=1">Forgot password?</Link>
    </form>
  );
}

export function StaffActivate() {
  const token = useSearchParams().get('token') ?? ''; const f = useForm({ password: '' }); const router = useRouter();
  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); f.go(async () => { await api('auth/staff/activate', { body: { token, password: f.v.password } }); router.push('/staff/security'); }); }}>
      <Field label="Choose a password" hint="At least 10 characters."><input className="input" type="password" autoComplete="new-password" required minLength={10} {...f.bind('password')} /></Field>
      <FormError error={f.error} /><Button className="w-full" variant="dark" busy={f.busy}>Activate account</Button>
    </form>
  );
}

export function TwoFactorSetup({ enabled, skipHref = null }: { enabled: boolean; skipHref?: string | null }) {
  const [qr, setQr] = useState<{ secret: string; qr: string } | null>(null); const f = useForm({ code: '' }); const [done, setDone] = useState(enabled); const router = useRouter();
  if (done) return <div className="space-y-3"><p className="text-success font-medium">Two-factor authentication is on.</p><p className="text-sm text-muted">You’ll be asked for a code each time you sign in.</p><Link className="link" href="/admin">Back to the console</Link></div>;
  return (
    <div className="space-y-4">
      {!qr ? <Button onClick={() => f.go(async () => setQr(await api('auth/staff/2fa', { body: {} })))} busy={f.busy}>Set up authenticator app</Button> : <>
        <p className="text-sm">Scan this with Google Authenticator, 1Password or Authy, then enter the 6-digit code.</p>
        <img src={qr.qr} alt="Authenticator QR code" className="w-48 h-48 border border-line rounded-[10px]" />
        <p className="text-xs text-muted break-all">Can’t scan? Enter this key: <span className="font-medium text-ink">{qr.secret}</span></p>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); f.go(async () => { await api('auth/staff/2fa', { method: 'PUT', body: { code: f.v.code } }); setDone(true); router.refresh(); }); }}>
          <input className="input tabular tracking-widest" inputMode="numeric" maxLength={8} required placeholder="123456" {...f.bind('code')} /><Button busy={f.busy}>Turn on</Button>
        </form>
      </>}
      <FormError error={f.error} />
      {skipHref && <Link className="link text-sm block" href={skipHref}>Skip for now and go to the console</Link>}
    </div>
  );
}

export function Unsubscribe() {
  const token = useSearchParams().get('token') ?? ''; const [state, setState] = useState<'idle' | 'done' | 'error'>('idle'); const [msg, setMsg] = useState('');
  if (state === 'done') return <p>{msg} won’t receive marketing email anymore. Booking and show-day emails still arrive.</p>;
  return <div className="space-y-4">{state === 'error' && <FormError error={msg} />}<p className="text-muted">Stop receiving Cardichu marketing email?</p><Button onClick={async () => { try { const r = await api<{ email: string }>('unsubscribe', { body: { token } }); setMsg(r.email); setState('done'); } catch (e) { setMsg((e as Error).message); setState('error'); } }}>Unsubscribe</Button></div>;
}
