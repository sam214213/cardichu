'use client';
// Vendor sign-in security: optional authenticator-app 2FA, one-time recovery codes and remembered devices.
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Button, Field, FormError, useSubmit } from '@/components/ui/client';
import { Badge } from '@/components/ui';

export interface SecurityState {
  totpEnabled: boolean;
  recoveryCodesLeft: number;
  devices: { id: string; userAgent: string | null; createdAt: string; lastUsedAt: string | null; expiresAt: string; current: boolean }[];
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—');

/** Turns a user-agent string into something a person recognises, e.g. "Chrome on macOS". */
function deviceName(ua: string | null) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'unknown system';
  return `${browser} on ${os}`;
}

export function VendorSecurity({ state }: { state: SecurityState }) {
  return (
    <div className="space-y-8">
      <section><h2 className="text-xl font-bold mb-3">Two-factor authentication</h2><div className="card p-6"><TwoFactor state={state} /></div></section>
      {state.totpEnabled && <section><h2 className="text-xl font-bold mb-3">Remembered devices</h2><div className="card p-6"><Devices devices={state.devices} /></div></section>}
    </div>
  );
}

function TwoFactor({ state }: { state: SecurityState }) {
  const { run, busy, error } = useSubmit(); const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [off, setOff] = useState<{ open: boolean; password: string; code: string }>({ open: false, password: '', code: '' });

  if (codes) return (
    <div className="space-y-4">
      <p className="text-success font-medium">Two-factor authentication is on.</p>
      <p className="text-sm">Save these recovery codes somewhere safe, such as a password manager. Each one works once if you lose your phone. <strong>You won’t see them again.</strong></p>
      <ul className="grid grid-cols-2 gap-2 font-mono text-[15px] bg-paper border border-line rounded-[10px] p-4" aria-label="Recovery codes">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
      <div className="flex gap-2">
        <Button variant="secondary" type="button" onClick={() => navigator.clipboard?.writeText(codes.join('\n'))}>Copy codes</Button>
        <Button type="button" onClick={() => { setCodes(null); router.refresh(); }}>I’ve saved them</Button>
      </div>
    </div>
  );

  if (state.totpEnabled) return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><Badge tone="green">On</Badge><span className="text-[15px]">You’ll enter a code from your authenticator app when you sign in.</span></div>
      <p className="text-sm text-muted">Recovery codes left: <span className={state.recoveryCodesLeft <= 2 ? 'text-warn font-medium' : 'text-ink font-medium'}>{state.recoveryCodesLeft}</span>{state.recoveryCodesLeft <= 2 && ' — turn 2FA off and on again to get a new set.'}</p>
      {!off.open ? <Button variant="secondary" type="button" onClick={() => setOff((s) => ({ ...s, open: true }))}>Turn off</Button> : (
        <form className="space-y-3 max-w-sm" onSubmit={async (e) => { e.preventDefault(); await run(() => api('auth/vendor/2fa/disable', { body: { password: off.password, code: off.code } }), { success: 'Two-factor authentication turned off' }); }}>
          <Field label="Your password"><input className="input" type="password" autoComplete="current-password" required value={off.password} onChange={(e) => setOff((s) => ({ ...s, password: e.target.value }))} /></Field>
          <Field label="Code from your authenticator, or a recovery code"><input className="input tabular tracking-widest" autoComplete="one-time-code" required maxLength={20} value={off.code} onChange={(e) => setOff((s) => ({ ...s, code: e.target.value }))} /></Field>
          <FormError error={error} />
          <div className="flex gap-2"><Button variant="danger" busy={busy}>Turn off 2FA</Button><Button variant="ghost" type="button" onClick={() => setOff({ open: false, password: '', code: '' })}>Cancel</Button></div>
        </form>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><Badge>Off</Badge><span className="text-[15px]">Add a code from your phone to your password, so a stolen password isn’t enough to get in.</span></div>
      {!setup ? <Button type="button" busy={busy} onClick={async () => { const r = await run(() => api<{ secret: string; qr: string }>('auth/vendor/2fa', { body: {} }), { refresh: false }); if (r) setSetup(r); }}>Set up authenticator app</Button> : <>
        <p className="text-sm">Scan this with Google Authenticator, 1Password or Authy, then enter the 6-digit code it shows.</p>
        <img src={setup.qr} alt="Authenticator QR code" className="w-48 h-48 border border-line rounded-[10px]" />
        <p className="text-xs text-muted break-all">Can’t scan? Enter this key: <span className="font-medium text-ink">{setup.secret}</span></p>
        <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await run(() => api<{ recoveryCodes: string[] }>('auth/vendor/2fa', { method: 'PUT', body: { code } }), { refresh: false }); if (r) setCodes(r.recoveryCodes); }}>
          <input className="input tabular tracking-widest max-w-[10rem]" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required placeholder="123456" aria-label="6-digit code" value={code} onChange={(e) => setCode(e.target.value)} />
          <Button busy={busy}>Turn on</Button>
        </form>
      </>}
      <FormError error={error} />
    </div>
  );
}

function Devices({ devices }: { devices: SecurityState['devices'] }) {
  const { run, busy, error } = useSubmit();
  if (!devices.length) return <p className="text-sm text-muted">No remembered devices. Tick “Remember this device” when you enter your code to skip it on that device for 30 days.</p>;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">These devices skip the code for 30 days. Forget any you don’t recognise.</p>
      <ul className="divide-y divide-line">{devices.map((d) => (
        <li key={d.id} className="py-3 flex items-center justify-between gap-3">
          <div className="min-w-0"><p className="font-medium">{deviceName(d.userAgent)} {d.current && <Badge tone="blue">This device</Badge>}</p><p className="text-xs text-muted">Remembered {when(d.createdAt)} · last used {when(d.lastUsedAt)} · until {when(d.expiresAt)}</p></div>
          <Button size="sm" variant="secondary" busy={busy} onClick={() => run(() => api(`auth/vendor/devices/${d.id}`, { method: 'DELETE' }), { success: 'Device forgotten' })}>Forget</Button>
        </li>))}</ul>
      {devices.length > 1 && <Button size="sm" variant="ghost" busy={busy} onClick={() => run(() => api('auth/vendor/devices/all', { method: 'DELETE' }), { success: 'All devices forgotten' })}>Forget all devices</Button>}
      <FormError error={error} />
    </div>
  );
}
