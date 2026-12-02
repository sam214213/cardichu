import type { Permission } from '@/shared/permissions';

export interface StaffActor {
  kind: 'staff';
  userId: string; name: string; email: string;
  roles: string[];
  permissions: Set<Permission>;
  totpEnabled: boolean;
}
export interface VendorActor {
  kind: 'vendor';
  userId: string; name: string; email: string;
  vendorId: string | null;               // null until onboarding creates the business
  memberRole: 'owner' | 'member' | null;
  memberPermissions: Record<string, boolean>;
  emailVerified: boolean;
}
export type Actor = StaffActor | VendorActor;
export const actorLabel = (a: Actor | null | undefined) => (a ? `${a.name} <${a.email}>` : 'system');
