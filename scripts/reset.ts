import { Pool } from 'pg';
async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to reset a production database');
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query('drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;');
  await pool.end();
  console.log('Database reset');
}
main().catch((e) => { console.error(e); process.exit(1); });
