// Reads the newest saved copy of each website on the Internet Archive (web.archive.org) and looks for
// closing / for-sale wording. For sites that block automated checks (Cloudflare etc.): we read the
// archive's copy instead of the live site. Input tools/archive-check-list.json [{id,name,url}].
// SHARD/SHARDS env pick a slice. Output parts/a-<shard>.json {id:{snap,code,sale,closed,temp,title}}
import fs from 'fs';
const SALE = /(domain (name )?(is |may be )?for sale|buy this domain|this (website|domain) is for sale|hugedomains|afternic|sedoparking|parkingcrew|bodis\.com|domain has expired|website expired|account (has been )?suspended|parked free)/i;
const CLOSED = /(permanently closed|closed permanently|we have (officially |permanently )?closed|closed for good|closed (our|its) doors|ceased operations|no longer (open|operating|in business)|out of business|have made the (difficult|hard|tough) decision to close|final (day|pour|last call)|last day of (business|service))/i;
const TEMP = /(temporarily closed|closed temporarily|closed until further notice|closed for renovations?|currently closed|we are moving|we're moving)/i;
const list = JSON.parse(fs.readFileSync('tools/archive-check-list.json', 'utf8'));
const SH = +process.env.SHARD || 0, N = +process.env.SHARDS || 1;
const mine = list.filter((_, i) => i % N === SH);
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, tries = 3) {
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'FatRaisin place check (github.com/algeorge444-web/FatRaisin1)' }, signal: AbortSignal.timeout(45000), redirect: 'follow' });
      if (r.status === 429 || r.status >= 500) { await sleep(8000 * (t + 1)); continue; }
      return r;
    } catch (e) { await sleep(5000 * (t + 1)); }
  }
  return null;
}
const text = h => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, "'").replace(/\s+/g, ' ');
const out = {};
fs.mkdirSync('parts', { recursive: true });
for (const p of mine) {
  const o = {};
  try {
    const host = new URL(p.url.startsWith('http') ? p.url : 'https://' + p.url).hostname.replace(/^www\./, '');
    // newest captures of the home page with any status
    const c = await get(`https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(host)}&output=json&fl=timestamp,statuscode,original&filter=!statuscode:30.&limit=-3`);
    const rows = c && c.ok ? (await c.json().catch(() => [])).slice(1) : [];
    if (!rows.length) { o.none = 1; out[p.id] = o; continue; }
    const last = rows[rows.length - 1];
    o.snap = last[0].slice(0, 8); o.code = last[1];
    const ok = rows.filter(r => r[1] === '200').pop();
    if (ok) {
      o.okSnap = ok[0].slice(0, 8);
      const r = await get(`https://web.archive.org/web/${ok[0]}id_/${ok[2]}`);
      const h = r && r.ok ? await r.text() : '';
      const t = text(h);
      const tt = (h.match(/<title[^>]*>([^<]*)/i) || [])[1] || '';
      o.title = tt.trim().slice(0, 90);
      const s = SALE.exec(tt + ' ' + t.slice(0, 6000)); if (s) o.sale = s[0];
      const k = CLOSED.exec(t); if (k) o.closed = t.slice(Math.max(0, k.index - 120), k.index + 160);
      const m = TEMP.exec(t); if (m) o.temp = t.slice(Math.max(0, m.index - 100), m.index + 140);
      o.len = t.length;
    }
  } catch (e) { o.err = String(e.message || e).slice(0, 80); }
  out[p.id] = o;
  fs.writeFileSync(`parts/a-${SH}.json`, JSON.stringify(out));
  await sleep(1500);
}
fs.writeFileSync(`parts/a-${SH}.json`, JSON.stringify(out));
console.log(Object.keys(out).length, 'looked up');
