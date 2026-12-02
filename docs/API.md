# Cardichu API reference (v1)

Generated from `src/server/api/*.ts`. Every endpoint returns `{ data }` or `{ error: { code, message, details } }`. Mutating requests from non-browser clients (mobile apps, scripts) must send `x-cardichu-client: 1`; browsers are checked by Origin. Auth: `staff` = staff session cookie, `vendor` = vendor session cookie, `none` = public.

## auth

| Method | Path | Auth | Permission |
|---|---|---|---|
| POST | `/api/v1/auth/vendor/signup` | none | — |
| POST | `/api/v1/auth/vendor/login` | none | — |
| POST | `/api/v1/auth/staff/login` | none | — |
| POST | `/api/v1/auth/logout` | none | — |
| GET | `/api/v1/auth/me` | any | — |
| POST | `/api/v1/auth/verify-email` | none | — |
| POST | `/api/v1/auth/resend-verification` | vendor | — |
| POST | `/api/v1/auth/forgot-password` | none | — |
| POST | `/api/v1/auth/reset-password` | none | — |
| POST | `/api/v1/auth/invite/accept` | vendor | — |
| POST | `/api/v1/auth/staff/activate` | none | — |
| POST | `/api/v1/auth/staff/2fa` | staff | — |
| PUT | `/api/v1/auth/staff/2fa` | staff | — |

## public

| Method | Path | Auth | Permission |
|---|---|---|---|
| GET | `/api/v1/events` | none | — |
| GET | `/api/v1/events/:slug` | none | — |
| GET | `/api/v1/events/:slug/map` | none | — |
| GET | `/api/v1/vendors/:slug` | none | — |
| POST | `/api/v1/unsubscribe` | none | — |
| GET | `/api/v1/files/:a/:b/:c/:d` | none | — |

## vendor

| Method | Path | Auth | Permission |
|---|---|---|---|
| POST | `/api/v1/vendor/business` | vendor | — |
| PUT | `/api/v1/vendor/business` | vendor | — |
| GET | `/api/v1/vendor/business` | vendor | — |
| PUT | `/api/v1/vendor/preferences` | vendor | — |
| GET | `/api/v1/vendor/dashboard` | vendor | — |
| GET | `/api/v1/vendor/credit` | vendor | — |
| GET | `/api/v1/vendor/team` | vendor | — |
| POST | `/api/v1/vendor/team` | vendor | — |
| PATCH | `/api/v1/vendor/team/:id` | vendor | — |
| DELETE | `/api/v1/vendor/team/:id` | vendor | — |
| GET | `/api/v1/vendor/documents` | vendor | — |
| POST | `/api/v1/vendor/uploads` | vendor | — |
| GET | `/api/v1/vendor/events/:eventId/cart` | vendor | — |
| POST | `/api/v1/vendor/events/:eventId/holds` | vendor | — |
| DELETE | `/api/v1/vendor/events/:eventId/holds` | vendor | — |
| POST | `/api/v1/vendor/events/:eventId/quote` | vendor | — |
| POST | `/api/v1/vendor/events/:eventId/checkout` | vendor | — |
| POST | `/api/v1/vendor/events/:eventId/apply` | vendor | — |
| POST | `/api/v1/vendor/events/:eventId/waitlist` | vendor | — |
| GET | `/api/v1/vendor/orders` | vendor | — |
| GET | `/api/v1/vendor/orders/:id` | vendor | — |
| GET | `/api/v1/vendor/passes/:reservationId` | vendor | — |
| POST | `/api/v1/vendor/requests` | vendor | — |
| GET | `/api/v1/vendor/transfers/:id` | vendor | — |
| POST | `/api/v1/vendor/transfers/:id/pay` | vendor | — |

## admin

| Method | Path | Auth | Permission |
|---|---|---|---|
| GET | `/api/v1/admin/dashboard` | staff | events.view |
| GET | `/api/v1/admin/events` | staff | events.view |
| POST | `/api/v1/admin/events` | staff | events.manage |
| GET | `/api/v1/admin/events/:id` | staff | events.view |
| PUT | `/api/v1/admin/events/:id` | staff | events.manage |
| POST | `/api/v1/admin/events/:id/status` | staff | events.manage |
| POST | `/api/v1/admin/events/:id/clone` | staff | events.manage |
| PUT | `/api/v1/admin/events/:id/tiers` | staff | floorplans.manage |
| POST | `/api/v1/admin/events/:id/addons` | staff | events.manage |
| PUT | `/api/v1/admin/events/:id/addons/:addonId` | staff | events.manage |
| GET | `/api/v1/admin/events/:id/tables` | staff | events.view |
| GET | `/api/v1/admin/events/:id/applications` | staff | vendors.view |
| POST | `/api/v1/admin/applications/:id` | staff | vendors.manage |
| GET | `/api/v1/admin/floor-plans/:id` | staff | events.view |
| PUT | `/api/v1/admin/floor-plans/:id` | staff | floorplans.manage |
| POST | `/api/v1/admin/floor-plans/:id/versions` | staff | floorplans.manage |
| POST | `/api/v1/admin/floor-plans/:id/versions/:versionId/restore` | staff | floorplans.manage |
| POST | `/api/v1/admin/floor-plans/:id/template` | staff | floorplans.manage |
| GET | `/api/v1/admin/templates` | staff | events.view |
| POST | `/api/v1/admin/templates` | staff | floorplans.manage |
| DELETE | `/api/v1/admin/templates/:id` | staff | floorplans.manage |
| POST | `/api/v1/admin/uploads` | staff | events.manage |
| GET | `/api/v1/admin/venues` | staff | events.view |
| POST | `/api/v1/admin/venues` | staff | venues.manage |
| PUT | `/api/v1/admin/venues/:id` | staff | venues.manage |
| GET | `/api/v1/admin/vendors` | staff | vendors.view |
| GET | `/api/v1/admin/vendors/:id` | staff | vendors.view |
| PATCH | `/api/v1/admin/vendors/:id` | staff | vendors.manage |
| POST | `/api/v1/admin/vendors/:id/credit` | staff | credits.manage |
| POST | `/api/v1/admin/documents/:id/review` | staff | vendors.manage |
| GET | `/api/v1/admin/orders` | staff | orders.view |
| POST | `/api/v1/admin/orders/manual` | staff | orders.manage |
| GET | `/api/v1/admin/orders/:id` | staff | orders.view |
| POST | `/api/v1/admin/orders/:id/resend` | staff | orders.manage |
| POST | `/api/v1/admin/orders/:id/refund-suggestion` | staff | refunds.manage |
| POST | `/api/v1/admin/orders/:id/refund` | staff | refunds.manage |
| GET | `/api/v1/admin/reservations/:id/transfer-quote` | staff | transfers.manage |
| POST | `/api/v1/admin/reservations/:id/transfer` | staff | transfers.manage |
| GET | `/api/v1/admin/requests` | staff | orders.view |
| POST | `/api/v1/admin/requests/:id` | staff | refunds.manage |
| GET | `/api/v1/admin/event-tables` | staff | events.view |
| GET | `/api/v1/admin/promos` | staff | promos.manage |
| POST | `/api/v1/admin/promos` | staff | promos.manage |
| PUT | `/api/v1/admin/promos/:id` | staff | promos.manage |
| POST | `/api/v1/admin/promos/:id/pause` | staff | promos.manage |
| GET | `/api/v1/admin/promos/:id/redemptions` | staff | promos.manage |
| POST | `/api/v1/admin/promos/bulk` | staff | promos.manage |
| GET | `/api/v1/admin/promos/batch/:batchId` | staff | promos.manage |
| GET | `/api/v1/admin/comms/blasts` | staff | comms.manage |
| POST | `/api/v1/admin/comms/blasts` | staff | comms.manage |
| PUT | `/api/v1/admin/comms/blasts/:id` | staff | comms.manage |
| POST | `/api/v1/admin/comms/blasts/:id/send` | staff | comms.manage |
| POST | `/api/v1/admin/comms/blasts/:id/test` | staff | comms.manage |
| POST | `/api/v1/admin/comms/blasts/:id/schedule` | staff | comms.manage |
| POST | `/api/v1/admin/comms/segment-preview` | staff | comms.manage |
| GET | `/api/v1/admin/comms/automations` | staff | comms.manage |
| POST | `/api/v1/admin/comms/automations` | staff | comms.manage |
| PUT | `/api/v1/admin/comms/automations/:id` | staff | comms.manage |
| GET | `/api/v1/admin/comms/outbox` | staff | comms.manage |
| GET | `/api/v1/admin/comms/outbox/:id` | staff | comms.manage |
| GET | `/api/v1/admin/comms/announcements` | staff | comms.manage |
| POST | `/api/v1/admin/comms/announcements` | staff | comms.manage |
| DELETE | `/api/v1/admin/comms/announcements/:id` | staff | comms.manage |
| GET | `/api/v1/admin/reports/:kind` | staff | reports.view |
| GET | `/api/v1/admin/staff` | staff | staff.manage |
| POST | `/api/v1/admin/staff` | staff | staff.manage |
| PATCH | `/api/v1/admin/staff/:id` | staff | staff.manage |
| GET | `/api/v1/admin/roles` | staff | roles.manage |
| PUT | `/api/v1/admin/roles/:key` | staff | roles.manage |
| GET | `/api/v1/admin/audit` | staff | audit.view |
| GET | `/api/v1/admin/settings` | staff | settings.manage |
| PUT | `/api/v1/admin/settings` | staff | settings.manage |
| POST | `/api/v1/admin/jobs/run` | staff | settings.manage |

## checkin

| Method | Path | Auth | Permission |
|---|---|---|---|
| GET | `/api/v1/checkin/events` | staff | P |
| POST | `/api/v1/checkin/:eventId/scan` | staff | P |
| POST | `/api/v1/checkin/:eventId/manual` | staff | P |
| GET | `/api/v1/checkin/:eventId/search` | staff | P |
| GET | `/api/v1/checkin/:eventId/bundle` | staff | P |
| POST | `/api/v1/checkin/:eventId/sync` | staff | P |
| GET | `/api/v1/checkin/:eventId/arrivals` | staff | P |
| DELETE | `/api/v1/checkin/records/:id` | staff | P |
| PATCH | `/api/v1/checkin/records/:id` | staff | P |
