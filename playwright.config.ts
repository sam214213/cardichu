import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { BASE_URL, E2E_DATABASE_URL, E2E_PORT, assertDisposableDatabase } from './e2e/support/env';

// End-to-end tests against the production build (`npm run build` first). The webServer resets, migrates and seeds
// a disposable database (default cardichu_e2e) and then runs `next start`. Override with E2E_DATABASE_URL / E2E_PORT.
assertDisposableDatabase(E2E_DATABASE_URL);
// One APP_SECRET per run, shared by the server, the seed script and the test workers (they inherit process.env).
process.env.E2E_APP_SECRET ??= randomBytes(32).toString('hex');
const CI = !!process.env.CI;

export default defineConfig({
  testDir: './e2e',
  outputDir: './test-results/artifacts',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  forbidOnly: CI,
  retries: CI ? 1 : 0, // a retry that passes is reported as "flaky", never silently as passed
  workers: 2,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['junit', { outputFile: 'test-results/junit.xml' }],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      name: 'desktop-chromium',
      testMatch: /tests\/(?!mobile\.spec).*\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 900 } },
    },
    {
      name: 'mobile-chromium',
      testMatch: /tests\/mobile\.spec\.ts/,
      dependencies: ['setup'],
      use: { ...devices['Pixel 7'] },
    },
  ],
  webServer: {
    command: 'node e2e/support/start-server.mjs',
    url: `${BASE_URL}/api/v1/health`,
    timeout: 180_000,
    reuseExistingServer: false, // every run starts from a freshly seeded database
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      DATABASE_URL: E2E_DATABASE_URL,
      APP_SECRET: process.env.E2E_APP_SECRET,
      APP_URL: BASE_URL,
      PORT: String(E2E_PORT),
      STAFF_REQUIRE_2FA: 'false',
      PAYMENT_PROVIDER: 'dev',
      EMAIL_PROVIDER: 'dev-outbox',
      STORAGE_DIR: 'e2e/.data/uploads',
      NEXT_TELEMETRY_DISABLED: '1',
    },
  },
});
