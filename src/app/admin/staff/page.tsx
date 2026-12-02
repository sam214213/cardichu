import { requireStaffPage } from '@/server/page-auth';
import { listStaff, roleMatrix } from '@/server/services/staff';
import { Badge, Card, PageHeader, StatusBadge } from '@/components/ui';
import { RolesMatrix, StaffInvite, StaffRow } from '@/components/admin/forms';
import { dateTime } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Staff and roles' };
export default async function Staff() {
  const s = await requireStaffPage('staff.manage');
  const [rows, m] = await Promise.all([listStaff(), s.permissions.has('roles.manage') ? roleMatrix() : Promise.resolve(null)]);
  return (
    <>
      <PageHeader title="Staff & roles" />
      <Card className="mb-6"><p className="font-semibold mb-3">Invite a staff member</p><StaffInvite /></Card>
      <div className="card overflow-x-auto mb-10"><table className="table-base"><thead><tr><th>Person</th><th>Status</th><th>2FA</th><th>Last sign-in</th><th /></tr></thead><tbody>
        {rows.map((u) => <tr key={u.id}><td><p className="font-medium">{u.name}</p><p className="text-xs text-muted">{u.email}</p></td><td><StatusBadge status={u.status} /></td><td>{u.totpEnabled ? <Badge tone="green">On</Badge> : <Badge tone="amber">Off</Badge>}</td><td>{dateTime(u.lastLoginAt)}</td><td><StaffRow id={u.id} roles={u.roles} active={u.status === 'active'} self={u.id === s.userId} /></td></tr>)}
      </tbody></table></div>
      {m && <><h2 className="text-xl font-bold mb-1">Role permissions</h2><p className="text-sm text-muted mb-3">Every API call checks these. Super Admin always has everything.</p><RolesMatrix roles={m.roles} grants={m.grants} /></>}
    </>
  );
}
