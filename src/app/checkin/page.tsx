import { requireStaffPage } from '@/server/page-auth';
import { checkinEvents } from '@/server/services/checkin';
import { CheckinApp } from '@/components/checkin/CheckinApp';
import { ToastProvider } from '@/components/ui/client';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Check-in' };
export default async function Checkin({ searchParams }: { searchParams: { event?: string } }) {
  const s = await requireStaffPage('checkin.scan');
  const events = (await checkinEvents()).map((e) => ({ ...e, startsAt: e.startsAt.toISOString() }));
  return <ToastProvider><div className="min-h-screen bg-ink"><CheckinApp events={events} initialEvent={searchParams.event} staffName={s.name} /></div></ToastProvider>;
}
