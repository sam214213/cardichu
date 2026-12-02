export function slugify(s: string) {
  return s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'item';
}
export const shortId = () => Math.random().toString(36).slice(2, 8);
export function orderNumber() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `CDC-${s}`;
}
export const appUrl = (path = '') => `${(process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '')}${path}`;

/** Search engines may index this deployment only in production. APP_ENV=staging (or anything else) keeps them out. */
export const isIndexable = () => (process.env.APP_ENV || 'production') === 'production';

/**
 * Client IP for rate limits and audit entries. Prefers X-Real-IP, which the nginx config in deploy/ sets to the TCP
 * peer address (proxy_set_header replaces whatever the client sent, so it can't be spoofed). The left-most
 * X-Forwarded-For entry is client-controlled, because nginx appends to it, so it is only a fallback.
 */
export function clientIpFrom(h: { get(name: string): string | null }): string | null {
  const real = h.get('x-real-ip')?.trim();
  if (real) return real;
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || null;
}

/**
 * ILIKE patterns from user input. "%" and "_" are wildcards in LIKE, so a search for "%" used to match every row;
 * they (and the escape character itself) are escaped with a backslash, Postgres' default LIKE escape.
 */
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
export const containsPattern = (s: string) => `%${escapeLike(s)}%`;
export const prefixPattern = (s: string) => `${escapeLike(s)}%`;

/** Simple in-memory fixed-window rate limiter. Single-instance only: swap for Redis when scaling out. */
const buckets = new Map<string, { count: number; resetAt: number }>();
export function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt < now) { buckets.set(key, { count: 1, resetAt: now + windowMs }); return true; }
  b.count++;
  return b.count <= limit;
}
