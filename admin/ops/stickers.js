/* QR stickers for artisans' stalls: the print-ready PDF, the camera scanner and the offline queue.
   Used by the "QR stickers" page in ops.js. Libraries load from jsDelivr only when needed
   (pinned versions), so the rest of the ops page stays as light as before. */

const JSPDF = 'https://cdn.jsdelivr.net/npm/jspdf@4.2.1/+esm';
const QRGEN = 'https://cdn.jsdelivr.net/npm/qrcode-generator@2.0.4/+esm';
const JSQR = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/+esm';

export const LINK_BASE = 'https://pahun.in/q/';
export const CODE_RE = /^[A-HJ-KM-NP-Z2-9]{6}$/;
const RED = '#B83A24', BG = '#F7F5F0', INK = '#231C19', MUTE = '#62574F', LINE = '#DDD5CC';

export const stickerNo = (n) => `#${String(n).padStart(3, '0')}`;

/** The code inside whatever a camera read: a full link, a bare code, or nothing of ours. */
export function codeFrom(text) {
  const s = String(text || '').trim();
  const m = s.match(/^https?:\/\/(?:www\.)?pahun\.in\/q\/([A-Za-z0-9]{6})\/?(?:[?#].*)?$/i) || s.match(/^([A-Za-z0-9]{6})$/);
  const code = m ? m[1].toUpperCase() : '';
  return CODE_RE.test(code) ? code : null;
}

/* ---------- the PDF: A4 pages, 4 stickers each (A6, 105 × 148 mm) with cut lines ---------- */
const asset = async (path, kind) => {
  const r = await fetch(new URL(`./sticker/${path}`, import.meta.url));
  if (!r.ok) throw new Error(`Could not load ${path}`);
  const b = new Uint8Array(await r.arrayBuffer());
  if (kind === 'font') { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }
  return b;
};

/**
 * Makes the print file for these codes ([{ code, number }]). Returns a Blob (application/pdf).
 * Each sticker: Pahun logo, "Follow me on Pahun", the QR code with the Pahun mark in the middle,
 * a Follow button, the short link (for people who type it) and the sticker number.
 */
export async function stickerPdf(codes, { batch = '' } = {}) {
  const [{ jsPDF }, qrMod, fr, ir, is, logo, mark] = await Promise.all([
    import(JSPDF), import(QRGEN), asset('Fraunces-SemiBold.ttf', 'font'), asset('Inter-Regular.ttf', 'font'), asset('Inter-SemiBold.ttf', 'font'),
    asset('logo.png'), asset('mark.png'),
  ]);
  const qrcode = qrMod.default || qrMod;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.addFileToVFS('Fraunces.ttf', fr); doc.addFont('Fraunces.ttf', 'Fraunces', 'bold');
  doc.addFileToVFS('Inter.ttf', ir); doc.addFont('Inter.ttf', 'Inter', 'normal');
  doc.addFileToVFS('InterSB.ttf', is); doc.addFont('InterSB.ttf', 'Inter', 'bold');
  doc.setProperties({ title: `Pahun QR stickers${batch ? ` · ${batch}` : ''}`, creator: 'Pahun ops' });

  const W = 105, H = 148.5;
  codes.forEach((c, i) => {
    if (i && i % 4 === 0) doc.addPage();
    if (i % 4 === 0) cutLines(doc);
    const x = (i % 2) * W, y = (Math.floor(i / 2) % 2) * H;
    sticker(doc, qrcode, x, y, c, batch, logo, mark);
  });
  return doc.output('blob');
}

function cutLines(doc) {
  doc.setDrawColor(LINE); doc.setLineWidth(0.2); doc.setLineDashPattern([2, 2], 0);
  doc.line(105, 0, 105, 297); doc.line(0, 148.5, 210, 148.5);
  doc.setLineDashPattern([], 0);
}

function sticker(doc, qrcode, x, y, { code, number }, batch, logo, mark) {
  const W = 105, cx = x + W / 2;
  // Card: off-white with a terracotta frame (6 mm inside the cut, so a wobbly cut still looks neat).
  doc.setFillColor(BG); doc.setDrawColor(RED); doc.setLineWidth(1.1);
  doc.roundedRect(x + 6, y + 6, W - 12, 136.5, 5, 5, 'FD');

  // Logo.
  const lw = 44, lh = lw * (487 / 1024);
  doc.addImage(logo, 'PNG', cx - lw / 2, y + 11, lw, lh, 'pahun-logo', 'FAST');

  // Heading.
  doc.setTextColor(INK); doc.setFont('Fraunces', 'bold'); doc.setFontSize(21);
  doc.text('Follow me on Pahun', cx, y + 41.5, { align: 'center' });
  doc.setFont('Inter', 'normal'); doc.setFontSize(9); doc.setTextColor(MUTE);
  doc.text('Scan with your phone camera to see my craft', cx, y + 47.5, { align: 'center' });

  // QR code on a white tile, dark modules, the Pahun mark in the middle (high error correction).
  const qr = qrcode(0, 'H');
  qr.addData(LINK_BASE + code); qr.make();
  const n = qr.getModuleCount(), size = 60, quiet = 3.5, cell = size / n, qx = cx - size / 2, qy = y + 52;
  doc.setFillColor('#FFFFFF'); doc.setDrawColor(LINE); doc.setLineWidth(0.3);
  doc.roundedRect(qx - quiet, qy - quiet, size + quiet * 2, size + quiet * 2, 3, 3, 'FD');
  doc.setFillColor(INK);
  for (let r = 0; r < n; r++) {
    for (let c0 = 0; c0 < n; c0++) {
      if (!qr.isDark(r, c0)) continue;
      let c1 = c0; while (c1 + 1 < n && qr.isDark(r, c1 + 1)) c1++;   // one rectangle per run: a smaller, cleaner file
      doc.rect(qx + c0 * cell, qy + r * cell, (c1 - c0 + 1) * cell + 0.02, cell + 0.02, 'F');
      c0 = c1;
    }
  }
  const badge = 15;
  doc.setFillColor('#FFFFFF'); doc.roundedRect(cx - badge / 2, qy + size / 2 - badge / 2, badge, badge, 2.5, 2.5, 'F');
  const mh = badge - 3.4, mw = mh * (167 / 240);
  doc.addImage(mark, 'PNG', cx - mw / 2, qy + size / 2 - mh / 2, mw, mh, 'pahun-mark', 'FAST');

  // "Follow me" button, as it looks in the app.
  const bw = 44, bh = 10, by = y + 121;
  doc.setFillColor(RED); doc.roundedRect(cx - bw / 2, by, bw, bh, bh / 2, bh / 2, 'F');
  doc.setDrawColor(BG); doc.setLineWidth(0.7);
  const px = cx - bw / 2 + 9.5, py = by + bh / 2;
  doc.line(px - 2.2, py, px + 2.2, py); doc.line(px, py - 2.2, px, py + 2.2);
  doc.setFont('Inter', 'bold'); doc.setFontSize(12); doc.setTextColor(BG);
  doc.text('Follow me', px + 4.5, py + 1.5);

  // Short link (for typing) and the sticker number (for staff).
  doc.setFont('Inter', 'normal'); doc.setFontSize(7.5); doc.setTextColor(MUTE);
  doc.text(`pahun.in/q/${code}`, x + 12, y + 137.5);
  doc.setFont('Inter', 'bold'); doc.setFontSize(9); doc.setTextColor(INK);
  doc.text(stickerNo(number), x + W - 12, y + 137.5, { align: 'right' });
  if (batch) { doc.setFont('Inter', 'normal'); doc.setFontSize(6); doc.setTextColor(MUTE); doc.text(batch.slice(0, 40), cx, y + 137.5, { align: 'center' }); }
}

/* ---------- camera scanner ---------- */
/**
 * Opens the back camera in `video` and calls onCode(code) once a Pahun sticker is in view.
 * Uses the phone's own barcode reader where there is one (Android Chrome), jsQR otherwise
 * (iPhone Safari). Returns stop().
 */
export async function startScanner(video, onCode) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser can’t use the camera. Type the code under the QR instead.');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  video.srcObject = stream; video.setAttribute('playsinline', ''); video.muted = true;
  await video.play();
  let stopped = false;
  const stop = () => { stopped = true; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  let detect;
  if ('BarcodeDetector' in window && (await window.BarcodeDetector.getSupportedFormats?.())?.includes('qr_code')) {
    const bd = new window.BarcodeDetector({ formats: ['qr_code'] });
    detect = async () => (await bd.detect(video)).map((b) => b.rawValue);
  } else {
    const jsQR = (await import(JSQR)).default;
    const cv = document.createElement('canvas'); const ctx = cv.getContext('2d', { willReadFrequently: true });
    detect = async () => {
      const w = video.videoWidth, h = video.videoHeight; if (!w) return [];
      const s = Math.min(1, 720 / Math.max(w, h)); cv.width = Math.round(w * s); cv.height = Math.round(h * s);
      ctx.drawImage(video, 0, 0, cv.width, cv.height);
      const r = jsQR(ctx.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height, { inversionAttempts: 'dontInvert' });
      return r ? [r.data] : [];
    };
  }
  const tick = async () => {
    if (stopped) return;
    try {
      for (const v of await detect()) { const code = codeFrom(v); if (code) { stop(); onCode(code); return; } }
    } catch { /* a frame that couldn't be read */ }
    setTimeout(tick, 180);
  };
  tick();
  return stop;
}

/* ---------- photo: shrink to 640 px JPEG (about 60 KB) so it sends on a weak signal ---------- */
export async function shrinkPhoto(file, max = 640) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  // Square crop from the middle: it becomes a round profile picture.
  const side = Math.min(bmp.width, bmp.height), out = Math.min(max, side);
  const cv = document.createElement('canvas'); cv.width = out; cv.height = out;
  cv.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, out, out);
  return cv.toDataURL('image/jpeg', 0.82);
}

/* ---------- offline queue: links made with no signal wait on this phone ---------- */
const DB = 'pahun-ops', STORE = 'stall-links';
const idb = () => new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'code' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (mode, fn) => { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(STORE, mode); const out = fn(t.objectStore(STORE)); t.oncomplete = () => res(out?.result ?? out); t.onerror = () => rej(t.error); }); };
export const queue = {
  /** One waiting link per sticker: linking the same sticker again replaces the earlier one. */
  add: (item) => tx('readwrite', (s) => s.put({ ...item, queuedAt: new Date().toISOString() })),
  all: () => tx('readonly', (s) => s.getAll()),
  remove: (code) => tx('readwrite', (s) => s.delete(code)),
  mark: async (code, problem, conflict = false) => { const [it] = (await queue.all()).filter((x) => x.code === code); if (it) await tx('readwrite', (s) => s.put({ ...it, problem, conflict })); },
  /** Clears the problem so it is sent again (move = true takes the sticker off the other stall). */
  retry: async (code, move = false) => { const [it] = (await queue.all()).filter((x) => x.code === code); if (it) await tx('readwrite', (s) => s.put({ ...it, problem: null, conflict: false, move: move || it.move })); },
};

/**
 * Sends everything waiting, oldest first. send(item) must throw an Error with .offline = true
 * when there is no signal (then it stops and tries again later). Other errors stay on the item
 * so staff can fix it (for example a sticker already used on another stall).
 */
let flushing = null;
export function flushQueue(send) {
  flushing ||= (async () => {
    const done = [], failed = [];
    try {
      const items = (await queue.all()).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
      for (const it of items) {
        if (it.problem) { failed.push(it); continue; }
        try { const r = await send(it); await queue.remove(it.code); done.push({ ...it, result: r }); }
        catch (e) { if (e.offline) break; await queue.mark(it.code, e.message, !!e.conflict); failed.push({ ...it, problem: e.message }); }
      }
    } finally { flushing = null; }
    return { done, failed };
  })();
  return flushing;
}
