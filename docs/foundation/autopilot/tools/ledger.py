#!/usr/bin/env python
"""The ledger: every finding, fault, hand-over, promise, question, order,
decision and note of an unattended stretch, one JSON object per line in
docs/foundation/autopilot/ledger.jsonl. This tool is the only writer.

  ledger.py add --who <name> --kind <kind> --text "..." --source "..."   prints the new id
  ledger.py set <id> --state <state> --ref "..." [--by owner]
  ledger.py check [--max-age-min 60]
  ledger.py list [--state <state>] [--who <name>]
  ledger.py stats
  ledger.py states [--how read|reported]

Kinds: finding fault handover promise question order decision note.
States: open listed done yours dropped. A state other than open needs --ref:
listed = an item id of the weekend list, or an item number of the open-work
list docs/foundation/04-open-work.md (such as 9.47 or 3.11; it must exist
there as an item line "- **9.47 ..."), or the word to-list for new work the
coordinator writes into the open-work list at the next hourly state commit
(to-list counts as placed for 3 hours, then check fails on it);
done = the proof: a file that exists, or an item of the weekend list that is
done (a word like "ok" is refused); yours = the confirm-page question id,
dropped = the reason (only with --by owner).
A new entry of kind note, handover or decision says how something stands, so
it needs --read-from or --reported-by (older entries stay valid).

Read or reported (guardrail G16): an entry that says how something stands
("the goal is cleared", "the job is running") carries one of two marks, on add
or on set:
  --read-from <where> [--read-at <ISO time>]   read by the writer: a file, a
      saved command output, a live read kept with the proofs; --read-at
      defaults to now. A path under the repos or the state folder must exist.
  --reported-by <who>                           told by someone else; the entry
      then carries the words "not checked".
Either one marks the entry as stating a state (field is_state). --is-state
alone is refused: a state needs one of the two marks. `check` fails on an
entry marked as a state with neither mark. Entries without is_state (all
older ones) are not states and need no mark.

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

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402  (the kit's one clock: AUTOPILOT_NOW when set)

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
NOT_CHECKED = 'not checked'
STATE_KINDS = ('note', 'handover', 'decision')   # new entries of these kinds must say where it was read or who said it
TO_LIST = 'to-list'          # listed, to be written into the open-work list at the next hourly state commit
TO_LIST_HOURS = 3
OPEN_WORK_NUMBER = r'\d+\.\d+[a-z]?'
OPEN_WORK_ITEM = re.compile(r'^\s*[-*]\s+\*\*(' + OPEN_WORK_NUMBER + r')\b', re.M)
FUTURE_SLACK = dt.timedelta(minutes=5)


# ---- the few helpers every tool of the kit repeats (kept here on purpose) ----

def autopilot_dir(arg=None):
    if arg:
        return Path(arg).resolve()
    env = os.environ.get('AUTOPILOT_DIR')
    if env:
        return Path(env).resolve()
    return Path(__file__).resolve().parents[1]


def now_local():
    return clock.now()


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
            if e.get('is_state'):
                why = mark_problem(e.get('mark'))
                if why:
                    problems.append('entry %s states how something stands but %s' % (e['id'], why))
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


# ---- read or reported (G16) ----

def mark_problem(mark):
    """For a stored mark: None when it is a complete READ or REPORTED mark, else what is missing."""
    if not isinstance(mark, dict):
        return 'says neither where it was read nor who reported it'
    how = mark.get('how')
    if how == 'read':
        if not str(mark.get('where') or '').strip():
            return 'its read mark does not say where it was read'
        try:
            parse_time(mark.get('when'))
        except (ValueError, TypeError):
            return 'its read mark does not say when it was read'
        return None
    if how == 'reported':
        if not str(mark.get('who') or '').strip():
            return 'its reported mark does not say who reported it'
        if mark.get('checked') != NOT_CHECKED:
            return 'its reported mark lacks the words "%s"' % NOT_CHECKED
        return None
    return 'says neither where it was read nor who reported it'


def read_config(adir):
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        p = adir / name
        if p.exists():
            try:
                with io.open(str(p), encoding='utf-8') as f:
                    part = json.load(f)
                if isinstance(part, dict):
                    cfg.update({k: v for k, v in part.items() if v not in (None, '')})
            except (ValueError, OSError):
                pass
    return cfg


def guarded_roots(adir):
    """The folders where a named source must really exist: both repos and the state folder."""
    cfg = read_config(adir)
    roots = [os.environ.get('AUTOPILOT_APP_REPO') or str(Path(__file__).resolve().parents[4]),
             cfg.get('server_repo') or os.environ.get('AUTOPILOT_SERVER_REPO') or '',
             str(adir / 'state')]
    return [Path(r).resolve() for r in roots if r]


def open_work_numbers(adir):
    """The item numbers of docs/foundation/04-open-work.md (lines like "- **9.47 Title**"), or None when unreadable."""
    p = guarded_roots(adir)[0] / 'docs' / 'foundation' / '04-open-work.md'
    try:
        with io.open(str(p), encoding='utf-8', errors='replace') as f:
            return set(OPEN_WORK_ITEM.findall(f.read()))
    except OSError:
        return None


def listed_at(e):
    """When the entry was last marked listed (its history, else its own time)."""
    for step in reversed(e.get('history') or []):
        if isinstance(step, dict) and step.get('to') == 'listed':
            return step.get('at')
    return e.get('at')


def done_ref_problem(adir, ref):
    """None when `ref` names an existing file (the proof) or an item of the weekend list that is done."""
    if not ref:
        return None  # handled by the "needs --ref" rule
    wl = adir / 'weekend-list.json'
    if wl.exists():
        try:
            with io.open(str(wl), encoding='utf-8') as f:
                items = {str(i.get('id')): i for i in json.load(f).get('items', [])}
        except (ValueError, AttributeError, OSError):
            items = {}
        if ref in items:
            if items[ref].get('state') == 'done':
                return None
            return 'item %s is %s, not done; an entry is done only with a proof file or a done item' % (
                ref, items[ref].get('state') or 'todo')
    p = as_local_path(ref)
    candidates = [p] if p.is_absolute() else [Path.cwd() / p, guarded_roots(adir)[0] / p, adir / p]
    if any(c.is_file() for c in candidates):
        return None
    return ('"%s" is neither a file that exists nor an item of the weekend list that is done; give the proof file '
            '(a log, a saved read) or the done item' % ref)


def looks_like_path(text):
    if re.match(r'^[a-z][a-z0-9+.-]*://', text, re.I):
        return False  # a web link
    return bool(re.match(r'^[A-Za-z]:[\\/]', text) or text.startswith(('/', './', '../', '~', '.\\', '..\\'))
                or '/' in text or '\\' in text)


def as_local_path(text):
    t = os.path.expanduser(text.strip())
    m = re.match(r'^/([A-Za-z])(/.*)?$', t)  # Git Bash form /d/Projekty
    if m:
        t = m.group(1).upper() + ':' + (m.group(2) or '/')
    return Path(t)


def is_under(path, root):
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


def make_mark(adir, a):
    """From --read-from/--read-at/--reported-by: (mark or None, refusal or None, note or None)."""
    read_from = (getattr(a, 'read_from', None) or '').strip()
    read_at = (getattr(a, 'read_at', None) or '').strip()
    reported_by = (getattr(a, 'reported_by', None) or '').strip()
    if getattr(a, 'read_from', None) is not None and not read_from:
        return None, '--read-from is empty: say where it was read', None
    if getattr(a, 'reported_by', None) is not None and not reported_by:
        return None, '--reported-by is empty: say who reported it', None
    if read_from and reported_by:
        return None, 'give either --read-from (read it yourself) or --reported-by (told by someone), not both', None
    if read_at and not read_from:
        return None, '--read-at needs --read-from', None
    if reported_by:
        return {'how': 'reported', 'who': reported_by, 'checked': NOT_CHECKED}, None, None
    if not read_from:
        return None, None, None
    when = iso_now()
    if read_at:
        try:
            t = parse_time(read_at)
        except (ValueError, TypeError):
            return None, '--read-at "%s" is not a time (write it like 2026-11-14T10:30:00+01:00)' % read_at, None
        if t - now_local() > FUTURE_SLACK:
            return None, '--read-at "%s" is in the future' % read_at, None
        when = t.isoformat(timespec='seconds')
    where, note = read_from, None
    if looks_like_path(read_from):
        p = as_local_path(read_from)
        candidates = [p] if p.is_absolute() else [Path.cwd() / p, guarded_roots(adir)[0] / p, adir / p]
        hit = next((c for c in candidates if c.exists()), None)
        if hit is not None:
            where = hit.resolve().as_posix()
        elif not p.is_absolute():
            return None, 'the place it was read, %s, does not exist (looked from here, the app repo and the autopilot folder)' % read_from, None
        else:
            full = p.resolve()
            if any(is_under(full, r) for r in guarded_roots(adir)):
                return None, 'the place it was read, %s, does not exist' % full.as_posix(), None
            note = 'note: %s is outside the repos and the state folder; nobody checked that it exists' % full.as_posix()
    return {'how': 'read', 'where': where, 'when': when}, None, note


def mark_words(mark):
    if not isinstance(mark, dict):
        return 'neither read nor reported'
    if mark.get('how') == 'read':
        return 'read in %s at %s' % (mark.get('where'), str(mark.get('when'))[:16].replace('T', ' '))
    if mark.get('how') == 'reported':
        return 'reported by %s, %s' % (mark.get('who'), NOT_CHECKED)
    return 'neither read nor reported'


def cmd_add(adir, a):
    if a.kind not in KINDS:
        say('refused: the kind "%s" is not one of: %s' % (a.kind, ', '.join(KINDS)))
        return 1
    for name in ('who', 'text', 'source'):
        if not str(getattr(a, name) or '').strip():
            say('refused: --%s is empty; every entry says who, what and where it came from' % name)
            return 1
    mark, refusal, note = make_mark(adir, a)
    if refusal:
        say('refused: ' + refusal)
        return 1
    if a.is_state and mark is None:
        say('refused: an entry that states how something stands needs --read-from (where you read it) or --reported-by (who told you)')
        return 1
    if a.kind in STATE_KINDS and mark is None:
        say('refused: a %s says how something stands, so it needs --read-from (where you read it) or --reported-by '
            '(who told you; it is then marked "not checked")' % a.kind)
        return 1
    lock = take_lock(adir)
    if not lock:
        say('could not take the write lock for 30 seconds; nothing was written')
        return 4
    try:
        eid = next_id(adir)
        entry = {'id': eid, 'at': iso_now(), 'who': a.who.strip(), 'kind': a.kind, 'text': a.text.strip(),
                 'source': a.source.strip(), 'state': 'open', 'ref': ''}
        if mark is not None:
            entry['is_state'] = True
            entry['mark'] = mark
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
    if note:
        say(note)
    return 0


def cmd_set(adir, a):
    if a.state not in STATES:
        say('refused: the state "%s" is not one of: %s' % (a.state, ', '.join(STATES)))
        return 1
    ref = (a.ref or '').strip()
    if a.state in REF_MEANS and not ref:
        say('refused: marking an entry %s needs --ref with %s' % (a.state, REF_MEANS[a.state]))
        return 1
    if a.state == 'done':
        why = done_ref_problem(adir, ref)
        if why:
            say('refused: ' + why)
            return 1
    if a.state == 'dropped' and (a.by or '').strip().lower() != 'owner':
        say('refused: only the owner may drop an entry (give --by owner with his reason in --ref)')
        return 1
    if a.state == 'listed' and ref != TO_LIST:
        wl = adir / 'weekend-list.json'
        if wl.exists():
            try:
                with io.open(str(wl), encoding='utf-8') as f:
                    ids = {str(i.get('id')) for i in json.load(f).get('items', [])}
            except (ValueError, AttributeError):
                ids = None
            if ids is not None and ref not in ids:
                numbers = open_work_numbers(adir)
                if not (re.fullmatch(OPEN_WORK_NUMBER, ref) and numbers is not None and ref in numbers):
                    if re.fullmatch(OPEN_WORK_NUMBER, ref):
                        say('refused: the open-work list has no item %s (%s)' % (ref, 'it cannot be read' if numbers is None else 'look for "- **%s " in it' % ref))
                    else:
                        say('refused: "%s" is neither an item of the weekend list nor a number of the open-work list; '
                            'for new work give --ref %s and write it into the open-work list within %d hours' % (ref, TO_LIST, TO_LIST_HOURS))
                    return 1
    mark, refusal, note = make_mark(adir, a)
    if refusal:
        say('refused: ' + refusal)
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
        if a.is_state and mark is None and mark_problem(e.get('mark')):
            say('refused: an entry that states how something stands needs --read-from (where you read it) or --reported-by (who told you)')
            return 1
        hist = e.get('history') or []
        step = {'at': iso_now(), 'from': e.get('state'), 'to': a.state, 'ref': ref, 'by': (a.by or '').strip()}
        if mark is not None:
            step['mark_was'] = e.get('mark')
            e['is_state'] = True
            e['mark'] = mark
        elif a.is_state:
            e['is_state'] = True
        hist.append(step)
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
    say('%s is now %s' % (a.id, a.state) + ('; ' + mark_words(mark) if mark is not None else ''))
    if note:
        say(note)
    return 0


def cmd_check(adir, a):
    entries, problems = read_ledger(adir)
    limit = dt.timedelta(minutes=a.max_age_min)
    now = now_local()
    for n, e in entries:
        if e.get('state') == 'listed' and str(e.get('ref') or '').strip() == TO_LIST:
            try:
                waited = now - parse_time(listed_at(e))
            except (ValueError, TypeError):
                waited = None
            if waited is None or waited > dt.timedelta(hours=TO_LIST_HOURS):
                problems.append('entry %s was to be written into the open-work list %s and is still not there: write it '
                                'in, then mark it listed with its number: "%s"'
                                % (e['id'], 'at an unknown time' if waited is None else '%d minutes ago' % (waited.total_seconds() // 60),
                                   short(e['text'], 100)))
            continue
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


def cmd_states(adir, a):
    entries, problems = read_ledger(adir)
    shown = 0
    for n, e in entries:
        if not e.get('is_state'):
            continue
        how = (e.get('mark') or {}).get('how') if isinstance(e.get('mark'), dict) else None
        if a.how and how != a.how:
            continue
        say('%s  %s  %s  [%s]' % (e['id'], str(e['at'])[:16].replace('T', ' '), short(e['text']), mark_words(e.get('mark'))))
        shown += 1
    say('%d state%s shown' % (shown, '' if shown == 1 else 's'))
    for p in problems:
        say('note: ' + p)
    return 0


def add_mark_args(s):
    s.add_argument('--read-from', help='where you read it yourself: a file, a saved command output, a live read kept with the proofs')
    s.add_argument('--read-at', help='when you read it (ISO time; default now)')
    s.add_argument('--reported-by', help='who told you; the entry then carries the words "not checked"')
    s.add_argument('--is-state', action='store_true', help='the entry states how something stands (needs one of the two marks)')


def build_parser():
    p = Parser(prog='ledger.py', description='The ledger of an unattended stretch (only writer of ledger.jsonl).')
    p.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = p.add_subparsers(dest='cmd', parser_class=Parser)
    s = sub.add_parser('add', help='add one entry; prints its id')
    s.add_argument('--who', required=True)
    s.add_argument('--kind', required=True, help='/'.join(KINDS))
    s.add_argument('--text', required=True)
    s.add_argument('--source', required=True)
    add_mark_args(s)
    s = sub.add_parser('set', help='change the state of one entry')
    s.add_argument('id')
    s.add_argument('--state', required=True, help='/'.join(STATES))
    s.add_argument('--ref', default='')
    s.add_argument('--by', default='')
    add_mark_args(s)
    s = sub.add_parser('check', help='fail on entries left open too long and on unreadable lines')
    s.add_argument('--max-age-min', type=int, default=60)
    s = sub.add_parser('list', help='show entries')
    s.add_argument('--state')
    s.add_argument('--who')
    sub.add_parser('stats', help='entries per day, per kind, per state')
    s = sub.add_parser('states', help='entries that state how something stands, each with where it was read or who reported it')
    s.add_argument('--how', choices=('read', 'reported'))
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
        return {'add': cmd_add, 'set': cmd_set, 'check': cmd_check, 'list': cmd_list, 'stats': cmd_stats,
                'states': cmd_states}[a.cmd](adir, a)
    except Exception as e:  # the tool itself broke: never counts as a pass
        say('the ledger tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
