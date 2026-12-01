// Winery tech-sheet PDFs (one per wine and year, e.g. Legacy_Quatrain_2016.pdf), listed from the Internet Archive's
// public index of each winery website (web.archive.org/cdx). Free; runs on GitHub (techsheets.yml).
//   node tools/techsheets.mjs --shard 2 --of 8 [--max 400]   asks archive.org about this shard's winery sites -> tools/techsheets/part-2.json
//   node tools/techsheets.mjs --merge                         merges into tools/techsheets/state.json.gz and writes techsheets/00.js … 99.js
// The app loads only the file for a winery's website (techsheets/<tsKey(domain)>.js) and matches name + year itself.
// archive.org answers slowly (about 30 s a site), so each run does a batch: sites never asked first (Canada first), then the oldest.
import fs from 'node:fs';
import zlib from 'node:zlib';

const STATE = 'tools/techsheets/state.json.gz';
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
fs.mkdirSync('tools/techsheets', { recursive: true });
const state = fs.existsSync(STATE) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(STATE))) : {};

/* same as tsKey() in index.html */
export function tsKey(d) { let h = 0; for (const c of d) h = (h * 31 + c.charCodeAt(0)) % 100000; return String(h % 100).padStart(2, '0'); }
const YEAR = /(?<!\d)(19[89]\d|20[0-3]\d)(?!\d)/;
const JUNK = /polic|accessib|menu|press|release|media.?kit|biograph|backgrounder|fact.?sheet|map\b|form\b|application|invoice|newsletter|career|job|resume|wedding|catering|event|price.?list|order|waiver|terms|privacy|covid|annual.?report|financial|minutes|agm|prospectus|recipe|brochure|calendar|schedule|gift|club|membership|tour/i;

function domains() {
  global.window = {};
  for (const f of ['places-ca.js', 'places-us.js']) (0, eval)(fs.readFileSync(f, 'utf8'));
  const D = window.FR_DATA, seen = new Map();
  for (const [ctry, rows] of [['CA', D.CA], ['US', D.US]]) for (const r of rows) {
    if (r[9] !== 'winery' || !r[4]) continue;
    try { const h = new URL(/^https?:/i.test(r[4]) ? r[4] : 'https://' + r[4]).hostname.toLowerCase().replace(/^www\./, ''); if (!seen.has(h)) seen.set(h, ctry); } catch (e) {}
  }
  return [...seen.entries()].map(([d, c]) => ({ d, c }));
}

if (process.argv.includes('--merge')) {
  for (const f of fs.readdirSync('tools/techsheets').filter(f => /^part-\d+\.json$/.test(f))) {
    Object.assign(state, JSON.parse(fs.readFileSync('tools/techsheets/' + f, 'utf8')));
    fs.unlinkSync('tools/techsheets/' + f);
  }
  fs.writeFileSync(STATE, zlib.gzipSync(JSON.stringify(state)));
  const shards = {}; let n = 0, sites = 0;
  for (const [d, o] of Object.entries(state)) {
    if (!o.p || !o.p.length) continue;
    (shards[tsKey(d)] = shards[tsKey(d)] || {})[d] = o.p; n += o.p.length; sites++;
  }
  fs.mkdirSync('techsheets', { recursive: true });
  for (let i = 0; i < 100; i++) {
    const k = String(i).padStart(2, '0');
    fs.writeFileSync('techsheets/' + k + '.js', 'window.FR_TS=window.FR_TS||{};window.FR_TS["' + k + '"]=' + JSON.stringify(shards[k] || {}) + ';\n');
  }
  console.log('Tech sheets:', n, 'PDFs from', sites, 'wineries;', Object.keys(state).length, 'winery sites asked of', domains().length);
  process.exit(0);
}

const shard = +(arg('--shard') || 0), of = +(arg('--of') || 1), max = +(arg('--max') || 400);
const all = domains();
const fresh = all.filter(x => !state[x.d]).sort((a, b) => (a.c === b.c ? 0 : a.c === 'CA' ? -1 : 1));
const old = all.filter(x => state[x.d]).sort((a, b) => (state[a.d].t || '').localeCompare(state[b.d].t || ''));
const mine = fresh.concat(old).slice(0, max * of).filter((x, i) => i % of === shard);
console.log('shard', shard, 'of', of, ':', mine.length, 'sites (', fresh.length, 'never asked )');
const out = {}, today = new Date().toISOString().slice(0, 10), t0 = Date.now(), LIMIT = 5.3 * 3600e3;
let ok = 0, fail = 0, pdfs = 0;
for (const x of mine) {
  if (Date.now() - t0 > LIMIT) break;
  const u = 'https://web.archive.org/cdx/search/cdx?url=' + encodeURIComponent(x.d) + '&matchType=domain&filter=original:.*%5C.%5BpP%5D%5BdD%5D%5BfF%5D&filter=statuscode:200&collapse=urlkey&fl=original,timestamp&limit=3000';
  let txt = null;
  for (let tries = 0; tries < 3 && txt === null; tries++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': 'FatRaisin tech-sheet index (+https://algeorge444-web.github.io/FatRaisin1/)' }, signal: AbortSignal.timeout(120000) });
      if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 20000 * (tries + 1))); continue; }
      txt = r.ok ? await r.text() : '';
    } catch (e) { await new Promise(s => setTimeout(s, 10000)); }
  }
  if (txt === null) { fail++; continue; }
  const keep = new Map();
  for (const line of txt.split('\n')) {
    const [url, ts] = line.trim().split(' ');
    if (!url || !ts) continue;
    const file = decodeURIComponent(url.split('?')[0].split('/').pop() || '');
    if (!YEAR.test(file) || JUNK.test(file)) continue;
    const k = file.toLowerCase().replace(/-\d(\.pdf)$/i, '$1');
    const prev = keep.get(k);
    if (!prev || ts > prev[1]) keep.set(k, [url.replace(/^http:/, 'https:'), ts]);
  }
  const p = [...keep.values()].slice(0, 400);
  out[x.d] = { t: today, p }; ok++; pdfs += p.length;
  await new Promise(s => setTimeout(s, 1500));
}
fs.writeFileSync('tools/techsheets/part-' + shard + '.json', JSON.stringify(out));
console.log('asked', ok, '| failed', fail, '| tech sheets', pdfs, '| minutes', Math.round((Date.now() - t0) / 60000));
