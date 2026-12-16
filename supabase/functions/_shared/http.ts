import { AsyncLocalStorage } from 'node:async_hooks';
/** CORS and JSON helpers shared by the Edge Functions.
 *  Browsers may call only from Pahun's own sites (the phone app sends no Origin header).
 *  Extra origins (e.g. a staging site) can be added with the ALLOWED_ORIGINS secret, comma-separated. */
const ORIGINS = new Set([
  'https://pahun.in', 'https://www.pahun.in', 'https://admin.pahun.in',
  ...(Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map((s) => s.trim()).filter(Boolean),
]);
// Each request keeps its own origin and request id (requests run side by side in one worker).
type ReqInfo = { origin: string; rid: string };
const store = new AsyncLocalStorage<ReqInfo>();
const RID = /^[A-Za-z0-9-]{8,64}$/;

/** Wraps a handler so replies carry the right CORS origin and a request id: Deno.serve(serve(async (req) => ...)).
 *  The app sends X-Request-Id; the same id comes back in the reply and is in every server log line,
 *  so one problem can be followed from the phone to the server (progress board 176). */
export const serve = (fn: (req: Request) => Promise<Response>) => (req: Request) => {
  const o = req.headers.get('Origin') ?? '';
  const sent = req.headers.get('X-Request-Id') ?? '';
  const rid = RID.test(sent) ? sent : crypto.randomUUID();
  return store.run({ origin: ORIGINS.has(o) ? o : 'https://pahun.in', rid }, () => fn(req));
};
/** This request's id, for log lines. */
export const requestId = () => store.getStore()?.rid ?? '';
export const corsHeaders = () => ({
  'Access-Control-Allow-Origin': store.getStore()?.origin ?? 'https://pahun.in',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-idempotency-key, x-request-id, x-app-version',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'x-request-id',
  ...(store.getStore()?.rid ? { 'X-Request-Id': store.getStore()!.rid } : {}),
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
  console.error(`[${requestId()}]`, where, e instanceof Error ? e.message : e);
  return fail('Something went wrong. Please try again.', 500);
};
export const preflight = (req: Request) => {
  return req.method === 'OPTIONS' ? new Response('ok', { headers: corsHeaders() }) : null;
};
export const text = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);
/** The caller's IP as Supabase's edge sees it (for per-address limits on open forms). */
export const clientIp = (req: Request) =>
  (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim().slice(0, 64);
