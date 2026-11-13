"""The autopilot's stop flag: one file, state/STOP, that every tool which starts work obeys.

Usage:
  stopflag.py set --cause <word> --text "..." [--by <who>]
  stopflag.py clear --by owner|coordinator --why "..."
  stopflag.py status
  stopflag.py why

The flag is a JSON file {at, by, cause, text}. Every set and clear is also written, one JSON line each, to
state/stop-history.jsonl, so the reason a stop was lifted is kept.

A second `set` while the flag is up keeps the first cause (that is the one that matters) and only adds a line to
the history.

Exit codes: 0 fine (status: not stopped), 1 the action failed, 2 status: the flag is set, 3 bad usage,
4 the tool itself broke.

Other tools may import this file and call is_set(), read_flag(), set_flag(), clear_flag().
Environment: AUTOPILOT_DIR overrides the autopilot folder (tests use it); AUTOPILOT_NOW (an ISO time) overrides
the clock.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime
from pathlib import Path

TOOLS = Path(__file__).resolve().parent


def autopilot_dir():
    return Path(os.environ.get('AUTOPILOT_DIR') or TOOLS.parent)


def state_dir():
    d = autopilot_dir() / 'state'
    d.mkdir(parents=True, exist_ok=True)
    return d


def now():
    fixed = os.environ.get('AUTOPILOT_NOW')
    if fixed:
        t = datetime.fromisoformat(fixed)
        return t if t.tzinfo else t.astimezone()
    return datetime.now().astimezone()


def iso(t):
    return t.isoformat(timespec='seconds')


def plain_time(text):
    try:
        t = datetime.fromisoformat(text).astimezone()
        return t.strftime('%d %b %H:%M')
    except (TypeError, ValueError):
        return str(text)


class Lock:
    """A lock file holding the holder's pid and start time; a lock older than 120 s is taken over."""

    def __init__(self, target, stale=120, wait=30):
        self.path = str(target) + '.lock'
        self.stale, self.wait = stale, wait

    def __enter__(self):
        end = time.time() + self.wait
        while True:
            try:
                fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, json.dumps({'pid': os.getpid(), 'started': time.time()}).encode())
                os.close(fd)
                return self
            except FileExistsError:
                try:
                    if time.time() - os.stat(self.path).st_mtime > self.stale:
                        os.remove(self.path)
                        continue
                except OSError:
                    continue
                if time.time() > end:
                    raise RuntimeError('could not take the lock ' + self.path)
                time.sleep(0.05)

    def __exit__(self, *exc):
        try:
            os.remove(self.path)
        except OSError:
            pass


def flag_path():
    return state_dir() / 'STOP'


def history_path():
    return state_dir() / 'stop-history.jsonl'


def read_flag():
    p = flag_path()
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        # A flag file nobody can read is still a stop.
        return {'at': '', 'by': 'unknown', 'cause': 'unreadable', 'text': 'the stop file cannot be read'}


def is_set():
    return flag_path().exists()


def describe(flag):
    return 'STOPPED since %s by %s, cause %s: %s' % (
        plain_time(flag.get('at')), flag.get('by', '?'), flag.get('cause', '?'), flag.get('text', ''))


def _history(entry):
    with open(history_path(), 'a', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(entry, ensure_ascii=False) + '\n')


def set_flag(cause, text, by='watcher'):
    """Sets the flag. Returns (True, line) when it was set now, (False, line) when it was already set."""
    cause = (cause or 'unknown').strip()
    text = ' '.join((text or '').split())
    with Lock(flag_path()):
        entry = {'at': iso(now()), 'by': by, 'cause': cause, 'text': text}
        current = read_flag()
        if current is not None:
            _history(dict(entry, action='set-while-set'))
            return False, 'already ' + describe(current)
        tmp = str(flag_path()) + '.tmp%d' % os.getpid()
        with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(entry, ensure_ascii=False) + '\n')
        os.replace(tmp, flag_path())
        _history(dict(entry, action='set'))
        return True, describe(entry)


def clear_flag(by, why):
    with Lock(flag_path()):
        current = read_flag()
        if current is None:
            return False, 'the work was not stopped; nothing to clear'
        os.remove(flag_path())
        _history({'at': iso(now()), 'by': by, 'action': 'clear', 'why': ' '.join(why.split()),
                  'was': current})
        return True, 'stop lifted by %s: %s (it was: %s)' % (by, why, current.get('text', ''))


def history():
    p = history_path()
    out = []
    if p.exists():
        for line in p.read_text(encoding='utf-8').splitlines():
            try:
                out.append(json.loads(line))
            except ValueError:
                pass
    return out


def last_clear_time():
    """The time of the last clear, or None. Counters that must start afresh after a stop is lifted use it."""
    for e in reversed(history()):
        if e.get('action') == 'clear':
            try:
                return datetime.fromisoformat(e['at'])
            except (KeyError, ValueError):
                return None
    return None


def why_line():
    flag = read_flag()
    if flag is not None:
        return describe(flag)
    for e in reversed(history()):
        if e.get('action') == 'set':
            return 'not stopped now; the last stop was on %s, cause %s: %s' % (
                plain_time(e.get('at')), e.get('cause'), e.get('text'))
    return 'not stopped now, and nothing has stopped the work before'


def utf8_output():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass


def main(argv=None):
    utf8_output()
    ap = argparse.ArgumentParser(prog='stopflag.py', description='The autopilot stop flag (state/STOP).')
    sub = ap.add_subparsers(dest='cmd')
    s = sub.add_parser('set', help='stop the work')
    s.add_argument('--cause', required=True, help='one word: what tripped')
    s.add_argument('--text', required=True, help='one plain line')
    s.add_argument('--by', default='watcher')
    c = sub.add_parser('clear', help='lift the stop')
    c.add_argument('--by', required=True, choices=['owner', 'coordinator'])
    c.add_argument('--why', required=True)
    sub.add_parser('status', help='exit 0 when not stopped, 2 when stopped')
    sub.add_parser('why', help='the last cause in one line')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    try:
        if a.cmd == 'set':
            if not a.text.strip():
                print('a stop needs its reason in --text')
                return 3
            _, line = set_flag(a.cause, a.text, a.by)
            print(line)
            return 0
        if a.cmd == 'clear':
            if not a.why.strip():
                print('lifting a stop needs a reason in --why')
                return 3
            ok, line = clear_flag(a.by, a.why)
            print(line)
            return 0 if ok else 1
        if a.cmd == 'status':
            flag = read_flag()
            if flag is None:
                print('not stopped')
                return 0
            print(describe(flag))
            return 2
        if a.cmd == 'why':
            print(why_line())
            return 0
    except Exception as e:  # noqa: BLE001 - one plain line, then exit 4
        print('the stop-flag tool broke: %s' % type(e).__name__)
        return 4
    return 3


if __name__ == '__main__':
    sys.exit(main())
