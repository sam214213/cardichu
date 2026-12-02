'use client';
import { useRouter } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from '@/lib/api';
import { buttonClass, cx, type ButtonVariant } from './index';

/* Toasts */
type Toast = { id: number; text: string; tone: 'ok' | 'error' };
const ToastCtx = createContext<(text: string, tone?: 'ok' | 'error') => void>(() => undefined);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 max-w-sm">
        {toasts.map((t) => <div key={t.id} role="status" className={cx('rounded-[10px] px-4 py-3 text-sm shadow-pop', t.tone === 'ok' ? 'bg-ink text-white' : 'bg-danger text-white')}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* Submit helper: busy + error state, toast on success, refresh server components */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toast = useToast();
  const router = useRouter();
  const run = useCallback(async <T,>(fn: () => Promise<T>, opts: { success?: string; refresh?: boolean } = {}): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try {
      const r = await fn();
      if (opts.success) toast(opts.success);
      if (opts.refresh !== false) router.refresh();
      return r;
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Something went wrong. Try again.';
      setError(msg);
      return undefined;
    } finally { setBusy(false); }
  }, [router, toast]);
  return { run, busy, error, setError };
}

export function Button({ children, variant = 'primary', size = 'md', busy, className, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: 'sm' | 'md' | 'lg'; busy?: boolean }) {
  return <button {...rest} disabled={rest.disabled || busy} className={cx(buttonClass(variant, size), className)}>{busy && <span className="w-3.5 h-3.5 rounded-full border-2 border-current border-r-transparent animate-spin" aria-hidden />}{children}</button>;
}

/** One-click API action (status change, verify, pause…). Optional confirm text. */
export function ActionButton({ path, method = 'POST', body, label, success, confirm, variant = 'secondary', size = 'sm', onDone }: { path: string; method?: string; body?: unknown; label: string; success?: string; confirm?: string; variant?: ButtonVariant; size?: 'sm' | 'md'; onDone?: (r: unknown) => void }) {
  const { run, busy, error } = useSubmit();
  return (
    <span className="inline-flex flex-col">
      <Button type="button" variant={variant} size={size} busy={busy} onClick={async () => {
        if (confirm && !window.confirm(confirm)) return;
        const r = await run(() => api(path, { method, body: body ?? {} }), { success: success ?? 'Saved' });
        if (r !== undefined) onDone?.(r);
      }}>{label}</Button>
      {error && <span className="text-xs text-danger mt-1 max-w-xs">{error}</span>}
    </span>
  );
}

export function FormError({ error }: { error: string | null }) {
  return error ? <p role="alert" className="text-sm text-danger bg-danger-tint border border-danger/20 rounded-[10px] px-3 py-2">{error}</p> : null;
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return <label className={cx('block', className)}><span className="label">{label}</span>{children}{hint && <span className="hint block">{hint}</span>}</label>;
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return (
    <dialog ref={ref} onClose={onClose} onClick={(e) => { if (e.target === ref.current) onClose(); }} className={cx('rounded-card p-0 backdrop:bg-ink/40 shadow-pop w-[calc(100%-2rem)]', wide ? 'max-w-3xl' : 'max-w-lg')}>
      {open && <div className="p-6">
        <div className="flex items-start justify-between gap-4 mb-4"><h2 className="text-xl font-bold">{title}</h2><button onClick={onClose} className="text-muted hover:text-ink text-2xl leading-none" aria-label="Close">×</button></div>
        {children}
      </div>}
    </dialog>
  );
}

export function Countdown({ until, onExpire }: { until: string; onExpire?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const left = Math.max(0, new Date(until).getTime() - now);
  const fired = useRef(false);
  useEffect(() => { if (left === 0 && !fired.current) { fired.current = true; onExpire?.(); } }, [left, onExpire]);
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  return <span className={cx('tabular font-semibold', left < 120000 && 'text-danger')}>{m}:{s.toString().padStart(2, '0')}</span>;
}

export function LogoutButton({ scope, className }: { scope: 'staff' | 'vendor'; className?: string }) {
  const router = useRouter();
  return <button className={className ?? 'text-sm text-muted hover:text-ink'} onClick={async () => { await api('auth/logout', { body: { scope } }); router.push(scope === 'staff' ? '/staff/login' : '/'); router.refresh(); }}>Sign out</button>;
}
