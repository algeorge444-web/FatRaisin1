// Opens each site in tools/site-check-list.json ([{name, web}]) in a real browser and saves the visible text of the
// home page and the usual contact/visit/about pages to parts/s-<shard>.json, so new places can be checked by hand
// (still open? street address? phone?). Entries with full:true are read as one long page only (e.g. a directory page). Run by .github/workflows/site-check.yml.
import fs from 'node:fs';
import { chromium } from 'playwright';
const SHARD = +(process.env.SHARD || 0), SHARDS = +(process.env.SHARDS || 1);
const todo = JSON.parse(fs.readFileSync('tools/site-check-list.json', 'utf8')).filter((x, i) => i % SHARDS === SHARD);
const PATHS = ['', 'contact', 'contact-us', 'visit', 'visit-us', 'about', 'find-us', 'location', 'hours'];
/* addr:true (address check of places already in the app): home + contact-type pages, English and French; stops as soon as the
   app's postal code or street number + street word is found; saves only the bits of text around addresses, phones and closure words */
const APATHS = ['', 'contact', 'contact-us', 'visit', 'visit-us', 'nous-joindre', 'contactez-nous', 'find-us', 'location', 'about'];
const PC = /\b[A-Z]\d[A-Z] ?\d[A-Z]\d\b/gi;
const snip = t => {
  const keep = [];
  const rx = /\b[A-Z]\d[A-Z] ?\d[A-Z]\d\b|\b\d{1,6}[A-Za-z]?,? (?:[A-ZÀ-Ü0-9][\w'’.-]* ){0,4}(?:St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Line|Hwy|Highway|Blvd|Boulevard|Lane|Ln|Way|Cres|Court|Crt|Pkwy|Parkway|Sideroad|Concession|Trail|Route|Rang|Chemin|Ch\.|Rue|Boul|Rang|Montée|Place|Pl|Terrace|Crescent|Circle)\b|tel:[+\d-]{7,}|\(?\b[2-9]\d{2}\)?[ .-]\d{3}[ .-]\d{4}\b|permanently closed|closed (?:our|the) doors|closing (?:our|the) doors|ceased operations|no longer (?:open|operating)|we have closed|fermé définitivement|fermeture définitive|fermé ses portes|domain (?:is )?for sale|casino|slot gacor/gi;
  let m; while ((m = rx.exec(t)) && keep.length < 40) keep.push([Math.max(0, m.index - 110), Math.min(t.length, m.index + m[0].length + 110)]);
  keep.sort((a, b) => a[0] - b[0]); const merged = [];
  for (const k of keep) { const l = merged[merged.length - 1]; if (l && k[0] <= l[1]) l[1] = Math.max(l[1], k[1]); else merged.push(k.slice()); }
  return merged.map(k => t.slice(k[0], k[1])).join(' … ').slice(0, 2500);
};
const b = await chromium.launch();
const ctx = await b.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36' });
await ctx.route(/\.(png|jpe?g|gif|webp|mp4|woff2?|svg)(\?|$)/i, r => r.abort());
const out = {};
for (const p of todo) {
  const page = await ctx.newPage(), res = { name: p.name, web: p.web, pages: [] };
  /* search:true -> look the name up on DuckDuckGo first and check the first result that looks like the place's own site */
  if (p.search) {
    try {
      await page.goto('https://html.duckduckgo.com/html/?q=' + encodeURIComponent(p.search), { timeout: 25000, waitUntil: 'domcontentloaded' });
      res.results = await page.evaluate(() => [...document.querySelectorAll('.result')].slice(0, 8).map(r => {
        const a = r.querySelector('a.result__a'); let u = a ? a.getAttribute('href') : '';
        const m = /[?&]uddg=([^&]+)/.exec(u || ''); if (m) u = decodeURIComponent(m[1]);
        return { u, t: a ? a.innerText : '', s: (r.querySelector('.result__snippet') || {}).innerText || '' };
      }));
      const BAD = /facebook|instagram|yelp|tripadvisor|wikipedia|lcbo|mapquest|jollypint|pages\.dev|linkedin|canadianbeernews|destinationontario|google|untappd|youtube|tiktok|twitter|x\.com|reddit|yellowpages|canada411|opentable|wanderlog|airbnb|bbb\.org|realtor|indeed|glassdoor|ontarioculinary|blogto|narcity|cbc\.ca|ctvnews|globalnews|thestar|duckduckgo|bing|craftjacks|findmeabrewery|beeradvocate|zoominfo|dnb\.com|opencorporates|thekawarthas|northernontario|ontariossouthwest|amazon/i;
      const hit = (res.results || []).find(r => /^https?:/.test(r.u) && !BAD.test(r.u));
      if (hit) p.web = new URL(hit.u).origin + '/';
    } catch (e) { res.err = 'search: ' + String(e).slice(0, 80); }
    res.web = p.web;
    if (!p.web) { await page.close(); out[p.name] = res; continue; }
  }
  /* bing:"query" -> save the text of Bing's results page (its business card shows the address) */
  if (p.bing) {
    try {
      const ENG = { mojeek: 'https://www.mojeek.com/search?q=', yahoo: 'https://search.yahoo.com/search?p=', brave: 'https://search.brave.com/search?q=', startpage: 'https://www.startpage.com/do/search?q=' };
      for (const [k, u] of Object.entries(ENG)) {
        try {
          await page.goto(u + encodeURIComponent(p.bing), { timeout: 25000, waitUntil: 'domcontentloaded' });
          await page.waitForTimeout(2500);
          const t = (await page.evaluate(() => document.body ? document.body.innerText : '')).replace(/\s+/g, ' ');
          res.pages.push({ path: 'q-' + k, status: 200, url: page.url(), title: (await page.title()).slice(0, 80), len: t.length, text: t.slice(0, 4000) });
        } catch (e) { res.pages.push({ path: 'q-' + k, status: 0, err: String(e).slice(0, 80) }); }
      }
    } catch (e) { res.err = 'bing: ' + String(e).slice(0, 80); }
    if (!p.web) { await page.close(); out[p.name] = res; continue; }
  }
  const base = /^https?:/.test(p.web) ? p.web : 'https://' + p.web;
  let root; try { root = new URL(base).origin + '/'; } catch (e) { out[p.name] = res; continue; }
  let P = p.addr ? APATHS : PATHS;
  for (let i = 0; i < (p.full || p.quick ? 1 : Math.min(P.length, p.addr ? 9 : 99)); i++) {
    try {
      const r = await page.goto(i ? root + P[i] : base, { timeout: 25000, waitUntil: 'domcontentloaded' });
      if (i && (!r || r.status() >= 400)) continue;
      await page.waitForTimeout(2000);
      /* bot-check screens ("Just a moment…") usually clear by themselves in a real browser */
      if (/just a moment|attention required|checking your browser|un instant/i.test(await page.title().catch(() => ''))) await page.waitForTimeout(15000);
      const t = (await page.evaluate(() => {
        const tel = [...document.querySelectorAll('a[href^="tel:"]')].map(a => a.getAttribute('href')).join(' ');
        const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => s.textContent).join(' ').match(/"(telephone|streetAddress|addressLocality|postalCode)"\s*:\s*"[^"]{1,80}"/g) || [];
        const foot = [...document.querySelectorAll('footer')].map(f => f.innerText).join(' ');
        return (tel ? '[TEL ' + tel + '] ' : '') + (ld.length ? '[LD ' + ld.join(' ') + '] ' : '') + (foot ? '[FOOT ' + foot.slice(0, 600) + '] ' : '') + (document.body ? document.body.innerText : '');
      })).replace(/\s+/g, ' ');
      if (p.addr && i === 0) {
        /* follow the site's own contact / visit / location links first */
        try {
          const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => [a.getAttribute('href') || '', (a.innerText || '').trim().toLowerCase()]));
          const want = /contact|visit|location|find us|directions|hours|tasting room|nous joindre|joindre|coordonn|nous trouver|heures|plan your|about/;
          const extra = [];
          for (const [h, txt] of links) {
            if (!(want.test(txt) || want.test(h.toLowerCase()))) continue;
            let u; try { u = new URL(h, page.url()); } catch (e) { continue; }
            if (u.origin !== new URL(page.url()).origin || /\.(pdf|jpe?g|png)$/i.test(u.pathname)) continue;
            const path = u.pathname.replace(/^\//, '');
            if (path && !extra.includes(path) && !APATHS.includes(path)) extra.push(path);
          }
          P = [''].concat(extra.slice(0, 5), APATHS.slice(1));
        } catch (e) {}
      }
      if (p.addr) {
        res.pages.push({ path: P[i] || 'home', status: r ? r.status() : 0, url: page.url(), title: (await page.title()).slice(0, 80), len: t.length, text: snip(t) });
        const T = t.toUpperCase().replace(/\s+/g, ' ');
        if ((p.pc && T.replace(/ /g, '').includes(p.pc)) || (p.num && p.st && new RegExp('\\b' + p.num + ',? (?:[\\wÀ-Ü\'’.-]+ ){0,3}' + p.st).test(T))) { res.found = P[i] || 'home'; break; }
        continue;
      }
      res.pages.push({ path: PATHS[i] || 'home', status: r ? r.status() : 0, url: page.url(), title: await page.title(), text: t.slice(0, i ? 2500 : (p.full ? 40000 : 4000)) });
    } catch (e) { if (!i) { res.err = String(e).slice(0, 100); break; } }
  }
  await page.close(); out[p.name] = res; console.log(p.name, res.pages.length, 'pages');
}
await b.close();
fs.mkdirSync('parts', { recursive: true });
fs.writeFileSync('parts/s-' + SHARD + '.json', JSON.stringify(out));
