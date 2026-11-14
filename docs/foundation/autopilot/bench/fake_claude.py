"""The practice ground's `claude` (chats.py's AUTOPILOT_CLAUDE): starts, lists and stops made-up background chats in
<FAKE_CLAUDE_DIR>/listing.json, the way the real one answers `--bg -n <name>`, `agents --json` and `stop <id>`. No
chat ever runs."""
import json
import os
import sys
from pathlib import Path

here = Path(os.environ['FAKE_CLAUDE_DIR'])
a = sys.argv[1:]
listing = here / 'listing.json'
items = json.loads(listing.read_text(encoding='utf-8')) if listing.exists() else []
with open(str(here / 'claude-calls.jsonl'), 'a', encoding='utf-8') as f:
    f.write(json.dumps({'args': a, 'chat': os.environ.get('AUTOPILOT_CHAT')}) + '\n')
if a and a[0] == '--bg':
    name = a[a.index('-n') + 1]
    sid = 'ab%06d' % (len(items) + 1)
    items.append({'sessionId': sid + '-0000-0000', 'name': name, 'status': 'busy', 'kind': 'background'})
    listing.write_text(json.dumps(items), encoding='utf-8')
    print('Started background session %s' % sid)
elif a[:2] == ['agents', '--json']:
    print(json.dumps(items))
elif a and a[0] in ('stop', 'kill'):
    listing.write_text(json.dumps([e for e in items if not (e['sessionId'].startswith(a[1]) or e['name'] == a[1])]),
                       encoding='utf-8')
    print('stopped')
