# Finds place photos (and logos) in saved copies of places' websites on the Internet Archive (web.archive.org),
# for places whose live site has no usable picture or blocks automated checks. Runs on GitHub.
# MODE=find (default): input tools/archive-media-list.json [{id,name,url,logo:0/1}] -> parts/m-<shard>.json
#   {id:{ts, p:[[image url, small preview data-URI, w, h]], l:[image url, preview, w, h]}}  (previews are checked by eye)
# MODE=save: input tools/archive-media-pick.json [{id, ts, u, kind:'p'|'l'}] -> img/archive/<id>.jpg (NOT img/places: place-photos.mjs deletes img/places files the owner didn't choose), img/logos/<id>.png
import json, io, os, re, sys, time, base64, html, urllib.request, urllib.parse
from PIL import Image, ImageStat

UA = 'FatRaisin place photos (github.com/algeorge444-web/FatRaisin1)'
SH, N = int(os.environ.get('SHARD', 0)), int(os.environ.get('SHARDS', 1))
MODE = os.environ.get('MODE', 'find')
BAD = re.compile(r'(favicon|sprite|placeholder|blank|spacer|pixel|badge|button|loader|spinner|avatar|emoji|signature|qr|seal|award|medal|'
                 r'untappd|facebook|fbcdn|instagram|twitter|google|yelp|tripadvisor|payment|visa|mastercard|paypal|age-?gate|icon|arrow|'
                 r'map|gravatar|wp\.com/i/|evbstatic|\.svg|\.gif|\.ico|data:)', re.I)

def get(url, tries=3, binary=False):
    for t in range(tries):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': UA}), timeout=45)
            d = r.read(12_000_000)
            return d if binary else d.decode('utf-8', 'replace')
        except urllib.error.HTTPError as e:
            if e.code in (429,) or e.code >= 500: time.sleep(8 * (t + 1)); continue
            return None
        except Exception:
            time.sleep(5 * (t + 1))
    return None

def snapshot(url):
    host = urllib.parse.urlparse(url if url.startswith('http') else 'https://' + url).hostname or ''
    host = re.sub(r'^www\.', '', host)
    for frm in ('2022', ''):
        q = (f'https://web.archive.org/cdx/search/cdx?url={urllib.parse.quote(host + "/")}&output=json&fl=timestamp,original'
             f'&filter=statuscode:200&filter=mimetype:text/html&limit=-3' + (f'&from={frm}' if frm else ''))
        t = get(q)
        try: rows = json.loads(t)[1:] if t else []
        except Exception: rows = []
        if rows: return rows[-1]
        time.sleep(1)
    return None

def cands(h, base):
    seen, photos, logos = set(), [], []
    def add(u, score, logo=False):
        u = html.unescape(u.strip().strip('\'"'))
        if not u or u.startswith('data:'): return
        u = re.sub(r'^https?://web\.archive\.org/web/\d+(im_|id_)?/', '', u)
        u = urllib.parse.urljoin(base, u)
        if not u.startswith('http') or u in seen: return
        seen.add(u)
        if logo or re.search(r'logo', u, re.I): logos.append((score, u)); return
        if BAD.search(u): return
        photos.append((score, u))
    for m in re.finditer(r'<meta[^>]+(?:property|name)=["\'](?:og:image|twitter:image)(?::src)?["\'][^>]*>', h, re.I):
        c = re.search(r'content=["\']([^"\']+)', m.group(0))
        if c: add(c.group(1), 100)
    for m in re.finditer(r'<img\b[^>]*>', h, re.I):
        tag = m.group(0)
        src = None
        ss = re.search(r'(?:data-)?srcset=["\']([^"\']+)', tag, re.I)
        if ss:
            parts = [p.strip().split(' ') for p in ss.group(1).split(',') if p.strip()]
            best = max(parts, key=lambda p: int(re.sub(r'\D', '', p[1]) or 0) if len(p) > 1 else 0)
            src = best[0]
        if not src:
            s = re.search(r'(?:data-src|data-lazy-src|data-image|src)=["\']([^"\']+)', tag, re.I)
            src = s and s.group(1)
        if not src: continue
        low = tag.lower()
        if 'logo' in low: add(src, 50, logo=True); continue
        score = 40 + (20 if re.search(r'hero|banner|slide|header|cover|bg|background|feature|home', low) else 0) - m.start() / 200000
        add(src, score)
    for m in re.finditer(r'background(?:-image)?\s*:\s*url\(([^)]+)\)', h, re.I):
        add(m.group(1), 55 - m.start() / 200000)
    photos.sort(key=lambda x: -x[0]); logos.sort(key=lambda x: -x[0])
    return [u for _, u in photos], [u for _, u in logos]

def fetch_img(ts, u):
    d = get(f'https://web.archive.org/web/{ts}im_/{u}', tries=2, binary=True)
    if not d or len(d) < 2500: return None
    try:
        im = Image.open(io.BytesIO(d)); im.load()
        return im
    except Exception:
        return None

def preview(im, size=220):
    im = im.convert('RGBA'); bg = Image.new('RGB', im.size, (255, 255, 255)); bg.paste(im, mask=im.split()[3])
    bg.thumbnail((size, size)); b = io.BytesIO(); bg.save(b, 'JPEG', quality=62)
    return 'data:image/jpeg;base64,' + base64.b64encode(b.getvalue()).decode()

def is_photo(im):
    w, h = im.size
    if w < 600 or h < 330 or not (0.6 <= w / h <= 3.3): return False
    st = ImageStat.Stat(im.convert('L').resize((64, 64)))
    return st.stddev[0] > 28  # not a flat colour block / text-on-plain-background

def find():
    L = json.load(open('tools/archive-media-list.json'))
    mine = [p for i, p in enumerate(L) if i % N == SH]
    out = {}
    os.makedirs('parts', exist_ok=True)
    for k, p in enumerate(mine):
        o = {}
        try:
            snap = snapshot(p['url'])
            if not snap: o['none'] = 1; out[p['id']] = o; continue
            ts, orig = snap; o['ts'] = ts
            h = get(f'https://web.archive.org/web/{ts}id_/{orig}') or ''
            if re.search(r'domain (is )?for sale|buy this domain|hugedomains|sedoparking|parkingcrew|account suspended', h[:20000], re.I):
                o['parked'] = 1; out[p['id']] = o; continue
            photos, logos = cands(h, orig)
            got, sizes = [], set()
            for u in photos[:10]:
                im = fetch_img(ts, u); time.sleep(0.8)
                if im is None or not is_photo(im) or im.size in sizes: continue
                sizes.add(im.size); got.append([u, preview(im), im.size[0], im.size[1]])
                if len(got) >= 2: break
            if got: o['p'] = got
            if not got and not p.get('logo'):
                for u in logos[:3]:
                    im = fetch_img(ts, u); time.sleep(0.8)
                    if im is None or im.size[0] < 80 or im.size[1] < 30: continue
                    o['l'] = [u, preview(im, 160), im.size[0], im.size[1]]; break
        except Exception as e:
            o['err'] = str(e)[:80]
        out[p['id']] = o
        if k % 10 == 0: json.dump(out, open(f'parts/m-{SH}.json', 'w'))
        time.sleep(1)
    json.dump(out, open(f'parts/m-{SH}.json', 'w'))
    print(len(out), 'looked up,', sum(1 for v in out.values() if v.get('p')), 'with photos')

def save():
    P = json.load(open('tools/archive-media-pick.json'))
    try: have = json.load(open('tools/archive-media-saved.json'))
    except Exception: have = {}
    mine = [p for k, p in enumerate(P) if k % N == SH and p['id'] not in have]
    os.makedirs('img/archive', exist_ok=True); os.makedirs('img/logos', exist_ok=True); os.makedirs('parts', exist_ok=True)
    stop = time.time() + float(os.environ.get('SAVE_MINUTES', 100)) * 60
    done = {}
    for p in mine:
        if time.time() > stop: print('time up, run again for the rest'); break
        im = fetch_img(p['ts'], p['u']); time.sleep(1)
        if im is None: continue
        if p['kind'] == 'p':
            im = im.convert('RGB'); im.thumbnail((1200, 1200))
            f = f"img/archive/{p['id']}.jpg"; im.save(f, 'JPEG', quality=80, optimize=True)
        else:
            im = im.convert('RGBA'); im.thumbnail((500, 500))
            f = f"img/logos/{p['id']}.png"; im.save(f, 'PNG', optimize=True)
        done[p['id']] = f + '?v=' + str(os.path.getsize(f))
        json.dump(done, open(f'parts/s-{SH}.json', 'w'))
    json.dump(done, open(f'parts/s-{SH}.json', 'w'))
    print(len(done), 'saved of', len(mine))

find() if MODE == 'find' else save()
