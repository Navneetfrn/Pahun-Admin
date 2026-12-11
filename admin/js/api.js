/**
 * Data layer for the admin panel.
 *
 * Live mode talks to Supabase: tables for crafts and uploads, storage for photos and the
 * published content the app reads, and Edge Functions for AI (see supabase/).
 * Demo mode runs entirely in this browser (IndexedDB), seeded with the real catalogue, so the
 * panel can be tried before the server is deployed. Nothing in demo mode reaches the app.
 */
import { DEMO_DRAFTS, DEMO_CLEAN, demoSubmissions } from './demo.js';


/* ---------- tiny IndexedDB key-value store (demo mode) ---------- */
const memory = new Map();
let dbp = null;
function idb() {
  if (!dbp) {
    dbp = new Promise((resolve) => {
      try {
        const r = indexedDB.open('pahun-admin-demo', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  return dbp;
}
async function kvGet(key) {
  const db = await idb();
  if (!db) return memory.get(key);
  return new Promise((res) => {
    const q = db.transaction('kv').objectStore('kv').get(key);
    q.onsuccess = () => res(q.result);
    q.onerror = () => res(memory.get(key));
  });
}
async function kvSet(key, val) {
  memory.set(key, val);
  const db = await idb();
  if (!db) return;
  await new Promise((res) => {
    const t = db.transaction('kv', 'readwrite');
    t.objectStore('kv').put(val, key);
    t.oncomplete = res;
    t.onerror = res;
  });
}

const STATUS_SC = { 'Widely practised': 'g', Practised: 'g', Declining: 'm', Endangered: 'r' };
export const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 40);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(paths) {
  for (const p of paths) {
    try {
      const r = await fetch(p);
      if (r.ok) return await r.json();
    } catch {}
  }
  return null;
}

/* ---------- Supabase (live) ---------- */
const SUPABASE_JS = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
const CACHE = '60'; // seconds phones may cache a content file

/** Builds crafts/index.json rows from full craft records (same shape the app bundles). */
const indexRow = (c) => {
  const row = { id: c.id, name: c.name, state: c.state, region: c.region, category: c.category, gi: c.gi, status: c.status, sc: c.sc, tags: c.tags || [], summary: c.summary, rev: c.rev };
  if (c.giNo && c.giChecked) row.giNo = c.giNo;
  if (c.img) row.img = c.img;
  if (c.photos?.[0]) row.photo = c.photos[0].src;
  return row;
};
const detailOf = (c) => ({ id: c.id, story: c.story, steps: c.steps, materials: c.materials, wiki: c.wiki, sources: c.sources, photos: c.photos, rev: c.rev });
const FIELDS = ['name', 'state', 'region', 'category', 'gi', 'giNo', 'giChecked', 'status', 'sc', 'tags', 'img', 'summary', 'story', 'steps', 'materials', 'wiki', 'sources', 'photos'];
const pick = (c) => Object.fromEntries(FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));
const fromRow = (r) => ({ ...r.data, id: r.id, visibility: r.visibility, rev: r.rev, updatedAt: Date.parse(r.updated_at), updatedBy: r.updated_by });
const dataUrlToBlob = async (u) => (await fetch(u)).blob();

async function supabaseApi({ supabaseUrl, supabaseAnonKey }) {
  const { createClient } = await import(SUPABASE_JS);
  const sb = createClient(supabaseUrl, supabaseAnonKey);
  const pub = (path) => `${supabaseUrl}/storage/v1/object/public/content/${path}`;
  let session = (await sb.auth.getSession()).data.session;
  let me = null;
  const who = () => me?.name || session?.user?.email || 'staff';
  const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
  const put = (path, body, type) => sb.storage.from('content').upload(path, body, { upsert: true, contentType: type, cacheControl: CACHE }).then(must);
  const putJson = (path, obj) => put(path, new Blob([JSON.stringify(obj)], { type: 'application/json' }), 'application/json');

  async function fn(body) {
    const { data, error } = await sb.functions.invoke('ai', { body });
    if (error) {
      let msg = error.message;
      try { msg = (await error.context.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    return data;
  }

  async function publishIndex(detailIds = []) {
    const rows = must(await sb.from('crafts').select('*').eq('visibility', 'published')).map(fromRow);
    for (const c of rows.filter((x) => detailIds.includes(x.id))) await putJson(`crafts/details/${c.id}.json`, detailOf(c));
    await putJson('crafts/index.json', { version: 1, updatedAt: Date.now(), crafts: rows.sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name)).map(indexRow) });
  }

  /** First sign-in on a new project: copy the 47 crafts (and their photos) bundled with the site. */
  async function importBundled(onStatus = () => {}) {
    const index = await fetchJson(['content/crafts/index.json', '../content/crafts/index.json']);
    const all = (await fetchJson(['content/crafts/all-details.json', '../content/crafts/all-details.json'])) || {};
    if (!index?.crafts?.length) throw new Error('Could not find the bundled catalogue to import');
    const rows = [];
    for (const [i, r] of index.crafts.entries()) {
      onStatus(`Importing ${i + 1} of ${index.crafts.length}: ${r.name}`);
      const d = all[r.id] || {};
      const c = { ...r, story: d.story || '', steps: d.steps || [], materials: d.materials || [], wiki: d.wiki || '', sources: d.sources || [], photos: d.photos || [] };
      for (const p of c.photos) {
        const res = await fetch(`content/crafts/${p.src}`).catch(() => null);
        if (res?.ok) await put(`crafts/${p.src}`, await res.blob(), res.headers.get('content-type') || 'image/jpeg');
      }
      rows.push({ id: r.id, data: pick(c), visibility: 'published', rev: 1, updated_by: 'import' });
    }
    must(await sb.from('crafts').upsert(rows));
    onStatus('Publishing the catalogue');
    await publishIndex(rows.map((r) => r.id));
  }

  const signedUrls = async (paths) => {
    const priv = paths.filter((p) => !p.startsWith('works/'));
    const map = {};
    if (priv.length) {
      const { data } = await sb.storage.from('uploads').createSignedUrls(priv, 3600);
      for (const x of data || []) map[x.path] = x.signedUrl;
    }
    return paths.map((p) => (p.startsWith('works/') ? pub(p) : map[p] || ''));
  };
  const fromSub = async (r) => ({
    id: r.id, kind: r.kind, artisanId: r.artisan_id, artisanName: r.artisan_name, craft: r.craft, lang: r.lang,
    original: r.original, clean: r.clean, tell: r.tell, status: r.status, note: r.note,
    at: Date.parse(r.created_at), reviewedBy: r.reviewed_by, reviewedAt: r.reviewed_at && Date.parse(r.reviewed_at),
    urls: { original: await signedUrls(r.original.photos || []), clean: await signedUrls(r.clean.photos || []) },
  });
  async function publishWorks() {
    // The newest 200 only: the app pages through the rest from the works table.
    const rows = must(await sb.from('submissions').select('*').eq('status', 'published').order('reviewed_at', { ascending: false }).limit(200));
    await putJson('works/index.json', {
      version: 1, updatedAt: Date.now(),
      works: rows.map((r) => ({ id: r.id, artisanId: r.artisan_id, artisanName: r.artisan_name, craft: r.craft, title: r.clean.title, story: r.clean.story, price: r.clean.price, mode: r.clean.mode, category: r.clean.category, photos: r.clean.photos, at: Date.parse(r.reviewed_at || r.created_at) })),
    });
  }
  const review = (id, patch) => sb.from('submissions').update({ ...patch, reviewed_by: who(), reviewed_at: new Date().toISOString() }).eq('id', id).then(must);

  return {
    mode: 'live',
    notifies: false, // artisans and followers get no push yet: that needs the Pahun API
    base: supabaseUrl,
    signedIn: () => !!session,
    /** A saved session without the 2-step code is sent to the ops page to finish signing in. */
    async needsCode() {
      if (!session) return false;
      const aal = must(await sb.auth.mfa.getAuthenticatorAssuranceLevel());
      if (aal.currentLevel === 'aal2') return false;
      location.href = '/ops/?next=' + encodeURIComponent(location.pathname);
      return true;
    },
    async login(email, password) {
      const data = must(await sb.auth.signInWithPassword({ email: email.trim(), password }));
      session = data.session;
      const ok = must(await sb.rpc('is_admin'));
      if (!ok) { await sb.auth.signOut(); session = null; throw new Error('This account is not on the staff list. Ask the owner to add your email.'); }
      // Staff need the 6-digit authenticator code too: the ops page asks for it, then sends you back.
      const aal = must(await sb.auth.mfa.getAuthenticatorAssuranceLevel());
      if (aal.currentLevel !== 'aal2') { location.href = '/ops/?next=' + encodeURIComponent(location.pathname); await new Promise(() => {}); }
      return data;
    },
    logout() { sb.auth.signOut(); session = null; },
    async me() {
      const email = session.user.email;
      const rows = must(await sb.from('admins').select('name').ilike('email', email));
      if (!rows.length) throw Object.assign(new Error('This account is not on the staff list'), { auth: true });
      me = { name: rows[0].name || email, email };
      let ai = false;
      try { ai = (await fn({ action: 'status' })).ai; } catch {}
      return { ...me, ai };
    },
    async crafts() {
      let rows = must(await sb.from('crafts').select('*'));
      if (!rows.length) {
        await importBundled((m) => { const el = document.querySelector('#app .mute'); if (el) el.textContent = m; });
        rows = must(await sb.from('crafts').select('*'));
      }
      return rows.map(fromRow);
    },
    craft: async (id) => {
      const rows = must(await sb.from('crafts').select('*').eq('id', id));
      return rows[0] ? fromRow(rows[0]) : null;
    },
    async saveCraft(input, publish, isNew) {
      const id = slug(input.id || input.name);
      if (!id) throw new Error('Give the craft a name');
      if (!input.name || !input.state) throw new Error('Name and state are needed');
      const prev = (must(await sb.from('crafts').select('*').eq('id', id)))[0];
      if (isNew && prev) throw new Error('A craft with this name is already in the catalogue. Search for it and edit that one.');
      const visibility = publish ? 'published' : prev?.visibility || 'draft';
      if (visibility === 'published') {
        if (!input.summary || !input.story) throw new Error('Add a summary and the story before publishing');
        if (input.giNo && !input.giChecked) throw new Error('Tick “I checked this on the GI Registry” before publishing a GI number');
      }
      const data = pick({ ...input, sc: STATUS_SC[input.status] || 'g', img: 'img' in input && !input.img ? undefined : prev?.data?.img, giChecked: input.giNo ? input.giChecked : null });
      const row = must(await sb.from('crafts').upsert({ id, data, visibility, rev: (prev?.rev || 0) + 1, updated_at: new Date().toISOString(), updated_by: who() }).select().single());
      if (visibility === 'published' || prev?.visibility === 'published') await publishIndex([id]);
      return fromRow(row);
    },
    async setVisibility(id, visibility) {
      const prev = (must(await sb.from('crafts').select('rev').eq('id', id)))[0];
      const row = must(await sb.from('crafts').update({ visibility, rev: (prev?.rev || 0) + 1, updated_at: new Date().toISOString(), updated_by: who() }).eq('id', id).select().single());
      await publishIndex([id]);
      return fromRow(row);
    },
    async uploadPhoto(dataUrl, name) {
      const path = `img/${slug(name) || 'photo'}-${Date.now().toString(36)}.jpg`;
      await put(`crafts/${path}`, await dataUrlToBlob(dataUrl), 'image/jpeg');
      return path;
    },
    craftPhotoUrl: (src) => pub(`crafts/${src}`),
    bundledUrl: (key) => `demo/${key}.jpg`,
    draftCraft: (q) => fn({ action: 'draft-craft', ...q }),
    cleanSubmission: (id) => fn({ action: 'clean-submission', id }),
    async submissions() {
      const rows = must(await sb.from('submissions').select('*').order('created_at', { ascending: false }).limit(300));
      return Promise.all(rows.map(fromSub));
    },
    async saveSubmission(id, clean) {
      const photos = [];
      for (const p of clean.photos) {
        if (String(p).startsWith('data:')) {
          const path = `works/${id}-${Date.now().toString(36)}${photos.length}.jpg`;
          await put(path, await dataUrlToBlob(p), 'image/jpeg');
          photos.push(path);
        } else photos.push(p);
      }
      const row = must(await sb.from('submissions').update({ clean: { ...clean, photos } }).eq('id', id).select().single());
      return fromSub(row);
    },
    async publishSubmission(id) {
      const r = must(await sb.from('submissions').select('*').eq('id', id).single());
      if (!r.clean.title || !r.clean.photos?.length) throw new Error('Add a title and at least one photo');
      const photos = [];
      for (const p of r.clean.photos) {
        if (p.startsWith('works/')) { photos.push(p); continue; }
        const blob = must(await sb.storage.from('uploads').download(p));
        const path = `works/${id}-${p.split('/').pop()}`;
        await put(path, blob, blob.type || 'image/jpeg');
        photos.push(path);
      }
      await review(id, { status: 'published', clean: { ...r.clean, photos } });
      // Artisans who signed in to the app get the piece on their page (and in the shop if priced).
      if (r.artisan_uid && Number(r.clean.price) >= 50) {
        const exists = must(await sb.from('works').select('id').eq('submission_id', id));
        const row = { artisan_id: r.artisan_uid, submission_id: id, title: r.clean.title, story: r.clean.story || null, price_inr: Math.round(Number(r.clean.price)), photos };
        if (exists.length) must(await sb.from('works').update(row).eq('id', exists[0].id));
        else must(await sb.from('works').insert(row));
      }
      await publishWorks();
      return { ok: true, told: 0 };
    },
    askChanges: (id, note) => review(id, { status: 'changes', note }),
    rejectSubmission: (id, note) => review(id, { status: 'rejected', note }),
  };
}

/* ---------- demo ---------- */
function demoApi() {
  let state = null;
  const who = 'You (demo)';
  async function load() {
    if (state) return state;
    state = await kvGet('state');
    if (!state) {
      const index = await fetchJson(['content/crafts/index.json', '../content/crafts/index.json', '/content/crafts/index.json']);
      const all = (await fetchJson(['content/crafts/all-details.json', '../content/crafts/all-details.json', '/content/crafts/all-details.json'])) || {};
      const crafts = {};
      for (const row of index?.crafts || []) {
        const d = all[row.id] || {};
        crafts[row.id] = { ...row, story: d.story || '', steps: d.steps || [], materials: d.materials || [], wiki: d.wiki || '', sources: d.sources || [], photos: d.photos || [], visibility: 'published', rev: 1, updatedAt: Date.now() - 86400000 * 3, updatedBy: 'import' };
      }
      state = { crafts, subs: demoSubmissions(), photos: {} };
      await kvSet('state', state);
    }
    return state;
  }
  const persist = () => kvSet('state', state);
  const resolve = (p) => (p && p.startsWith('demo:') ? state.photos[p] : p);
  const withUrls = (s) => ({ ...s, urls: { original: s.original.photos.map(resolve), clean: s.clean.photos.map(resolve) } });

  return {
    mode: 'demo',
    notifies: true,
    base: '',
    signedIn: () => true,
    login: async () => ({ name: who }),
    logout() {},
    me: async () => ({ name: who, email: 'demo', ai: false }),
    async reset() { state = null; await kvSet('state', null); },
    crafts: async () => Object.values((await load()).crafts),
    craft: async (id) => (await load()).crafts[id] || null,
    async saveCraft(input, publish, isNew) {
      await load();
      const id = slug(input.id || input.name);
      if (!id) throw new Error('Give the craft a name');
      if (isNew && state.crafts[id]) throw new Error('A craft with this name is already in the catalogue. Search for it and edit that one.');
      if (!input.name || !input.state) throw new Error('Name and state are needed');
      const prev = state.crafts[id];
      const visibility = publish ? 'published' : prev?.visibility || 'draft';
      if (visibility === 'published') {
        if (!input.summary || !input.story) throw new Error('Add a summary and the story before publishing');
        if (input.giNo && !input.giChecked) throw new Error('Tick “I checked this on the GI Registry” before publishing a GI number');
      }
      const c = { ...prev, ...input, img: 'img' in input && !input.img ? undefined : prev?.img, id, sc: STATUS_SC[input.status] || 'g', visibility, rev: (prev?.rev || 0) + 1, updatedAt: Date.now(), updatedBy: who };
      state.crafts[id] = c;
      await persist();
      return c;
    },
    async setVisibility(id, visibility) {
      await load();
      const c = state.crafts[id];
      Object.assign(c, { visibility, rev: c.rev + 1, updatedAt: Date.now(), updatedBy: who });
      await persist();
      return c;
    },
    async uploadPhoto(dataUrl, name) {
      await load();
      const key = `demo:img/${slug(name) || 'photo'}-${Date.now().toString(36)}.jpg`;
      state.photos[key] = dataUrl;
      await persist();
      return key;
    },
    craftPhotoUrl: (src) => (src?.startsWith('demo:') ? state?.photos[src] : `content/crafts/${src}`),
    bundledUrl: (key) => `demo/${key}.jpg`,
    async draftCraft({ name }) {
      await wait(2200);
      const d = DEMO_DRAFTS[slug(name)];
      if (!d) throw new Error('In this demo, AI research works for “Kinnauri shawl”. Once the server is set up it works for any craft.');
      return structuredClone(d);
    },
    async cleanSubmission(id) {
      await wait(1600);
      const r = DEMO_CLEAN[id];
      if (!r) throw new Error('No sample clean-up for this one in the demo');
      return structuredClone(r);
    },
    submissions: async () => Object.values((await load()).subs).sort((a, b) => b.at - a.at).map(withUrls),
    async saveSubmission(id, clean) {
      await load();
      const s = state.subs[id];
      const photos = [];
      for (const p of clean.photos) {
        if (String(p).startsWith('data:')) {
          const key = `demo:works/${id}-${Date.now().toString(36)}${photos.length}.jpg`;
          state.photos[key] = p;
          photos.push(key);
        } else photos.push(p);
      }
      s.clean = { ...clean, photos };
      await persist();
      return withUrls(s);
    },
    async publishSubmission(id) {
      await load();
      const s = state.subs[id];
      if (!s.clean.title || !s.clean.photos.length) throw new Error('Add a title and at least one photo');
      Object.assign(s, { status: 'published', reviewedBy: who, reviewedAt: Date.now() });
      await persist();
      return { ok: true, told: s.tell ? 1240 : 0 };
    },
    async askChanges(id, note) {
      await load();
      Object.assign(state.subs[id], { status: 'changes', note, reviewedBy: who, reviewedAt: Date.now() });
      await persist();
    },
    async rejectSubmission(id, note) {
      await load();
      Object.assign(state.subs[id], { status: 'rejected', note, reviewedBy: who, reviewedAt: Date.now() });
      await persist();
    },
  };
}

/**
 * Picks the mode: Supabase when admin/config.js has the project's address (written by the
 * GitHub Pages workflow), otherwise the in-browser demo.
 */
export async function connect() {
  let cfg = {};
  try { cfg = (await import('../config.js')).default || {}; } catch {}
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) return supabaseApi(cfg);
  return demoApi();
}
