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
if sys.argv[1] == 'probe':
    os.makedirs('tools/cola-probe', exist_ok=True)
    s = sess(); r = search(s, '11/01/2026', '11/07/2026', ['80'])
    open('tools/cola-probe/results.html', 'w').write(r.text)
    links = re.findall(r'href="([^"]*(?:ave|ownload|csv|Csv)[^"]*)"', r.text)
    open('tools/cola-probe/links.txt', 'w').write('\n'.join(links))
    for l in links[:3]:
        u = l if l.startswith('http') else BASE + l.lstrip('/').replace('colasonline/', '')
        x = s.get(u, timeout=180)
        open('tools/cola-probe/save-%d.txt' % links.index(l), 'w').write(x.headers.get('content-type','') + '\n' + x.text[:200000])
    sys.exit()
