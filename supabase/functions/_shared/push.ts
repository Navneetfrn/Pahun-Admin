// Push notifications through Expo's push service (it forwards to Apple and Google).
// Optional secret EXPO_ACCESS_TOKEN (Expo > Access tokens) for "enhanced security" push.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

export type PushMsg = { to: string; title: string; body: string; data?: Record<string, unknown>; channelId?: string };
const EXPO = 'https://exp.host/--/api/v2/push/send';

/** Sends up to any number of messages, 100 per request. Returns how many went and which tokens are dead. */
export async function sendPush(msgs: PushMsg[]) {
  let sent = 0, failed = 0;
  const dead: string[] = [];
  const tok = Deno.env.get('EXPO_ACCESS_TOKEN');
  for (let i = 0; i < msgs.length; i += 100) {
    const batch = msgs.slice(i, i + 100).map((m) => ({ sound: 'default', ...m }));
    try {
      const r = await fetch(EXPO, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(15000),
      });
      const body = await r.json().catch(() => ({}));
      const data: { status?: string; details?: { error?: string } }[] = Array.isArray(body?.data) ? body.data : [];
      data.forEach((d, j) => {
        if (d.status === 'ok') sent++;
        else {
          failed++;
          if (d.details?.error === 'DeviceNotRegistered') dead.push(batch[j].to);
        }
      });
      if (!data.length) failed += batch.length;
    } catch (e) {
      console.error('push batch', e instanceof Error ? e.message : e);
      failed += batch.length;
    }
  }
  return { sent, failed, dead };
}

/** Phones the push service says are gone (app removed) are deleted, so they aren't tried again. */
export async function removeDeadTokens(db: SupabaseClient, dead: string[]) {
  if (dead.length) await db.from('push_tokens').delete().in('token', dead);
}

/** Push to one person's phones (orders, requests). Respects their "orders and requests" switch. */
export async function pushToUser(db: SupabaseClient, userId: string, title: string, body: string, data: Record<string, unknown>) {
  const { data: p } = await db.from('profiles').select('push_orders').eq('id', userId).maybeSingle();
  if (p && p.push_orders === false) return;
  const { data: rows } = await db.from('push_tokens').select('token').eq('user_id', userId).limit(5);
  const r = await sendPush((rows ?? []).map((t) => ({ to: t.token, title: title.slice(0, 65), body: body.slice(0, 180), data, channelId: 'orders' })));
  await removeDeadTokens(db, r.dead);
}
