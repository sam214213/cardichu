// Shared settings for the Playwright suite.
//
// Local mode (default): the suite resets, migrates and seeds a disposable database itself and runs `next start`.
// Remote mode (E2E_BASE_URL set): the suite runs against an already deployed *test* environment, e.g. staging.
//   Nothing is reset. Tests create their own uniquely named accounts, shows and bookings there, read the database
//   (E2E_DATABASE_URL, usually through an SSH tunnel) to prove what the UI saved, and sign in to the seeded sample
//   accounts with E2E_SAMPLE_PASSWORD. Production is refused: only hosts labelled staging/test/qa/dev are accepted.
export const REMOTE_BASE_URL = process.env.E2E_BASE_URL?.replace(/\/+$/, '') || undefined;
export const TARGET_ENV: 'local' | 'staging' = REMOTE_BASE_URL ? 'staging' : 'local';
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100);
export const BASE_URL = REMOTE_BASE_URL ?? `http://localhost:${E2E_PORT}`;
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgres://cardichu:cardichu@localhost:5432/cardichu_e2e';

/** Password of every account created by scripts/seed.ts: the README's development password, or staging's own. */
export const SAMPLE_PASSWORD = process.env.E2E_SAMPLE_PASSWORD || 'cardichu-dev-pass';
export const ACCOUNTS = {
  admin: 'admin@cardichu.dev',
  door: 'door@cardichu.dev',
  vendor1: 'vendor1@cardichu.dev',
  vendor2: 'vendor2@cardichu.dev',
} as const;
export type Role = keyof typeof ACCOUNTS;
export const storageStatePath = (role: Role) => `e2e/.auth/${role}.json`;

/**
 * Local runs drop and recreate the schema, so only a database named *_e2e or *_test is accepted. Remote runs never
 * reset anything, and may also use a *_staging database; a production database name is always refused.
 */
export function assertDisposableDatabase(url: string, remote = !!REMOTE_BASE_URL) {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  const allowed = remote ? /(_e2e|_test|_staging)$/ : /(_e2e|_test)$/;
  if (!allowed.test(name)) {
    throw new Error(`Refusing to run E2E tests against database "${name}": its name must end in ${remote ? '_e2e, _test or _staging' : '_e2e or _test'}.`);
  }
}

/** The suite signs up accounts and books tables, so a deployed target must be clearly a test environment. */
export function assertTestEnvironment(baseUrl: string) {
  const host = new URL(baseUrl).hostname;
  if (!/(^|[.-])(staging|test|qa|dev)([.-]|$)/.test(host)) {
    throw new Error(`Refusing to run the E2E suite against ${host}: it creates accounts and bookings, so only staging/test/qa/dev hosts are allowed.`);
  }
}
