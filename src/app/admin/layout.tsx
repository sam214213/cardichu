import { requireStaffPage } from '@/server/page-auth';
import { AdminNav, type NavItem } from '@/components/layout/AdminNav';
import { ToastProvider } from '@/components/ui/client';
import { ROLE_DEFINITIONS, type Permission, type RoleKey } from '@/shared/permissions';
export const metadata = { title: { default: 'Staff console', template: '%s · Staff console · Cardichu' } };

const NAV: (NavItem & { perm: Permission })[] = [
  { href: '/admin', label: 'Home', perm: 'events.view' },
  { href: '/admin/events', label: 'Events', perm: 'events.view' },
  { href: '/admin/venues', label: 'Venues & templates', perm: 'events.view' },
  { href: '/admin/vendors', label: 'Vendors', perm: 'vendors.view' },
  { href: '/admin/orders', label: 'Orders', perm: 'orders.view' },
  { href: '/admin/requests', label: 'Vendor requests', perm: 'orders.view' },
  { href: '/admin/promos', label: 'Promo codes', perm: 'promos.manage' },
  { href: '/admin/comms', label: 'Communications', perm: 'comms.manage' },
  { href: '/admin/outbox', label: 'Email outbox', perm: 'comms.manage' },
  { href: '/admin/reports', label: 'Reports', perm: 'reports.view' },
  { href: '/checkin', label: 'Check-in app', perm: 'checkin.scan' },
  { href: '/admin/staff', label: 'Staff & roles', perm: 'staff.manage' },
  { href: '/admin/audit', label: 'Audit log', perm: 'audit.view' },
  { href: '/admin/settings', label: 'Settings', perm: 'settings.manage' },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const staff = await requireStaffPage();
  const items = NAV.filter((n) => staff.permissions.has(n.perm));
  return (
    <ToastProvider>
      <div className="lg:flex min-h-screen">
        <AdminNav items={items} name={staff.name} roles={staff.roles.map((r) => ROLE_DEFINITIONS[r as RoleKey]?.name ?? r).join(', ')} />
        <main className="flex-1 min-w-0 px-4 sm:px-8 py-8 max-w-[1400px]">{children}</main>
      </div>
    </ToastProvider>
  );
}
