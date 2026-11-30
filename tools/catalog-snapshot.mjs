// Builds catalog-snapshot.js: a copy of the shared wine catalogue (Firestore `catalog`, public read) that the app
// loads in one go instead of paging through the database 100 entries at a time (slow and unreliable on iPhones).
// Only wines are kept (same check as catIsWine() in index.html); the ids of non-wines are listed so the owner's
// clean-up button can delete them without re-reading everything. Run on GitHub daily (catalog-snapshot.yml).
import fs from 'node:fs';
const html = fs.readFileSync('index.html', 'utf8');
const key = (html.match(/AIza[0-9A-Za-z_-]{35}/) || [])[0];
const proj = (html.match(/projectId["']?\s*:\s*["']([^"']+)/) || [, 'fatraisin-a163e'])[1];
const i = html.indexOf('/* the catalogue shows wines only'), j = html.indexOf('function catListInner(){');
const catIsWine = new Function(html.slice(i, j) + '\nreturn catIsWine;')();
const val = v => v == null ? null : 'stringValue' in v ? v.stringValue : 'integerValue' in v ? +v.integerValue : 'doubleValue' in v ? v.doubleValue : 'timestampValue' in v ? v.timestampValue : 'booleanValue' in v ? v.booleanValue : null;
let docs = [], tok = '';
const FROM = process.argv[2];   // optional: a saved copy (JSON list of entries) instead of reading Firestore
if (FROM) docs = JSON.parse(fs.readFileSync(FROM, 'utf8')).map(c => ({ name: 'x/' + c._id, plain: c }));
else do {
  const u = `https://firestore.googleapis.com/v1/projects/${proj}/databases/(default)/documents/catalog?pageSize=1000&mask.fieldPaths=name&mask.fieldPaths=producer&mask.fieldPaths=vintage&mask.fieldPaths=type&mask.fieldPaths=grapes&mask.fieldPaths=region&mask.fieldPaths=abv&mask.fieldPaths=img&mask.fieldPaths=link&mask.fieldPaths=desc&mask.fieldPaths=barcode&mask.fieldPaths=count&mask.fieldPaths=updated&key=${key}` + (tok ? '&pageToken=' + tok : '');
  const r = await fetch(u); if (!r.ok) throw new Error('Firestore answered ' + r.status);
  const j2 = await r.json(); docs = docs.concat(j2.documents || []); tok = j2.nextPageToken || '';
} while (tok);
const wines = [], bad = [];
for (const d of docs) {
  const c = { _id: d.name.split('/').pop() };
  if (d.plain) { for (const k of ['name','producer','vintage','type','grapes','region','abv','img','link','desc','barcode','count','updated']) if (d.plain[k] != null && d.plain[k] !== '') c[k] = d.plain[k]; }
  for (const [k, v] of Object.entries(d.fields || {})) { const x = val(v); if (x !== null && x !== '') c[k] = x; }
  if (c.desc) c.desc = String(c.desc).slice(0, 1500);
  if (catIsWine(c)) wines.push(c); else bad.push(c._id);
}
wines.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
const at = new Date().toISOString();
fs.writeFileSync('catalog-snapshot.js', 'window.FR_CAT=' + JSON.stringify({ at, w: wines, x: bad }) + ';\n');
console.log(docs.length + ' entries: ' + wines.length + ' wines, ' + bad.length + ' not wines');
