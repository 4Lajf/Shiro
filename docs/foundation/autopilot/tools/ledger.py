#!/usr/bin/env python
"""The ledger: every finding, fault, hand-over, promise, question, order,
decision and note of an unattended stretch, one JSON object per line in
docs/foundation/autopilot/ledger.jsonl. This tool is the only writer.

  ledger.py add --who <name> --kind <kind> --text "..." --source "..."   prints the new id
  ledger.py set <id> --state <state> --ref "..." [--by owner]
  ledger.py check [--max-age-min 60]
  ledger.py list [--state <state>] [--who <name>]
  ledger.py stats

Kinds: finding fault handover promise question order decision note.
States: open listed done yours dropped. A state other than open needs --ref:
listed = the work-list item id, done = the proof, yours = the confirm-page
question id, dropped = the reason (only with --by owner).

The ledger is exempt from the stop flag: findings can always be written.
Exit codes: 0 fine, 1 the check failed or the change was refused,
3 bad usage, 4 the tool itself broke.
Folder: --root <autopilot folder>, or the environment AUTOPILOT_DIR, else the
folder above this file.
"""
import argparse
import datetime as dt
import io
import json
import os
import re
import sys
import time
from pathlib import Path

KINDS = ('finding', 'fault', 'handover', 'promise', 'question', 'order', 'decision', 'note')
STATES = ('open', 'listed', 'done', 'yours', 'dropped')
REQUIRED = ('id', 'at', 'who', 'kind', 'text', 'source', 'state', 'ref')
REF_MEANS = {
    'listed': 'the work-list item it was put on',
    'done': 'the proof',
    'yours': 'the question id on the confirm page',
    'dropped': 'the reason it is dropped',
}
LOCK_STALE_S = 120


# ---- the few helpers every tool of the kit repeats (kept here on purpose) ----

def autopilot_dir(arg=None):
    if arg:
        return Path(arg).resolve()
    env = os.environ.get('AUTOPILOT_DIR')
    if env:
        return Path(env).resolve()
    return Path(__file__).resolve().parents[1]


def now_local():
    return dt.datetime.now().astimezone()


def iso_now():
    return now_local().isoformat(timespec='seconds')


def parse_time(text):
    t = dt.datetime.fromisoformat(str(text).replace('Z', '+00:00'))
    if t.tzinfo is None:
        t = t.astimezone()
    return t


def take_lock(adir):
    state = adir / 'state'
    state.mkdir(parents=True, exist_ok=True)
    lock = state / 'autopilot.lock'
    deadline = time.time() + 30
    while time.time() < deadline:
        try:
            fd = os.open(str(lock), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            os.write(fd, json.dumps({'pid': os.getpid(), 'started': iso_now()}).encode('utf-8'))
            os.close(fd)
            return lock
        except FileExistsError:
            try:
                if time.time() - os.stat(str(lock)).st_mtime > LOCK_STALE_S:
                    os.remove(str(lock))  # its holder died: a write takes milliseconds
                    continue
            except OSError:
                pass
            time.sleep(0.1)
    return None


def drop_lock(lock):
    try:
        os.remove(str(lock))
    except OSError:
        pass


def write_atomic(path, text):
    tmp = Path(str(path) + '.tmp%d' % os.getpid())
    with io.open(str(tmp), 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    for attempt in range(40):  # Windows: another process may hold the file open a moment
        try:
            os.replace(str(tmp), str(path))
            return
        except PermissionError:
            if attempt == 39:
                os.remove(str(tmp))
                raise
            time.sleep(0.2)


class Usage(Exception):
    pass


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Usage(message)


def say(line):
    print(line)


# ---- the ledger ----

def ledger_path(adir):
    return adir / 'ledger.jsonl'


def read_ledger(adir):
    """Returns (entries, problems). An entry is (line number, dict)."""
    path = ledger_path(adir)
    entries, problems = [], []
    if not path.exists():
        return entries, problems
    with io.open(str(path), encoding='utf-8', errors='replace') as f:
        for n, raw in enumerate(f, 1):
            line = raw.strip()
            if not line:
                continue
            try:
                e = json.loads(line)
            except ValueError:
                problems.append('line %d of the ledger is not readable (it is not one complete record)' % n)
                continue
            if not isinstance(e, dict):
                problems.append('line %d of the ledger is not a record' % n)
                continue
            missing = [k for k in REQUIRED if k not in e]
            if missing:
                problems.append('line %d of the ledger lacks the field(s) %s' % (n, ', '.join(missing)))
                continue
            if not re.fullmatch(r'L\d{4,}', str(e['id'])):
                problems.append('line %d of the ledger has a wrong entry number "%s"' % (n, e['id']))
                continue
            if e['kind'] not in KINDS:
                problems.append('entry %s has an unknown kind "%s"' % (e['id'], e['kind']))
            if e['state'] not in STATES:
                problems.append('entry %s has an unknown state "%s"' % (e['id'], e['state']))
            try:
                parse_time(e['at'])
            except (ValueError, TypeError):
                problems.append('entry %s has an unreadable time "%s"' % (e['id'], e['at']))
            if e['state'] in REF_MEANS and not str(e.get('ref') or '').strip():
                problems.append('entry %s is marked %s but does not say %s' % (e['id'], e['state'], REF_MEANS[e['state']]))
            entries.append((n, e))
    seen = {}
    for n, e in entries:
        if e['id'] in seen:
            problems.append('entry number %s is used twice (lines %d and %d)' % (e['id'], seen[e['id']], n))
        seen[e['id']] = n
    return entries, problems


def next_id(adir):
    best = 0
    path = ledger_path(adir)
    if path.exists():
        with io.open(str(path), encoding='utf-8', errors='replace') as f:
            for m in re.finditer(r'"id"\s*:\s*"L(\d+)"', f.read()):
                best = max(best, int(m.group(1)))
    return 'L%04d' % (best + 1)


def short(text, n=160):
    t = ' '.join(str(text).split())
    return t if len(t) <= n else t[:n - 3] + '...'


def cmd_add(adir, a):
    if a.kind not in KINDS:
        say('refused: the kind "%s" is not one of: %s' % (a.kind, ', '.join(KINDS)))
        return 1
    for name in ('who', 'text', 'source'):
        if not str(getattr(a, name) or '').strip():
            say('refused: --%s is empty; every entry says who, what and where it came from' % name)
            return 1
    lock = take_lock(adir)
    if not lock:
        say('could not take the write lock for 30 seconds; nothing was written')
        return 4
    try:
        eid = next_id(adir)
        entry = {'id': eid, 'at': iso_now(), 'who': a.who.strip(), 'kind': a.kind, 'text': a.text.strip(),
                 'source': a.source.strip(), 'state': 'open', 'ref': ''}
        path = ledger_path(adir)
        prefix = ''
        if path.exists() and path.stat().st_size:
            with io.open(str(path), 'rb') as f:
                f.seek(-1, os.SEEK_END)
                if f.read(1) != b'\n':
                    prefix = '\n'
        with io.open(str(path), 'a', encoding='utf-8', newline='\n') as f:
            f.write(prefix + json.dumps(entry, ensure_ascii=False) + '\n')
    finally:
        drop_lock(lock)
    say(eid)
    return 0


def cmd_set(adir, a):
    if a.state not in STATES:
        say('refused: the state "%s" is not one of: %s' % (a.state, ', '.join(STATES)))
        return 1
    ref = (a.ref or '').strip()
    if a.state in REF_MEANS and not ref:
        say('refused: marking an entry %s needs --ref with %s' % (a.state, REF_MEANS[a.state]))
        return 1
    if a.state == 'dropped' and (a.by or '').strip().lower() != 'owner':
        say('refused: only the owner may drop an entry (give --by owner with his reason in --ref)')
        return 1
    if a.state == 'listed':
        wl = adir / 'weekend-list.json'
        if wl.exists():
            try:
                with io.open(str(wl), encoding='utf-8') as f:
                    ids = {str(i.get('id')) for i in json.load(f).get('items', [])}
            except (ValueError, AttributeError):
                ids = None
            if ids is not None and ref not in ids:
                say('refused: the work list has no item "%s"' % ref)
                return 1
    lock = take_lock(adir)
    if not lock:
        say('could not take the write lock for 30 seconds; nothing was changed')
        return 4
    try:
        path = ledger_path(adir)
        if not path.exists():
            say('refused: the ledger is empty, there is no entry %s' % a.id)
            return 1
        with io.open(str(path), encoding='utf-8', errors='replace') as f:
            lines = f.read().split('\n')
        hit = None
        for i, raw in enumerate(lines):
            if not raw.strip():
                continue
            try:
                e = json.loads(raw)
            except ValueError:
                continue
            if isinstance(e, dict) and e.get('id') == a.id:
                hit = (i, e)
        if hit is None:
            say('refused: there is no entry %s in the ledger' % a.id)
            return 1
        i, e = hit
        hist = e.get('history') or []
        hist.append({'at': iso_now(), 'from': e.get('state'), 'to': a.state, 'ref': ref, 'by': (a.by or '').strip()})
        e['history'] = hist
        e['state'] = a.state
        e['ref'] = ref if a.state != 'open' else ''
        lines[i] = json.dumps(e, ensure_ascii=False)
        text = '\n'.join(lines)
        if not text.endswith('\n'):
            text += '\n'
        write_atomic(path, text)
    finally:
        drop_lock(lock)
    say('%s is now %s' % (a.id, a.state))
    return 0


def cmd_check(adir, a):
    entries, problems = read_ledger(adir)
    limit = dt.timedelta(minutes=a.max_age_min)
    now = now_local()
    for n, e in entries:
        if e.get('state') != 'open':
            continue
        try:
            age = now - parse_time(e['at'])
        except (ValueError, TypeError):
            continue
        if age > limit:
            problems.append('entry %s (%s by %s, %d minutes old) is still not placed: put it on the list, mark it done with proof, or give it to the owner: "%s"'
                            % (e['id'], e['kind'], e['who'], age.total_seconds() // 60, short(e['text'], 100)))
    for p in problems:
        say(p)
    if problems:
        return 1
    say('ledger fine: %d entries, none left unplaced for more than %d minutes' % (len(entries), a.max_age_min))
    return 0


def cmd_list(adir, a):
    entries, problems = read_ledger(adir)
    shown = 0
    for n, e in entries:
        if a.state and e.get('state') != a.state:
            continue
        if a.who and e.get('who') != a.who:
            continue
        ref = (' -> ' + str(e.get('ref'))) if e.get('ref') else ''
        say('%s  %s  %-8s %-7s %s%s  [%s; from %s]' % (e['id'], str(e['at'])[:16].replace('T', ' '), e['kind'], e['state'],
                                                     short(e['text']), ref, e['who'], short(e['source'], 60)))
        shown += 1
    say('%d entr%s shown' % (shown, 'y' if shown == 1 else 'ies'))
    for p in problems:
        say('note: ' + p)
    return 0


def cmd_stats(adir, a):
    entries, problems = read_ledger(adir)
    per_day, per_kind, per_state = {}, {}, {}
    for n, e in entries:
        day = str(e.get('at'))[:10]
        per_day[day] = per_day.get(day, 0) + 1
        per_kind[e.get('kind')] = per_kind.get(e.get('kind'), 0) + 1
        per_state[e.get('state')] = per_state.get(e.get('state'), 0) + 1
    say('%d entries in the ledger' % len(entries))
    say('per day: ' + (', '.join('%s %d' % kv for kv in sorted(per_day.items())) or 'none'))
    say('per kind: ' + (', '.join('%s %d' % kv for kv in sorted(per_kind.items())) or 'none'))
    say('per state: ' + (', '.join('%s %d' % kv for kv in sorted(per_state.items())) or 'none'))
    for p in problems:
        say('note: ' + p)
    return 0


def build_parser():
    p = Parser(prog='ledger.py', description='The ledger of an unattended stretch (only writer of ledger.jsonl).')
    p.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = p.add_subparsers(dest='cmd', parser_class=Parser)
    s = sub.add_parser('add', help='add one entry; prints its id')
    s.add_argument('--who', required=True)
    s.add_argument('--kind', required=True, help='/'.join(KINDS))
    s.add_argument('--text', required=True)
    s.add_argument('--source', required=True)
    s = sub.add_parser('set', help='change the state of one entry')
    s.add_argument('id')
    s.add_argument('--state', required=True, help='/'.join(STATES))
    s.add_argument('--ref', default='')
    s.add_argument('--by', default='')
    s = sub.add_parser('check', help='fail on entries left open too long and on unreadable lines')
    s.add_argument('--max-age-min', type=int, default=60)
    s = sub.add_parser('list', help='show entries')
    s.add_argument('--state')
    s.add_argument('--who')
    sub.add_parser('stats', help='entries per day, per kind, per state')
    return p


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    p = build_parser()
    try:
        a = p.parse_args(argv)
    except Usage as e:
        say('bad usage: %s (see --help)' % e)
        return 3
    if not a.cmd:
        p.print_help()
        return 3
    adir = autopilot_dir(a.root)
    try:
        return {'add': cmd_add, 'set': cmd_set, 'check': cmd_check, 'list': cmd_list, 'stats': cmd_stats}[a.cmd](adir, a)
    except Exception as e:  # the tool itself broke: never counts as a pass
        say('the ledger tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
