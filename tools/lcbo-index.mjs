// Builds lcbo-wines.js: LCBO product pages (name words + item number) from LCBO's public sitemap,
// so the cellar can offer the LCBO bottle picture for a wine. Free; runs weekly on GitHub (lcbo-index.yml).
// The picture itself loads from lcbo.com by item number: /content/dam/lcbo/products/a/b/c/d/abcdef.jpg.thumb.1280.1280.jpeg
// Usage: node tools/lcbo-index.mjs [saved-sitemap.xml]
import fs from 'node:fs';

const SRC = 'https://www.lcbo.com/media/sitemap/sitemap_en.xml';
let xml;
if (process.argv[2]) xml = fs.readFileSync(process.argv[2], 'utf8');
else {
  const r = await fetch(SRC, { headers: { 'User-Agent': 'Mozilla/5.0 (FatRaisin wine index; +https://algeorge444-web.github.io/FatRaisin1/)' } });
  if (!r.ok) throw new Error('LCBO sitemap answered ' + r.status);
  xml = await r.text();
}
const locs = [...xml.matchAll(/<loc>https:\/\/www\.lcbo\.com\/en\/([a-z0-9-]+-\d{3,7})<\/loc>/g)].map(m => m[1]);
// not wine: beer, spirits, coolers, cider, gift sets and accessories
const NOT = /\b(beer|lager|ale|ipa|stout|porter|pilsner|pils|radler|seltzer|cooler|vodka|whisky|whiskey|bourbon|scotch|rye|gin|rum|tequila|mezcal|brandy|cognac|armagnac|liqueur|schnapps|soju|sake|cider|mead|hard|cocktail|caesar|spritz-can|bitters|glass|glasses|decanter|opener|corkscrew|gift-card|gift-set|tumbler|shaker|mixer|tonic|soda|water|calvados|grappa|absinthe|ouzo|baijiu|shochu|amaro|aperitivo|vermouth-can|can|cans|pack|x-355|355|473)\b/;
// products already read by lcbo-details that turned out not to be wine (beer, cans, spirits) are left out
let notWine = new Set();
try {
  const zlib = await import('node:zlib');
  const c = JSON.parse(zlib.gunzipSync(fs.readFileSync('tools/lcbo/details.json.gz')));
  for (const [sku, o] of Object.entries(c)) if (o && !o.x && !((o.k || o.v) && !/\bcan\b/i.test(o.sz || ''))) notWine.add(sku);
} catch (e) {}
const seen = new Set(), out = [];
for (const slug of locs) {
  if (seen.has(slug)) continue; seen.add(slug);
  const words = slug.replace(/-\d+$/, '').split('-');
  if (words.some(w => NOT.test(w))) continue;
  if (notWine.has(/-(\d+)$/.exec(slug)[1])) continue;
  out.push(slug);
}
if (out.length < 3000) throw new Error('Only ' + out.length + ' LCBO wines found; not saving');
const at = new Date().toISOString().slice(0, 10);
fs.writeFileSync('lcbo-wines.js', '/* LCBO product pages (wine), from lcbo.com\'s public sitemap; built ' + at + ' by tools/lcbo-index.mjs */\nwindow.FR_LCBO={at:"' + at + '",p:"' + out.join(' ') + '"};\n');
console.log('lcbo-wines.js:', out.length, 'wines of', locs.length, 'product pages');
