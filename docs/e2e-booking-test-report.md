# End-to-end vendor booking test — 2026-11-13

**Result: a brand-new vendor registered, confirmed their email, completed onboarding, browsed to the Dallas Winter Show, held two tables on the live map, checked out (after one simulated decline) and saw the confirmed booking, QR passes and receipt in their dashboard.**

Payment used the **development payment adapter** (`PAYMENT_PROVIDER=dev`): orders are marked paid and no money moves. **Square could not be tested**, because the Square keys in `.env` are still empty.

- **Environment:** Next.js dev server on `http://localhost:3000`, database `cardichu` (public schema) via the SSH tunnel.
- **Test event:** Cardichu Dallas Winter Show.
  - Sales open until Dec 5, 5:00 PM.
  - Regular pricing phase, 0% sales tax, instant purchase, up to 4 tables per vendor.
- **Test accounts:** dedicated test vendors, recorded in `e2e/manual-test-accounts.json` (git-ignored, file mode 600).
  - **Vendor A:** `e2e-vendor-a-202611131611@example.com`, "E2E Test Cards A", driven through the browser UI.
  - **Vendor B:** `e2e-vendor-b-202611131611@example.com`, "E2E Test Cards B", a second session driven through the same HTTP API the UI uses, for concurrency and ownership tests.
- **Untouched:** your personal account and the `legacy` schema were not touched.

## Results

| Feature | Result | Details |
|---|---|---|
| Vendor registration | **Pass** | `/signup` → account created → `/vendor/onboarding`. Verification email in the dev outbox; link confirmed the email. (01, 04) |
| Vendor login | **Pass** | Signed out and back in with the new account; dashboard loaded. (05) |
| Onboarding | **Pass** | Business name, contact, phone, bio, specialties saved; vendor sent to `/events` to pick a show. **Logo upload not tested** (the browser tool can't attach files). (02, 03) |
| Event browsing | **Pass (after fixes)** | Listing and event page show the date, venue, address, show hours, load-in/out, availability, prices and sales status. **Fixed:** wrong "from" price, missing load-out time and sales window. (03, 06) |
| Floor plan loading | **Pass** | The staff floor plan renders with tiers (border colour), sold tables, an L-shape and an island booth with chairs. Zoom (+/−/fit) and drag-to-pan work. (07, 08) |
| Table selection | **Pass** | Clicking shows number, tier, size (8 × 2.5 ft), chairs, price and inclusions. Multi-select works (D2 + D4). Held and sold tables can't be selected. (09) |
| Table hold | **Pass (after fix)** | 10-minute hold with a visible countdown. A second vendor is refused a held table (409), and a mixed request is all-or-nothing. A hold released itself at exactly its expiry and the open map refreshed at that second. **Fixed:** the hold didn't show for users also signed in as staff, and the cart was blank while loading. (10, 11) |
| Booking cart | **Pass** | Tables, tiers and prices, add-ons, subtotal, discount, total, countdown, policy text and the required terms box. Server totals match the UI ($150 + 2 × $10 = $170 − 10% = $153). Add-on maximums are enforced. (11, 12, 14) |
| Promo codes | **Pass** | Invalid code shows "We couldn't find that code". `dallas10` (lowercase) gives 10% off, including add-ons. The use is returned on a failed payment and counted once on success. |
| Terms acceptance | **Pass** | "Pay" stays disabled until ticked, and the server rejects `acceptTerms:false` (400). The terms text and acceptance time are stored on the order. |
| Failed payment | **Pass** | Simulated decline → order `failed`, tables released, promo use reversed, "Payment didn't go through" email queued. (13) |
| Payment retry | **Pass** | Re-held the tables and paid. Add-on, promo and terms were kept for the retry (until the page was reloaded). |
| Duplicate submission | **Pass (after fix)** | Two simultaneous checkouts produce exactly one order. **Fixed:** the second request now says "already submitted as order CDC-…" instead of "hold expired". |
| Square checkout | **Blocked** | `SQUARE_APPLICATION_ID`, `SQUARE_ACCESS_TOKEN` and `SQUARE_LOCATION_ID` are empty in `.env`, and the Square adapter is still the step 5 stub. Webhooks and idempotent Square retries can't be tested yet. |
| Booking confirmation | **Pass** | "You're booked" page; order CDC-HLVKEB `paid` $279.00; D2 and D4 reservations `active` and linked to E2E Test Cards A; tables shown as sold to other vendors; confirmation email queued. **Fixed:** receipt subtracted the discount twice. (15, 16) |
| QR pass | **Pass** | One signed QR pass per table (2 valid passes), shown on the confirmation page and dashboard, with a print button. |
| Vendor dashboard | **Pass (after addition)** | Upcoming tables, QR passes, load-in time, staff announcements, orders (paid and failed), credit, and a move/refund request link. **Added:** a "Where you are" floor map with your tables highlighted. (17, 18) |
| Security and ownership | **Pass** | Vendor B: A's order API → 404, A's order page → 404, refund request on A's reservation → 404. Signed out: 401. Holds at a show not on sale → 400. More than 4 tables → 400. |

Screenshots are in `docs/e2e-screenshots/` (numbers in brackets above).

## Bugs found and fixed

| # | Bug | Root cause | Fix |
|---|---|---|---|
| 1 | **Hold succeeded, but no cart or countdown appeared.** The table just looked "on hold" to its own buyer. Happens to anyone signed in to the staff console and a vendor account in the same browser. (10) | `GET /api/v1/events/:slug/map` preferred the staff session, so the vendor's own holds came back with `mine: null`. | The booking page requests `?as=vendor`, and the endpoint then uses the vendor session (`src/server/api/public.ts`, `BookingFlow.tsx`). |
| 2 | **Blank cart for several seconds after "Hold"** (selection cleared, no spinner), and a slow, older map response could overwrite a newer one. | `act()` cleared the busy state before re-loading the map (about 3 s on this database). Map loads weren't ordered. | Stay busy until the reload finishes; only the newest map response may update the screen; selecting a table clears an old error (`BookingFlow.tsx`). |
| 3 | **Receipt didn't add up:** lines showed already-discounted prices *and* a separate discount line ($135 + $135 + $9 − $31 ≠ $279). The credit line had the same issue. (15) | Vendor receipt showed `order_items.total_cents`, which is stored after its share of the discount. | Lines show unit × quantity at full price; credit is shown as a payment after the total (`src/app/vendor/orders/[id]/page.tsx`). The staff receipt was already correct. (16) |
| 4 | **Event list showed "from $127.50"** (the early-bird price) after early-bird had ended. | `listPublicEvents` used `coalesce(price_early_cents, price_regular_cents)` regardless of date. | Picks the early, regular or late price for the current phase (`src/server/services/events.ts`). |
| 5 | **Event page price range** always used regular tier prices. | Hard-coded `priceRegularCents`. | Uses the actual current prices of tables on sale, including per-table overrides. |
| 6 | **Event page missing load-out time and sales status/closing date** (both in the database). | Not rendered. | Added "Vendor load-out" and "Table sales: Open until …" (or the reason sales are closed). |
| 7 | **Duplicate checkout said "Your table hold expired"** although the booking had succeeded. | The second request found no holds (the first consumed them). | It now reports the existing order: "This booking was already submitted as order CDC-…" (`checkout.ts`). |
| 8 | **Blocked and not-for-sale tables looked identical**, and "Reserved by staff" wasn't in the legend. | Shared default style, short legend. | Distinct style and label for Blocked; legend lists all six statuses (`FloorMap.tsx`). (19) |
| 9 | **Dashboard didn't show where the table is** (PDF Module 3: "table number, location on map"). | Not built. | "Where you are at …" map per show with your tables highlighted (`vendor/page.tsx`, `MiniMap.tsx`). (18) |
| 10 | **Seed data says "Sat" for a Monday show.** | Seed hard-coded `showHours: 'Sat …'` while dates are relative to today. | Seed derives the weekday from each show's date (`scripts/seed.ts`). **Your existing Dallas row still says "Sat"**; I didn't change that data. |

## Not fixed / observations

- **Slow pages.** Each map load takes about 3 s, a hold about 5 s, and checkout about 10 s, because every query crosses the SSH tunnel to EC2 and the map runs several queries in sequence. A database close to the app server would fix most of it; reducing queries per map load would also help.
- **A failed payment releases the tables.** The vendor must reselect them to retry, and another vendor could take them in between. That's the existing design; keeping the hold for a short retry window is a product decision.
- **Smaller issues:**
  - The previous error message stays visible until the next action.
  - The dashboard dates orders in server time, while the order page uses the show's time zone (Nov 13 vs Nov 12, 11:21 PM).
  - The confirmation email links to the QR pass but doesn't embed the image (known, README).
  - Logo upload wasn't exercised.

## Database changes

- **No migrations and no schema changes.** `legacy` was untouched.
- **Rows created in `public` by the test**, all for the two test vendors:
  - 2 users and 2 vendors (with sign-up tokens and audit entries);
  - 4 orders: A's failed CDC-SFQJHG, A's paid CDC-HLVKEB (D2 and D4), B's paid CDC-7S6YU3 (D5) and CDC-L2ACCF (E3);
  - 5 passes, 1 DALLAS10 redemption, and the outbox emails.
- **D2, D4, D5 and E3 at the Dallas sample show are now sold to the test vendors.** Staff can refund them in the admin console to free the tables.

## Tests

- **Typecheck:** `tsc --noEmit` passes.
- **Added** `tests/e2e-findings.test.ts`: phase-aware listing price, vendor-view holds, receipt arithmetic and duplicate checkout.
- **Not run.** The test suite drops and recreates its database, and it's hard-coded to a local `cardichu_test` that doesn't exist on this Mac. I won't point it at the remote server. To run it, create an empty test database (for example `cardichu_test` owned by `cardichu_app`) and point `vitest.config.ts` at it.

## How to book a table yourself

1. Open http://localhost:3000/signup. Enter your name, an email and a password of 10+ characters, then **Create account**.
2. Fill in **Set up your business** (at least the business name) and press **Create business profile**. You land on **Upcoming shows**.
3. Confirm your email. In development there's no real inbox, so sign in to the staff console (`/staff/login`, `admin@cardichu.dev`) and open **Admin › Email outbox**. Open "Confirm your email for Cardichu" and click the link.
4. Open **Cardichu Dallas Winter Show** → **Book a table**.
5. Zoom with + / −, drag to pan, and click one or more open tables. Green outline means available; the border colour shows the tier.
6. Press **Hold N tables**. The cart shows a 10-minute countdown.
7. Optionally add add-ons and a promo code (try `DALLAS10`). Open and accept the cancellation and transfer policy.
8. Leave **Simulate approval** selected and press **Pay $…**. This is simulated until Square is configured; no card is charged.
9. You land on the confirmation page with your QR passes and receipt. **Dashboard** shows the booking, passes, load-in time and where your table is.
