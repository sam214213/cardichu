// Price resolution shared by the vendor map (display) and checkout (authoritative, server side).

export type PricePhase = 'early' | 'regular' | 'late';

export interface TierPrice { key: string; name: string; color: string; priceEarlyCents: number | null; priceRegularCents: number; priceLateCents: number | null }

export function pricePhase(ev: { earlyBirdEndsAt: Date | string | null; lateStartsAt: Date | string | null }, now = new Date()): PricePhase {
  const t = now.getTime();
  if (ev.earlyBirdEndsAt && t < new Date(ev.earlyBirdEndsAt).getTime()) return 'early';
  if (ev.lateStartsAt && t >= new Date(ev.lateStartsAt).getTime()) return 'late';
  return 'regular';
}

export function resolveTablePrice(table: { priceOverrideCents: number | null }, tier: TierPrice | undefined, phase: PricePhase): { cents: number; source: 'override' | PricePhase } {
  if (table.priceOverrideCents != null) return { cents: table.priceOverrideCents, source: 'override' };
  if (!tier) return { cents: 0, source: 'regular' };
  if (phase === 'early' && tier.priceEarlyCents != null) return { cents: tier.priceEarlyCents, source: 'early' };
  if (phase === 'late' && tier.priceLateCents != null) return { cents: tier.priceLateCents, source: 'late' };
  return { cents: tier.priceRegularCents, source: 'regular' };
}

export interface RefundRule { daysBefore: number; percent: number }
export const DEFAULT_REFUND_RULES: RefundRule[] = [{ daysBefore: 30, percent: 100 }, { daysBefore: 14, percent: 50 }];

/** Cancellation policy: the first rule whose window we're still inside determines the refundable percent. */
export function suggestedRefundPercent(rules: RefundRule[], eventStart: Date, now = new Date()): number {
  const days = (eventStart.getTime() - now.getTime()) / 86_400_000;
  const sorted = [...rules].sort((a, b) => b.daysBefore - a.daysBefore);
  for (const r of sorted) if (days >= r.daysBefore) return r.percent;
  return 0;
}
