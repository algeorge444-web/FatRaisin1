// Reads the wine details from one LCBO product page (HTML). Used by tools/lcbo-details.mjs.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', eacute: 'é', egrave: 'è', ccedil: 'ç', ndash: '–', mdash: '—', hellip: '…' };
function unent(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
}
export function parseLcbo(html) {
  const t = unent(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi, '').replace(/<[^>]+>/g, '\n'));
  const L = t.split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const i0 = L.findIndex(x => /^[A-Z]+#:$/.test(x));
  if (i0 < 1) return null;
  const o = {};
  const g = L.lastIndexOf('Skip to the beginning of the images gallery', i0);
  if (g < 0 || i0 - g > 15) return null;
  o.n = L[g + 1] || '';
  const seg = L.slice(g + 2, i0), ri = seg.indexOf('Regular Price');
  const ps = (ri >= 0 ? seg.slice(ri) : seg).find(x => /^\$[\d,]+\.\d\d$/.test(x));
  if (ps) o.p = +ps.slice(1).replace(/,/g, '');
  const sz = L.slice(i0 + 2, i0 + 4).find(x => /\b(ml|l)\b/i.test(x)); if (sz) o.sz = sz;
  const after = (key, from) => { const i = L.indexOf(key, from || i0); return i > 0 ? L[i + 1] || '' : ''; };
  const pd = L.indexOf('Product Details', i0);
  if (pd > 0) { const d = L[pd + 1] || ''; if (d.length > 25 && !/^(Read More|VQA|Made In|Taste Profile)/.test(d)) o.d = d; }
  const md = L.indexOf('More Details', i0);
  const fl = after('Flavours', pd); if (fl && !/^(Sweetness|Body)$/.test(fl)) o.f = fl;
  if (md > 0) {
    const get = k => { const i = L.indexOf(k, md); return i > 0 && i < md + 40 ? L[i + 1] || '' : ''; };
    const a = /([\d.]+)\s*%/.exec(get('Alcohol/Vol')); if (a) o.a = +a[1];
    o.r = get('Made In'); o.ap = get('Appellation'); o.b = get('By'); o.s = get('Sugar Content');
    o.st = get('Style'); o.v = get('Varietal'); o.c = get('Colour') || get('Color');
    for (const k of Object.keys(o)) if (o[k] === '' || o[k] === undefined) delete o[k];
    for (const k of ['r', 'ap', 'b', 's', 'st', 'v', 'c']) if (o[k] && /^(Alcohol\/Vol|Made In|Appellation|By|Sugar Content|Style|Varietal|Product Details|Read More)$/.test(o[k])) delete o[k];
  }
  const cat = L.slice(Math.max(0, i0 - 12), i0 - 2).find(x => /^(Red|White|Rosé|Sparkling|Dessert|Fortified|Icewine|White Icewine|Red Icewine|Champagne|Orange|Port|Sherry)( Wine)?s?$/i.test(x));
  if (cat) o.k = cat;
  return o.n ? o : null;
}
