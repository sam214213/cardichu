import { z } from 'zod';

const ft = z.number().finite().min(-5000).max(5000);
const size = z.number().finite().min(0.1).max(2000);

export const planObjectSchema = z.object({
  id: z.string().min(1).max(64),
  kind: z.enum(['table', 'wall', 'door', 'entrance', 'stage', 'pillar', 'restroom', 'staff_area', 'food_court', 'trade_area', 'zone', 'no_walk', 'aisle', 'label']),
  shape: z.enum(['rect', 'round', 'half_round', 'L', 'U', 'T', 'island', 'polygon']),
  x: ft, y: ft, w: size, h: size,
  rotation: z.number().finite().min(-3600).max(3600),
  points: z.array(z.number().finite()).max(400).optional(),
  armFt: z.number().finite().min(0.1).max(500).optional(),
  label: z.string().max(60).optional(),
  groupId: z.string().max(64).nullable().optional(),
  unitId: z.string().max(64).nullable().optional(),
  locked: z.boolean().optional(),
  layer: z.enum(['zones', 'structure', 'tables', 'labels']),
  z: z.number().int().min(-100000).max(100000),
  sellable: z.boolean().optional(),
  tierKey: z.string().max(40).optional(),
  priceOverrideCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
  chairs: z.number().int().min(0).max(40).optional(),
  chairSide: z.enum(['front', 'back', 'both']).optional(),
  customerSide: z.enum(['front', 'back', 'left', 'right']).optional(),
  inclusions: z.array(z.string().max(40)).max(20).optional(),
  staffStatus: z.enum(['available', 'blocked', 'reserved', 'not_for_sale']).optional(),
});

export const planDocumentSchema = z.object({
  version: z.literal(1),
  objects: z.array(planObjectSchema).max(5000),
  settings: z.object({ gridFt: z.number().min(0.25).max(50), snap: z.boolean(), minAisleFt: z.number().min(1).max(30), showGrid: z.boolean() }),
});

export const backgroundSchema = z.object({
  fileKey: z.string().max(300), url: z.string().max(400),
  xFt: ft, yFt: ft, widthFt: size, heightFt: size, opacity: z.number().min(0).max(1), locked: z.boolean(),
}).nullable();

export const savePlanSchema = z.object({
  document: planDocumentSchema,
  widthFt: z.number().min(10).max(2000),
  lengthFt: z.number().min(10).max(2000),
  background: backgroundSchema.optional(),
  expectedRevision: z.number().int().min(1),
  name: z.string().min(1).max(120).optional(),
});

const isoDate = z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/));
const optDate = isoDate.nullable().optional();

export const eventInputSchema = z.object({
  name: z.string().min(3).max(120),
  city: z.string().min(2).max(80),
  state: z.string().min(2).max(2).transform((s) => s.toUpperCase()),
  venueId: z.string().uuid().nullable().optional(),
  timezone: z.string().min(3).max(64).default('America/Chicago'),
  startsAt: isoDate,
  endsAt: isoDate,
  showHours: z.string().max(120).default(''),
  loadInAt: optDate, loadOutAt: optDate,
  description: z.string().max(5000).default(''),
  bannerKey: z.string().max(300).nullable().optional(),
  salesOpenAt: optDate, salesCloseAt: optDate,
  maxTablesPerVendor: z.number().int().min(1).max(50).default(4),
  purchaseMode: z.enum(['instant', 'approval']).default('instant'),
  cancellationPolicy: z.string().max(4000).default(''),
  transferPolicy: z.string().max(4000).default(''),
  refundRules: z.array(z.object({ daysBefore: z.number().int().min(0).max(365), percent: z.number().int().min(0).max(100) })).max(10).optional(),
  earlyBirdEndsAt: optDate, lateStartsAt: optDate,
  taxRateBps: z.number().int().min(0).max(3000).default(0),
});

export const createEventSchema = eventInputSchema.extend({
  templatePlanId: z.string().uuid().nullable().optional(),
  widthFt: z.number().min(20).max(2000).default(120),
  lengthFt: z.number().min(20).max(2000).default(80),
});

export const tierSchema = z.object({
  key: z.string().regex(/^[a-z0-9_]{2,40}$/), name: z.string().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  priceEarlyCents: z.number().int().min(0).nullable(), priceRegularCents: z.number().int().min(0), priceLateCents: z.number().int().min(0).nullable(),
});

export const addonSchema = z.object({
  name: z.string().min(1).max(80), description: z.string().max(300).default(''),
  priceCents: z.number().int().min(0).max(1_000_000), maxPerOrder: z.number().int().min(1).max(50).default(4), active: z.boolean().default(true),
});

export const venueSchema = z.object({
  name: z.string().min(2).max(120), address: z.string().max(200).default(''), city: z.string().min(2).max(80),
  state: z.string().length(2).transform((s) => s.toUpperCase()), zip: z.string().max(12).default(''),
  mapUrl: z.string().url().max(500).nullable().optional().or(z.literal('').transform(() => null)),
  loadInInstructions: z.string().max(3000).default(''), parking: z.string().max(2000).default(''),
});

export const promoSchema = z.object({
  code: z.string().regex(/^[A-Za-z0-9_-]{3,32}$/).transform((s) => s.toUpperCase()),
  description: z.string().max(200).default(''),
  discountType: z.enum(['percent', 'fixed', 'free_table', 'free_addon']),
  amount: z.number().int().min(0).max(10_000_000).default(0),
  usageLimit: z.number().int().min(1).nullable().default(null),
  perVendorLimit: z.number().int().min(1).nullable().default(1),
  eventIds: z.array(z.string().uuid()).default([]),
  tierKeys: z.array(z.string()).default([]),
  tableIds: z.array(z.string().uuid()).default([]),
  eligibility: z.enum(['anyone', 'specific_vendors', 'new_vendors']).default('anyone'),
  vendorIds: z.array(z.string().uuid()).default([]),
  startsAt: optDate, endsAt: optDate,
  minSpendCents: z.number().int().min(0).nullable().default(null),
  minTables: z.number().int().min(1).nullable().default(null),
  stackable: z.boolean().default(false),
  restoreOnRefund: z.boolean().default(true),
}).refine((p) => p.discountType !== 'percent' || (p.amount > 0 && p.amount <= 100), { message: 'Percentage must be between 1 and 100', path: ['amount'] })
  .refine((p) => p.discountType !== 'fixed' || p.amount > 0, { message: 'Enter a discount amount', path: ['amount'] });

export const toDate = (v: string | null | undefined) => (v ? new Date(v) : null);
