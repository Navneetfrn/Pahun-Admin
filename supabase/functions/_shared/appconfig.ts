/** Feature switches, the oldest app version still allowed, and the API version (progress board 159, 175).
 *  Pure helpers here; the api function reads the values from the settings table. */

export type AppConfig = { api: number; features: Record<string, boolean>; minAppVersion: string };

/** -1, 0 or 1, comparing "1.2.3" style versions; anything unreadable counts as 0.0.0. */
export function compareVersions(a: string, b: string) {
  const p = (v: string) => (/^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : [0, 0, 0]);
  const [x, y] = [p(a), p(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/** True when the app says which version it is and that version is older than allowed.
 *  An app that sends no version (the website, older builds) is let through. */
export const tooOld = (sent: string | null, min: string) => !!sent && compareVersions(sent, min) < 0;

/** Which switch turns each route off. Routes not listed are always on (reading, account, safety). */
const FEATURE_OF: Record<string, string> = {
  'POST /orders': 'checkout', 'POST /payments/verify': 'checkout',
  'POST /meets': 'meets', 'POST /meets/:id/rsvp': 'meets',
  'POST /artisans/:id/asks': 'asks',
  'POST /artisans/:id/support': 'support',
  'POST /artisan/thanks': 'thanks',
  'POST /invites': 'invites',
  'POST /referrals': 'referrals',
  'POST /classes/request': 'classes',
  'POST /artisan/notify-followers': 'notify',
};
/** The switch for a route, if it has one and it is off. */
export const switchedOff = (route: string, features: Record<string, boolean>) => {
  const f = FEATURE_OF[route];
  return f && features[f] === false ? f : null;
};

/** Routes where a retried tap must not act twice; the app sends an Idempotency-Key with these. */
export const RETRY_SAFE = new Set([
  'POST /orders', 'POST /artisans/:id/asks', 'POST /artisans/:id/support', 'POST /artisan/thanks',
  'POST /artisan/notify-followers', 'POST /meets', 'POST /invites', 'POST /referrals', 'POST /reports',
  'POST /classes/request', 'POST /share-links', 'POST /me/privacy',
]);

/** "/api/v1/artisans" and "/api/artisans" both mean the same route: v1 is the current version. */
export function stripVersion(parts: string[]) {
  return parts[0] === 'v1' ? parts.slice(1) : parts;
}
