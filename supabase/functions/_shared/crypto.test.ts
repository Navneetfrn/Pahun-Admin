import { assertEquals } from 'jsr:@std/assert@1';
import { hmacHex, safeEqual } from './crypto.ts';

Deno.test('hmacHex matches a known Razorpay-style signature', async () => {
  // echo -n "order_1|pay_1" | openssl dgst -sha256 -hmac secret
  assertEquals(await hmacHex('secret', 'order_1|pay_1'), '52115a0d3400de9e86aade1f1b6eba9e8974604f4e267a9e9a16633a4c8dd2cb');
  assertEquals((await hmacHex('secret', 'x')).length, 64);
});

Deno.test('safeEqual refuses different lengths and values', () => {
  assertEquals(safeEqual('abc', 'abc'), true);
  assertEquals(safeEqual('abc', 'abd'), false);
  assertEquals(safeEqual('abc', 'abcd'), false);
  assertEquals(safeEqual('abc', undefined as unknown as string), false);
});
