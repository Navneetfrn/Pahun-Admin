import { connect, slug } from './api.js';
import { fileToDataUrl, openPhotoEditor } from './photo.js';

// GitHub Pages can't send X-Frame-Options: never run inside another site's frame (clickjacking).
if (window.top !== window.self) { document.documentElement.style.visibility = 'hidden'; try { window.top.location.replace(window.location.href); } catch { /* cross-origin parent */ } }

/* ---------- tiny DOM helper: text is always set as text, never as HTML ---------- */
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
const $ = (s) => document.querySelector(s);
/** replaceChildren that skips null and false, like h() does */
const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
const ICON = {
  crafts: 'M4 5h16v14H4zM4 9h16M9 9v10',
  review: 'M4 4h16v12H8l-4 4zM8 9h8M8 12h5',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1-1-3-2 .3-1.5-1.5.3-2-3-1-1 2h-2l-1-2-3 1 .3 2L5 8.3 3 8l-1 3 2 1v0l-2 1 1 3 2-.3 1.5 1.5-.3 2 3 1 1-2h2l1 2 3-1-.3-2 1.5-1.5 2 .3 1-3z',
  plus: 'M12 5v14M5 12h14',
  spark: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z',
  back: 'M15 5l-7 7 7 7',
};
const icon = (n) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', ICON[n]);
  s.append(p);
  return s;
};
let toastTimer;
function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 3600);
}
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return `${Math.round(m / 1440)} days ago`;
};
const words = (s) => (String(s || '').trim().match(/\S+/g) || []).length;
const inr = (n) => (n ? `₹${Number(n).toLocaleString('en-IN')}` : '');

const STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal', 'Andaman & Nicobar Islands', 'Chandigarh', 'Dadra & Nagar Haveli and Daman & Diu', 'Delhi', 'Jammu & Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'];
const CATEGORIES = ['Painting', 'Textile', 'Embroidery', 'Metal', 'Clay & pottery', 'Wood & toys', 'Grass & cane', 'Stone', 'Jewellery', 'Leather', 'Paper', 'Other'];
const STATUSES = ['Widely practised', 'Practised', 'Declining', 'Endangered'];
const TAGS = [['women', 'Women-led'], ['tribal', 'Tribal'], ['endangered', 'Endangered'], ['eco', 'Natural materials']];
const LICENCES = ['Pahun’s own photo', 'Used with permission', 'CC BY 4.0', 'CC BY-SA 4.0', 'CC0 / public domain'];
const GI_SEARCH = 'https://search.ipindia.gov.in/GIRPublicSearch/';

/* ---------- app state ---------- */
const S = { api: null, me: null, crafts: [], subs: [] };
const root = $('#app');

async function refresh() {
  [S.crafts, S.subs] = await Promise.all([S.api.crafts(), S.api.submissions()]);
}

function craftThumb(c) {
  const src = c.photos?.[0] ? S.api.craftPhotoUrl(c.photos[0].src) : c.img ? S.api.bundledUrl(c.img) : null;
  return h('div', { class: 'thumb' }, src ? h('img', { src, alt: '', loading: 'lazy', onerror: (e) => e.target.replaceWith(c.name[0]) }) : c.name[0]);
}

/* ---------- shell ---------- */
function shell(active, content) {
  const pending = S.subs.filter((s) => s.status === 'pending').length;
  const nav = (id, label, ic, count) =>
    h('button', { class: 'nav', 'aria-current': active === id ? 'page' : null, onclick: () => go(id) }, icon(ic), h('span', { class: 'lbl' }, label), count ? h('span', { class: 'count' }, count) : null);
  return h('div', { class: 'shell' },
    h('aside', { class: 'side' },
      h('div', { class: 'brand' }, h('img', { src: 'demo/logo.png', alt: 'pahun' }), h('span', {}, 'Admin')),
      nav('crafts', 'Craft catalogue', 'crafts'),
      nav('review', 'Review queue', 'review', pending),
      nav('settings', 'Settings', 'settings'),
      h('a', { class: 'nav', href: 'ops/', style: 'color:inherit;text-decoration:none' }, icon('review'), h('span', { class: 'lbl' }, 'Operations')),
      h('div', { class: 'grow' }),
      h('div', { class: 'who' }, h('div', {}, S.me?.name || ''), S.api.mode === 'live' ? h('button', { class: 'btn ghost sm', onclick: () => { S.api.logout(); start(); } }, 'Sign out') : h('span', { class: 'mute' }, 'Demo mode')),
    ),
    h('main', { class: 'main', id: 'main' },
      S.api.mode === 'demo'
        ? h('div', { class: 'banner' }, h('b', {}, 'Demo mode.'), 'Changes stay in this browser and do not reach the app. AI writing works for “Kinnauri shawl” and the sample uploads.')
        : null,
      content,
    ),
  );
}
function render(view) {
  root.replaceChildren(view);
  window.scrollTo(0, 0);
}
const go = (hash) => { if (location.hash === `#${hash}`) route(); else location.hash = hash; };

/* ---------- crafts list ---------- */
const filters = { q: '', state: '', show: 'all' };
function craftsView() {
  const all = S.crafts;
  const needsGi = (c) => c.gi === 'check' || (c.gi === 'yes' && !c.giNo) || (c.giNo && !c.giChecked);
  const noPhoto = (c) => !c.photos?.length && !c.img;
  const stats = [
    ['In the app', all.filter((c) => c.visibility === 'published').length],
    ['Drafts', all.filter((c) => c.visibility === 'draft').length],
    ['GI number to add or check', all.filter(needsGi).length],
    ['Without a photo', all.filter(noPhoto).length],
  ];
  const listEl = h('div', { class: 'list' });
  const draw = () => {
    const q = filters.q.toLowerCase();
    const shown = all
      .filter((c) => !q || [c.name, c.state, c.region, c.category, c.giNo].join(' ').toLowerCase().includes(q))
      .filter((c) => !filters.state || c.state === filters.state)
      .filter((c) => filters.show === 'all' || (filters.show === 'draft' && c.visibility === 'draft') || (filters.show === 'hidden' && c.visibility === 'hidden') || (filters.show === 'gi' && needsGi(c)) || (filters.show === 'photo' && noPhoto(c)))
      .sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
    fill(listEl, 
      ...(shown.length
        ? shown.map((c) =>
            h('button', { class: 'item', onclick: () => go(`craft-${c.id}`) },
              craftThumb(c),
              h('div', {}, h('div', { class: 'name' }, c.name), h('div', { class: 'meta' }, `${c.state} · ${c.category}`)),
              h('div', { class: 'meta' }, c.giNo ? `GI No. ${c.giNo}${c.giChecked ? ' · checked' : ' · not checked'}` : c.gi === 'yes' ? 'GI-tagged · number missing' : c.gi === 'check' ? 'GI status to check' : 'Not GI'),
              c.visibility === 'published' ? h('span', { class: 'pill' }, 'In the app') : c.visibility === 'hidden' ? h('span', { class: 'pill line' }, 'Hidden') : h('span', { class: 'pill tint' }, 'Draft'),
              h('span', { class: 'meta' }, ago(c.updatedAt)),
            ))
        : [h('div', { class: 'empty' }, 'No crafts match. Try another search, or add it.')]),
    );
  };
  draw();
  const states = [...new Set(all.map((c) => c.state))].sort();
  return shell('crafts', [
    h('div', { class: 'head' },
      h('div', {}, h('h1', {}, 'Craft catalogue'), h('div', { class: 'sub' }, `${all.length} crafts. What you publish here shows in Explore without an app update.`)),
      h('div', { class: 'grow' }),
      h('button', { class: 'btn', onclick: () => go('new-craft') }, icon('plus'), 'Add a craft'),
    ),
    h('div', { class: 'stats' }, stats.map(([k, v]) => h('div', { class: 'stat' }, h('b', {}, v), h('span', {}, k)))),
    h('div', { class: 'tools' },
      h('input', { class: 'input', type: 'search', placeholder: 'Search name, state, GI number', value: filters.q, 'aria-label': 'Search crafts', oninput: (e) => { filters.q = e.target.value; draw(); } }),
      h('select', { class: 'input', 'aria-label': 'State', onchange: (e) => { filters.state = e.target.value; draw(); } }, h('option', { value: '' }, 'All states'), states.map((s) => h('option', { value: s, selected: filters.state === s }, s))),
      h('select', { class: 'input', 'aria-label': 'Show', onchange: (e) => { filters.show = e.target.value; draw(); } },
        [['all', 'Everything'], ['draft', 'Drafts'], ['gi', 'GI number to add or check'], ['photo', 'Without a photo'], ['hidden', 'Hidden']].map(([v, l]) => h('option', { value: v, selected: filters.show === v }, l))),
    ),
    listEl,
  ]);
}

/* ---------- craft editor ---------- */
const blank = () => ({ id: '', name: '', state: '', region: '', category: 'Painting', gi: 'check', giNo: '', giChecked: null, status: 'Practised', tags: [], summary: '', story: '', steps: ['', '', '', ''], materials: ['', ''], wiki: '', sources: [], photos: [], visibility: 'draft' });

async function craftEditor(id) {
  const existing = id ? await S.api.craft(id) : null;
  if (id && !existing) return shell('crafts', h('div', { class: 'empty' }, 'That craft was not found.'));
  const f = existing ? structuredClone(existing) : blank();
  f.giNo = f.giNo || '';
  let dirty = false;
  let aiDraft = null;
  const preview = h('div', { class: 'screen' });
  const mark = () => { dirty = true; drawPreview(); };

  /* preview of the app's craft page */
  function drawPreview() {
    const p = f.photos[0];
    const src = p ? S.api.craftPhotoUrl(p.src) : f.img ? S.api.bundledUrl(f.img) : null;
    const fold = (title, body) => h('div', {}, h('b', {}, title), body);
    fill(preview, 
      h('div', { class: 'pv-top' }, h('span', { class: 'bk' }, icon('back')), f.name || 'Craft name'),
      h('div', { class: 'pv-body' },
        h('div', { class: 'pv-hero' }, src ? h('img', { src, alt: '', onerror: (e) => e.target.replaceWith(f.name || 'Photo') }) : f.name || 'Photo'),
        p ? h('div', { class: 'pv-credit' }, `Photo: ${p.credit || '…'} · ${p.licence || '…'}`) : null,
        h('div', { class: 'pv-sum' }, f.summary || 'One-line summary'),
        h('div', { class: 'pv-pills' },
          h('span', { class: 'o' }, f.state || 'State'), h('span', {}, f.category), h('span', {}, f.status),
          f.gi === 'yes' ? h('span', { class: 's' }, 'GI-tagged') : null,
          f.giNo && f.giChecked ? h('span', { class: 's' }, `GI No. ${f.giNo}`) : null),
        h('div', { class: 'pv-h' }, 'About the craft'),
        h('div', { class: 'pv-fold' },
          fold('The story', f.story || '…'),
          fold('How it’s made', f.steps.filter(Boolean).map((s, i) => h('div', {}, `${i + 1}. ${s}`))),
          fold('Materials', f.materials.filter(Boolean).map((m) => h('div', {}, `• ${m}`))),
          fold('Sources', f.sources.map(([l]) => h('div', { style: 'color:var(--red)' }, l))),
        ),
      ),
    );
  }

  /* fields */
  const field = (label, input, hint) => h('label', { class: 'f' }, h('span', {}, label, hint ? h('span', { class: 'hint' }, ` · ${hint}`) : null), input);
  const text = (key, attrs = {}) => h('input', { class: 'input', value: f[key] || '', ...attrs, oninput: (e) => { f[key] = e.target.value; mark(); attrs.after?.(); } });
  const select = (key, options, onchange) => h('select', { class: 'input', onchange: (e) => { f[key] = e.target.value; mark(); onchange?.(); } }, options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: f[key] === v }, l); }));
  const counter = (key, target, unit) => {
    const el = h('div', {});
    const upd = () => {
      const n = unit === 'w' ? words(f[key]) : f[key].length;
      const bad = n > target[1] || (n > 0 && n < target[0]);
      el.className = bad ? 'count-bad' : 'count-ok';
      el.textContent = `${n} ${unit === 'w' ? 'words' : 'characters'} · aim for ${target[0]} to ${target[1]}`;
    };
    upd();
    return [el, upd];
  };
  const [sumCount, sumUpd] = counter('summary', [4, 12], 'w');
  const [storyCount, storyUpd] = counter('story', [60, 130], 'w');

  function listEditor(key, placeholder, numbered) {
    const wrap = h('div', { class: 'listedit' });
    const draw = () => fill(wrap, 
      ...f[key].map((v, i) => h('div', { class: 'li' },
        h('span', { class: 'n' }, numbered ? `${i + 1}.` : '•'),
        h('input', { class: 'input', value: v, placeholder, 'aria-label': `${placeholder} ${i + 1}`, oninput: (e) => { f[key][i] = e.target.value; mark(); } }),
        h('button', { class: 'x', type: 'button', 'aria-label': 'Remove', onclick: () => { f[key].splice(i, 1); draw(); mark(); } }, '×'))),
      h('div', {}, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { f[key].push(''); draw(); } }, '+ Add')),
    );
    draw();
    return [wrap, draw];
  }
  const [stepsEl, stepsDraw] = listEditor('steps', 'Step', true);
  const [matEl, matDraw] = listEditor('materials', 'Material');

  const srcWrap = h('div', { class: 'listedit' });
  const drawSources = () => fill(srcWrap, 
    ...f.sources.map((s, i) => h('div', { class: 'li src' },
      h('input', { class: 'input', value: s[0], placeholder: 'Name, e.g. GI Registry', 'aria-label': `Source ${i + 1} name`, oninput: (e) => { f.sources[i][0] = e.target.value; mark(); } }),
      h('input', { class: 'input', value: s[1], placeholder: 'https://…', 'aria-label': `Source ${i + 1} link`, oninput: (e) => { f.sources[i][1] = e.target.value; mark(); } }),
      h('button', { class: 'x', type: 'button', 'aria-label': 'Remove', onclick: () => { f.sources.splice(i, 1); drawSources(); mark(); } }, '×'))),
    h('div', {}, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { f.sources.push(['', '']); drawSources(); } }, '+ Add a source')),
  );
  drawSources();

  /* tags */
  const tagEl = h('div', { class: 'chips' });
  const drawTags = () => fill(tagEl, ...TAGS.map(([k, l]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(f.tags.includes(k)), onclick: () => { f.tags = f.tags.includes(k) ? f.tags.filter((t) => t !== k) : [...f.tags, k]; drawTags(); mark(); } }, l)));
  drawTags();

  /* photos */
  const photoEl = h('div', { class: 'photos' });
  const fileIn = h('input', { type: 'file', accept: 'image/*', class: 'hidden', onchange: async (e) => { const file = e.target.files[0]; e.target.value = ''; if (file) await addPhoto(await fileToDataUrl(file)); } });
  async function addPhoto(src, replaceIndex) {
    const out = await openPhotoEditor(src, { h, title: f.name ? `Photo of ${f.name}` : 'Clean up photo' });
    if (!out) return;
    try {
      toast('Saving photo…');
      const path = await S.api.uploadPhoto(out, f.id || f.name || 'craft');
      const entry = { src: path, credit: 'Pahun', licence: LICENCES[0], licenceUrl: null, source: '' };
      if (replaceIndex != null) f.photos[replaceIndex] = { ...f.photos[replaceIndex], src: path };
      else f.photos.push(entry);
      f.img = ''; // our own photo replaces the sample photo bundled in the app
      drawPhotos();
      mark();
      toast('Photo added');
    } catch (e) { toast(e.message); }
  }
  function drawPhotos() {
    fill(photoEl, 
      ...f.photos.map((p, i) => h('div', { class: 'ph' },
        h('div', { class: 'im' }, h('img', { src: S.api.craftPhotoUrl(p.src), alt: `Photo ${i + 1}` })),
        i === 0 ? h('span', { class: 'pill red lead' }, 'Main') : null,
        h('div', { class: 'acts' },
          h('button', { class: 'btn out sm', type: 'button', onclick: () => addPhoto(S.api.craftPhotoUrl(p.src), i) }, 'Edit'),
          i > 0 ? h('button', { class: 'btn out sm', type: 'button', title: 'Make main', onclick: () => { f.photos.unshift(f.photos.splice(i, 1)[0]); drawPhotos(); mark(); } }, '★') : null,
          h('button', { class: 'x', type: 'button', 'aria-label': 'Remove photo', onclick: () => { f.photos.splice(i, 1); drawPhotos(); mark(); } }, '×')),
      )),
      f.photos.length < 6 ? h('button', { class: 'addph', type: 'button', onclick: () => fileIn.click() }, '+ Add photo', h('br'), h('span', { class: 'small' }, 'You can clean it up next')) : null,
      fileIn,
    );
    drawCredit();
  }
  const creditEl = h('div', { class: 'grid2' });
  function drawCredit() {
    const p = f.photos[0];
    fill(creditEl, ...(p ? [
      field('Photo credit', h('input', { class: 'input', value: p.credit, placeholder: 'Photographer or artisan', oninput: (e) => { p.credit = e.target.value; mark(); } })),
      field('Licence', h('select', { class: 'input', onchange: (e) => { p.licence = e.target.value; mark(); } }, [...new Set([p.licence, ...LICENCES])].filter(Boolean).map((l) => h('option', { selected: p.licence === l }, l)))),
    ] : []));
  }
  drawPhotos();

  /* GI block */
  const giEl = h('div', { class: 'gi' });
  function drawGi() {
    const s = aiDraft?.gi;
    fill(giEl, 
      h('div', { class: 'grid2' },
        field('GI status', select('gi', [['yes', 'Registered GI'], ['check', 'To be checked'], ['no', 'Not a GI']], drawGi)),
        field('GI application number', h('input', { class: 'input', value: f.giNo, inputmode: 'numeric', placeholder: 'e.g. 149', oninput: (e) => { f.giNo = e.target.value.replace(/\D/g, ''); f.giChecked = null; e.target.value = f.giNo; drawGiCheck(); mark(); } }), 'from the GI Registry'),
      ),
      s ? h('div', { class: 'card' },
        h('div', { class: 'tag' }, 'AI SUGGESTION · CHECK BEFORE USING'),
        h('div', {}, s.registered === 'yes' ? `Registered GI${s.registeredName ? ` as “${s.registeredName}”` : ''}` : s.registered === 'no' ? 'Not found as a GI' : 'GI status unclear',
          s.applicationNumber ? ` · application No. ${s.applicationNumber}` : ' · no number found', s.year ? ` · ${s.year}` : '', ` · ${s.confidence} confidence`),
        h('div', { class: 'small mute' }, s.note),
        h('div', { class: 'row' },
          s.applicationNumber ? h('button', { class: 'btn out sm', type: 'button', onclick: () => { f.giNo = s.applicationNumber; f.gi = s.registered === 'yes' ? 'yes' : f.gi; f.giChecked = null; drawGi(); mark(); } }, `Use No. ${s.applicationNumber}`) : null,
          /^https?:\/\//i.test(s.sourceUrl || '') ? h('a', { href: s.sourceUrl, target: '_blank', rel: 'noopener' }, 'Open the source') : null),
      ) : null,
      checkWrap,
    );
    drawGiCheck();
  }
  const checkWrap = h('div', {});
  function drawGiCheck() {
    if (!f.giNo) { fill(checkWrap, h('div', { class: 'small mute' }, 'Add the number once you have found it on the GI Registry. ', h('a', { href: GI_SEARCH, target: '_blank', rel: 'noopener' }, 'Open GI Registry search'))); return; }
    fill(checkWrap, 
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: !!f.giChecked, onchange: (e) => { f.giChecked = e.target.checked ? { by: S.me?.name || 'admin', at: Date.now(), url: `${GI_SEARCH}Application/Details/${f.giNo}` } : null; mark(); drawGiCheck(); } }),
        h('span', {}, `I opened application ${f.giNo} on the GI Registry and it matches this craft. `, h('a', { href: `${GI_SEARCH}Application/Details/${f.giNo}`, target: '_blank', rel: 'noopener' }, 'Open it')),
      ),
      f.giChecked ? h('div', { class: 'small mute' }, `Checked by ${f.giChecked.by}, ${ago(f.giChecked.at)}`) : h('div', { class: 'warn' }, 'The number will not show in the app until this is ticked.'),
    );
  }
  drawGi();

  /* AI research */
  const aiOut = h('div', { class: 'sugg' });
  const notesIn = h('input', { class: 'input', placeholder: 'Optional notes, e.g. “the woven one, not the printed one”' });
  const aiBtn = h('button', { class: 'btn', type: 'button', onclick: research }, icon('spark'), 'Research and draft');
  async function research() {
    if (!f.name.trim()) { toast('Type the craft’s name first'); nameIn.focus(); return; }
    aiBtn.disabled = true;
    const steps = ['Searching the GI Registry and trusted sources', 'Reading what they say', 'Writing it in Pahun’s words', 'Checking the GI number against sources'];
    const list = h('div', { class: 'steps' });
    fill(aiOut, list);
    let i = 0;
    const tick = () => { fill(list, ...steps.map((s, j) => h('div', { class: j < i ? 'done row' : 'row' }, j < i ? '✓' : j === i ? h('span', { class: 'spin' }) : '○', s))); };
    tick();
    const timer = setInterval(() => { if (i < steps.length - 1) { i++; tick(); } }, 9000);
    try {
      aiDraft = await S.api.draftCraft({ name: f.name, state: f.state, notes: notesIn.value });
      showSuggestions();
      drawGi();
    } catch (e) {
      fill(aiOut, h('div', { class: 'warn' }, e.message));
    } finally {
      clearInterval(timer);
      aiBtn.disabled = false;
    }
  }
  function showSuggestions() {
    const d = aiDraft;
    const rows = [
      ['State', d.state, () => { f.state = d.state; }],
      ['Region', d.region, () => { f.region = d.region; }],
      ['Category', d.category, () => { f.category = d.category; }],
      ['Status', d.status, () => { f.status = d.status; }],
      ['Summary', d.summary, () => { f.summary = d.summary; }],
      ['Story', d.story, () => { f.story = d.story; }],
      ['How it’s made', d.steps.map((s, i) => `${i + 1}. ${s}`).join('\n'), () => { f.steps = [...d.steps]; }],
      ['Materials', d.materials.join(', '), () => { f.materials = [...d.materials]; }],
      ['Sources', d.sources.map((s) => `${s.label}\n${s.url}`).join('\n'), () => { f.sources = d.sources.map((s) => [s.label, s.url]); f.wiki = d.wiki || f.wiki; }],
    ];
    const useAll = () => { rows.forEach(([, , fn]) => fn()); if (d.tags?.length) f.tags = [...new Set([...f.tags, ...d.tags])]; render(editorView()); toast('Draft copied into the form. Read it through before publishing.'); };
    fill(aiOut, 
      h('div', { class: 'row' }, h('span', { class: 'tag' }, 'AI DRAFT · IN ORIGINAL WORDS, WITH SOURCES'), h('div', { style: 'flex:1' }), h('button', { class: 'btn sm', type: 'button', onclick: useAll }, 'Use all text')),
      ...rows.map(([k, v, fn]) => h('div', { class: 'sg' }, h('div', { class: 'k' }, k), h('div', { class: 'v' }, v), h('button', { class: 'btn out sm', type: 'button', onclick: () => { fn(); render(editorView()); toast(`${k} copied`); } }, 'Use'))),
      h('p', { class: 'small mute' }, 'The GI number is below, in “GI tag”. It needs a person to check it.'),
    );
  }

  const nameIn = text('name', { placeholder: 'e.g. Kinnauri shawl', after: () => { if (!existing) f.id = slug(f.name); } });

  async function save(publish) {
    try {
      const saved = await S.api.saveCraft({ ...f, steps: f.steps.filter(Boolean), materials: f.materials.filter(Boolean), sources: f.sources.filter(([, u]) => u) }, publish, !existing);
      dirty = false;
      await refresh();
      toast(saved.visibility === 'published' ? (S.api.mode === 'live' ? 'Live in the app. Phones pick it up within minutes.' : 'Published (demo: not sent to the app)') : 'Draft saved');
      go(`craft-${saved.id}`);
    } catch (e) { toast(e.message); }
  }
  async function visibility(v) {
    try { await S.api.setVisibility(f.id, v); await refresh(); toast(v === 'hidden' ? 'Hidden from the app' : 'Back in the app'); go(`craft-${f.id}`); } catch (e) { toast(e.message); }
  }
  const leave = async () => { if (!dirty || (await confirmDialog('Leave without saving?', 'Your changes to this craft will be lost.', 'Leave'))) go('crafts'); };

  function editorView() {
    const live = existing?.visibility === 'published';
    drawPreview();
    sumUpd(); storyUpd(); stepsDraw(); matDraw(); drawSources(); drawTags(); drawPhotos(); drawGi();
    return shell('crafts', [
      h('div', { class: 'head' },
        h('div', {},
          h('button', { class: 'btn ghost sm', onclick: leave }, icon('back'), 'All crafts'),
          h('h1', {}, existing ? existing.name : 'Add a craft'),
          h('div', { class: 'sub' }, existing ? `${live ? 'In the app' : existing.visibility === 'hidden' ? 'Hidden from the app' : 'Draft'} · edited by ${existing.updatedBy} ${ago(existing.updatedAt)}` : 'Type the name, let AI draft it, then check and publish.')),
      ),
      h('div', { class: 'editor' },
        h('div', {},
          h('div', { class: 'ai' },
            h('div', { class: 'tag' }, 'START WITH AI'),
            h('div', {}, 'Claude searches the GI Registry and trusted sources, writes the entry in our own words and suggests the GI number. You check it and publish.'),
            h('div', { class: 'grid2' }, field('Craft name', nameIn), field('Notes for the research', notesIn)),
            h('div', { class: 'row' }, aiBtn, S.api.mode === 'live' && S.me?.ai === false ? h('span', { class: 'small mute' }, 'AI is off: add the Anthropic key (see Settings).') : null),
            aiOut,
          ),
          h('section', { class: 'sec', style: 'margin-top:26px' },
            h('h2', {}, 'Basics'),
            h('div', { class: 'grid2' },
              field('State', select('state', [['', 'Choose a state'], ...STATES])),
              field('Region', text('region', { placeholder: 'Towns or districts, then state' })),
              field('Category', select('category', [...new Set([...CATEGORIES, f.category])])),
              field('How widely practised', select('status', STATUSES)),
            ),
            field('Tags', tagEl, 'used to suggest artisans'),
          ),
          h('section', { class: 'sec' }, h('h2', {}, 'GI tag'), giEl),
          h('section', { class: 'sec' }, h('h2', {}, 'Photos'), h('div', { class: 'small mute' }, 'The first photo is the main one. Each photo opens in the clean-up tool: remove background, brighten, Pahun backdrop.'), photoEl, creditEl),
          h('section', { class: 'sec' },
            h('h2', {}, 'Write-up'),
            field('Summary', text('summary', { placeholder: 'One line shown under the photo', maxlength: 140, after: sumUpd })), sumCount,
            field('The story', h('textarea', { class: 'input', rows: 7, value: f.story, oninput: (e) => { f.story = e.target.value; storyUpd(); mark(); } })), storyCount,
            field('How it’s made', stepsEl, 'short steps'),
            field('Materials', matEl),
          ),
          h('section', { class: 'sec' }, h('h2', {}, 'Sources'), h('div', { class: 'small mute' }, 'Shown in the app so patrons can read more.'), srcWrap),
          h('div', { class: 'savebar' },
            h('button', { class: 'btn', onclick: () => save(true) }, live ? 'Save and update app' : 'Publish to app'),
            live ? null : h('button', { class: 'btn out', onclick: () => save(false) }, 'Save draft'),
            h('div', { class: 'grow' }),
            existing && live ? h('button', { class: 'btn ghost', onclick: () => visibility('hidden') }, 'Hide from app') : null,
            existing?.visibility === 'hidden' ? h('button', { class: 'btn ghost', onclick: () => visibility('published') }, 'Show in app again') : null,
          ),
        ),
        h('div', { class: 'phonewrap' }, h('div', { class: 'phone', 'aria-label': 'Preview of the craft page in the app' }, preview), h('div', { class: 'small mute' }, 'How it looks in the app')),
      ),
    ]);
  }
  return editorView();
}
function confirmDialog(title, body, okLabel) {
  return new Promise((done) => {
    const close = (v) => { box.remove(); done(v); };
    const box = h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'box narrow' }, h('h2', {}, title), h('div', {}, body),
        h('div', { class: 'row' }, h('div', { style: 'flex:1' }), h('button', { class: 'btn out', onclick: () => close(false) }, 'Stay'), h('button', { class: 'btn', onclick: () => close(true) }, okLabel))));
    document.body.append(box);
  });
}

/* ---------- review queue ---------- */
let reviewTab = 'pending';
function reviewList() {
  const tabs = [['pending', 'Waiting'], ['changes', 'Asked to change'], ['published', 'Published'], ['rejected', 'Not published']];
  const shown = S.subs.filter((s) => s.status === reviewTab);
  return shell('review', [
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Review queue'), h('div', { class: 'sub' }, 'Artisans’ uploads wait here. Tidy them, then publish.'))),
    h('div', { class: 'tabs' }, tabs.map(([k, l]) => h('button', { class: 'chip', 'aria-pressed': String(reviewTab === k), onclick: () => { reviewTab = k; render(reviewList()); } }, `${l} · ${S.subs.filter((s) => s.status === k).length}`))),
    h('div', { class: 'list' },
      shown.length
        ? shown.map((s) => h('button', { class: 'item sub-item', onclick: () => go(`review-${s.id}`) },
            h('div', { class: 'thumb' }, s.urls.clean[0] ? h('img', { src: s.urls.clean[0], alt: '' }) : '?'),
            h('div', {}, h('div', { class: 'name' }, s.clean.title || s.original.title), h('div', { class: 'meta' }, `${s.artisanName}${s.craft ? ` · ${s.craft}` : ''}${s.lang ? ` · wrote in ${s.lang}` : ''}`)),
            h('div', { class: 'meta' }, [inr(s.clean.price), `${s.original.photos.length} photo${s.original.photos.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')),
            h('span', { class: 'meta' }, ago(s.at))))
        : h('div', { class: 'empty' }, reviewTab === 'pending' ? 'Nothing waiting. New uploads from artisans appear here.' : 'Nothing here yet.'),
    ),
  ]);
}

function noteDialog(title, presets, okLabel) {
  return new Promise((done) => {
    const ta = h('textarea', { class: 'input', rows: 4, placeholder: 'Short and kind. Saved with the upload so the team can follow up with the artisan.' });
    const close = (v) => { box.remove(); done(v); };
    const box = h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'box narrow' },
        h('h2', {}, title),
        h('div', { class: 'chips' }, presets.map((p) => h('button', { class: 'chip', type: 'button', onclick: () => { ta.value = p; ta.focus(); } }, p))),
        ta,
        h('div', { class: 'row' }, h('div', { style: 'flex:1' }), h('button', { class: 'btn out', onclick: () => close(null) }, 'Cancel'), h('button', { class: 'btn', onclick: () => ta.value.trim() ? close(ta.value.trim()) : ta.focus() }, okLabel)),
      ));
    document.body.append(box);
    ta.focus();
  });
}

function reviewDetail(id) {
  const s0 = S.subs.find((x) => x.id === id);
  if (!s0) return shell('review', h('div', { class: 'empty' }, 'That upload was not found.'));
  let s = structuredClone(s0);
  // photos: keep each as { path, url } so edited ones can be data URLs until saved
  let photos = s.clean.photos.map((p, i) => ({ path: p, url: s.urls.clean[i] }));
  const c = s.clean;
  const done = s.status === 'published' || s.status === 'rejected';
  const issuesEl = h('div', {});
  const aiBtn = h('button', { class: 'btn out', type: 'button', onclick: clean }, icon('spark'), 'Clean up with AI');
  const titleIn = h('input', { class: 'input', value: c.title, maxlength: 80, oninput: (e) => { c.title = e.target.value; } });
  const storyIn = h('textarea', { class: 'input', rows: 8, value: c.story, oninput: (e) => { c.story = e.target.value; } });
  const priceIn = h('input', { class: 'input', value: c.price || '', inputmode: 'numeric', oninput: (e) => { c.price = Number(e.target.value.replace(/\D/g, '')) || undefined; } });
  const catIn = h('select', { class: 'input', onchange: (e) => { c.category = e.target.value; } }, h('option', { value: '' }, 'Choose'), CATEGORIES.map((k) => h('option', { selected: c.category === k }, k)));

  async function clean() {
    aiBtn.disabled = true;
    fill(issuesEl, h('div', { class: 'row small mute' }, h('span', { class: 'spin' }), 'Reading the upload and rewriting it…'));
    try {
      const r = await S.api.cleanSubmission(s.id);
      c.title = r.title; c.story = r.story; c.category = r.category;
      titleIn.value = r.title; storyIn.value = r.story; catIn.value = r.category;
      fill(issuesEl, h('div', { class: 'card tint stack' },
        h('div', { class: 'tag' }, `AI CLEAN-UP · TRANSLATED FROM ${String(r.language).toUpperCase()}`),
        r.issues.length ? h('ul', { class: 'issues' }, r.issues.map((x) => h('li', {}, x))) : h('div', {}, 'No problems spotted.'),
        h('div', { class: 'small mute' }, 'Read it against the original on the left before publishing.')));
    } catch (e) {
      fill(issuesEl, h('div', { class: 'warn' }, e.message));
    } finally { aiBtn.disabled = false; }
  }

  const photoEl = h('div', { class: 'photos' });
  const drawPhotos = () => fill(photoEl, 
    ...photos.map((p, i) => h('div', { class: 'ph' },
      h('div', { class: 'im' }, h('img', { src: p.url, alt: `Photo ${i + 1}` })),
      i === 0 ? h('span', { class: 'pill red lead' }, 'Main') : null,
      done ? null : h('div', { class: 'acts' },
        h('button', { class: 'btn out sm', type: 'button', onclick: async () => { const out = await openPhotoEditor(p.url, { h }); if (out) { photos[i] = { path: out, url: out }; drawPhotos(); } } }, 'Clean up'),
        i > 0 ? h('button', { class: 'btn out sm', type: 'button', title: 'Make main', onclick: () => { photos.unshift(photos.splice(i, 1)[0]); drawPhotos(); } }, '★') : null,
        h('button', { class: 'x', type: 'button', 'aria-label': 'Remove photo', onclick: () => { photos.splice(i, 1); drawPhotos(); } }, '×')),
    )),
    !done && photos.length < s.original.photos.length
      ? h('button', { class: 'addph', type: 'button', onclick: () => { photos = s.original.photos.map((p, i) => ({ path: p, url: s.urls.original[i] })); drawPhotos(); } }, 'Bring back removed photos')
      : null,
  );
  drawPhotos();

  async function persist() {
    const saved = await S.api.saveSubmission(s.id, { ...c, photos: photos.map((p) => p.path) });
    s = saved;
    photos = s.clean.photos.map((p, i) => ({ path: p, url: s.urls.clean[i] }));
    drawPhotos();
  }
  const act = (fn) => async () => { try { await fn(); } catch (e) { toast(e.message); } };
  const save = act(async () => { await persist(); await refresh(); toast('Saved'); });
  const publish = act(async () => {
    await persist();
    const r = await S.api.publishSubmission(s.id);
    await refresh();
    toast(`Published.${r.told ? ` ${r.told.toLocaleString('en-IN')} followers told.` : ''}${S.api.notifies ? ' The artisan has been told.' : ''}`);
    go('review');
  });
  const changes = act(async () => {
    const note = await noteDialog('Ask the artisan to change something', ['Please add the size', 'Please send a clearer photo in daylight', 'Please check the price', 'Please add how long it took'], 'Send to artisan');
    if (!note) return;
    await persist();
    await S.api.askChanges(s.id, note);
    await refresh();
    toast(S.api.notifies ? 'Sent to the artisan' : 'Marked as needing a change. Let the artisan know.');
    go('review');
  });
  const reject = act(async () => {
    const note = await noteDialog('Don’t publish this upload', ['This is not handmade', 'This photo belongs to someone else', 'This is a duplicate of an earlier upload'], 'Don’t publish');
    if (!note) return;
    await S.api.rejectSubmission(s.id, note);
    await refresh();
    toast(S.api.notifies ? 'Not published. The artisan has been told why.' : 'Marked as not published.');
    go('review');
  });

  return shell('review', [
    h('div', { class: 'head' },
      h('div', {},
        h('button', { class: 'btn ghost sm', onclick: () => go('review') }, icon('back'), 'Review queue'),
        h('div', { class: 'artisan' }, s.avatar ? h('img', { src: s.avatar, alt: '' }) : null, h('div', {}, h('h1', {}, s.artisanName), h('div', { class: 'sub' }, `${s.craft || ''} · sent ${ago(s.at)}${s.tell ? ' · wants followers told' : ''}`))),
      ),
    ),
    s.note ? h('div', { class: 'banner' }, h('b', {}, s.status === 'rejected' ? 'Not published:' : 'Asked to change:'), s.note, s.reviewedBy ? h('span', { class: 'mute' }, `(${s.reviewedBy})`) : null) : null,
    h('div', { class: 'review' },
      h('div', { class: 'orig' },
        h('h2', {}, 'What the artisan sent'),
        h('div', { class: 'photos' }, s.urls.original.map((u) => h('div', { class: 'ph' }, h('div', { class: 'im' }, h('img', { src: u, alt: '' }))))),
        h('div', {}, h('div', { class: 'small mute' }, 'Title'), h('div', { class: 'txt' }, s.original.title)),
        h('div', {}, h('div', { class: 'small mute' }, `Story${s.lang ? ` · in ${s.lang}` : ''}`), h('div', { class: 'txt' }, s.original.story || '(no story)')),
        h('div', { class: 'row small' }, s.original.price ? h('span', { class: 'pill line' }, inr(s.original.price)) : null, s.original.mode ? h('span', { class: 'pill line' }, s.original.mode) : null),
      ),
      h('div', { class: 'stack' },
        h('div', { class: 'row' }, h('h2', {}, 'What patrons will see'), h('div', { style: 'flex:1' }), done ? null : aiBtn),
        issuesEl,
        h('label', { class: 'f' }, 'Title', titleIn),
        h('label', { class: 'f' }, 'Story', storyIn),
        h('div', { class: 'grid2' }, h('label', { class: 'f' }, 'Price (₹)', priceIn), h('label', { class: 'f' }, 'Category', catIn)),
        h('div', { class: 'f' }, h('span', { style: 'font-weight:500;font-size:14px' }, 'Photos'), photoEl),
        done ? null : h('div', { class: 'savebar' },
          h('button', { class: 'btn', onclick: publish }, 'Publish'),
          h('button', { class: 'btn out', onclick: save }, 'Save'),
          h('div', { class: 'grow' }),
          h('button', { class: 'btn ghost', onclick: changes }, 'Ask for a change'),
          h('button', { class: 'btn ghost', onclick: reject }, 'Don’t publish')),
      ),
    ),
  ]);
}

/* ---------- settings ---------- */
function settingsView() {
  return shell('settings', [
    h('div', { class: 'head' }, h('div', {}, h('h1', {}, 'Settings'))),
    h('div', { class: 'stack', style: 'max-width:720px' },
      h('div', { class: 'card stack' },
        h('h2', {}, 'Connection'),
        h('div', {}, S.api.mode === 'live' ? `Connected to Supabase (${S.api.base}). Published changes go to the app.` : 'Demo mode: no Supabase project is connected. Changes stay in this browser.'),
        S.api.mode === 'demo'
          ? h('div', { class: 'row' }, h('button', { class: 'btn out', onclick: async () => { await S.api.reset(); toast('Demo data reset'); start(); } }, 'Reset demo data'))
          : h('div', { class: 'small mute' }, 'Add or remove staff in Supabase: Authentication > Users, then the admins table. See ADMIN.md.'),
      ),
      h('div', { class: 'card stack' },
        h('h2', {}, 'AI helpers'),
        h('div', {}, S.api.mode === 'live' ? (S.me?.ai ? 'On. Writing uses Claude Opus 5.5 with web search.' : 'Off. Add the ANTHROPIC_API_KEY secret in GitHub and run the admin workflow again.') : 'Demo: sample results only.'),
        h('div', { class: 'small mute' }, 'Photo clean-up runs in this browser and needs no key. The first background removal downloads the cut-out model once; after that it is cached.'),
      ),
      h('div', { class: 'card panel stack' },
        h('h2', {}, 'How publishing works'),
        h('div', {}, 'Published crafts are saved to the content pack the app reads (Supabase storage, content/crafts). Phones check it when the app opens, so new crafts and edits appear within minutes, with no app update.'),
        h('div', {}, 'A GI number only shows in the app after someone ticks that they checked it on the GI Registry.'),
        S.api.notifies ? null : h('div', {}, 'Artisans and followers are not sent notifications yet. That arrives with the Pahun API.'),
      ),
    ),
  ]);
}

/* ---------- login ---------- */
function loginView(err) {
  const email = h('input', { class: 'input', type: 'email', autocomplete: 'username', placeholder: 'you@pahun.in' });
  const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
  const msg = h('div', { class: 'warn', role: 'alert' }, err || '');
  const submit = async (e) => {
    e.preventDefault();
    try { await S.api.login(email.value, pw.value); start(); } catch (x) { msg.textContent = x.message; }
  };
  return h('div', { class: 'login' },
    h('form', { class: 'card', onsubmit: submit },
      h('img', { src: 'demo/logo.png', alt: 'pahun' }),
      h('h1', {}, 'Admin sign in'),
      h('label', { class: 'f' }, 'Email', email),
      h('label', { class: 'f' }, 'Password', pw),
      msg,
      h('button', { class: 'btn', type: 'submit' }, 'Sign in'),
      h('div', { class: 'small mute' }, 'Staff accounts are added by the owner in Supabase.'),
    ));
}
/* ---------- routing ---------- */
async function route() {
  const hash = location.hash.slice(1) || 'crafts';
  try {
    if (hash === 'crafts') render(craftsView());
    else if (hash === 'new-craft') render(await craftEditor(null));
    else if (hash.startsWith('craft-')) render(await craftEditor(hash.slice(6)));
    else if (hash === 'review') render(reviewList());
    else if (hash.startsWith('review-')) render(reviewDetail(hash.slice(7)));
    else if (hash === 'settings') render(settingsView());
    else render(craftsView());
  } catch (e) {
    if (e.auth) return start();
    toast(e.message);
  }
}

async function start() {
  fill(root, h('div', { class: 'login' }, h('div', { class: 'row mute' }, h('span', { class: 'spin' }), 'Opening the admin…')));
  S.api = await connect();
  if (!S.api.signedIn()) return render(loginView());
  if (S.api.needsCode && (await S.api.needsCode())) return;
  try {
    S.me = await S.api.me();
    await refresh();
  } catch (e) {
    return render(loginView(e.auth ? '' : e.message));
  }
  route();
}
window.addEventListener('hashchange', route);
start();
