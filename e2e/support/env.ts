// Shared settings for the Playwright suite. The suite always runs against a disposable database that it resets,
// migrates and seeds itself; it never points at a deployed environment.
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100);
export const BASE_URL = `http://localhost:${E2E_PORT}`;
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? 'postgres://cardichu:cardichu@localhost:5432/cardichu_e2e';

/** Password of every account created by scripts/seed.ts (sample development data, documented in the README). */
export const SAMPLE_PASSWORD = 'cardichu-dev-pass';
export const ACCOUNTS = {
  admin: 'admin@cardichu.dev',
  door: 'door@cardichu.dev',
  vendor1: 'vendor1@cardichu.dev',
  vendor2: 'vendor2@cardichu.dev',
} as const;
export type Role = keyof typeof ACCOUNTS;
export const storageStatePath = (role: Role) => `e2e/.auth/${role}.json`;

/** The suite drops and recreates the schema, so only a database named *_e2e or *_test is ever accepted. */
export function assertDisposableDatabase(url: string) {
  const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  if (!/(_e2e|_test)$/.test(name)) {
    throw new Error(`Refusing to run E2E tests against database "${name}": its name must end in _e2e or _test.`);
  }
}
