/** Indian mobile numbers as Supabase Auth stores them: 91 and ten digits, no plus. Null if it isn't one. */
export function phoneDigits(p: unknown): string | null {
  let d = String(p ?? '').replace(/\D/g, '');
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  if (d.length === 10) d = `91${d}`;
  return /^91[6-9]\d{9}$/.test(d) ? d : null;
}
