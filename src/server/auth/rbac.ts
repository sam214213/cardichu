import { and, eq, inArray } from 'drizzle-orm';
import { db, type Executor } from '@/server/db/client';
import { rolePermissions, userRoles, users, vendorMembers } from '@/server/db/schema';
import type { Permission } from '@/shared/permissions';
import { forbidden } from '@/server/lib/errors';
import type { StaffActor, VendorActor } from './actors';

export async function loadStaffActor(userId: string, x: Executor = db): Promise<StaffActor | null> {
  const [u] = await x.select().from(users).where(and(eq(users.id, userId), eq(users.kind, 'staff'), eq(users.status, 'active')));
  if (!u) return null;
  const roleRows = await x.select({ roleKey: userRoles.roleKey }).from(userRoles).where(eq(userRoles.userId, userId));
  const roleKeys = roleRows.map((r) => r.roleKey);
  const perms = roleKeys.length
    ? await x.select({ p: rolePermissions.permissionKey }).from(rolePermissions).where(inArray(rolePermissions.roleKey, roleKeys))
    : [];
  return { kind: 'staff', userId: u.id, name: u.name, email: u.email, roles: roleKeys, permissions: new Set(perms.map((p) => p.p as Permission)), totpEnabled: u.totpEnabled };
}

export async function loadVendorActor(userId: string, x: Executor = db): Promise<VendorActor | null> {
  const [u] = await x.select().from(users).where(and(eq(users.id, userId), eq(users.kind, 'vendor'), eq(users.status, 'active')));
  if (!u) return null;
  const [m] = await x.select().from(vendorMembers).where(and(eq(vendorMembers.userId, userId), eq(vendorMembers.status, 'active'))).limit(1);
  return {
    kind: 'vendor', userId: u.id, name: u.name, email: u.email,
    vendorId: m?.vendorId ?? null, memberRole: m?.role ?? null, memberPermissions: m?.permissions ?? {},
    emailVerified: !!u.emailVerifiedAt,
  };
}

export const can = (a: StaffActor, p: Permission) => a.permissions.has(p);
export function requirePermission(a: StaffActor, p: Permission) { if (!can(a, p)) throw forbidden(); }

/** Vendor actors may only touch their own business; owners only for buying, billing and team changes. */
export function requireVendor(a: VendorActor, opts: { owner?: boolean; permission?: string } = {}): string {
  if (!a.vendorId) throw forbidden('Finish setting up your business profile first.');
  if (opts.owner && a.memberRole !== 'owner') throw forbidden('Only the account owner can do this.');
  if (opts.permission && a.memberRole !== 'owner' && !a.memberPermissions[opts.permission]) throw forbidden('The account owner has not given you access to this.');
  return a.vendorId;
}
