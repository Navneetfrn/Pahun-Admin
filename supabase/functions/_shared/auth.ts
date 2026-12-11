// Who is calling? One place for the checks every function makes.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

const URL_ = Deno.env.get('SUPABASE_URL')!;

/** Full-rights client (service role). Only for work the function has already checked. */
export const service = (): SupabaseClient => createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

/** A client that acts as the caller, so the row rules apply to them. */
export const asCaller = (req: Request): SupabaseClient =>
  createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false },
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });

export type Caller = { id: string; phone?: string; email?: string; lastSignIn?: string; aal?: string };

/** The signed-in person, checked with Supabase Auth (signature and expiry), or null. */
export async function caller(req: Request): Promise<Caller | null> {
  const h = req.headers.get('Authorization') ?? '';
  if (!/^Bearer\s+ey/.test(h)) return null;
  const { data, error } = await asCaller(req).auth.getUser();
  if (error || !data.user) return null;
  return { id: data.user.id, phone: data.user.phone, email: data.user.email, lastSignIn: data.user.last_sign_in_at, aal: jwtClaim(h, 'aal') };
}

/** True only for staff signed in with the 2-step code (checked in the database). */
export async function callerIsOps(req: Request) {
  const { data, error } = await asCaller(req).rpc('is_ops');
  return !error && data === true;
}

function jwtClaim(h: string, key: string): string | undefined {
  try {
    const part = h.replace(/^Bearer\s+/i, '').split('.')[1] ?? '';
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
    return JSON.parse(atob(b64))[key];
  } catch {
    return undefined;
  }
}
