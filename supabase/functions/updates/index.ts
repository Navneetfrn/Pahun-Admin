/**
 * Live updates for the phone app (the same idea as Goldook's, for Expo). See _shared/updates.ts.
 *
 *   GET  (from the app on each open)  answers with the newest signed update for that store build,
 *        a signed "go back to the store build's code", or a signed "nothing new".
 *   PUT  ?path=...  (only from GitHub Actions: Pahun-App, live-update.yml on main) stores one file
 *        in the `app-updates` bucket. GitHub's own sign-in token proves who is calling; there is no
 *        password or key to leak. The files themselves were signed in GitHub with a key this server
 *        never sees, and the app checks that signature.
 *
 * Deployed with verify_jwt off. A phone's question costs one small storage read, kept for 60 s.
 */
import { service } from '../_shared/auth.ts';
import {
  currentPath, decide, multipart, OIDC_ISSUER, parseNoUpdate, parseSigned, readRequest, uploadPathOk, verifyGithubToken,
  type NoUpdate, type Signed,
} from '../_shared/updates.ts';

const db = service();
const BUCKET = 'app-updates';
const TTL = 60_000;
const cache = new Map<string, { at: number; text: string | null }>();

async function readFile(path: string): Promise<string | null> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < TTL) return hit.text;
  const { data, error } = await db.storage.from(BUCKET).download(path);
  const text = error || !data ? null : await data.text();
  cache.set(path, { at: Date.now(), text });
  return text;
}

let jwks: { at: number; keys: (JsonWebKey & { kid?: string })[] } | null = null;
async function githubKeys() {
  if (jwks && Date.now() - jwks.at < 3_600_000) return jwks;
  const r = await fetch(`${OIDC_ISSUER}/.well-known/jwks`, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`GitHub keys: ${r.status}`);
  jwks = { at: Date.now(), keys: (await r.json()).keys };
  return jwks;
}

const plain = (msg: string, status: number) => new Response(JSON.stringify({ error: msg }), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function check(req: Request) {
  const r = readRequest(req.headers);
  if (typeof r === 'string') return plain(r, 400);
  const [curText, noneText] = await Promise.all([readFile(currentPath(r)), readFile('noupdate.json')]);
  const cur: Signed | null = curText ? parseSigned(curText) : null;
  const none: NoUpdate | null = noneText ? parseNoUpdate(noneText) : null;
  const answer = decide(r, cur, none);
  const base = { 'expo-protocol-version': String(r.protocol), 'expo-sfv-version': '0', 'cache-control': 'private, max-age=0' };
  if (!answer) return new Response(null, { status: 204, headers: base });
  const m = multipart(answer.part, answer.body, answer.sig);
  return new Response(m.body, { status: 200, headers: { ...base, 'content-type': m.contentType } });
}

async function publish(req: Request) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  let ok = false;
  try { ok = !!token && (await verifyGithubToken(token, await githubKeys())); } catch (e) { console.error('updates oidc', (e as Error).message); }
  if (!ok) return plain('Not allowed.', 401);
  const path = new URL(req.url).searchParams.get('path') ?? '';
  if (!uploadPathOk(path)) return plain('Not an update file.', 400);
  const body = new Uint8Array(await req.arrayBuffer());
  if (!body.length || body.length > 50 * 2 ** 20) return plain('Empty or too big.', 400);
  if (path.endsWith('.json')) {
    const t = new TextDecoder().decode(body);
    if (path === 'noupdate.json' ? !parseNoUpdate(t) : !parseSigned(t)) return plain('Not a signed update file.', 400);
  } else {
    // Assets are named by their SHA-256, so a stored one never needs replacing.
    const hash = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest('SHA-256', body)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (`assets/${hash}` !== path) return plain('File does not match its name.', 400);
  }
  const { error } = await db.storage.from(BUCKET).upload(path, body, {
    upsert: path.endsWith('.json'),
    contentType: req.headers.get('Content-Type') || 'application/octet-stream',
    cacheControl: path.endsWith('.json') ? '0' : '31536000',
  });
  if (error && !/exists|Duplicate/i.test(error.message)) {
    console.error('updates upload', path, error.message);
    return plain('Could not store the file.', 500);
  }
  cache.delete(path);
  return new Response(JSON.stringify({ ok: true, path }), { headers: { 'Content-Type': 'application/json' } });
}

Deno.serve(async (req) => {
  try {
    if (req.method === 'GET') return await check(req);
    if (req.method === 'PUT') return await publish(req);
    return plain('Use GET.', 405);
  } catch (e) {
    console.error('updates', (e as Error)?.message ?? e);
    return plain('Something went wrong.', 500);
  }
});
