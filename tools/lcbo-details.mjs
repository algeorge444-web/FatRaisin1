// LCBO wine details (description, flavours, alcohol, region, grape, style, sugar, price) for the cellar.
// Runs on GitHub (lcbo-details.yml), free:
//   node tools/lcbo-details.mjs --shard 3 --of 8   reads this shard's LCBO pages -> tools/lcbo/part-3.json
//   node tools/lcbo-details.mjs --merge            merges parts into tools/lcbo/details.json.gz and writes lcbo/00.js … lcbo/99.js
// Which pages: every wine in lcbo-wines.js not read yet, plus the REFRESH oldest ones (prices and notes change).
// The app loads only the one small file for a wine's item number (lcbo/<last two digits>.js).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { parseLcbo } from './lcbo-parse.mjs';

const CACHE = 'tools/lcbo/details.json.gz', REFRESH = 1500, CONC = 2;
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
fs.mkdirSync('tools/lcbo', { recursive: true });
const cache = fs.existsSync(CACHE) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(CACHE))) : {};

function wineList() {
  const src = fs.readFileSync('lcbo-wines.js', 'utf8');
  const p = /p:"([^"]*)"/.exec(src)[1];
  return p.split(' ').filter(Boolean).map(sl => ({ slug: sl, sku: /-(\d+)$/.exec(sl)[1] }));
}

// a wine page has a wine category in its breadcrumb or a grape/varietal; beer, cans and spirits don't
export function isWine(o) { return !!(o && (o.k || o.v) && !/\bcan\b/i.test(o.sz || '')); }
if (process.argv.includes('--merge')) {
  for (const f of fs.readdirSync('tools/lcbo').filter(f => /^part-\d+\.json$/.test(f))) {
    const part = JSON.parse(fs.readFileSync('tools/lcbo/' + f, 'utf8'));
    Object.assign(cache, part);
    fs.unlinkSync('tools/lcbo/' + f);
  }
  const live = new Set(wineList().map(w => w.sku));
  for (const k of Object.keys(cache)) if (!live.has(k)) delete cache[k];
  fs.writeFileSync(CACHE, zlib.gzipSync(JSON.stringify(cache)));
  const shards = {};
  for (const [sku, o] of Object.entries(cache)) {
    if (!o || o.x || !isWine(o)) continue;
    const { t, ...rest } = o;
    const k = String(+sku % 100).padStart(2, '0');
    (shards[k] = shards[k] || {})[sku] = rest;
  }
  fs.mkdirSync('lcbo', { recursive: true });
  let n = 0;
  for (let i = 0; i < 100; i++) {
    const k = String(i).padStart(2, '0'), d = shards[k] || {};
    n += Object.keys(d).length;
    fs.writeFileSync('lcbo/' + k + '.js', 'window.FR_LCBOD=window.FR_LCBOD||{};window.FR_LCBOD["' + k + '"]=' + JSON.stringify(d) + ';\n');
  }
  console.log('LCBO details:', n, 'wines with details,', Object.keys(cache).length, 'pages read');
  process.exit(0);
}

const shard = +(arg('--shard') || 0), of = +(arg('--of') || 1);
const all = wineList();
const todo = all.filter(w => !cache[w.sku]);
const old = all.filter(w => cache[w.sku]).sort((a, b) => (cache[a.sku].t || '').localeCompare(cache[b.sku].t || '')).slice(0, REFRESH);
const mine = todo.concat(old).filter((w, i) => i % of === shard);
console.log('shard', shard, 'of', of, ':', mine.length, 'pages (', todo.length, 'new,', old.length, 'refresh in total )');
const out = {}, today = new Date().toISOString().slice(0, 10);
let i = 0, ok = 0, bad = 0, fails = 0;
const t0 = Date.now(), LIMIT = 5.2 * 3600e3;
async function one(w) {
  for (let tries = 0; tries < 3; tries++) {
    try {
      const r = await fetch('https://www.lcbo.com/en/' + w.slug, { headers: { 'User-Agent': 'Mozilla/5.0 (FatRaisin wine details; +https://algeorge444-web.github.io/FatRaisin1/)', 'Accept-Language': 'en-CA' }, redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (r.status === 404 || r.status === 410) { out[w.sku] = { x: 1, t: today }; bad++; return; }
      if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 5000 * (tries + 1))); continue; }
      if (!r.ok) { fails++; return; }
      const o = parseLcbo(await r.text());
      if (o) { o.t = today; out[w.sku] = o; ok++; } else { out[w.sku] = { x: 1, t: today }; bad++; }
      return;
    } catch (e) { await new Promise(s => setTimeout(s, 3000)); }
  }
  fails++;
}
async function worker() {
  while (i < mine.length && Date.now() - t0 < LIMIT) { const w = mine[i++]; await one(w); await new Promise(s => setTimeout(s, 300)); }
}
await Promise.all(Array.from({ length: CONC }, worker));
fs.writeFileSync('tools/lcbo/part-' + shard + '.json', JSON.stringify(out));
console.log('read', ok, '| no details', bad, '| failed', fails, '| minutes', Math.round((Date.now() - t0) / 60000));
if (ok === 0 && mine.length > 20) { console.error('No LCBO pages could be read'); process.exit(1); }
