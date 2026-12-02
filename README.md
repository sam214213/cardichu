# Cardichu — floor plan & vendor platform

Web platform for Cardichu trading card shows. Staff design and price show floors, vendors book tables on the live map and get QR passes, and door staff check vendors in. It is built API-first so iOS and Android apps can reuse the same backend (see `docs/API.md`, 120+ endpoints).

**Status in one line:** Phases 0–2 of the PDF roadmap are working end to end. Most of Phase 3 is working too. Phases 4–5 (marketing kits, wayfinding, wallet passes, guest tickets, raffles, syndication) are **not started**. No payment, email or SMS provider is connected; development adapters are used and clearly labelled in the UI.

## Run it locally

Requirements: Node.js 22.8 or newer (22 LTS, see `.nvmrc`), PostgreSQL 14+ (tested on 16). Avoid Node 22.7.0: on Apple Silicon its `Buffer.from()` corrupts some Latin-1 strings, which makes `next build` fail with "invalid unicode code point".

```bash
createuser -P cardichu            # password: cardichu (or edit .env)
createdb -O cardichu cardichu_dev
createdb -O cardichu cardichu_test   # only needed for `npm test`
cp .env.example .env                 # set APP_SECRET to 32+ random characters
npm install
npm run db:migrate                   # applies drizzle/0000_init.sql
npm run db:seed                      # SAMPLE data (see below)
npm run dev                          # http://localhost:3000
npm run jobs                         # optional: worker loop for scheduled blasts, automations, hold cleanup
```

`npm run db:reset` drops and recreates everything, then reseeds.

### Sample accounts (development data only)

Every password is `cardichu-dev-pass`, **for local development only**: this README is public, so a server seeded with it can be taken over. The seed refuses to use it when `APP_URL` isn't localhost unless `SAMPLE_PASSWORD` is set (`deploy/deploy.sh --seed` generates one and prints it once). To set a real password for an existing account on a server, run `ssh -t ubuntu@<host> 'cd /opt/cardichu/current && npm run user:set-password -- admin@cardichu.dev'` (you type the password; it is never echoed). Sample vendors carry the `sample-data` tag, and sample event descriptions start with `[Sample data]`.

| Who | Email | Where |
|---|---|---|
| Super Admin | admin@cardichu.dev | /staff/login |
| Event Manager / Finance / Communications | events@ / finance@ / comms@cardichu.dev | /staff/login |
| Check-in Staff | door@cardichu.dev | /checkin |
| Vendor owners | vendor1@ … vendor6@cardichu.dev | /login |
| Vendor team member | helper@cardichu.dev | /login |

Every email the platform produces (verification, receipts, invites, blasts) is stored in **Admin › Email outbox**. Open it there to follow verification and invite links.

## Tests

```bash
npm test                 # 67 service/integration tests (Vitest) against cardichu_test (real Postgres)
npm run build            # the end-to-end suite runs the production build
npm run test:e2e         # 62 Playwright tests (desktop + phone); report: npm run test:e2e:report
npm run test:e2e:smoke   # the original Python smoke script, against a server you start yourself
```

`npm run test:e2e` needs a Postgres it may wipe: it uses `E2E_DATABASE_URL` (default `postgres://cardichu:cardichu@localhost:5432/cardichu_e2e`), refuses any database whose name doesn't end in `_e2e` or `_test`, resets, migrates and seeds it, then starts `next start` on port 3100. First time only: `npx playwright install chromium`. Every test also fails on browser console errors and checks what it did directly in the database. The suite covers sign-up, email verification, login/logout, session persistence, password reset, protected routes and roles, CSRF, vendor isolation, onboarding, logo upload (and a spoofed file), booking by clicking the canvas, hold conflicts, checkout, a declined payment, promo codes, staff event/venue/promo CRUD, the designer's autosave and undo, refunds, door check-in, network failures, server errors, malformed input and phone layouts.

**Against staging.** With `E2E_BASE_URL` set, the same suite runs against the deployed staging site instead: no local server and nothing is reset. Tests create uniquely named accounts, shows and bookings there and check them in the staging database (`E2E_DATABASE_URL`, reached through `ssh -N -L 15432:127.0.0.1:5432 ubuntu@<host>`); `E2E_SAMPLE_PASSWORD` is staging's sample-account password. Only hosts labelled staging/test/qa/dev and databases ending in `_staging`, `_e2e` or `_test` are accepted, so it cannot be pointed at production. Keep these values in `e2e/.env.staging` (git-ignored) and run `set -a; . e2e/.env.staging; set +a; npx playwright test`.

The integration tests cover:

- auth and TOTP 2FA, and role permissions per the PDF;
- floor plan save/reload, optimistic concurrency, merged units, protected deletes, versions and templates;
- six vendors racing for one table (exactly one wins) and the database-level double-sale guard;
- early-bird pricing, every promo rule, and a single-use code raced by two checkouts;
- policy refunds with the override rule, cheaper and pricier transfers, the payment-link flow;
- QR ok / already / wrong event / refunded / forged, and offline bundle and idempotent sync.

## Docker

```bash
cp .env.example .env                       # set APP_SECRET (32+ random characters)
REVISION=$(git rev-parse HEAD) docker compose up --build   # Postgres 16 + migrations + web + worker, http://localhost:3000
docker compose run --rm migrate npx tsx scripts/seed.ts    # optional sample data
```

The `Dockerfile` has two targets: `web` (Next.js standalone server, runs as the non-root `node` user, `HEALTHCHECK` on `/api/v1/health`) and `tools` (production dependencies plus sources for migrations, seeding and the job worker). Uploads live in `/app/storage/uploads`; mount a volume there. Images take all configuration from the environment. Production on EC2 does not run containers (see Deployment); the images are for local development, CI and a future container host.

## CI/CD (GitHub Actions)

`.github/workflows/ci-cd.yml` runs on every pull request to `main`, every push to `main` and on demand:

| Job | What it proves |
|---|---|
| Validate | No secrets or local files committed; strict type check; migration journal is consistent and has no unacknowledged destructive SQL; `schema.ts` matches the migrations; shell scripts parse; dependency audit (reported, not blocking) |
| Unit & integration tests | `vitest` against a Postgres service container |
| Production build | `next build`, packages the release tarball, then installs it with production dependencies only and boots it |
| Database migrations | Applies migrations to an empty database, re-applies (no-op), checks every table exists, loads the sample data |
| Docker images | Builds both images and runs the Compose stack: healthy web, migrations exit 0, worker running, non-root user, revision matches |
| End-to-end tests | Playwright against the exact release tarball from the build job |
| CI passed | Single required check that all of the above succeeded |
| Deploy staging | Only on `main` after CI passed (and `STAGING_ENABLED`): uploads the tested release to the server's deploy receiver, which installs it; then checks the public URL serves that exact commit |
| Smoke tests on staging | Read-only Playwright checks (public pages, robots.txt, sitemap) against the staging site that was just deployed |
| Deploy production | Same as staging, only after the staging deploy and its smoke tests passed (or staging is disabled) |

Reports (Vitest JUnit/JSON, Playwright HTML report, screenshots, traces, videos, server log) are uploaded as workflow artifacts, and each run's summary shows pass/fail counts.

**Deployment settings** live in GitHub environments (Settings → Environments → `production` and `staging`, each limited to the `main` branch). No deploy secret is stored in GitHub: the deploy job proves who it is with a short-lived OIDC token that GitHub signs (`permissions: id-token: write`).

| Name | Kind | Example / notes |
|---|---|---|
| `DEPLOY_WEBHOOK_URL` | environment variable | `https://18-118-15-143.sslip.io/__deploy` (staging: `https://staging.18-118-15-143.sslip.io/__deploy`) |
| `PUBLIC_URL` | environment variable | `https://18-118-15-143.sslip.io` (checked after each deploy) |
| `STAGING_ENABLED` | repository variable | `true` to deploy to `staging` (and smoke-test it) before `production` on every push to `main` |
| `STAGING_PUBLIC_URL` | repository variable | `https://staging.18-118-15-143.sslip.io`, for the smoke tests |

Add required reviewers to the `production` environment if deploys should wait for a human approval. A missing setting fails the deploy job with a message; it never reports a deploy that didn't happen. To deploy by hand from GitHub: Actions → CI/CD → Run workflow (main). Destructive migrations (drop/rename/type change) are refused unless that manual run sets `allow_destructive_migrations`; back up first.

## Deployment (EC2)

One Ubuntu 24.04 host runs PostgreSQL 16, nginx (TLS by certbot) and two systemd units, `cardichu-web` and `cardichu-worker` (`deploy/systemd/`). Each deploy installs a release built by CI:

```
/opt/cardichu/.env                    secrets (mode 600), created once
/opt/cardichu/storage/uploads/        uploaded files
/opt/cardichu/releases/<time>-<sha>/  one directory per release (the newest 5 are kept)
/opt/cardichu/current -> releases/…   what systemd runs
```

`deploy/remote-deploy.sh` unpacks the release, runs `npm ci --omit=dev`, checks pending migrations (`scripts/migration-guard.mjs`), migrates, switches `current` atomically, restarts both units and waits for `/api/v1/health` to report the new revision. If it doesn't, the previous release and units are restored automatically. Migrations are forward-only, so keep them backwards compatible (add, backfill, drop later).

**How a release reaches the server.** GitHub's runners can't reach it over SSH (the AWS security group only admits the owner's IP), so CI doesn't use SSH at all. The deploy job uploads the release over HTTPS to `https://<host>/__deploy`, which nginx proxies (rate-limited) to the deploy receiver, `deploy/receiver/server.mjs`, running as the systemd unit `cardichu-deploy-receiver` on 127.0.0.1:9100. The job authenticates with its GitHub Actions OIDC token; the receiver verifies GitHub's signature and accepts it only for this repository, the matching GitHub environment, `refs/heads/main`, `.github/workflows/deploy.yml` and exactly the commit in the upload, and allows destructive migrations only from a manual run. It refuses stale, replayed or concurrent requests from their headers alone, checks the received bytes against the declared checksum, runs that release's `deploy/remote-deploy.sh` and streams its log into the GitHub job, which fails unless the server reports success and the public URL then serves the new commit. For a manual deploy from a workstation, sign with the environment's shared secret instead: `DEPLOY_WEBHOOK_URL=https://<host>/__deploy DEPLOY_WEBHOOK_SECRET=$(ssh … 'sudo cat /etc/cardichu/deploy-<env>.secret') node deploy/push-release.mjs <release.tgz> <revision> <env>`.

- Install or update the receiver, its nginx route, its GitHub OIDC policy and the manual-deploy secrets: `deploy/setup-pull-deploy.sh <host> <ssh-key.pem> [owner/repo]`. Re-run it after changing anything in `deploy/receiver/`.
- **Staging** runs on the same host: `/opt/cardichu-staging`, database `cardichu_staging` with its own role, units `cardichu-staging-web`/`cardichu-staging-worker` on port 3001, `https://staging.18-118-15-143.sslip.io` with `APP_ENV=staging` (never indexed, fake payments, emails only in the outbox). Create it with `deploy/setup-staging.sh <host> <ssh-key.pem> <staging-host>`, then re-run `setup-pull-deploy.sh`. Load sample data once, with a random password: `cd /opt/cardichu-staging/current && SAMPLE_PASSWORD=$(openssl rand -hex 16) npm run db:seed`.
- Manual deploy or a brand-new server: `deploy/deploy.sh <host> <ssh-key.pem>` (provisions the host on first run).
- Roll back by hand: `ls /opt/cardichu/releases`, then `ln -sfn /opt/cardichu/releases/<previous> /opt/cardichu/current && sudo systemctl restart cardichu-web cardichu-worker`.
- `GET /api/v1/health` returns 200 with `{status, revision, checks}` when the database and config are fine, 503 otherwise.

## Architecture

| Layer | Choice | Notes |
|---|---|---|
| Web | Next.js 14.2 App Router, React 18, TypeScript, Tailwind 3 | Pinned to mature, patched versions; upgrade to Next 15/16 when convenient |
| Canvas | Konva 9 / react-konva | Designer, vendor map, guest map and staff pickers share one renderer |
| API | `/api/v1/{auth,vendor,admin,checkin}/*` + public | One typed router per domain (`src/server/api/*.ts`); thin handlers call services |
| Business logic | `src/server/services/*` | No business logic in React components; pages read through services, writes go through the API |
| Validation | zod | Every request body; floor plan documents are schema-validated |
| Database | PostgreSQL + Drizzle ORM | Schema in `src/server/db/schema.ts`; SQL migrations in `drizzle/` (39 tables) |
| Auth | Built-in sessions | Separate staff (8 h) and vendor (30 d) cookies, bcrypt, RFC 6238 TOTP for staff, hashed tokens. Swappable for Clerk/Auth0 later |
| Jobs | `runDueJobs()` + `npm run jobs` loop | Redis/BullMQ not wired; the worker loop is the stand-in |
| Files | Local disk adapter | Magic-byte sniffing, size limits, random keys, no SVG, private documents ownership-checked. S3/R2 adapter slot ready |

Key integrity guarantees:

- A partial unique index (`reservations_one_live_per_table`) means the database itself refuses to sell a table twice.
- Holds and checkouts lock rows in a stable order.
- Promo redemptions lock the code row.
- Payment calls happen outside database transactions, using a pending → paid two-phase flow.

## Module status (honest)

| # | Module | Status | What works / what's missing |
|---|---|---|---|
| 1 | Floor plan designer | **Working** | Scaled canvas in feet, zoom/pan, grid, snap, alignment guides, free and 15° rotation, multi-select (shift + marquee), group, lock, layers (show/lock), z-order, undo/redo, 1.2 s autosave with conflict detection, named versions and restore. Tables: 6/8 ft, square, round, half, L/U/T, island, custom polygon, merge-into-unit, attached chairs. Venue objects and zones, including no-walk and preferred aisles. Row/grid tool with auto-numbering. Tiers with early/regular/late prices, per-table override, bulk edit, statuses, inclusions. Templates and cloning. PNG and PDF export with vendor names. Background image tracing with two-point scale calibration. **Missing:** PDF backgrounds (upload a PNG/JPG of the page instead), route preview (wayfinding is Phase 4). |
| 2 | Events management | **Working** | Venue library, create from blank or template, sales window, max tables, instant or approval mode, policies, refund rules, tax rate, status workflow, clone to the next city, public event page with schema.org markup, applications, waitlist with automatic email. |
| 3 | Vendor accounts | **Working** | Sign-up, email verification, password reset, onboarding wizard, profile with logo, specialties and socials, team invites with permissions, document upload with staff verification, dashboard (passes, load-in, orders, credit, announcements), self-service refund/transfer requests, public showcase page `/v/:slug`. **Missing:** Google/Apple sign-in (needs an auth provider), saved cards (needs Square), sales log and exclusive inventory (Phase 4). |
| 4 | Booking & checkout | **Working with a dev payment adapter** | Live map polled every 5 s (WebSockets not used), 10-minute holds with countdown, add-ons, promo, credit, terms snapshot, sales tax, staff manual orders and comps. **Payments are simulated.** `SquarePaymentProvider` is an interface stub that refuses every call. Not built: deposits and payment plans, webhooks. |
| 5 | Refunds, transfers, price differences | **Working (dev adapter)** | Policy-suggested refunds with a required override reason, card or credit, table release and pass void, waitlist notify. Transfers within or across events picked on the map, with the cheaper/pricier/same-price matrix: refund-to-card or credit, charge card-on-file, or a payment link that completes when paid. Credit ledger and audit trail. |
| 6 | Promo engine | **Working** | All discount types, usage and per-vendor limits, scope (events/tiers/tables), eligibility, dates, minimums, early-bird stacking, pause/resume, bulk single-use codes with CSV, redemption report, restore on refund. Codes are limited to one per order. **Missing:** auto-apply share links; "specific vendors" eligibility exists in the API but has no picker in the UI. |
| 7 | QR & wallet passes | **QR working; wallet not started** | HMAC-signed, non-guessable tokens; one pass per table; rotated on transfer; voided on refund. Shown in the dashboard and the printable receipt. **Not started:** Apple Wallet (needs a Pass Type ID certificate), Google Wallet (needs an issuer account), and QR images inside emails. |
| 8 | Check-in app | **Working** | Installable PWA, camera scan (BarcodeDetector or jsQR fallback), pasted codes, green/amber/red results, manual search, undo, notes, offline mode (downloads token *hashes* only, queues scans, idempotent sync), live arrivals board by row with no-shows. Vendor self-check-in is not built. |
| 9 | Communications | **Working with a dev email adapter** | Built-in transactional templates, two streams, blasts with six segments and merge tags, test send, schedule, automations (before/after event, abandoned hold) de-duplicated per vendor and event, unsubscribe link and preference, announcements. **Not connected:** Postmark/SES/SendGrid, open/click tracking, SMS, SPF/DKIM/DMARC. There is no visual template editor (plain text with merge tags only). |
| 10 | Admin console & reporting | **Working** | Dashboard, vendor CRM (history, tags, notes, suspend/ban, credit, documents), orders, requests, reports with CSV (revenue, tiers, promos, occupancy, refunds and credit, check-in rate, email), staff invites and revoke, editable role-permission matrix, audit log viewer, settings. |
| 11 | Vendor marketing & growth | **Not started** | Public showcase page only. |
| 12 | Event syndication | **Minimal** | schema.org Event markup on public event pages only. No feeds, widget, or Eventbrite/Meta push. |
| 13 | Guest tickets & raffles | **Not started** | The Guest role exists in RBAC; no guest portal, tickets or raffles. |

## External services still needed (all accounts should be in Cardichu's name)

- Square (payments, cards on file, refunds, webhooks)
- Apple Developer Program (Pass Type ID) and the Google Wallet API
- Postmark plus SES or SendGrid, with DNS for SPF/DKIM/DMARC
- An auth provider, if you want Google/Apple sign-in
- Twilio with 10DLC registration, for SMS or raffles
- Meta Graph API and TikTok or Ayrshare, for Modules 11–13
- S3 or Cloudflare R2
- Redis (Upstash or Render) for BullMQ
- Sentry
- Production hosting with HTTPS (set `NODE_ENV=production`, `STAFF_REQUIRE_2FA=true` and a strong `APP_SECRET`)

## Researching Ontreasure with REA

REA inspects websites by attaching to a Chrome browser on *your* machine over the DevTools Protocol. The sandbox used to build this could not reach ontreasure.com, so REA was not run against it; the UX research used public page fetches instead. To run it yourself:

```bash
npm install --global rea-agents
google-chrome --remote-debugging-port=9222 --user-data-dir=/tmp/rea-profile https://www.ontreasure.com/home
rea list-browser-targets http://127.0.0.1:9222 --json
rea inspect-web-page http://127.0.0.1:9222 TARGET_ID --observation-ms 3000 --json
rea capture-web-screenshot http://127.0.0.1:9222 TARGET_ID --json
```

Cardichu uses Ontreasure only as a UX reference; no branding, assets, code or copy were taken.

## Project layout

```
src/shared/          domain types shared by server and client (floor plan model, pricing, permissions)
src/server/db/       Drizzle schema and client         src/server/services/  business logic
src/server/api/      endpoint tables per domain        src/server/adapters/  payments, email, storage
src/app/             pages (public, /vendor, /admin, /checkin) and the /api/v1 mounts
src/components/      UI kit, floorplan (designer + maps), vendor, admin, checkin
tests/               Vitest integration tests          e2e/                  Playwright end-to-end suite (+ legacy smoke.py)
.github/workflows/   CI/CD pipeline                    deploy/               EC2 release install, systemd units, provisioning
```
