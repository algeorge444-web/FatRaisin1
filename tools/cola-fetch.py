"""Downloads wine label approvals from the US TTB Public COLA Registry (public, CC0) month by month.
Usage: python3 tools/cola-fetch.py probe   -> saves one small search's pages to tools/cola-probe/
       python3 tools/cola-fetch.py FROM TO -> months FROM..TO (YYYY-MM), CSVs to cola-raw/
Needs CA bundle path in env CABUNDLE (the site doesn't send its intermediate certificate)."""
import os, re, sys, time, requests
BASE = 'https://www.ttbonline.gov/colasonline/'
UA = 'Mozilla/5.0 (FatRaisin wine list; github.com/algeorge444-web/FatRaisin1)'
WINE = ['80','80A','81','82','82C','83','83C','84','84C','85','85C','87','87C','88','89','89C']
def sess():
    for attempt in range(6):
        try:
            s = requests.Session(); s.headers['User-Agent'] = UA; s.verify = os.environ.get('CABUNDLE', True)
            s.get(BASE + 'publicSearchColasAdvanced.do', timeout=90); return s
        except Exception as e:
            print('session retry', attempt, e, flush=True); time.sleep(30 * (attempt + 1))
    raise SystemExit('registry unreachable')
def search(s, d1, d2, codes):
    data = [('searchCriteria.dateCompletedFrom', d1), ('searchCriteria.dateCompletedTo', d2),
            ('searchCriteria.productOrFancifulName', ''), ('searchCriteria.productNameSearchType', 'E'),
            ('searchCriteria.classTypeDesired', 'code')] + [('searchCriteria.classTypeCodeArrayByCode', c) for c in codes]
    return s.post(BASE + 'publicSearchColasAdvancedProcess.do?action=search', data=data, timeout=180)
def save(s):
    for path in ('/publicSearchColasAdvancedProcess', '/publicSearchColasBasicProcess'):
        x = s.get(BASE + 'publicSaveSearchResultsToFile.do?path=' + path, timeout=300)
        if x.ok and ',' in x.text[:500] and '<html' not in x.text[:500].lower(): return x.text
    return None
if sys.argv[1] == 'probe':
    os.makedirs('tools/cola-probe', exist_ok=True)
    s = sess(); r = search(s, '11/01/2026', '11/30/2026', WINE)
    m = re.search(r'Total Matching Records: ([\d,]+)', r.text); print('total', m and m.group(1))
    for path in ('/publicSearchColasAdvancedProcess', '/publicSearchColasBasicProcess'):
        x = s.get(BASE + 'publicSaveSearchResultsToFile.do?path=' + path, timeout=300)
        open('tools/cola-probe/save%s.txt' % path.replace('/', '-'), 'w').write(x.headers.get('content-type', '') + '\n' + x.text[:3000] + '\n...lines=%d' % x.text.count('\n'))
    sys.exit()

# ---- full download: one year per run, split into windows small enough for the 1,000-row file limit ----
import csv, io, datetime, json
def total(r):
    m = re.search(r'Total Matching Records: ([\d,]+)', r.text)
    if m: return int(m.group(1).replace(',', ''))
    return 0 if re.search(r'No results|no records|0 results', r.text, re.I) else -1
def grab(s, d1, d2, codes, out, depth=0):
    for attempt in range(4):
        try:
            r = search(s, d1.strftime('%m/%d/%Y'), d2.strftime('%m/%d/%Y'), codes); break
        except Exception as e:
            print('search retry', attempt, e, flush=True); time.sleep(20 * (attempt + 1)); s = sess()
    else:
        print('gave up', d1, d2, codes); return s
    n = total(r); time.sleep(1.2)
    if n == 0: return s
    if n > 1000 or n < 0:
        if d2 > d1:
            mid = d1 + (d2 - d1) / 2
            s = grab(s, d1, mid, codes, out, depth + 1)
            return grab(s, mid + datetime.timedelta(days=1), d2, codes, out, depth + 1)
        if len(codes) > 1:
            h = len(codes) // 2
            s = grab(s, d1, d2, codes[:h], out, depth + 1)
            return grab(s, d1, d2, codes[h:], out, depth + 1)
        print('over 1000 on one day/code', d1, codes, n)
    try: txt = save(s)
    except Exception as e: print('save error', e, flush=True); time.sleep(30); s = sess(); return grab(s, d1, d2, codes, out, depth)
    time.sleep(1.2)
    if not txt: print('no file', d1, d2, codes); return s
    for row in csv.DictReader(io.StringIO(txt)):
        out.append([(row.get('Brand Name') or '').strip(), (row.get('Fanciful Name') or '').strip(), (row.get('Class/Type') or '').strip(),
                    (row.get('Origin Desc') or '').strip(), (row.get('Completed Date') or '').strip()[-4:]])
    print(d1, d2, ','.join(codes) if len(codes) < 4 else 'all', n, len(out), flush=True)
    return s
if __name__ == '__main__' and sys.argv[1] != 'probe':
    y = int(sys.argv[1]); os.makedirs('cola-raw', exist_ok=True)
    d1 = datetime.date(y, 1, 1); d2 = min(datetime.date(y, 12, 31), datetime.date.today())
    out = []; s = sess(); cur = d1
    while cur <= d2:  # month by month
        nxt = (cur.replace(day=28) + datetime.timedelta(days=4)).replace(day=1) - datetime.timedelta(days=1)
        s = grab(s, cur, min(nxt, d2), WINE, out); cur = nxt + datetime.timedelta(days=1)
    seen = set(); rows = []
    for r in out:
        k = (r[0].upper(), r[1].upper(), r[2])
        if k in seen: continue
        seen.add(k); rows.append(r)
    json.dump(rows, open('cola-raw/%d.json' % y, 'w'))
    print('year', y, 'records', len(out), 'unique', len(rows))
