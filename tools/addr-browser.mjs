// Opens places' websites in a real browser (Chromium via Playwright) on GitHub and reads every address they show:
// the home page plus location / contact / visit pages. Used to settle the "moved?" check. Changes no place data.
// Input tools/addr-browser-list.json [{id,url,num,word,pc}]  (num/word/pc = street number, street word, postal code in the app)
// SHARD/SHARDS env pick a slice. Output parts/a-<shard>.json
//   {id:{st,final,ph:[phone digits],geo:["lat,lng" from the site's own map],ours:'text around the app's address if the site shows it',pc:[[code,text]],closed:'text',pages:n}}
import fs from 'node:fs';
import { chromium } from 'playwright';
const ALL = JSON.parse(fs.readFileSync('tools/addr-browser-list.json', 'utf8'));
const SH = +(process.env.SHARD || 0), N = +(process.env.SHARDS || 1);
const LIST = ALL.filter((_, i) => i % N === SH);
const CLOSED = /(permanently closed|closed permanently|we have (officially |permanently )?closed|closed for good|closed (our|its|the) doors|ceased operations|no longer (open|operating|in business)|out of business|(made|make) the (difficult|hard|tough|heartbreaking) decision to close|(location|taproom|tasting room) (is |has )?(now )?(permanently )?closed|we('| a)re (moving|relocating)|(new|our new) (location|home|address)|(have|has) (moved|relocated) to)/i;
const PC = /\b(A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY]|AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT|Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|Ontario|Quebec|Québec|British Columbia|Alberta|Manitoba|Saskatchewan|Nova Scotia|New Brunswick|Newfoundland)\.?,?\s+(\d{5})(?:-\d{4})?\b|\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])[ -]?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/g;
const SUB = /(locat|contact|visit|find|direction|hours|tasting|taproom|about|plan|getting|map|nous-joindre|contactez|our-?(brewer|winer|distiller))/i;
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const browser = await chromium.launch();
async function look(page, url) {
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);
    const text = await page.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
    const extra = await page.evaluate(() => [...document.querySelectorAll('iframe[src*="map"],a[href*="maps"]')].map(e => decodeURIComponent((e.getAttribute('src') || e.getAttribute('href') || '').replace(/\+/g, ' '))).join(' | ').slice(0, 3000)).catch(() => '');
    const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => [a.href, (a.innerText || '').slice(0, 60)])).catch(() => []);
    return { st: resp ? resp.status() : 0, final: page.url(), text: (text + ' | ' + extra).replace(/\s+/g, ' '), links };
  } catch (e) { return { st: 0, text: '', links: [] }; }
}
async function one(ctx, p) {
  const page = await ctx.newPage();
  const home = await look(page, /^https?:/.test(p.url) ? p.url : 'https://' + p.url);
  const o = { st: home.st, final: home.final || '', pc: [], ours: '', closed: '', pages: 1 };
  let all = home.text;
  if (home.st && home.st < 400) {
    let base; try { base = new URL(home.final); } catch (e) {}
    if (base) {
      const want = [];
      for (const [h, t] of home.links) { let u; try { u = new URL(h); } catch (e) { continue; }
        if (u.host.replace(/^www\./, '') !== base.host.replace(/^www\./, '')) continue;
        if (!SUB.test(u.pathname + ' ' + t) || /\.(jpe?g|png|pdf|gif)$/i.test(u.pathname)) continue;
        const k = u.origin + u.pathname; if (!want.includes(k) && k !== base.origin + base.pathname) want.push(k); }
      for (const pth of ['/locations', '/contact', '/visit']) { const k = base.origin + pth; if (!want.includes(k)) want.push(k); }
      for (const l of want.slice(0, 6)) { const q = await look(page, l); if (q.st && q.st < 400 && q.text) { all += ' || ' + q.text; o.pages++; } }
    }
  }
  if (p.num && p.word) { const m = new RegExp('\\b' + esc(p.num) + '\\b.{0,40}?' + esc(p.word), 'i').exec(all); if (m) o.ours = all.slice(Math.max(0, m.index - 30), m.index + 120); }
  if (!o.ours && p.pc) { const i = all.replace(/(\w\d\w) (\d\w\d)/g, '$1$2').toUpperCase().indexOf(p.pc.replace(' ', '')); if (i >= 0) o.ours = 'postal code ' + p.pc + ' found'; }
  const seen = new Set();
  for (const m of all.matchAll(PC)) { const code = m[2] || (m[3] + ' ' + m[4]); if (seen.has(code) || seen.size >= 15) continue; seen.add(code); o.pc.push([code, all.slice(Math.max(0, m.index - 110), m.index + m[0].length)]); }
  o.ph = [...new Set([...home.links.filter(([h]) => /^tel:/i.test(h)).map(([h]) => h.replace(/^tel:/i, '').replace(/[^\d]/g, '').replace(/^1(?=\d{10}$)/, '')),
    ...[...all.matchAll(/\(?\b([2-9]\d{2})\)?[-. ]?(\d{3})[-. ](\d{4})\b/g)].map(m => m[1] + m[2] + m[3])].filter(d => /^[2-9]\d{9}$/.test(d)))].slice(0, 6);
  // map pins the site itself shows (Google/OSM map embeds and links): [[lat,lng],...]
  o.geo = [...new Set([...all.matchAll(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})|!2d(-?\d{1,3}\.\d{3,})!3d(-?\d{1,2}\.\d{3,})|[@=](-?\d{1,2}\.\d{4,}),\s?(-?\d{1,3}\.\d{4,})|mlat=(-?\d{1,2}\.\d{3,})&mlon=(-?\d{1,3}\.\d{3,})/g)]
    .map(m => m[1] ? [m[1], m[2]] : m[3] ? [m[4], m[3]] : m[5] ? [m[5], m[6]] : [m[7], m[8]]).map(([a, b]) => (+a).toFixed(6) + ',' + (+b).toFixed(6)))].slice(0, 5);
  const c = CLOSED.exec(all); if (c) o.closed = all.slice(Math.max(0, c.index - 120), c.index + 160);
  await page.close();
  return o;
}
const out = {};
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', locale: 'en-US' });
let i = 0;
async function worker() { while (i < LIST.length) { const p = LIST[i++]; try { out[p.id] = await one(ctx, p); } catch (e) { out[p.id] = { st: 0 }; } } }
await Promise.all(Array.from({ length: 4 }, worker));
await browser.close();
fs.mkdirSync('parts', { recursive: true });
fs.writeFileSync('parts/a-' + SH + '.json', JSON.stringify(out));
