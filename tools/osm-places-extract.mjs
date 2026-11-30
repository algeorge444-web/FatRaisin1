/* Turns OpenStreetMap drinks places exported by osmium (GeoJSON sequence) into a small list used to check
   that app places are pinned in the right spot: rows of [name, lat, lon, website, street address, city, postcode, instagram handle].
   Usage: node tools/osm-places-extract.mjs out.json in1.geojsonseq [in2.geojsonseq ...] */
import fs from 'fs'; import readline from 'readline';
const [out, ...ins] = process.argv.slice(2);
const rows = []; const seen = new Set(); let bad = 0;
function centre(g) {
  let n = 0, x = 0, y = 0;
  (function walk(c) { if (typeof c[0] === 'number') { x += c[0]; y += c[1]; n++; } else c.forEach(walk); })(g.coordinates);
  return n ? [y / n, x / n] : null;
}
for (const f of ins) {
  if (!fs.existsSync(f)) continue;
  const rl = readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity });
  for await (let line of rl) {
    line = line.replace(/^\x1e/, '').trim(); if (!line) continue;
    let ft, c; try { ft = JSON.parse(line); } catch (e) { bad++; continue; }
    const t = ft.properties || {}; const name = t.name || t.brand; if (!name || !ft.geometry) continue;
    try { c = centre(ft.geometry); } catch (e) { bad++; continue; } if (!c) continue;
    const key = name + '|' + c[0].toFixed(3) + '|' + c[1].toFixed(3); if (seen.has(key)) continue; seen.add(key);
    const web = (t.website || t['contact:website'] || t.url || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/.*$/, '').toLowerCase();
    const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
    const igRaw = t['contact:instagram'] || t.instagram || '';
    const ig = (String(igRaw).match(/instagram\.com\/([A-Za-z0-9_.]{2,30})/i) || String(igRaw).match(/^@?([A-Za-z0-9_.]{2,30})$/) || [])[1] || '';
    rows.push([name, +c[0].toFixed(5), +c[1].toFixed(5), web, street, t['addr:city'] || '', t['addr:postcode'] || '', ig.toLowerCase()]);
  }
}
fs.writeFileSync(out, JSON.stringify(rows));
console.log(rows.length + ' places written to ' + out + (bad ? ' (' + bad + ' unreadable lines skipped)' : ''));
