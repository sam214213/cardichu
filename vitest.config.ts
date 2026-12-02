import { defineConfig } from 'vitest/config';
import path from 'node:path';
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['tests/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 20000,
    env: {
      DATABASE_URL: 'postgres://cardichu:cardichu@localhost:5432/cardichu_test',
      APP_SECRET: 'test-secret-test-secret-test-secret-0123',
      APP_URL: 'http://localhost:3000',
    },
  },
});
