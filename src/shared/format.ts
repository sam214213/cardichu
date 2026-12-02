export const money = (cents: number | null | undefined, opts: { free?: boolean } = {}) =>
  cents == null ? '—' : cents === 0 && opts.free ? 'Free' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);

export function eventDateRange(start: Date | string, end: Date | string, tz = 'America/Chicago') {
  const s = new Date(start), e = new Date(end);
  const day = (d: Date) => new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz }).format(d);
  return day(s) === day(e) ? day(s) : `${day(s)} – ${day(e)}`;
}
export const dateTime = (d: Date | string | null | undefined, tz?: string) =>
  d ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(d)) : '—';
export const shortDate = (d: Date | string | null | undefined, tz?: string) =>
  d ? new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: tz }).format(new Date(d)) : '—';
export const timeOnly = (d: Date | string | null | undefined, tz?: string) =>
  d ? new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz }).format(new Date(d)) : '—';
export const dollarsToCents = (v: string | number) => Math.round(Number(v) * 100);
export const centsToDollars = (c: number | null | undefined) => (c == null ? '' : (c / 100).toFixed(2));
