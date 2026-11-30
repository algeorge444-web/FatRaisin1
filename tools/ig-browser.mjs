// Opens places' websites in a real browser on GitHub (for sites that only show their links once the page has run)
// and collects the Instagram links on the home page and a contact/about page. Uses no search service.
// Input tools/ig-browser-list.json [{id,url}]  SHARD/SHARDS pick a slice. Output parts/i-<shard>.json {id:{st,h:[[handle,n]]}}
import fs from 'node:fs';
import { chromium } from 'playwright';
const ALL = JSON.parse(fs.readFileSync('tools/ig-browser-list.json', 'utf8'));
const SH = +(process.env.SHARD || 0), N = +(process.env.SHARDS || 1);
const LIST = ALL.filter((_, i) => i % N === SH);
const SKIP = /^(p|reel|reels|explore|stories|tv|accounts|about|developer|legal|direct|web|sharer|share|tag|tags|location|locations|instagram|privacy|embed|static|oauth|help|press|api|graphql|ar)$/i;
const browser = await chromium.launch();
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', locale: 'en-US' });
await ctx.route('**/*', r => /^(image|media|font)$/.test(r.request().resourceType()) ? r.abort() : r.continue());
async function look(page, url) {
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3500);
    const html = await page.content().catch(() => '');
    const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => [a.href, (a.innerText || '').slice(0, 40)])).catch(() => []);
    return { st: resp ? resp.status() : 0, final: page.url(), html, links };
  } catch (e) { return { st: 0, html: '', links: [] }; }
}
function grab(html, acc) {
  for (const m of html.matchAll(/instagram\.com\/(?:#!\/)?([A-Za-z0-9_.]{2,30})(?=[\/?#"'\s<\\&]|$)/gi)) {
    const h = m[1].replace(/\.+$/, '').toLowerCase(); if (h && !SKIP.test(h)) acc[h] = (acc[h] || 0) + 1;
  }
}
async function one(p) {
  const page = await ctx.newPage();
  const home = await look(page, /^https?:/.test(p.url) ? p.url : 'https://' + p.url);
  const acc = {}; grab(home.html, acc);
  if (!Object.keys(acc).length && home.st && home.st < 400) {
    let base; try { base = new URL(home.final); } catch (e) {}
    const want = [];
    if (base) for (const [h, t] of home.links) { let u; try { u = new URL(h); } catch (e) { continue; }
      if (u.host.replace(/^www\./, '') !== base.host.replace(/^www\./, '')) continue;
      if (/(contact|about|visit|connect|follow|social|find-?us|location)/i.test(u.pathname + ' ' + t) && !want.includes(u.href)) want.push(u.href); }
    for (const l of want.slice(0, 2)) { const q = await look(page, l); grab(q.html, acc); if (Object.keys(acc).length) break; }
  }
  await page.close();
  return { st: home.st, h: Object.entries(acc).sort((a, b) => b[1] - a[1]).slice(0, 5) };
}
const out = {}; let i = 0;
async function worker() { while (i < LIST.length) { const p = LIST[i++]; try { out[p.id] = await one(p); } catch (e) { out[p.id] = { st: 0 }; } } }
await Promise.all(Array.from({ length: 5 }, worker));
await browser.close();
fs.mkdirSync('parts', { recursive: true });
fs.writeFileSync('parts/i-' + SH + '.json', JSON.stringify(out));
console.log(Object.keys(out).length + ' opened, ' + Object.values(out).filter(x => x.h && x.h.length).length + ' with Instagram');
