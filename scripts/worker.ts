import { runDueJobs } from '@/server/services/jobs';
import { getPool } from '@/server/db/client';

let running: Promise<void> | null = null;
let stopping = false;

async function tick() {
  // Never overlap runs: a slow run (big blast) must not be started a second time by the next interval.
  if (running || stopping) return;
  running = (async () => {
    try { console.log('[jobs]', JSON.stringify(await runDueJobs())); } catch (e) { console.error('[jobs] failed', e); }
  })().finally(() => { running = null; });
  await running;
}

void tick();
const timer = setInterval(() => void tick(), 60_000);

// systemd and Docker stop the worker with SIGTERM: finish the run in progress, close the pool, then exit.
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(`[jobs] ${signal} received, finishing the current run before exiting`);
  clearInterval(timer);
  await running?.catch(() => undefined);
  await getPool().end().catch(() => undefined);
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
