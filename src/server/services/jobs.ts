// Background work. In development `npm run jobs` runs this loop; in production a BullMQ worker
// (or any cron) should call runDueJobs() every minute. Redis/BullMQ is not wired yet.
import { purgeExpiredHolds } from './booking';
import { runAutomations, runDueBlasts } from './comms';
import { purgeExpiredSessions } from '@/server/auth/session';

export async function runDueJobs() {
  const [holds, blasts, automations] = [await purgeExpiredHolds(), await runDueBlasts(), await runAutomations()];
  await purgeExpiredSessions().catch(() => undefined);
  return { purgedHolds: holds, blastsSent: blasts, automationEmails: automations, ranAt: new Date().toISOString() };
}
