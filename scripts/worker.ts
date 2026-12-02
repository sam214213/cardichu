import { runDueJobs } from '@/server/services/jobs';
async function tick() {
  try { console.log('[jobs]', JSON.stringify(await runDueJobs())); } catch (e) { console.error('[jobs] failed', e); }
}
tick();
setInterval(tick, 60_000);
