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
    if pcs and app_pc not in pcs:
        item['site_pcs'] = pcs; item['snip'] = text[:1500]; rep['mismatch'].append(item); continue
    item['snip'] = text[:600]; item['len'] = p0.get('len'); rep['noaddr'].append(item)
json.dump(rep, open('tools/addr-report.json', 'w'), ensure_ascii=False, indent=0)
print({k: len(v) for k, v in rep.items()}, 'of', len(d))
