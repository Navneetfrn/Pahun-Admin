import { assertEquals } from 'jsr:@std/assert@1';
import { newCronFailures } from './alerts.ts';

Deno.test('each timed-job failure is reported once', () => {
  const f = [{ job: 'a', at: '2026-12-11T01:00:00Z', message: 'x' }, { job: 'b', at: '2026-12-11T03:00:00Z', message: 'y' }];
  const first = newCronFailures(f, null);
  assertEquals(first.fresh.length, 2);
  assertEquals(first.newest, '2026-12-11T03:00:00Z');
  assertEquals(newCronFailures(f, first.newest).fresh.length, 0);
  assertEquals(newCronFailures([...f, { job: 'c', at: '2026-12-11T05:00:00Z', message: 'z' }], first.newest).fresh.length, 1);
});
