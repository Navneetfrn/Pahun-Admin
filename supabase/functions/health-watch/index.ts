/**
 * Server alarm. pg_cron runs it every 15 minutes; it emails the owner (OWNER_EMAIL) when:
 *   - pahun.in, the web app or admin.pahun.in does not open
 *   - a timed job failed (each failure emailed once), or the admin numbers stopped refreshing
 *   - 10+ app errors in the last hour
 *   - a payment arrived but the order was not confirmed, or the daily payment check didn't run
 *   - notifications are stuck in the queue for 2+ hours
 *   - database connections pass 70%, 3+ queries run over a minute, or the disk passes 70%
 *   - a report about a person or content has waited more than a day
 *   - an owner reminder is due (a date, or a number of users: "move to the Small server at 40,000")
 * Each problem is emailed once, then quiet for 6 hours.
 *
 * A plain GET with no token answers {"ok":true} after reading the database: point an outside
 * uptime monitor (e.g. UptimeRobot, free) at it, so you also hear if the whole server is down.
 * Secrets: RESEND_API_KEY, ALERT_FROM_EMAIL, OWNER_EMAIL; optional SUPABASE_MGMT_TOKEN for disk use.
 * Deployed with verify_jwt off.
 */
import { service } from '../_shared/auth.ts';
import { alertOwner, markOk, newCronFailures, type CronFailure } from '../_shared/alerts.ts';
import { paymentsOn } from '../_shared/razorpay.ts';
import { isScheduler } from '../_shared/scheduler.ts';

const db = service();
const PAGES = ['https://pahun.in/', 'https://pahun.in/app/', 'https://admin.pahun.in/'];
type Problem = { key: string; subject: string; lines: string[] };

async function pageOpens(url: string) {
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15000) });
    await r.body?.cancel();
    return r.ok ? null : `answered ${r.status}`;
  } catch (e) {
    return `did not answer (${(e as Error)?.name ?? 'error'})`;
  }
}

async function diskShare() {
  const token = Deno.env.get('SUPABASE_MGMT_TOKEN');
  if (!token) return null;
  const ref = new URL(Deno.env.get('SUPABASE_URL')!).hostname.split('.')[0];
  try {
    const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/disk/util`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) });
    const m = r.ok ? (await r.json())?.metrics : null;
    return m?.fs_size_bytes ? { share: m.fs_used_bytes / m.fs_size_bytes, used: (m.fs_used_bytes / 2 ** 30).toFixed(1), size: (m.fs_size_bytes / 2 ** 30).toFixed(1) } : null;
  } catch { return null; }
}

Deno.serve(async (req) => {
  if (!(await isScheduler(req, db))) {
    if (req.method !== 'GET') return new Response('', { status: 401 });
    const { error } = await db.from('alert_state').select('key').limit(1);
    return Response.json({ ok: !error }, { status: error ? 503 : 200 });
  }
  try {
    const { data: h, error } = await db.rpc('health_snapshot');
    if (error) throw error;
    const problems: Problem[] = [];
    // Google expects reports about people and content to be looked at quickly.
    const { count: oldReports } = await db.from('reports').select('id', { count: 'exact', head: true }).eq('status', 'open').lt('created_at', new Date(Date.now() - 86_400_000).toISOString());
    if (oldReports) problems.push({ key: 'reports:open', subject: `${oldReports} report${oldReports === 1 ? '' : 's'} waiting over a day`, lines: ['People reported an artisan, a work or a message and nobody has looked yet.', 'Admin panel > Patron titles > Reports.'] });
    // Privacy requests (DPDP): warn 5 days before the due date, so none goes late.
    const { count: duePrivacy } = await db.from('privacy_requests').select('id', { count: 'exact', head: true }).eq('status', 'open').lt('due_at', new Date(Date.now() + 5 * 86_400_000).toISOString());
    if (duePrivacy) problems.push({ key: 'privacy:due', subject: `${duePrivacy} privacy request${duePrivacy === 1 ? '' : 's'} due within 5 days`, lines: ['Someone asked to correct or erase their data, named a nominee or complained.', 'Admin panel > Inbox > Privacy requests.'] });
    for (const page of PAGES) {
      const bad = await pageOpens(page);
      if (bad) problems.push({ key: `page:${page}`, subject: 'a website is down', lines: [`${page} ${bad}.`, 'Check the hosting (GoDaddy for pahun.in, GitHub Pages for admin). docs/breach-plan.md has the steps to roll back a bad update.'] });
    }
    if (h.stats_age_minutes == null || h.stats_age_minutes > 45) {
      problems.push({ key: 'stats', subject: 'admin numbers stopped refreshing', lines: [`The admin's numbers were last refreshed ${h.stats_age_minutes == null ? 'never' : Math.round(h.stats_age_minutes) + ' minutes ago'}. The ops-stats job should run every 15 minutes.`, 'Supabase > Integrations > Cron > ops-stats > History.'] });
    }
    if (h.errors_last_hour >= 10) {
      problems.push({ key: 'app-errors', subject: `${h.errors_last_hour} app errors in the last hour`, lines: [`People are hitting errors (${h.errors_last_hour} in the last hour, ${h.errors_last_day} today).`, 'admin.pahun.in/ops > Logs shows what they are. If it started after an update, roll it back (docs/breach-plan.md).'] });
    }
    const { data: seen } = await db.from('alert_state').select('last_ok').eq('key', 'cron-seen').maybeSingle();
    const { fresh, newest } = newCronFailures((h.cron_failures_last_day ?? []) as CronFailure[], seen?.last_ok);
    let cronProblem: Problem | null = null;
    if (fresh.length) {
      const ist = (t: string) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
      cronProblem = { key: 'cron', subject: `timed job failed: ${[...new Set(fresh.map((f) => f.job))].join(', ')}`, lines: [`${fresh.length} failed run(s), India time:`, ...fresh.slice(0, 5).map((f) => `${f.job} at ${ist(f.at)}: ${f.message}`), 'You will not be emailed about these runs again.'] };
      problems.push(cronProblem);
    }
    if (h.stuck_paid_orders > 0) problems.push({ key: 'stuck-payments', subject: `${h.stuck_paid_orders} paid order(s) not confirmed`, lines: ['A payment arrived but its order is still waiting. Open admin.pahun.in/ops > Orders, then confirm or refund in Razorpay.'] });
    if (paymentsOn() && h.reconcile_last_ok && Date.now() - new Date(h.reconcile_last_ok).getTime() > 26 * 3600_000) {
      problems.push({ key: 'reconcile-late', subject: 'daily payment check has not run', lines: [`Last finished ${h.reconcile_last_ok}. Supabase > Edge Functions > jobs > Logs.`] });
    }
    if (h.push_jobs_stuck > 0) problems.push({ key: 'push-stuck', subject: 'notifications are stuck in the queue', lines: [`${h.push_jobs_stuck} send(s) waiting for over 2 hours. Supabase > Edge Functions > push-worker > Logs.`] });
    if (h.connections >= h.max_connections * 0.7) problems.push({ key: 'connections', subject: `database busy: ${h.connections} of ${h.max_connections} connections`, lines: ['Close to the limit: people may start seeing errors. Move to the next server size (Supabase > Project Settings > Compute and Disk).'] });
    if (h.long_queries >= 3) problems.push({ key: 'long-queries', subject: `${h.long_queries} queries running over a minute`, lines: ['Supabase > Database > Query Performance shows which. Ask Claude to look.'] });
    const disk = await diskShare();
    if (disk && disk.share >= 0.7) problems.push({ key: 'disk', subject: `database disk ${Math.round(disk.share * 100)}% full`, lines: [`${disk.used} GB of ${disk.size} GB used. A full disk makes the database read-only.`, 'Supabase > Project Settings > Compute and Disk > raise the disk size now.'] });

    let sent = 0;
    for (const p of problems) {
      if (!(await alertOwner(db, p.key, p.subject, p.lines))) continue;
      sent++;
      if (p === cronProblem) await db.from('alert_state').upsert({ key: 'cron-seen', last_ok: newest });
    }
    const { data: due } = await db.rpc('reminders_due');
    for (const r of due ?? []) {
      const why = r.due_users ? `Pahun has reached ${Number(r.due_users).toLocaleString('en-IN')} users.` : `Due ${r.due_date}.`;
      if (await alertOwner(db, `reminder-${r.id}`, `Reminder: ${r.title}`, [why, r.details ?? '', 'This repeats weekly until you mark it done: admin.pahun.in/ops > Reminders.'], 24 * 7)) sent++;
    }
    if (!problems.length) await markOk(db, 'health', h);
    return Response.json({ ok: !problems.length, problems: problems.map((p) => p.subject), emailed: sent });
  } catch (e) {
    console.error('health-watch', e instanceof Error ? e.message : e);
    await alertOwner(db, 'health-watch-broken', 'the alarm check itself failed', ['health-watch could not read the database. Check status.supabase.com and the project dashboard.']).catch(() => {});
    return Response.json({ ok: false }, { status: 500 });
  }
});
