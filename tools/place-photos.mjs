// Puts the stamp photos the owner chose ("Use for this place" in Owner tools > Stamp photos) into the app for everyone.
// The owner's choice is saved in Firestore as shared/photo_<place id> {pid, name, img (JPEG data), at}. This copies each
// one to img/places/<place id>.jpg and points WEB_PHOTOS in place-media.js at it; a choice the owner took back is removed.
// Seasonal hours (seaJson: [{n, f:'MM-DD', t:'MM-DD', hr}]) go to FR_MEDIA.SEA[name].
// Kitchen hours (kh: 7 lines) go to FR_MEDIA.KITCHEN[name].
// Also copies opening hours the owner saved with Owner tools > Opening hours (shared/hours_<place id> {pid, name, hr: 7 lines})
// into FR_MEDIA.HOURS, so they're part of the app's own data.
// Runs on GitHub every few hours (.github/workflows/place-photos.yml). Bumps the data version when anything changed.
import fs from 'node:fs';
const html = fs.readFileSync('index.html', 'utf8');
const key = (html.match(/AIza[0-9A-Za-z_-]{35}/) || [])[0];
let docs = [], tok = '';
do {
  const u = `https://firestore.googleapis.com/v1/projects/fatraisin-a163e/databases/(default)/documents/shared?pageSize=100&mask.fieldPaths=pid&mask.fieldPaths=name&mask.fieldPaths=img&mask.fieldPaths=at&mask.fieldPaths=hr&mask.fieldPaths=holJson&mask.fieldPaths=seaJson&mask.fieldPaths=kh&key=${key}` + (tok ? '&pageToken=' + tok : '');
  const r = await fetch(u); if (!r.ok) throw new Error('Firestore answered ' + r.status);
  const j = await r.json(); docs = docs.concat(j.documents || []); tok = j.nextPageToken || '';
} while (tok);
const want = {}, hrs = {}, hols = {}, seas = {}, kits = {};
const HL = /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day: .{1,80}$/;
for (const d of docs) {
  const id = d.name.split('/').pop();
  if (/^hours_/.test(id)) {
    const f = d.fields || {}, name = f.name && f.name.stringValue, vals = ((f.hr && f.hr.arrayValue && f.hr.arrayValue.values) || []).map(v => v.stringValue);
    if (name && vals.length === 7 && vals.every(v => HL.test(v || ''))) hrs[name] = vals;
    // kitchen hours: only when the owner's doc has the kh field (empty = the owner removed them)
    if (name && f.kh) { const kv = ((f.kh.arrayValue && f.kh.arrayValue.values) || []).map(v => v.stringValue); kits[name] = kv.length === 7 && kv.every(v => HL.test(v || '')) ? kv : []; }
    try {
      const hj = f.holJson && JSON.parse(f.holJson.stringValue), ok = {};
      for (const [k, v] of Object.entries(hj || {})) if (/^([a-z0-9]{2,12}|\d{4}-\d\d-\d\d)$/.test(k) && typeof v === 'string' && v.length <= 60) ok[k] = v;
      if (name && Object.keys(ok).length) hols[name] = ok;
    } catch (e) {}
    try {
      const sj = f.seaJson && f.seaJson.stringValue ? JSON.parse(f.seaJson.stringValue) : [];
      const ok = (Array.isArray(sj) ? sj : []).slice(0, 3).filter(e => e && typeof e.n === 'string' && e.n.length <= 30 && /^\d\d-\d\d$/.test(e.f || '') && /^\d\d-\d\d$/.test(e.t || '') && Array.isArray(e.hr) && e.hr.length === 7 && e.hr.every(v => HL.test(v || '')))
        .map(e => ({ n: e.n, f: e.f, t: e.t, hr: e.hr }));
      if (name) seas[name] = ok;
    } catch (e) {}
    continue;
  }
  if (!/^photo_/.test(id)) continue;
  const f = d.fields || {}, pid = f.pid && f.pid.stringValue, name = f.name && f.name.stringValue, img = f.img && f.img.stringValue;
  if (!pid || !name || !/^data:image\/jpeg;base64,/.test(img || '') || !/^[A-Za-z0-9_-]{2,40}$/.test(pid)) continue;
  want[pid] = { name, img };
}
const media = fs.readFileSync('place-media.js', 'utf8');
const pre = media.slice(0, media.indexOf('window.FR_MEDIA=') + 'window.FR_MEDIA='.length);
const M = JSON.parse(media.slice(pre.length).replace(/;\s*$/, ''));
const lists = fs.readFileSync('place-lists.js', 'utf8');
const lpre = lists.slice(0, lists.indexOf('.lists={') + '.lists='.length);
const L = JSON.parse(lists.slice(lpre.length).replace(/;\s*$/, ''));
let changed = 0;
for (const [pid, w] of Object.entries(want)) {
  const file = `img/places/${pid}.jpg`, buf = Buffer.from(w.img.split(',')[1], 'base64');
  const old = fs.existsSync(file) ? fs.readFileSync(file) : null;
  if (!old || !old.equals(buf)) { fs.writeFileSync(file, buf); changed++; }
  if (M.WEB_PHOTOS[w.name] !== file + '?v=' + buf.length) { M.WEB_PHOTOS[w.name] = file + '?v=' + buf.length; changed++; }
  const i = (L.PHOTO_REMOVED || []).indexOf(w.name); if (i > -1) { L.PHOTO_REMOVED.splice(i, 1); changed++; }
}
for (const [name, hr] of Object.entries(hrs)) {
  M.HOURS = M.HOURS || {};
  if (JSON.stringify(M.HOURS[name]) !== JSON.stringify(hr)) { M.HOURS[name] = hr; changed++; }
}
for (const [name, h] of Object.entries(hols)) {
  M.HOL = M.HOL || {};
  if (JSON.stringify(M.HOL[name]) !== JSON.stringify(h)) { M.HOL[name] = h; changed++; }
}
for (const [name, L] of Object.entries(seas)) {
  M.SEA = M.SEA || {};
  if (!L.length) { if (M.SEA[name]) { delete M.SEA[name]; changed++; } continue; }
  if (JSON.stringify(M.SEA[name]) !== JSON.stringify(L)) { M.SEA[name] = L; changed++; }
}
for (const [name, k] of Object.entries(kits)) {
  M.KITCHEN = M.KITCHEN || {};
  if (!k.length) { if (M.KITCHEN[name]) { delete M.KITCHEN[name]; changed++; } continue; }
  if (JSON.stringify(M.KITCHEN[name]) !== JSON.stringify(k)) { M.KITCHEN[name] = k; changed++; }
}
/* choices the owner took back */
for (const [name, url] of Object.entries(M.WEB_PHOTOS)) {
  const m = String(url).match(/^img\/places\/([^.?]+)\.jpg/); if (!m || want[m[1]]) continue;
  delete M.WEB_PHOTOS[name]; try { fs.unlinkSync(`img/places/${m[1]}.jpg`); } catch (e) {} changed++;
}
if (changed) {
  L.SEED_VERSION = (L.SEED_VERSION || 0) + 1;
  fs.writeFileSync('place-media.js', pre + JSON.stringify(M) + ';\n');
  const head = lists.split('\n')[0];
  fs.writeFileSync('place-lists.js', head + '\n(window.FR_DATA=window.FR_DATA||{}).lists={\n' + Object.keys(L).map(k => JSON.stringify(k) + ':' + JSON.stringify(L[k])).join(',\n') + '\n};\n');
  fs.writeFileSync('data-version.js', fs.readFileSync('data-version.js', 'utf8').replace(/FR_DV=\d+/, 'FR_DV=' + L.SEED_VERSION));
}
console.log(Object.keys(want).length + ' chosen photos, ' + Object.keys(hrs).length + ' owner hours; ' + (changed ? 'updated (data version ' + L.SEED_VERSION + ')' : 'nothing new'));
