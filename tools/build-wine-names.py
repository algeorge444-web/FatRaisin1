"""Builds wine-names.js (window.FR_WN) for the cellar's "Find this wine" search.
Sources:
  - tools/cola/<year>.json.gz : US TTB Public COLA Registry wine label approvals (public data), from tools/cola-fetch.py
  - tools/lwin/LWIN*.csv|xlsx : Liv-ex LWIN database (CC BY 4.0), downloaded by the owner from liv-ex.com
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
lw = sorted(glob.glob(os.path.join(ROOT, 'tools/lwin/*.csv')) + glob.glob(os.path.join(ROOT, 'tools/lwin/*.xlsx')))
nl = 0
for f in lw:
    if f.endswith('.xlsx'):
        import openpyxl
        ws = openpyxl.load_workbook(f, read_only=True).active
        it = ws.iter_rows(values_only=True); head = [str(h or '').strip().upper() for h in next(it)]
        recs = (dict(zip(head, r)) for r in it)
    else:
        fh = open(f, encoding='utf-8-sig', errors='replace')
        rd = csv.DictReader(fh); recs = ({str(k or '').strip().upper(): v for k, v in r.items()} for r in rd)
    for r in recs:
        g = lambda *ks: next((clean(r.get(k)) for k in ks if r.get(k) not in (None, '')), '')
        status = g('STATUS').lower()
        if status and status not in ('live', 'active'): continue
        typ0 = g('TYPE').lower()
        if typ0 and 'wine' not in typ0 and 'fortified' not in typ0 and 'champagne' not in typ0: continue
        col = (g('COLOUR', 'COLOR') + ' ' + g('SUB_TYPE', 'SUB TYPE') + ' ' + typ0).lower()
        typ = 'sparkling' if re.search(r'sparkl|champagne', col) else 'rose' if 'ros' in col else 'dessert' if re.search(r'fortif|sweet|dessert|port', col) else \
              'red' if 'red' in col else 'white' if 'white' in col else 'other'
        producer = g('PRODUCER_NAME', 'PRODUCER NAME', 'PRODUCER')
        name = g('WINE', 'WINE_NAME', 'WINE NAME') or g('DISPLAY_NAME', 'DISPLAY NAME')
        if name and producer and name.lower().startswith(producer.lower()): name = name[len(producer):].strip(' ,-')
        region = ', '.join([x for x in [g('REGION'), g('COUNTRY')] if x])
        before = len(rows); add(producer, name, typ, region, 'L'); nl += len(rows) - before
print('LWIN rows', nl, 'from', [os.path.basename(f) for f in lw])

# ---- US label approvals ----
nu = 0
for f in sorted(glob.glob(os.path.join(ROOT, 'tools/cola/*.json.gz')), reverse=True):  # newest years first
    for brand, fanciful, code, origin, year in json.load(gzip.open(f)):
        before = len(rows); add(brand, fanciful, COLA_TYPE.get(code, 'other'), origin, 'U'); nu += len(rows) - before
print('US label rows', nu)

out = os.path.join(ROOT, 'wine-names.js')
with open(out, 'w', encoding='utf-8') as fh:
    fh.write('/* Wine names for the cellar\'s "Find this wine" search. Built by tools/build-wine-names.py from the Liv-ex LWIN database\n'
             '   (CC BY 4.0, https://www.liv-ex.com/lwin/; shortened and wine types simplified) and the US TTB Public COLA Registry (public data).\n'
             '   Each line: producer, wine name, type, region, source (L = LWIN, U = US label approvals). Loaded only when someone searches. */\n')
    fh.write('window.FR_WN=' + json.dumps('\n'.join(rows), ensure_ascii=False) + ';\n')
print('wrote', out, len(rows), 'rows', os.path.getsize(out) // 1024, 'KB')
