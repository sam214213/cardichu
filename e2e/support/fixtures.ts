import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import pg from 'pg';
import { E2E_DATABASE_URL } from './env';

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  one<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T>;
}

/**
 * Collects uncaught page exceptions and console errors. Failed fetches ("Failed to load resource") are ignored
 * here because several tests provoke 4xx responses on purpose and assert them directly.
 */
export function watchConsole(page: Page, errors: string[] = []) {
  page.on('pageerror', (e) => errors.push(`uncaught exception: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console.error: ${m.text()}`);
  });
  return errors;
}

export const test = base.extend<{ consoleErrors: string[] }, { db: Db }>({
  // Direct database access, to prove that what the UI shows was really persisted.
  db: [async ({}, use) => {
    const pool = new pg.Pool({ connectionString: E2E_DATABASE_URL, max: 2 });
    await use({
      async query(text, params = []) { return (await pool.query(text, params)).rows; },
      async one(text, params = []) {
        const { rows } = await pool.query(text, params);
        if (rows.length !== 1) throw new Error(`Expected exactly 1 row, got ${rows.length}: ${text}`);
        return rows[0];
      },
    });
    await pool.end();
  }, { scope: 'worker' }],

  // Every test fails if the page threw or logged an error, unless it is annotated 'expected-console-errors'.
  consoleErrors: [async ({ page }, use, testInfo) => {
    const errors = watchConsole(page);
    await use(errors);
    if (!testInfo.annotations.some((a) => a.type === 'expected-console-errors')) {
      expect.soft(errors, 'browser console errors / uncaught exceptions').toEqual([]);
    }
  }, { auto: true }],
});

export { expect };

/** Calls the JSON API the way the mobile apps do (x-cardichu-client header instead of a browser Origin). */
export async function api<T = any>(ctx: APIRequestContext, method: string, path: string, body?: unknown) {
  const res = await ctx.fetch(`/api/v1/${path}`, { method, data: body, headers: { 'x-cardichu-client': '1' } });
  let json: any = null;
  try { json = await res.json(); } catch { /* not JSON */ }
  // `error` is only present on failed responses; tests read it after asserting the status.
  return { status: res.status(), body: json as { data: T; error: { code: string; message: string } }, headers: res.headers() };
}
