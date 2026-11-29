"""Builds wine-names.js (window.FR_WN) for the cellar's "Find this wine" search.
Sources:
  - tools/cola/<year>.json.gz : US TTB Public COLA Registry wine label approvals (public data), from tools/cola-fetch.py
  - tools/lwin/lwin.csv.gz : Liv-ex LWIN database (CC BY 4.0; live wines only, trimmed from the LWINdatabase.xlsx the owner downloaded from liv-ex.com)
Each line: producer \t wine name \t type \t region \t source (U = US labels, L = LWIN). Duplicates removed.
Run: python3 tools/build-wine-names.py"""
import glob, gzip, json, os, re, csv, unicodedata
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
COLA_TYPE = {'80': 'red', '80A': 'rose', '81': 'white', '84': 'sparkling', '85': 'sparkling', '87': 'dessert', '88': 'dessert',
             '89': 'dessert', '82C': 'cider', '83C': 'cider', '84C': 'cider', '85C': 'cider', '87C': 'cider', '89C': 'cider'}
def fold(t):
    t = unicodedata.normalize('NFD', str(t or '').lower())
    return re.sub(r'[^a-z0-9]+', ' ', ''.join(c for c in t if unicodedata.category(c) != 'Mn')).strip()
def clean(t):
    return re.sub(r'\s+', ' ', str(t or '').replace('\t', ' ')).strip()
rows, seen = [], set()
def add(producer, name, typ, region, src):
    producer, name, region = clean(producer), clean(name), clean(region)
    if not producer and not name: return
    if name and fold(name) == fold(producer): name = ''
    k = (fold(producer), fold(name), typ)
    if k in seen: return
    seen.add(k); rows.append('\t'.join([producer, name, typ, region, src]))

# ---- LWIN ----
lw = sorted(glob.glob(os.path.join(ROOT, 'tools/lwin/*.csv')) + glob.glob(os.path.join(ROOT, 'tools/lwin/*.csv.gz')) + glob.glob(os.path.join(ROOT, 'tools/lwin/*.xlsx')))
nl = 0
for f in lw:
    if f.endswith('.xlsx'):
        import openpyxl
        ws = openpyxl.load_workbook(f, read_only=True).active
        it = ws.iter_rows(values_only=True); head = [str(h or '').strip().upper() for h in next(it)]
        recs = (dict(zip(head, r)) for r in it)
    else:
        fh = gzip.open(f, 'rt', encoding='utf-8-sig', errors='replace') if f.endswith('.gz') else open(f, encoding='utf-8-sig', errors='replace')
        rd = csv.DictReader(fh); recs = ({str(k or '').strip().upper(): v for k, v in r.items()} for r in rd)
    for r in recs:
        g = lambda *ks: next((clean(r.get(k)) for k in ks if r.get(k) not in (None, '')), '')
        status = g('STATUS').lower()
        if status and status not in ('live', 'active'): continue
        typ0 = g('TYPE').lower()
        if typ0 and not re.search(r'wine|fortified|champagne|cider', typ0): continue
        col = (g('COLOUR', 'COLOR') + ' ' + g('SUB_TYPE', 'SUB TYPE') + ' ' + typ0).lower()
        typ = 'cider' if 'cider' in col else 'sparkling' if re.search(r'sparkl|champagne', col) else 'rose' if 'ros' in col else 'dessert' if re.search(r'fortif|sweet|dessert|\bport\b|madeira|sherry|marsala|doux', col) else \
              'red' if 'red' in col else 'white' if 'white' in col else 'other'
        producer = g('PRODUCER_NAME', 'PRODUCER NAME', 'PRODUCER')
        if typ in ('white', 'red', 'other') and re.search(r'ice ?wine|eiswein|late harvest|sp\u00e4tlese|spatlese|auslese|trockenbeeren|vendanges? tardives?|sauternes|barsac|tokaji aszu|vin santo|passito|recioto', (g('WINE') + ' ' + g('REGION')).lower()): typ = 'dessert'
        name = g('WINE', 'WINE_NAME', 'WINE NAME') or g('DISPLAY_NAME', 'DISPLAY NAME')
        if name and producer and name.lower().startswith(producer.lower()): name = name[len(producer):].strip(' ,-')
        region = ', '.join([x for x in [g('REGION'), g('COUNTRY')] if x])
        before = len(rows); add(producer, name, typ, region, 'L'); nl += len(rows) - before
print('LWIN rows', nl, 'from', [os.path.basename(f) for f in lw])

# ---- US label approvals ----
nu = 0
MAX_ROWS = 380000  # keeps the file (and the phone's first search) a reasonable size
for f in sorted(glob.glob(os.path.join(ROOT, 'tools/cola/*.json.gz')), reverse=True):  # newest years first
    if len(rows) >= MAX_ROWS: print('row cap reached, skipping', os.path.basename(f)); continue
    for brand, fanciful, code, origin, year in json.load(gzip.open(f)):
        if len(rows) >= MAX_ROWS: break
        before = len(rows); add(brand, fanciful, COLA_TYPE.get(code, 'other'), origin, 'U'); nu += len(rows) - before
print('US label rows', nu)

# ---- compact output: producers and regions are stored once each and referenced by number (base 36) ----
TYP = {'red': 'r', 'white': 'w', 'rose': 'o', 'sparkling': 's', 'dessert': 'd', 'cider': 'c', 'other': 'x'}
pi, ri, P, R, lines = {}, {}, [], [], []
def idx(tab, lst, v):
    if v not in tab: tab[v] = len(lst); lst.append(v)
    return tab[v]
def b36(n):
    d = '0123456789abcdefghijklmnopqrstuvwxyz'; o = ''
    while True:
        n, m = divmod(n, 36); o = d[m] + o
        if not n: return o
for line in rows:
    producer, name, typ, region, src = line.split('\t')
    lines.append('\t'.join([b36(idx(pi, P, producer)), name, TYP.get(typ, 'x'), b36(idx(ri, R, region)), src]))
out = os.path.join(ROOT, 'wine-names.js')
with open(out, 'w', encoding='utf-8') as fh:
    fh.write('/* Wine names for the cellar\'s "Find this wine" search. Built by tools/build-wine-names.py from the Liv-ex LWIN database\n'
             '   (CC BY 4.0, https://www.liv-ex.com/lwin/; shortened and wine types simplified) and the US TTB Public COLA Registry (public data).\n'
             '   p: producers, r: regions, d: one line per wine = producer number, wine name, type letter, region number, source (L = LWIN, U = US labels).\n'
             '   Numbers are base 36. Loaded only when someone searches. */\n')
    fh.write('window.FR_WN=' + json.dumps({'p': '\n'.join(P), 'r': '\n'.join(R), 'd': '\n'.join(lines)}, ensure_ascii=False, separators=(',', ':')) + ';\n')
print('wrote', out, len(rows), 'rows,', len(P), 'producers,', len(R), 'regions,', os.path.getsize(out) // 1024, 'KB')
