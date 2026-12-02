# `cardichu` database reconciliation plan

**Status: proposal only. Nothing in the database has been changed.**
Prepared 2026-11-13. Target: `cardichu` at `127.0.0.1:5433` (an SSH tunnel to a remote server), user `cardichu_app`.

## 1. Backup (done)

| | |
|---|---|
| File | `backups/cardichu-20261113-145846.sql` (63 KB, permissions `600`, `backups/` added to `.gitignore`) |
| SHA-256 | `f42f6d0d34ecda59a1d82734af5bc6fade20f6d4558153bdd97b0479a9f25787` |
| Method | One read-only `REPEATABLE READ` snapshot, so all tables are consistent with each other. `pg_dump` isn't installed, so a Node script rebuilt the schema from the Postgres catalog. |
| Contains | Both schemas (`public`, `drizzle`), all 40 tables and their columns, types, defaults and NOT NULL rules, all 44 rows, every primary key, unique and foreign key constraint, and the indexes. There were no views, functions, triggers, enums or sequences to capture. |
| Restore | Into an **empty** database: `psql -v ON_ERROR_STOP=1 -f backups/cardichu-20261113-145846.sql`. The whole file runs as one transaction. |

**Caveat:** the backup has **not been test-restored**, because that needs a second, empty database. If you want a second safety net, also take a `pg_dump -Fc` on the server itself.

## 2. What's in the database now

- **Schema `public`:** 39 tables. Their names match this project exactly, but they come from a different data model. **0 of 39 tables match** the columns this project expects.
- **Schema `drizzle`:** an empty `__drizzle_migrations` table. This project's migration has never been applied.
- **Data:** 44 rows in total, 1–2 per table. Everything looks like a hand-made demo:
  - every row was created at `2026-11-13 03:35:29 UTC`, with placeholder ids such as `11111111-…`;
  - emails end in `@cardichu.demo` and file URLs point at `example.com`;
  - both users have **no password hash**, so nobody can log in with them.

  The data describes one AUD event, "Melbourne Summer Night", with one vendor ("Melbourne Events Co"), one venue, one table (`VIP-01`), one paid order (A$165), a reservation, a pass, a check-in, a refund, a transfer, a promo code (`WELCOME10`) and so on.

## 3. Schema conflicts

### 3.1 Data-model differences (not just renamed columns)

| Area | Existing database | This project | Impact |
|---|---|---|---|
| Money | `numeric` dollars plus a `currency` column (AUD) | `integer` cents, no currency column | All amounts must be converted; currency is lost unless stored elsewhere |
| Who books | Reservations, orders, holds, waitlist and passes belong to a **user** (`user_id`) | They belong to a **vendor** (`vendor_id`) | Ownership has to be remapped through `vendor_members` |
| Roles and permissions | uuid `id` primary keys, and links by `role_id`/`permission_id` | text `key` primary keys (`super_admin`, `events.manage` …) | Primary keys change; the link tables have to be rebuilt |
| Sessions | `id uuid` plus `session_token_hash` | `id text` (the token hash *is* the id) plus `scope` | Old sessions can't be carried over; users just sign in again |
| Users | `first_name`/`last_name`, unique `email` | `name`, `kind` (staff/vendor), unique (`email`, `kind`) | Names are joined; `kind` has to be chosen per user |
| Event tables | `name`, `table_number`, `capacity`, `price`, `position_x/y` | `unit_key`, `label`, `tier_key`, `width_ft`, `depth_ft`, `chairs` | Sizes in feet don't exist yet, so defaults are needed |
| Floor plans | `width`/`height` (unknown unit) plus free-form `layout_data` | `width_ft`/`length_ft` plus a strictly checked `document` JSON | The layout has to be redrawn or converted by hand |
| Tiers | One `price`, with sale start/end dates | `key`, `color`, early/regular/late prices in cents | The price becomes the regular price |
| Transfers | Moving a reservation **to another user** (with a token) | Moving a reservation **to another table or event** (with a price difference) | Different features; the existing row has no equivalent |
| Events | `title`, `start_at`, `end_at`, `vendor_id` | `name`, `starts_at`, `ends_at`, `city`, `state`, many policy fields | Most fields map; city and state come from the venue address |

### 3.2 Hard blockers if the two models shared tables in place

- The project's **`0000_init.sql` runs `CREATE TABLE` without `IF NOT EXISTS`**, so it stops at the first table ("announcements already exists").
- **`NOT NULL` columns with no default** would have to be backfilled before they could be added, for example `users.name`, `users.kind`, `orders.vendor_id`, `reservations.order_id` and `checkins.reservation_id`.
- **Clashing unique rules.** Existing data would block the new rule `reservations_one_live_per_table`, and the new `users (email, kind)` rule conflicts with the existing unique `email`.
- **Foreign keys point in different directions.** For example, existing `orders.reservation_id → reservations`, but in the project it's `reservations.order_id → orders`.

Changing the 39 tables in place would mean a hand-written migration of about 400 statements. Afterwards, Drizzle would also need to be told by hand that `0000_init` is already applied. **I don't recommend it.**

### 3.3 Other clients

Something else created these tables. If **another app or service** still uses the `cardichu` database, any plan that moves or changes `public` tables will break it. **Please confirm whether anything else uses it.**

## 4. Recommended plan: move the existing tables aside, build fresh, copy the data across

Everything stays in the `cardichu` database, and no row is deleted.

| Step | Action | Changes existing objects? | Undo |
|---|---|---|---|
| 0 | Confirm no other client uses `cardichu`. Optionally take a server-side `pg_dump`. | No | — |
| 1 | `CREATE SCHEMA legacy;`, then `ALTER TABLE public.<t> SET SCHEMA legacy;` for all 39 tables, in **one transaction**. Rows, constraints and indexes move with each table unchanged. Needs `CREATE` on the database, which you've already granted. | **Yes:** moves tables, no data change | `ALTER TABLE legacy.<t> SET SCHEMA public;` |
| 2 | `npm run db:migrate`. This creates this project's 39 tables in the now-empty `public` schema and records the migration in `drizzle.__drizzle_migrations`. | No (new objects only) | Drop the new tables |
| 3 | Run a reviewed copy script, `scripts/import-legacy.ts` (to be written after approval), that **reads `legacy.*` and inserts into `public.*`** in one transaction. Mapping is in §5. Has a dry-run mode that prints what would be inserted. | No (reads `legacy` only) | Roll back, or empty the new tables |
| 4 | Decide whether to also run `npm run db:seed` (sample data with logins). The seed only adds rows, and skips itself if `admin@cardichu.dev` already exists, so it can run before or after the import. **Never run `npm run db:reset` against this database:** it drops everything. | Only the new tables | — |
| 5 | Restart the dev server, then sign-in and smoke-test. | No | — |
| 6 | Keep `legacy` as a read-only archive until you approve removing it. | No | — |

### Why this plan

- Nothing is lost: the original 44 rows stay as they are in `legacy`, and there's also the backup file.
- The project's migration runs exactly as written, so later migrations keep working normally.
- It can be undone in seconds by moving the tables back.

### Alternative: give the app its own schema and leave `public` alone

If another client must keep using `public`, the app could live in a new schema (for example `app`) in the same database. That needs code changes:
- `0000_init.sql` names `"public"` 65 times, so it would have to be edited, and the change carried into future migrations;
- the database connection would have to set `search_path`.

It's less standard and easier to break, so I'd only use it if step 0 shows something else depends on `public`.

## 5. How existing data would map (step 3)

| Legacy | → Project | Notes / data that would be **lost or need a decision** |
|---|---|---|
| `users` (2) | `users` | `name = first_name + ' ' + last_name`. **`kind` needs a decision:** admin → `staff`, john → `vendor`? `phone` and `avatar_url` aren't stored (they stay in `legacy`). No password hash exists, so each user needs a password reset to sign in. |
| `roles`/`permissions`/`role_permissions`/`user_roles` (2 each) | Project's built-in roles | Existing `admin` → `super_admin`, `customer` → none (vendors don't use staff roles). The two custom permissions are replaced by the project's permission set. |
| `vendors` (1) | `vendors` | `name → business_name`, `email → contact_email`, `description → bio`. `logo_url` is an external URL; the project expects an uploaded file key, so it's dropped. |
| `vendor_members` (1) | `vendor_members` | `email` is filled from the user. |
| `venues` (1) | `venues` | City and state are taken from the `address` JSON. `capacity` and `amenities` aren't stored. |
| `events` (1) | `events` | `title → name`, `start_at/end_at → starts_at/ends_at`, `is_published → status`. AUD and Melbourne timezone kept. |
| `event_tiers` (1) | `event_tiers` | `key = 'vip'`, `price_regular_cents = 15000`. Quantity and sale dates aren't stored. |
| `event_tables` (1) | `event_tables` | `unit_key/label = 'VIP-01'`, `chairs = capacity (6)`, `price_override_cents = 50000`. **Size in feet needs a decision** (suggest 6 × 2.5 ft). |
| `floor_plans` (1), `floor_plan_versions` (1) | `floor_plans` | Converted to a minimal valid document with one table at (100, 100). **Room size in feet needs a decision.** The old version row isn't imported (there's nothing meaningful to convert). |
| `orders` (1), `order_items` (1) | `orders`, `order_items` | Dollars → cents. `vendor_id` comes from the user's vendor membership. **John isn't a member of any vendor**, so this order has no valid owner. Suggest importing it under "Melbourne Events Co" or skipping it. |
| `reservations` (1), `passes` (1), `checkins` (1) | Same names | Depend on the order decision above. Old pass and QR codes won't scan in the new system; a new pass would be issued. |
| `refunds`, `credit_ledger`, `promo_codes`, `promo_redemptions`, `table_holds`, `waitlist_entries` (1 each) | Same names | Dollars → cents. Promo `WELCOME10` → 10% percentage code. The hold has already expired; suggest skipping it. |
| `transfers` (1) | — | **Different feature (handing a reservation to another user).** Not imported; stays in `legacy`. |
| `sessions` (1), `auth_tokens` (1) | — | Not imported; they're temporary and the formats are incompatible. |
| `email_outbox`, `email_blasts`, `announcements`, `automation_rules`, `automation_runs`, `audit_logs`, `settings`, `uploads`, `vendor_applications`, `vendor_documents`, `vendor_requests` (1 each) | Same names where it makes sense | Mostly direct field mapping. The automation rule's trigger/actions JSON has no equivalent in the project's model, so it's kept in `legacy` only. Uploads and documents point at `example.com` URLs, not real stored files. |

## 6. Decisions needed before anything changes

1. Does any **other app or service** use the `cardichu` database (§3.3)?
2. Approve **step 1** (move the 39 tables to a `legacy` schema), or choose the separate-schema alternative?
3. **Import the demo rows** (§5), or keep them only in `legacy` and start clean? They're demo data, so starting clean is reasonable.
4. **Load this project's sample data** (`npm run db:seed`, with working logins)?
5. If importing, which `kind` (staff or vendor) is each user, and should John's order go under "Melbourne Events Co" or be skipped?
