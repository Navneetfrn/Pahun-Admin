import { assert, assertEquals } from 'jsr:@std/assert@1';
import { claimsOk, decide, multipart, parseNoUpdate, parseSigned, PUBLISH_WORKFLOW, readRequest, uploadPathOk, verifyGithubToken, type UpdateRequest } from './updates.ts';

const req = (o: Partial<UpdateRequest> = {}): UpdateRequest => ({ platform: 'android', runtime: '1.0.0', channel: 'production', currentId: '', embeddedId: 'e1', protocol: 1, ...o });
const none = { directive: '{"type":"noUpdateAvailable"}', sig: 'sig="n", keyid="main"' };
const upd = { kind: 'update' as const, manifest: JSON.stringify({ id: 'AAAA-1' }), sig: 'sig="m", keyid="main"' };
const back = { kind: 'rollback' as const, directive: '{"type":"rollBackToEmbedded"}', sig: 'sig="r", keyid="main"' };

Deno.test('reads the phone headers and refuses odd ones', () => {
  const h = new Headers({ 'expo-platform': 'ios', 'expo-runtime-version': '1.0.0', 'expo-protocol-version': '1', 'expo-current-update-id': 'ABC' });
  const r = readRequest(h);
  assert(typeof r !== 'string');
  assertEquals([r.platform, r.channel, r.currentId], ['ios', 'production', 'abc']);
  assertEquals(typeof readRequest(new Headers({ 'expo-platform': 'web', 'expo-runtime-version': '1' })), 'string');
  assertEquals(typeof readRequest(new Headers({ 'expo-platform': 'ios', 'expo-runtime-version': '../x' })), 'string');
  assertEquals(typeof readRequest(new Headers({ 'expo-platform': 'ios', 'expo-runtime-version': '1', 'expo-protocol-version': '2' })), 'string');
});

Deno.test('sends a new update, then nothing once the phone has it', () => {
  assertEquals(decide(req(), upd, none)?.part, 'manifest');
  assertEquals(decide(req({ currentId: 'aaaa-1' }), upd, none)?.body, none.directive);
  assertEquals(decide(req({ protocol: 0, currentId: 'aaaa-1' }), upd, none)?.part, 'manifest');
  assertEquals(decide(req(), null, none)?.part, 'directive');
  assertEquals(decide(req({ protocol: 0 }), null, none), null);
  assertEquals(decide(req(), null, null), null);
});

Deno.test('rollback goes back to the store build only for phones on a live update', () => {
  assertEquals(decide(req({ currentId: 'u9' }), back, none)?.body, back.directive);
  assertEquals(decide(req({ currentId: 'e1' }), back, none)?.body, none.directive);
  assertEquals(decide(req({ protocol: 0, currentId: 'u9' }), back, none), null);
});

Deno.test('multipart answer carries the signature', () => {
  const m = multipart('manifest', '{"id":"x"}', 'sig="s", keyid="main"', 'B');
  assertEquals(m.contentType, 'multipart/mixed; boundary=B');
  assert(m.body.startsWith('--B\r\ncontent-disposition: form-data; name="manifest"\r\n'));
  assert(m.body.includes('expo-signature: sig="s", keyid="main"\r\n\r\n{"id":"x"}\r\n--B--'));
});

Deno.test('only update files can be written', () => {
  assert(uploadPathOk('assets/' + 'a'.repeat(43)));
  assert(uploadPathOk('noupdate.json'));
  assert(uploadPathOk('production/1.0.0/android/current.json'));
  for (const p of ['assets/short', '../x', 'production/1.0.0/web/current.json', 'a/b/c/d/current.json', 'production/../android/current.json', 'other.json']) assert(!uploadPathOk(p), p);
});

Deno.test('stored files must look signed', () => {
  assert(parseSigned(JSON.stringify(upd)));
  assert(parseSigned(JSON.stringify(back)));
  assertEquals(parseSigned(JSON.stringify({ kind: 'update', manifest: '{}', sig: 'nope' })), null);
  assertEquals(parseSigned('not json'), null);
  assert(parseNoUpdate(JSON.stringify(none)));
  assertEquals(parseNoUpdate(JSON.stringify({ directive: '{"type":"rollBackToEmbedded"}', sig: 'x' })), null);
});

const good = { iss: 'https://token.actions.githubusercontent.com', aud: 'pahun-updates', repository: 'Techshy-Private-Limited/Pahun-App', ref: 'refs/heads/main', workflow_ref: PUBLISH_WORKFLOW, exp: 2000, nbf: 900 };
Deno.test('only live-update.yml on main in Pahun-App may publish', () => {
  assert(claimsOk(good, 1000));
  for (const bad of [{ repository: 'someone/Pahun-App' }, { ref: 'refs/heads/dev' }, { aud: 'sts.amazonaws.com' }, { exp: 999 }, { nbf: 1200 },
    { workflow_ref: 'Techshy-Private-Limited/Pahun-App/.github/workflows/ci.yml@refs/heads/main' }, { iss: 'https://evil.example' }]) {
    assert(!claimsOk({ ...good, ...bad }, 1000), JSON.stringify(bad));
  }
});

Deno.test('GitHub token signature is checked', async () => {
  const kp = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const pub = { ...(await crypto.subtle.exportKey('jwk', kp.publicKey)), kid: 'k1' };
  const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const enc = (o: unknown) => b64(new TextEncoder().encode(JSON.stringify(o)));
  const now = Date.now() / 1000;
  const make = async (claims: object, kid = 'k1') => {
    const head = `${enc({ alg: 'RS256', kid })}.${enc(claims)}`;
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', kp.privateKey, new TextEncoder().encode(head)));
    return `${head}.${b64(sig)}`;
  };
  const claims = { ...good, exp: now + 300, nbf: now - 10 };
  assert(await verifyGithubToken(await make(claims), { keys: [pub] }));
  assert(!(await verifyGithubToken(await make(claims, 'k2'), { keys: [pub] })));
  const t = await make(claims);
  const forged = t.split('.'); forged[1] = enc({ ...claims, repository: 'x/y' });
  assert(!(await verifyGithubToken(forged.join('.'), { keys: [pub] })));
});
