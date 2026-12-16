/** Live updates for the phone app (expo-updates protocol 1), the pieces that need no network.
 *
 *  The phone asks the `updates` function "is there something newer?" on each open. Everything the
 *  phone may receive was signed in GitHub Actions (Pahun-App, live-update.yml) with a key that only
 *  GitHub holds; the app refuses anything else. This server only stores and hands out those signed
 *  files, so a leak of this server or the database can't push code to phones.
 *
 *  Bucket `app-updates` (public, read only):
 *    assets/<sha256>                          the JavaScript bundle, images and fonts, named by hash
 *    noupdate.json                            the signed "nothing new" answer
 *    <channel>/<runtime>/<platform>/current.json
 *        { kind: 'update', manifest: '<json text>', sig: '<expo-signature>' }
 *        { kind: 'rollback', directive: '<json text>', sig }   back to what the store build carries
 */

export type Signed = { kind: 'update'; manifest: string; sig: string } | { kind: 'rollback'; directive: string; sig: string };
export type NoUpdate = { directive: string; sig: string };
export type UpdateRequest = {
  platform: 'android' | 'ios';
  runtime: string;
  channel: string;
  currentId: string;
  embeddedId: string;
  protocol: number;
};

const SAFE = /^(?!\.+$)[A-Za-z0-9._-]{1,40}$/;

/** Reads the expo-updates request headers. Returns a reason string when they don't make sense. */
export function readRequest(h: Headers): UpdateRequest | string {
  const platform = h.get('expo-platform');
  if (platform !== 'android' && platform !== 'ios') return 'Unknown platform.';
  const runtime = h.get('expo-runtime-version') ?? '';
  if (!SAFE.test(runtime)) return 'Unknown runtime version.';
  const channel = h.get('expo-channel-name') || 'production';
  if (!SAFE.test(channel)) return 'Unknown channel.';
  const protocol = Number(h.get('expo-protocol-version') ?? '0');
  if (protocol !== 0 && protocol !== 1) return 'Unsupported protocol version.';
  return {
    platform, runtime, channel, protocol,
    currentId: (h.get('expo-current-update-id') ?? '').toLowerCase(),
    embeddedId: (h.get('expo-embedded-update-id') ?? '').toLowerCase(),
  };
}

export const currentPath = (r: Pick<UpdateRequest, 'channel' | 'runtime' | 'platform'>) => `${r.channel}/${r.runtime}/${r.platform}/current.json`;

/** What to answer: a manifest, a directive, or null for "nothing" (protocol 0 phones get no directive). */
export function decide(r: UpdateRequest, cur: Signed | null, none: NoUpdate | null): { part: 'manifest' | 'directive'; body: string; sig: string } | null {
  const nothing = () => (r.protocol === 1 && none ? { part: 'directive' as const, body: none.directive, sig: none.sig } : null);
  if (!cur) return nothing();
  if (cur.kind === 'rollback') {
    if (r.protocol === 0) return null;
    // Already on the store build's own code: nothing to do.
    if (!r.currentId || r.currentId === r.embeddedId) return nothing();
    return { part: 'directive', body: cur.directive, sig: cur.sig };
  }
  let id = '';
  try { id = String(JSON.parse(cur.manifest).id ?? '').toLowerCase(); } catch { return nothing(); }
  if (r.protocol === 1 && id && id === r.currentId) return nothing();
  return { part: 'manifest', body: cur.manifest, sig: cur.sig };
}

/** One-part multipart/mixed body, as the protocol asks. */
export function multipart(part: string, body: string, sig: string, boundary = `pahun-${crypto.randomUUID()}`) {
  const text = [
    `--${boundary}`,
    `content-disposition: form-data; name="${part}"`,
    'content-type: application/json; charset=utf-8',
    `expo-signature: ${sig}`,
    '',
    body,
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return { body: text, contentType: `multipart/mixed; boundary=${boundary}` };
}

/** Files the publishing workflow may write. Anything else is refused. */
export function uploadPathOk(path: string) {
  if (/^assets\/[A-Za-z0-9_-]{43}$/.test(path)) return true;
  if (path === 'noupdate.json') return true;
  const m = path.match(/^([^/]+)\/([^/]+)\/(android|ios)\/current\.json$/);
  return !!m && SAFE.test(m[1]) && SAFE.test(m[2]);
}

/** Checks a stored current.json / noupdate.json has the right shape before it is served. */
export function parseSigned(text: string): Signed | null {
  try {
    const v = JSON.parse(text);
    if (typeof v?.sig !== 'string' || !v.sig.startsWith('sig="')) return null;
    if (v.kind === 'update' && typeof v.manifest === 'string') return v;
    if (v.kind === 'rollback' && typeof v.directive === 'string') return v;
  } catch { /* fall through */ }
  return null;
}
export function parseNoUpdate(text: string): NoUpdate | null {
  try {
    const v = JSON.parse(text);
    if (typeof v?.directive === 'string' && typeof v?.sig === 'string' && JSON.parse(v.directive).type === 'noUpdateAvailable') return v;
  } catch { /* fall through */ }
  return null;
}

// ---- Who may publish: GitHub Actions in Pahun-App, main branch, live-update.yml only ----------

export const OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
export const OIDC_AUDIENCE = 'pahun-updates';
export const PUBLISH_REPO = 'Techshy-Private-Limited/Pahun-App';
export const PUBLISH_WORKFLOW = `${PUBLISH_REPO}/.github/workflows/live-update.yml@refs/heads/main`;

const b64urlBytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

/** Checks the claims of a GitHub OIDC token (the signature is checked separately). */
export function claimsOk(c: Record<string, unknown>, nowSec: number) {
  return c.iss === OIDC_ISSUER &&
    (c.aud === OIDC_AUDIENCE || (Array.isArray(c.aud) && c.aud.includes(OIDC_AUDIENCE))) &&
    c.repository === PUBLISH_REPO &&
    c.ref === 'refs/heads/main' &&
    c.workflow_ref === PUBLISH_WORKFLOW &&
    typeof c.exp === 'number' && c.exp > nowSec &&
    (typeof c.nbf !== 'number' || c.nbf <= nowSec + 60);
}

/** Verifies a GitHub Actions OIDC token against GitHub's published keys. */
export async function verifyGithubToken(token: string, jwks: { keys: (JsonWebKey & { kid?: string })[] }, nowSec = Date.now() / 1000) {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  let header: { alg?: string; kid?: string }, claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
    claims = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[1])));
  } catch { return false; }
  if (header.alg !== 'RS256') return false;
  const jwk = jwks.keys.find((k) => k.kid === header.kid);
  if (!jwk) return false;
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  return ok && claimsOk(claims, nowSec);
}
