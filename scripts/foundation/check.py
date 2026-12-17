# Checks foundation doc integrity:
# 1. Verbatim provenance archive (`docs/99 - Meta/Archive/Decisions Log.md`):
#    every R-id appears once (no doubled R-ids, non-empty log).
# 2. Concise active rules (`docs/05 - Rules & State/Active Owner Rules.md`): stays within the bloat budget
#    (<= 30 KB, <= 350 lines) and every cited R-id exists in `Decisions Log.md` (100% traceability).
# 3. Exact time & state-source checks (`autopilot/tools/timecheck.py`, `statecheck.py`) on added lines.
#
# usage: python -I scripts/foundation/check.py     (from the app repo's root)
# exit 0: all checks pass.
# exit 1: any rule uniqueness, traceability, bloat-budget, time, or state check fails.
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
REPO_ROOT = os.path.dirname(os.path.dirname(HERE))
DOCS = os.path.join(REPO_ROOT, 'docs')
LOG_PAGE = os.path.join(DOCS, '99 - Meta', 'Archive', 'Decisions Log.md')
ACTIVE_PAGE = os.path.join(DOCS, '05 - Rules & State', 'Active Owner Rules.md')

ACTIVE_MAX_BYTES = 30_000
ACTIVE_MAX_LINES = 350

try:
    doc = io.open(LOG_PAGE, encoding='utf-8').read()
    active = io.open(ACTIVE_PAGE, encoding='utf-8').read()
except OSError as e:
    print('could not read:', e)
    sys.exit(2)

# 1. Provenance archive uniqueness & state summary
entries = [m for m in re.findall(r'·\s*(R[0-9A-Za-z-]+)\s*·\s*STATE', doc) if m != 'R-number']
count = Counter(entries)
doubled = sorted(k for k, v in count.items() if v > 1)
states = Counter(re.findall(r'STATE:\s*(KEPT|PARTLY|BROKEN|NOT BUILT|PROCESS|REPLACED|UNCLEAR)', doc))

print(
    f'archive provenance: log entries {len(entries)} | '
    f'unique {len(count)} | doubled {len(doubled)}'
)
print('archive states:', ', '.join(f'{k} {v}' for k, v in states.most_common()))
if doubled:
    print('DOUBLED in Decisions Log.md:', ' '.join(doubled))

# 2. Concise active-rules.md traceability & bloat budget
active_bytes = len(active.encode('utf-8'))
active_lines = len(active.splitlines())
cited_ids = sorted(set(re.findall(r'\b(R(?:-ONCE|[0-9]+[a-z]?))\b', active)))
untraced = sorted(set(cited_ids) - set(count))
bloat_failed = active_bytes > ACTIVE_MAX_BYTES or active_lines > ACTIVE_MAX_LINES

print(
    f'Active Owner Rules.md: {active_lines}/{ACTIVE_MAX_LINES} lines | '
    f'{active_bytes}/{ACTIVE_MAX_BYTES} bytes | '
    f'{len(cited_ids)} R-IDs cited | {len(untraced)} untraced'
)
if untraced:
    print('UNTRACED R-IDs in Active Owner Rules.md (missing from Decisions Log.md):', ' '.join(untraced))
if active_bytes > ACTIVE_MAX_BYTES:
    print(f'BLOAT: Active Owner Rules.md is {active_bytes} bytes (limit {ACTIVE_MAX_BYTES})')
if active_lines > ACTIVE_MAX_LINES:
    print(f'BLOAT: Active Owner Rules.md is {active_lines} lines (limit {ACTIVE_MAX_LINES})')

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

failed = bool((not entries) or doubled or untraced or bloat_failed or exact_failed)
sys.exit(1 if failed else 0)
