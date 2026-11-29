"""Downloads wine label approvals from the US TTB Public COLA Registry (public, CC0) month by month.
Usage: python3 tools/cola-fetch.py probe   -> saves one small search's pages to tools/cola-probe/
       python3 tools/cola-fetch.py FROM TO -> months FROM..TO (YYYY-MM), CSVs to cola-raw/
Needs CA bundle path in env CABUNDLE (the site doesn't send its intermediate certificate)."""
import os, re, sys, time, requests
BASE = 'https://www.ttbonline.gov/colasonline/'
UA = 'Mozilla/5.0 (FatRaisin wine list; github.com/algeorge444-web/FatRaisin1)'
WINE = ['80','80A','81','82','82C','83','83C','84','84C','85','85C','87','87C','88','89','89C']
def sess():
    s = requests.Session(); s.headers['User-Agent'] = UA; s.verify = os.environ.get('CABUNDLE', True)
    s.get(BASE + 'publicSearchColasAdvanced.do', timeout=90); return s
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
