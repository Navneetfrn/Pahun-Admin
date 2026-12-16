import { assertEquals } from 'jsr:@std/assert@1';
import { compareVersions, RETRY_SAFE, stripVersion, switchedOff, tooOld } from './appconfig.ts';

Deno.test('versions compare by number, not text', () => {
  assertEquals(compareVersions('1.10.0', '1.9.9'), 1);
  assertEquals(compareVersions('1.0.0', '1.0.0'), 0);
  assertEquals(compareVersions('0.9.0', '1.0.0'), -1);
  assertEquals(compareVersions('junk', '0.0.1'), -1);
});

Deno.test('only apps that say they are older than allowed are stopped', () => {
  assertEquals(tooOld(null, '2.0.0'), false);
  assertEquals(tooOld('1.0.0', '2.0.0'), true);
  assertEquals(tooOld('2.0.0', '2.0.0'), false);
});

Deno.test('a switched-off feature closes only its own routes', () => {
  assertEquals(switchedOff('POST /orders', { checkout: false }), 'checkout');
  assertEquals(switchedOff('POST /orders', { checkout: true }), null);
  assertEquals(switchedOff('POST /orders', {}), null);
  assertEquals(switchedOff('POST /reports', { checkout: false }), null);
});

Deno.test('v1 in the path is the same route', () => {
  assertEquals(stripVersion(['v1', 'artisans']), ['artisans']);
  assertEquals(stripVersion(['artisans']), ['artisans']);
});

Deno.test('payments and messages are retry-safe', () => {
  assertEquals(RETRY_SAFE.has('POST /orders'), true);
  assertEquals(RETRY_SAFE.has('POST /artisan/notify-followers'), true);
  assertEquals(RETRY_SAFE.has('GET /me/orders'), false);
});
