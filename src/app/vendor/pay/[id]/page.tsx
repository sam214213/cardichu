import { notFound } from 'next/navigation';
import { requireVendorPage } from '@/server/page-auth';
import { getTransferForVendor } from '@/server/services/adjustments';
import { Card, DevPaymentNotice, PageHeader } from '@/components/ui';
import { PayTransfer } from '@/components/vendor/forms';
import { money } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Pay the difference' };
export default async function Pay({ params }: { params: { id: string } }) {
  const a = await requireVendorPage();
  const t = await getTransferForVendor(a, params.id).catch(() => null);
  if (!t) notFound();
  return (
    <div className="max-w-lg">
      <PageHeader title="Complete your table move" back={{ href: '/vendor', label: 'Dashboard' }} />
      <Card className="space-y-4">
        <p className="text-[15px]">Moving from <strong>{t.fromLabel}</strong> to <strong>{t.toLabel}</strong>. The new table costs <strong>{money(t.t.differenceCents)}</strong> more than you paid.</p>
        {t.t.status === 'awaiting_payment' ? <><DevPaymentNotice /><PayTransfer id={t.t.id} amount={money(t.t.differenceCents)} /></> : <p className="text-success">This move is {t.t.status.replace('_', ' ')}.</p>}
      </Card>
    </div>
  );
}
