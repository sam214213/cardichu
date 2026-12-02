// Playwright webServer command: prepares the disposable E2E database, then starts the production server.
//   1. refuses any database whose name doesn't end in _e2e or _test (it is wiped below)
//   2. creates the database if needed, drops and recreates its schema, applies drizzle/ migrations
//   3. loads the sample data (scripts/seed.ts) the tests rely on
//   4. runs `next start` on $PORT using the existing production build (.next)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const url = process.env.DATABASE_URL;
const port = process.env.PORT ?? '3100';
if (!url) throw new Error('DATABASE_URL is not set');
const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
if (!/(_e2e|_test)$/.test(dbName)) throw new Error(`Refusing to reset database "${dbName}": E2E databases must end in _e2e or _test.`);
if (!existsSync('.next/BUILD_ID')) throw new Error('No production build found. Run `npm run build` before `npm run test:e2e`.');

const maintenance = new URL(url);
maintenance.pathname = '/postgres';
const admin = new pg.Client({ connectionString: maintenance.toString() });
await admin.connect();
const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [dbName]);
if (!rowCount) await admin.query(`create database "${dbName.replace(/"/g, '""')}"`);
await admin.end();

const pool = new pg.Pool({ connectionString: url });
await pool.query('drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;');
await migrate(drizzle(pool), { migrationsFolder: './drizzle' });
await pool.end();
console.log(`[e2e] database ${dbName} reset and migrated`);

const seed = spawnSync('npx', ['tsx', 'scripts/seed.ts'], { stdio: 'inherit', env: process.env });
if (seed.status !== 0) process.exit(seed.status ?? 1);

const server = spawn('npx', ['next', 'start', '-p', port], { stdio: 'inherit', env: { ...process.env, NODE_ENV: 'production' } });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
server.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
