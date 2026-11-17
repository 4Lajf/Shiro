# Checks that the foundation's decisions page and the owner-rules checklist name the same rules.
# usage: python -I docs/foundation/check.py        (from the app repo's root)
# exit 0: every rule id of the checklist is in 02-decisions.md exactly once, every page R-id appears once, and a page R-id
#         the checklist lacks is newer than the checklist's highest (a new decision needs only its line on the page, R417).
# exit 1: a rule is missing, doubled or unknown (each is printed), or the time check or the state check (below) fails.
# exit 2: a file could not be read.
# The checklist (docs/foundation/owner-rules-checklist.md, in the repo since 13 Nov 2026 so the check runs on any PC) is the detailed list with each rule's check;
# 02-decisions.md is its plain-words form. Since 14 Nov 2026 (R417) a new decision is written only on the page, in the same hour.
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
# Since the owner's "Yes, apply all four" (14 Nov 2026, R417) a new decision is one line on the page; it needs no checklist row.
# A page-only number above the checklist's highest is such a new line; a page-only number at or below it (or not a plain
# R<number>) is unknown: a typo or a row lost from the checklist.
top = max((int(k[1:]) for k in ids if re.fullmatch(r'R[0-9]+', k)), default=0)
page_only = sorted(set(count) - ids)
newer = [k for k in page_only if re.fullmatch(r'R[0-9]+', k) and int(k[1:]) > top]
unknown = [k for k in page_only if k not in newer]
states = Counter(re.findall(r'STATE:\s*(KEPT|PARTLY|BROKEN|NOT BUILT|PROCESS|REPLACED|UNCLEAR)', doc))
print(f'checklist rules {len(ids)} | page entries {len(entries)} | missing {len(missing)} | doubled {len(doubled)} | on the page only {len(unknown)} | newer than the checklist (allowed) {len(newer)}')
print('states on the page:', ', '.join(f'{k} {v}' for k, v in states.most_common()))
for name, rows in (('MISSING from the page', missing), ('DOUBLED on the page', doubled), ('ON THE PAGE ONLY (no checklist row)', unknown)):
    if rows:
        print(name + ':', ' '.join(rows))

# The exact checks on the lines a change adds (the owner's "yes" of 13 Nov 2026, R380): no past time later than the
# clock in a foundation page (autopilot/tools/timecheck.py), and every added state on 03-state.md or in a parked note
# names where it was read (autopilot/tools/statecheck.py). Each prints one line per problem; exit 1 when one fails.
# And the registry 04-open-work.md shows the same tasks as the weekend list, in the same sections and order
# (autopilot/tools/registry_sync.py; the owner's order of 13 Nov 2026 evening).
exact_failed = False
sys.path.insert(0, os.path.join(HERE, 'autopilot', 'tools'))
for tool in ('timecheck', 'statecheck', 'registry_sync'):
    if not os.path.isfile(os.path.join(HERE, 'autopilot', 'tools', tool + '.py')):
        print(f'{tool}: not run (autopilot/tools/{tool}.py is not in this copy)')
        continue
    try:
        # the list check reads this repo's own list and registry, wherever a run has pointed AUTOPILOT_DIR (registry 10.9)
        code = __import__(tool).main(['--root', os.path.join(HERE, 'autopilot')] if tool == 'registry_sync' else [])
    except Exception as e:  # noqa: BLE001 - a broken check is said, and counts as failed
        print(f'{tool} broke: {type(e).__name__}: {e}')
        code = 2
    exact_failed = exact_failed or code != 0
sys.exit(1 if (missing or doubled or unknown or exact_failed) else 0)
