# Checks that the foundation's decisions page and the owner-rules checklist name the same rules.
# usage: python -I docs/foundation/check.py        (from the app repo's root)
# exit 0: every rule id of the checklist is in 02-decisions.md exactly once, and the page holds no R-id the checklist lacks.
# exit 1: a rule is missing, doubled or unknown (each is printed). exit 2: a file could not be read.
# The checklist (docs/foundation/owner-rules-checklist.md, in the repo since 13 Nov 2026 so the check runs on any PC) is the detailed list with each rule's check;
# 02-decisions.md is its plain-words form. A new decision is written into both in the same hour; this script is how drift is seen.
import io, re, sys
from collections import Counter

import os
HERE = os.path.dirname(os.path.abspath(__file__))
CHECKLIST = os.path.join(HERE, 'owner-rules-checklist.md')
PAGE = os.path.join(HERE, '02-decisions.md')
try:
    chk = io.open(CHECKLIST, encoding='utf-8').read()
    doc = io.open(PAGE, encoding='utf-8').read()
except OSError as e:
    print('could not read:', e)
    sys.exit(2)

# A checklist row starts "| R<id> |" (some carry a date after the id, like "| R-ONCE (2026-11-11) |").
ids = {m for m in re.findall(r'^\|\s*(R(?:-ONCE|[0-9]+[a-z]?))\b[^|]*\|', chk, re.M)}
# R116 has no row of its own: the checklist states it inside R115's row; the page gives it its own line.
if re.search(r'^\|\s*R115\b.*\bR116\b', chk, re.M):
    ids.add('R116')
# A page entry carries "· R<id> · STATE"; the how-to-read example ("R-number") is not a rule.
entries = [m for m in re.findall(r'·\s*(R[0-9A-Za-z-]+)\s*·\s*STATE', doc) if m != 'R-number']
count = Counter(entries)
missing = sorted(ids - set(count))
doubled = sorted(k for k, v in count.items() if v > 1)
unknown = sorted(set(count) - ids)
states = Counter(re.findall(r'STATE:\s*(KEPT|PARTLY|BROKEN|NOT BUILT|PROCESS|REPLACED|UNCLEAR)', doc))
print(f'checklist rules {len(ids)} | page entries {len(entries)} | missing {len(missing)} | doubled {len(doubled)} | on the page only {len(unknown)}')
print('states on the page:', ', '.join(f'{k} {v}' for k, v in states.most_common()))
for name, rows in (('MISSING from the page', missing), ('DOUBLED on the page', doubled), ('ON THE PAGE ONLY (no checklist row)', unknown)):
    if rows:
        print(name + ':', ' '.join(rows))
sys.exit(1 if (missing or doubled or unknown) else 0)
