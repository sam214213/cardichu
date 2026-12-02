import { eq } from 'drizzle-orm';
import { requireVendorPage } from '@/server/page-auth';
import { getVendor, listDocuments } from '@/server/services/vendors';
import { db } from '@/server/db/client';
import { users } from '@/server/db/schema';
import { Card, PageHeader, StatusBadge, EmptyState } from '@/components/ui';
import { DocumentUpload, PreferencesForm, ProfileForm } from '@/components/vendor/forms';
import { fileUrl } from '@/server/services/files';
import { shortDate } from '@/shared/format';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Business profile' };
export default async function Profile() {
  const a = await requireVendorPage();
  if (a.memberRole !== 'owner') return <EmptyState title="Only the account owner can edit the profile" />;
  const v = await getVendor(a.vendorId!); const docs = await listDocuments(v.id);
  const [u] = await db.select({ m: users.marketingOptIn }).from(users).where(eq(users.id, a.userId));
  return (
    <div className="max-w-3xl space-y-8">
      <PageHeader title="Business profile" description={<>Public page: <a className="link" href={`/v/${v.slug}`}>/v/{v.slug}</a></>} />
      <Card><ProfileForm mode="update" initial={{ ...v, logoUrl: v.logoUrl }} /></Card>
      <section><h2 className="text-xl font-bold mb-3">Tax documents</h2><Card className="space-y-4">
        <p className="text-sm text-muted">Upload your resale certificate or tax ID. Only you and Cardichu staff can open these files.</p>
        <DocumentUpload />
        {docs.length > 0 && <ul className="divide-y divide-line">{docs.map((d) => <li key={d.id} className="py-2 flex justify-between gap-3 text-sm"><a className="link truncate" href={fileUrl(d.fileKey)!} target="_blank" rel="noreferrer">{d.originalName}</a><span className="flex items-center gap-3 shrink-0"><span className="text-muted">{d.kind.replace('_', ' ')} · {shortDate(d.createdAt)}</span><StatusBadge status={d.status} /></span></li>)}</ul>}
      </Card></section>
      <section><h2 className="text-xl font-bold mb-3">Email preferences</h2><Card><PreferencesForm marketingOptIn={u.m} /><p className="text-xs text-muted mt-2">Receipts, passes and show-day emails always arrive.</p></Card></section>
    </div>
  );
}
