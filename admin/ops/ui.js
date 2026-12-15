/* Small UI kit for the ops page: DOM helper, formatting, dialogs, tables, Excel export, charts.
   Text is always set as text (never innerHTML), because most of it comes from users. */

export function h(tag, attrs = {}, ...kids) {
  const svg = ['svg', 'path', 'line', 'rect', 'circle', 'g', 'text', 'polyline'].includes(tag);
  const el = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' && !svg) el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}
export const fill = (el, ...kids) => el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

const ICONS = {
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  chart: 'M4 20V10M10 20V4M16 20v-8M22 20H2',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0 0-6M22 21c0-3-2-5-5-5',
  partners: 'M4 7h16v13H4zM9 7V4h6v3M4 12h16',
  agents: 'M12 2l3 6 6 1-4.5 4.5L18 20l-6-3-6 3 1.5-6.5L3 9l6-1z',
  orders: 'M3 6h18l-2 13H5zM8 6V4h8v2M9 11h6',
  bookings: 'M4 5h16v16H4zM4 10h16M9 3v4M15 3v4',
  requests: 'M4 4h16v12H8l-4 4zM8 9h8M8 12h5',
  inbox: 'M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5',
  push: 'M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0',
  logs: 'M5 4h14v16H5zM8 8h8M8 12h8M8 16h5',
  bell: 'M12 3v3M5 21h14M7 21V11a5 5 0 0 1 10 0v10',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19 12l2-1-1-3-2 .3-1.5-1.5.3-2-3-1-1 2h-2l-1-2-3 1 .3 2L5 8.3 3 8l-1 3 2 1-2 1 1 3 2-.3 1.5 1.5-.3 2 3 1 1-2h2l1 2 3-1-.3-2 1.5-1.5 2 .3 1-3z',
  back: 'M15 5l-7 7 7 7',
  download: 'M12 4v11M7 10l5 5 5-5M4 20h16',
  plus: 'M12 5v14M5 12h14',
  phone: 'M5 4h4l2 5-3 2a11 11 0 0 0 5 5l2-3 5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2',
  mail: 'M3 5h18v14H3zM3 6l9 7 9-7',
  chat: 'M4 20l1.5-4A8 8 0 1 1 9 19.5z',
  moon: 'M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z',
  craft: 'M4 5h16v14H4zM4 9h16M9 9v10',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M14 18v2M18 18h2v2',
};
export function icon(n) {
  const s = h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  s.append(h('path', { d: ICONS[n] || ICONS.home }));
  return s;
}

let toastTimer;
export function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, msg);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 4200);
}

/* ---------- formatting ---------- */
export const num = (n) => (n == null || Number.isNaN(Number(n)) ? '—' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 }));
export const inr = (n) => (n == null || n === '' ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
export const pct = (n, d = 0) => (n == null || !Number.isFinite(Number(n)) ? '—' : `${Number(n).toFixed(d)}%`);
export const ts = (t) => (t ? Date.parse(t) || Number(t) : null);
export const dateFmt = (t) => (t ? new Date(ts(t)).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const dateTime = (t) => (t ? new Date(ts(t)).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
export const ago = (t) => {
  if (!t) return '—';
  const m = Math.round((Date.now() - ts(t)) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  if (m < 1440 * 60) return `${Math.round(m / 1440)} days ago`;
  return dateFmt(t);
};
export const isToday = (t) => t && new Date(ts(t)).toDateString() === new Date().toDateString();
export const monthLabel = (m) => new Date(`${String(m).slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
export const phoneDigits = (p) => String(p || '').replace(/\D/g, '').replace(/^(?!91)(\d{10})$/, '91$1');

/* ---------- contact links (email, call, WhatsApp) ---------- */
export function contactLinks(p, msg = '') {
  return h('span', { class: 'contact' },
    p.email ? h('a', { class: 'iconbtn', href: `mailto:${p.email}`, title: `Email ${p.email}`, 'aria-label': `Email ${p.email}` }, icon('mail')) : null,
    p.phone ? h('a', { class: 'iconbtn', href: `tel:${p.phone}`, title: `Call ${p.phone}`, 'aria-label': `Call ${p.phone}` }, icon('phone')) : null,
    p.phone ? h('a', { class: 'iconbtn', href: `https://wa.me/${phoneDigits(p.phone)}${msg ? `?text=${encodeURIComponent(msg)}` : ''}`, target: '_blank', rel: 'noopener', title: 'WhatsApp', 'aria-label': 'WhatsApp' }, icon('chat')) : null,
  );
}

/* ---------- dialogs ---------- */
function dialog(title, body, buttons, narrow = true) {
  return new Promise((done) => {
    const close = (v) => { box.remove(); done(v); };
    const box = h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title, onkeydown: (e) => { if (e.key === 'Escape') close(null); } },
      h('div', { class: `box${narrow ? ' narrow' : ''}` }, h('h2', {}, title), body,
        h('div', { class: 'row' }, h('div', { style: 'flex:1' }), buttons(close))));
    document.body.append(box);
    (box.querySelector('input,textarea,select') || box.querySelector('.btn:last-child'))?.focus();
  });
}
export const confirmDialog = (title, body, okLabel, danger = false) =>
  dialog(title, h('div', {}, body), (close) => [h('button', { class: 'btn out', onclick: () => close(false) }, 'Cancel'), h('button', { class: `btn${danger ? ' danger' : ''}`, onclick: () => close(true) }, okLabel)]);

/** Asks for one or more fields. fields: [{ key, label, value?, type?, required?, options?, hint?, presets? }] */
export function formDialog(title, fields, okLabel, intro) {
  const inputs = {};
  const err = h('div', { class: 'warn', role: 'alert' });
  const body = h('div', { class: 'stack' }, intro ? h('div', { class: 'small mute' }, intro) : null,
    fields.map((f) => {
      const el = f.options
        ? h('select', { class: 'input' }, f.options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(f.value ?? '') === String(v) }, l); }))
        : f.type === 'textarea'
          ? h('textarea', { class: 'input', rows: 4, value: f.value ?? '', placeholder: f.placeholder || '' })
          : h('input', { class: 'input', type: f.type || 'text', value: f.value ?? '', placeholder: f.placeholder || '', inputmode: f.type === 'number' ? 'decimal' : null, min: f.min, max: f.max });
      inputs[f.key] = el;
      return h('label', { class: 'f' }, f.label, f.presets ? h('div', { class: 'chips' }, f.presets.map((p) => h('button', { class: 'chip', type: 'button', onclick: () => { el.value = p; el.focus(); } }, p))) : null, el, f.hint ? h('span', { class: 'hint' }, f.hint) : null);
    }), err);
  return dialog(title, body, (close) => [
    h('button', { class: 'btn out', onclick: () => close(null) }, 'Cancel'),
    h('button', { class: 'btn', onclick: () => {
      const out = {};
      for (const f of fields) {
        const v = inputs[f.key].value.trim();
        if (f.required && !v) { err.textContent = `Add ${f.label.toLowerCase()}`; inputs[f.key].focus(); return; }
        out[f.key] = f.type === 'number' ? (v === '' ? null : Number(v)) : v;
      }
      close(out);
    } }, okLabel),
  ], fields.length < 5);
}

/* ---------- fold-away sections (remember open / closed on this computer) ---------- */
export function fold(id, title, content, { open = true, extra = null } = {}) {
  const saved = localStorage.getItem(`ops.fold.${id}`);
  const d = h('details', { class: 'fold', open: saved == null ? open : saved === '1', ontoggle: () => localStorage.setItem(`ops.fold.${id}`, d.open ? '1' : '0') },
    h('summary', {}, h('h2', {}, title), extra ? h('span', { class: 'extra', onclick: (e) => e.stopPropagation() }, extra) : null),
    h('div', { class: 'foldbody' }, content));
  return d;
}

/* ---------- section that loads on its own; a failure stays inside it ---------- */
export function lazy(loader, render) {
  const el = h('div', { class: 'lazy' }, h('div', { class: 'row mute small' }, h('span', { class: 'spin' }), 'Loading…'));
  Promise.resolve().then(loader).then((data) => fill(el, render(data))).catch((e) => {
    if (e?.auth) throw e;
    fill(el, h('div', { class: 'card tint small' }, h('b', {}, 'This part didn’t load. '), e?.message || String(e), ' It will try again at the next refresh.'));
  });
  return el;
}

/* ---------- tables ---------- */
/**
 * cols: [{ key, label, get?(row) -> value for export/sort, cell?(row) -> Node|string, num?, sort? }]
 * Returns { el, setRows }. Clicking a sortable header sorts the shown rows.
 */
export function table(cols, rows, { onRow, empty = 'Nothing here yet.', rowClass } = {}) {
  let sortKey = null; let dir = -1;
  const val = (c, r) => (c.get ? c.get(r) : r[c.key]);
  const wrap = h('div', { class: 'tablewrap' });
  const draw = () => {
    let shown = rows;
    if (sortKey) {
      const c = cols.find((x) => x.key === sortKey);
      shown = [...rows].sort((a, b) => {
        const x = val(c, a); const y = val(c, b);
        if (x == null) return 1; if (y == null) return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
      });
    }
    fill(wrap, rows.length
      ? h('table', { class: 'tbl' },
          h('thead', {}, h('tr', {}, cols.map((c) => h('th', { class: c.num ? 'n' : null, scope: 'col', 'aria-sort': sortKey === c.key ? (dir > 0 ? 'ascending' : 'descending') : null },
            c.sort === false ? c.label : h('button', { class: 'th', onclick: () => { if (sortKey === c.key) dir = -dir; else { sortKey = c.key; dir = c.num ? -1 : 1; } draw(); } }, c.label))))),
          h('tbody', {}, shown.map((r) => h('tr', { class: [onRow ? 'click' : '', rowClass?.(r) || ''].join(' ').trim() || null, tabindex: onRow ? 0 : null, onclick: onRow ? (e) => { if (!e.target.closest('a,button,input,select')) onRow(r); } : null, onkeydown: onRow ? (e) => { if (e.key === 'Enter') onRow(r); } : null },
            cols.map((c) => h('td', { class: c.num ? 'n' : null, 'data-label': c.label }, c.cell ? c.cell(r) : (val(c, r) ?? '—')))))))
      : h('div', { class: 'empty' }, empty));
  };
  draw();
  return { el: wrap, setRows: (r) => { rows = r; draw(); } };
}

/* ---------- Excel export: a real .xlsx built in the browser (no library) ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(); const parts = []; const central = []; let offset = 0;
  for (const [name, text] of files) {
    const data = enc.encode(text); const nm = enc.encode(name); const crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true); head.setUint16(4, 20, true); head.setUint16(8, 0, true);
    head.setUint32(14, crc, true); head.setUint32(18, data.length, true); head.setUint32(22, data.length, true); head.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(head.buffer), nm, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true);
    c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nm.length, true); c.setUint32(42, offset, true);
    central.push(new Uint8Array(c.buffer), nm);
    offset += 30 + nm.length + data.length;
  }
  const size = central.reduce((s, p) => s + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const colName = (i) => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
/** rows: array of arrays; first row is the header. Numbers stay numbers; header row is frozen and bold. */
export function downloadXlsx(filename, rows) {
  const sheet = rows.map((r, ri) => `<row r="${ri + 1}">${r.map((v, ci) => {
    const ref = `${colName(ci)}${ri + 1}`;
    if (v == null || v === '') return '';
    if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${ri === 0 ? ' s="1"' : ''}><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }).join('')}</row>`).join('');
  const files = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Pahun" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0" xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>${sheet}</sheetData></worksheet>`],
  ];
  const a = h('a', { href: URL.createObjectURL(zip(files)), download: `${filename}-${new Date().toISOString().slice(0, 10)}.xlsx` });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** Export button for a list: cols as in table(); getRows may be async (e.g. all pages of users). */
export const exportBtn = (name, cols, getRows) => h('button', { class: 'btn out sm', onclick: async (e) => {
  const b = e.currentTarget; b.disabled = true;
  try {
    const rows = await getRows();
    downloadXlsx(name, [cols.map((c) => c.label), ...rows.map((r) => cols.map((c) => { const v = c.get ? c.get(r) : r[c.key]; return v instanceof Node ? v.textContent : v; }))]);
  } catch (x) { toast(x.message); } finally { b.disabled = false; }
} }, icon('download'), 'Excel');

/* ---------- charts (hand-drawn SVG) ----------
   One y-axis, thin marks, recessive grid. Line: crosshair + one tooltip for every series.
   Bars: each bar is its own hover/focus target. Series colour comes from CSS (--s1, --s2),
   and the second series is also dashed and labelled at its end, so colour is never alone. */
const PAD = { l: 48, r: 84, t: 14, b: 28 };
const niceMax = (v) => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
const shortDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
/** Draws at the container's real width (so text stays 11-12px), and again when it resizes. */
function responsive(label, build) {
  const wrap = h('div', { class: 'chartwrap' });
  let last = 0;
  const ro = new ResizeObserver(([e]) => {
    const w = Math.round(e.contentRect.width);
    if (!w || Math.abs(w - last) < 8) return;
    last = w;
    build(wrap, w, Math.max(180, Math.min(260, Math.round(w * 0.36))));
  });
  ro.observe(wrap);
  wrap.setAttribute('aria-label', label);
  return wrap;
}
function frame(W, H, max, days, label, padR) {
  const svg = h('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart', role: 'img', 'aria-label': label });
  const y = (v) => PAD.t + (H - PAD.t - PAD.b) * (1 - v / max);
  for (let i = 0; i <= 4; i++) {
    const v = (max / 4) * i;
    svg.append(h('line', { x1: PAD.l, x2: W - padR, y1: y(v), y2: y(v), class: i === 0 ? 'axis' : 'grid' }));
    svg.append(h('text', { x: PAD.l - 8, y: y(v) + 4, class: 'tick', 'text-anchor': 'end' }, num(v)));
  }
  const x = (i) => PAD.l + ((W - PAD.l - padR) * (days.length === 1 ? 0.5 : i / (days.length - 1)));
  const step = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor((W - PAD.l - padR) / 80))));
  days.forEach((d, i) => { if (i % step === 0 && (days.length - 1 - i >= step / 2 || i === days.length - 1)) svg.append(h('text', { x: x(i), y: H - 8, class: 'tick', 'text-anchor': 'middle' }, shortDate(d))); else if (i === days.length - 1) svg.append(h('text', { x: x(i), y: H - 8, class: 'tick', 'text-anchor': 'middle' }, shortDate(d))); });
  return { svg, y, x };
}
function tip(wrap) {
  const t = h('div', { class: 'ctip', role: 'status' });
  wrap.append(t);
  return {
    show(px, py, title, rows) {
      fill(t, h('div', { class: 'ct' }, title), rows.map(([name, v, cls]) => h('div', { class: 'cr' }, h('span', { class: `key ${cls}` }), h('b', {}, v), h('span', {}, name))));
      t.style.display = 'block';
      const r = wrap.getBoundingClientRect();
      t.style.left = `${Math.max(0, Math.min(px + 12, r.width - t.offsetWidth - 4))}px`; t.style.top = `${Math.max(0, py - t.offsetHeight - 10)}px`;
    },
    hide() { t.style.display = 'none'; },
  };
}
/** series: [{ name, key, cls: 's1'|'s2' }] */
export function lineChart(rows, series, label) {
  let at = rows.length - 1;
  const wrap = responsive(label, (wrap, W, H) => {
    const padR = series.length > 1 ? PAD.r : 16;
    const days = rows.map((r) => r.day);
    const max = niceMax(Math.max(1, ...rows.flatMap((r) => series.map((s) => r[s.key] || 0))));
    const { svg, y, x } = frame(W, H, max, days, label, padR);
    for (const s of series) svg.append(h('polyline', { points: rows.map((r, i) => `${x(i)},${y(r[s.key] || 0)}`).join(' '), class: `ln ${s.cls}` }));
    if (series.length > 1) {
      // end labels, nudged apart so they never overlap
      const ends = series.map((s) => ({ s, y: y(rows.at(-1)?.[s.key] || 0) + 4 })).sort((a, b) => a.y - b.y);
      for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;
      for (const e of ends) svg.append(h('text', { x: x(rows.length - 1) + 8, y: e.y, class: 'endlabel' }, e.s.name));
    }
    const hair = h('line', { y1: PAD.t, y2: H - PAD.b, class: 'hair', style: 'display:none' });
    const dots = series.map((s) => h('circle', { r: 4, class: `dot ${s.cls}`, style: 'display:none' }));
    svg.append(hair, ...dots);
    fill(wrap, svg);
    const tt = tip(wrap);
    const show = (i, px, py) => {
      at = Math.max(0, Math.min(rows.length - 1, i));
      const r = rows[at];
      hair.setAttribute('x1', x(at)); hair.setAttribute('x2', x(at)); hair.style.display = '';
      series.forEach((s, k) => { dots[k].setAttribute('cx', x(at)); dots[k].setAttribute('cy', y(r[s.key] || 0)); dots[k].style.display = ''; });
      tt.show(px ?? x(at), py ?? y(r[series[0].key] || 0), shortDate(r.day), series.map((s) => [s.name, num(r[s.key]), s.cls]));
    };
    const hide = () => { tt.hide(); hair.style.display = 'none'; dots.forEach((d) => { d.style.display = 'none'; }); };
    svg.onpointermove = (e) => { const box = svg.getBoundingClientRect(); const px = e.clientX - box.left; show(Math.round(((px - PAD.l) / (W - PAD.l - padR)) * (rows.length - 1)), px, e.clientY - box.top); };
    svg.onpointerleave = hide;
    wrap.onkeydown = (e) => { if (e.key === 'ArrowLeft') show(at - 1); if (e.key === 'ArrowRight') show(at + 1); };
    wrap.onfocus = () => show(at);
    wrap.onblur = hide;
  });
  wrap.tabIndex = 0;
  wrap.setAttribute('aria-label', `${label}. Use the left and right arrow keys to read values.`);
  return wrap;
}
export function barChart(rows, key, name, label) {
  return responsive(label, (wrap, W, H) => {
    const days = rows.map((r) => r.day);
    const max = niceMax(Math.max(1, ...rows.map((r) => r[key] || 0)));
    const { svg, y, x } = frame(W, H, max, days, label, 16);
    const band = (W - PAD.l - 16) / Math.max(1, rows.length);
    const bw = Math.max(1, Math.min(24, band - 2));
    fill(wrap, svg);
    const tt = tip(wrap);
    rows.forEach((r, i) => {
      const v = r[key] || 0; const top = y(v); const hgt = Math.max(0, y(0) - top); const cx = x(i);
      const rr = Math.min(4, hgt, bw / 2);
      const g = h('g', { class: 'bar', tabindex: rows.length <= 31 ? 0 : null, 'aria-label': `${shortDate(r.day)}: ${num(v)} ${name}` },
        h('rect', { x: cx - band / 2, y: PAD.t, width: band, height: H - PAD.t - PAD.b, class: 'hit' }),
        hgt > 0 ? h('path', { d: `M${cx - bw / 2},${y(0)} V${top + rr} q0,-${rr} ${rr},-${rr} H${cx + bw / 2 - rr} q${rr},0 ${rr},${rr} V${y(0)} Z`, class: 'barfill s1' }) : null);
      const on = (e) => { const box = svg.getBoundingClientRect(); tt.show(e?.clientX ? e.clientX - box.left : cx, top, shortDate(r.day), [[name, num(v), 's1']]); };
      g.addEventListener('pointermove', on); g.addEventListener('focus', () => on()); g.addEventListener('pointerleave', () => tt.hide()); g.addEventListener('blur', () => tt.hide());
      svg.append(g);
    });
  });
}
/** Tiny trend line for a stat tile. */
export function spark(values) {
  if (!values?.length) return null;
  const max = Math.max(1, ...values); const min = Math.min(...values);
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${28 - ((v - min) / Math.max(1, max - min)) * 24}`).join(' ');
  const s = h('svg', { viewBox: '0 0 100 30', class: 'spark', 'aria-hidden': 'true', preserveAspectRatio: 'none' });
  s.append(h('polyline', { points: pts, class: 'ln s1' }));
  return s;
}
