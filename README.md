# Cardichu — floor plan & vendor platform

Web platform for Cardichu trading card shows. Staff design and price show floors, vendors book tables on the live map and get QR passes, and door staff check vendors in. It is built API-first so iOS and Android apps can reuse the same backend (see `docs/API.md`, 120+ endpoints).

**Status in one line:** Phases 0–2 of the PDF roadmap are working end to end. Most of Phase 3 is working too. Phases 4–5 (marketing kits, wayfinding, wallet passes, guest tickets, raffles, syndication) are **not started**. No payment, email or SMS provider is connected; development adapters are used and clearly labelled in the UI.

## Run it locally

Requirements: Node.js 22+, PostgreSQL 14+ (tested on 16).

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

Every password is `cardichu-dev-pass`. Sample vendors carry the `sample-data` tag, and sample event descriptions start with `[Sample data]`.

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
npm test          # 28 service/integration tests against cardichu_test (real Postgres)
npm run build && npm start &   # then:
npm run test:e2e  # 27 browser checks (Python Playwright + Chromium); screenshots in e2e/screenshots/
```

Last run: **28/28** integration tests and **27/27** end-to-end checks passed, with zero server errors logged. The integration tests cover:

- auth and TOTP 2FA, and role permissions per the PDF;
- floor plan save/reload, optimistic concurrency, merged units, protected deletes, versions and templates;
- six vendors racing for one table (exactly one wins) and the database-level double-sale guard;
- early-bird pricing, every promo rule, and a single-use code raced by two checkouts;
- policy refunds with the override rule, cheaper and pricier transfers, the payment-link flow;
- QR ok / already / wrong event / refunded / forged, and offline bundle and idempotent sync.

The end-to-end run drives sign-up through onboarding, books a table by clicking the canvas, checks out, collides a second vendor (409), autosaves and undoes in the designer, scans the pass twice plus a forged code, and checks 401/403/404 isolation.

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
tests/               Vitest integration tests          e2e/                  Playwright smoke test
```
