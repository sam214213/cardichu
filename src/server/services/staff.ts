import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '@/server/db/client';
import { auditLogs, permissions, rolePermissions, roles, settings, userRoles, users } from '@/server/db/schema';
import { badRequest, conflict, forbidden, notFound } from '@/server/lib/errors';
import { appUrl, containsPattern, prefixPattern } from '@/server/lib/util';
import { sendEmail } from '@/server/adapters/email';
import { revokeUserSessions } from '@/server/auth/session';
import { ALL_PERMISSIONS, ROLE_DEFINITIONS, STAFF_ROLES, type Permission, type StaffRoleKey } from '@/shared/permissions';
import type { StaffActor } from '@/server/auth/actors';
import { createStaffInviteToken } from './auth';
import { templates } from './email-templates';
import { audit } from './audit';

export async function listStaff() {
  const rows = await db.select({ id: users.id, name: users.name, email: users.email, status: users.status, totpEnabled: users.totpEnabled, lastLoginAt: users.lastLoginAt, roles: sql<string[]>`coalesce(array_agg(${userRoles.roleKey}) filter (where ${userRoles.roleKey} is not null), '{}')` })
    .from(users).leftJoin(userRoles, eq(userRoles.userId, users.id)).where(eq(users.kind, 'staff')).groupBy(users.id).orderBy(users.name);
  return rows;
}

export async function inviteStaff(actor: StaffActor, input: { email: string; name: string; roles: StaffRoleKey[] }) {
  if (!input.roles.length) throw badRequest('Pick at least one role.');
  if (input.roles.includes('super_admin') && !actor.roles.includes('super_admin')) throw forbidden('Only a Super Admin can grant Super Admin.');
  const email = input.email.trim().toLowerCase();
  const [exists] = await db.select({ id: users.id }).from(users).where(and(eq(users.email, email), eq(users.kind, 'staff')));
  if (exists) throw conflict('A staff account with this email already exists.');
  const [u] = await db.insert(users).values({ email, name: input.name, kind: 'staff', status: 'invited' }).returning();
  await db.insert(userRoles).values(input.roles.map((roleKey) => ({ userId: u.id, roleKey })));
  const token = await createStaffInviteToken(u.id);
  await sendEmail({ to: email, toName: input.name, stream: 'transactional', templateKey: 'staff_invite', ...templates.staffInvite({ role: input.roles.map((r) => ROLE_DEFINITIONS[r].name).join(', '), url: appUrl(`/staff/activate?token=${token}`) }) });
  await audit(null, { actor, action: 'staff.invite', entityType: 'user', entityId: u.id, summary: `Invited ${email} as ${input.roles.join(', ')}` });
  return u;
}

export async function setStaffRoles(actor: StaffActor, userId: string, roleKeys: StaffRoleKey[]) {
  if (roleKeys.some((r) => !STAFF_ROLES.includes(r))) throw badRequest('Unknown role.');
  if (userId === actor.userId && actor.roles.includes('super_admin') && !roleKeys.includes('super_admin')) throw badRequest("You can't remove your own Super Admin role.");
  if (roleKeys.includes('super_admin') && !actor.roles.includes('super_admin')) throw forbidden('Only a Super Admin can grant Super Admin.');
  await db.transaction(async (tx) => {
    await tx.delete(userRoles).where(eq(userRoles.userId, userId));
    if (roleKeys.length) await tx.insert(userRoles).values(roleKeys.map((roleKey) => ({ userId, roleKey })));
    await audit(tx, { actor, action: 'staff.roles', entityType: 'user', entityId: userId, summary: `Set roles: ${roleKeys.join(', ') || 'none'}` });
  });
}

export async function setStaffActive(actor: StaffActor, userId: string, active: boolean) {
  if (userId === actor.userId) throw badRequest("You can't deactivate yourself.");
  const [u] = await db.update(users).set({ status: active ? 'active' : 'disabled' }).where(and(eq(users.id, userId), eq(users.kind, 'staff'))).returning();
  if (!u) throw notFound('Staff member');
  if (!active) await revokeUserSessions(userId); // access ends immediately
  await audit(null, { actor, action: active ? 'staff.reactivate' : 'staff.deactivate', entityType: 'user', entityId: userId, summary: `${active ? 'Reactivated' : 'Deactivated'} ${u.email}` });
}

export async function roleMatrix() {
  const rs = await db.select().from(roles).where(eq(roles.scope, 'staff'));
  const rp = await db.select().from(rolePermissions);
  const ps = await db.select().from(permissions);
  return { roles: rs, permissions: ps, grants: rp };
}

export async function setRolePermissions(actor: StaffActor, roleKey: string, perms: Permission[]) {
  if (roleKey === 'super_admin') throw badRequest('Super Admin always has every permission.');
  if (perms.some((p) => !ALL_PERMISSIONS.includes(p))) throw badRequest('Unknown permission.');
  const [r] = await db.select().from(roles).where(and(eq(roles.key, roleKey), eq(roles.scope, 'staff')));
  if (!r) throw notFound('Role');
  await db.transaction(async (tx) => {
    await tx.delete(rolePermissions).where(eq(rolePermissions.roleKey, roleKey));
    if (perms.length) await tx.insert(rolePermissions).values(perms.map((p) => ({ roleKey, permissionKey: p })));
    await audit(tx, { actor, action: 'roles.update', entityType: 'role', entityId: roleKey, summary: `Updated ${r.name} permissions (${perms.length})`, data: { perms } });
  });
}

export async function auditLog(f: { q?: string; actor?: string; action?: string; entityType?: string; limit?: number }) {
  const conds = [];
  if (f.q) conds.push(or(ilike(auditLogs.summary, containsPattern(f.q)), ilike(auditLogs.actorLabel, containsPattern(f.q)))!);
  if (f.action) conds.push(ilike(auditLogs.action, prefixPattern(f.action)));
  if (f.entityType) conds.push(eq(auditLogs.entityType, f.entityType));
  if (f.actor) conds.push(ilike(auditLogs.actorLabel, containsPattern(f.actor)));
  return db.select().from(auditLogs).where(conds.length ? and(...conds) : undefined).orderBy(desc(auditLogs.createdAt)).limit(f.limit ?? 200);
}

export const DEFAULT_SETTINGS = { businessName: 'Cardichu', supportEmail: 'support@cardichu.example', defaultCancellationPolicy: 'Full refund 30+ days before the show, 50% 14–29 days before, no refunds within 14 days.', defaultTransferPolicy: 'Table moves are free when the new table costs the same; price differences are charged or refunded.', salesTaxNote: 'Sales tax on table fees: not collected (confirm per state).' };
export async function getSettings() {
  const [row] = await db.select().from(settings).where(eq(settings.key, 'business'));
  return { ...DEFAULT_SETTINGS, ...((row?.value as object) ?? {}) } as typeof DEFAULT_SETTINGS;
}
export async function saveSettings(actor: StaffActor, value: typeof DEFAULT_SETTINGS) {
  await db.insert(settings).values({ key: 'business', value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  await audit(null, { actor, action: 'settings.update', entityType: 'settings', entityId: 'business', summary: 'Updated business settings' });
  return value;
}

/** Seed / repair the role-permission tables from the code catalogue (idempotent). */
export async function ensureRoleCatalog() {
  for (const [key, desc] of Object.entries((await import('@/shared/permissions')).PERMISSIONS)) await db.insert(permissions).values({ key, description: desc }).onConflictDoNothing();
  for (const [key, def] of Object.entries(ROLE_DEFINITIONS)) {
    await db.insert(roles).values({ key, name: def.name, description: def.description, scope: def.scope }).onConflictDoNothing();
    if (def.permissions.length) await db.insert(rolePermissions).values(def.permissions.map((p) => ({ roleKey: key, permissionKey: p }))).onConflictDoNothing();
  }
  // super admin always gets new permissions
  await db.insert(rolePermissions).values(ALL_PERMISSIONS.map((p) => ({ roleKey: 'super_admin', permissionKey: p }))).onConflictDoNothing();
  return inArray;
}
