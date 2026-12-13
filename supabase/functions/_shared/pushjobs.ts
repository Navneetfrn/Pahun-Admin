// The notification queue (table push_jobs, see migration 20261211150000_scale.sql).
// A campaign or an artisan's "notify followers" is one job; runPushJobs() sends it 500 people
// at a time until its time is up and saves where it got to, so the next run carries on.
// Safe to retry: the place is saved BEFORE each batch is sent, and campaign receipts
// (push_log) are written first, so a batch cut off half way is never sent twice.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';
import { removeDeadTokens, sendPush, type PushMsg } from './push.ts';

type Job = { id: number; kind: 'campaign' | 'followers' | 'city' | 'meet'; send_id: string | null; title: string; body: string; data: Record<string, unknown>;
  cursor: string | null; people: number; sent: number; failed: number; created_at: string };
/** Android channel per kind; each matches a switch people can turn off in the app. */
const CHANNEL = { campaign: 'updates', city: 'updates', followers: 'followed', meet: 'orders' } as const;
export type Sender = (m: PushMsg[]) => Promise<{ sent: number; failed: number; dead: string[] }>;

async function save(db: SupabaseClient, job: Job, done: boolean) {
  const { error } = await db.from('push_jobs').update({
    cursor: job.cursor, people: job.people, sent: job.sent, failed: job.failed,
    ...(done ? { status: 'done', finished_at: new Date().toISOString(), locked_until: null } : {}),
  }).eq('id', job.id);
  if (error) throw error;
  if (job.send_id) await db.from('push_sends').update({ people: job.people, delivered: job.sent, status: done ? 'done' : 'sending' }).eq('id', job.send_id);
}

async function runJob(db: SupabaseClient, send: Sender, job: Job, until: number) {
  while (Date.now() < until) {
    const { data: b, error } = await db.rpc('push_batch', { p_job: job.id, p_limit: 500 });
    if (error) throw error;
    const rows: { u: string; t: string }[] = b?.rows ?? [];
    const people = [...new Set(rows.map((r) => r.u))];
    const prev = job.cursor;
    job.cursor = b?.last ?? null;
    const done = !b?.last;
    job.people += people.length;
    if (job.kind === 'campaign' && people.length) {
      const { error: le } = await db.from('push_log').insert(people.map((user_id) => ({ user_id })));
      if (le) throw le;
    }
    await save(db, job, false); // place saved before sending
    const r = await send(rows.map((x) => ({ to: x.t, title: job.title, body: job.body, data: job.data, channelId: CHANNEL[job.kind] })));
    await removeDeadTokens(db, r.dead);
    job.sent += r.sent;
    job.failed += r.failed;
    await save(db, job, done);
    if (done || job.cursor === prev) return;
  }
}

/** Works through waiting jobs for about `budgetMs`. */
export async function runPushJobs(db: SupabaseClient, send: Sender = sendPush, budgetMs = 40_000) {
  const until = Date.now() + budgetMs;
  const out = { jobs: 0, finished: 0, errors: 0 };
  while (Date.now() < until) {
    const { data, error } = await db.rpc('push_job_claim', { p_seconds: Math.ceil(budgetMs / 1000) + 60 });
    if (error) throw error;
    const job: Job | undefined = data?.[0];
    if (!job) break;
    out.jobs++;
    try {
      await runJob(db, send, job, until);
      const { data: st } = await db.from('push_jobs').select('status').eq('id', job.id).single();
      if (st?.status === 'done') out.finished++;
      else {
        await db.from('push_jobs').update({ locked_until: null }).eq('id', job.id);
        break;
      }
    } catch (e) {
      out.errors++;
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      console.error('push job', job.id, msg);
      // Left locked until its time runs out, then tried again next round; after a day it is given up.
      const old = Date.now() - new Date(job.created_at).getTime() > 86_400_000;
      await db.from('push_jobs').update({ last_error: msg, ...(old ? { status: 'failed', finished_at: new Date().toISOString() } : {}) }).eq('id', job.id);
      if (old && job.send_id) await db.from('push_sends').update({ status: 'stopped' }).eq('id', job.send_id);
      break;
    }
  }
  return out;
}
