#!/usr/bin/env python
"""The weekend's chats: the coordinator starts and stops worker and reviewer chats with this tool, and only with it
(the parallel weekend, R402; PLAN-v10 section A). The watcher runs `stop --workers` itself on the owner's STOP and on
every breaker except a heartbeat stop; it never stops the coordinator.

  chats.py start <area> [--prompt "..."] [--dry-run]
      starts a background chat named <area>-<n> (the next free number):
        claude --bg -n <area>-<n> --permission-mode auto --model claude-opus-5-5 --settings <heartbeat hook> "<start>"
      with AUTOPILOT_CHAT=<area>-<n> and AUTOPILOT_DIR in its environment (the heartbeat hook reads the first).
      Refused while the stop flag is set (exit 2) or when chats_max (config, default 12) worker chats run.
  chats.py review <item> [--dry-run]
      starts a read-only reviewer chat review-<n> for the item; it takes a review slot (no limit on how many run at
      once; one reviewer per item at a time). A slot is free again when its chat is gone, its heartbeat is older than
      45 min (not while a heartbeat stop is set), or the review file state/reviews/<item>.md was written after it.
  chats.py stop <name> | --workers | --all
      stops chats it started (claude stop <id>) and confirms each is gone from `claude agents --json`.
      --workers: every worker and reviewer chat; --all: every chat in the record, the coordinator too if registered.
  chats.py list
      the chats it started, their state and heartbeat age.
  chats.py register --name <name> --id <session id> [--kind coordinator]
      records a chat it did not start (the coordinator), so restart.py can tell a crash from a usage stop.
  chats.py inbox <name> [--add "text" --from <who>]
      prints a chat's waiting lines (and marks them read), or adds one.

Files (all under state/chats/): registry.json (one entry per chat: id, kind, area, item, started_at, state),
<name>.heartbeat (a timestamp, written by tools/hooks/post_heartbeat.py after every tool call of that chat),
<name>.inbox (one line per message, "<time> <from>: <text>") and <name>.inbox.read (how much of it was printed).
Every kit command a chat runs (train.py, worklist.py, boxq.py, hb.py) prints the chat's unread inbox lines first
(print_inbox below); nothing is ever typed into a chat.

The claude program: AUTOPILOT_CLAUDE (a JSON list of arguments, or one program path), else `claude` on the PATH.
Exit codes: 0 fine, 1 the action failed or was refused, 2 refused because the stop flag is set, 3 bad usage,
4 the tool itself broke. Environment: AUTOPILOT_DIR (the autopilot folder), AUTOPILOT_NOW (the clock).
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import clock  # noqa: E402

MODEL = 'claude-opus-5-5'
WORKER_KINDS = ('worker', 'reviewer')
REVIEW_SLOTS = None   # no limit on reviewers at once (the owner, 14 Nov: the two-reviewer limit was not his rule)
HEARTBEAT_STALE_MIN = 45
DEFAULT_CHATS_MAX = 12
GONE = ('exited', 'stopped', 'completed', 'done', 'dead', 'failed', 'killed', 'error')


# ---- small helpers (repeated in each tool on purpose) ----

def autopilot_dir(arg=None):
    return Path(arg or os.environ.get('AUTOPILOT_DIR') or TOOLS.parent).resolve()


def chats_dir(adir):
    d = Path(adir) / 'state' / 'chats'
    d.mkdir(parents=True, exist_ok=True)
    return d


def now():
    return clock.now()


def iso(t):
    return t.isoformat(timespec='seconds')


def parse_time(text):
    try:
        t = datetime.fromisoformat(str(text).replace('Z', '+00:00'))
        return t if t.tzinfo else t.astimezone()
    except (TypeError, ValueError):
        return None


def config(adir):
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        p = Path(adir) / name
        if p.exists():
            try:
                part = json.loads(p.read_text(encoding='utf-8'))
                if isinstance(part, dict):
                    cfg.update({k: v for k, v in part.items() if v not in (None, '')})
            except ValueError:
                pass
    return cfg


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except (FileNotFoundError, ValueError, OSError):
        return default


def write_json(path, data):
    tmp = str(path) + '.tmp%d' % os.getpid()
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    for attempt in range(40):
        try:
            os.replace(tmp, str(path))
            return
        except PermissionError:
            if attempt == 39:
                raise
            time.sleep(0.1)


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


def stop_flag(adir):
    p = Path(adir) / 'state' / 'STOP'
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {'cause': 'unreadable', 'text': 'the stop file cannot be read'}


def heartbeat_stop_only(adir):
    """True when the stop flag is set and every stop line since it went up has the cause heartbeat (a usage stop)."""
    flag = stop_flag(adir)
    if flag is None:
        return False
    lines = []
    p = Path(adir) / 'state' / 'stop-history.jsonl'
    if p.exists():
        for line in p.read_text(encoding='utf-8', errors='replace').splitlines():
            try:
                lines.append(json.loads(line))
            except ValueError:
                pass
    since = []
    for e in lines:
        if e.get('action') == 'clear':
            since = []
        elif e.get('action') in ('set', 'set-while-set'):
            since.append(e)
    causes = {e.get('cause') for e in since} or {flag.get('cause')}
    return causes == {'heartbeat'}


def safe_name(name):
    name = str(name or '').strip()
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,60}', name):
        raise ValueError('a chat name may hold only letters, digits, ".", "_" and "-": %r' % name)
    return name


# ---- heartbeats and inboxes (imported by train.py, worklist.py, looks.py) ----

def heartbeat_path(adir, name):
    return chats_dir(adir) / ('%s.heartbeat' % safe_name(name))


def write_heartbeat(adir, name):
    p = heartbeat_path(adir, name)
    tmp = str(p) + '.tmp%d' % os.getpid()
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        f.write(iso(now()) + '\n')
    os.replace(tmp, str(p))


def heartbeat_at(adir, name):
    try:
        return parse_time(heartbeat_path(adir, name).read_text(encoding='utf-8').strip())
    except (OSError, ValueError):
        return None


def heartbeat_stale(adir, name, minutes=HEARTBEAT_STALE_MIN):
    """True when the chat's heartbeat is older than `minutes` (or missing), except while a heartbeat stop is set
    (nobody is handed on during a usage stop)."""
    if heartbeat_stop_only(adir):
        return False
    at = heartbeat_at(adir, name)
    return at is None or now() - at > timedelta(minutes=minutes)


def inbox_add(adir, name, text, sender='kit'):
    p = chats_dir(adir) / ('%s.inbox' % safe_name(name))
    line = '%s %s: %s\n' % (now().strftime('%d %b %H:%M'), sender, ' '.join(str(text).split()))
    with Lock(p):
        with open(p, 'a', encoding='utf-8', newline='\n') as f:
            f.write(line)


def inbox_unread(adir, name, mark=True):
    p = chats_dir(adir) / ('%s.inbox' % safe_name(name))
    if not p.exists():
        return []
    pos_file = Path(str(p) + '.read')
    with Lock(p):
        data = p.read_bytes()
        try:
            pos = int(pos_file.read_text(encoding='utf-8').strip() or 0)
        except (OSError, ValueError):
            pos = 0
        if pos > len(data):
            pos = 0
        new = data[pos:].decode('utf-8', 'replace')
        if mark:
            pos_file.write_text(str(len(data)), encoding='utf-8')
    return [l for l in new.splitlines() if l.strip()]


def print_inbox(adir=None, name=None):
    """Prints the calling chat's unread inbox lines (AUTOPILOT_CHAT) and marks them read. Silent when there are none."""
    name = name or os.environ.get('AUTOPILOT_CHAT')
    if not name:
        return 0
    adir = autopilot_dir(adir)
    lines = inbox_unread(adir, name)
    for line in lines:
        print('inbox: ' + line)
    return len(lines)


# ---- the record of chats ----

def registry_path(adir):
    return chats_dir(adir) / 'registry.json'


def registry(adir):
    data = read_json(registry_path(adir), {})
    return data if isinstance(data, dict) else {}


def update_registry(adir, fn):
    p = registry_path(adir)
    with Lock(p):
        data = registry(adir)
        out = fn(data)
        write_json(p, data)
    return out


def live_workers(adir):
    """Names of the worker and reviewer chats the record shows running."""
    return sorted(n for n, e in registry(adir).items() if e.get('kind') in WORKER_KINDS and e.get('state') == 'running')


# ---- the claude program ----

def claude_cmd():
    raw = os.environ.get('AUTOPILOT_CLAUDE')
    if raw:
        try:
            v = json.loads(raw)
            if isinstance(v, list) and v and all(isinstance(x, str) for x in v):
                return v
        except ValueError:
            pass
        return [raw]
    found = shutil.which('claude')
    return [found or 'claude']


def run_claude(args, env=None, timeout=120):
    try:
        r = subprocess.run(claude_cmd() + list(args), capture_output=True, text=True, encoding='utf-8',
                           errors='replace', env=env, timeout=timeout, stdin=subprocess.DEVNULL)
        return r.returncode, r.stdout, r.stderr
    except (OSError, subprocess.TimeoutExpired) as e:
        return 99, '', str(e)


def sessions():
    """The sessions `claude agents --json` lists, or None when it cannot be read."""
    code, out, _ = run_claude(['agents', '--json'], timeout=60)
    if code != 0:
        return None
    try:
        data = json.loads(out)
    except ValueError:
        return None
    return [e for e in data if isinstance(e, dict)] if isinstance(data, list) else None


def session_running(listing, entry_name, entry_id):
    """Whether the listing shows the chat (by its name, or its id as a prefix of the session id) not finished."""
    for e in listing or []:
        sid = str(e.get('sessionId') or e.get('id') or '')
        nm = str(e.get('name') or '')
        if (entry_name and nm == entry_name) or (entry_id and sid and (sid == entry_id or sid.startswith(entry_id))):
            if str(e.get('status') or '').lower() not in GONE:
                return True
    return False


ID_RE = re.compile(r'\b([0-9a-f]{6,}(?:-[0-9a-f]{4,})*)\b')


def started_id(out):
    """The id `claude --bg` printed (the first id-like word of its output), or ''."""
    for line in out.splitlines():
        m = ID_RE.search(line)
        if m:
            return m.group(1)
    return ''


def hook_settings(adir):
    """The settings file that gives a chat the heartbeat hook (written for this PC's paths at every start)."""
    p = chats_dir(adir) / 'heartbeat-settings.json'
    hook = (TOOLS / 'hooks' / 'post_heartbeat.py').as_posix()
    py = Path(sys.executable).as_posix()
    data = {'hooks': {'PostToolUse': [{'matcher': '*', 'hooks': [
        {'type': 'command', 'command': '"%s" -I "%s"' % (py, hook), 'timeout': 20}]}]}}
    write_json(p, data)
    return p


def worker_prompt(name, area):
    return ('Ignore any other conversation or user messages; do only this work. You are the weekend worker chat "%s" '
            '(area %s). Start with docs/foundation/autopilot/README.md, section 10 (worker chats), and follow it: take '
            'items with `worklist.py next --area %s --who %s`, build each on its own branch from `train.py base`, and '
            'join the train with `train.py join`. Every kit command prints your inbox first; do what it asks.'
            % (name, area, area, name))


def reviewer_prompt(name, item):
    return ('Ignore any other conversation or user messages; do only this task. You are the read-only reviewer "%s" for '
            'the weekend item %s. Read docs/foundation/autopilot/README.md section 5 step 6 and section 10, then the '
            'item in weekend-list.json, its decisions and the red lines; `python docs/foundation/autopilot/tools/train.py '
            'review-info %s` names the change and its patch id. Change no file except state/reviews/%s.md, which you '
            'write with "patch: <the patch id>", "reviewer: %s" and "VERDICT: PASS" or "VERDICT: FAIL" on a line of its own.'
            % (name, item, item, item, name))


def next_name(reg, prefix):
    n = 1
    used = set(reg)
    while '%s-%d' % (prefix, n) in used:
        n += 1
    return '%s-%d' % (prefix, n)


def launch(adir, name, prompt, dry_run=False):
    """Starts one background chat. Returns (ok, id or reason, the command)."""
    settings = hook_settings(adir)
    args = ['--bg', '-n', name, '--permission-mode', 'auto', '--model', MODEL, '--settings', str(settings), prompt]
    if dry_run:
        return True, '', claude_cmd() + args
    env = dict(os.environ, AUTOPILOT_CHAT=name, AUTOPILOT_DIR=str(adir))
    code, out, err = run_claude(args, env=env, timeout=180)
    if code != 0:
        return False, (err or out).strip().splitlines()[-1:] or ['exit %d' % code], claude_cmd() + args
    return True, started_id(out), claude_cmd() + args


# ---- review slots ----

def slots_path(adir):
    return Path(adir) / 'state' / 'reviews.slots.json'


def slot_free(adir, slot, listing):
    """A slot is free when its chat is gone, its heartbeat is old (not during a heartbeat stop), or its review file
    was written after the slot was taken."""
    chat = slot.get('chat')
    taken = parse_time(slot.get('at'))
    review = Path(adir) / 'state' / 'reviews' / ('%s.md' % slot.get('item'))
    try:
        if taken and review.exists() and datetime.fromtimestamp(review.stat().st_mtime).astimezone() > taken:
            return True
    except OSError:
        pass
    if listing is not None and not session_running(listing, chat, slot.get('id')):
        return True
    if taken and now() - taken > timedelta(minutes=HEARTBEAT_STALE_MIN) and heartbeat_stale(adir, chat):
        return True
    return False


# ---- commands ----

def cmd_start(adir, a):
    flag = stop_flag(adir)
    if flag:
        print('refused: the work is stopped (%s: %s); no chat is started' % (flag.get('cause'), flag.get('text')))
        return 2
    area = safe_name(a.area)
    cap = config(adir).get('chats_max', DEFAULT_CHATS_MAX)
    reg = registry(adir)
    workers = [n for n, e in reg.items() if e.get('kind') == 'worker' and e.get('state') == 'running']
    if isinstance(cap, int) and len(workers) >= cap:
        print('refused: %d worker chats already run (at most %d): %s' % (len(workers), cap, ', '.join(sorted(workers))))
        return 1
    def reserve(data):
        name = next_name(data, area)
        data[name] = {'kind': 'worker', 'area': area, 'state': 'starting', 'started_at': iso(now())}
        return name
    name = update_registry(adir, reserve)
    ok, sid, cmd = launch(adir, name, a.prompt or worker_prompt(name, area), a.dry_run)
    if a.dry_run:
        update_registry(adir, lambda d: d.pop(name, None))
        print('would start %s: %s' % (name, ' '.join(cmd[:-1]) + ' "<start>"'))
        return 0
    if not ok:
        update_registry(adir, lambda d: d[name].update(state='failed', error=' '.join(sid)))
        print('could not start %s: %s' % (name, ' '.join(sid)))
        return 1
    update_registry(adir, lambda d: d[name].update(state='running', id=sid))
    print('started %s%s' % (name, ' (session %s)' % sid if sid else ''))
    return 0


def cmd_review(adir, a):
    flag = stop_flag(adir)
    if flag:
        print('refused: the work is stopped (%s: %s); no reviewer is started' % (flag.get('cause'), flag.get('text')))
        return 2
    item = safe_name(a.item)
    listing = sessions()
    p = slots_path(adir)
    with Lock(p):
        slots = [s for s in read_json(p, []) if isinstance(s, dict)]
        slots = [s for s in slots if not slot_free(adir, s, listing)]
        if any(s.get('item') == item for s in slots):
            print('refused: item %s is being reviewed already (by %s)' % (item, next(s['chat'] for s in slots if s.get('item') == item)))
            write_json(p, slots)
            return 1
        if REVIEW_SLOTS is not None and len(slots) >= REVIEW_SLOTS:
            print('refused: both review slots are taken (%s); at most %d model reviewers at a time'
                  % (', '.join('%s on %s' % (s.get('chat'), s.get('item')) for s in slots), REVIEW_SLOTS))
            write_json(p, slots)
            return 1
        def reserve(data):
            n = next_name(data, 'review')
            data[n] = {'kind': 'reviewer', 'item': item, 'state': 'starting', 'started_at': iso(now())}
            return n
        name = update_registry(adir, reserve)
        ok, sid, cmd = launch(adir, name, reviewer_prompt(name, item), a.dry_run)
        if a.dry_run:
            update_registry(adir, lambda d: d.pop(name, None))
            write_json(p, slots)
            print('would start reviewer %s for item %s' % (name, item))
            return 0
        if not ok:
            update_registry(adir, lambda d: d[name].update(state='failed', error=' '.join(sid)))
            write_json(p, slots)
            print('could not start the reviewer %s: %s' % (name, ' '.join(sid)))
            return 1
        slots.append({'chat': name, 'item': item, 'id': sid, 'at': iso(now())})
        write_json(p, slots)
    update_registry(adir, lambda d: d[name].update(state='running', id=sid))
    print('started reviewer %s for item %s (%d reviewing now)' % (name, item, len(slots)))
    return 0


def stop_targets(adir, a):
    reg = registry(adir)
    if a.all:
        return [n for n, e in reg.items() if e.get('state') in ('running', 'starting', 'registered')]
    if a.workers:
        return [n for n, e in reg.items() if e.get('kind') in WORKER_KINDS and e.get('state') in ('running', 'starting')]
    if a.name:
        return [a.name] if a.name in reg else []
    return []


def stop_chats(adir, names):
    """Stops each named chat and confirms it is gone. Returns (stopped, not confirmed)."""
    reg = registry(adir)
    done, left = [], []
    for n in names:
        e = reg.get(n) or {}
        run_claude(['stop', e.get('id') or n], timeout=90)
    listing = None
    for _ in range(10):
        listing = sessions()
        if listing is not None and not any(session_running(listing, n, (reg.get(n) or {}).get('id')) for n in names):
            break
        time.sleep(1)
    for n in names:
        e = reg.get(n) or {}
        if listing is not None and not session_running(listing, n, e.get('id')):
            done.append(n)
        else:
            left.append(n)
    if done:
        update_registry(adir, lambda d: [d[n].update(state='stopped', stopped_at=iso(now())) for n in done if n in d])
    return done, left


def cmd_stop(adir, a):
    if not (a.name or a.workers or a.all):
        print('say which chats: a name, --workers or --all')
        return 3
    names = stop_targets(adir, a)
    if not names:
        print('no running chat to stop%s' % (' named %s' % a.name if a.name else ''))
        return 0 if (a.workers or a.all) else 1
    done, left = stop_chats(adir, names)
    for n in done:
        print('stopped %s (gone from claude agents)' % n)
    for n in left:
        print('could not confirm that %s stopped: it is still listed by claude agents, or the listing cannot be read' % n)
    return 1 if left else 0


def cmd_list(adir, a):
    reg = registry(adir)
    if not reg:
        print('no chat was started by chats.py here')
        return 0
    for n, e in sorted(reg.items()):
        at = heartbeat_at(adir, n)
        age = ('%d min ago' % int((now() - at).total_seconds() // 60)) if at else 'never'
        print('%-16s %-11s %-9s %s heartbeat %s' % (n, e.get('kind'), e.get('state'), e.get('area') or e.get('item') or '', age))
    return 0


def cmd_register(adir, a):
    name = safe_name(a.name)
    update_registry(adir, lambda d: d.__setitem__(name, {'kind': a.kind, 'id': a.id, 'state': 'registered',
                                                         'started_at': iso(now())}))
    print('recorded %s (%s, session %s)' % (name, a.kind, a.id))
    return 0


def cmd_inbox(adir, a):
    name = safe_name(a.name)
    if a.add:
        inbox_add(adir, name, a.add, a.sender or 'coordinator')
        print('added a line to the inbox of %s' % name)
        return 0
    lines = inbox_unread(adir, name)
    for line in lines:
        print(line)
    if not lines:
        print('nothing waiting for %s' % name)
    return 0


def main(argv=None):
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(prog='chats.py', description='Starts and stops the weekend\'s worker and reviewer chats.')
    ap.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = ap.add_subparsers(dest='cmd')
    s = sub.add_parser('start')
    s.add_argument('area')
    s.add_argument('--prompt')
    s.add_argument('--dry-run', action='store_true')
    s = sub.add_parser('review')
    s.add_argument('item')
    s.add_argument('--dry-run', action='store_true')
    s = sub.add_parser('stop')
    s.add_argument('name', nargs='?')
    s.add_argument('--workers', action='store_true', help='every worker and reviewer chat (never the coordinator)')
    s.add_argument('--all', action='store_true', help='every chat in the record')
    sub.add_parser('list')
    s = sub.add_parser('register')
    s.add_argument('--name', required=True)
    s.add_argument('--id', required=True)
    s.add_argument('--kind', default='coordinator', choices=['coordinator', 'worker', 'reviewer'])
    s = sub.add_parser('inbox')
    s.add_argument('name')
    s.add_argument('--add')
    s.add_argument('--from', dest='sender')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    adir = autopilot_dir(a.root)
    print_inbox(adir)
    try:
        return {'start': cmd_start, 'review': cmd_review, 'stop': cmd_stop, 'list': cmd_list, 'register': cmd_register,
                'inbox': cmd_inbox}[a.cmd](adir, a)
    except ValueError as e:
        print('bad usage: %s' % e)
        return 3
    except Exception as e:  # noqa: BLE001
        print('the chats tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
