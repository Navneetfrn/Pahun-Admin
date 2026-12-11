import { AsyncLocalStorage } from 'node:async_hooks';
/** CORS and JSON helpers shared by the Edge Functions.
 *  Browsers may call only from Pahun's own sites (the phone app sends no Origin header).
 *  Extra origins (e.g. a staging site) can be added with the ALLOWED_ORIGINS secret, comma-separated. */
const ORIGINS = new Set([
  'https://pahun.in', 'https://www.pahun.in', 'https://admin.pahun.in',
  ...(Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
]);
// Each request keeps its own origin (requests run side by side in one worker).
const store = new AsyncLocalStorage<string>();

/** Wraps a handler so replies carry the right CORS origin: Deno.serve(serve(async (req) => ...)). */
export const serve = (fn: (req: Request) => Promise<Response>) => (req: Request) => {
  const o = req.headers.get('Origin') ?? '';
  return store.run(ORIGINS.has(o) ? o : 'https://pahun.in', () => fn(req));
};
export const corsHeaders = () => ({
  'Access-Control-Allow-Origin': store.getStore() ?? 'https://pahun.in',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-idempotency-key',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  Vary: 'Origin',
});
/** Kept for older callers. */
export const cors = {
  'Access-Control-Allow-Origin': 'https://pahun.in',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
export const fail = (message: string, status = 400) => json({ error: message }, status);
/** Logs the real error on the server, tells the caller only that it failed. */
export const serverError = (where: string, e: unknown) => {
  console.error(where, e instanceof Error ? e.message : e);
  return fail('Something went wrong. Please try again.', 500);
};
export const preflight = (req: Request) => {
  return req.method === 'OPTIONS' ? new Response('ok', { headers: corsHeaders() }) : null;
};
export const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
/** The caller's IP as Supabase's edge sees it (for per-address limits on open forms). */
export const clientIp = (req: Request) =>
  (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim().slice(0, 64);
