#!/usr/bin/env node
/**
 * Brings the live craft catalogue up to date with the one bundled in content/crafts/.
 * Run by the "Admin panel" workflow on publish (Actions > Admin panel > Run workflow).
 *
 * Safe to run again and again. It never undoes staff work in the admin panel:
 * - a bundled craft that isn't in the database yet is added as published, with its photos;
 * - a craft already in the database keeps its text and its visibility (hidden stays hidden). It only
 *   gets the bundled photos when it has none of its own yet;
 * - then crafts/index.json (and the details of added or changed crafts) are rewritten in the public
 *   `content` bucket, in the same shape the admin panel writes (see admin/js/api.js publishIndex).
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_KEY in the environment (the workflow reads them from the
 * Supabase management API; they are never printed).
 */
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'content', 'crafts');
const URL_ = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_SERVICE_KEY;
if (!URL_ || !KEY) { console.error('SUPABASE_URL and SUPABASE_SERVICE_KEY are needed'); process.exit(1); }
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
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

async function rest(path, init = {}) {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { ...H, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  if (!r.ok) throw new Error(`${init.method || 'GET'} ${path.split('?')[0]}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.status === 204 ? null : r.json().catch(() => null);
}
async function put(path, body, type) {
  const r = await fetch(`${URL_}/storage/v1/object/content/${path}`, {
    method: 'POST', body, headers: { ...H, 'Content-Type': type, 'x-upsert': 'true', 'cache-control': `max-age=${CACHE}` },
  });
  if (!r.ok) throw new Error(`upload ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
}
const putJson = (path, obj) => put(path, JSON.stringify(obj), 'application/json');

const index = JSON.parse(await readFile(join(root, 'index.json'), 'utf8'));
const all = JSON.parse(await readFile(join(root, 'all-details.json'), 'utf8'));
const detail = async (id) => {
  try { return JSON.parse(await readFile(join(root, 'details', `${id}.json`), 'utf8')); } catch { return all[id] || {}; }
};
const bundled = [];
for (const r of index.crafts) {
  const d = await detail(r.id);
  bundled.push({ ...r, story: d.story || '', steps: d.steps || [], materials: d.materials || [], wiki: d.wiki || '', sources: d.sources || [], photos: d.photos || [] });
}

// Page through the table 500 rows at a time (staff lists cap at 500).
const live = new Map();
for (let from = 0; ; from += 500) {
  const rows = await rest(`crafts?select=id,visibility,rev,data&order=id&offset=${from}&limit=500`);
  for (const r of rows) live.set(r.id, r);
  if (rows.length < 500) break;
}

const uploaded = new Set();
async function uploadPhotos(c) {
  for (const p of c.photos || []) {
    if (uploaded.has(p.src)) continue;
    await put(`crafts/${p.src}`, await readFile(join(root, p.src)), 'image/jpeg');
    uploaded.add(p.src);
  }
}

const added = [];
const photographed = [];
for (const c of bundled) {
  const row = live.get(c.id);
  if (!row) {
    await uploadPhotos(c);
    added.push({ id: c.id, data: pick(c), visibility: 'published', rev: 1, updated_by: 'import' });
  } else if (!(row.data.photos || []).length && !row.data.img && c.photos.length) {
    await uploadPhotos(c);
    const rev = (row.rev || 1) + 1;
    await rest(`crafts?id=eq.${encodeURIComponent(c.id)}`, { method: 'PATCH', body: JSON.stringify({ data: { ...row.data, photos: c.photos }, rev, updated_by: 'import', updated_at: new Date().toISOString() }) });
    photographed.push(c.id);
  }
}
for (let i = 0; i < added.length; i += 200) {
  await rest('crafts', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(added.slice(i, i + 200)) });
}
console.log(`Added ${added.length} crafts; added photos to ${photographed.length} crafts that had none.`);

if (added.length || photographed.length || process.argv.includes('--reindex')) {
  const published = [];
  for (let from = 0; ; from += 500) {
    const rows = await rest(`crafts?select=*&visibility=eq.published&order=id&offset=${from}&limit=500`);
    published.push(...rows.map((r) => ({ ...r.data, id: r.id, rev: r.rev })));
    if (rows.length < 500) break;
  }
  const changed = new Set([...added.map((r) => r.id), ...photographed]);
  for (const c of published.filter((x) => changed.has(x.id))) await putJson(`crafts/details/${c.id}.json`, detailOf(c));
  await putJson('crafts/index.json', { version: 1, updatedAt: Date.now(), crafts: published.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name)).map(indexRow) });
  console.log(`Published the catalogue: ${published.length} crafts.`);
}
