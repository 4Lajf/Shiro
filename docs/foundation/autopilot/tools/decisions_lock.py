"""The decisions lock: records the words of every rule in 02-decisions.md and fails when one changes.

Usage:
  decisions_lock.py snapshot [--repo <app repo>] [--decisions <file>] [--lock <file>] [--replace]
  decisions_lock.py check    [--repo <app repo>] [--decisions <file>] [--lock <file>]
  decisions_lock.py compare  --old <file> --new <file>

A rule line is a line that holds "· R<id> ·", "· N<id>" or "· W<id>". Its locked text is everything before
" · STATE:" (the whole line when it has no STATE part). Only the STATE part may change during an unattended
stretch: `check` fails on a rule whose words changed, a rule that is gone and a rule that was added, one line each,
naming the rule. `compare` does the same between two copies of the page (the gate uses it on commits).

The record is decisions.lock.json in the autopilot folder: {made_at, source, rules: [{key, id, line, sha256,
text}]}. A rule id seen twice is keyed "<id>#2" for its second line. `snapshot` refuses to overwrite an existing
record unless --replace is given.

Which page: --decisions wins; else <--repo>/docs/foundation/02-decisions.md; else config.json's app_repo; else
the repo this tool sits in.

Exit codes: 0 fine, 1 a rule changed (or no record), 3 bad usage, 4 the tool itself broke.
Environment: AUTOPILOT_DIR overrides the autopilot folder.
"""
import argparse
import hashlib
import json
import os
import re
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402  (the kit's one clock: AUTOPILOT_NOW when set)

TOOLS = Path(__file__).resolve().parent
REPO_ROOT = TOOLS.parents[3]
PAGE = 'docs/foundation/02-decisions.md'
ARCHIVE_PAGE = 'docs/foundation/archive/02-decisions-log.md'
RULE_ID = re.compile(r'· (R\d+[a-z]?) ·|· ([NW]\d+[a-z]?)\b')


def _resolve_repo_page(root):
    p = Path(root) / ARCHIVE_PAGE
    return p if p.exists() else Path(root) / PAGE


def autopilot_dir():
    return Path(os.environ.get('AUTOPILOT_DIR') or TOOLS.parent)


def config():
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        p = autopilot_dir() / name
        if p.exists():
            try:
                cfg.update(json.loads(p.read_text(encoding='utf-8')))
            except ValueError:
                pass
    return cfg


def page_path(a):
    if getattr(a, 'decisions', None):
        return Path(a.decisions)
    if getattr(a, 'repo', None):
        return _resolve_repo_page(a.repo)
    app = config().get('app_repo')
    return _resolve_repo_page(app) if app else _resolve_repo_page(REPO_ROOT)


def lock_path(a):
    return Path(a.lock) if getattr(a, 'lock', None) else autopilot_dir() / 'decisions.lock.json'


def parse(text):
    """Returns {key: {id, line, text}} for every rule line of the page's text."""
    rules = {}
    seen = {}
    for n, raw in enumerate(text.split('\n'), 1):
        raw = raw.rstrip('\r')
        m = RULE_ID.search(raw)
        if not m:
            continue
        rid = m.group(1) or m.group(2)
        seen[rid] = seen.get(rid, 0) + 1
        key = rid if seen[rid] == 1 else '%s#%d' % (rid, seen[rid])
        locked = raw.split(' · STATE:', 1)[0].rstrip()
        rules[key] = {'id': rid, 'line': n, 'text': locked}
    return rules


def short(text, n=90):
    text = re.sub(r'\*\*', '', text).lstrip('- ').strip()
    return text if len(text) <= n else text[:n - 3] + '...'


def differences(old, new):
    """old, new: {key: {id, line, text}}. One plain line per difference."""
    out = []
    for key, r in old.items():
        if key not in new:
            out.append('rule %s was removed from the decisions page (it said: %s)' % (key, short(r['text'])))
        elif new[key]['text'] != r['text']:
            out.append('rule %s changed its words on line %d (it said: %s)' % (key, new[key]['line'],
                                                                             short(r['text'])))
    for key, r in new.items():
        if key not in old:
            out.append('rule %s was added on line %d; no new decision may be added while the owner is away (%s)'
                       % (key, r['line'], short(r['text'])))
    return out


def read_text(path):
    return Path(path).read_text(encoding='utf-8') if Path(path).exists() else ''


def snapshot(a):
    page, lock = page_path(a), lock_path(a)
    if not page.exists():
        print('the decisions page is missing: %s' % page.as_posix())
        return 1
    if lock.exists() and not a.replace:
        print('a record of the decisions already exists; give --replace to overwrite it')
        return 1
    rules = parse(read_text(page))
    record = {
        'made_at': clock.iso_now(),
        'source': PAGE,
        'rules': [{'key': k, 'id': r['id'], 'line': r['line'],
                   'sha256': hashlib.sha256(r['text'].encode('utf-8')).hexdigest(), 'text': r['text']}
                  for k, r in rules.items()],
    }
    tmp = str(lock) + '.tmp%d' % os.getpid()
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(record, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, lock)
    print('recorded the words of %d rules' % len(rules))
    return 0


def check(a):
    page, lock = page_path(a), lock_path(a)
    if not lock.exists():
        print('the decisions have no record yet; the coordinator must run "decisions_lock.py snapshot" first')
        return 1
    if not page.exists():
        print('the decisions page is missing: %s' % page.as_posix())
        return 1
    record = json.loads(lock.read_text(encoding='utf-8'))
    old = {r['key']: {'id': r['id'], 'line': r['line'], 'text': r['text']} for r in record.get('rules', [])}
    diffs = differences(old, parse(read_text(page)))
    for line in diffs:
        print(line)
    if diffs:
        return 1
    print('all %d rules keep their words' % len(old))
    return 0


def compare(a):
    diffs = differences(parse(read_text(a.old)), parse(read_text(a.new)))
    for line in diffs:
        print(line)
    return 1 if diffs else 0


def utf8_output():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass


def main(argv=None):
    utf8_output()
    ap = argparse.ArgumentParser(prog='decisions_lock.py', description='Lock the words of the owner\'s rules.')
    sub = ap.add_subparsers(dest='cmd')
    for name in ('snapshot', 'check'):
        p = sub.add_parser(name)
        p.add_argument('--repo', help='the app repo (the page is docs/foundation/02-decisions.md in it)')
        p.add_argument('--decisions', help='the page itself')
        p.add_argument('--lock', help='the record file (default: decisions.lock.json in the autopilot folder)')
        if name == 'snapshot':
            p.add_argument('--replace', action='store_true', help='overwrite an existing record')
    c = sub.add_parser('compare')
    c.add_argument('--old', required=True)
    c.add_argument('--new', required=True)
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    try:
        return {'snapshot': snapshot, 'check': check, 'compare': compare}[a.cmd](a)
    except Exception as e:  # noqa: BLE001
        print('the decisions lock broke: %s' % type(e).__name__)
        return 4


if __name__ == '__main__':
    sys.exit(main())
