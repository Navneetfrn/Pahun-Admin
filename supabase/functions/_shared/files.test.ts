import { assertEquals } from 'jsr:@std/assert@1';
import { decodeUpload, sniff } from './files.ts';

Deno.test('sniff knows the real file kind', () => {
  assertEquals(sniff(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))?.mime, 'image/jpeg');
  assertEquals(sniff(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))?.mime, 'image/png');
  assertEquals(sniff(new TextEncoder().encode('%PDF-1.7 hello'))?.mime, 'application/pdf');
  assertEquals(sniff(new TextEncoder().encode('<script>alert(1)</script>')), null);
});

Deno.test('a script renamed as a photo is refused', () => {
  const fake = 'data:image/jpeg;base64,' + btoa('<html><script>alert(1)</script></html>');
  assertEquals('error' in decodeUpload(fake, { maxBytes: 1e6 }), true);
});

Deno.test('PDF only where papers are allowed', () => {
  const pdf = 'data:application/pdf;base64,' + btoa('%PDF-1.4 x');
  assertEquals('error' in decodeUpload(pdf, { maxBytes: 1e6 }), true);
  assertEquals('error' in decodeUpload(pdf, { maxBytes: 1e6, allowPdf: true }), false);
});

Deno.test('size cap is checked before decoding', () => {
  const big = 'data:image/png;base64,' + 'A'.repeat(2_000_000);
  assertEquals('error' in decodeUpload(big, { maxBytes: 1e6 }), true);
});
