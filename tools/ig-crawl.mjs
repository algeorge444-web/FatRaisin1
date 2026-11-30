// Finds each place's Instagram handle from the links on its own website (home page, then a contact/about page).
// Runs on GitHub (normal internet), uses no search service. Changes no place data.
// Input: tools/ig-list.json [{id, url}]   Output: tools/ig-result.json {id: {st, h: [[handle, times linked]]}}
import fs from 'node:fs';
const ALL = JSON.parse(fs.readFileSync('tools/ig-list.json', 'utf8'));
const FROM = +(process.env.FROM || 0), TO = +(process.env.TO || ALL.length);
const LIST = ALL.slice(FROM, TO), OUTFILE = process.env.OUT || 'tools/ig-result.json';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const SKIP = /^(p|reel|reels|explore|stories|tv|accounts|about|developer|legal|direct|web|sharer|share|tag|tags|location|locations|instagram|privacy|embed|static|oauth|help|press|api|graphql|ar)$/i;
const withScheme = u => (/^https?:\/\//i.test(u) ? u : 'https://' + u);
async function get(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*' }, redirect: 'follow', signal: ctl.signal });
    let html = '';
    if (r.body) { const rd = r.body.getReader(), dec = new TextDecoder(); while (html.length < 800000) { const { done, value } = await rd.read(); if (done) break; html += dec.decode(value, { stream: true }); } try { await rd.cancel(); } catch (e) {} }
    return { st: r.status, final: r.url, html };
  } catch (e) { return null; } finally { clearTimeout(t); }
}
function handles(html, acc) {
  for (const m of html.matchAll(/instagram\.com\/(?:#!\/)?([A-Za-z0-9_.]{2,30})(?=[\/?#"'\s<\\&]|$)/gi)) {
    const h = m[1].replace(/\.+$/, '').toLowerCase(); if (!h || SKIP.test(h)) continue; acc[h] = (acc[h] || 0) + 1;
  }
}
async function crawl(p) {
  const home = await get(withScheme(p.url)) || await get(withScheme(p.url).replace(/^https:/, 'http:'));
  if (!home) return { st: 0 };
  const acc = {}; handles(home.html, acc);
  if (!Object.keys(acc).length && home.st < 400) {
    let base; try { base = new URL(home.final); } catch (e) {}
    const subs = [];
    if (base) for (const m of home.html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
      let u; try { u = new URL(m[1], base); } catch (e) { continue; }
      if (u.host.replace(/^www\./, '') !== base.host.replace(/^www\./, '')) continue;
      if (/(contact|about|visit|connect|follow|social|find-?us|location)/i.test(u.pathname) && !subs.includes(u.href)) subs.push(u.href);
    }
    for (const s of subs.slice(0, 2)) { const r = await get(s); if (r) handles(r.html, acc); if (Object.keys(acc).length) break; }
  }
  return { st: home.st, h: Object.entries(acc).sort((a, b) => b[1] - a[1]).slice(0, 5) };
}
const out = {}; let i = 0;
async function worker() { while (i < LIST.length) { const p = LIST[i++]; try { out[p.id] = await crawl(p); } catch (e) { out[p.id] = { st: 0 }; } } }
await Promise.all(Array.from({ length: 25 }, worker));
fs.writeFileSync(OUTFILE, JSON.stringify(out));
console.log(Object.keys(out).length + ' checked, ' + Object.values(out).filter(x => x.h && x.h.length).length + ' with an Instagram link');
