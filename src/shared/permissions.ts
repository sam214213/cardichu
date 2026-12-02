// Single source of truth for staff permissions and default role grants.
// Seeded into the roles/permissions tables; Super Admin can edit grants at runtime.

export const PERMISSIONS = {
  'events.view': 'View events, venues and floor plans',
  'events.manage': 'Create and edit events, sales settings, tiers and add-ons',
  'floorplans.manage': 'Design floor plans, templates and table pricing',
  'venues.manage': 'Manage the venue library',
  'vendors.view': 'View vendor profiles and history',
  'vendors.manage': 'Approve, suspend, verify documents and assign tables',
  'orders.view': 'View orders and receipts',
  'orders.manage': 'Create manual orders, comps and resend confirmations',
  'refunds.manage': 'Issue refunds',
  'transfers.manage': 'Move vendors between tables and events',
  'credits.manage': 'Adjust vendor account credit',
  'promos.manage': 'Create and manage promo codes',
  'reports.view': 'View financial and occupancy reports',
  'comms.manage': 'Email templates, blasts and automations',
  'checkin.scan': 'Use the check-in app',
  'staff.manage': 'Invite, deactivate and assign roles to staff',
  'roles.manage': 'Edit role permissions',
  'settings.manage': 'Business, policy and payment settings',
  'audit.view': 'View the audit log',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export type StaffRoleKey = 'super_admin' | 'event_manager' | 'finance' | 'communications' | 'checkin_staff';
export type VendorRoleKey = 'vendor_owner' | 'vendor_member';
export type RoleKey = StaffRoleKey | VendorRoleKey | 'guest';
export const STAFF_ROLES: StaffRoleKey[] = ['super_admin', 'event_manager', 'finance', 'communications', 'checkin_staff'];

export const ROLE_DEFINITIONS: Record<RoleKey, { name: string; scope: 'staff' | 'vendor' | 'guest'; description: string; permissions: Permission[] }> = {
  super_admin: { name: 'Super Admin', scope: 'staff', description: 'Everything, including staff, payment settings and audit logs', permissions: ALL_PERMISSIONS },
  event_manager: {
    name: 'Event Manager', scope: 'staff', description: 'Events, floor plans, prices, vendors and table moves',
    permissions: ['events.view', 'events.manage', 'floorplans.manage', 'venues.manage', 'vendors.view', 'vendors.manage', 'orders.view', 'orders.manage', 'transfers.manage', 'reports.view', 'checkin.scan'],
  },
  finance: {
    name: 'Finance', scope: 'staff', description: 'Refunds, price differences, credits, promo codes and financial reports',
    permissions: ['events.view', 'vendors.view', 'orders.view', 'refunds.manage', 'transfers.manage', 'credits.manage', 'promos.manage', 'reports.view'],
  },
  communications: {
    name: 'Communications', scope: 'staff', description: 'Email templates, segments, blasts and automations',
    permissions: ['events.view', 'vendors.view', 'comms.manage'],
  },
  checkin_staff: { name: 'Check-in Staff', scope: 'staff', description: 'Scan passes and check vendors in', permissions: ['checkin.scan'] },
  vendor_owner: { name: 'Vendor Owner', scope: 'vendor', description: 'Owns a vendor business account', permissions: [] },
  vendor_member: { name: 'Vendor Team Member', scope: 'vendor', description: 'Helper with permissions set by the owner', permissions: [] },
  guest: { name: 'Guest', scope: 'guest', description: 'Show attendee (guest portal ships in Phase 5)', permissions: [] },
};

// Vendor team member permissions (set by the owner per member)
export const VENDOR_MEMBER_PERMISSIONS = {
  viewReservations: 'See reservations and QR passes',
  logSales: 'Log sales (sales log ships in Phase 4)',
} as const;
export type VendorMemberPermission = keyof typeof VENDOR_MEMBER_PERMISSIONS;
