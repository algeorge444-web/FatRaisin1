// Checks that every place photo (WEB_PHOTOS) and logo (LOGOS) in place-media.js still loads.
// Writes tools/photo-linkcheck.json: {at, checked, broken:[{name,kind,url,why}], blocked:[...]}.
// "broken" = gone (404/410, no such site, not a picture) on two tries; "blocked" = the site refuses automated checks (401/403/429),
// which may still work in a phone's browser. Changes no place data. Runs on GitHub (photo-linkcheck.yml).
import fs from 'fs';
import vm from 'vm';

const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync('place-media.js', 'utf8'), ctx);
const M = ctx.window.FR_MEDIA;
const items = [];
for (const [name, u] of Object.entries(M.WEB_PHOTOS || {})) items.push({ name, kind: 'photo', url: u });
for (const [name, v] of Object.entries(M.LOGOS || {})) items.push({ name, kind: 'logo', url: Array.isArray(v) ? v[0] : v });
const ext = items.filter(x => /^https?:/i.test(x.url)); // our own img/... files are always there
const UA = 'Mozilla/5.0 (compatible; FatRaisin photo check; +https://algeorge444-web.github.io/FatRaisin1/)';

async function check(url) {
  for (const method of ['HEAD', 'GET']) {
    try {
      const ac = new AbortController(); const t = setTimeout(() => ac.abort(), 25000);
      const r = await fetch(url, { method, redirect: 'follow', signal: ac.signal, headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.5' } });
      clearTimeout(t);
      if (method === 'GET') try { await r.body?.cancel(); } catch (e) {}
      if (r.ok) {
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (ct && !ct.startsWith('image/') && !ct.includes('octet-stream') && !ct.includes('binary')) {
          if (method === 'HEAD') continue;
          return { ok: false, why: 'not a picture (' + ct.split(';')[0] + ')' };
        }
        return { ok: true };
      }
      if ([405, 501].includes(r.status) && method === 'HEAD') continue;
      if ([401, 403, 429].includes(r.status)) { if (method === 'HEAD') continue; return { blocked: true, why: 'HTTP ' + r.status }; }
      if (method === 'HEAD' && r.status >= 500) continue;
      return { ok: false, why: 'HTTP ' + r.status };
    } catch (e) {
      if (method === 'HEAD') continue;
      return { ok: false, why: String(e.cause?.code || e.name || e).slice(0, 60) };
    }
  }
  return { ok: false, why: 'no answer' };
}

async function run(list, conc = 24) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (i < list.length) { const x = list[i++]; out.push({ ...x, ...(await check(x.url)) }); }
  }));
  return out;
}

const first = await run(ext);
const bad1 = first.filter(x => !x.ok && !x.blocked);
console.log(ext.length, 'checked;', bad1.length, 'failed first time; trying those again in 2 minutes');
await new Promise(r => setTimeout(r, 120000));
const second = await run(bad1.map(({ name, kind, url }) => ({ name, kind, url })), 8);
const broken = second.filter(x => !x.ok && !x.blocked).map(({ name, kind, url, why }) => ({ name, kind, url, why }));
const blocked = first.concat(second).filter(x => x.blocked).map(({ name, kind, url, why }) => ({ name, kind, url, why }));
fs.writeFileSync('tools/photo-linkcheck.json', JSON.stringify({ at: new Date().toISOString(), checked: ext.length, broken, blocked }, null, 1));
console.log(broken.length, 'broken,', blocked.length, 'blocked');
