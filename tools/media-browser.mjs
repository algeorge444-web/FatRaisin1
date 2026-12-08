// Opens each place's own website in a real browser on GitHub and finds a photo of the place (the picture it shares
// for link previews, or its biggest landscape picture) and, as a fallback, its logo. No Google, no search service.
// Input tools/media-list.json [{id,name,url}]; SHARD/SHARDS; output parts/m-<shard>.json
//   {id:{st, photo:{u,w,h,src}, logo:{u,w,h,white}}}
import fs from 'node:fs';
import { chromium } from 'playwright';
const ALL = JSON.parse(fs.readFileSync('tools/media-list.json', 'utf8'));
const SH = +(process.env.SHARD || 0), N = +(process.env.SHARDS || 1);
const LIST = ALL.filter((_, i) => i % N === SH);
const BAD = /(favicon|sprite|placeholder|blank|spacer|pixel|badge|button|loader|avatar|emoji|signature|qr|seal|award|medal|untappd|facebook|fbcdn|instagram|twitter|google|yelp|tripadvisor|payment|visa|mastercard|age-?gate|editmysite\.com\/images\/site|wsimg\.com\/isteam\/ip\/static|evbstatic|wp\.com\/i\/|gravatar|\.gif(\?|$))/i;
const browser = await chromium.launch();
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', locale: 'en-US', viewport: { width: 1366, height: 900 } });
async function one(p) {
  const page = await ctx.newPage();
  try {
    const resp = await page.goto(/^https?:/.test(p.url) ? p.url : 'https://' + p.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(4000);
    await page.evaluate(() => window.scrollTo(0, 600)).catch(() => {}); await page.waitForTimeout(800);
    const r = await page.evaluate(() => {
      const abs = u => { try { return new URL(u, location.href).href } catch (e) { return '' } };
      const meta = [...document.querySelectorAll('meta[property="og:image"],meta[property="og:image:secure_url"],meta[name="twitter:image"],meta[name="twitter:image:src"]')].map(m => abs(m.content)).filter(Boolean);
      const imgs = [...document.images].map(i => { const b = i.getBoundingClientRect(); const cls = ((i.className && i.className.baseVal === undefined ? i.className : '') + ' ' + (i.id || '') + ' ' + (i.alt || '') + ' ' + (i.closest('[class*=logo],[id*=logo]') ? 'logo' : '') + ' ' + (i.closest('header,nav,.header,#header') ? 'inheader' : '')).toLowerCase();
        return { u: i.currentSrc || i.src, w: i.naturalWidth, h: i.naturalHeight, dw: b.width, dh: b.height, y: b.top + scrollY, cls } }).filter(x => x.u && /^https?:/.test(x.u));
      const bgs = []; document.querySelectorAll('section,div,header,figure,a').forEach(e => { const b = e.getBoundingClientRect(); if (b.width < 500 || b.height < 250) return; const m = getComputedStyle(e).backgroundImage.match(/url\(["']?([^"')]+)["']?\)/); if (m) bgs.push({ u: abs(m[1]), dw: b.width, dh: b.height, y: b.top + scrollY }) });
      return { meta, imgs, bgs, host: location.hostname };
    });
    const out = { st: resp ? resp.status() : 0 };
    /* the photo: preview picture first, then big pictures near the top of the page */
    const cands = r.meta.map(u => ({ u, src: 'meta' }))
      .concat(r.imgs.filter(x => x.w >= 700 && x.h >= 350 && x.w / x.h <= 3.2 && x.h / x.w <= 1.1 && !/logo/.test(x.cls)).sort((a, b) => b.dw * b.dh - a.dw * a.dh).map(x => ({ u: x.u, w: x.w, h: x.h, src: 'img' })))
      .concat(r.bgs.sort((a, b) => b.dw * b.dh - a.dw * a.dh).map(x => ({ u: x.u, src: 'bg' })));
    for (const c of cands) {
      if (!c.u || BAD.test(c.u) || /logo/i.test(c.u)) continue;
      let w = c.w, h = c.h;
      if (!w) { const d = await page.evaluate(u => new Promise(res => { const i = new Image(); i.onload = () => res([i.naturalWidth, i.naturalHeight]); i.onerror = () => res(null); i.src = u; setTimeout(() => res(null), 8000) }), c.u).catch(() => null); if (!d) continue; [w, h] = d; }
      if (w < 700 || h < 350 || w / h > 3.2 || h / w > 1.1) continue;
      out.photo = { u: c.u, w, h, src: c.src }; break;
    }
    /* the logo: a picture marked as the logo, in the header */
    const lg = r.imgs.filter(x => /logo/.test(x.cls + ' ' + x.u.toLowerCase()) && x.w >= 60 && x.h >= 30 && !BAD.test(x.u)).sort((a, b) => (a.y - b.y) || (b.w - a.w))[0]
      || r.imgs.filter(x => /inheader/.test(x.cls) && x.w >= 80 && x.h >= 30 && x.dw < 500 && !BAD.test(x.u)).sort((a, b) => a.y - b.y)[0];
    if (lg) out.logo = { u: lg.u, w: lg.w, h: lg.h, white: /white|light|reverse|inverse|knockout/i.test(lg.u) ? 1 : 0 };
    return out;
  } catch (e) { return { st: 0 }; } finally { await page.close().catch(() => {}); }
}
const out = {}; let i = 0;
async function worker() { while (i < LIST.length) { const p = LIST[i++]; out[p.id] = await one(p); } }
await Promise.all(Array.from({ length: 4 }, worker));
await browser.close();
fs.mkdirSync('parts', { recursive: true });
fs.writeFileSync('parts/m-' + SH + '.json', JSON.stringify(out));
console.log(Object.keys(out).length + ' opened; ' + Object.values(out).filter(x => x.photo).length + ' photos, ' + Object.values(out).filter(x => !x.photo && x.logo).length + ' logos only');
