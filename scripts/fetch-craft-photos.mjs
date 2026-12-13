#!/usr/bin/env node
/**
 * Finds one openly licensed photo for each craft that has none, from Wikipedia / Wikimedia Commons.
 * Runs in GitHub Actions ("Craft photos" workflow), because Wikimedia rate-limits shared IPs.
 *
 * - Uses the craft's Wikipedia article (details.wiki, else a Wikipedia search on the craft name that
 *   must share a real word with it) and that article's lead image, free licences only (pilicense=free).
 * - No usable lead photo: searches Wikimedia Commons for the craft's name. The file name must share a
 *   real word with the craft; public domain and CC0 (no credit needed) win over CC BY / CC BY-SA.
 * - Keeps only Public domain, CC0, CC BY and CC BY-SA, JPEG photos only (no logos or maps).
 * - Saves an 800 px copy to content/crafts/img/<id>.jpg, credit/licence/source into details/<id>.json
 *   photos[], and photo into index.json. Writes photo-report.json so each match can be checked by eye.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'content', 'crafts');
const UA = 'PahunContentBot/1.0 (open craft catalogue; https://pahun.in)';
const OK = /^(public domain|pd|cc0|cc[ -]by(-sa)?[ -]?\d)/i;
const STOP = new Set('of and the in from craft crafts art arts work works handicraft handicrafts traditional india indian state district saree sarees fabric fabrics product products'.split(' '));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const strip = (html = '') => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const words = (s) => new Set((s.toLowerCase().match(/[a-z]{3,}/g) ?? []).filter((w) => !STOP.has(w)));

async function get(url, tries = 6) {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (r.ok) return r;
    if ((r.status === 429 || r.status >= 500) && i < tries) { await sleep(10000 * 2 ** i); continue; }
    throw new Error(`${r.status} ${url}`);
  }
}
const wiki = async (params) => {
  const u = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({ format: 'json', ...params });
  const j = await (await get(u)).json();
  await sleep(1200);
  return j;
};

async function findArticle(c, d) {
  if (d.wiki) return d.wiki.split('#')[0];
  const name = c.name.replace(new RegExp(`\\bof (the )?${c.state.replace(/[&]/g, '\\$&')}\\b`, 'i'), '').replace(/[-–]\s*$/, '').trim();
  const want = words(name);
  for (const q of [name, `${name} ${c.state}`]) {
    const s = await wiki({ action: 'query', list: 'search', srsearch: q, srlimit: '5' });
    const hit = (s.query?.search ?? []).map((x) => x.title).find((t) => [...words(t)].some((w) => want.has(w)));
    if (hit) return hit;
  }
  return null;
}

/** Commons search for a photo of the craft: [file name, imageinfo, licence] or null. */
async function commonsPick(c) {
  const name = c.name.replace(new RegExp(`\\bof (the )?${c.state.replace(/[&]/g, '\\$&')}\\b`, 'i'), '').replace(/[-–(].*$/, '').trim();
  const want = words(name);
  const u = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ format: 'json', action: 'query', generator: 'search', gsrnamespace: '6',
    gsrlimit: '20', gsrsearch: `${name} filetype:bitmap`, prop: 'imageinfo', iiprop: 'url|extmetadata|mime', iiurlwidth: '800' });
  const j = await (await get(u)).json();
  await sleep(1500);
  const files = Object.values(j.query?.pages ?? {}).sort((a, b) => a.index - b.index)
    .map((pg) => ({ file: pg.title.replace(/^File:/, ''), ii: pg.imageinfo?.[0] }))
    .filter((f) => f.ii?.mime === 'image/jpeg' && [...words(f.file)].some((w) => want.has(w)))
    .map((f) => ({ ...f, licence: strip(f.ii.extmetadata?.LicenseShortName?.value) }))
    .filter((f) => OK.test(f.licence));
  const pick = files.find((f) => /^(public domain|pd|cc0)/i.test(f.licence)) ?? files[0];
  return pick ? [pick.file, pick.ii, pick.licence] : null;
}

const indexPath = path.join(root, 'index.json');
const index = JSON.parse(await fs.readFile(indexPath, 'utf8'));
const report = [];
const limit = Number(process.env.LIMIT || 1000);
let done = 0;
for (const c of index.crafts) {
  if (c.photo || done >= limit) continue;
  done++;
  const p = path.join(root, 'details', `${c.id}.json`);
  let d;
  try { d = JSON.parse(await fs.readFile(p, 'utf8')); } catch { continue; }
  if (d.photos?.length) continue;
  try {
    const title = await findArticle(c, d);
    let img = null, ii = null, licence = '', why = 'no article';
    if (title) {
      const q = await wiki({ action: 'query', redirects: '1', prop: 'pageimages', piprop: 'name', pilicense: 'free', titles: title });
      const lead = Object.values(q.query?.pages ?? {})[0]?.pageimage;
      why = lead ? `skipped ${lead}` : 'no free lead photo';
      if (lead && /\.jpe?g$/i.test(lead)) {
        const info = await wiki({ action: 'query', prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '800', titles: `File:${lead}` });
        const x = Object.values(info.query?.pages ?? {})[0]?.imageinfo?.[0];
        const lic = strip(x?.extmetadata?.LicenseShortName?.value);
        if (x && OK.test(lic)) [img, ii, licence] = [lead, x, lic];
        else why = `licence "${lic}"`;
      }
    }
    if (!img) {
      const hit = await commonsPick(c);
      if (hit) [img, ii, licence] = hit;
    }
    if (!img) { report.push({ id: c.id, name: c.name, article: title, result: why }); continue; }
    const m = ii.extmetadata ?? {};
    let bytes;
    try { bytes = Buffer.from(await (await get(ii.thumburl)).arrayBuffer()); } catch { bytes = Buffer.from(await (await get(ii.url)).arrayBuffer()); }
    await fs.writeFile(path.join(root, 'img', `${c.id}.jpg`), bytes);
    d.photos = [{ src: `img/${c.id}.jpg`, credit: strip(m.Artist?.value).slice(0, 160) || 'Unknown author', licence, licenceUrl: m.LicenseUrl?.value ?? null, source: ii.descriptionurl }];
    await fs.writeFile(p, JSON.stringify(d, null, 1));
    c.photo = `img/${c.id}.jpg`;
    report.push({ id: c.id, name: c.name, state: c.state, article: title, file: img, licence, source: ii.descriptionurl, result: 'ok' });
    console.log(`+ ${c.id} <- ${img} (${licence})`);
  } catch (e) {
    report.push({ id: c.id, name: c.name, result: `error ${e.message.slice(0, 120)}` });
    console.log(`! ${c.id}: ${e.message}`);
  }
}
await fs.writeFile(indexPath, JSON.stringify(index, null, 1));
await fs.writeFile(path.join(root, '..', '..', 'photo-report.json'), JSON.stringify(report, null, 1));
console.log(`done: ${report.filter((r) => r.result === 'ok').length} photos of ${report.length} tried`);
