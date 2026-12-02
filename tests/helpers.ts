import { eq } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { userRoles, users, vendorMembers, vendors, eventTables, emailOutbox } from '@/server/db/schema';
import { loadStaffActor, loadVendorActor } from '@/server/auth/rbac';
import { ensureRoleCatalog } from '@/server/services/staff';
import { createEvent, setStatus } from '@/server/services/events';
import { getPlan, savePlan } from '@/server/services/floorplans';
import type { PlanObject } from '@/shared/floorplan';
import type { StaffRoleKey } from '@/shared/permissions';

let seq = 0;
const uid = () => `${Date.now().toString(36)}${(++seq).toString(36)}`;
let catalog = false;

export async function staff(role: StaffRoleKey = 'super_admin') {
  if (!catalog) { await ensureRoleCatalog(); catalog = true; }
  const [u] = await db.insert(users).values({ email: `staff-${uid()}@t.dev`, name: `Staff ${role}`, kind: 'staff', passwordHash: null }).returning();
  await db.insert(userRoles).values({ userId: u.id, roleKey: role });
  return (await loadStaffActor(u.id))!;
}

export async function vendor(opts: { verified?: boolean; name?: string } = {}) {
  const id = uid();
  const [u] = await db.insert(users).values({ email: `v-${id}@t.dev`, name: `Vendor ${id}`, kind: 'vendor', emailVerifiedAt: opts.verified === false ? null : new Date() }).returning();
  const [v] = await db.insert(vendors).values({ slug: `v-${id}`, businessName: opts.name ?? `Biz ${id}`, contactEmail: u.email }).returning();
  await db.insert(vendorMembers).values({ vendorId: v.id, userId: u.id, email: u.email, role: 'owner', status: 'active' });
  return (await loadVendorActor(u.id))!;
}

export const table = (label: string, x: number, extra: Partial<PlanObject> = {}): PlanObject => ({ id: `t-${label}`, kind: 'table', shape: 'rect', x, y: 10, w: 8, h: 2.5, rotation: 0, layer: 'tables', z: 0, label, sellable: true, tierKey: 'standard', chairs: 2, staffStatus: 'available', ...extra });

export async function eventWithTables(admin: Awaited<ReturnType<typeof staff>>, labels = ['A1', 'A2', 'A3', 'A4', 'B1'], opts: { open?: boolean; earlyBird?: boolean; startsInDays?: number } = {}) {
  const start = new Date(Date.now() + (opts.startsInDays ?? 40) * 86_400_000);
  const ev = await createEvent(admin, {
    name: `Test Show ${uid()}`, city: 'Dallas', state: 'TX', timezone: 'America/Chicago', startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 8 * 3600_000).toISOString(),
    showHours: '', description: '', maxTablesPerVendor: 3, purchaseMode: 'instant', cancellationPolicy: 'policy', transferPolicy: 'policy', taxRateBps: 0, widthFt: 100, lengthFt: 60,
    earlyBirdEndsAt: opts.earlyBird ? new Date(Date.now() + 86_400_000).toISOString() : null,
  });
  const plan = await getPlan(ev.floorPlanId);
  await savePlan(admin, plan.id, { document: { version: 1, settings: plan.document.settings, objects: labels.map((l, i) => table(l, 10 + i * 9, l.startsWith('B') ? { tierKey: 'premium' } : {})) }, widthFt: 100, lengthFt: 60, expectedRevision: plan.revision });
  if (opts.open !== false) await setStatus(admin, ev.id, 'sales_open');
  const tables = await db.select().from(eventTables).where(eq(eventTables.eventId, ev.id));
  return { ev, plan: await getPlan(ev.floorPlanId), t: Object.fromEntries(tables.map((x) => [x.label, x.id])) as Record<string, string> };
}

export async function lastEmailTo(email: string) {
  const rows = await db.select().from(emailOutbox).where(eq(emailOutbox.toEmail, email));
  return rows.sort((a, b) => +b.createdAt - +a.createdAt)[0];
}
