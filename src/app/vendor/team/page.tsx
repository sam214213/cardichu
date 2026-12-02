import { requireVendorPage } from '@/server/page-auth';
import { listTeam } from '@/server/services/vendors';
import { EmptyState, PageHeader } from '@/components/ui';
import { TeamManager } from '@/components/vendor/forms';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Team' };
export default async function Team() {
  const a = await requireVendorPage();
  if (a.memberRole !== 'owner') return <EmptyState title="Only the account owner can manage the team" />;
  return <div className="max-w-3xl"><PageHeader title="Team" description="Helpers who work your table can see passes and log sales, depending on what you allow." /><TeamManager members={await listTeam(a)} /></div>;
}
