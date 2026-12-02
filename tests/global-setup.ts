import { Pool } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
export default async function setup() {
  const url = 'postgres://cardichu:cardichu@localhost:5432/cardichu_test';
  const pool = new Pool({ connectionString: url });
  await pool.query('drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;');
  await migrate(drizzle(pool), { migrationsFolder: './drizzle' });
  await pool.end();
  // Roles and permissions are reference data, not migrations: seed them once so every test file can
  // create users regardless of run order.
  process.env.DATABASE_URL = url;
  const { ensureRoleCatalog } = await import('@/server/services/staff');
  await ensureRoleCatalog();
  const { getPool } = await import('@/server/db/client');
  await getPool().end();
}
