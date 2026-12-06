#!/usr/bin/env python3
"""Compares each place's address in places-ca.js with what its own website says (tools/site-check.json from an
addr:true run of .github/workflows/site-check.yml) and sorts the places into:
  ok        - the website shows the same postal code or street number + street
  blocked   - the website has a bot wall (Cloudflare etc.), can't be read automatically
  down      - the website doesn't load / errors
  closed    - the website text has closure words
  mismatch  - the website shows a different address (postal code) and never the app's
  noaddr    - the website loads but shows no address we could read
Writes tools/addr-report.json and prints counts.  Usage: python3 tools/addr-compare.py"""
import json, re, subprocess, collections

rows = json.loads(subprocess.check_output(['node', '-e', 'global.window={};require("./places-ca.js");console.log(JSON.stringify(window.FR_DATA.CA))']))
by = {r[0]: r for r in rows}
d = json.load(open('tools/site-check.json'))['places']
PC = re.compile(r'\b([A-Z]\d[A-Z]) ?(\d[A-Z]\d)\b', re.I)
CLOSED = re.compile(r'permanently closed|closed (our|the) doors|closing (our|the) doors|ceased operations|no longer (open|operating)|we have closed|fermé définitivement|fermeture définitive|fermé ses portes|domain (is )?for sale|casino|slot gacor', re.I)
BLOCK = re.compile(r'just a moment|attention required|access denied|forbidden|captcha|are you a robot|security check|not acceptable', re.I)
rep = collections.defaultdict(list)
for name, v in d.items():
    r = by.get(name)
    if not r:
        continue
    app_pc = ''.join(PC.search(r[1]).groups()).upper() if PC.search(r[1]) else ''
    pages = v.get('pages') or []
    text = ' … '.join(p.get('text', '') for p in pages)
    item = {'name': name, 'id': r[10], 'addr': r[1], 'web': r[4], 'phone': r[3]}
    if v.get('found'):
        rep['ok'].append(item); continue
    if not pages:
        item['why'] = (v.get('err') or '')[:120]; rep['down'].append(item); continue
    p0 = pages[0]
    if p0.get('status', 0) >= 400 or BLOCK.search(p0.get('title', '')):
        item['why'] = '%s %s' % (p0.get('status'), p0.get('title', '')[:60])
        rep['blocked' if p0.get('status') in (401, 403, 429, 503) or BLOCK.search(p0.get('title', '')) else 'down'].append(item); continue
    c = CLOSED.search(text)
    if c:
        i = c.start(); item['why'] = text[max(0, i - 160):i + 120]; rep['closed'].append(item); continue
    pcs = sorted({(a + b).upper() for a, b in PC.findall(text)})
    if app_pc and app_pc in pcs:
        rep['ok'].append(item); continue
    if pcs and app_pc not in pcs:
        item['site_pcs'] = pcs; item['snip'] = text[:1500]; rep['mismatch'].append(item); continue
    item['snip'] = text[:600]; item['len'] = p0.get('len'); rep['noaddr'].append(item)
json.dump(rep, open('tools/addr-report.json', 'w'), ensure_ascii=False, indent=0)
print({k: len(v) for k, v in rep.items()}, 'of', len(d))

# ---- second look: fuzzy compare street number + street name (abbreviations, accents, spelling) ----
import unicodedata, difflib
AB = {'HIGHWAY': 'HWY', 'ROAD': 'RD', 'STREET': 'ST', 'AVENUE': 'AVE', 'DRIVE': 'DR', 'BOULEVARD': 'BLVD', 'BOUL': 'BLVD', 'BD': 'BLVD',
      'CHEMIN': 'CH', 'CHEM': 'CH', 'ROUTE': 'RTE', 'LANE': 'LN', 'COURT': 'CT', 'CRT': 'CT', 'CRESCENT': 'CRES', 'PARKWAY': 'PKWY', 'PWKY': 'PKWY',
      'CONCESSION': 'CONC', 'SIDEROAD': 'SDRD', 'SIDE': 'SDRD', 'TERRACE': 'TER', 'PLACE': 'PL', 'NORTH': 'N', 'SOUTH': 'S', 'EAST': 'E', 'WEST': 'W',
      'SAINT': 'ST', 'SAINTE': 'STE', 'COUNTY': 'CTY', 'MOUNT': 'MT', 'RUE': '', 'NORD': 'N', 'SUD': 'S', 'EST': 'E', 'OUEST': 'W', 'O': 'W'}
def norm(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().upper()
    s = re.sub(r"[’'`.]", '', s); s = re.sub(r'[^A-Z0-9#]+', ' ', s)
    return ' '.join(AB.get(w, w) for w in s.split() if AB.get(w, w))
def street_of(a):
    m = re.match(r'^\s*(?:UNIT\s*\S+\s*|#\S+\s*|\d+[A-Z]?-)?(\d{1,6})[A-Z]?\s+(.+)$', norm(a.split(',')[0] if ',' in a else a))
    return (m.group(1), m.group(2).split()[:3]) if m else (None, None)
fix = []
for k in ('noaddr', 'mismatch'):
    keep = []
    for it in rep[k]:
        num, words = street_of(it['addr'])
        T = norm(d[it['name']].get('pages') and ' '.join(p.get('text', '') for p in d[it['name']]['pages']) or '')
        hit = None
        if num and words:
            w0 = [w for w in words if not re.fullmatch(r'\d+|[NSEW]|ST|RD|AVE|DR|BLVD|HWY|CH|RTE|LN|CT', w)][:1] or words[:1]
            for m in re.finditer(r'\b' + num + r'\b((?: \S+){1,5})', T):
                after = m.group(1).split()
                if any(difflib.SequenceMatcher(None, w0[0], a).ratio() >= 0.8 for a in after):
                    hit = 'same'; break
            if not hit:
                for m in re.finditer(r'\b(\d{1,6})\b((?: \S+){1,4})', T):
                    after = m.group(2).split()
                    if m.group(1) != num and any(len(w0[0]) > 2 and difflib.SequenceMatcher(None, w0[0], a).ratio() >= 0.85 for a in after):
                        hit = 'number ' + m.group(1) + ' ' + ' '.join(after[:4]); break
        if hit == 'same':
            rep['ok'].append(it)
        elif hit:
            it['site_number'] = hit; rep['number'].append(it)
        else:
            keep.append(it)
    rep[k] = keep
json.dump(rep, open('tools/addr-report.json', 'w'), ensure_ascii=False, indent=0)
print('after fuzzy:', {k: len(v) for k, v in rep.items()})
