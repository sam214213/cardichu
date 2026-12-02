import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { db, type Executor, type Tx } from '@/server/db/client';
import { eventTables, floorPlans, floorPlanVersions, reservations, tableHolds, venues } from '@/server/db/schema';
import { conflict, notFound } from '@/server/lib/errors';
import { emptyPlan, unitKeyOf, type PlanBackground, type PlanDocument, type PlanObject } from '@/shared/floorplan';
import type { StaffActor } from '@/server/auth/actors';
import { audit } from './audit';
import { notifyMapChanged } from './realtime';

export async function getPlan(id: string, x: Executor = db) {
  const [p] = await x.select().from(floorPlans).where(eq(floorPlans.id, id));
  if (!p) throw notFound('Floor plan');
  return p;
}

export async function createPlan(x: Executor, input: { name: string; venueId?: string | null; eventId?: string | null; isTemplate?: boolean; widthFt: number; lengthFt: number; document?: PlanDocument; background?: PlanBackground | null; updatedBy?: string | null }) {
  const [p] = await x.insert(floorPlans).values({
    name: input.name, venueId: input.venueId ?? null, eventId: input.eventId ?? null, isTemplate: !!input.isTemplate,
    widthFt: input.widthFt, lengthFt: input.lengthFt, document: input.document ?? emptyPlan(), background: input.background ?? null, updatedBy: input.updatedBy ?? null,
  }).returning();
  return p;
}

interface UnitSpec { unitKey: string; label: string; tierKey: string; shape: string; widthFt: number; depthFt: number; chairs: number; inclusions: string[]; priceOverrideCents: number | null; staffStatus: 'available' | 'blocked' | 'reserved' | 'not_for_sale' }

/** Collapse sellable plan objects into sellable units (merged tables share a unitId). */
export function planUnits(doc: PlanDocument): { units: UnitSpec[]; warnings: string[] } {
  const byKey = new Map<string, PlanObject[]>();
  for (const o of doc.objects) {
    if (o.kind !== 'table' || o.sellable === false) continue;
    const k = unitKeyOf(o);
    byKey.set(k, [...(byKey.get(k) ?? []), o]);
  }
  const units: UnitSpec[] = [];
  const labelCount = new Map<string, number>();
  for (const [unitKey, members] of byKey) {
    const lead = members[0];
    const label = (lead.label || 'Unlabeled').trim();
    labelCount.set(label, (labelCount.get(label) ?? 0) + 1);
    units.push({
      unitKey, label, tierKey: lead.tierKey ?? 'standard',
      shape: members.length > 1 ? 'merged' : lead.shape,
      widthFt: members.reduce((s, m) => s + m.w, 0), depthFt: Math.max(...members.map((m) => m.h)),
      chairs: members.reduce((s, m) => s + (m.chairs ?? 0), 0),
      inclusions: [...new Set(members.flatMap((m) => m.inclusions ?? []))],
      priceOverrideCents: lead.priceOverrideCents ?? null,
      staffStatus: lead.staffStatus ?? 'available',
    });
  }
  const warnings = [...labelCount].filter(([, n]) => n > 1).map(([l]) => `Duplicate table label "${l}" — give each table a unique number before sales open.`);
  if (units.some((u) => u.label === 'Unlabeled')) warnings.push('Some tables have no number yet.');
  return { units, warnings };
}

/** Keep event_tables (commerce state) in step with the plan document, refusing to drop a table that is sold or held. */
export async function syncEventTables(tx: Tx, eventId: string, doc: PlanDocument) {
  const { units, warnings } = planUnits(doc);
  const keys = new Set(units.map((u) => u.unitKey));
  const existing = await tx.select().from(eventTables).where(eq(eventTables.eventId, eventId));
  const removed = existing.filter((t) => t.active && !keys.has(t.unitKey));
  if (removed.length) {
    const ids = removed.map((r) => r.id);
    const live = await tx.select({ id: reservations.eventTableId }).from(reservations)
      .where(and(inArray(reservations.eventTableId, ids), inArray(reservations.status, ['pending', 'active'])));
    const held = await tx.select({ id: tableHolds.eventTableId }).from(tableHolds)
      .where(and(inArray(tableHolds.eventTableId, ids), gt(tableHolds.expiresAt, new Date())));
    const blocked = new Set([...live, ...held].map((r) => r.id));
    const offenders = removed.filter((r) => blocked.has(r.id)).map((r) => r.label);
    if (offenders.length) throw conflict(`Tables ${offenders.join(', ')} are sold or on hold. Move or refund the vendor before removing them from the plan.`, { labels: offenders });
    await tx.update(eventTables).set({ active: false, updatedAt: new Date() }).where(inArray(eventTables.id, ids));
  }
  for (const u of units) {
    await tx.insert(eventTables).values({ eventId, ...u }).onConflictDoUpdate({
      target: [eventTables.eventId, eventTables.unitKey],
      set: { label: u.label, tierKey: u.tierKey, shape: u.shape, widthFt: u.widthFt, depthFt: u.depthFt, chairs: u.chairs, inclusions: u.inclusions, priceOverrideCents: u.priceOverrideCents, staffStatus: u.staffStatus, active: true, updatedAt: new Date() },
    });
  }
  await notifyMapChanged(tx, eventId); // layout, prices or staff statuses may have changed
  return { warnings, unitCount: units.length };
}

export async function savePlan(actor: StaffActor, id: string, input: { document: PlanDocument; widthFt: number; lengthFt: number; background?: PlanBackground | null; expectedRevision: number; name?: string }) {
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(floorPlans).where(eq(floorPlans.id, id)).for('update');
    if (!p) throw notFound('Floor plan');
    if (p.revision !== input.expectedRevision) {
      throw conflict(`Someone else saved this plan (revision ${p.revision}) after you opened it. Reload to get their changes.`, { currentRevision: p.revision });
    }
    let sync = { warnings: [] as string[], unitCount: 0 };
    if (p.eventId) sync = await syncEventTables(tx, p.eventId, input.document);
    const [saved] = await tx.update(floorPlans).set({
      document: input.document, widthFt: input.widthFt, lengthFt: input.lengthFt,
      background: input.background === undefined ? p.background : input.background,
      name: input.name ?? p.name, revision: p.revision + 1, updatedBy: actor.userId, updatedAt: new Date(),
    }).where(eq(floorPlans.id, id)).returning();
    return { revision: saved.revision, updatedAt: saved.updatedAt, warnings: sync.warnings, sellableUnits: sync.unitCount };
  });
}

export async function createVersion(actor: StaffActor, planId: string, name: string) {
  const p = await getPlan(planId);
  const [v] = await db.insert(floorPlanVersions).values({ floorPlanId: p.id, name, revision: p.revision, document: p.document, background: p.background, widthFt: p.widthFt, lengthFt: p.lengthFt, createdBy: actor.userId }).returning();
  await audit(null, { actor, action: 'floorplan.version', entityType: 'floor_plan', entityId: p.id, summary: `Saved version "${name}" of ${p.name}` });
  return v;
}

export async function listVersions(planId: string) {
  return db.select({ id: floorPlanVersions.id, name: floorPlanVersions.name, revision: floorPlanVersions.revision, createdAt: floorPlanVersions.createdAt })
    .from(floorPlanVersions).where(eq(floorPlanVersions.floorPlanId, planId)).orderBy(desc(floorPlanVersions.createdAt));
}

export async function restoreVersion(actor: StaffActor, planId: string, versionId: string) {
  const [v] = await db.select().from(floorPlanVersions).where(and(eq(floorPlanVersions.id, versionId), eq(floorPlanVersions.floorPlanId, planId)));
  if (!v) throw notFound('Version');
  const p = await getPlan(planId);
  const res = await savePlan(actor, planId, { document: v.document, widthFt: v.widthFt, lengthFt: v.lengthFt, background: v.background, expectedRevision: p.revision });
  await audit(null, { actor, action: 'floorplan.restore', entityType: 'floor_plan', entityId: planId, summary: `Restored version "${v.name}"` });
  return res;
}

/** Strip event-specific commerce settings so a layout can be reused at the next show. */
export function resetCommerce(doc: PlanDocument): PlanDocument {
  return { ...doc, objects: doc.objects.map((o) => (o.kind === 'table' ? { ...o, staffStatus: 'available' as const } : o)) };
}

export async function saveAsTemplate(actor: StaffActor, planId: string, input: { name: string; venueId?: string | null }) {
  const p = await getPlan(planId);
  const t = await createPlan(db, { name: input.name, venueId: input.venueId ?? p.venueId, isTemplate: true, widthFt: p.widthFt, lengthFt: p.lengthFt, document: resetCommerce(p.document), background: p.background, updatedBy: actor.userId });
  await audit(null, { actor, action: 'floorplan.template', entityType: 'floor_plan', entityId: t.id, summary: `Saved "${p.name}" as venue template "${input.name}"` });
  return t;
}

export async function listTemplates() {
  return db.select({ id: floorPlans.id, name: floorPlans.name, venueId: floorPlans.venueId, venueName: venues.name, widthFt: floorPlans.widthFt, lengthFt: floorPlans.lengthFt, updatedAt: floorPlans.updatedAt, objectCount: sql<number>`jsonb_array_length(${floorPlans.document}->'objects')` })
    .from(floorPlans).leftJoin(venues, eq(venues.id, floorPlans.venueId)).where(eq(floorPlans.isTemplate, true)).orderBy(desc(floorPlans.updatedAt));
}

export async function deleteTemplate(actor: StaffActor, id: string) {
  const p = await getPlan(id);
  if (!p.isTemplate) throw conflict('Only templates can be deleted. Event floor plans belong to their event.');
  await db.delete(floorPlans).where(eq(floorPlans.id, id));
  await audit(null, { actor, action: 'floorplan.template_delete', entityType: 'floor_plan', entityId: id, summary: `Deleted template ${p.name}` });
}
