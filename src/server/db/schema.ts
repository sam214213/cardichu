import { sql } from 'drizzle-orm';
import {
  pgTable, uuid, text, integer, boolean, timestamp, jsonb, real, primaryKey, uniqueIndex, index,
} from 'drizzle-orm/pg-core';
import type { PlanBackground, PlanDocument } from '@/shared/floorplan';
import type { RefundRule } from '@/shared/pricing';

const id = () => uuid('id').primaryKey().defaultRandom();
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const ts = (name: string) => timestamp(name, { withTimezone: true });

/* ───────────────────────────── Identity, roles, sessions ───────────────────────────── */

export const users = pgTable('users', {
  id: id(),
  email: text('email').notNull(),
  passwordHash: text('password_hash'),
  name: text('name').notNull(),
  kind: text('kind').$type<'staff' | 'vendor' | 'guest'>().notNull(),
  status: text('status').$type<'active' | 'invited' | 'disabled'>().notNull().default('active'),
  emailVerifiedAt: ts('email_verified_at'),
  totpSecret: text('totp_secret'),
  totpEnabled: boolean('totp_enabled').notNull().default(false),
  marketingOptIn: boolean('marketing_opt_in').notNull().default(true),
  notifyPrefs: jsonb('notify_prefs').$type<Record<string, boolean>>().notNull().default({}),
  lastLoginAt: ts('last_login_at'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('users_email_kind_uq').on(t.email, t.kind)]);

export const roles = pgTable('roles', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  scope: text('scope').$type<'staff' | 'vendor' | 'guest'>().notNull(),
  isSystem: boolean('is_system').notNull().default(true),
});

export const permissions = pgTable('permissions', {
  key: text('key').primaryKey(),
  description: text('description').notNull(),
});

export const rolePermissions = pgTable('role_permissions', {
  roleKey: text('role_key').notNull().references(() => roles.key, { onDelete: 'cascade' }),
  permissionKey: text('permission_key').notNull().references(() => permissions.key, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.roleKey, t.permissionKey] })]);

export const userRoles = pgTable('user_roles', {
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  roleKey: text('role_key').notNull().references(() => roles.key, { onDelete: 'cascade' }),
}, (t) => [primaryKey({ columns: [t.userId, t.roleKey] })]);

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(), // sha256(token) — raw token only ever lives in the cookie
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  scope: text('scope').$type<'staff' | 'vendor' | 'guest'>().notNull(),
  expiresAt: ts('expires_at').notNull(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: createdAt(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

export const authTokens = pgTable('auth_tokens', {
  id: id(),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  // trusted_device: "remember this device" for vendor 2FA. totp_recovery: one-time 2FA recovery codes.
  // `kind` is plain text in the database, so these need no migration.
  kind: text('kind').$type<'verify_email' | 'reset_password' | 'vendor_invite' | 'staff_invite' | 'trusted_device' | 'totp_recovery'>().notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: createdAt(),
});

export const auditLogs = pgTable('audit_logs', {
  id: id(),
  actorUserId: uuid('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  actorLabel: text('actor_label'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  summary: text('summary').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  ip: text('ip'),
  createdAt: createdAt(),
}, (t) => [index('audit_created_idx').on(t.createdAt), index('audit_entity_idx').on(t.entityType, t.entityId)]);

export const settings = pgTable('settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').$type<unknown>().notNull(),
  updatedAt: updatedAt(),
});

/* ───────────────────────────── Venues, floor plans, events ───────────────────────────── */

export const venues = pgTable('venues', {
  id: id(),
  name: text('name').notNull(),
  address: text('address').notNull().default(''),
  city: text('city').notNull(),
  state: text('state').notNull(),
  zip: text('zip').notNull().default(''),
  mapUrl: text('map_url'),
  loadInInstructions: text('load_in_instructions').notNull().default(''),
  parking: text('parking').notNull().default(''),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const floorPlans = pgTable('floor_plans', {
  id: id(),
  name: text('name').notNull(),
  venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'set null' }),
  eventId: uuid('event_id'),
  isTemplate: boolean('is_template').notNull().default(false),
  widthFt: real('width_ft').notNull(),
  lengthFt: real('length_ft').notNull(),
  document: jsonb('document').$type<PlanDocument>().notNull(),
  background: jsonb('background').$type<PlanBackground | null>(),
  revision: integer('revision').notNull().default(1),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('floor_plans_event_uq').on(t.eventId).where(sql`${t.eventId} is not null`)]);

export const floorPlanVersions = pgTable('floor_plan_versions', {
  id: id(),
  floorPlanId: uuid('floor_plan_id').notNull().references(() => floorPlans.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  revision: integer('revision').notNull(),
  document: jsonb('document').$type<PlanDocument>().notNull(),
  background: jsonb('background').$type<PlanBackground | null>(),
  widthFt: real('width_ft').notNull(),
  lengthFt: real('length_ft').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [index('fpv_plan_idx').on(t.floorPlanId)]);

export type EventStatus = 'draft' | 'published' | 'sales_open' | 'sold_out' | 'completed' | 'archived';

export const events = pgTable('events', {
  id: id(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  city: text('city').notNull(),
  state: text('state').notNull(),
  venueId: uuid('venue_id').references(() => venues.id, { onDelete: 'set null' }),
  timezone: text('timezone').notNull().default('America/Chicago'),
  startsAt: ts('starts_at').notNull(),
  endsAt: ts('ends_at').notNull(),
  showHours: text('show_hours').notNull().default(''),
  loadInAt: ts('load_in_at'),
  loadOutAt: ts('load_out_at'),
  description: text('description').notNull().default(''),
  bannerKey: text('banner_key'),
  status: text('status').$type<EventStatus>().notNull().default('draft'),
  salesOpenAt: ts('sales_open_at'),
  salesCloseAt: ts('sales_close_at'),
  maxTablesPerVendor: integer('max_tables_per_vendor').notNull().default(4),
  purchaseMode: text('purchase_mode').$type<'instant' | 'approval'>().notNull().default('instant'),
  cancellationPolicy: text('cancellation_policy').notNull().default(''),
  transferPolicy: text('transfer_policy').notNull().default(''),
  refundRules: jsonb('refund_rules').$type<RefundRule[]>().notNull().default([]),
  earlyBirdEndsAt: ts('early_bird_ends_at'),
  lateStartsAt: ts('late_starts_at'),
  taxRateBps: integer('tax_rate_bps').notNull().default(0),
  floorPlanId: uuid('floor_plan_id'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index('events_starts_idx').on(t.startsAt)]);

export const eventTiers = pgTable('event_tiers', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  key: text('key').notNull(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  priceEarlyCents: integer('price_early_cents'),
  priceRegularCents: integer('price_regular_cents').notNull(),
  priceLateCents: integer('price_late_cents'),
  sortOrder: integer('sort_order').notNull().default(0),
}, (t) => [uniqueIndex('event_tiers_uq').on(t.eventId, t.key)]);

export const eventAddons = pgTable('event_addons', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  priceCents: integer('price_cents').notNull(),
  maxPerOrder: integer('max_per_order').notNull().default(4),
  active: boolean('active').notNull().default(true),
});

/** Commerce state for each sellable unit on an event's floor plan (synced from the plan document). */
export const eventTables = pgTable('event_tables', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  unitKey: text('unit_key').notNull(),
  label: text('label').notNull(),
  tierKey: text('tier_key').notNull().default('standard'),
  shape: text('shape').notNull().default('rect'),
  widthFt: real('width_ft').notNull(),
  depthFt: real('depth_ft').notNull(),
  chairs: integer('chairs').notNull().default(0),
  inclusions: jsonb('inclusions').$type<string[]>().notNull().default([]),
  priceOverrideCents: integer('price_override_cents'),
  staffStatus: text('staff_status').$type<'available' | 'blocked' | 'reserved' | 'not_for_sale'>().notNull().default('available'),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex('event_tables_unit_uq').on(t.eventId, t.unitKey), index('event_tables_event_idx').on(t.eventId)]);

/* ───────────────────────────── Vendors ───────────────────────────── */

export const vendors = pgTable('vendors', {
  id: id(),
  slug: text('slug').notNull().unique(),
  businessName: text('business_name').notNull(),
  contactName: text('contact_name').notNull().default(''),
  contactEmail: text('contact_email').notNull(),
  phone: text('phone').notNull().default(''),
  bio: text('bio').notNull().default(''),
  logoKey: text('logo_key'),
  specialties: jsonb('specialties').$type<string[]>().notNull().default([]),
  socials: jsonb('socials').$type<Record<string, string>>().notNull().default({}),
  website: text('website').notNull().default(''),
  billingAddress: text('billing_address').notNull().default(''),
  status: text('status').$type<'active' | 'suspended' | 'banned'>().notNull().default('active'),
  creditBalanceCents: integer('credit_balance_cents').notNull().default(0),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  staffNotes: text('staff_notes').notNull().default(''),
  onboardedAt: ts('onboarded_at'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const vendorMembers = pgTable('vendor_members', {
  id: id(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
  email: text('email').notNull(),
  role: text('role').$type<'owner' | 'member'>().notNull(),
  permissions: jsonb('permissions').$type<Record<string, boolean>>().notNull().default({}),
  status: text('status').$type<'invited' | 'active' | 'removed'>().notNull().default('invited'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('vendor_members_uq').on(t.vendorId, t.email), index('vendor_members_user_idx').on(t.userId)]);

export const vendorDocuments = pgTable('vendor_documents', {
  id: id(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'resale_certificate' | 'tax_id' | 'other'>().notNull(),
  fileKey: text('file_key').notNull(),
  originalName: text('original_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  status: text('status').$type<'pending' | 'verified' | 'rejected'>().notNull().default('pending'),
  reviewNote: text('review_note'),
  reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
  reviewedAt: ts('reviewed_at'),
  createdAt: createdAt(),
});

export const vendorApplications = pgTable('vendor_applications', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'cascade' }),
  message: text('message').notNull().default(''),
  status: text('status').$type<'pending' | 'approved' | 'declined'>().notNull().default('pending'),
  decidedBy: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
  decidedAt: ts('decided_at'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('vendor_applications_uq').on(t.eventId, t.vendorId)]);

export const waitlistEntries = pgTable('waitlist_entries', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'cascade' }),
  notifiedAt: ts('notified_at'),
  createdAt: createdAt(),
}, (t) => [uniqueIndex('waitlist_uq').on(t.eventId, t.vendorId)]);

/* ───────────────────────────── Booking & orders ───────────────────────────── */

export const tableHolds = pgTable('table_holds', {
  id: id(),
  eventTableId: uuid('event_table_id').notNull().references(() => eventTables.id, { onDelete: 'cascade' }),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id, { onDelete: 'cascade' }),
  expiresAt: ts('expires_at').notNull(),
  createdAt: createdAt(),
}, (t) => [index('holds_table_idx').on(t.eventTableId), index('holds_vendor_idx').on(t.vendorId, t.eventId)]);

export type OrderStatus = 'pending' | 'paid' | 'partially_refunded' | 'refunded' | 'cancelled' | 'failed';

export const orders = pgTable('orders', {
  id: id(),
  number: text('number').notNull().unique(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  eventId: uuid('event_id').notNull().references(() => events.id),
  status: text('status').$type<OrderStatus>().notNull().default('pending'),
  subtotalCents: integer('subtotal_cents').notNull(),
  discountCents: integer('discount_cents').notNull().default(0),
  taxCents: integer('tax_cents').notNull().default(0),
  totalCents: integer('total_cents').notNull(),
  creditAppliedCents: integer('credit_applied_cents').notNull().default(0),
  amountDueCents: integer('amount_due_cents').notNull(),
  refundedCents: integer('refunded_cents').notNull().default(0),
  promoCodeId: uuid('promo_code_id'),
  termsAcceptedAt: ts('terms_accepted_at'),
  termsSnapshot: text('terms_snapshot').notNull().default(''),
  paymentProvider: text('payment_provider').notNull().default('dev'),
  paymentMethod: text('payment_method').$type<'card' | 'cash' | 'check' | 'comp' | 'credit' | 'phone' | 'none'>().notNull().default('card'),
  paymentRef: text('payment_ref'),
  source: text('source').$type<'online' | 'staff'>().notNull().default('online'),
  notes: text('notes').notNull().default(''),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  paidAt: ts('paid_at'),
  createdAt: createdAt(),
}, (t) => [index('orders_vendor_idx').on(t.vendorId), index('orders_event_idx').on(t.eventId)]);

export const orderItems = pgTable('order_items', {
  id: id(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'table' | 'addon'>().notNull(),
  eventTableId: uuid('event_table_id').references(() => eventTables.id),
  addonId: uuid('addon_id').references(() => eventAddons.id),
  description: text('description').notNull(),
  unitPriceCents: integer('unit_price_cents').notNull(),
  quantity: integer('quantity').notNull().default(1),
  discountCents: integer('discount_cents').notNull().default(0),
  totalCents: integer('total_cents').notNull(),
});

export const reservations = pgTable('reservations', {
  id: id(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  eventId: uuid('event_id').notNull().references(() => events.id),
  eventTableId: uuid('event_table_id').notNull().references(() => eventTables.id),
  status: text('status').$type<'pending' | 'active' | 'cancelled' | 'transferred'>().notNull().default('pending'),
  amountPaidCents: integer('amount_paid_cents').notNull().default(0),
  cancelledAt: ts('cancelled_at'),
  createdAt: createdAt(),
}, (t) => [
  // The database itself refuses to sell one table twice.
  uniqueIndex('reservations_one_live_per_table').on(t.eventTableId).where(sql`${t.status} in ('pending','active')`),
  index('reservations_vendor_idx').on(t.vendorId),
  index('reservations_event_idx').on(t.eventId),
]);

export const passes = pgTable('passes', {
  id: id(),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id, { onDelete: 'cascade' }),
  nonce: text('nonce').notNull(),
  status: text('status').$type<'valid' | 'void'>().notNull().default('valid'),
  voidReason: text('void_reason'),
  voidedAt: ts('voided_at'),
  createdAt: createdAt(),
}, (t) => [index('passes_reservation_idx').on(t.reservationId)]);

export const checkins = pgTable('checkins', {
  id: id(),
  eventId: uuid('event_id').notNull().references(() => events.id, { onDelete: 'cascade' }),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id, { onDelete: 'cascade' }),
  passId: uuid('pass_id').references(() => passes.id),
  method: text('method').$type<'qr' | 'manual' | 'offline'>().notNull(),
  staffUserId: uuid('staff_user_id').references(() => users.id, { onDelete: 'set null' }),
  note: text('note').notNull().default(''),
  clientScanId: text('client_scan_id').unique(),
  scannedAt: ts('scanned_at').notNull().defaultNow(),
  undoneAt: ts('undone_at'),
  undoneBy: uuid('undone_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [index('checkins_event_idx').on(t.eventId), index('checkins_res_idx').on(t.reservationId)]);

/* ───────────────────────────── Refunds, credits, transfers ───────────────────────────── */

export const refunds = pgTable('refunds', {
  id: id(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  amountCents: integer('amount_cents').notNull(),
  destination: text('destination').$type<'card' | 'credit'>().notNull(),
  reason: text('reason').notNull(),
  suggestedCents: integer('suggested_cents'),
  overrideReason: text('override_reason'),
  providerRef: text('provider_ref'),
  reservationIds: jsonb('reservation_ids').$type<string[]>().notNull().default([]),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const creditLedger = pgTable('credit_ledger', {
  id: id(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  amountCents: integer('amount_cents').notNull(), // + credit issued, - credit used
  reason: text('reason').notNull(),
  refType: text('ref_type'),
  refId: text('ref_id'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
}, (t) => [index('credit_vendor_idx').on(t.vendorId)]);

export const transfers = pgTable('transfers', {
  id: id(),
  fromReservationId: uuid('from_reservation_id').notNull().references(() => reservations.id),
  toReservationId: uuid('to_reservation_id').references(() => reservations.id),
  fromEventTableId: uuid('from_event_table_id').notNull().references(() => eventTables.id),
  toEventTableId: uuid('to_event_table_id').notNull().references(() => eventTables.id),
  fromEventId: uuid('from_event_id').notNull(),
  toEventId: uuid('to_event_id').notNull(),
  originalPaidCents: integer('original_paid_cents').notNull(),
  newPriceCents: integer('new_price_cents').notNull(),
  differenceCents: integer('difference_cents').notNull(),
  resolution: text('resolution').$type<'none' | 'charge_card' | 'payment_link' | 'refund_card' | 'credit'>().notNull(),
  status: text('status').$type<'completed' | 'awaiting_payment' | 'cancelled'>().notNull(),
  providerRef: text('provider_ref'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
  completedAt: ts('completed_at'),
});

export const vendorRequests = pgTable('vendor_requests', {
  id: id(),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  reservationId: uuid('reservation_id').notNull().references(() => reservations.id),
  kind: text('kind').$type<'refund' | 'transfer'>().notNull(),
  message: text('message').notNull().default(''),
  targetEventId: uuid('target_event_id'),
  status: text('status').$type<'open' | 'approved' | 'declined'>().notNull().default('open'),
  resolutionNote: text('resolution_note'),
  resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
  resolvedAt: ts('resolved_at'),
  createdAt: createdAt(),
});

/* ───────────────────────────── Promo codes ───────────────────────────── */

export const promoCodes = pgTable('promo_codes', {
  id: id(),
  code: text('code').notNull().unique(),
  description: text('description').notNull().default(''),
  discountType: text('discount_type').$type<'percent' | 'fixed' | 'free_table' | 'free_addon'>().notNull(),
  amount: integer('amount').notNull().default(0), // percent (0-100) or cents
  usageLimit: integer('usage_limit'),             // null = unlimited
  perVendorLimit: integer('per_vendor_limit'),    // null = unlimited
  usesCount: integer('uses_count').notNull().default(0),
  eventIds: jsonb('event_ids').$type<string[]>().notNull().default([]),
  tierKeys: jsonb('tier_keys').$type<string[]>().notNull().default([]),
  tableIds: jsonb('table_ids').$type<string[]>().notNull().default([]),
  eligibility: text('eligibility').$type<'anyone' | 'specific_vendors' | 'new_vendors'>().notNull().default('anyone'),
  vendorIds: jsonb('vendor_ids').$type<string[]>().notNull().default([]),
  startsAt: ts('starts_at'),
  endsAt: ts('ends_at'),
  minSpendCents: integer('min_spend_cents'),
  minTables: integer('min_tables'),
  stackable: boolean('stackable').notNull().default(false),
  restoreOnRefund: boolean('restore_on_refund').notNull().default(true),
  paused: boolean('paused').notNull().default(false),
  batchId: text('batch_id'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const promoRedemptions = pgTable('promo_redemptions', {
  id: id(),
  promoCodeId: uuid('promo_code_id').notNull().references(() => promoCodes.id),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  vendorId: uuid('vendor_id').notNull().references(() => vendors.id),
  discountCents: integer('discount_cents').notNull(),
  reversedAt: ts('reversed_at'),
  createdAt: createdAt(),
}, (t) => [index('redemptions_code_idx').on(t.promoCodeId)]);

/* ───────────────────────────── Communications ───────────────────────────── */

export const emailOutbox = pgTable('email_outbox', {
  id: id(),
  toEmail: text('to_email').notNull(),
  toName: text('to_name'),
  subject: text('subject').notNull(),
  html: text('html').notNull(),
  text: text('text').notNull(),
  stream: text('stream').$type<'transactional' | 'bulk'>().notNull(),
  templateKey: text('template_key'),
  blastId: uuid('blast_id'),
  provider: text('provider').notNull(),
  status: text('status').$type<'queued' | 'sent' | 'failed'>().notNull().default('queued'),
  error: text('error'),
  sentAt: ts('sent_at'),
  createdAt: createdAt(),
}, (t) => [index('outbox_created_idx').on(t.createdAt)]);

export type Segment =
  | { type: 'all_vendors' }
  | { type: 'event_vendors'; eventId: string }
  | { type: 'unpaid'; eventId: string }
  | { type: 'not_checked_in'; eventId: string }
  | { type: 'tier'; eventId: string; tierKey: string }
  | { type: 'past_not_booked'; pastEventId: string; nextEventId: string };

export const emailBlasts = pgTable('email_blasts', {
  id: id(),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  segment: jsonb('segment').$type<Segment>().notNull(),
  isMarketing: boolean('is_marketing').notNull().default(false),
  status: text('status').$type<'draft' | 'scheduled' | 'sent'>().notNull().default('draft'),
  scheduledFor: ts('scheduled_for'),
  sentAt: ts('sent_at'),
  recipientCount: integer('recipient_count').notNull().default(0),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const automationRules = pgTable('automation_rules', {
  id: id(),
  name: text('name').notNull(),
  trigger: text('trigger').$type<'before_event' | 'after_event' | 'abandoned_hold'>().notNull(),
  offsetHours: integer('offset_hours').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  disabledEventIds: jsonb('disabled_event_ids').$type<string[]>().notNull().default([]),
  createdAt: createdAt(),
});

export const automationRuns = pgTable('automation_runs', {
  id: id(),
  ruleId: uuid('rule_id').notNull().references(() => automationRules.id, { onDelete: 'cascade' }),
  dedupeKey: text('dedupe_key').notNull().unique(),
  createdAt: createdAt(),
});

export const announcements = pgTable('announcements', {
  id: id(),
  eventId: uuid('event_id').references(() => events.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  body: text('body').notNull(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

export const uploads = pgTable('uploads', {
  id: id(),
  key: text('key').notNull().unique(),
  ownerUserId: uuid('owner_user_id').references(() => users.id, { onDelete: 'set null' }),
  visibility: text('visibility').$type<'public' | 'private'>().notNull(),
  purpose: text('purpose').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  originalName: text('original_name').notNull(),
  vendorId: uuid('vendor_id'),
  createdAt: createdAt(),
});
