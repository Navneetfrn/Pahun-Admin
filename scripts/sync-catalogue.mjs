#!/usr/bin/env node
/**
 * Brings the live craft catalogue up to date with the one in this repo (content/crafts/).
 * Run by the "Admin panel" workflow (Run workflow), after the database and functions.
 *
 * - Crafts in the repo that the database doesn't have yet are added as published.
 * - Crafts that have no photo in the database get the repo's checked photo. Anything staff have
 *   written in the admin panel (text, visibility, existing photos) is never overwritten.
 * - Then publishes what the app reads, exactly like the admin panel's Publish does:
 *   content/crafts/index.json, details/<id>.json and the photos, in Supabase storage.
 *
 * Needs SUPABASE_ACCESS_TOKEN, API (https://api.supabase.com/v1/projects/<ref>) and REF.
 * The service key is read from the project and never printed.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const { SUPABASE_ACCESS_TOKEN: TOKEN, API, REF } = process.env;
if (!TOKEN || !API || !REF) throw new Error('Set SUPABASE_ACCESS_TOKEN, API and REF');
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'content', 'crafts');
const URL_ = `https://${REF}.supabase.co`;
const CACHE = '60';
const FIELDS = ['name', 'state', 'region', 'category', 'gi', 'giNo', 'giChecked', 'status', 'sc', 'tags', 'img', 'summary', 'story', 'steps', 'materials', 'wiki', 'sources', 'photos'];
const pick = (c) => Object.fromEntries(FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));
const indexRow = (c) => {
  const row = { id: c.id, name: c.name, state: c.state, region: c.region, category: c.category, gi: c.gi, status: c.status, sc: c.sc, tags: c.tags || [], summary: c.summary, rev: c.rev };
  if (c.giNo && c.giChecked) row.giNo = c.giNo;
  if (c.img) row.img = c.img;
  if (c.photos?.[0]) row.photo = c.photos[0].src;
  return row;
};
const detailOf = (c) => ({ id: c.id, story: c.story, steps: c.steps, materials: c.materials, wiki: c.wiki, sources: c.sources, photos: c.photos, rev: c.rev });

async function sql(query) {
  const r = await fetch(`${API}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) });
  const t = await r.text();
  if (!r.ok) throw new Error(`database ${r.status}: ${t.slice(0, 300)}`);
  return JSON.parse(t || '[]');
}

const keys = await (await fetch(`${API}/api-keys?reveal=true`, { headers: { Authorization: `Bearer ${TOKEN}` } })).json();
const service = (keys.find?.((k) => k.type === 'secret') ?? keys.find?.((k) => k.name === 'service_role'))?.api_key;
if (!service) throw new Error('Could not read the project service key');

async function put(p, body, type) {
  for (let i = 0; ; i++) {
    const r = await fetch(`${URL_}/storage/v1/object/content/${p}`, {
      method: 'POST', body,
      headers: { Authorization: `Bearer ${service}`, apikey: service, 'Content-Type': type, 'x-upsert': 'true', 'cache-control': `max-age=${CACHE}` },
    });
    if (r.ok) return;
    if (i < 3 && (r.status === 429 || r.status >= 500)) { await new Promise((ok) => setTimeout(ok, 2000 * (i + 1))); continue; }
    throw new Error(`upload ${p}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  }
}

// 1. The repo's catalogue, as admin rows.
const index = JSON.parse(await fs.readFile(path.join(root, 'index.json'), 'utf8'));
const rows = [];
for (const c of index.crafts) {
  let d = {};
  try { d = JSON.parse(await fs.readFile(path.join(root, 'details', `${c.id}.json`), 'utf8')); } catch {}
  const photos = (d.photos ?? []).filter((p) => p?.src);
  rows.push({ id: c.id, data: pick({ ...c, ...d, photos }) });
}
const json = JSON.stringify(rows);
const TAG = '$pahun_sync$';
if (json.includes(TAG)) throw new Error('catalogue text contains the quote tag');

// 2. Add missing crafts; fill in photos only where the database has none.
await sql(`
  insert into public.crafts (id, data, visibility, rev, updated_by)
  select r->>'id', r->'data', 'published', 1, 'repo-sync' from jsonb_array_elements(${TAG}${json}${TAG}::jsonb) r
  on conflict (id) do update
    set data = public.crafts.data || jsonb_build_object('photos', excluded.data->'photos'),
        rev = public.crafts.rev + 1, updated_at = now(), updated_by = 'repo-sync'
    where coalesce(jsonb_array_length(public.crafts.data->'photos'), 0) = 0
      and coalesce(jsonb_array_length(excluded.data->'photos'), 0) > 0;`);

// 3. Publish what the app reads.
const live = (await sql(`select id, data, rev from public.crafts where visibility = 'published'`)).map((r) => ({ ...r.data, id: r.id, rev: r.rev }));
let imgs = 0;
for (const c of live) {
  for (const p of c.photos ?? []) {
    try {
      await put(`crafts/${p.src}`, await fs.readFile(path.join(root, p.src)), 'image/jpeg');
      imgs++;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e; // a photo staff uploaded in the admin is already in storage
    }
  }
  await put(`crafts/details/${c.id}.json`, JSON.stringify(detailOf(c)), 'application/json');
}
await put('crafts/index.json', JSON.stringify({ version: 1, updatedAt: Date.now(), crafts: live.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name)).map(indexRow) }), 'application/json');
console.log(`Catalogue published: ${live.length} crafts, ${live.filter((c) => c.photos?.length).length} with a photo (${imgs} photo files uploaded).`);
