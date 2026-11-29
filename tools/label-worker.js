/*
  FatRaisin label reader - a tiny Cloudflare Worker of its own (separate from the main helper).

  It reads a photo of a wine/beer/cider/spirit label with Cloudflare's free AI vision model (Workers AI,
  Meta Llama 3.2 Vision) and sends back the name, producer, vintage, type, grapes, region, alcohol and the
  description printed on the label. Nothing is stored.

  Set up (Cloudflare dashboard, about 5 minutes):
    1. Workers & Pages -> Create -> Create Worker -> name it e.g. fatraisin-labels -> Deploy.
    2. Edit code -> replace everything with this file -> Deploy.
    3. Settings -> Bindings -> Add -> Workers AI -> Variable name: AI -> Save.
    4. Settings -> Variables and Secrets -> Add -> Type: Text, Name: ALLOWED_ORIGIN,
       Value: https://algeorge444-web.github.io  (so only FatRaisin can use it).
  Free: 10,000 "neurons" a day, roughly 400 label photos. Using it accepts Meta's Llama 3.2 licence and
  acceptable use policy (this Worker sends the one-time "agree" for you on first use).
*/
export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGIN || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean);
    const originOk = !allowed.length || allowed.includes(origin);
    const cors = { 'Access-Control-Allow-Origin': originOk && origin ? origin : (allowed[0] || '*'), 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    const reply = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
    if (allowed.length && !originOk) return reply({ error: 'This label reader only answers the FatRaisin app.' }, 403);
    const url = new URL(req.url);
    try {
      if (url.pathname === '/ping') return reply({ ok: true, labels: !!env.AI, locked: allowed.length > 0 });
      if (url.pathname === '/readlabel') {
        if (req.method !== 'POST') return reply({ error: 'Send the photo with POST.' }, 405);
        if (!env.AI) return reply({ error: 'nolabelai' }, 400);
        const body = await req.json().catch(() => ({}));
        return reply(await readLabelAI(String(body.image || ''), env, !!body.debug));
      }
      return reply({ error: 'Unknown request' }, 404);
    } catch (e) { return reply({ error: String((e && e.message) || e) }, 502); }
  }
};

/* ---------- reading a wine label photo (Workers AI vision, free daily allowance) ---------- */
const LABEL_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
const LABEL_PROMPT = `You read wine, beer, cider and spirit labels. Look only at the text printed on this label.
Reply with ONE JSON object and nothing else, using these keys (leave a key as "" when the label doesn't show it; never guess):
{"producer":"the winery/brewery/distillery name","name":"the wine's own name or cuvee, without the producer, vintage or grape unless that IS the name",
"vintage":"4-digit year or \"\"","type":"red|white|rose|sparkling|dessert|beer|cider|spirit|other","grapes":"grape varieties, comma separated",
"region":"region or appellation","country":"country","abv":"alcohol % as a number like 13.5","description":"the tasting or story text printed on the label, copied word for word (back labels usually have it), at most 600 characters"}`;
async function readLabelAI(image, env, debug) {
  if (!/^data:image\/(jpeg|png|webp);base64,/.test(image) || image.length > 2800000) return { error: 'Send a JPEG photo under 2 MB.' };
  /* Cloudflare has changed how this model takes a picture more than once, so try the known ways in turn */
  const b64 = image.slice(image.indexOf(',') + 1);
  let bytes = null; const getBytes = () => bytes || (bytes = Array.from(Uint8Array.from(atob(b64), c => c.charCodeAt(0))));
  const ways = [
    () => ({ messages: [{ role: 'user', content: [{ type: 'text', text: LABEL_PROMPT }, { type: 'image_url', image_url: { url: image } }] }], max_tokens: 700, temperature: 0 }),
    () => ({ messages: [{ role: 'user', content: LABEL_PROMPT }], image: getBytes(), max_tokens: 700, temperature: 0 }),
    () => ({ prompt: LABEL_PROMPT, image: getBytes(), max_tokens: 700, temperature: 0 }),
    () => ({ messages: [{ role: 'user', content: LABEL_PROMPT }], image: b64, max_tokens: 700, temperature: 0 })
  ];
  let r = null, errs = [], agreed = false, way = 0;
  for (let i = 0; i < ways.length && !r; i++) {
    try { r = await env.AI.run(LABEL_MODEL, ways[i]()); way = i + 1; }
    catch (e) {
      const m = String((e && e.message) || e);
      /* the first time, Meta's licence has to be accepted once for the account */
      if (!agreed && /agree|licen[cs]e|5016/i.test(m)) { agreed = true; await env.AI.run(LABEL_MODEL, { prompt: 'agree' }).catch(() => {}); i--; continue; }
      errs.push((i + 1) + ': ' + m.slice(0, 160));
    }
  }
  if (!r) throw new Error('The AI reader could not read the photo (' + errs.join(' | ') + ')');
  /* the model may answer with text holding JSON, or with the JSON already turned into an object */
  const resp = r && (r.response !== undefined ? r.response : r.result !== undefined ? r.result : r.description);
  let j = {}, text = '';
  if (resp && typeof resp === 'object') { j = resp; text = JSON.stringify(resp); }
  else {
    text = String(resp || '');
    const m = text.match(/\{[\s\S]*\}/);
    try { j = m ? JSON.parse(m[0]) : {}; } catch (e) { return { found: false, raw: text.slice(0, 400), _way: way }; }
  }
  const clean = v => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().replace(/^(n\/a|none|unknown|not shown|null)$/i, '');
  const out = {};
  for (const k of ['producer', 'name', 'vintage', 'type', 'grapes', 'region', 'country', 'abv', 'description']) out[k] = clean(j[k]);
  if (!/^(19[5-9]\d|20[0-4]\d)$/.test(out.vintage)) out.vintage = '';
  out.type = (out.type.toLowerCase().match(/red|white|rose|ros\u00e9|sparkling|dessert|beer|cider|spirit|other/) || [''])[0].replace('ros\u00e9', 'rose');
  const a = parseFloat(String(out.abv).replace(',', '.')); out.abv = a > 0 && a < 80 ? String(a) : '';
  out.description = out.description.slice(0, 600);
  out.found = !!(out.producer || out.name);
  if (debug) { out._way = way; out._raw = text.slice(0, 800); out._errs = errs; }
  return out;
}
