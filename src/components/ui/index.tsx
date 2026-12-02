// Server-safe UI primitives (no hooks). Interactive pieces live in ./client.tsx.
import Link from 'next/link';
import type { ReactNode } from 'react';

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export { cx };

const BTN = {
  primary: 'bg-cobalt text-white hover:bg-cobalt-dark shadow-sm',
  secondary: 'bg-white text-ink border border-line-strong hover:border-ink/40',
  ghost: 'text-ink hover:bg-ink/5',
  danger: 'bg-danger text-white hover:brightness-95',
  dark: 'bg-ink text-white hover:bg-ink-soft',
};
export type ButtonVariant = keyof typeof BTN;
export const buttonClass = (v: ButtonVariant = 'primary', size: 'sm' | 'md' | 'lg' = 'md') =>
  cx('inline-flex items-center justify-center gap-2 rounded-[10px] font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap', BTN[v],
    size === 'sm' ? 'px-3 py-1.5 text-sm' : size === 'lg' ? 'px-5 py-3 text-base' : 'px-4 py-2 text-[15px]');

export function ButtonLink({ href, children, variant = 'primary', size = 'md', className }: { href: string; children: ReactNode; variant?: ButtonVariant; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  return <Link href={href} className={cx(buttonClass(variant, size), className)}>{children}</Link>;
}

export function Card({ children, className, pad = true }: { children: ReactNode; className?: string; pad?: boolean }) {
  return <div className={cx('card', pad && 'p-5', className)}>{children}</div>;
}

export function PageHeader({ title, description, actions, back }: { title: string; description?: ReactNode; actions?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-6">
      {back && <Link href={back.href} className="text-sm text-muted hover:text-ink">← {back.label}</Link>}
      <div className="flex flex-wrap items-end justify-between gap-4 mt-1">
        <div className="min-w-0"><h1 className="text-[28px] leading-tight font-bold">{title}</h1>{description && <div className="text-muted mt-1 max-w-2xl">{description}</div>}</div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

const TONES = { neutral: 'bg-ink/[.06] text-ink', blue: 'bg-cobalt-tint text-cobalt-dark', green: 'bg-success-tint text-success', amber: 'bg-warn-tint text-warn', red: 'bg-danger-tint text-danger', violet: 'bg-[#EFE8FC] text-[#5B3FB0]' };
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: keyof typeof TONES }) {
  return <span className={cx('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', TONES[tone])}>{children}</span>;
}

const STATUS_TONE: Record<string, keyof typeof TONES> = {
  draft: 'neutral', published: 'blue', sales_open: 'green', sold_out: 'violet', completed: 'neutral', archived: 'neutral',
  paid: 'green', pending: 'amber', partially_refunded: 'amber', refunded: 'red', cancelled: 'neutral', failed: 'red',
  active: 'green', suspended: 'amber', banned: 'red', invited: 'blue', disabled: 'neutral', removed: 'neutral',
  verified: 'green', rejected: 'red', approved: 'green', declined: 'red', open: 'amber', scheduled: 'blue', sent: 'green',
  paused: 'amber', expired: 'neutral', exhausted: 'neutral', transferred: 'violet', awaiting_payment: 'amber', completed_transfer: 'green',
};
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{status.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}</Badge>;
}

export function EmptyState({ title, body, action }: { title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="border border-dashed border-line-strong rounded-card px-6 py-10 text-center bg-white/60">
      <p className="font-display text-lg font-semibold">{title}</p>
      {body && <p className="text-muted mt-1 max-w-md mx-auto text-[15px]">{body}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return <div className="card px-4 py-3"><div className="text-sm text-muted">{label}</div><div className="text-2xl font-display font-bold tabular mt-0.5">{value}</div>{sub && <div className="text-xs text-muted mt-0.5">{sub}</div>}</div>;
}

export function Notice({ tone = 'blue', title, children }: { tone?: 'blue' | 'amber' | 'red' | 'green'; title?: string; children: ReactNode }) {
  const t = { blue: 'bg-cobalt-tint border-cobalt/20 text-cobalt-dark', amber: 'bg-warn-tint border-warn/30 text-warn', red: 'bg-danger-tint border-danger/30 text-danger', green: 'bg-success-tint border-success/30 text-success' }[tone];
  return <div className={cx('rounded-[10px] border px-4 py-3 text-sm', t)}>{title && <p className="font-semibold">{title}</p>}<div className={title ? 'mt-0.5' : ''}>{children}</div></div>;
}

export function DevPaymentNotice() {
  return <Notice tone="amber" title="Development payments">No real payment processor is connected. Checkout uses the development adapter: orders are marked paid but no card is charged and no money moves.</Notice>;
}

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden className="foil w-7 h-9 rounded-[6px] rotate-[-8deg] shadow-sm ring-1 ring-black/10 grid place-items-center"><span className="w-3.5 h-5 rounded-[3px] bg-white/70" /></span>
      <span className={cx('font-display text-xl font-extrabold tracking-tight', dark ? 'text-white' : 'text-ink')}>Cardichu</span>
    </span>
  );
}
