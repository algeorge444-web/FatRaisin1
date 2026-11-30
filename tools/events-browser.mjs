// Second, free pass of the weekly event search: opens the websites that the plain search found no events on in a
// real browser on GitHub (many sites only show their calendar once the page has run), reads the event details they
// publish (schema.org Event data) on the home and events pages, and on ticket pages (Eventbrite, Tock, Showpass...)
// linked from them. Output parts/e-<shard>.json {place id: [event...]}; joined into tools/events-browser.json,
// which tools/crawl-events.mjs adds to the weekly events. No search service is used.
import fs from 'node:fs'; import vm from 'node:vm';
import { chromium } from 'playwright';
import { ldEvents, TICKET_SITES } from './helper-lib.mjs';
const SH = +(process.env.SHARD || 0), N = +(process.env.SHARDS || 1);
const ctxv = { window: {} }; vm.createContext(ctxv);
for (const f of ['places-ca.js', 'places-us.js', 'events-data.js']) vm.runInContext(fs.readFileSync(f, 'utf8'), ctxv);
const D = ctxv.window.FR_DATA, have = new Set((ctxv.window.FR_EVENTS || []).map(e => e[1]));
const ALL = [...D.US, ...D.CA].filter(r => r[4] && !/instagram\.com|facebook\.com/i.test(r[4]) && !have.has(r[10])).map(r => ({ id: r[10], w: /^https?:/i.test(r[4]) ? r[4] : 'https://' + r[4] }));
const LIST = ALL.filter((_, i) => i % N === SH);
const today = new Date().toISOString().slice(0, 10);
const browser = await chromium.launch();
const ctx = await browser.newContext({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', locale: 'en-US' });
await ctx.route('**/*', r => /^(image|media|font)$/.test(r.request().resourceType()) ? r.abort() : r.continue());
async function html(page, url) {
  try { await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 }); await page.waitForTimeout(3500); return await page.content(); } catch (e) { return ''; }
}
async function one(p) {
  const page = await ctx.newPage(); const evs = [], seen = new Set();
  const add = e => { if (!e || !e.title || !e.start || String(e.start).slice(0, 10) < today) return; const k = e.title.toLowerCase() + '|' + String(e.start).slice(0, 10); if (seen.has(k)) return; seen.add(k); evs.push(e); };
  try {
    const home = await html(page, p.w); if (!home) return [];
    let origin; try { origin = new URL(page.url()).origin; } catch (e) { return []; }
    ldEvents(home, origin).forEach(add);
    const links = await page.evaluate(() => [...document.querySelectorAll('a[href]')].map(a => a.href)).catch(() => []);
    const evPages = [...new Set(links.filter(u => u.startsWith(origin) && /\/(events?|calendar|whats-?on|what-s-on|happenings|upcoming|concerts?|live-music|music)(\/|$|\?)/i.test(u)).map(u => u.split('#')[0]))].slice(0, 2);
    const tix = new Set((home.match(TICKET_SITES) || []));
    for (const u of evPages) {
      const h = await html(page, u); if (!h) continue;
      ldEvents(h, u).forEach(add); (h.match(TICKET_SITES) || []).forEach(t => tix.add(t));
    }
    for (const t of [...tix].slice(0, 4)) {
      const h = await html(page, t.replace(/&amp;/g, '&')); if (!h) continue;
      ldEvents(h, t).forEach(e => { if (!e.tickets) e.tickets = t; if (!e.url) e.url = t; add(e); });
    }
  } catch (e) {} finally { await page.close().catch(() => {}); }
  return evs.slice(0, 25);
}
const out = {}; let i = 0;
async function worker() { while (i < LIST.length) { const p = LIST[i++]; const e = await Promise.race([one(p), new Promise(r => setTimeout(() => r([]), 90000))]); if (e.length) out[p.id] = e; } }
await Promise.all(Array.from({ length: 5 }, worker));
await browser.close();
fs.mkdirSync('parts', { recursive: true });
fs.writeFileSync('parts/e-' + SH + '.json', JSON.stringify(out));
console.log(LIST.length + ' websites opened; events found at ' + Object.keys(out).length + ' places (' + Object.values(out).reduce((a, b) => a + b.length, 0) + ' events)');
