import { redirect } from 'next/navigation';
import { requireVendorPage } from '@/server/page-auth';
import { Card, PageHeader } from '@/components/ui';
import { ProfileForm } from '@/components/vendor/forms';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Set up your business' };
export default async function Onboarding() {
  const v = await requireVendorPage({ needsBusiness: false });
  if (v.vendorId) redirect('/vendor');
  return (
    <div className="max-w-2xl">
      <PageHeader title="Set up your business" description="This is what organisers and collectors see. You can change it any time." />
      <ol className="flex gap-6 text-sm mb-6"><li className="font-semibold text-cobalt">1. Business details</li><li className="text-muted">2. Pick a show</li><li className="text-muted">3. Choose your table</li></ol>
      <Card><ProfileForm mode="create" initial={{ businessName: '', contactName: v.name, phone: '', bio: '', specialties: [], socials: {}, website: '', billingAddress: '' }} /></Card>
    </div>
  );
}
