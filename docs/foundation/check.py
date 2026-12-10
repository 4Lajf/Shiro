# Checks foundation doc integrity:
# 1. Verbatim provenance archive (`archive/02-decisions-log.md`) vs frozen checklist (`archive/owner-rules-checklist.md`):
#    every checklist R-id appears once, no doubled or unknown R-ids, newer R-ids above checklist top allowed (R417).
# 2. Concise active rules (`active-rules.md`): stays within the bloat budget (<= 30 KB, <= 350 lines) and every cited
#    R-id exists in `archive/02-decisions-log.md` (100% traceability).
# 3. Exact time & state-source checks (`autopilot/tools/timecheck.py`, `statecheck.py`) on added lines.
#
# usage: python -I docs/foundation/check.py        (from the app repo's root)
# exit 0: all checks pass.
# exit 1: any rule parity, traceability, bloat-budget, time, or state check fails.
# exit 2: a required file could not be read.
import io
import os
import re
import sys
from collections import Counter

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
if hasattr(sys.stderr, 'reconfigure'):
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')

HERE = os.path.dirname(os.path.abspath(__file__))
ARCHIVE = os.path.join(HERE, 'archive')
CHECKLIST = os.path.join(ARCHIVE, 'owner-rules-checklist.md')
LOG_PAGE = os.path.join(ARCHIVE, '02-decisions-log.md')
ACTIVE_PAGE = os.path.join(HERE, 'active-rules.md')

ACTIVE_MAX_BYTES = 30_000
ACTIVE_MAX_LINES = 350

try:
    chk = io.open(CHECKLIST, encoding='utf-8').read()
    doc = io.open(LOG_PAGE, encoding='utf-8').read()
    active = io.open(ACTIVE_PAGE, encoding='utf-8').read()
except OSError as e:
    print('could not read:', e)
    sys.exit(2)

# 1. Provenance archive vs frozen checklist parity
ids = {m for m in re.findall(r'^\|\s*(R(?:-ONCE|[0-9]+[a-z]?))\b[^|]*\|', chk, re.M)}
if re.search(r'^\|\s*R115\b.*\bR116\b', chk, re.M):
    ids.add('R116')

entries = [m for m in re.findall(r'·\s*(R[0-9A-Za-z-]+)\s*·\s*STATE', doc) if m != 'R-number']
count = Counter(entries)
missing = sorted(ids - set(count))
doubled = sorted(k for k, v in count.items() if v > 1)
top = max((int(k[1:]) for k in ids if re.fullmatch(r'R[0-9]+', k)), default=0)
page_only = sorted(set(count) - ids)
newer = [k for k in page_only if re.fullmatch(r'R[0-9]+', k) and int(k[1:]) > top]
unknown = [k for k in page_only if k not in newer]
states = Counter(re.findall(r'STATE:\s*(KEPT|PARTLY|BROKEN|NOT BUILT|PROCESS|REPLACED|UNCLEAR)', doc))

print(
    f'archive provenance: checklist {len(ids)} | log entries {len(entries)} | '
    f'missing {len(missing)} | doubled {len(doubled)} | unknown {len(unknown)} | '
    f'newer than checklist (allowed) {len(newer)}'
)
print('archive states:', ', '.join(f'{k} {v}' for k, v in states.most_common()))
for name, rows in (
    ('MISSING from archive/02-decisions-log.md', missing),
    ('DOUBLED in archive/02-decisions-log.md', doubled),
    ('UNKNOWN in archive/02-decisions-log.md (no checklist row)', unknown),
):
    if rows:
        print(name + ':', ' '.join(rows))

# 2. Concise active-rules.md traceability & bloat budget
active_bytes = len(active.encode('utf-8'))
active_lines = len(active.splitlines())
cited_ids = sorted(set(re.findall(r'\b(R(?:-ONCE|[0-9]+[a-z]?))\b', active)))
untraced = sorted(set(cited_ids) - set(count))
bloat_failed = active_bytes > ACTIVE_MAX_BYTES or active_lines > ACTIVE_MAX_LINES

print(
    f'active-rules.md: {active_lines}/{ACTIVE_MAX_LINES} lines | '
    f'{active_bytes}/{ACTIVE_MAX_BYTES} bytes | '
    f'{len(cited_ids)} R-IDs cited | {len(untraced)} untraced'
)
if untraced:
    print('UNTRACED R-IDs in active-rules.md (missing from archive/02-decisions-log.md):', ' '.join(untraced))
if active_bytes > ACTIVE_MAX_BYTES:
    print(f'BLOAT: active-rules.md is {active_bytes} bytes (limit {ACTIVE_MAX_BYTES})')
if active_lines > ACTIVE_MAX_LINES:
    print(f'BLOAT: active-rules.md is {active_lines} lines (limit {ACTIVE_MAX_LINES})')

# 3. Exact timestamp & state-source checks on modified foundation pages
exact_failed = False
sys.path.insert(0, os.path.join(HERE, 'autopilot', 'tools'))
for tool in ('timecheck', 'statecheck'):
    if not os.path.isfile(os.path.join(HERE, 'autopilot', 'tools', tool + '.py')):
        print(f'{tool}: not run (autopilot/tools/{tool}.py is not in this copy)')
        continue
    try:
        code = __import__(tool).main([])
    except Exception as e:  # noqa: BLE001
        print(f'{tool} broke: {type(e).__name__}: {e}')
        code = 2
    exact_failed = exact_failed or code != 0

failed = bool(missing or doubled or unknown or untraced or bloat_failed or exact_failed)
sys.exit(1 if failed else 0)
