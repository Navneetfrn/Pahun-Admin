/**
 * Photo clean-up, all in the browser (no key, no upload until Save):
 *  - Remove background: an AI cut-out model (BiRefNet lite, MIT licence) run with
 *    Transformers.js. The first use downloads the model once and the browser caches it. If that
 *    can't load, a simple cut-out is used that works for photos on a plain background.
 *  - Brighten: stretches light and colour so dull phone photos look true to life.
 *  - Pahun backdrop: places the cut-out piece on the app background with a soft shadow.
 *  - Crop square or 4:3, rotate, undo, compare with the original.
 */
const MAX = 1600;
const BG = '#F7F5F0';
const TJS = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.web.min.js';
const MODEL = 'onnx-community/BiRefNet_lite-ONNX';

let remover = null;
async function aiRemover(onStatus) {
  if (!remover) {
    remover = (async () => {
      const t = await import(TJS);
      onStatus('Downloading the cut-out model (first time only)…');
      const device = navigator.gpu ? 'webgpu' : 'wasm';
      return t.pipeline('background-removal', MODEL, { device, dtype: device === 'webgpu' ? 'fp16' : 'fp32' }).then((p) => ({ p, RawImage: t.RawImage }));
    })();
    remover.catch(() => { remover = null; });
  }
  return remover;
}

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
function copy(c) {
  const n = canvasOf(c.width, c.height);
  n.getContext('2d').drawImage(c, 0, 0);
  return n;
}

export async function loadImage(src) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = src;
  await img.decode();
  const s = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const c = canvasOf(Math.round(img.naturalWidth * s), Math.round(img.naturalHeight * s));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c;
}

export const fileToDataUrl = (file) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = rej;
  r.readAsDataURL(file);
});

const hasAlpha = (c) => {
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; i < d.length; i += 16) if (d[i] < 250) return true;
  return false;
};

/** Simple cut-out: flood-fills from the edges over pixels close to the edge colour. */
function simpleCutout(src) {
  const c = copy(src);
  const ctx = c.getContext('2d');
  const { width: w, height: h } = c;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  let r = 0, g = 0, b = 0, n = 0;
  const px = [];
  const edge = (x, y) => { const i = (y * w + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; px.push(i); };
  for (let x = 0; x < w; x += 2) { edge(x, 0); edge(x, h - 1); }
  for (let y = 0; y < h; y += 2) { edge(0, y); edge(w - 1, y); }
  r /= n; g /= n; b /= n;
  // Only safe when the edges are one plain colour (a wall, a sheet, a table top).
  const spread = Math.sqrt(px.reduce((a, i) => a + (d[i] - r) ** 2 + (d[i + 1] - g) ** 2 + (d[i + 2] - b) ** 2, 0) / n);
  if (spread > 40) throw new Error('The AI cut-out could not load, and this background is not plain enough for the simple one. Try again online, or use Crop.');
  const tol = 48 * 48 * 3;
  const near = (i) => { const dr = d[i] - r, dg = d[i + 1] - g, db = d[i + 2] - b; return dr * dr + dg * dg + db * db < tol; };
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
  while (stack.length) {
    const p = stack.pop();
    if (seen[p] || !near(p * 4)) continue;
    seen[p] = 1;
    const x = p % w;
    if (x > 0) stack.push(p - 1);
    if (x < w - 1) stack.push(p + 1);
    if (p >= w) stack.push(p - w);
    if (p < w * (h - 1)) stack.push(p + w);
  }
  // Soft edge: pixels next to the background get partial alpha.
  for (let p = 0; p < w * h; p++) {
    if (seen[p]) { d[p * 4 + 3] = 0; continue; }
    const x = p % w;
    const nb = (x > 0 && seen[p - 1]) + (x < w - 1 && seen[p + 1]) + (p >= w && seen[p - w]) + (p < w * (h - 1) && seen[p + w]);
    if (nb) d[p * 4 + 3] = 255 - nb * 45;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Auto levels per channel (1st to 99th percentile) and a small lift in saturation. */
function brighten(src) {
  const c = copy(src);
  const ctx = c.getContext('2d');
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const lo = [0, 0, 0], hi = [255, 255, 255];
  for (let ch = 0; ch < 3; ch++) {
    const hist = new Uint32Array(256);
    let total = 0;
    for (let i = ch; i < d.length; i += 4) if (d[i - ch + 3] > 20) { hist[d[i]]++; total++; }
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.01) { lo[ch] = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.01) { hi[ch] = v; break; } }
  }
  for (let i = 0; i < d.length; i += 4) {
    for (let ch = 0; ch < 3; ch++) d[i + ch] = Math.max(0, Math.min(255, ((d[i + ch] - lo[ch]) * 255) / Math.max(1, hi[ch] - lo[ch])));
    const m = (d[i] + d[i + 1] + d[i + 2]) / 3;
    for (let ch = 0; ch < 3; ch++) d[i + ch] = Math.max(0, Math.min(255, m + (d[i + ch] - m) * 1.1));
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Puts the piece on the Pahun background, centred, with room around it and a soft shadow. */
function backdrop(src, ratio) {
  // Trim to the visible piece first.
  const ctx = src.getContext('2d');
  const d = ctx.getImageData(0, 0, src.width, src.height).data;
  let x0 = src.width, y0 = src.height, x1 = 0, y1 = 0;
  for (let y = 0; y < src.height; y++) for (let x = 0; x < src.width; x++) {
    if (d[(y * src.width + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 <= x0 || y1 <= y0) { x0 = 0; y0 = 0; x1 = src.width - 1; y1 = src.height - 1; }
  const pw = x1 - x0 + 1, ph = y1 - y0 + 1;
  const W = Math.min(MAX, Math.max(pw, ph) * 1.3);
  const H = Math.round(W / (ratio || 1));
  const s = Math.min((W * 0.8) / pw, (H * 0.8) / ph);
  const c = canvasOf(Math.round(W), H);
  const g = c.getContext('2d');
  g.fillStyle = BG;
  g.fillRect(0, 0, c.width, c.height);
  const dw = pw * s, dh = ph * s, dx = (c.width - dw) / 2, dy = (c.height - dh) / 2;
  g.save();
  g.shadowColor = 'rgba(29,34,43,0.22)';
  g.shadowBlur = Math.round(W * 0.03);
  g.shadowOffsetY = Math.round(W * 0.015);
  g.drawImage(src, x0, y0, pw, ph, dx, dy, dw, dh);
  g.restore();
  return c;
}

function crop(src, ratio) {
  let w = src.width, h = src.height;
  if (w / h > ratio) w = Math.round(h * ratio); else h = Math.round(w / ratio);
  const c = canvasOf(w, h);
  c.getContext('2d').drawImage(src, (src.width - w) / 2, (src.height - h) / 2, w, h, 0, 0, w, h);
  return c;
}

function rotate(src) {
  const c = canvasOf(src.height, src.width);
  const g = c.getContext('2d');
  g.translate(c.width, 0);
  g.rotate(Math.PI / 2);
  g.drawImage(src, 0, 0);
  return c;
}

/** JPEG on the Pahun background, or PNG when the cut-out should stay transparent. */
export function exportCanvas(c) {
  if (hasAlpha(c)) {
    const f = canvasOf(c.width, c.height);
    const g = f.getContext('2d');
    g.fillStyle = BG;
    g.fillRect(0, 0, f.width, f.height);
    g.drawImage(c, 0, 0);
    return f.toDataURL('image/jpeg', 0.88);
  }
  return c.toDataURL('image/jpeg', 0.88);
}

/**
 * Opens the editor for one photo. Resolves to a JPEG data URL, or null if cancelled.
 * `h` is the app's tiny element helper.
 */
export function openPhotoEditor(src, { h, title = 'Clean up photo' } = {}) {
  return new Promise(async (done) => {
    let original;
    try {
      original = await loadImage(src);
    } catch {
      done(null);
      return;
    }
    let cur = copy(original);
    const history = [];
    const view = canvasOf(1, 1);
    const status = h('div', { class: 'status', role: 'status' });
    const setStatus = (msg, busy) => {
      status.replaceChildren(...(busy ? [h('span', { class: 'spin' })] : []), msg || '');
    };
    const draw = (c = cur) => {
      view.width = c.width;
      view.height = c.height;
      const g = view.getContext('2d');
      g.clearRect(0, 0, c.width, c.height);
      g.drawImage(c, 0, 0);
    };
    const apply = async (fn, label) => {
      history.push(cur);
      try {
        cur = await fn(cur);
        draw();
        setStatus(label);
      } catch (e) {
        cur = history.pop();
        setStatus(e.message || 'That did not work');
      }
    };
    const btn = (label, onClick, kind = 'out') => h('button', { class: `btn ${kind} sm`, type: 'button', onclick: onClick }, label);

    const removeBg = async () => {
      setStatus('Loading the cut-out model…', true);
      try {
        const { p, RawImage } = await aiRemover((m) => setStatus(m, true));
        setStatus('Cutting out the piece…', true);
        await apply(async (c) => {
          const out = await p(await RawImage.fromCanvas(c));
          const o = out.toCanvas();
          const res = canvasOf(c.width, c.height);
          res.getContext('2d').drawImage(o, 0, 0, c.width, c.height);
          return res;
        }, 'Background removed (AI)');
      } catch (e) {
        console.warn('AI background removal unavailable:', e);
        await apply((c) => simpleCutout(c), 'AI cut-out could not load here, so the simple cut-out was used. Check the edges.');
      }
    };

    const compare = btn('Hold to compare', null);
    compare.addEventListener('pointerdown', () => draw(original));
    for (const ev of ['pointerup', 'pointerleave']) compare.addEventListener(ev, () => draw());

    const close = (val) => { box.remove(); document.removeEventListener('keydown', onKey); done(val); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);

    const box = h('div', { class: 'dlg', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'box' },
        h('div', { class: 'row' }, h('h2', {}, title), h('div', { style: 'flex:1' }), btn('Cancel', () => close(null)), btn('Use this photo', () => close(exportCanvas(cur)), '')),
        h('div', { class: 'pe' },
          h('div', { class: 'stage' }, view),
          h('div', { class: 'ctl' },
            h('h3', {}, 'One tap fixes'),
            btn('✦ Remove background', removeBg),
            btn('☀ Brighten and balance', () => apply((c) => brighten(c), 'Light and colour balanced')),
            btn('▣ Pahun backdrop, square', () => apply((c) => backdrop(c, 1), 'Placed on the Pahun background')),
            btn('▭ Pahun backdrop, 4:3', () => apply((c) => backdrop(c, 4 / 3), 'Placed on the Pahun background')),
            h('h3', { style: 'margin-top:8px' }, 'Adjust'),
            h('div', { class: 'row' }, btn('Crop square', () => apply((c) => crop(c, 1), 'Cropped to a square')), btn('Crop 4:3', () => apply((c) => crop(c, 4 / 3), 'Cropped to 4:3'))),
            h('div', { class: 'row' }, btn('Rotate', () => apply((c) => rotate(c), 'Rotated')), btn('Undo', () => { if (history.length) { cur = history.pop(); draw(); setStatus('Undone'); } }), btn('Reset', () => { history.push(cur); cur = copy(original); draw(); setStatus('Back to the original'); })),
            compare,
            status,
            h('p', { class: 'small mute' }, 'Tip: Remove background, then Pahun backdrop, gives the clean look used across the app.'),
          ),
        ),
      ),
    );
    draw();
    document.body.append(box);
  });
}
