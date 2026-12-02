// Health report for load balancers, Docker HEALTHCHECK and the deploy pipeline.
// `revision` is the git commit the running build came from (REVISION file written by CI/deploy, or APP_REVISION),
// so a deploy can prove the new release is the one answering.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/server/db/client';

type Check = { ok: boolean; ms?: number; error?: string };

const startedAt = Date.now();
let revision: string | null | undefined;

export function currentRevision(): string | null {
  if (revision === undefined) {
    try { revision = readFileSync(path.join(process.cwd(), 'REVISION'), 'utf8').trim() || null; }
    catch { revision = process.env.APP_REVISION?.trim() || null; }
  }
  return revision;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

export async function healthResponse() {
  const checks: Record<string, Check> = {};
  const t0 = Date.now();
  try {
    await withTimeout(db.execute(sql`select 1`), 3000);
    checks.database = { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    // Details stay in the server log; the public response only says the check failed.
    console.error('[health] database check failed:', (e as Error).message);
    checks.database = { ok: false, ms: Date.now() - t0, error: 'unreachable' };
  }
  const secret = process.env.APP_SECRET;
  checks.config = secret && secret.length >= 32 ? { ok: true } : { ok: false, error: 'APP_SECRET is missing or shorter than 32 characters' };

  const ok = Object.values(checks).every((c) => c.ok);
  return NextResponse.json(
    { status: ok ? 'ok' : 'degraded', revision: currentRevision(), uptimeSeconds: Math.round((Date.now() - startedAt) / 1000), checks },
    { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
