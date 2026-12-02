# `cardichu` database — final execution plan

**Status: awaiting approval. Nothing in the `cardichu` database has been changed.**
Prepared 2026-11-13. This builds on `docs/db-reconciliation-plan.md` (the schema comparison and conflicts).

## Facts this plan relies on (checked read-only on 2026-11-13)

| | |
|---|---|
| Server | PostgreSQL 18.6 on Ubuntu, reached via `ssh -L 5433:127.0.0.1:5432 ubuntu@<db-host>` (an EC2 host) |
| Databases on server | `postgres`; `cardichu` (owner `cardichu_app`); **`cardichu_dev` (owner `cardichu`)** |
| Login roles | `postgres` (superuser), `cardichu`, `cardichu_app` |
| `cardichu_app` rights | Not a superuser, **cannot create databases or roles**. Can read/insert/update/delete all 39 `public` tables, and can create objects in the database. |
| Owner of the 39 `public` tables | **`postgres`**, not `cardichu_app`. So moving the tables (step 3) must run as `postgres`. |
| Backup | `backups/cardichu-20261113-145846.sql`, SHA-256 `f42f6d0d…9f25787`, 44 rows |

## Dependency check: does anything else use the `public` tables?

| Check | Result |
|---|---|
| Other open connections to the server | **None** at the time of checking |
| Roles granted access to the tables | Only `cardichu_app` (plus the owner `postgres`) |
| Writes since the server last started (2026-11-12 06:34 UTC) | 44 inserts (the demo rows), **0 updates, 0 deletes** |
| Views, functions, triggers or foreign tables depending on them | None |
| Replication, publications, subscriptions, foreign servers | None |
| Local config files on this Mac pointing at port 5433 or `cardichu` (outside this project) | None found in Downloads, Documents, Desktop |

**What this can't rule out** (only someone with access to the EC2 host can check):
- an app on the server that connects only occasionally, for example a cron job, using the `postgres` or `cardichu` role;
- a deployed environment (staging/production) whose config points at this database.

**Conclusion:** nothing found depends on the tables, and the data has never changed since it was inserted. That points to a one-off demo load. Please confirm the two items above.

**`cardichu_dev` (checked 2026-11-13, read-only): not usable by this project.** It belongs to a different app: a document/visual generation tool with 15 tables, such as `projects`, `documents`, `visuals` and `generation_requests`. It has its own Drizzle migration applied, and `users` and `sessions` tables whose names clash with this project's. None of this project's 39 tables are present. Its tables appear empty (Postgres statistics show 0 live rows), but `cardichu_app` has no read access to confirm that directly. Using it would mean dropping that app's tables, which is out of scope. The only references to `cardichu_dev` on this Mac are this project's own placeholder defaults (`.env.example`, `README.md`, `drizzle.config.ts`). The real `.env` points at `cardichu`. This plan doesn't touch `cardichu_dev`.

## Execution plan

Each step has its own approval point. If any check fails, I stop and report before going further.

### Step 1 — Create a temporary restore database *(you, as `postgres`)*

`cardichu_app` can't create databases, so an admin needs to run this on the server:

```sql
CREATE DATABASE cardichu_restore_test OWNER cardichu_app;
```

### Step 2 — Verify the backup *(me; touches only `cardichu_restore_test`)*

1. Check the backup file's SHA-256 still matches.
2. Restore the file into `cardichu_restore_test` in one transaction. The connection string used points explicitly at `cardichu_restore_test` and the script refuses to run if the target database is `cardichu`.
3. Compare restored against the original, read-only on the original:
   - schemas, table names, column names, types, NOT NULL rules and defaults;
   - every primary key, unique and foreign key constraint, and every index;
   - row counts per table (expect 44 in total);
   - a checksum of every table's full contents (`md5` of the rows sorted by primary key) — must match exactly.
4. Report the result. **Pass** = every item matches.
5. Clean-up (you, later): `DROP DATABASE cardichu_restore_test;` — or keep it as a second copy.

**Limitation:** the restored tables will be owned by `cardichu_app`, not `postgres`. Ownership is the only expected difference.

### Step 3 — Move the existing tables to a `legacy` schema *(you, as `postgres`; ~1 second)*

Runs as a single transaction, so it either all happens or none of it does. Rows, constraints and indexes move with the tables, unchanged; **all 44 rows stay as they are.**

```sql
BEGIN;
CREATE SCHEMA legacy AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA legacy TO cardichu_app;
DO $$ DECLARE t text; BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I SET SCHEMA legacy', t);
  END LOOP;
END $$;
-- Make the archive read-only for the app
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA legacy FROM cardichu_app;
GRANT SELECT ON ALL TABLES IN SCHEMA legacy TO cardichu_app;
COMMIT;
```

**Checks after:** `public` has 0 tables; `legacy` has 39 tables and 44 rows; per-table checksums match step 2.
**Undo:** the same loop with `ALTER TABLE legacy.%I SET SCHEMA public`, then re-grant `INSERT, UPDATE, DELETE`.

The `drizzle` schema (containing an empty `__drizzle_migrations` table) stays where it is; the app's migration uses it.

### Step 4 — Apply this project's migration *(me, as `cardichu_app`)*

1. `npm run db:migrate` — creates the project's 39 tables in `public` and records `0000_init` in `drizzle.__drizzle_migrations`. Creates only new objects.
2. **Checks:** 39 tables in `public` that match `drizzle/0000_init.sql` column for column; 1 row in `drizzle.__drizzle_migrations`; `legacy` still has 44 rows with unchanged checksums.
3. **Undo:** drop the 39 new `public` tables and delete the one row from `drizzle.__drizzle_migrations`. `legacy` isn't touched.

### Step 5 — Load this project's sample data *(me, as `cardichu_app`)*

1. `npm run db:seed` — inserts sample staff, vendors, events, floor plans and bookings into the **new** `public` tables only. It skips itself if `admin@cardichu.dev` already exists.
2. **Never run `npm run db:reset`** against this database: it drops everything.
3. **Checks:** the sample logins exist; `legacy` still has 44 rows with unchanged checksums.

### Step 6 — Start the app and smoke-test *(me)*

1. Restart the dev server so it reads the database fresh.
2. Load the home page, staff login (`admin@cardichu.dev`), vendor login (`vendor1@cardichu.dev`), and a floor plan, and check the server log has no errors.

### Not in this plan

- **Copying the 44 demo rows into the new tables.** They stay intact in `legacy`, readable but not used by the app. A reviewed import script can be a separate decision later (mapping in `docs/db-reconciliation-plan.md` §5).
- Deleting `legacy`, `cardichu_restore_test` or `cardichu_dev`.

## What I need from you

1. **Confirm** nothing on the EC2 host or in any deployed environment uses the `cardichu` `public` tables.
2. **Is `cardichu_dev` relevant?** It may already have been made for this app; if so, using it would avoid moving any tables.
3. **Run step 1** (create `cardichu_restore_test`), then tell me to run step 2.
4. After step 2 passes, **approve steps 3–6.** Step 3 has to be run by you (or someone with the `postgres` login), because only the table owner can move the tables.

## Step 2 result — backup verified (2026-11-13)

- Backup SHA-256 unchanged (`f42f6d0d…9f25787`). Restored into the empty `cardichu_restore_test` in one transaction with no errors.
- Restored copy vs original `cardichu` (read-only on both): **every check matches.** That covers 2 schemas, 40 tables (39 in `public` plus `drizzle.__drizzle_migrations`), 374 columns, 247 constraints, 82 indexes, extensions and sequences, **44 rows**, and an MD5 of every table's full contents.
- The only difference is the expected one: the original's 39 `public` tables are owned by `postgres`, while the restored ones are owned by `cardichu_app`.
- Full output: `backups/verify-20261113.txt`. `cardichu_restore_test` is left in place as a second copy.

## Step 3 result — tables moved to `legacy` and verified (2026-11-13)

- Run by the user as `postgres`: `legacy_tables = 39`, `public_tables = 0`, COMMIT.
- `cardichu.legacy` vs the verified backup (restored in `cardichu_restore_test`), read-only: **every check matches.** That covers 39 tables, 371 columns, 244 constraints, 81 indexes, **44 rows**, and an MD5 of every table's full contents. Schema-name prefixes were ignored when comparing.
- `legacy` is owned by `postgres`. `cardichu_app` has SELECT only (no INSERT/UPDATE/DELETE) on all 39 tables.
- `public` is empty and `cardichu_app` can create in it. `drizzle.__drizzle_migrations` exists with 0 rows. The database is ready for step 4.
- Full output: `backups/verify-step3-20261113.txt`.

## Step 4 result — application migration applied and verified (2026-11-13)

- `npm run db:migrate` as `cardichu_app`: "Migrations applied".
- New `public` schema vs `drizzle/0000_init.sql`: all 39 tables present with exact column match, all 27 named indexes (including the `reservations_one_live_per_table` double-sale guard) and all 65 constraints present. Tables are owned by `cardichu_app` and empty. `drizzle.__drizzle_migrations` has 1 row.
- `legacy` re-checked afterwards: still 39 tables and 44 rows, with every structure check and table checksum matching the backup. The app still has SELECT only.
- Output: `backups/verify-step4-20261113.txt`.

## Step 5 result — sample data loaded (2026-11-13)

- `npm run db:seed`: "Sample data ready". 428 rows in `public`: 8 roles, 19 permissions, 13 users (5 staff, 8 vendor), 6 vendors, 3 events, 4 floor plans, 222 event tables, 10 reservations, 9 orders and 10 passes.
- `legacy` re-checked: 39 tables and 44 rows, every checksum still matching the backup (`backups/verify-step5-legacy-20261113.txt`).
- Staff sign-in as `admin@cardichu.dev` works and opens the admin console.
- Open item: a half-created vendor account (a personal test account, from the signup that failed before the roles existed) is still in `public.users` with no role and no vendor membership.
