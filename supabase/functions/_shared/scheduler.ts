// Timed jobs are started by pg_cron with the header x-cron-token: a random key the database
// made for itself and keeps in Vault, so nobody handles the service key.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

export async function isScheduler(req: Request, db: SupabaseClient): Promise<boolean> {
  const token = req.headers.get('x-cron-token');
  if (!token || token.length > 200) return false;
  const { data, error } = await db.rpc('check_cron_token', { p_token: token });
  return !error && data === true;
}
