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
// "Mon–Thu 11am–9pm (kitchen closes at 8pm)", "Kitchen closes 1 hour before closing": kitchen = opening time to that close
const DN = { mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };
const DTOK = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?|\b(daily|every ?day|7 days)\b/gi;
function daysIn(line) {
  const s = line.toLowerCase().replace(/[–—]/g, '-').replace(/\b(to|thru|through)\b/g, '-'), out = new Set();
  if (/\b(daily|every ?day|7 days)\b/.test(s)) return [0, 1, 2, 3, 4, 5, 6];
  const toks = [...s.matchAll(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?|-|,|&|\band\b/g)].map(m => m[1] ? DN[m[1]] : m[0]);
  for (let k = 0; k < toks.length; k++) {
    if (typeof toks[k] !== 'number') continue;
    if (toks[k + 1] === '-' && typeof toks[k + 2] === 'number') { let a = toks[k]; out.add(a); while (a !== toks[k + 2]) { a = (a + 1) % 7; out.add(a); } k += 2; }
    else out.add(toks[k]);
  }
  return [...out];
}
const T_ = '(\\d{1,2}(?::\\d\\d)?\\s*(?:am|pm)?|noon|midnight)';
const KRANGE = new RegExp('kitchen[a-z ]{0,14}?:?\\s*(?:open\\s*)?' + T_ + '\\s*(?:-|–|—|to)\\s*' + T_, 'i');
const KCLOSE = /kitchen\s*(?:closes?|closing|stops? serving|open until|until|till|til|hours? end)\s*(?:at|@)?\s*(\d{1,2}(?::\d\d)?\s*(?:am|pm)?|noon|midnight)/i;
const KBEFORE = /kitchen\s*(?:closes?|closing|stops? serving)\s*(\d+|one|an?|half an?|30|thirty)\s*(hours?|hr|minutes?|min)\s*(?:before|prior)/i;
function tmin(t) {
  t = t.toLowerCase().trim(); if (t === 'noon') return 720; if (t === 'midnight') return 1440;
  const m = t.match(/^(\d{1,2})(?::(\d\d))?\s*(am|pm)?$/); if (!m) return null;
  let h = +m[1] % 12; if (m[3] === 'pm' || (!m[3] && h < 9)) h += 12; return h * 60 + (+m[2] || 0);
}
function closes(L, i) {
  const a = Math.max(0, i - 16), W = L.slice(a, i + 18);
  if (!W.some(l => KCLOSE.test(l) || KBEFORE.test(l) || KRANGE.test(l))) return null;
  const plain = W.map(l => l.replace(/\(?\s*kitchen[^)\n]*\)?/gi, ' ')).join('\n');
  const reg = lib.parseHoursText(plain);
  if (!reg.days || reg.notes.some(n => /No days were named/.test(n))) return null;
  const open = reg.days.filter(d => d.k === 'open').length; if (open < 2) return null;
  const close = [null, null, null, null, null, null, null], start = [null, null, null, null, null, null, null]; let off = null;
  W.forEach((l, j) => {
    const b = l.match(KBEFORE);
    if (b) { const n = /half/.test(b[1]) ? 0.5 : /^(one|an?)$/i.test(b[1]) ? 1 : +b[1]; off = /min/i.test(b[2]) ? n : n * 60; return; }
    const g = l.match(KRANGE), m = g ? null : l.match(KCLOSE); if (!g && !m) return;
    const t = tmin(g ? g[2] : m[1]); if (t == null) return;
    const s0 = g ? tmin(g[1]) : null;
    let ds = daysIn(l.replace(g ? KRANGE : KCLOSE, ' '));
    for (let k = 1; !ds.length && k <= 3 && j - k >= 0; k++) ds = daysIn(W[j - k]);
    if (!ds.length) ds = [0, 1, 2, 3, 4, 5, 6];
    ds.forEach(d => { close[d] = t; if (s0 != null) start[d] = s0; });
  });
  const known = close.filter(x => x != null).length;
  if (!off && known < 1) return null;
  const days = reg.days.map((d, k) => {
    if (d.k !== 'open') return { k: d.k, r: [] };
    const r = d.r[d.r.length - 1]; let st = d.r[0][0], e = close[k];
    if (start[k] != null) { st = start[k]; if (st < d.r[0][0] - 30) { st = st + 720 <= r[1] ? st + 720 : st; } }
    if (e != null) { while (e <= st) e += 720; if (e > r[1] + 30 || e - st < 60) return null; }
    else if (off) e = r[1] - off; else e = r[1];
    return { k: 'open', r: [[st, e]] };
  });
  if (days.some(d => d === null)) return null;
  return { kh: lib.hrsWeek(days), seg: W.join('\n').slice(0, 600), how: 'closes' };
}
function find(t) {
  const L = t.split('\n');
  for (let i = 0; i < L.length; i++) if ((KCLOSE.test(L[i]) || KBEFORE.test(L[i]) || KRANGE.test(L[i])) && L[i].length < 200) { const c = closes(L, i); if (c) return c; }
  for (let i = 0; i < L.length; i++) {
    if (!lib.KIT_RX.test(L[i]) || L[i].length > 160 || KCLOSE.test(L[i]) || KBEFORE.test(L[i])) continue;
    if (/kitchen\s*(closes?|closing|stops?)/i.test(L[i]) || KRANGE.test(L[i])) continue;
    // a heading: only kitchen/food words left, e.g. "Kitchen Hours", "Food served:", "KITCHEN"; not "Taproom & Kitchen Hours"
    if (!/\d|noon/.test(L[i])) { const left = L[i].replace(lib.KIT_RX, ' ').replace(/\b(hours?|menu|service|served|is|are|the|our|times?|open|daily)\b|[^a-z]/gi, ' ').trim(); if (left) continue; }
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
