import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema';

export type DB = NodePgDatabase<typeof schema>;
// Transaction handle type (same query API as DB)
export type Tx = Parameters<Parameters<DB['transaction']>[0]>[0];
export type Executor = DB | Tx;

const g = globalThis as unknown as { __cdcPool?: Pool; __cdcDb?: DB };

export function getPool(): Pool {
  if (!g.__cdcPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set. Copy .env.example to .env.');
    g.__cdcPool = new Pool({ connectionString: url, max: 10 });
  }
  return g.__cdcPool;
}

export const db: DB = new Proxy({} as DB, {
  get(_t, prop) {
    if (!g.__cdcDb) g.__cdcDb = drizzle(getPool(), { schema });
    return Reflect.get(g.__cdcDb, prop);
  },
});

export { schema };
