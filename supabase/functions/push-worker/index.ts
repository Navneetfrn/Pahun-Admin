/**
 * The notification queue's worker. pg_cron calls it every minute, only while a job is waiting:
 * campaigns and artisans' follower updates go out 500 people at a time, about 40 seconds of
 * sending per run, carrying on where the last run stopped. Costs nothing when idle.
 * Deployed with verify_jwt off; only pg_cron (x-cron-token) may call it.
 */
import { service } from '../_shared/auth.ts';
import { runPushJobs } from '../_shared/pushjobs.ts';
import { isScheduler } from '../_shared/scheduler.ts';

const db = service();

Deno.serve(async (req) => {
  if (!(await isScheduler(req, db))) return new Response('', { status: 401 });
  try {
    return Response.json({ ok: true, ...(await runPushJobs(db)) });
  } catch (e) {
    console.error('push-worker', e instanceof Error ? e.message : e);
    return Response.json({ ok: false }, { status: 500 });
  }
});
