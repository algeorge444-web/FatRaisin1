// Opens each website in tools/hours-todo-ontario.json (places still without opening hours) in a real browser,
// tries the usual pages (contact, visit, hours, find-us, location, taproom...) and saves any text listing days and
// times to parts/h-<shard>.json. The text is read and turned into hours by hand (Claude), not automatically,
// because sites word seasonal hours in too many ways. Run by .github/workflows/hours-browser.yml.
import fs from 'node:fs';
import { chromium } from 'playwright';
const SHARD = +(process.env.SHARD || 0), SHARDS = +(process.env.SHARDS || 1);
const todo = JSON.parse(fs.readFileSync('tools/hours-todo-ontario.json', 'utf8')).filter((x, i) => i % SHARDS === SHARD);
const DAYW = '(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?';
function segs(t) {
  t = t.replace(/[ \t ]+/g, ' ');
  const out = [], re = new RegExp('(?:' + DAYW + '|daily|every day|7 days|by appointment|closed for the season|seasonal|hours)', 'gi');
  let m;
  while ((m = re.exec(t)) && out.length < 5) {
    const a = Math.max(0, m.index - 100), seg = t.slice(a, m.index + 420).replace(/\s+/g, ' ');
    const days = (seg.match(new RegExp('\\b' + DAYW + '\\b', 'gi')) || []).length;
    if ((days >= 2 && /\d\s*(?:am|pm|:\d\d)|\d\s*-\s*\d|noon/i.test(seg)) || /by appointment|closed for the season|closed until|reopen/i.test(seg)) {
      if (!out.some(o => o.includes(seg.slice(100, 160)))) out.push(seg);
      re.lastIndex = m.index + 300;
    }
  }
  return out;
}
const PATHS = ['', 'contact', 'contact-us', 'visit', 'visit-us', 'hours', 'find-us', 'location', 'taproom', 'tasting-room', 'plan-your-visit', 'about'];
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' });
await ctx.route(/\.(png|jpe?g|gif|webp|mp4|woff2?|svg)(\?|$)/i, r => r.abort());
const out = {};
for (const p of todo) {
  const page = await ctx.newPage(), res = [];
  const base = /^https?:/.test(p.web) ? p.web : 'https://' + p.web;
  let root; try { root = new URL(base).origin + '/'; } catch (e) { continue; }
  let ok = 0;
  for (let i = 0; i < PATHS.length && res.length < 5 && ok < 6; i++) {
    try {
      const r = await page.goto(i ? root + PATHS[i] : base, { timeout: 25000, waitUntil: 'domcontentloaded' });
      if (i && (!r || r.status() >= 400)) continue;
      await page.waitForTimeout(2000); ok++;
      const t = await page.evaluate(() => document.body ? document.body.innerText : '');
      for (const s of segs(t)) if (!res.some(x => x[1].includes(s.slice(100, 160)))) res.push([PATHS[i] || 'home', s]);
    } catch (e) { if (!i) break; }
  }
  await page.close();
  out[p.id] = { name: p.name, web: p.web, ok, s: res };
  console.log(p.name, '|', ok ? res.length + ' bits of hours text' : 'site did not open');
}
await b.close();
fs.mkdirSync('parts', { recursive: true });
fs.writeFileSync('parts/h-' + SHARD + '.json', JSON.stringify(out));
