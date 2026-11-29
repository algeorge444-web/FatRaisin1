// Reads the street address a place prints on its own website, so moved places can be spotted.
// Runs on GitHub (normal internet). Changes no place data.
// Input: tools/addr-list.json  [{id, url}]
// Output: tools/addr-result.json  {id: {st, final, pc:[[postal code, text around it]], ld:[address from the page's data], geo:[[lat,lng]]}}
//   It opens the home page plus up to 3 pages that look like contact / visit / location pages.
import fs from 'node:fs';

const ALL = JSON.parse(fs.readFileSync('tools/addr-list.json', 'utf8'));
const FROM = +(process.env.FROM || 0), TO = +(process.env.TO || ALL.length);
const LIST = ALL.slice(FROM, TO);
const OUTFILE = process.env.OUT || 'tools/addr-result.json';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const withScheme = u => (/^https?:\/\//i.test(u) ? u : 'https://' + u);
const SUB = /(contact|visit|location|find-?us|directions|hours|tasting|taproom|about|plan-?your|getting-?here|map|nous-joindre|contactez)/i;
// US: "ST 12345"  Canada: "A1A 1A1"
const PC = /\b(A[LKZR]|C[AOT]|D[EC]|FL|GA|HI|I[DLNA]|K[SY]|LA|M[EDAINSOT]|N[EVHJMYCD]|O[HKR]|PA|RI|S[CD]|T[NX]|UT|V[TA]|W[AVIY]|AB|BC|MB|NB|NL|NS|NT|NU|ON|PE|QC|SK|YT|Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|Ontario|Quebec|Québec|British Columbia|Alberta|Manitoba|Saskatchewan|Nova Scotia|New Brunswick|Newfoundland)\.?,?\s+(\d{5})(?:-\d{4})?\b|\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])[ -]?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/g;

async function fetchPage(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept': 'text/html,*/*', 'Accept-Language': 'en-US,en' }, redirect: 'follow', signal: ctl.signal });
    let html = '';
    if (r.body) {
      const rd = r.body.getReader(); const dec = new TextDecoder();
      while (html.length < 600000) { const { done, value } = await rd.read(); if (done) break; html += dec.decode(value, { stream: true }); }
      try { await rd.cancel(); } catch (e) {}
    }
    return { st: r.status, final: r.url, html };
  } catch (e) { return null; } finally { clearTimeout(t); }
}

function harvest(html, acc) {
  // addresses in the page's own data (schema.org)
  for (const m of html.matchAll(/"streetAddress"\s*:\s*"([^"]{3,120})"[\s\S]{0,400}?"postalCode"\s*:\s*"([^"]{3,12})"/g)) acc.ld.add(m[1] + ' | ' + m[2]);
  for (const m of html.matchAll(/"postalCode"\s*:\s*"([^"]{3,12})"[\s\S]{0,400}?"streetAddress"\s*:\s*"([^"]{3,120})"/g)) acc.ld.add(m[2] + ' | ' + m[1]);
  // map pins in embedded / linked maps
  for (const m of html.matchAll(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/g)) acc.geo.add((+m[1]).toFixed(4) + ',' + (+m[2]).toFixed(4));
  for (const m of html.matchAll(/[?&](?:q|ll|center|daddr|destination)=(-?\d{1,2}\.\d{3,})(?:,|%2C)\s*(-?\d{1,3}\.\d{3,})/g)) acc.geo.add((+m[1]).toFixed(4) + ',' + (+m[2]).toFixed(4));
  for (const m of html.matchAll(/maps(?:\.google\.[a-z.]+|\.apple\.com)\/[^"' ]*?[?&](?:q|daddr|address)=([^"'&]{6,160})/g)) { try { acc.mapq.add(decodeURIComponent(m[1].replace(/\+/g, ' ')).slice(0, 140)); } catch (e) {} }
  const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ').replace(/<br\s*\/?>/gi, ', ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&rsquo;/g, "'").replace(/\s+/g, ' ');
  for (const m of text.matchAll(PC)) {
    const code = m[2] || (m[3] + ' ' + m[4]);
    if (acc.pc.has(code) || acc.pc.size >= 12) continue;
    acc.pc.set(code, text.slice(Math.max(0, m.index - 110), m.index + m[0].length).trim());
  }
}

async function crawl(p) {
  const home = await fetchPage(withScheme(p.url)) || await fetchPage(withScheme(p.url).replace(/^https:/, 'http:'));
  if (!home) return { st: 0 };
  const acc = { pc: new Map(), ld: new Set(), geo: new Set(), mapq: new Set() };
  harvest(home.html, acc);
  if (home.st < 400) {
    let base; try { base = new URL(home.final); } catch (e) { base = null; }
    if (base) {
      const links = [];
      for (const m of home.html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
        let u; try { u = new URL(m[1], base); } catch (e) { continue; }
        if (u.host.replace(/^www\./, '') !== base.host.replace(/^www\./, '')) continue;
        if (!SUB.test(u.pathname + ' ' + m[2].replace(/<[^>]+>/g, ''))) continue;
        if (/\.(jpe?g|png|pdf|gif|webp|svg)$/i.test(u.pathname)) continue;
        const k = u.origin + u.pathname; if (k === base.origin + base.pathname || links.includes(k)) continue;
        links.push(k); if (links.length >= 3) break;
      }
      for (const l of links) { const pg = await fetchPage(l); if (pg && pg.st < 400) harvest(pg.html, acc); }
    }
  }
  return { st: home.st, final: home.final, pc: [...acc.pc], ld: [...acc.ld].slice(0, 6), geo: [...acc.geo].slice(0, 6), mapq: [...acc.mapq].slice(0, 4) };
}

const out = {};
let i = 0;
async function worker() { while (i < LIST.length) { const p = LIST[i++]; try { out[p.id] = await crawl(p); } catch (e) { out[p.id] = { st: 0 }; } } }
await Promise.all(Array.from({ length: 24 }, worker));
fs.writeFileSync(OUTFILE, JSON.stringify(out));
