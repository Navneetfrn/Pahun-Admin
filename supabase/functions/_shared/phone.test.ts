import { assertEquals } from 'jsr:@std/assert@1';
import { phoneDigits } from './phone.ts';

Deno.test('phone numbers typed at a stall', () => {
  assertEquals(phoneDigits('98765 43210'), '919876543210');
  assertEquals(phoneDigits('+91 98765-43210'), '919876543210');
  assertEquals(phoneDigits('09876543210'), '919876543210');
  assertEquals(phoneDigits('919876543210'), '919876543210');
  assertEquals(phoneDigits('12345'), null);
  assertEquals(phoneDigits('5876543210'), null); // Indian mobiles start with 6 to 9
  assertEquals(phoneDigits(''), null);
});
