/* Keeps the ops page and the QR sticker scanner on the phone, so the link screen opens at a
   fairground with no signal. Network first (staff always get the newest page when there is a
   signal), the saved copy only when the network fails. Never stores Supabase replies: data
   and sign-in always go to the server. */
const CACHE = 'pahun-ops-v1';
const SAVE = (u) => u.origin === self.location.origin || u.hostname === 'cdn.jsdelivr.net' || u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !SAVE(u)) return;
  e.respondWith((async () => {
    try {
      const r = await fetch(e.request);
      if (r.ok || r.type === 'opaque') (await caches.open(CACHE)).put(e.request, r.clone());
      return r;
    } catch (err) {
      const hit = await caches.match(e.request, { ignoreSearch: u.origin === self.location.origin });
      if (hit) return hit;
      throw err;
    }
  })());
});
