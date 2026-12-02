import { describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { eventTables } from '@/server/db/schema';
import { createVersion, getPlan, listVersions, restoreVersion, saveAsTemplate, savePlan, planUnits } from '@/server/services/floorplans';
import { createEvent } from '@/server/services/events';
import { holdTables } from '@/server/services/booking';
import { shapePoints, nextLabel, gridLabel } from '@/shared/floorplan';
import { staff, vendor, eventWithTables, table } from './helpers';

describe('floor plan designer persistence', () => {
  it('saves and reloads the exact document and bumps the revision', async () => {
    const admin = await staff('event_manager');
    const { plan } = await eventWithTables(admin, ['A1', 'A2']);
    const doc = { ...plan.document, objects: [...plan.document.objects, { id: 'stage1', kind: 'stage' as const, shape: 'rect' as const, x: 50, y: 5, w: 20, h: 8, rotation: 15, layer: 'structure' as const, z: 9, label: 'Stage' }] };
    const r = await savePlan(admin, plan.id, { document: doc, widthFt: 110, lengthFt: 70, expectedRevision: plan.revision });
    const reloaded = await getPlan(plan.id);
    expect(r.revision).toBe(plan.revision + 1);
    expect(reloaded.document).toEqual(doc);
    expect(reloaded.widthFt).toBe(110);
  });
  it('rejects a stale save (optimistic concurrency)', async () => {
    const admin = await staff();
    const { plan } = await eventWithTables(admin, ['A1']);
    await savePlan(admin, plan.id, { document: plan.document, widthFt: 100, lengthFt: 60, expectedRevision: plan.revision });
    await expect(savePlan(admin, plan.id, { document: plan.document, widthFt: 100, lengthFt: 60, expectedRevision: plan.revision })).rejects.toThrow(/Someone else saved/);
  });
  it('syncs sellable units, merges unitId tables and warns on duplicate labels', async () => {
    const admin = await staff();
    const { plan, ev } = await eventWithTables(admin, ['A1']);
    const objects = [table('A1', 10), table('M1', 20, { unitId: 'u1' }), { ...table('M1', 28, { unitId: 'u1' }), id: 't-M1b' }, { ...table('A1', 40), id: 'dup' }];
    const r = await savePlan(admin, plan.id, { document: { ...plan.document, objects }, widthFt: 100, lengthFt: 60, expectedRevision: plan.revision });
    expect(r.sellableUnits).toBe(3);
    expect(r.warnings.join(' ')).toMatch(/Duplicate table label "A1"/);
    const rows = await db.select().from(eventTables).where(and(eq(eventTables.eventId, ev.id), eq(eventTables.unitKey, 'u1')));
    expect(rows[0].widthFt).toBe(16); // merged unit
  });
  it('refuses to delete a table that is on hold or sold', async () => {
    const admin = await staff();
    const { plan, ev, t } = await eventWithTables(admin, ['A1', 'A2']);
    await holdTables(await vendor(), ev.id, [t.A1]);
    const objects = plan.document.objects.filter((o) => o.label !== 'A1');
    await expect(savePlan(admin, plan.id, { document: { ...plan.document, objects }, widthFt: 100, lengthFt: 60, expectedRevision: plan.revision })).rejects.toThrow(/A1 are sold or on hold/);
  });
  it('restores named versions and clones templates into new events with commerce reset', async () => {
    const admin = await staff();
    const { plan } = await eventWithTables(admin, ['A1', 'A2', 'A3']);
    await createVersion(admin, plan.id, 'Three tables');
    const fresh = await getPlan(plan.id);
    await savePlan(admin, plan.id, { document: { ...fresh.document, objects: fresh.document.objects.slice(0, 1).map((o) => ({ ...o, staffStatus: 'blocked' as const })) }, widthFt: 100, lengthFt: 60, expectedRevision: fresh.revision });
    const [v] = await listVersions(plan.id);
    await restoreVersion(admin, plan.id, v.id);
    expect((await getPlan(plan.id)).document.objects).toHaveLength(3);
    const tpl = await saveAsTemplate(admin, plan.id, { name: 'Hall template' });
    expect(tpl.isTemplate).toBe(true);
    const ev2 = await createEvent(admin, { name: 'From template', city: 'Austin', state: 'TX', timezone: 'America/Chicago', startsAt: new Date(Date.now() + 9e8).toISOString(), endsAt: new Date(Date.now() + 9.3e8).toISOString(), showHours: '', description: '', maxTablesPerVendor: 2, purchaseMode: 'instant', cancellationPolicy: '', transferPolicy: '', taxRateBps: 0, widthFt: 50, lengthFt: 50, templatePlanId: tpl.id });
    const rows = await db.select().from(eventTables).where(eq(eventTables.eventId, ev2.id));
    expect(rows.map((r) => r.label).sort()).toEqual(['A1', 'A2', 'A3']);
    expect(rows.every((r) => r.staffStatus === 'available')).toBe(true);
  });
  it('generates compound shapes, labels and units', () => {
    expect(shapePoints({ shape: 'L', w: 10, h: 10, armFt: 3 })).toHaveLength(12);
    expect(shapePoints({ shape: 'U', w: 10, h: 10, armFt: 3 })).toHaveLength(16);
    expect(shapePoints({ shape: 'rect', w: 1, h: 1 })).toBeNull();
    expect(nextLabel('A3', new Set(['A4']))).toBe('A5');
    expect(gridLabel(1, 4)).toBe('B5');
    expect(planUnits({ version: 1, settings: { gridFt: 1, snap: true, minAisleFt: 3, showGrid: true }, objects: [table('X1', 0, { sellable: false })] }).units).toHaveLength(0);
  });
});
