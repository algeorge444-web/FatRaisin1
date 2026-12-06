// Opens each site in tools/site-check-list.json ([{name, web}]) in a real browser and saves the visible text of the
// home page and the usual contact/visit/about pages to parts/s-<shard>.json, so new places can be checked by hand
// (still open? street address? phone?). Entries with full:true are read as one long page only (e.g. a directory page). Run by .github/workflows/site-check.yml.
import fs from 'node:fs';
import { chromium } from 'playwright';
const SHARD = +(process.env.SHARD || 0), SHARDS = +(process.env.SHARDS || 1);
const todo = JSON.parse(fs.readFileSync('tools/site-check-list.json', 'utf8')).filter((x, i) => i % SHARDS === SHARD);
const PATHS = ['', 'contact', 'contact-us', 'visit', 'visit-us', 'about', 'find-us', 'location', 'hours'];
const b = await chromium.launch();
const ctx = await b.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' });
await ctx.route(/\.(png|jpe?g|gif|webp|mp4|woff2?|svg)(\?|$)/i, r => r.abort());
const out = {};
for (const p of todo) {
  const page = await ctx.newPage(), res = { name: p.name, web: p.web, pages: [] };
  const base = /^https?:/.test(p.web) ? p.web : 'https://' + p.web;
  let root; try { root = new URL(base).origin + '/'; } catch (e) { out[p.name] = res; continue; }
  for (let i = 0; i < (p.full ? 1 : PATHS.length); i++) {
    try {
      const r = await page.goto(i ? root + PATHS[i] : base, { timeout: 25000, waitUntil: 'domcontentloaded' });
      if (i && (!r || r.status() >= 400)) continue;
      await page.waitForTimeout(2000);
      const t = (await page.evaluate(() => {
        const tel = [...document.querySelectorAll('a[href^="tel:"]')].map(a => a.getAttribute('href')).join(' ');
        const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent).join(' ').match(/"(telephone|streetAddress|addressLocality|postalCode)"\s*:\s*"[^"]{1,80}"/g) || [];
        const foot = [...document.querySelectorAll('footer')].map(f => f.innerText).join(' ');
        return (tel ? '[TEL ' + tel + '] ' : '') + (ld.length ? '[LD ' + ld.join(' ') + '] ' : '') + (foot ? '[FOOT ' + foot.slice(0, 600) + '] ' : '') + (document.body ? document.body.innerText : '');
      })).replace(/\s+/g, ' ');
      res.pages.push({ path: PATHS[i] || 'home', status: r ? r.status() : 0, url: page.url(), title: await page.title(), text: t.slice(0, i ? 2500 : (p.full ? 40000 : 4000)) });
    } catch (e) { if (!i) { res.err = String(e).slice(0, 100); break; } }
  }
  await page.close(); out[p.name] = res; console.log(p.name, res.pages.length, 'pages');
}
await b.close();
fs.mkdirSync('parts', { recursive: true });
fs.writeFileSync('parts/s-' + SHARD + '.json', JSON.stringify(out));
