# Vendor management and table booking: gap analysis and implementation plan

**Status: plan for review. No code has been changed.**
Prepared 2026-11-13.
- **Source of truth:** `Cardichu_Platform_org.pdf` (Development framework, 5 Nov 2026), Modules 1, 3 and 4, Roadmap Phase 2, and Open decisions.
- **Checked against:** the code in this repo (`src/server/services`, `src/server/api`, `src/server/adapters`, `src/components/{vendor,floorplan,auth}`, `src/app/vendor`, `drizzle/0000_init.sql`) and the running app with seed data.

## 1. What already exists (verified in code, not just the README)

The project already implements most of Modules 3 and 4 on the same API, database and floor-plan model. **None of this should be rewritten.**

| Requirement | Where it lives | State |
|---|---|---|
| Email and password sign-up, email verification, password reset | `services/auth.ts`, `api/auth.ts`, `/signup`, `/verify-email`, `/forgot-password`, `/reset-password` | Works. Sign-up isn't atomic (see §3). |
| Onboarding wizard (business name, contact, logo) | `/vendor/onboarding`, `components/vendor/forms.tsx` | Works |
| Business profile: bio, specialties, socials, website, contact, logo | `vendors` table, `/vendor/profile` | Works |
| Resale certificate / tax ID upload, staff verification status | `vendor_documents`, `services/files.ts`, admin vendor CRM | Works (local disk storage) |
| Team invites with owner-controlled permissions | `vendor_members.permissions`, `/vendor/team`, `vendor_member` role | Works |
| Dashboard: upcoming events, table numbers, map location, load-in, QR passes, orders, receipts, refunds, credit, announcements | `/vendor`, `/vendor/orders/[id]` | Works |
| Event browsing (name, venue, address, dates, hours, load-in/out, availability, prices, status) | `/events`, `/events/[slug]` (shown in your screenshot) | Works |
| Sales window, max tables per vendor, instant vs approval mode, applications, waitlist | `services/events.ts`, `checkout.ts` | Works |
| Booking map uses the **same** staff floor plan and table data | `components/floorplan/FloorMap.tsx` + `BookingFlow.tsx`, `mapState()` | Works; no separate vendor floor-plan system |
| Table types: 6/8 ft, round, square, half, half-round, L/U/T, island, custom polygon, merged units | `src/shared/floorplan.ts`, `shapes.tsx` | Works |
| Statuses: available, on hold, sold, blocked, reserved by staff, not for sale | `staff_status` plus holds and reservations in `mapState()` | Works |
| 10-minute holds, countdown, conflict-safe (`FOR UPDATE` in stable order), re-checked at checkout | `services/booking.ts` (`holdTables`), `checkout.ts` (`placeOrder`) | Works. Expired holds stop counting immediately because every query filters on `expires_at`, and the worker only purges old rows. |
| Database-level double-sale guard | unique index `reservations_one_live_per_table` | Works |
| Cart: tables, tiers, prices, add-ons, discounts, tax, total, countdown | `BookingFlow.tsx`, `quoteForCart()` | Works |
| Promo code live validation, all rule types | `services/promos.ts` | Works (one code per order) |
| Terms and policy shown, required, snapshotted with acceptance time on the order | `orders.terms_snapshot`, `terms_accepted_at` | Works |
| Payment boundary with two-phase pending → paid, charge outside transactions, idempotent on order id | `adapters/payments.ts`, `checkout.ts` | Works, **with a dev adapter only** |
| QR pass per table (HMAC-signed), confirmation email, receipt | `services/passes.ts`, `checkout.ts` (`sendConfirmation`) | Works (email goes to the dev outbox) |

## 2. Gaps against the PDF and your request

| # | Gap | PDF reference | Notes |
|---|---|---|---|
| G1 | **Square integration.** `SquarePaymentProvider` is a stub that refuses every call. | Module 4 items 4–9, 11; Module 5 refunds | Largest piece of work (see §4) |
| G2 | **Google and Apple sign-in** | Module 3, sign-up item 1; Phase 2 item 1 | The PDF suggests Clerk/Auth0/Supabase. I propose direct OIDC instead, so the existing sessions, roles and audit trail stay as they are. Apple requires a paid Apple Developer account. |
| G3 | **Optional 2FA for vendors** (TOTP exists for staff only) | Module 3, sign-up item 2 | Reuse `auth/totp.ts` |
| G4 | **"Remember this device"** | Module 3, sign-up item 2 | Trusted-device cookie that skips the 2FA prompt for 30 days, revocable from the profile |
| G5 | **Saved payment methods with consent, billing address, receipts history** | Module 3 profile item 3; Module 4 item 5 | Depends on G1 (Square Customers and Cards APIs) |
| G6 | **Real-time map updates.** The current map polls every 5 s; the PDF says WebSockets. | Module 1, vendor map item 3 | Propose Server-Sent Events from Postgres `LISTEN/NOTIFY`, keeping polling as a fallback. That's simpler than WebSockets on Next.js and works on Vercel-style hosting. |
| G7 | **Deposits and payment plans** (Square Invoices) | Module 4 item 8; **Open decision** | Build only if you decide to offer them |
| G8 | ~~Onboarding should end on "browse events"~~ **Already done (corrected 2026-11-13)** | Module 3, sign-up item 3 | `ProfileForm` in create mode already sends vendors to `/events` (`components/vendor/forms.tsx:17`). The wizard shows "1. Business details → 2. Pick a show → 3. Choose your table". The `/vendor` redirect in `onboarding/page.tsx` only applies to vendors who already have a business. My first reading was wrong; no change needed. |
| G9 | **Sales tax by event location** | Module 4 item 7; **Open decision** | A flat per-event `tax_rate_bps` exists. Square or TaxJar lookup only if you collect tax. |
| G10 | **Notification and email preferences page** | Module 3 profile item 4 | `users.notify_prefs` exists; check what the UI covers |

**Out of scope for this request** (later phases in the PDF): sales log and exclusive inventory (Phase 4), Apple/Google Wallet passes (Phase 4), wayfinding (Phase 4), and guest tickets (Phase 5).

## 3. Bugs found during inspection

- **B1 — sign-up isn't atomic.** `signUpVendor()` inserts the user, then the role, then sends the email, each step committed separately. If a later step fails, the half-created user blocks re-registration with "An account with this email already exists". This happened to a personal test account when the roles table was empty. **Fix:** wrap the database writes in one transaction and send the email after commit.

## 4. Square design (G1, G5, G7)

- **Client:** the Square Web Payments SDK renders card, Apple Pay and Google Pay inside Square-hosted fields and returns a one-time token. Cardichu never sees card numbers (SAQ-A).
- **Server** (`adapters/square.ts`, implementing the existing `PaymentProvider` interface, so checkout, refunds and transfers don't change):
  - **Orders API:** an order with line items per table and add-on, plus the discount, tax and `reference_id = Cardichu order id`.
  - **Payments API:** a payment tied to that order, with an `idempotency_key` derived from the Cardichu order id. Retries can't double-charge.
  - **Customers and Cards APIs:** create a Square customer per vendor. Save the card only when the vendor ticks the consent box; store only the card id, brand and last 4.
  - **Refunds API:** for policy refunds and cheaper transfers. **Payment Links** for pricier transfers.
  - **Invoices API (only if G7 is approved):** 50% deposit now, the rest by a due date.
- **Webhook** `POST /api/v1/webhooks/square`:
  - verifies `x-square-hmacsha256-signature` against the raw body, URL and signature key, and rejects mismatches;
  - stores each event id to drop duplicates;
  - handles `payment.updated` (completed, failed, canceled), `refund.updated`, `dispute.created/updated` (flags the order and alerts finance), and `invoice.payment_made`.
  - The server re-fetches the payment from Square before marking anything paid; it never trusts the webhook body alone.
- **New tables (additive migration only):** `payment_events` (webhook log and dedupe), `payment_methods` (vendor card refs plus consent time), `disputes`. Plus columns on `vendors` and `orders` for the Square customer, order and payment ids.
- **Config:** `SQUARE_APPLICATION_ID`, `SQUARE_LOCATION_ID`, `SQUARE_ACCESS_TOKEN`, `SQUARE_ENVIRONMENT=sandbox`, `SQUARE_WEBHOOK_SIGNATURE_KEY`. Apple Pay also needs domain verification on a public HTTPS domain, so it can't be tested on `localhost`.

## 5. Proposed order of work

Each step is shipped and verified before the next starts.

1. **B1** sign-up transaction fix, plus a one-off repair of the stuck account (with your approval).
2. **G8** onboarding → browse events.
3. **G3 + G4** vendor 2FA and remember-this-device.
4. **G6** live map via Server-Sent Events.
5. **G1 + G5** Square adapter, webhook, saved cards, in the sandbox. **Needs Square sandbox credentials.**
6. **G2** Google sign-in, then Apple. **Needs OAuth client credentials.**
7. **G7 / G9** only if the open decisions say yes.

Every step adds tests under `tests/`. Any database change is a new, additive Drizzle migration, run only with your approval. Migrations never touch `legacy`.

## 6. Needed from you

1. **The rest of your request.** It was cut off at "Generate a unique QR pass for each…". Please paste sections 5 onward.
2. **Square sandbox credentials:** application id, location id, access token and webhook signature key. Put them in `.env` only, never in chat.
3. **Google and Apple sign-in:** do you have a Google Cloud OAuth client and an Apple Developer account? Otherwise I'll build the buttons hidden behind config.
4. **Open decisions from the PDF:**
   - Deposits or payment plans, or full payment only?
   - Do you collect sales tax on table fees, and in which states?
   - Instant purchase or approval by default?

## Progress log

- **Step 1 (B1), done 2026-11-13:** sign-up runs in one transaction, and the email is sent after commit. The stuck personal test account got its `vendor_owner` role.
- **Step 2 (G8):** already implemented; no change.
- **Step 3 (G3 + G4), done 2026-11-13:**
  - optional authenticator-app 2FA for vendors, on a new per-person page `/vendor/security` linked in the vendor nav;
  - 8 one-time recovery codes, stored hashed and shown once;
  - "Remember this device for 30 days" on the code step, with a remembered-devices list and forget one or all.
  - Turning 2FA off needs the password plus a code. Password reset forgets all remembered devices. Staff 2FA is unchanged and staff still always enter a code.
  - Trusted devices and recovery codes use `auth_tokens`, whose `kind` column is plain text, so **no database migration**.
  - Verified in the browser with `vendor1@cardichu.dev`: setup, code prompt, remembered device skips the code, turned off with a recovery code. `vendor1` was left with 2FA off.
  - Tests added to `tests/auth-rbac.test.ts` but **not run** (no local test database).
- **Step 4 (G6), done 2026-11-13:** live floor map.
  - **How it works:** every write that changes availability calls `notifyMapChanged()` inside its transaction. That covers holds, releases, checkout (reserve, fail, paid), manual orders, refunds, transfers (both events), floor-plan saves, event edits, status changes and tier prices. Postgres `NOTIFY` is sent only on commit.
  - **Delivery:** one `LISTEN` connection per server feeds a Server-Sent Events stream at `GET /api/v1/events/:slug/map/live` (`services/realtime.ts`). The stream only says "changed", and browsers re-fetch `/map`, so per-viewer privacy is unchanged.
  - **Time-based changes:** the map response now includes `nextChangeAt` (next hold expiry or sales open/close), and the client re-checks then.
  - **Fallbacks:** 5-second polling while the stream is down, a 60-second safety check, and a refresh when the tab returns to the front.
  - **No database migration.**
  - **Verified:** `vendor1`'s booking page stopped polling and re-fetched about 1 s after `vendor2` held and released table A1 via the API.
  - **Tests:** `tests/realtime.test.ts` added, **not run** (no local test database).
