// Looks for kitchen (food service) hours on each place's own website. Reads the home page and up to 5 likely pages
// (hours, visit, menu, food, kitchen, taproom, contact), finds lines that name the kitchen / food service, and turns the
// days and times after them into the app's 7 lines with the same reader the owner's hours tool uses (parseHoursText and
// kitSplit, copied out of index.html). Input tools/kitchen-list.json [{id,name,url}]. SHARD/SHARDS pick a slice.
// Output parts/k-<shard>.json {id:{kh:[7 lines], seg:'text it came from', url}}. Changes no place data.
import fs from 'fs';
const html = fs.readFileSync('index.html', 'utf8');
const cut = (a, b) => { const i = html.indexOf(a), j = html.indexOf(b, i); if (i < 0 || j < 0) throw new Error('missing ' + a); return html.slice(i, j); };
const lib = new Function(cut('var HDN=', 'function hrsFromWeek') + cut('var KIT_RX=', 'function kitchenCardHTML') +
  '\nreturn {parseHoursText, hrsWeek, kitSplit, KIT_RX};')();
const list = JSON.parse(fs.readFileSync('tools/kitchen-list.json', 'utf8'));
const SH = +process.env.SHARD || 0, N = +process.env.SHARDS || 1;
const mine = list.filter((_, i) => i % N === SH);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
async function get(u) {
  try {
    const r = await fetch(u, { headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Accept-Language': 'en-US,en;q=0.9' }, signal: AbortSignal.timeout(15000), redirect: 'follow' });
    if (!r.ok || !/html/.test(r.headers.get('content-type') || '')) return null;
    return { h: (await r.text()).slice(0, 900000), url: r.url };
  } catch (e) { return null; }
}
const ent = s => s.replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#8211;|&ndash;/g, '–').replace(/&#8212;|&mdash;/g, '—').replace(/&#8217;|&rsquo;/g, "'").replace(/&#038;/g, '&').replace(/&[a-z]+;|&#\d+;/g, ' ');
function text(h) {
  h = h.replace(/<(script|style|noscript|svg)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  h = h.replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d|\/dd|\/dt|\/td|\/th|\/span|\/strong|\/b)[^>]*>/gi, '\n');
  h = ent(h.replace(/<[^>]+>/g, ' '));
  return h.replace(/[ \t ​]+/g, ' ').replace(/\s*\n\s*/g, '\n');
}
const LINK = /(hours|visit|menu|food|kitchen|taproom|tap-room|eat|dine|dining|restaurant|contact|location|find-us|plan)/i;
function links(h, base) {
  const out = [], host = new URL(base).hostname.replace(/^www\./, '');
  for (const m of h.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    let u; try { u = new URL(m[1], base); } catch (e) { continue; }
    if (!/^https?:$/.test(u.protocol) || u.hostname.replace(/^www\./, '') !== host) continue;
    if (/\.(pdf|jpg|jpeg|png|gif|webp)$/i.test(u.pathname)) continue;
    const t = (u.pathname + ' ' + m[2].replace(/<[^>]+>/g, ' ')).toLowerCase();
    if (LINK.test(t) && !out.includes(u.href) && u.href.replace(/\/$/, '') !== base.replace(/\/$/, '')) out.push(u.href);
  }
  // pages naming hours, kitchen or food first
  return out.sort((a, b) => (/kitchen|food|menu|hours/i.test(b) ? 1 : 0) - (/kitchen|food|menu|hours/i.test(a) ? 1 : 0)).slice(0, 5);
}
function find(t) {
  const L = t.split('\n');
  for (let i = 0; i < L.length; i++) {
    if (!lib.KIT_RX.test(L[i]) || L[i].length > 160) continue;
    // the kitchen line must be a heading ("Kitchen Hours", "Food served:") or hold the times itself, not a sentence
    const own = /\d|noon/.test(L[i]);
    if (!own && L[i].replace(/[^a-z ]/gi, '').trim().split(/\s+/).length > 5) continue;
    // a heading about something else right after ("Taproom hours") means the times aren't the kitchen's
    if (!own && /taproom|tap room|tasting room|bar hours|brewery hours|store|retail|patio/i.test(L.slice(i + 1, i + 3).join(' '))) continue;
    // "Kitchen closes an hour before the taproom": no schedule
    const block = L.slice(i, i + 22).join('\n'), k = lib.kitSplit(block);
    if (!k) continue;
    if (k.notes.some(n => /No days were named/.test(n))) continue;
    const open = k.days.filter(d => d.k === 'open');
    if (open.length < 2) continue;
    if (open.some(d => d.r.some(r => r[1] - r[0] > 16 * 60 || r[1] - r[0] < 60))) continue;
    return { kh: lib.hrsWeek(k.days), seg: k.kit.slice(0, 400), more: k.notes.some(n => /more than one schedule/.test(n)) ? 1 : 0 };
  }
  return null;
}
fs.mkdirSync('parts', { recursive: true });
const out = {};
let next = 0;
async function worker() {
  while (next < mine.length) {
    const p = mine[next++];
    try {
      const start = p.url.startsWith('http') ? p.url : 'https://' + p.url;
      let r = await get(start);
      if (!r && !/\/\/www\./.test(start)) r = await get(start.replace('//', '//www.'));
      if (!r) { out[p.id] = { err: 1 }; continue; }
      let hit = find(text(r.h));
      if (hit) hit.url = r.url;
      else if (/kitchen|food|menu|eat|dine/i.test(r.h)) {
        for (const u of links(r.h, r.url)) {
          const q = await get(u); if (!q) continue;
          hit = find(text(q.h)); if (hit) { hit.url = q.url; break; }
        }
      }
      out[p.id] = hit || {};
    } catch (e) { out[p.id] = { err: 2 }; }
    if (Object.keys(out).length % 25 === 0) fs.writeFileSync(`parts/k-${SH}.json`, JSON.stringify(out));
  }
}
await Promise.all(Array.from({ length: 8 }, worker));
fs.writeFileSync(`parts/k-${SH}.json`, JSON.stringify(out));
console.log(Object.keys(out).length, 'sites,', Object.values(out).filter(o => o.kh).length, 'with kitchen hours');
