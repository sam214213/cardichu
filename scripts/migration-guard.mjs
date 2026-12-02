#!/usr/bin/env node
// Migration safety checks. Plain Node (no build step), so CI and the production server can both run it.
//
//   node scripts/migration-guard.mjs --static    CI: journal/file consistency, and every destructive statement
//                                                 must be acknowledged in its file with
//                                                 `-- migration-guard: allow-destructive`
//   node scripts/migration-guard.mjs --pending   Deploy: connects to DATABASE_URL, finds the migrations that
//                                                 `npm run db:migrate` is about to apply (same rule as Drizzle's
//                                                 migrator) and refuses destructive ones unless
//                                                 ALLOW_DESTRUCTIVE_MIGRATIONS=1 (set only by a manual deploy).
//
// Exit codes: 0 ok, 1 invalid migrations or connection error, 2 destructive migration blocked.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const mode = args.includes('--pending') ? 'pending' : 'static';
const dirArg = args.indexOf('--dir');
const DIR = path.resolve(dirArg >= 0 ? args[dirArg + 1] : 'drizzle');
const ALLOW_MARKER = /--\s*migration-guard:\s*allow-destructive/i;

// Statements that lose data, or that break the release still running while the deploy migrates.
const DESTRUCTIVE = [
  [/\bDROP\s+(TABLE|SCHEMA|DATABASE|MATERIALIZED\s+VIEW|VIEW|TYPE|SEQUENCE)\b/i, 'drops a table, schema, view, type or sequence'],
  [/\bDROP\s+COLUMN\b/i, 'drops a column'],
  [/\bTRUNCATE\b/i, 'truncates a table'],
  [/\bDELETE\s+FROM\b/i, 'deletes rows'],
  [/\bALTER\s+COLUMN\s+("[^"]+"|\w+)\s+(SET\s+DATA\s+)?TYPE\b/i, 'changes a column type'],
  [/\bRENAME\s+(COLUMN\b|TO\b)/i, 'renames a table or column (the running release still uses the old name)'],
];

const fail = (msg, code = 1) => { console.error(`migration-guard: ${msg}`); process.exit(code); };

function loadMigrations() {
  const journalPath = path.join(DIR, 'meta', '_journal.json');
  if (!existsSync(journalPath)) fail(`no journal at ${journalPath}`);
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
  const entries = journal.entries ?? [];
  const problems = [];
  entries.forEach((e, i) => {
    if (e.idx !== i) problems.push(`journal entry ${e.tag} has idx ${e.idx}, expected ${i}`);
    if (i > 0 && !(e.when > entries[i - 1].when)) {
      // Drizzle applies a migration only if its `when` is newer than the last applied one, so an older timestamp
      // (typical after merging two branches) would be skipped silently in every existing database.
      problems.push(`journal entry ${e.tag} is not newer than ${entries[i - 1].tag}; it would be skipped on existing databases`);
    }
    if (!existsSync(path.join(DIR, `${e.tag}.sql`))) problems.push(`journal entry ${e.tag} has no ${e.tag}.sql`);
  });
  const tags = new Set(entries.map((e) => e.tag));
  for (const f of readdirSync(DIR).filter((f) => f.endsWith('.sql'))) {
    if (!tags.has(f.replace(/\.sql$/, ''))) problems.push(`${f} is not in meta/_journal.json, so it would never run`);
  }
  if (problems.length) fail(`invalid migrations:\n  - ${problems.join('\n  - ')}`);
  return entries.map((e) => {
    const sql = readFileSync(path.join(DIR, `${e.tag}.sql`), 'utf8');
    return { tag: e.tag, when: e.when, sql, hash: createHash('sha256').update(sql).digest('hex') };
  });
}

function destructiveStatements(sql) {
  const code = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  const found = [];
  for (const stmt of code.split(';')) {
    for (const [re, why] of DESTRUCTIVE) {
      if (re.test(stmt)) found.push(`${why}: ${stmt.replace(/\s+/g, ' ').trim().slice(0, 160)}`);
    }
  }
  return found;
}

const migrations = loadMigrations();

if (mode === 'static') {
  let unacknowledged = 0;
  for (const m of migrations) {
    const found = destructiveStatements(m.sql);
    if (!found.length) continue;
    const acknowledged = ALLOW_MARKER.test(m.sql);
    if (!acknowledged) unacknowledged++;
    console.log(`${m.tag}: ${found.length} destructive statement(s)${acknowledged ? ' (acknowledged)' : ''}`);
    found.forEach((f) => console.log(`    ${f}`));
  }
  if (unacknowledged) {
    fail(`${unacknowledged} migration(s) contain destructive statements without "-- migration-guard: allow-destructive".\n` +
      'Prefer expand/contract (add the new column, backfill, drop the old one in a later release). If the change is ' +
      'intended, add the marker; production still needs a manual deploy with allow_destructive_migrations.', 2);
  }
  console.log(`migration-guard: ${migrations.length} migration(s) checked, journal consistent, no unacknowledged destructive statements`);
  process.exit(0);
}

// --pending
if (!process.env.DATABASE_URL) fail('DATABASE_URL is not set');
const { default: pg } = await import('pg');
const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10_000 });
let applied = [];
try {
  await client.connect();
  const { rows: [{ present }] } = await client.query(
    "select exists (select 1 from information_schema.tables where table_schema = 'drizzle' and table_name = '__drizzle_migrations') as present");
  if (present) applied = (await client.query('select hash, created_at from drizzle.__drizzle_migrations order by created_at')).rows;
} catch (e) {
  fail(`could not read applied migrations: ${e.message}`);
} finally {
  await client.end().catch(() => undefined);
}

const last = applied.length ? Math.max(...applied.map((r) => Number(r.created_at))) : null;
const appliedHashes = new Set(applied.map((r) => r.hash));
for (const m of migrations.filter((x) => last !== null && x.when <= last)) {
  if (!appliedHashes.has(m.hash)) console.warn(`migration-guard: warning: ${m.tag}.sql changed after it was applied (hash differs)`);
}
const pending = migrations.filter((m) => last === null || m.when > last);
if (!pending.length) { console.log('migration-guard: database is up to date, no pending migrations'); process.exit(0); }

console.log(`migration-guard: ${pending.length} pending migration(s): ${pending.map((m) => m.tag).join(', ')}`);
const blocked = pending.map((m) => ({ m, found: destructiveStatements(m.sql) })).filter((x) => x.found.length);
if (blocked.length) {
  blocked.forEach(({ m, found }) => { console.log(`  ${m.tag}:`); found.forEach((f) => console.log(`    ${f}`)); });
  if (process.env.ALLOW_DESTRUCTIVE_MIGRATIONS !== '1') {
    fail('refusing to apply destructive migrations automatically. Back up the database, then run a manual deploy ' +
      'with allow_destructive_migrations=true (sets ALLOW_DESTRUCTIVE_MIGRATIONS=1).', 2);
  }
  console.log('migration-guard: ALLOW_DESTRUCTIVE_MIGRATIONS=1, continuing');
}
process.exit(0);
