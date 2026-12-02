import { requireStaffPage } from '@/server/page-auth';
import { getSettings } from '@/server/services/staff';
import { payments } from '@/server/adapters/payments';
import { emailProvider } from '@/server/adapters/email';
import { Card, Notice, PageHeader } from '@/components/ui';
import { SettingsForm } from '@/components/admin/forms';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Settings' };
export default async function Settings() {
  await requireStaffPage('settings.manage');
  const p = payments(), e = emailProvider();
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid lg:grid-cols-[1fr_360px] gap-6">
        <Card><SettingsForm initial={await getSettings()} /></Card>
        <div className="space-y-3">
          <Notice tone={p.movesMoney ? 'green' : 'amber'} title={`Payments: ${p.name}`}>{p.movesMoney ? 'Live processor configured.' : 'Development adapter. No payment API is connected and no money moves. Square integration is an interface stub pending credentials.'}</Notice>
          <Notice tone={e.external ? 'green' : 'amber'} title={`Email: ${e.name}`}>{e.external ? 'External delivery configured.' : 'Messages are stored in the outbox only.'}</Notice>
          <Notice tone="amber" title="Not connected yet">Apple/Google Wallet, Twilio SMS, Meta/TikTok posting, S3/R2 storage (local disk in use), Redis/BullMQ (use npm run jobs), Sentry.</Notice>
        </div>
      </div>
    </>
  );
}
