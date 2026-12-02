import { describe, expect, it } from 'vitest';
import { clientIpFrom } from '@/server/lib/util';
import { healthResponse } from '@/server/services/health';

const headers = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });

describe('client IP for rate limits', () => {
  it('prefers X-Real-IP (set by the proxy) over the client-controlled start of X-Forwarded-For', () => {
    expect(clientIpFrom(headers({ 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }))).toBe('203.0.113.9');
  });
  it('falls back to the first X-Forwarded-For entry, then to null', () => {
    expect(clientIpFrom(headers({ 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }))).toBe('198.51.100.7');
    expect(clientIpFrom(headers({}))).toBeNull();
  });
});

describe('health check', () => {
  it('reports database and config as healthy, uncached', async () => {
    const res = await healthResponse();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({ status: 'ok', checks: { database: { ok: true }, config: { ok: true } } });
  });

  it('returns 503 when APP_SECRET is unsafe', async () => {
    const saved = process.env.APP_SECRET;
    process.env.APP_SECRET = 'too-short';
    try {
      const res = await healthResponse();
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ status: 'degraded', checks: { config: { ok: false } } });
    } finally {
      process.env.APP_SECRET = saved;
    }
  });
});
