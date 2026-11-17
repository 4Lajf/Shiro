#!/usr/bin/env python
"""The trains: one serial merge queue per repo (app, server), the only way work lands on `weekend` during the parallel
weekend (PLAN-v10 sections 0 and C, within the minimum cut of PLAN-final.md).

  train.py base <item>
      the commit a worker starts the item from: the place of its "after" item when that is in the train, else the
      weekend line's tip (the train's last logged landing, or the list's base when nothing has landed yet).
  train.py review-info <item> [--branch <b>] [--base <commit>]
      the change a reviewer reads (base..tip) and its patch id (the line "patch: <id>" a review names); for an item
      in the train, its place as built now (parent..commit, also after a rebuild), which a re-review must name.
  train.py join <item> --who <chat> --covers-not "..." [--branch <b>] [--base <commit>]
      the item enters its repo's train. Refused unless the caller started it (started_by), `gate.py check` passes on
      its commits, and its review passed on its own patch id (review before join). Its commits are replayed onto the
      last place; known conflicts are resolved by script first (src/shiru/MANIFEST.json by a three-way merge of its
      real shape, then the digest re-made by `node scripts/shiru-sync.mjs --digest-only`; the app's package.json
      test-group lines by a union of their entries); the fix is folded into the item's own commit (its tag kept).
      Any other conflict goes back to the chat (not a try); 3 conflicts with no landing in between park the item.
      On success the commits are kept under refs/train/<item>, the item's branch is deleted, and the item is
      "in_train" on the list. At most 3 matcher places (one in its full check, 2 waiting).
  train.py tick [--repo app|server]
      one round (run by the scheduler every 5 minutes, or by the coordinator): recovers a landing whose push or
      "done" is missing; reads the job results; a failed place leaves (its try) and every place that names it under
      "after" leaves too (not a try), as do the dependents of a place that no longer applies after a rebuild; the
      places behind are rebuilt by script; a job that ended infra (cancelled), stuck or hold is run again with
      --arg again=<n> (the queue keeps a finished job under its id; at most 2 such new runs per check of a commit, a
      held full check once the pause is lifted), else the coordinator is told once with the command to use (a full
      check still queued while the matcher's full checks are paused, of any kind, counts as stalled too), and a
      head stalled that way leaves after 2 hours from its first stall (stop time not counted, not a try; config
      train_stalled_head_max_min; the coordinator's own new runs do not restart that clock; it ends once every check
      that stalled under it has passed, so a later stall starts its own) so the places behind go
      on; readings are checked (a verdict per job: accept lands, reject leaves as a try, none is still owed) or
      carried over when the new run's changed-rows hash equals the one accepted; a reading that says reject leaves
      (its try) like a failed check; a head whose own checks are all in and which owes its FIRST reading, or a PC
      check, is asked for it (inbox) and waited for (a PC check asked of the coordinator again every 30 minutes,
      config train_pc_reask_min, since a restarted coordinator does not see lines already printed); one that owes a
      reading after a rebuild (a replay or comparison read before it; a full check's lost-rows reading is always a
      first one), or a new review, is ejected at once (not a try), and so is a head that waited more than
      2 hours for its reading or its PC check (stop time not counted; config train_head_wait_max_min), a passed full
      check owing a reading of its lost rows included; a head that waits for its first reading or a PC check, and is
      not a matcher place, moves behind the ready places directly behind it (every check passed, review on its patch
      id, not a matcher place, not built on it), which are rebuilt by script and land first; its waiting clock goes
      with it (not a try; registry 10.10); every ejection is told to the coordinator; missing checks are
      submitted to the job queue (`boxq.py submit`; an app place's app test and guard checks run there too, R406),
      the PC checks are asked of the coordinator (inbox): a look, and the windows-only check (the commands and guards
      of apptest-windows-only.json that the machines' results name as owed on the PC, run under the PC lock in a fresh
      checkout of exactly the place's commit that the train makes, state/train/pc/<item>-<commit12>; asked once
      both passed, and passed at once when they named nothing); a matcher place's full check starts
      only at the head; the head lands when every check passed on its exact commit, its reading matches, its review's
      patch id matches, no stop is set and the newest watcher round is at most 20 minutes old.
      Under any stop it only reads results and says where things stand: nothing is submitted, rebuilt or landed.
  train.py record <item> --kind windows-only|look --commit <sha> --log <file> [--exit <n>] [--seen <picture>]
                  [--checkout <dir>]
      the coordinator's result of a PC check, tied to the place's exact commit (windows-only: refused until the
      machines' app test and guard checks both passed on it, and without --checkout; the checkout it ran in must be
      at exactly that commit with no tracked file changed, and not the train's own worktree; a look's --checkout is
      checked the same way when given).
  train.py leave <item> --why "..."      the coordinator takes a place out, back to its chat (not a try).
  train.py resubmit <item> <kind>
      the coordinator asks a new run (--arg again=<n>) of a place's check whose job ended infra, stuck, hold or
      refused; the place's job is the new one (not counted among the train's own 2 new runs). At most 2 such runs
      per check of a commit (config train_coordinator_again_max); a third is refused (the head leaves by itself
      after its stall time, counted from its first stall).
  train.py wait <item> [--max-min 240]
      blocks for a chat until its item landed (exit 0), left the train (5), an inbox line waits (6), it was parked
      (7), the stop flag is set (2) or the time ran out (8); writes the chat's heartbeat every minute.
  train.py status                         the trains, place by place.
  train.py leftovers [--delete]           refs/train/<item> of items landed or parked, the refs/parked/<item> kept,
                                          and the PC checkouts left (for the Monday report; --delete deletes only
                                          refs/train of landed items and of parked ones whose refs/parked is there).
  train.py digest --dir <src/shiru>       the copy's digest as src/live/shiru-copy.mjs computes it (for checks).

Landing (only the train lands on `weekend`; gate.py's pre-push hook refuses every other push):
  under the train lock (state/train/<repo>.lock: process number and start time) the train
  1. reads the remote's `weekend` tip; anything but its own last logged landing (or the list's base) is foreign:
     the breaker is set (cause train-foreign-tip) and nothing is built on it;
  2. appends {kind: landing, new, old, its process number and start time} to state/train/<repo>.landings.jsonl;
  3. pushes the place's commit from its worktree state/train/wt-<repo> with an expected-old-value lease;
  4. appends {kind: pushed}, moves the local ref (`git update-ref refs/heads/weekend <new> <old>`), runs
     `worklist.py done --range <place's parent>..<place>` with the proof log state/proofs/<item>.log it writes from
     the results, appends {kind: done}, and deletes refs/train/<item>.
  The stop is read again right before step 2, so a stop set during the round logs no line.
  A landing whose push was never made is pushed again by the next tick only with no stop set and the place still
  the ready head at that commit (a fresh line under the new process, the old one marked abandoned), else marked
  abandoned. A push made whose "done" is missing is finished by the next tick after the stop lifts. A parked item's
  commits are kept as refs/parked/<item> (and state/train/parked/<item>.json); refs/train/<item> is deleted only
  after that.
  A landing line's "old" is always the "new" of the landing before it (abandoned lines left out); the watcher
  stops the work when a weekend tip, here or on the remote, is anything else (landing_problems below).

The job queue: the train calls `boxq.py submit --kind <k> --repo <app|server> --commit <sha> --item <id>
[--control <commit>] [--prev <commit>]` and reads the job id from the last word it prints; it reads the result from
state/boxq/done/<id>/result.json (class passed|failed|infra|hold|stuck|ready). AUTOPILOT_BOXQ names another program
(the tests' fake). A result "ready", and a passed full check whose result says reading_owed (its lost rows must be
read by name), owe the chat a reading: state/proofs/<item>.md with the line "commit: <the place's commit>" and, for
each such job, its line "<kind>: <job id>" with the job's verdict below it ("verdict: accept" or "verdict: reject";
a verdict belongs to the nearest job line above it). A full check owing its lost rows also names each lost row below
its job line with its approval class: "lost owner: <row>" (the owner's own words), "lost on-behalf: <row>" (approved
by the coordinator on his behalf) or "lost none: <row>" (not approved), at least as many as the result counts. No
verdict, or fewer rows than lost: still owed. Reject, or a lost row marked none: the place leaves, a try. After a
rebuild, an accepted reading carries over when the new result's rows_hash (in result.json, or its "detail") equals
the one read; it is logged in that file. A task that must be seen working (proof_needed "seen") is done with its
look's picture, else with this reading file when the place has an accepted reading on its commit; a "done" refused
is told to the coordinator once per reason.
A rebuild cancels the old commit's jobs that have no result yet (`boxq.py cancel <id> --why ...`: a queued one ends at
once, a running one at boxq's next round, its machines deleted by boxq by their exact job labels; a full check once
started on the server always finishes), and the new commit's checks are submitted in the same tick.
Exit codes: 0 fine, 1 refused or failed, 2 stopped, 3 bad usage, 4 the tool itself broke (wait: see above).
Environment: AUTOPILOT_DIR, AUTOPILOT_NOW, AUTOPILOT_APP_REPO, AUTOPILOT_SERVER_REPO, AUTOPILOT_CHAT, AUTOPILOT_BOXQ.
"""
import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import clock  # noqa: E402
import chats  # noqa: E402
import worklist  # noqa: E402

ZERO = '0' * 40
MANIFEST = 'src/shiru/MANIFEST.json'
PACKAGE = 'package.json'
BOXQ_KINDS = ('content', 'selftests', 'suite', 'compose', 'replay', 'parity', 'fullcheck', 'local', 'apptest', 'guards')
PC_KINDS = ('windows-only', 'look')
APP_MACHINE_KINDS = ('apptest', 'guards')   # on rented machines; what they leave to the PC is the windows-only check
WINDOWS_ONLY = 'apptest-windows-only.json'  # beside the kit (boxq.py reads the same file)
MATCHER_PLACES_MAX = 3          # one in its full check, at most 2 waiting behind it
CONFLICTS_PARK = 3
WATCHER_MAX_AGE_MIN = 20
PENDING_GRACE_MIN = 20          # a landing line younger than this may still be pushing (the watcher's window)
HEAD_WAIT_MAX_MIN = 120         # a head waits this long for its first reading (stop time not counted), then leaves
STALLED_HEAD_MAX_MIN = 120      # a head whose job is stalled waits this long (stop time not counted), then leaves
AGAIN_AUTO_MAX = 2              # new runs (--arg again=N) the train asks by itself per check of a place's commit
AGAIN_COORD_MAX = 2             # new runs the coordinator may ask (train.py resubmit) per check of a place's commit
PC_REASK_MIN = 30               # a PC check owed by a waiting head is asked of the coordinator again this often
VERDICTS = ('accept', 'reject')
APPROVAL_CLASSES = ('owner', 'on-behalf', 'none')   # a lost row: his own words, on his behalf (R303), not approved
MARKERS = {'content': 'GATE_EXIT', 'suite': 'GATE_EXIT', 'compose': 'GATE_EXIT', 'fullcheck': 'FULLCHECK_EXIT',
           'apptest': 'TEST_EXIT', 'guards': 'GUARDS_EXIT', 'windows-only': 'WINDOWS_ONLY_EXIT'}
EXIT_LANDED, EXIT_LEFT, EXIT_INBOX, EXIT_PARKED, EXIT_TIME = 0, 5, 6, 7, 8


class Refused(Exception):
    pass


# ---- small helpers ----

def autopilot_dir(arg=None):
    return Path(arg or os.environ.get('AUTOPILOT_DIR') or TOOLS.parent).resolve()


def train_dir(adir):
    d = Path(adir) / 'state' / 'train'
    d.mkdir(parents=True, exist_ok=True)
    return d


def now():
    return clock.now()


def iso(t=None):
    return (t or now()).isoformat(timespec='seconds')


def parse_time(text):
    try:
        t = datetime.fromisoformat(str(text).replace('Z', '+00:00'))
        return t if t.tzinfo else t.astimezone()
    except (TypeError, ValueError):
        return None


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


def append_line(path, obj):
    with chats.Lock(path):
        with open(path, 'a', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(obj, ensure_ascii=False) + '\n')


def config(adir):
    return chats.config(adir)


def stop_flag(adir):
    return chats.stop_flag(adir)


def say(line):
    print(line)


# ---- processes: number and start time ----

def proc_start(pid):
    """The start time of a running process (an opaque text), or None when it does not run."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return None
    if pid <= 0:
        return None
    if os.name == 'nt':
        try:
            import ctypes
            from ctypes import wintypes
            k = ctypes.windll.kernel32
            h = k.OpenProcess(0x1000, False, pid)   # PROCESS_QUERY_LIMITED_INFORMATION
            if not h:
                return None
            try:
                code = wintypes.DWORD()
                if not k.GetExitCodeProcess(h, ctypes.byref(code)) or code.value != 259:   # STILL_ACTIVE
                    return None
                c, e, kt, ut = (wintypes.FILETIME() for _ in range(4))
                if not k.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(kt), ctypes.byref(ut)):
                    return None
                return str((c.dwHighDateTime << 32) | c.dwLowDateTime)
            finally:
                k.CloseHandle(h)
        except Exception:  # noqa: BLE001
            return None
    try:
        text = Path('/proc/%d/stat' % pid).read_text()
        return text.rsplit(')', 1)[1].split()[19]
    except (OSError, IndexError):
        try:
            os.kill(pid, 0)
            return 'unknown'
        except OSError:
            return None


def alive(pid, start):
    s = proc_start(pid)
    return s is not None and (start is None or str(s) == str(start) or s == 'unknown')


def me():
    return {'pid': os.getpid(), 'pid_start': proc_start(os.getpid())}


class TrainLock:
    """state/train/<repo>.lock: the holder's process number and start time. A lock whose holder no longer runs is
    taken over; age alone never frees it (a landing may take minutes)."""

    def __init__(self, adir, repo, wait=0):
        self.path = train_dir(adir) / ('%s.lock' % repo)
        self.wait = wait
        self.held = False

    def holder(self):
        return read_json(self.path, None)

    def acquire(self):
        end = time.time() + self.wait
        while True:
            try:
                fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY)
                os.write(fd, json.dumps(dict(me(), at=iso())).encode('utf-8'))
                os.close(fd)
                self.held = True
                return True
            except FileExistsError:
                h = self.holder()
                if h is None:
                    try:
                        if time.time() - os.stat(str(self.path)).st_mtime > 30:
                            os.remove(str(self.path))
                            continue
                    except OSError:
                        continue
                elif not alive(h.get('pid'), h.get('pid_start')):
                    try:
                        os.remove(str(self.path))
                    except OSError:
                        pass
                    continue
                if time.time() >= end:
                    return False
                time.sleep(0.2)

    def release(self):
        if self.held:
            h = self.holder() or {}
            if h.get('pid') == os.getpid():
                try:
                    os.remove(str(self.path))
                except OSError:
                    pass
            self.held = False


# ---- repos and git ----

def repo_path(adir, name):
    cfg = config(adir)
    if name == 'app':
        return os.environ.get('AUTOPILOT_APP_REPO') or cfg.get('app_repo') or str(TOOLS.parents[3])
    return cfg.get('server_repo') or os.environ.get('AUTOPILOT_SERVER_REPO') or ''


def weekend_branch(adir):
    return config(adir).get('weekend_branch') or 'weekend'


def remote_name(adir):
    return config(adir).get('remote') or 'origin'


def git(repo, *args, env=None, stdin=None, timeout=300):
    """(code, stdout, stderr); retries 3 x 2 s when another git holds index.lock."""
    full = dict(os.environ, **(env or {}))
    for attempt in range(4):
        try:
            r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True, encoding='utf-8',
                               errors='replace', env=full, input=stdin, timeout=timeout)
        except (OSError, subprocess.TimeoutExpired) as e:
            return 99, '', str(e)
        if r.returncode != 0 and 'index.lock' in r.stderr and attempt < 3:
            time.sleep(2)
            continue
        return r.returncode, r.stdout, r.stderr


def rev(repo, ref):
    code, out, _ = git(repo, 'rev-parse', '--verify', '--quiet', ref + '^{commit}')
    return out.strip() if code == 0 and out.strip() else None


def is_ancestor(repo, a, b):
    return git(repo, 'merge-base', '--is-ancestor', a, b)[0] == 0


def remote_tip(adir, repo):
    """The remote's weekend tip read now (ls-remote), '' when it has none, None when it cannot be read."""
    code, out, _ = git(repo, 'ls-remote', remote_name(adir), 'refs/heads/' + weekend_branch(adir), timeout=120)
    if code != 0:
        return None
    for line in out.splitlines():
        parts = line.split()
        if len(parts) == 2 and parts[1] == 'refs/heads/' + weekend_branch(adir):
            return parts[0]
    return ''


def worktree(adir, repo_name):
    """The train's own worktree for a repo (made when missing, detached)."""
    wt = train_dir(adir) / ('wt-%s' % repo_name)
    repo = repo_path(adir, repo_name)
    if not (wt / '.git').exists():
        start = rev(repo, 'refs/heads/' + weekend_branch(adir)) or rev(repo, 'HEAD')
        git(repo, 'worktree', 'prune')
        code, _, err = git(repo, 'worktree', 'add', '--detach', str(wt), start)
        if code != 0:
            raise Refused('could not make the train\'s worktree %s: %s' % (wt.as_posix(), err.strip()[-200:]))
    return wt


def same_dir(a, b):
    try:
        return os.path.normcase(str(Path(a).resolve())) == os.path.normcase(str(Path(b).resolve()))
    except OSError:
        return False


# ---- the list ----

def load_list(adir):
    return worklist.load_list(Path(adir))


def item_of(adir, iid):
    data = load_list(adir)
    for it in data['items']:
        if str(it.get('id')) == str(iid):
            return it, data
    raise Refused('the work list has no item "%s"' % iid)


def repo_of(it):
    r = it.get('repo')
    if r in ('app', 'server'):
        return r
    raise Refused('item %s belongs to the repo "%s"; the trains carry app or server items only' % (it.get('id'), r))


def is_matcher(it):
    return it.get('owner') == 'matcher'


def default_checks(it):
    """The place's checks. An app test or guard check on rented machines always brings the windows-only check: what
    apptest-windows-only.json keeps off the machines is judged on the PC (R406, plan v10 part E)."""
    if isinstance(it.get('train_checks'), list):
        checks = [str(k) for k in it['train_checks']]
    elif it.get('colour') == 'read':
        return []
    elif is_matcher(it):
        return ['content', 'suite', 'compose', 'replay', 'parity', 'fullcheck']
    elif it.get('repo') == 'server':
        return ['content', 'suite', 'compose']
    else:
        checks = ['apptest', 'guards']
        if it.get('proof_needed') == 'seen':
            checks.append('look')
    if any(k in checks for k in APP_MACHINE_KINDS) and 'windows-only' not in checks:
        checks.append('windows-only')
    return checks


def run_kit(adir, tool, *args):
    """Runs another kit tool with this train's folder and repos; returns (code, output)."""
    env = dict(os.environ, AUTOPILOT_DIR=str(adir), AUTOPILOT_APP_REPO=repo_path(adir, 'app'))
    if repo_path(adir, 'server'):
        env['AUTOPILOT_SERVER_REPO'] = repo_path(adir, 'server')
    env.pop('AUTOPILOT_CHAT', None)
    try:
        r = subprocess.run([sys.executable, str(TOOLS / tool)] + [str(x) for x in args], capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=env, timeout=900)
        return r.returncode, (r.stdout + r.stderr).strip()
    except (OSError, subprocess.TimeoutExpired) as e:
        return 99, str(e)


# ---- the train's state ----

def state_path(adir, repo_name):
    return train_dir(adir) / ('%s.json' % repo_name)


def load_state(adir, repo_name):
    s = read_json(state_path(adir, repo_name), None)
    if not isinstance(s, dict):
        s = {}
    s.setdefault('repo', repo_name)
    s.setdefault('places', [])
    s.setdefault('conflicts', {})
    s.setdefault('done_owed', [])
    s.setdefault('asked', [])
    return s


def save_state(adir, repo_name, s):
    write_json(state_path(adir, repo_name), s)


def log_path(adir, repo_name):
    return train_dir(adir) / ('%s.landings.jsonl' % repo_name)


def read_log(adir, repo_name):
    p = log_path(adir, repo_name)
    out = []
    if p.exists():
        for line in p.read_text(encoding='utf-8', errors='replace').splitlines():
            try:
                e = json.loads(line)
                if isinstance(e, dict):
                    out.append(e)
            except ValueError:
                out.append({'kind': 'unreadable', 'text': line[:80]})
    return out


def landings(log):
    """The landing lines with their state (pending, pushed, done, abandoned), in order."""
    by_id, order = {}, []
    for e in log:
        if e.get('kind') == 'landing':
            by_id[e.get('id')] = dict(e, state='pending')
            order.append(e.get('id'))
        elif e.get('kind') in ('pushed', 'done', 'abandoned') and e.get('id') in by_id:
            cur = by_id[e['id']]['state']
            if e['kind'] == 'abandoned' or cur != 'done':
                by_id[e['id']]['state'] = e['kind']
    return [by_id[i] for i in order]


def effective(log):
    return [l for l in landings(log) if l['state'] != 'abandoned']


def list_base(adir, repo_name):
    data = read_json(Path(adir) / 'weekend-list.json', {}) or {}
    return str((data.get('base') or {}).get(repo_name) or '')


def last_landed(adir, repo_name):
    """The commit `weekend` stands at by the log: the newest landing that was pushed, else the list's base."""
    pushed = [l for l in effective(read_log(adir, repo_name)) if l['state'] in ('pushed', 'done')]
    if pushed:
        return pushed[-1]['new']
    repo = repo_path(adir, repo_name)
    b = list_base(adir, repo_name)
    return (rev(repo, b) or b) if b else ''


def landing_problems(adir, repo_name, local_tip, remote_tip_now):
    """The watcher's rule (judge 1, round 10): the local and the remote weekend tips each equal the newest logged
    landing or the starting commit, and each landing line's old value equals the previous line's new value. A
    landing still being pushed (newest line pending, younger than PENDING_GRACE_MIN or its writer still running) may
    leave the tips at its old value. Returns a list of plain problems."""
    probs = []
    log = read_log(adir, repo_name)
    if any(e.get('kind') == 'unreadable' for e in log):
        probs.append('the %s landing log has a line that cannot be read' % repo_name)
    repo = repo_path(adir, repo_name)
    b = list_base(adir, repo_name)
    start = (rev(repo, b) or b) if b else ''
    chain = effective(log)
    prev = start
    for l in chain:
        if l.get('old') != prev:
            probs.append('the %s landing log is broken: the landing of item %s starts from %s, but the line before it '
                         'ended at %s' % (repo_name, l.get('item'), str(l.get('old'))[:12], str(prev)[:12]))
        prev = l.get('new')
    allowed = {start}
    if chain:
        newest = chain[-1]
        allowed = {newest.get('new')}
        if newest['state'] == 'pending':
            t = parse_time(newest.get('at'))
            young = t is not None and now() - t <= timedelta(minutes=float(config(adir).get('train_pending_grace_min')
                                                                             or PENDING_GRACE_MIN))
            if young or alive(newest.get('pid'), newest.get('pid_start')):
                allowed.add(newest.get('old'))
            else:
                probs.append('the %s landing of item %s was logged at %s and is still not pushed or given up'
                             % (repo_name, newest.get('item'), newest.get('at')))
                allowed.add(newest.get('old'))
    for where, tip in (('on this PC', local_tip), ('on the remote', remote_tip_now)):
        if tip is None or tip == '':
            continue
        if tip not in allowed:
            probs.append('the %s weekend line %s is at %s, which is not in the train\'s landing log (expected %s): a '
                         'push went round the train' % (repo_name, where, tip[:12], ' or '.join(sorted(a[:12] for a in allowed if a))))
    return probs


def landing_allows_push(adir, repo_name, new, old, cwd):
    """The pre-push hook's question: may this push to weekend go? (ok, plain reason). Only a push of the newest
    landing line's exact new and old values, written by a live train.py holding the train lock, from the train's
    worktree."""
    chain = effective(read_log(adir, repo_name))
    if not chain:
        return False, 'the train has logged no landing; only the train lands on the weekend line'
    newest = chain[-1]
    if newest.get('new') != new:
        return False, 'the newest landing the train logged is %s, not this push (%s); only the train lands on the weekend line' % (
            str(newest.get('new'))[:12], new[:12])
    if old != ZERO and newest.get('old') != old:
        return False, 'the remote weekend line is at %s, not at %s where the train\'s landing starts' % (old[:12], str(newest.get('old'))[:12])
    holder = TrainLock(adir, repo_name).holder() or {}
    if not alive(newest.get('pid'), newest.get('pid_start')):
        return False, 'the train process that logged this landing is not running'
    if holder.get('pid') != newest.get('pid') or str(holder.get('pid_start')) != str(newest.get('pid_start')):
        return False, 'the train process that logged this landing does not hold the train lock'
    wt = train_dir(adir) / ('wt-%s' % repo_name)
    code, top, _ = git(cwd, 'rev-parse', '--show-toplevel')
    if code != 0 or not same_dir(top.strip(), wt):
        return False, 'the push does not come from the train\'s worktree (%s)' % wt.as_posix()
    return True, 'the train\'s landing of item %s' % newest.get('item')


# ---- the MANIFEST three-way merge (by its real shape) ----

class Conflict(Exception):
    pass


def merge_list(base, ours, theirs, what):
    """Three-way merge of a list of texts: ours, plus what theirs added, minus what theirs removed. A file an item
    removed stays removed. Sorted when ours and theirs were sorted."""
    base, ours, theirs = list(base or []), list(ours or []), list(theirs or [])
    added = [x for x in theirs if x not in base]
    removed = {x for x in base if x not in theirs}
    out = [x for x in ours if x not in removed]
    for x in added:
        if x not in out:
            out.append(x)
    if ours == sorted(ours) and theirs == sorted(theirs):
        out.sort()
    return out


def test_key(t):
    return json.dumps([t.get('file'), t.get('args') or []], ensure_ascii=False) if isinstance(t, dict) else json.dumps(t)


def merge_tests(base, ours, theirs):
    """tests: a list of objects keyed by file + args."""
    b = {test_key(t): t for t in base or []}
    o = {test_key(t): t for t in ours or []}
    th = {test_key(t): t for t in theirs or []}
    out = []
    for t in ours or []:
        k = test_key(t)
        if k in b and k not in th:
            if b[k] != t:
                raise Conflict('the test %s was changed on one side and removed on the other' % k)
            continue                                     # theirs removed it
        if k in th and th[k] != t:
            if k in b and b[k] == t:
                out.append(th[k])                        # only theirs changed it
            elif k in b and b[k] == th[k]:
                out.append(t)                            # only ours changed it
            else:
                raise Conflict('the test %s was changed differently on both sides' % k)
        else:
            out.append(t)
    for t in theirs or []:
        k = test_key(t)
        if k not in o and k not in b:
            out.append(t)                                # theirs added it
        elif k not in o and k in b and b[k] != t:
            raise Conflict('the test %s was removed on one side and changed on the other' % k)
    return out


def merge_packages(base, ours, theirs):
    base, ours, theirs = dict(base or {}), dict(ours or {}), dict(theirs or {})
    out = {}
    keys = list(ours) + [k for k in theirs if k not in ours]
    for k in keys:
        if k in base and k not in theirs:
            continue                                     # theirs removed the package
        if k in base and k not in ours:
            continue                                     # ours removed it
        out[k] = merge_list(base.get(k), ours.get(k), theirs.get(k), 'packages.' + k)
    return out


def merge_manifest(base, ours, theirs):
    """The three-way merge of src/shiru/MANIFEST.json: files, skippedTests and unresolved as lists, tests as objects
    keyed by file + args, packages as an object of lists merged per key. "commit" must not differ (no item changes
    it: the throwaway pin's shiruSource must equal it). The digest is left for the sync tool to make again.
    Raises Conflict with a plain reason."""
    for m in (base, ours, theirs):
        if not isinstance(m, dict):
            raise Conflict('a side of the manifest is not a JSON object')
    if not (base.get('commit') == ours.get('commit') == theirs.get('commit')):
        raise Conflict('the manifest\'s "commit" differs between the sides; no item may change it')
    out = {}
    keys = list(ours) + [k for k in theirs if k not in ours]
    for k in keys:
        if k in ('files', 'skippedTests', 'unresolved'):
            out[k] = merge_list(base.get(k), ours.get(k), theirs.get(k), k)
        elif k == 'tests':
            out[k] = merge_tests(base.get(k), ours.get(k), theirs.get(k))
        elif k == 'packages':
            out[k] = merge_packages(base.get(k), ours.get(k), theirs.get(k))
        elif k == 'digest':
            out[k] = ours.get(k, '')
        else:
            b, o, t = base.get(k), ours.get(k), theirs.get(k)
            if o == t or t == b:
                out[k] = o
            elif o == b:
                out[k] = t
            else:
                raise Conflict('the manifest\'s "%s" was changed differently on both sides' % k)
            if k not in ours and k not in theirs:
                out.pop(k, None)
    return out


def manifest_text(m):
    """The manifest as the sync tool writes it: JSON.stringify(m, null, 1), no newline at the end."""
    return json.dumps(m, ensure_ascii=False, indent=1)


def shiru_digest(directory, files):
    """sha256 over the listed files (sorted path, NUL, content hash with CRLF read as LF, newline), as
    src/live/shiru-copy.mjs shiruDigest does. Raises OSError on a missing file."""
    h = hashlib.sha256()
    for f in sorted(files):
        body = (Path(directory) / f).read_bytes().replace(b'\r\n', b'\n')
        h.update(('%s\0%s\n' % (f, hashlib.sha256(body).hexdigest())).encode('utf-8'))
    return h.hexdigest()


# ---- package.json test-group lines ----

TEST_KEY = re.compile(r'^test(?::.*)?$')


def merge_package_json(base_text, ours_text, theirs_text):
    """The app's package.json: each "test" / "test:<group>" script is a one-line list of commands joined by " && ";
    their entries are merged three-way (ours, plus what theirs added, minus what theirs removed). Everything else
    must be the same on both sides (or unchanged on theirs). Returns the text (ours with its test lines replaced)."""
    try:
        b, o, t = (json.loads(x) for x in (base_text, ours_text, theirs_text))
    except ValueError:
        raise Conflict('a side of package.json is not JSON')

    def rest(d):
        d = json.loads(json.dumps(d))
        for k in list((d.get('scripts') or {})):
            if TEST_KEY.match(k):
                d['scripts'].pop(k)
        return d
    if rest(o) != rest(t) and rest(t) != rest(b):
        raise Conflict('package.json differs outside its test lines')
    bs, os_, ts = (d.get('scripts') or {} for d in (b, o, t))
    merged = {}
    for k in list(os_) + [k for k in ts if k not in os_]:
        if not TEST_KEY.match(k):
            continue
        split = lambda v: [p.strip() for p in str(v or '').split('&&') if p.strip()]  # noqa: E731
        if k not in os_ or (k in bs and k not in ts):
            raise Conflict('the test line "%s" was added or removed as a whole on one side' % k)
        merged[k] = ' && '.join(merge_list(split(bs.get(k)), split(os_.get(k)), split(ts.get(k)), k)
                                if k in ts else split(os_.get(k)))
    out_lines = []
    for line in ours_text.splitlines(keepends=True):
        m = re.match(r'^(\s*)"(test(?::[^"]*)?)"\s*:\s*"(.*)"(,?)(\s*)$', line)
        if m and m.group(2) in merged and json.loads('"%s"' % m.group(3)) != merged[m.group(2)]:
            line = '%s"%s": %s%s%s' % (m.group(1), m.group(2), json.dumps(merged[m.group(2)], ensure_ascii=False),
                                       m.group(4), m.group(5) or '\n')
        out_lines.append(line)
    text = ''.join(out_lines)
    check = json.loads(text)
    for k, v in merged.items():
        if (check.get('scripts') or {}).get(k) != v:
            raise Conflict('the test line "%s" could not be written back on one line' % k)
    return text


# ---- building places ----

def digest_cmd(adir):
    c = config(adir).get('train_digest_cmd')
    if isinstance(c, list) and c and all(isinstance(x, str) for x in c):
        return c
    return ['node', 'scripts/shiru-sync.mjs', '--digest-only']


def remake_digest(adir, wt):
    """Re-makes the manifest's digest in the worktree with the sync tool; checks every listed file is there.
    Returns None or the plain reason it failed."""
    m = read_json(Path(wt) / MANIFEST, None)
    if not isinstance(m, dict):
        return 'the manifest cannot be read after the merge'
    missing = [f for f in m.get('files') or [] if not (Path(wt) / 'src' / 'shiru' / f).is_file()]
    if missing:
        return 'the manifest lists %d file(s) that are not under src/shiru (first: %s)' % (len(missing), missing[0])
    try:
        r = subprocess.run(digest_cmd(adir), cwd=str(wt), capture_output=True, text=True, encoding='utf-8',
                           errors='replace', timeout=600)
    except (OSError, subprocess.TimeoutExpired) as e:
        return 'the digest could not be made again (%s)' % e
    if r.returncode != 0:
        return 'the digest could not be made again: %s' % ((r.stderr or r.stdout).strip().splitlines()[-1:] or ['exit %d' % r.returncode])[0][:200]
    return None


def stage_text(wt, n, path):
    code, out, _ = git(wt, 'show', ':%d:%s' % (n, path))
    return out if code == 0 else None


def resolve(adir, wt, repo_name, files):
    """Resolves the known conflicts by script. Returns None when all are resolved, else the plain reason."""
    known = {MANIFEST} if repo_name == 'server' else {PACKAGE}
    other = [f for f in files if f not in known]
    if other:
        return 'conflict in %s' % ', '.join(other[:5])
    for f in files:
        b, o, t = stage_text(wt, 1, f), stage_text(wt, 2, f), stage_text(wt, 3, f)
        if b is None or o is None or t is None:
            return 'conflict in %s: it was added or removed on one side' % f
        try:
            if f == MANIFEST:
                text = manifest_text(merge_manifest(json.loads(b), json.loads(o), json.loads(t)))
            else:
                text = merge_package_json(b, o, t)
        except (Conflict, ValueError) as e:
            return 'conflict in %s: %s' % (f, e)
        with open(Path(wt) / f, 'w', encoding='utf-8', newline='') as fh:
            fh.write(text)
        git(wt, 'add', '--', f)
    return None


def build(adir, repo_name, onto, commits):
    """Replays commits onto `onto` in the train's worktree, resolving the known conflicts by script and re-making the
    manifest's digest (folded into the item's own commit). Returns (new tip, None) or (None, plain reason)."""
    wt = worktree(adir, repo_name)
    git(wt, 'cherry-pick', '--abort')
    code, _, err = git(wt, 'checkout', '-q', '-f', '--detach', onto)
    if code != 0:
        return None, 'the train could not stand on %s: %s' % (onto[:12], err.strip()[-160:])
    git(wt, 'reset', '-q', '--hard', onto)
    env = {'GIT_EDITOR': 'true'}
    for c in commits:
        code, _, err = git(wt, 'cherry-pick', '--allow-empty', '--keep-redundant-commits', c, env=env)
        if code != 0:
            code2, out, _ = git(wt, 'diff', '--name-only', '--diff-filter=U')
            unmerged = [l.strip() for l in out.splitlines() if l.strip()]
            why = resolve(adir, wt, repo_name, unmerged) if unmerged else 'the commit %s does not apply (%s)' % (
                c[:12], err.strip().splitlines()[-1:][0][:160] if err.strip() else 'no reason given')
            if why is None:
                code, _, err = git(wt, 'cherry-pick', '--continue', env=env)
                if code != 0:
                    why = 'the resolved commit %s could not be made: %s' % (c[:12], err.strip()[-160:])
            if why is not None:
                git(wt, 'cherry-pick', '--abort')
                git(wt, 'reset', '-q', '--hard', onto)
                return None, why
        if repo_name == 'server' and (Path(wt) / MANIFEST).exists():
            touched = git(wt, 'show', '--name-only', '--format=', 'HEAD')[1].splitlines()
            if any(f.startswith('src/shiru/') for f in touched):
                before = (Path(wt) / MANIFEST).read_bytes()
                why = remake_digest(adir, wt)
                if why:
                    git(wt, 'reset', '-q', '--hard', onto)
                    return None, why
                if (Path(wt) / MANIFEST).read_bytes() != before:
                    git(wt, 'add', '--', MANIFEST)
                    code, _, err = git(wt, 'commit', '-q', '--amend', '--no-edit', '--allow-empty', env=env)
                    if code != 0:
                        git(wt, 'reset', '-q', '--hard', onto)
                        return None, 'the re-made digest could not be folded into the commit: %s' % err.strip()[-160:]
    tip = rev(wt, 'HEAD')
    return tip, None


# ---- reviews, readings, results ----

def review_patch(adir, iid):
    got = worklist.review_fields(Path(adir), iid)
    if not got:
        return None
    fields, verdicts = got
    return (fields.get('patch') or '').lower() or None


def review_ok_for(adir, it, repo, base, tip):
    """Problems with the item's review for the change base..tip (patch id compared)."""
    got = worklist.review_fields(Path(adir), str(it.get('id')))
    if not got or not got[0].get('patch'):
        return ['item %s has no review naming its patch id (state/reviews/%s.md with "patch: <id>", "reviewer:" and '
                '"VERDICT: PASS"; `train.py review-info %s` names the patch id)' % (it.get('id'), it.get('id'), it.get('id'))]
    return worklist.review_problems(Path(adir), it, tip, range_base=base)


def result_of(adir, job):
    r = read_json(Path(adir) / 'state' / 'boxq' / 'done' / str(job) / 'result.json', None)
    return r if isinstance(r, dict) else None


def rows_hash(res):
    if not isinstance(res, dict):
        return None
    h = res.get('rows_hash')
    if not h and isinstance(res.get('detail'), dict):
        h = res['detail'].get('rows_hash')
    return str(h) if h else None


def proofs_dir(adir):
    d = Path(adir) / 'state' / 'proofs'
    d.mkdir(parents=True, exist_ok=True)
    return d


def reading_lines(adir, iid):
    p = proofs_dir(adir) / ('%s.md' % iid)
    fields = {}
    if p.exists():
        for line in p.read_text(encoding='utf-8', errors='replace').splitlines():
            m = re.match(r'^[-*\s]*([a-z]+)\s*:\s*`?([A-Za-z0-9._:-]+)`?\s*$', line.strip())
            if m:
                fields.setdefault(m.group(1).lower(), []).append(m.group(2))
    return fields


def reading_matches(adir, place, kinds):
    """Whether state/proofs/<item>.md names the place's commit and each job id of `kinds`."""
    f = reading_lines(adir, place['item'])
    commits = [c.lower() for c in f.get('commit', [])]
    if not any(place['commit'].lower().startswith(c) and len(c) >= 7 for c in commits):
        return False
    for k in kinds:
        if place['jobs'].get(k) not in f.get(k, []):
            return False
    return True


def reading_blocks(adir, iid):
    """state/proofs/<item>.md as blocks: each job line "<kind>: <job id>" starts one; the "verdict: accept|reject"
    and "lost <class>: <row>" lines below it (before the next job line) are that job's. Returns [{kind, job,
    verdict, lost: [(class, row)]}] in order."""
    p = proofs_dir(adir) / ('%s.md' % iid)
    blocks, cur = [], None
    if not p.exists():
        return blocks
    for raw in p.read_text(encoding='utf-8', errors='replace').splitlines():
        line = raw.strip().lstrip('-* \t')
        m = re.match(r'^lost\s+(%s)\s*:\s*(.+?)\s*$' % '|'.join(re.escape(c) for c in APPROVAL_CLASSES), line, re.I)
        if m:
            if cur is not None:
                cur['lost'].append((m.group(1).lower(), m.group(2).strip('` ')))
            continue
        m = re.match(r'^([a-z]+)\s*:\s*`?([A-Za-z0-9._:-]+)`?\s*$', line)
        if not m:
            continue
        key, val = m.group(1).lower(), m.group(2)
        if key in BOXQ_KINDS:
            cur = {'kind': key, 'job': val, 'verdict': None, 'lost': []}
            blocks.append(cur)
        elif key == 'verdict' and cur is not None and val.lower() in VERDICTS:
            cur['verdict'] = val.lower()
    return blocks


def lost_count(res):
    """The rows a passed full check lost by its result's owed lines ("recallPrev.fullpos lost 3 rows"), summed; a
    key with no lost count adds nothing (the train cannot know it)."""
    texts = [str(x) for x in (res or {}).get('owed') or []]
    return sum(int(n) for t in texts for n in re.findall(r'\blost (\d+) rows?\b', t))


def reading_verdict(adir, place, kind, res):
    """('accept' | 'reject' | None, plain reason) for the reading of the place's job of `kind`: the file must name the
    place's commit and the job, with a verdict below the job's line; a full check owing a reading of its lost rows must
    name at least as many lost rows as it lost, each with its approval class, and one not approved rejects it."""
    if not reading_matches(adir, place, [kind]):
        return None, 'the reading does not name commit %s and the %s job %s' % (
            place['commit'][:12], kind, place['jobs'].get(kind))
    block = [b for b in reading_blocks(adir, place['item']) if b['kind'] == kind and b['job'] == place['jobs'].get(kind)]
    block = block[-1] if block else None
    if block is None or block['verdict'] is None:
        return None, 'no "verdict: accept" or "verdict: reject" below the line "%s: %s"' % (kind, place['jobs'].get(kind))
    if block['verdict'] == 'reject':
        return 'reject', 'the reading says reject'
    if kind == 'fullcheck' and (res or {}).get('reading_owed'):
        rows = {}
        for cls, row in block['lost']:
            rows[row] = cls
        unapproved = sorted(r for r, c in rows.items() if c == 'none')
        if unapproved:
            return 'reject', 'lost row%s not approved: %s' % ('' if len(unapproved) == 1 else 's', '; '.join(unapproved)[:200])
        need = lost_count(res)
        if len(rows) < need:
            return None, '%d lost row%s named with an approval class, %d lost' % (len(rows), '' if len(rows) == 1 else 's',
                                                                               need)
    return 'accept', 'accepted'


# ---- boxq ----

def boxq_program():
    return os.environ.get('AUTOPILOT_BOXQ') or str(TOOLS / 'boxq.py')


def boxq_submit(adir, kind, repo_name, commit, item, control=None, prev=None, again=None):
    """(job id, None) or (None, the reason). The queue's job id is a hash of the job's content, so the same job asked
    again is the same finished job; `again` (--arg again=N) asks for a new run of it."""
    args = [sys.executable, boxq_program(), 'submit', '--kind', kind, '--repo', repo_name, '--commit', commit, '--item', item]
    if control:
        args += ['--control', control]
    if prev:
        args += ['--prev', prev]
    if again is not None:
        args += ['--arg', 'again=%d' % int(again)]
    env = dict(os.environ, AUTOPILOT_DIR=str(adir))
    env.pop('AUTOPILOT_CHAT', None)
    try:
        r = subprocess.run(args, capture_output=True, text=True, encoding='utf-8', errors='replace', env=env, timeout=300)
    except (OSError, subprocess.TimeoutExpired) as e:
        return None, str(e)
    words = [l.split() for l in r.stdout.splitlines() if l.strip()]
    if r.returncode != 0 or not words:
        return None, ((r.stdout + r.stderr).strip().splitlines() or ['exit %d' % r.returncode])[-1][:200]
    return words[-1][-1], None


def boxq_cancel(adir, job, why):
    """(ok, the line boxq printed): cancels a job through boxq, which deletes its machines by their job labels."""
    args = [sys.executable, boxq_program(), 'cancel', job, '--why', why]
    env = dict(os.environ, AUTOPILOT_DIR=str(adir))
    env.pop('AUTOPILOT_CHAT', None)
    try:
        r = subprocess.run(args, capture_output=True, text=True, encoding='utf-8', errors='replace', env=env, timeout=300)
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, str(e)[:200]
    line = ((r.stdout + r.stderr).strip().splitlines() or ['exit %d' % r.returncode])[-1][:200]
    return r.returncode == 0, line


def final_hold(adir):
    """boxq's pause of the matcher's full checks that waits for `boxq.py clear-hold` (a "final" hold), or None."""
    h = read_json(Path(adir) / 'state' / 'boxq' / 'fullcheck-hold.json', None)
    return h if isinstance(h, dict) and h.get('final') else None


def held_in_queue(adir, job):
    """The pause of the matcher's full checks (state/boxq/fullcheck-hold.json, of any kind) while this job is still
    queued (state/boxq/in/<job>.json): it is not started until the pause ends. None when it is not held so."""
    q = Path(adir) / 'state' / 'boxq'
    if not job or not (q / 'in' / ('%s.json' % job)).is_file():
        return None
    if not (q / 'fullcheck-hold.json').exists():
        return None
    h = read_json(q / 'fullcheck-hold.json', None)
    return h if isinstance(h, dict) else {'why': 'the pause file cannot be read'}


def next_again(state):
    """A number for --arg again=N that this train has never used (so the queue's job id is new)."""
    state['again_seq'] = int(state.get('again_seq') or 0) + 1
    return state['again_seq']


def submit_check(adir, repo_name, state, idx, p, kind, again=False):
    """Submits one check of the place at idx in the train's form: --control is the place before it (or the landed tip;
    a full check: the place's parent), a full check's --prev the last landed matcher place. again: a new run of a job
    that has a result (--arg again=<n>, n never used before by this train). Returns (job, plain error, n)."""
    if kind == 'fullcheck':
        control, prev = p['parent'], last_matcher(adir, repo_name)
    else:
        control, prev = (state['places'][idx - 1]['commit'] if idx > 0 else last_landed(adir, repo_name)), None
    n = next_again(state) if again else None
    old = (p.get('jobs') or {}).get(kind)
    job, err = boxq_submit(adir, kind, repo_name, p['commit'], p['item'], control=control, prev=prev, again=n)
    if job and again and job == old:
        return None, 'the job queue gave back the same job %s for --arg again=%d' % (job, n), n
    return job, err, n


def submit_line(adir, repo_name, state, idx, p, kind, again=False):
    """Submits a missing check of the place, or (again) a new run of one whose job ended infra, stuck or hold; sets
    the place's job. Returns the plain line."""
    name = 'full check' if kind == 'fullcheck' else '%s check' % kind
    old = (p.get('jobs') or {}).get(kind)
    old_cls = (result_of(adir, old) or {}).get('class') if old else None
    job, err, n = submit_check(adir, repo_name, state, idx, p, kind, again=again)
    if not job:
        return 'item %s: the %s could not be submitted (%s)' % (p['item'], name, err)
    p['jobs'][kind] = job
    if not again:
        return 'item %s: %s submitted as %s' % (p['item'], name, job)
    auto = p.setdefault('again_auto', {})
    auto[kind] = int(auto.get(kind) or 0) + 1
    return ('item %s: its %s job %s ended %s; a new run is submitted as %s (--arg again=%d; the train\'s new run %d of %d)'
            % (p['item'], kind, old, old_cls, job, n, auto[kind], AGAIN_AUTO_MAX))


def cancel_unfinished_jobs(adir, place, why, on='on'):
    """A place's jobs that have no result yet are cancelled through boxq (a full check already running on the server is
    refused by boxq and finishes). Returns one line per job."""
    out = []
    for k, job in sorted((place.get('jobs') or {}).items()):
        if not job or result_of(adir, job) is not None:
            continue
        ok, line = boxq_cancel(adir, job, why)
        out.append('item %s: its %s job %s %s %s %s (%s)' % (
            place['item'], k, job, on, place['commit'][:12], 'is cancelled' if ok else 'could not be cancelled', line))
    return out


def cancel_old_jobs(adir, place, onto):
    """Before a place's commit is replaced: its jobs that have no result yet are cancelled through boxq."""
    return cancel_unfinished_jobs(adir, place, 'item %s was rebuilt onto %s: its old commit %s is no longer checked'
                                  % (place['item'], onto[:12], place['commit'][:12]), on='on the old commit')


# ---- places ----

def windows_only_owed(adir, place):
    """What the place's app test and guard checks on rented machines left to the PC (apptest-windows-only.json, the
    results' windows_only): (in, commands, guards). `in` is False while one of them has no passed result yet;
    commands are (step id, text) pairs, guards their names."""
    cmds, guards = [], []
    for k in APP_MACHINE_KINDS:
        if k not in place['checks']:
            continue
        job = place['jobs'].get(k)
        res = result_of(adir, job) if job else None
        if not res or res.get('class') != 'passed':
            return False, [], []
        ids = [str(x) for x in res.get('windows_only') or []]
        if k == 'apptest':
            texts = [str(x) for x in res.get('windows_only_cmds') or []]
            if len(texts) != len(ids):   # a result without the texts: the coordinator reads them in the file
                texts = [''] * len(ids)
            cmds.extend(zip(ids, texts))
        else:
            guards.extend(ids)
    return True, cmds, guards


def place_state(adir, place):
    """Per kind: passed | running | reading | failed | waiting | owed | missing, and the details."""
    out = {}
    for k in place['checks']:
        if k == 'windows-only':
            # waiting until the machines' app test and guard checks passed; passed when they left nothing to the PC;
            # else the coordinator's PC run on this exact commit (train.py record --kind windows-only)
            ready, cmds, guards = windows_only_owed(adir, place)
            pc = (place.get('pc') or {}).get(k)
            if not ready:
                out[k] = 'waiting'
            elif not cmds and not guards:
                out[k] = 'passed'
            elif not pc or pc.get('commit') != place['commit']:
                out[k] = 'owed'
            else:
                out[k] = 'passed' if int(pc.get('exit', 1)) == 0 else 'failed'
            continue
        if k in PC_KINDS:
            pc = (place.get('pc') or {}).get(k)
            if not pc or pc.get('commit') != place['commit']:
                out[k] = 'owed'
            elif k == 'look' or int(pc.get('exit', 1)) == 0:
                out[k] = 'passed'
            else:
                out[k] = 'failed'
            continue
        job = place['jobs'].get(k)
        if not job:
            out[k] = 'missing'
            continue
        res = result_of(adir, job)
        cls = (res or {}).get('class')
        if res is None:
            # a full check still queued while the matcher's full checks are paused (any pause: a final one, or one boxq
            # lifts by itself, such as the server's disk under 30 GB) is stalled, not running: the head's stall limit
            # applies and the coordinator is told (council round 3, seat 3 #2)
            out[k] = 'stalled' if k == 'fullcheck' and held_in_queue(adir, job) else 'running'
        elif cls == 'passed' and not res.get('reading_owed'):
            out[k] = 'passed'
        elif cls == 'ready' or cls == 'passed':
            # "ready", or a passed full check that owes a reading of its lost rows by name (boxq's reading_owed: a
            # recallPrev record missing or not 0): it counts only once the reading names this job with "verdict:
            # accept" (and, for lost rows, each row with its approval class); "reject" makes the place leave (a try)
            out[k] = reading_state(adir, place, k, res)
        elif cls == 'failed':
            out[k] = 'failed'
        elif cls in ('infra', 'stuck', 'hold'):
            # infra: a job that ENDS as infra was cancelled (not by this train: its own cancels come with a new commit
            # or a leave); stuck: boxq ran out of attempts on machine failures; hold: the matcher's full checks were
            # paused. The queue keeps that result under the same job id, so the train asks a new run (--arg again=N),
            # at most AGAIN_AUTO_MAX times per check of this commit; a held one only once the pause is lifted. Beyond
            # that the place is stalled: the coordinator is told once (`train.py resubmit`), and a stalled head leaves
            # after STALLED_HEAD_MAX_MIN.
            used = int((place.get('again_auto') or {}).get(k) or 0)
            if used >= AGAIN_AUTO_MAX or (cls == 'hold' and final_hold(adir)):
                out[k] = 'stalled'
            else:
                out[k] = 'again'
        elif cls == 'refused':
            # the tool refused its own arguments: no new run until the call or the tool is fixed (train.py resubmit)
            out[k] = 'stalled'
        else:
            out[k] = 'waiting'
    return out


def accepted_reading(place):
    """The place's accepted reading record, made fresh for its current commit."""
    acc = place.get('reading')
    if not isinstance(acc, dict) or acc.get('commit') != place['commit']:
        acc = {'commit': place['commit'], 'jobs': {}, 'hashes': {}}
        place['reading'] = acc
    return acc


def reading_state(adir, place, kind, res):
    """'passed' (accepted, now or before on this commit and job, or carried over by its changed-rows hash),
    'rejected' (the reading says reject, or names a lost row not approved) or 'reading' (still owed)."""
    acc = place.get('reading') if isinstance(place.get('reading'), dict) else {}
    if acc.get('commit') == place['commit'] and acc.get('jobs', {}).get(kind) == place['jobs'].get(kind):
        return 'passed'
    verdict, why = reading_verdict(adir, place, kind, res)
    if verdict == 'accept':
        acc = accepted_reading(place)
        acc['jobs'][kind] = place['jobs'][kind]
        acc['hashes'][kind] = rows_hash(res)
        return 'passed'
    if verdict == 'reject':
        place.setdefault('rejected', {})[kind] = {'commit': place['commit'], 'job': place['jobs'].get(kind), 'why': why}
        return 'rejected'
    h = rows_hash(res)
    old = (place.get('read_before') or {}).get(kind)
    if h and old and h == old:
        acc = accepted_reading(place)
        acc['jobs'][kind] = place['jobs'][kind]
        acc['hashes'][kind] = h
        with open(proofs_dir(adir) / ('%s.md' % place['item']), 'a', encoding='utf-8', newline='\n') as f:
            f.write('\ncarried over at %s for commit %s:\n%s: %s\nverdict: accept\n(the changed-rows hash %s equals the '
                    'one accepted before)\n' % (now().strftime('%d %b %H:%M'), place['commit'], kind,
                                                place['jobs'][kind], h[:16]))
        return 'passed'
    return 'reading'


def reading_ok(adir, place, kind, res):
    """Whether the reading of the place's job of `kind` counts as passed (accepted, or carried over)."""
    return reading_state(adir, place, kind, res) == 'passed'


def rejected_why(place, kinds):
    """The plain reason a place's readings of `kinds` said reject."""
    parts = []
    for k in kinds:
        r = (place.get('rejected') or {}).get(k) or {}
        parts.append('its reading of the %s job says reject (job %s%s)' % (
            k, place['jobs'].get(k), '' if r.get('why') in (None, 'the reading says reject') else '; %s' % r.get('why')))
    return '; '.join(parts)


def ask_once(state, key):
    if key in state['asked']:
        return False
    state['asked'].append(key)
    state['asked'] = state['asked'][-500:]
    return True


def coordinator_name(adir):
    return config(adir).get('coordinator_name') or 'coordinator'


def inbox(adir, name, text):
    try:
        chats.inbox_add(adir, name, text, 'train')
    except Exception:  # noqa: BLE001
        pass


def dependents(places, iid, items):
    """Places whose item names iid (or a place that leaves with it) under "after", transitively."""
    out, names = [], {iid}
    for p in places:
        after = worklist.after_of(items.get(p['item'], {}))
        if any(a in names for a in after):
            out.append(p['item'])
            names.add(p['item'])
    return out


def landing_count(adir, repo_name):
    return sum(1 for l in effective(read_log(adir, repo_name)) if l['state'] in ('pushed', 'done'))


def count_conflict(adir, repo_name, state, iid):
    """One more conflict for the item; returns the streak (conflicts with no landing in between)."""
    mark = landing_count(adir, repo_name)
    c = state['conflicts'].get(iid) or {}
    streak = int(c.get('streak') or 0) + 1 if c.get('mark') == mark else 1
    state['conflicts'][iid] = {'streak': streak, 'mark': mark}
    return streak


def delete_train_ref(repo, iid):
    git(repo, 'update-ref', '-d', 'refs/train/%s' % iid)


def parked_dir(adir):
    d = train_dir(adir) / 'parked'
    d.mkdir(parents=True, exist_ok=True)
    return d


def keep_parked(adir, repo_name, iid, place=None):
    """A parked item's commits: refs/parked/<item> at its branch tip (refs/train/<item>, else the place's last own
    commit) and state/train/parked/<item>.json naming its commits. Returns the plain place they are kept, or None when
    the ref could not be made (then refs/train/<item> must stay)."""
    repo = repo_path(adir, repo_name)
    tip = rev(repo, 'refs/train/%s' % iid) or ((place or {}).get('commits') or [None])[-1]
    if not tip:
        return None
    ref = 'refs/parked/%s' % iid
    code, _, _ = git(repo, 'update-ref', ref, tip)
    if code != 0 or rev(repo, ref) != tip:
        return None
    rec = {'item': iid, 'repo': repo_name, 'ref': ref, 'tip': tip, 'at': iso()}
    if place:
        rec.update({k: place.get(k) for k in ('commits', 'base', 'parent', 'commit', 'chat')})
    write_json(parked_dir(adir) / ('%s.json' % iid), rec)
    return '%s (the %s repo; its commits listed in %s)' % (ref, repo_name,
                                                           (parked_dir(adir) / ('%s.json' % iid)).as_posix())


def leave(adir, repo_name, state, place, why, try_counts=False, park=False):
    """A place leaves the train: back to its chat (not a try), its try (fail), or parked. Its jobs with no result yet
    are cancelled through boxq first, so no rented machine keeps checking a commit that will not land. A parked item's
    commits move to refs/parked/<item>; refs/train/<item> is deleted only once the park went through and that ref
    is made."""
    iid = place['item']
    repo = repo_path(adir, repo_name)
    cancelled = cancel_unfinished_jobs(adir, place, 'item %s left the train: %s' % (iid, why))
    if cancelled:
        inbox(adir, coordinator_name(adir), '; '.join(cancelled))
    state['places'] = [p for p in state['places'] if p['item'] != iid]
    run_kit(adir, 'worklist.py', 'from-train', iid, '--why', why)
    parked = False
    if park:
        code, out = run_kit(adir, 'worklist.py', 'park', iid, '--why', why)
        parked = code == 0
    elif try_counts:
        code, out = run_kit(adir, 'worklist.py', 'fail', iid, '--why', why)
        parked = code == 0 and 'parked' in out
    where = 'refs/train/%s' % iid
    if parked:
        kept = keep_parked(adir, repo_name, iid, place)
        if kept:
            delete_train_ref(repo, iid)
            where = kept
        else:
            inbox(adir, coordinator_name(adir), 'item %s is parked, but refs/parked/%s could not be made; its commits '
                  'stay as refs/train/%s' % (iid, iid, iid))
    elif park:
        inbox(adir, coordinator_name(adir), 'item %s could not be parked (%s); it is back with %s and its commits stay '
              'as refs/train/%s' % (iid, (out.splitlines() or ['no reason'])[-1][:200], place['chat'], iid))
    if parked:
        inbox(adir, place['chat'], 'item %s is parked: %s. Its commits are kept as %s.' % (iid, why, where))
    else:
        inbox(adir, place['chat'], 'item %s left the train%s: %s. Its commits are kept as %s.'
              % (iid, ' (a try)' if try_counts else ' (not a try)', why, where))


def leave_with_dependents(adir, repo_name, state, place, why, items, try_counts=False, park=False):
    """The place leaves, and every place behind it built on it (under "after", transitively) leaves too (not a try).
    Returns the dependents' items."""
    idx = next(i for i, p in enumerate(state['places']) if p['item'] == place['item'])
    deps = dependents(state['places'][idx + 1:], place['item'], items)
    leave(adir, repo_name, state, place, why, try_counts=try_counts, park=park)
    for d in deps:
        dp = next((x for x in state['places'] if x['item'] == d), None)
        if dp is not None:
            leave(adir, repo_name, state, dp, 'item %s, which it is built on, left the train' % place['item'])
    return deps


def rebuild(adir, repo_name, state, start_index, items):
    """Rebuilds the places from start_index onto the one before them (or the landed tip). A place that no longer
    applies leaves back to its chat (not a try), and so does every place built on it ("after"); 3 such conflicts
    with no landing between park it. A rebuilt place's old jobs with no result yet are cancelled through boxq.
    Returns the lines to say."""
    out = []
    i = start_index
    items = items or {}
    while i < len(state['places']):
        p = state['places'][i]
        onto = state['places'][i - 1]['commit'] if i > 0 else last_landed(adir, repo_name)
        if p['parent'] == onto:
            i += 1
            continue
        tip, why = build(adir, repo_name, onto, p['commits'])
        if tip is None:
            streak = count_conflict(adir, repo_name, state, p['item'])
            deps = leave_with_dependents(adir, repo_name, state, p, 'it no longer applies after the places ahead of it '
                                         'changed (%s)' % why, items, park=streak >= CONFLICTS_PARK)
            out.append('item %s left the train: it no longer applies (%s)%s' % (
                p['item'], why, '; with it: ' + ', '.join(deps) if deps else ''))
            continue
        out += cancel_old_jobs(adir, p, onto)
        if p.get('reading'):
            p['read_before'] = dict(p['reading'].get('hashes') or {})
        for k in ('waiting_since', 'stalled_since', 'stalled_kinds'):
            p.pop(k, None)
        p.update(parent=onto, commit=tip, jobs={}, pc={}, reading=None, again_auto={}, again_coord={}, rejected={},
                 pc_asked={},
                 patch=worklist.patch_id(repo_path(adir, repo_name), onto, tip), rebuilt_at=iso())
        if p['patch'] != p.get('review_patch'):
            inbox(adir, coordinator_name(adir), 'item %s was rebuilt and its patch id changed: start its re-review '
                  '(chats.py review %s)' % (p['item'], p['item']))
        i += 1
    return out


STALLED_NEXT = {
    'stuck': 'the job queue ran out of attempts (machine failures) and the train\'s %(auto)d new runs are used; once the '
             'cause is fixed (`boxq.py status`), `train.py resubmit %(item)s %(kind)s` starts a new run',
    'infra': 'it was cancelled (not by the train) and the train\'s %(auto)d new runs are used; `train.py resubmit '
             '%(item)s %(kind)s` starts a new run',
    'hold': 'the matcher\'s full checks are paused (`boxq.py status` says why); once the cause is fixed, `boxq.py '
            'clear-hold --by coordinator --why "<what was fixed>"` lifts it and the train submits the check again by '
            'itself (after its %(auto)d new runs: `train.py resubmit %(item)s %(kind)s`)',
    'refused': 'the tool refused its own arguments; once the call or the tool is fixed, `train.py resubmit %(item)s '
               '%(kind)s` starts a new run',
}
STALLED_CAP = (' (`train.py resubmit` runs it again at most %d times per check of a commit; the head\'s stall time counts '
               'from its first stall)')


def stalled_ask(adir, place, kind, res):
    cls = res.get('class')
    limit = float(config(adir).get('train_stalled_head_max_min') or STALLED_HEAD_MAX_MIN)
    if not res:
        hold = held_in_queue(adir, place['jobs'].get(kind)) or {}
        return ('item %s: its %s job %s on commit %s is queued while the matcher\'s full checks are paused (%s%s); the '
                'place waits. Next: fix the cause (`boxq.py status` says it), then `boxq.py clear-hold --by coordinator '
                '--why "<what was fixed>"` (a pause boxq set by itself also ends at its next try that finds the cause '
                'gone). Or take it out: `train.py leave %s --why "<why>"`. As the head it leaves by itself (not a try) '
                'after %d min stalled, stops not counted, so the places behind it go on.'
                % (place['item'], kind, place['jobs'].get(kind), place['commit'][:12], str(hold.get('why') or '?')[:200],
                   '; lifted only by boxq.py clear-hold' if hold.get('final') else '', place['item'], limit))
    return ('item %s: its %s job %s on commit %s ended %s (%s); the place waits. Next: %s%s. Or take it out: '
            '`train.py leave %s --why "<why>"`. As the head it leaves by itself (not a try) after %d min stalled, stops '
            'not counted, so the places behind it go on.'
            % (place['item'], kind, place['jobs'].get(kind), place['commit'][:12], cls, str(res.get('detail') or '')[:200],
               STALLED_NEXT.get(cls, 'read the job (`boxq.py status`)') % {'item': place['item'], 'kind': kind,
                                                                           'auto': AGAIN_AUTO_MAX},
               STALLED_CAP % coord_again_max(adir), place['item'], limit))


def coord_again_max(adir):
    v = config(adir).get('train_coordinator_again_max')
    return int(v) if isinstance(v, int) and not isinstance(v, bool) and v >= 0 else AGAIN_COORD_MAX


def head_ready(states):
    return all(v == 'passed' for v in states.values())


def ready_behind(adir, state, items):
    """The places directly behind the head that may go ahead of it while it waits (registry 10.10): each ready (every
    check passed on its commit, its review on its patch id), not a matcher place (a full check costs about 68
    minutes), not built on the head ("after"). Stops at the first that is not."""
    head = state['places'][0]
    deps = set(dependents(state['places'][1:], head['item'], items))
    out = []
    for p in state['places'][1:]:
        if (p['item'] in deps or is_matcher(items.get(p['item'], {})) or p.get('patch') != p.get('review_patch')
                or not head_ready(place_state(adir, p))):
            break
        out.append(p)
    return out


def move_head_behind(adir, repo_name, state, items, what):
    """A head that waits for a reading or a PC check and is not a matcher place moves behind the ready places directly
    behind it, which are rebuilt by script (their readings carried over by hash) and land first; its waiting clock
    (wait_clock) goes with it, so it still leaves after train_head_wait_max_min. Moving is not a try. Returns the lines
    to say, or [] when nothing moved."""
    head = state['places'][0]
    if is_matcher(items.get(head['item'], {})):
        return []
    ahead = ready_behind(adir, state, items)
    if not ahead:
        return []
    head['wait_clock'] = head.get('wait_clock') or head.get('waiting_since') or iso()
    n = len(ahead)
    state['places'] = state['places'][1:n + 1] + [head] + state['places'][n + 1:]
    names = ', '.join(p['item'] for p in ahead)
    inbox(adir, head['chat'], 'item %s waits for %s: it moved behind %s, which %s ready and land first (not a try); '
          'its place is rebuilt, and its waiting clock goes on' % (head['item'], what, names, 'is' if n == 1 else 'are'))
    out = ['item %s waits for %s: it moved behind %s (ready), which are rebuilt' % (head['item'], what, names)]
    return out + rebuild(adir, repo_name, state, 0, items)


def proof_log(adir, place):
    """Writes state/proofs/<item>.log from the results of the place's exact commit (the lines done reads)."""
    lines = ['TRAIN_PLACE=%s item %s' % (place['commit'], place['item'])]
    marks = {}
    for k in place['checks']:
        if k == 'windows-only':
            _, cmds, guards = windows_only_owed(adir, place)
            pc = (place.get('pc') or {}).get(k)
            if cmds or guards:
                lines.append('WINDOWS_ONLY_OWED=%d (on the PC: %s)' % (len(cmds) + len(guards),
                                                                      ', '.join([c[0] for c in cmds] + guards)))
                lines.append('PC %s on %s: exit %s, log %s' % (k, pc['commit'][:12], pc.get('exit', 0), pc.get('log')))
            else:
                lines.append('PC %s: nothing owed (the app test and guard checks on rented machines left nothing to '
                             'the PC on %s)' % (k, place['commit'][:12]))
        elif k in PC_KINDS:
            pc = place['pc'][k]
            lines.append('PC %s on %s: exit %s, log %s' % (k, pc['commit'][:12], pc.get('exit', 0), pc.get('log')))
        else:
            lines.append('JOB %s %s on %s' % (k, place['jobs'][k], place['commit'][:12]))
        if k in MARKERS:
            marks[MARKERS[k]] = 0
    lines.extend('%s=0' % m for m in sorted(marks))
    lines.append('TRAIN_LANDED=%s' % place['commit'])
    p = proofs_dir(adir) / ('%s.log' % place['item'])
    p.write_text('\n'.join(lines) + '\n', encoding='utf-8', newline='\n')
    return p


def watcher_fresh(adir):
    p = Path(adir) / 'state' / 'watch.log'
    if not p.exists():
        return False, 'the watcher has never run'
    last = None
    for line in reversed(p.read_text(encoding='utf-8', errors='replace').splitlines()):
        try:
            last = parse_time(json.loads(line).get('at'))
        except (ValueError, AttributeError):
            continue
        if last:
            break
    limit = float(config(adir).get('train_watcher_max_age_min') or WATCHER_MAX_AGE_MIN)
    if last is None or now() - last > timedelta(minutes=limit):
        return False, 'the newest watcher round is older than %d min' % limit
    return True, ''


def set_breaker(adir, cause, text):
    try:
        import stopflag
        stopflag.set_flag(cause, text, by='train')
    except Exception:  # noqa: BLE001
        p = Path(adir) / 'state' / 'STOP'
        if not p.exists():
            write_json(p, {'at': iso(), 'by': 'train', 'cause': cause, 'text': text})


def where_seen(adir, place):
    """--seen for "done": the look's picture; else, when the place has an accepted reading on its commit (a matcher
    task's replay, comparison or lost rows read by name), the reading file state/proofs/<item>.md; else "tests only"
    (which "done" refuses for a task that must be seen working)."""
    look = ((place.get('pc') or {}).get('look') or {}).get('seen')
    if look:
        return look
    acc = place.get('reading') if isinstance(place.get('reading'), dict) else {}
    md = proofs_dir(adir) / ('%s.md' % place['item'])
    if acc.get('commit') == place.get('commit') and acc.get('jobs') and md.is_file():
        return str(md)
    return 'tests only'


def finish_landing(adir, repo_name, state, line, place):
    """After the push: the local ref, done with the item's range, the done line, the train ref. Returns True when
    done went through."""
    repo = repo_path(adir, repo_name)
    branch = 'refs/heads/' + weekend_branch(adir)
    local = rev(repo, branch)
    if local != line['new']:
        code, _, err = git(repo, 'update-ref', branch, line['new'], line['old'])
        if code != 0:
            say('the local weekend line could not be moved to %s: %s' % (line['new'][:12], err.strip()[-160:]))
    if place is None:
        place = next((p for p in state['done_owed'] if p.get('item') == line['item']), None)
    if place is None:
        say('the landing of item %s has no record of its checks; the coordinator runs worklist.py done by hand' % line['item'])
        return False
    log = proof_log(adir, place)
    it = item_of(adir, place['item'])[0]
    seen = where_seen(adir, place)
    args = ['done', place['item'], '--commit', line['new'], '--range', '%s..%s' % (line['old'], line['new']),
            '--log', str(log), '--seen', seen, '--covers-not', place.get('covers_not') or 'not said']
    if worklist.proof_marker_of(it) is None:
        args += ['--pass-marker', 'TRAIN_LANDED=']
    code, out = run_kit(adir, 'worklist.py', *args)
    state['done_owed'] = [p for p in state['done_owed'] if p.get('item') != place['item']]
    if code != 0:
        state['done_owed'].append(dict(place, landed=line['new'], why=out[-300:]))
        reason = out.splitlines()[-1:][0][:200] if out else 'no reason'
        # told once per landing and reason: the tick tries "done" again every round
        if ask_once(state, 'done refused %s %s %s' % (place['item'], line['new'],
                                                      hashlib.sha256(reason.encode('utf-8')).hexdigest()[:12])):
            inbox(adir, coordinator_name(adir), 'item %s landed at %s but "done" was refused: %s (told once; the train '
                  'tries "done" again every round)' % (place['item'], line['new'][:12], reason))
        return False
    append_line(log_path(adir, repo_name), {'kind': 'done', 'id': line['id'], 'at': iso()})
    delete_train_ref(repo, place['item'])
    inbox(adir, place['chat'], 'item %s landed on the weekend line at %s and is done' % (place['item'], line['new'][:12]))
    return True


def push(adir, repo_name, new, old):
    wt = worktree(adir, repo_name)
    env = {'AUTOPILOT_DIR': str(adir)}
    code, out, err = git(wt, 'push', '--porcelain', '--force-with-lease=refs/heads/%s:%s' % (weekend_branch(adir), old),
                         remote_name(adir), '%s:refs/heads/%s' % (new, weekend_branch(adir)), env=env, timeout=600)
    return code == 0, (out + err).strip()


def land(adir, repo_name, state, place, redo_of=None):
    """Lands the head. Returns a plain line. The stop is read again right before the landing line is written, so a
    stop set during the round logs nothing (the push would be refused and the line left for a breaker)."""
    repo = repo_path(adir, repo_name)
    expected = last_landed(adir, repo_name)
    remote = remote_tip(adir, repo)
    if remote is None:
        return 'the remote could not be read; nothing lands this round'
    if remote != expected:
        text = ('the remote %s weekend line is at %s, not at the train\'s last logged landing %s: a push went round the '
                'train; nothing is built on it' % (repo_name, remote[:12] or 'nothing', expected[:12]))
        set_breaker(adir, 'train-foreign-tip', text)
        return text
    if place['parent'] != expected:
        return 'the head was built on %s, not on the weekend tip %s; it is rebuilt first' % (place['parent'][:12], expected[:12])
    flag = stop_flag(adir)
    if flag is not None:
        return 'item %s does not land: the work was stopped during this round (%s)' % (place['item'], flag.get('cause'))
    line = dict({'kind': 'landing', 'id': '%s-%d' % (place['commit'][:12], int(time.time() * 1000)), 'at': iso(),
                 'repo': repo_name, 'item': place['item'], 'chat': place['chat'], 'new': place['commit'], 'old': expected,
                 'matcher': bool(place.get('matcher')),
                 'wt': (train_dir(adir) / ('wt-%s' % repo_name)).as_posix()}, **me())
    if redo_of:
        line['redo_of'] = redo_of
    append_line(log_path(adir, repo_name), line)
    ok, out = push(adir, repo_name, place['commit'], expected)
    if not ok:
        now_tip = remote_tip(adir, repo)
        if now_tip == place['commit']:
            ok = True
        elif now_tip is not None and now_tip != expected:
            set_breaker(adir, 'train-foreign-tip', 'the remote %s weekend line moved to %s while the train pushed item %s'
                        % (repo_name, now_tip[:12], place['item']))
            return 'the push of item %s was refused and the remote moved to a foreign commit: the work is stopped' % place['item']
        else:
            return 'the push of item %s did not go through (%s); the next tick tries again or gives it up' % (
                place['item'], out.splitlines()[-1:][0][:160] if out else 'no reason')
    append_line(log_path(adir, repo_name), dict({'kind': 'pushed', 'id': line['id'], 'at': iso()}, **me()))
    state['places'] = [p for p in state['places'] if p['item'] != place['item']]
    state['done_owed'].append(dict(place))
    finished = finish_landing(adir, repo_name, state, line, place)
    return 'item %s landed at %s%s' % (place['item'], place['commit'][:12], '' if finished else ' (done owed)')


def recover(adir, repo_name, state):
    """The newest landing line whose push or done is missing: finished, pushed again, or given up."""
    chain = effective(read_log(adir, repo_name))
    if not chain:
        return None
    line = chain[-1]
    repo = repo_path(adir, repo_name)
    if line['state'] == 'done':
        return None
    if line['state'] == 'pushed':
        place = next((p for p in state['places'] if p['item'] == line['item']), None)
        if place is not None:
            state['places'] = [p for p in state['places'] if p['item'] != line['item']]
            state['done_owed'] = [p for p in state['done_owed'] if p.get('item') != line['item']] + [dict(place)]
        if finish_landing(adir, repo_name, state, line, None):
            return 'finished the landing of item %s (its "done" was owed)' % line['item']
        return 'the landing of item %s is pushed; its "done" is still owed' % line['item']
    remote = remote_tip(adir, repo)
    if remote is None:
        return 'the remote could not be read; the pending landing of item %s waits' % line['item']
    if remote == line['new']:
        append_line(log_path(adir, repo_name), dict({'kind': 'pushed', 'id': line['id'], 'at': iso(),
                                                     'rewritten': True}, **me()))
        place = next((p for p in state['places'] if p['item'] == line['item']), None)
        if place is not None:
            state['places'] = [p for p in state['places'] if p['item'] != line['item']]
            state['done_owed'].append(dict(place))
        finish_landing(adir, repo_name, state, line, None)
        return 'the push of item %s had been made; its landing is finished' % line['item']
    if remote != line['old']:
        set_breaker(adir, 'train-foreign-tip', 'the remote %s weekend line is at %s, neither the pending landing of item %s '
                    'nor where it started' % (repo_name, remote[:12], line['item']))
        return 'the remote weekend line is foreign: the work is stopped'
    # the push was never made
    place = next((p for p in state['places'] if p['item'] == line['item']), None)
    still = (place is not None and state['places'] and state['places'][0]['item'] == line['item']
             and place['commit'] == line['new'] and head_ready(place_state(adir, place)) and stop_flag(adir) is None)
    append_line(log_path(adir, repo_name), {'kind': 'abandoned', 'id': line['id'], 'at': iso(),
                                            'why': 'push never made; ' + ('pushed again under a new line' if still else
                                                                          'its checks no longer all match')})
    if still:
        return land(adir, repo_name, state, place, redo_of=line['id'])
    return 'the landing of item %s was logged but never pushed; given up (its checks no longer all match)' % line['item']


def guards_folder(adir):
    """The guard checks' folder as boxq.py names it: AUTOPILOT_GUARDS_DIR, config guards_dir, else beside the app repo."""
    g = os.environ.get('AUTOPILOT_GUARDS_DIR') or config(adir).get('guards_dir')
    if g:
        return Path(g).as_posix()
    app = repo_path(adir, 'app')
    return (Path(app).parent / 'shiru-guards').as_posix() if app else 'shiru-guards'


def pc_checkouts_dir(adir):
    return train_dir(adir) / 'pc'


def pc_checkout(adir, repo_name, p):
    """A fresh checkout of exactly the place's commit for a PC check (state/train/pc/<item>-<commit12>, a detached
    worktree made once per commit; never the train's own worktree, which every round resets). Returns (path, None) or
    (None, the plain reason)."""
    d = pc_checkouts_dir(adir) / ('%s-%s' % (p['item'], p['commit'][:12]))
    repo = repo_path(adir, repo_name)
    if (d / '.git').exists():
        if rev(d, 'HEAD') == p['commit']:
            return d, None
        return None, 'the PC checkout %s is not at %s' % (d.as_posix(), p['commit'][:12])
    d.parent.mkdir(parents=True, exist_ok=True)
    git(repo, 'worktree', 'prune')
    code, _, err = git(repo, 'worktree', 'add', '--detach', str(d), p['commit'], timeout=900)
    if code != 0:
        return None, 'a checkout of %s could not be made: %s' % (p['commit'][:12], err.strip()[-200:])
    return d, None


def checkout_problem(adir, repo_name, p, checkout):
    """Why a PC run's checkout is not one of exactly the place's commit (None when it is): its HEAD must be the
    commit, no tracked file changed, and it must not be the train's own worktree."""
    d = Path(checkout)
    if not d.is_dir():
        return 'the checkout %s does not exist' % d.as_posix()
    if same_dir(d, train_dir(adir) / ('wt-%s' % repo_name)):
        return 'the checkout is the train\'s own worktree, which every round resets; run it in a fresh checkout'
    head = rev(d, 'HEAD')
    if head != p['commit']:
        return 'the checkout %s is at %s, not at the place\'s commit %s' % (d.as_posix(), (head or 'nothing')[:12],
                                                                           p['commit'][:12])
    code, out, _ = git(d, 'status', '--porcelain', '--untracked-files=no')
    if code != 0:
        return 'git cannot read the checkout %s' % d.as_posix()
    if out.strip():
        return 'the checkout %s has changed tracked files (%s)' % (d.as_posix(), out.strip().splitlines()[0][:120])
    return None


def pc_ask(adir, repo_name, p, k):
    """The coordinator's inbox line for a PC check of a place: a look, or the windows-only commands and guards the
    rented machines left to the PC (run under the PC lock, looks.py run), each in a fresh checkout of the place's
    exact commit (pc_checkout), which `record --checkout` checks."""
    d, err = pc_checkout(adir, repo_name, p)
    where = ('the fresh checkout %s (exactly %s; install its packages there first)' % (d.as_posix(), p['commit'])
             if d else 'a fresh worktree of exactly %s that you make (`git -C %s worktree add --detach <dir> %s`; the '
             'train could not: %s)' % (p['commit'], Path(repo_path(adir, repo_name)).as_posix(), p['commit'], err))
    co = d.as_posix() if d else '<that dir>'
    limit = float(config(adir).get('train_head_wait_max_min') or HEAD_WAIT_MAX_MIN)
    tail = (' As the head it waits for this at most %d min (stops not counted), asked again every %d min, then leaves '
            '(not a try).' % (limit, float(config(adir).get('train_pc_reask_min') or PC_REASK_MIN)))
    if k == 'look':
        return ('item %s: run the look on commit %s in %s, then `train.py record %s --kind look --commit %s --checkout '
                '%s --log <its log> --seen <picture>`.%s' % (p['item'], p['commit'][:12], where, p['item'], p['commit'],
                                                             co, tail))
    _, cmds, guards = windows_only_owed(adir, p)
    runs = ['`%s` (%s)' % (text or 'its command in %s' % WINDOWS_ONLY, sid) for sid, text in cmds]
    if guards:
        runs.append('`node %s/run-guards.mjs %s --only %s`' % (guards_folder(adir), co, ','.join(guards)))
    return ('item %s: the rented machines passed its app test and guard checks on commit %s; owed on the PC (Windows-only, '
            '%s): in %s, under the PC lock (`looks.py run --who <you> --why "windows-only %s" -- <command>`) run %s; then '
            '`train.py record %s --kind windows-only --commit %s --checkout %s --log <one log of all of them> --exit <0 '
            'only if every one passed>`.%s'
            % (p['item'], p['commit'][:12], WINDOWS_ONLY, where, p['item'], '; '.join(runs), p['item'], p['commit'], co,
               tail))


def pc_ask_due(adir, state, idx, p, k):
    """Whether the coordinator is asked for the place's PC check now: the first time for this commit, and again every
    train_pc_reask_min (30) minutes while the place is the head waiting for it (inbox lines are marked read once
    printed, so a coordinator restarted after the first ask never sees it)."""
    first = ask_once(state, 'pc %s %s %s' % (p['item'], k, p['commit']))
    if first:
        return True
    if idx != 0 or not p.get('waiting_since'):
        return False
    rec = (p.get('pc_asked') or {}).get(k) or {}
    last = parse_time(rec.get('at')) if rec.get('commit') == p['commit'] else None
    every = float(config(adir).get('train_pc_reask_min') or PC_REASK_MIN)
    return last is None or now() - last >= timedelta(minutes=every)


def reading_ask(adir, p, k):
    """The chat's inbox line for a reading owed: the file, the lines it needs, the verdict and what each verdict does."""
    res = result_of(adir, p['jobs'][k]) or {}
    owed = res.get('owed') or []
    limit = float(config(adir).get('train_head_wait_max_min') or HEAD_WAIT_MAX_MIN)
    text = ('item %s: read the %s job %s on commit %s%s and write state/proofs/%s.md with "commit: %s", the line '
            '"%s: %s", the rows read by name, and below them "verdict: accept" or "verdict: reject" for this job. '
            % (p['item'], k, p['jobs'][k], p['commit'][:12], ' (%s)' % '; '.join(owed) if owed else '', p['item'],
               p['commit'], k, p['jobs'][k]))
    if k == 'fullcheck' and res.get('reading_owed'):
        n = lost_count(res)
        text += ('Below the job line, name every lost row (%s) on its own line with its approval class: '
                 '"lost owner|on-behalf|none: <row>" (owner: his own words; on-behalf: approved by the coordinator on '
                 'his behalf; none: not approved). ' % ('%d rows' % n if n else 'the result does not count them'))
    text += ('Accept lands it; reject, or a lost row marked none, makes it leave the train (a try); no verdict%s is still '
             'owed, and as the head it waits for it at most %d min (stops not counted), then leaves (not a try).'
             % (', or fewer lost rows named than lost,' if k == 'fullcheck' and res.get('reading_owed') else '', limit))
    return text


def tick_repo(adir, repo_name):
    out = []
    repo = repo_path(adir, repo_name)
    if not repo:
        return ['the %s repo is not known; its train does not run' % repo_name]
    lock = TrainLock(adir, repo_name)
    if not lock.acquire():
        return ['another train.py holds the %s train; this round is skipped' % repo_name]
    try:
        state = load_state(adir, repo_name)
        stopped = stop_flag(adir)
        items = {str(i.get('id')): i for i in load_list(adir)['items']}
        for p in state['places']:
            if p.get('patch') != p.get('review_patch') and p['item'] in items:
                if not review_ok_for(adir, items[p['item']], repo, p['parent'], p['commit']):
                    p['review_patch'] = p.get('patch')     # a new review passed on the place's own patch id
        if stopped is None:
            r = recover(adir, repo_name, state)
            if r:
                out.append(r)
            for owed in list(state['done_owed']):
                ln = next((l for l in effective(read_log(adir, repo_name)) if l.get('item') == owed['item']
                           and l['state'] == 'pushed'), None)
                if ln:
                    finish_landing(adir, repo_name, state, ln, owed)
        # results: a failed place, or one whose reading says reject, leaves (its try) with its dependents (not a try);
        # the rest is rebuilt
        changed = True
        while changed:
            changed = False
            for idx, p in enumerate(list(state['places'])):
                st = place_state(adir, p)
                bad = [k for k, v in st.items() if v == 'failed']
                rejected = [k for k, v in st.items() if v == 'rejected']
                if (bad or rejected) and stopped is None:
                    parts = (['its %s check failed' % '/'.join(bad)] if bad else []) + (
                        [rejected_why(p, rejected)] if rejected else [])
                    leave_with_dependents(adir, repo_name, state, p, '%s on %s' % ('; '.join(parts), p['commit'][:12]),
                                          items, try_counts=True)
                    out.append('item %s left the train: %s' % (p['item'], '; '.join(parts)))
                    out += rebuild(adir, repo_name, state, idx, items)
                    changed = True
                    break
        if stopped is None and state['places']:
            # The head whose own checks are in but which owes a reading or a review (PLAN-v10 section C, PLAN-final):
            # a FIRST reading (no reading of this item yet) is asked of its chat and waited for; a reading owed after a
            # rebuild (the one read before no longer carries over) or a new review is ejected at once (not a try);
            # any head waiting for its reading more than 2 hours (stop time not counted) is ejected too. A passed full
            # check that owes a reading of its lost rows counts as the head's own check here (same 2-hour limit,
            # train_head_wait_max_min, stop time not counted, not a try: registry 10.8).
            # A head with a stalled job (stuck, held, refused, its new runs used) leaves after
            # train_stalled_head_max_min (stop time not counted, not a try), so the places behind it go on.
            head = state['places'][0]
            st = place_state(adir, head)
            own = {k: v for k, v in st.items() if k != 'fullcheck' or v == 'reading'}
            review_bad = head.get('patch') != head.get('review_patch')
            reading_owed = 'reading' in own.values()
            # a PC check (a look, the windows-only run) owed once every other check is in: the head waits for the
            # coordinator, on the same clock as a reading (seat 1 #4: it counted neither as waiting nor as stalled)
            pc_owed = sorted(k for k, v in own.items() if v == 'owed' and k in PC_KINDS)
            in_and_owed = all(v in ('passed', 'reading', 'owed') for v in own.values()) and (
                reading_owed or pc_owed or review_bad)
            why = None
            moved = []
            if in_and_owed:
                head.setdefault('waiting_since', head.get('wait_clock') or iso())
                waited = worklist.worked_seconds(Path(adir), parse_time(head['waiting_since']), now()) / 60.0
                # "after a rebuild" only when a replay or comparison check owes a reading and its kind was read before
                # the rebuild (an earlier changed-rows hash); a full check's lost-rows reading is always a first one
                # (PLAN-final; council round 3, seat 3 #1)
                read_before = head.get('read_before') or {}
                reread = [k for k, v in own.items() if v == 'reading' and k != 'fullcheck' and read_before.get(k)]
                first = reading_owed and not review_bad and not reread
                what = ' and '.join((['its reading'] if reading_owed else []) + (['its %s' % k for k in pc_owed]))
                if review_bad:
                    why = 'it reached the head with a new review owed'
                elif reading_owed and not first:
                    why = 'it reached the head with a reading owed after a rebuild'
                elif waited > float(config(adir).get('train_head_wait_max_min') or HEAD_WAIT_MAX_MIN):
                    why = 'it waited %d min at the head for %s (stops not counted)' % (waited, what)
                elif (moved := move_head_behind(adir, repo_name, state, items, what)):
                    out += moved
                elif reading_owed and ask_once(state, 'waiting head %s %s' % (head['item'], head['commit'])):
                    out.append('item %s waits at the head for its first reading (asked of %s)' % (head['item'], head['chat']))
                elif pc_owed and ask_once(state, 'waiting head pc %s %s' % (head['item'], head['commit'])):
                    out.append('item %s waits at the head for %s (asked of %s)' % (head['item'], what,
                                                                                  coordinator_name(adir)))
            else:
                head.pop('waiting_since', None)
            stalled = sorted(k for k, v in st.items() if v == 'stalled')
            if not stalled and all(st.get(k) in (None, 'passed', 'reading') for k in head.get('stalled_kinds') or []):
                # every check that stalled under the clock has passed: a later stall of the same commit starts its own
                # clock (council round 3, seat 1 #2); one still on a new run keeps it (round 2, seat 1 #6)
                head.pop('stalled_since', None)
                head.pop('stalled_kinds', None)
            if stalled and not why:
                # the clock runs from the first stall of this commit: a new run the coordinator asks does not restart
                # it (seat 1 #6); a rebuild (a new commit) does
                head.setdefault('stalled_since', iso())
                head['stalled_kinds'] = sorted(set(head.get('stalled_kinds') or []) | set(stalled))
                waited = worklist.worked_seconds(Path(adir), parse_time(head['stalled_since']), now()) / 60.0
                if waited > float(config(adir).get('train_stalled_head_max_min') or STALLED_HEAD_MAX_MIN):
                    why = 'its %s job%s stalled at the head for %d min (stops not counted)' % (
                        '/'.join(stalled), '' if len(stalled) == 1 else 's', waited)
            if why:
                deps = leave_with_dependents(adir, repo_name, state, head, why, items)
                inbox(adir, coordinator_name(adir), 'item %s left the head of the %s train (not a try): %s%s' % (
                    head['item'], repo_name, why, '; with it: ' + ', '.join(deps) if deps else ''))
                out.append('item %s was ejected from the head (not a try): %s' % (head['item'], why))
                out += rebuild(adir, repo_name, state, 0, items)
        # submit, ask, land
        for idx, p in enumerate(state['places']):
            st = place_state(adir, p)
            for k, v in st.items():
                if v == 'reading' and ask_once(state, 'read %s %s %s' % (p['item'], p['commit'], p['jobs'].get(k))):
                    inbox(adir, p['chat'], reading_ask(adir, p, k))
            if p.get('patch') != p.get('review_patch') and ask_once(state, 'review %s %s' % (p['item'], p.get('patch'))):
                inbox(adir, coordinator_name(adir), 'item %s: its place\'s patch id %s is not the reviewed one; start its '
                      're-review (chats.py review %s)' % (p['item'], str(p.get('patch'))[:12], p['item']))
            if stopped is not None:
                continue
            for k, v in st.items():
                if v in ('missing', 'again') and k != 'fullcheck':
                    out.append(submit_line(adir, repo_name, state, idx, p, k, again=v == 'again'))
                elif v == 'owed' and k in PC_KINDS and pc_ask_due(adir, state, idx, p, k):
                    again = bool((p.get('pc_asked') or {}).get(k))
                    inbox(adir, coordinator_name(adir), ('again (the head waits for it): ' if again else '')
                          + pc_ask(adir, repo_name, p, k))
                    p.setdefault('pc_asked', {})[k] = {'commit': p['commit'], 'at': iso()}
                    if again:
                        out.append('item %s: its %s is asked of the coordinator again' % (p['item'], k))
                elif v == 'stalled' and ask_once(state, 'stalled %s %s %s' % (p['item'], k, p['jobs'].get(k))):
                    res = result_of(adir, p['jobs'][k]) or {}
                    inbox(adir, coordinator_name(adir), stalled_ask(adir, p, k, res))
                    out.append('item %s: its %s job %s %s; the coordinator is told' % (
                        p['item'], k, p['jobs'][k], 'ended %s' % res.get('class') if res else
                        'is queued while the full checks are paused'))
        if stopped is None and state['places']:
            head = state['places'][0]
            st = place_state(adir, head)
            others = {k: v for k, v in st.items() if k != 'fullcheck'}
            if st.get('fullcheck') in ('missing', 'again') and head_ready(others) \
                    and head.get('patch') == head.get('review_patch'):
                out.append(submit_line(adir, repo_name, state, 0, head, 'fullcheck', again=st['fullcheck'] == 'again'))
                st = place_state(adir, head)
            if head_ready(st) and head.get('patch') == head.get('review_patch'):
                fresh, why = watcher_fresh(adir)
                if not fresh:
                    out.append('item %s is ready but does not land: %s' % (head['item'], why))
                else:
                    out.append(land(adir, repo_name, state, head))
                    out += rebuild(adir, repo_name, state, 0, items)
        if stopped is not None:
            out.append('the work is stopped (%s): nothing is submitted, rebuilt or landed' % stopped.get('cause'))
        save_state(adir, repo_name, state)
    finally:
        lock.release()
    return out


def last_matcher(adir, repo_name):
    for l in reversed(effective(read_log(adir, repo_name))):
        if l['state'] in ('pushed', 'done') and l.get('matcher'):
            return l['new']
    return None


# ---- commands ----

def find_branch(adir, repo, iid, given=None):
    if given:
        if not rev(repo, given):
            raise Refused('the %s repo has no branch or commit "%s"' % ('item\'s', given))
        return given
    code, out, _ = git(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')
    hits = [b for b in out.split() if iid in b]
    if len(hits) != 1:
        raise Refused('give --branch: %s branches name item %s (%s)' % (len(hits) or 'no', iid, ', '.join(hits[:5])))
    return hits[0]


def find_base(adir, repo_name, it, tip, given=None):
    repo = repo_path(adir, repo_name)
    if given:
        b = rev(repo, given)
        if not b or not is_ancestor(repo, b, tip):
            raise Refused('the base %s is not below the item\'s commits' % given)
        return b
    state = load_state(adir, repo_name)
    for p in reversed(state['places']):
        if is_ancestor(repo, p['commit'], tip):
            return p['commit']
    landed = last_landed(adir, repo_name)
    if landed and is_ancestor(repo, landed, tip):
        return landed
    code, out, _ = git(repo, 'merge-base', tip, 'refs/heads/' + weekend_branch(adir))
    if code != 0 or not out.strip():
        raise Refused('the item\'s commits share nothing with the weekend line')
    return out.strip()


def cmd_base(adir, a):
    it, _ = item_of(adir, a.item)
    repo_name = repo_of(it)
    state = load_state(adir, repo_name)
    for dep in worklist.after_of(it):
        p = next((x for x in state['places'] if x['item'] == dep), None)
        if p:
            say(p['commit'])
            return 0
    tip = last_landed(adir, repo_name)
    if not tip:
        raise Refused('the list names no starting commit for the %s repo (worklist.py set-base)' % repo_name)
    say(tip)
    return 0


def cmd_review_info(adir, a):
    it, _ = item_of(adir, a.item)
    repo_name = repo_of(it)
    repo = repo_path(adir, repo_name)
    place = next((p for p in load_state(adir, repo_name)['places'] if p['item'] == str(it['id'])), None)
    if place is not None and not a.branch and not a.base:
        # In the train (its branch is gone): the change a re-review reads is the place as built now, parent..commit,
        # with the patch id the tick compares the review with.
        pid = worklist.patch_id(repo, place['parent'], place['commit'])
        say('item %s, repo %s: the change is %s..%s (its place in the train%s)' % (
            it['id'], repo_name, place['parent'], place['commit'], ', rebuilt %s' % place['rebuilt_at']
            if place.get('rebuilt_at') else ''))
        say('patch: %s' % (pid or 'none (the change is empty)'))
        return 0 if pid else 1
    branch = find_branch(adir, repo, str(it['id']), a.branch)
    tip = rev(repo, branch)
    base = find_base(adir, repo_name, it, tip, a.base)
    pid = worklist.patch_id(repo, base, tip)
    say('item %s, repo %s: the change is %s..%s (branch %s)' % (it['id'], repo_name, base, tip, branch))
    say('patch: %s' % (pid or 'none (the change is empty)'))
    return 0 if pid else 1


def cmd_join(adir, a):
    flag = stop_flag(adir)
    if flag:
        say('refused: the work is stopped (%s: %s); nothing joins the train' % (flag.get('cause'), flag.get('text')))
        return 2
    it, data = item_of(adir, a.item)
    iid = str(it['id'])
    repo_name = repo_of(it)
    repo = repo_path(adir, repo_name)
    if it.get('state') != 'doing':
        raise Refused('item %s is %s; only an item in work joins the train' % (iid, it.get('state') or 'todo'))
    if worklist.who_of(it) != a.who:
        raise Refused('item %s was started by %s, not by %s' % (iid, worklist.who_of(it), a.who))
    if not (a.covers_not or '').strip():
        raise Refused('--covers-not is empty: say what this item does not cover (it goes into "done")')
    branch = find_branch(adir, repo, iid, a.branch)
    tip = rev(repo, branch)
    base = find_base(adir, repo_name, it, tip, a.base)
    code, out, _ = git(repo, 'rev-list', '--reverse', '--parents', '%s..%s' % (base, tip))
    rows = [l.split() for l in out.splitlines() if l.strip()]
    if not rows:
        raise Refused('the branch %s has no commit above %s' % (branch, base[:12]))
    if any(len(r) > 2 for r in rows):
        raise Refused('the branch %s holds a merge commit; the train replays plain commits only (rebase it)' % branch)
    commits = [r[0] for r in rows]
    code, out = run_kit(adir, 'gate.py', 'check', '--repo', repo, '--base', base, '--head', tip, '--repo-name', repo_name)
    if code != 0:
        raise Refused('gate.py check refuses the item\'s commits: %s' % (out.splitlines()[0] if out else 'exit %d' % code))
    patch = worklist.patch_id(repo, base, tip)
    if config(adir).get('train_review_before_join', True) is not False:
        probs = review_ok_for(adir, it, repo, base, tip)
        if probs:
            raise Refused(probs[0])
    lock = TrainLock(adir, repo_name, wait=120)
    if not lock.acquire():
        raise Refused('another train.py holds the %s train for 2 minutes; try again' % repo_name)
    try:
        state = load_state(adir, repo_name)
        if any(p['item'] == iid for p in state['places']):
            raise Refused('item %s is in the train already' % iid)
        if is_matcher(it) and sum(1 for p in state['places'] if p.get('matcher')) >= MATCHER_PLACES_MAX:
            raise Refused('the matcher train is full (one place in its full check and 2 waiting): hold item %s and '
                          'build the next, or take a matcher read item' % iid)
        onto = state['places'][-1]['commit'] if state['places'] else last_landed(adir, repo_name)
        new, why = build(adir, repo_name, onto, commits)
        if new is None:
            streak = count_conflict(adir, repo_name, state, iid)
            save_state(adir, repo_name, state)
            if streak >= CONFLICTS_PARK:
                code, out = run_kit(adir, 'worklist.py', 'park', iid, '--why',
                                    'did not apply to the train %d times with no landing between: %s' % (streak, why))
                say('refused: item %s does not apply to the train (%s); %d conflicts with no landing between: parked'
                    % (iid, why, streak))
                return 1
            say('refused: item %s does not apply to the train (%s); rebase it onto %s and join again (not a try; '
                'conflict %d of %d)' % (iid, why, onto[:12], streak, CONFLICTS_PARK))
            return 1
        code, out, err = git(repo, 'update-ref', 'refs/train/%s' % iid, tip)
        if code != 0:
            raise Refused('could not keep the item\'s commits as refs/train/%s: %s' % (iid, err.strip()))
        place = {'item': iid, 'chat': a.who, 'repo': repo_name, 'matcher': is_matcher(it), 'base': base,
                 'commits': commits, 'parent': onto, 'commit': new, 'patch': worklist.patch_id(repo, onto, new),
                 'review_patch': review_patch(adir, iid) or patch, 'checks': default_checks(it), 'jobs': {}, 'pc': {},
                 'reading': None, 'joined_at': iso(), 'covers_not': a.covers_not.strip()}
        code, out = run_kit(adir, 'worklist.py', 'to-train', iid, '--who', a.who)
        if code != 0:
            delete_train_ref(repo, iid)
            raise Refused('the list did not take the item into the train: %s' % out)
        state['places'].append(place)
        state['conflicts'].pop(iid, None)
        save_state(adir, repo_name, state)
    finally:
        lock.release()
    deleted = ''
    if branch.startswith('refs/') is False and rev(repo, 'refs/heads/' + branch):
        code, _, err = git(repo, 'branch', '-D', branch)
        deleted = '; its branch %s was deleted' % branch if code == 0 else (
            '; its branch %s stays until its worktree is removed (%s)' % (branch, err.strip().splitlines()[-1:][0][:120] if err.strip() else ''))
    say('item %s joined the %s train at place %d as %s (commits kept as refs/train/%s%s)'
        % (iid, repo_name, len(state['places']), new[:12], iid, deleted))
    if place['patch'] != place['review_patch']:
        say('note: the place\'s patch id differs from the reviewed one; the coordinator is asked for a re-review')
    return 0


def cmd_tick(adir, a):
    names = [a.repo] if a.repo else [r for r in ('app', 'server') if repo_path(adir, r)]
    for r in names:
        for line in tick_repo(adir, r) or ['the %s train: nothing to do' % r]:
            say('%s: %s' % (r, line))
    return 0


def find_place(adir, iid):
    for r in ('app', 'server'):
        if not repo_path(adir, r):
            continue
        s = load_state(adir, r)
        for p in s['places']:
            if p['item'] == iid:
                return r, s, p
    raise Refused('item %s has no place in a train' % iid)


def cmd_record(adir, a):
    if a.kind not in PC_KINDS:
        raise Refused('--kind must be one of %s' % ', '.join(PC_KINDS))
    repo_name, _, _ = find_place(adir, a.item)
    lock = TrainLock(adir, repo_name, wait=120)
    if not lock.acquire():
        raise Refused('another train.py holds the %s train; try again' % repo_name)
    try:
        state = load_state(adir, repo_name)
        p = next((x for x in state['places'] if x['item'] == a.item), None)
        if p is None:
            raise Refused('item %s left the train meanwhile' % a.item)
        if p['commit'] != (rev(repo_path(adir, repo_name), a.commit) or a.commit):
            raise Refused('the place of item %s is now at %s, not %s: run it again on %s' % (a.item, p['commit'][:12], a.commit[:12], p['commit']))
        if a.kind not in p['checks']:
            raise Refused('item %s does not need a %s' % (a.item, a.kind))
        if a.kind == 'windows-only' and not windows_only_owed(adir, p)[0]:
            raise Refused('the app test and guard checks of item %s on rented machines have not both passed on %s yet, so '
                          'what is owed on the PC is not known; wait for the inbox line' % (a.item, p['commit'][:12]))
        if a.kind == 'windows-only' and not a.checkout:
            raise Refused('--checkout <the checkout it ran in> is needed: the windows-only run must be in a fresh checkout '
                          'of exactly %s (the inbox line names one)' % p['commit'])
        if a.checkout:
            why = checkout_problem(adir, repo_name, p, a.checkout)
            if why:
                raise Refused('%s; run it again in a checkout of exactly %s' % (why, p['commit']))
        if not Path(a.log).is_file():
            raise Refused('the log %s does not exist' % a.log)
        if a.kind == 'look':
            if not a.seen or not Path(a.seen).exists():
                raise Refused('a look needs --seen <the picture or saved read>')
            code = 0
        else:
            if a.exit is None:
                raise Refused('--exit <the exit code of the run> is needed')
            code = int(a.exit)
        body = Path(a.log).read_bytes()
        p.setdefault('pc', {})[a.kind] = {'commit': p['commit'], 'log': Path(a.log).resolve().as_posix(), 'exit': code,
                                          'seen': Path(a.seen).resolve().as_posix() if a.seen else None, 'at': iso(),
                                          'checkout': Path(a.checkout).resolve().as_posix() if a.checkout else None,
                                          'id': 'pc-%s' % hashlib.sha256(body).hexdigest()[:12]}
        save_state(adir, repo_name, state)
    finally:
        lock.release()
    say('recorded the %s of item %s on %s (exit %d)' % (a.kind, a.item, a.commit[:12], code))
    return 0


def cmd_leave(adir, a):
    repo_name, _, _ = find_place(adir, a.item)
    lock = TrainLock(adir, repo_name, wait=120)
    if not lock.acquire():
        raise Refused('another train.py holds the %s train; try again' % repo_name)
    try:
        state = load_state(adir, repo_name)
        idx = next(i for i, p in enumerate(state['places']) if p['item'] == a.item)
        items = {str(i.get('id')): i for i in load_list(adir)['items']}
        deps = leave_with_dependents(adir, repo_name, state, state['places'][idx], a.why, items)
        if stop_flag(adir) is None:
            for line in rebuild(adir, repo_name, state, idx, items):
                say(line)
        save_state(adir, repo_name, state)
    finally:
        lock.release()
    say('item %s left the %s train (not a try)%s' % (a.item, repo_name, '; with it: ' + ', '.join(deps) if deps else ''))
    return 0


def cmd_resubmit(adir, a):
    """The coordinator asks a new run (--arg again=N) of one check of a place whose job ended infra, stuck, hold or
    refused (or ran out of the train's own new runs): the place's job is set to the new one. Not counted among the
    train's automatic new runs."""
    flag = stop_flag(adir)
    if flag:
        say('refused: the work is stopped (%s); nothing is submitted' % flag.get('cause'))
        return 2
    if a.kind not in BOXQ_KINDS:
        raise Refused('--kind must be a job-queue check (%s); the PC checks are recorded with `train.py record`'
                      % ', '.join(BOXQ_KINDS))
    repo_name, _, _ = find_place(adir, a.item)
    lock = TrainLock(adir, repo_name, wait=120)
    if not lock.acquire():
        raise Refused('another train.py holds the %s train; try again' % repo_name)
    try:
        state = load_state(adir, repo_name)
        idx = next((i for i, x in enumerate(state['places']) if x['item'] == a.item), None)
        if idx is None:
            raise Refused('item %s left the train meanwhile' % a.item)
        p = state['places'][idx]
        if a.kind not in p['checks']:
            raise Refused('item %s does not need a %s check' % (a.item, a.kind))
        old = p['jobs'].get(a.kind)
        res = result_of(adir, old) if old else None
        if old and res is None:
            raise Refused('its %s job %s has no result yet; a new run is asked only of a finished one' % (a.kind, old))
        if res and res.get('class') in ('passed', 'ready'):
            raise Refused('its %s job %s ended %s; nothing to run again' % (a.kind, old, res.get('class')))
        if res and res.get('class') == 'failed':
            raise Refused('its %s job %s failed; a failed place leaves the train at the next tick' % (a.kind, old))
        if a.kind == 'fullcheck' and idx != 0:
            raise Refused('a full check starts only at the head; item %s is at place %d' % (a.item, idx + 1))
        if a.kind == 'fullcheck' and final_hold(adir):
            raise Refused('the matcher\'s full checks are paused (%s): `boxq.py clear-hold --by coordinator --why "..."` '
                          'first' % final_hold(adir).get('why'))
        used = int((p.get('again_coord') or {}).get(a.kind) or 0)
        cap = coord_again_max(adir)
        if old and used >= cap:
            stalled = float(config(adir).get('train_stalled_head_max_min') or STALLED_HEAD_MAX_MIN)
            raise Refused('the coordinator\'s %d new runs of the %s check of item %s on %s are used; take it out '
                          '(`train.py leave %s --why "..."`, not a try), or as the head it leaves by itself after %d min '
                          'stalled, counted from its first stall' % (cap, a.kind, a.item, p['commit'][:12], a.item, stalled))
        job, err, n = submit_check(adir, repo_name, state, idx, p, a.kind, again=bool(old))
        if not job:
            raise Refused('the %s check could not be submitted: %s' % (a.kind, err))
        p['jobs'][a.kind] = job
        if old:
            p.setdefault('again_coord', {})[a.kind] = used + 1
        # the head's stall clock is kept: it runs from the first stall of this commit (council r2 seat 1 #6)
        save_state(adir, repo_name, state)
    finally:
        lock.release()
    say('item %s: its %s check is submitted again as %s%s (it was %s)%s' % (
        a.item, a.kind, job, ' (--arg again=%d)' % n if n else '', old or 'not submitted',
        '; the coordinator\'s new run %d of %d on this commit' % (used + 1, cap) if old else ''))
    return 0


def cmd_wait(adir, a):
    name = os.environ.get('AUTOPILOT_CHAT')
    end = time.time() + a.max_min * 60
    while True:
        if name:
            try:
                chats.write_heartbeat(adir, name)
            except Exception:  # noqa: BLE001
                pass
        if stop_flag(adir):
            say('the work is stopped (%s)' % stop_flag(adir).get('cause'))
            return 2
        it, _ = item_of(adir, a.item)
        st = it.get('state')
        if st == 'done':
            say('item %s landed and is done' % a.item)
            return EXIT_LANDED
        if st == 'parked':
            say('item %s is parked: %s' % (a.item, it.get('parked_why')))
            return EXIT_PARKED
        if st in ('doing', 'todo'):
            say('item %s left the train and is back with its chat' % a.item)
            return EXIT_LEFT
        if name and chats.inbox_unread(adir, name, mark=False):
            say('a line waits in your inbox')
            return EXIT_INBOX
        if time.time() >= end:
            say('item %s is still in the train after %d min' % (a.item, a.max_min))
            return EXIT_TIME
        time.sleep(min(60, max(1, end - time.time())))


def cmd_status(adir, a):
    for r in ('app', 'server'):
        if not repo_path(adir, r):
            continue
        s = load_state(adir, r)
        lands = effective(read_log(adir, r))
        say('%s train: %d place(s); %d landing(s) logged; weekend by the log at %s'
            % (r, len(s['places']), sum(1 for l in lands if l['state'] in ('pushed', 'done')), (last_landed(adir, r) or '?')[:12]))
        for i, p in enumerate(s['places']):
            st = place_state(adir, p)
            say('  %d. %s (%s) at %s: %s%s' % (i + 1, p['item'], p['chat'], p['commit'][:12],
                                                ', '.join('%s %s' % kv for kv in st.items()) or 'no checks',
                                                '' if p.get('patch') == p.get('review_patch') else '; review owed'))
        for o in s['done_owed']:
            say('  landed, done owed: %s at %s' % (o['item'], str(o.get('landed'))[:12]))
    return 0


def cmd_leftovers(adir, a):
    data = load_list(adir)
    states = {str(i.get('id')): i.get('state') for i in data['items']}
    n = 0
    for r in ('app', 'server'):
        repo = repo_path(adir, r)
        if not repo:
            continue
        places = {p['item'] for p in load_state(adir, r)['places']}
        code, out, _ = git(repo, 'for-each-ref', '--format=%(refname)', 'refs/train/')
        for ref in out.split():
            iid = ref[len('refs/train/'):]
            if iid in places:
                continue
            n += 1
            why = 'landed' if states.get(iid) == 'done' else (states.get(iid) or 'not on the list')
            if a.delete and states.get(iid) == 'parked' and not keep_parked(adir, r, iid):
                say('%s: %s is left (parked, and refs/parked/%s could not be made)' % (r, ref, iid))
            elif a.delete and states.get(iid) in ('done', 'parked'):
                delete_train_ref(repo, iid)
                say('%s: deleted %s (%s%s)' % (r, ref, why, '; its commits are kept as refs/parked/%s' % iid
                                               if states.get(iid) == 'parked' else ''))
            else:
                say('%s: %s is left (%s)' % (r, ref, why))
        code, out, _ = git(repo, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/parked/')
        for line in out.splitlines():
            if line.strip():
                ref, sha = line.split()
                say('%s: %s keeps a parked item\'s commits at %s (never deleted by the train)' % (r, ref, sha[:12]))
    pcs = pc_checkouts_dir(adir)
    if pcs.is_dir():
        for d in sorted(pcs.iterdir()):
            if d.is_dir():
                n += 1
                say('PC checkout %s is left (made for a PC check; remove it by hand: it may hold installed packages '
                    'with folder links)' % d.as_posix())
    if not n:
        say('no refs/train/ left over')
    return 0


def cmd_digest(adir, a):
    d = Path(a.dir)
    m = read_json(d / 'MANIFEST.json', None)
    if not isinstance(m, dict):
        say('no readable MANIFEST.json in %s' % d.as_posix())
        return 1
    m['digest'] = shiru_digest(d, m.get('files') or [])
    (d / 'MANIFEST.json').write_text(manifest_text(m), encoding='utf-8', newline='')
    say(json.dumps({'commit': m.get('commit'), 'files': len(m.get('files') or []), 'digest': m['digest']}))
    return 0


def main(argv=None):
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(prog='train.py', description='The weekend\'s trains: the only way work lands on weekend.')
    ap.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = ap.add_subparsers(dest='cmd')
    s = sub.add_parser('base')
    s.add_argument('item')
    s = sub.add_parser('review-info')
    s.add_argument('item')
    s.add_argument('--branch')
    s.add_argument('--base')
    s = sub.add_parser('join')
    s.add_argument('item')
    s.add_argument('--who', required=True)
    s.add_argument('--covers-not', required=True)
    s.add_argument('--branch')
    s.add_argument('--base')
    s = sub.add_parser('tick')
    s.add_argument('--repo', choices=['app', 'server'])
    s = sub.add_parser('record')
    s.add_argument('item')
    s.add_argument('--kind', required=True)
    s.add_argument('--commit', required=True)
    s.add_argument('--log', required=True)
    s.add_argument('--exit', type=int)
    s.add_argument('--seen')
    s.add_argument('--checkout')
    s = sub.add_parser('leave')
    s.add_argument('item')
    s.add_argument('--why', required=True)
    s = sub.add_parser('resubmit')
    s.add_argument('item')
    s.add_argument('kind')
    s = sub.add_parser('wait')
    s.add_argument('item')
    s.add_argument('--max-min', type=float, default=240)
    sub.add_parser('status')
    s = sub.add_parser('leftovers')
    s.add_argument('--delete', action='store_true')
    s = sub.add_parser('digest')
    s.add_argument('--dir', required=True)
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    adir = autopilot_dir(a.root)
    # the list tool and the stop flag, called in this process, must see the same folder and repos as the train
    os.environ['AUTOPILOT_DIR'] = str(adir)
    os.environ.setdefault('AUTOPILOT_APP_REPO', repo_path(adir, 'app'))
    if repo_path(adir, 'server'):
        os.environ.setdefault('AUTOPILOT_SERVER_REPO', repo_path(adir, 'server'))
    chats.print_inbox(adir)
    cmds = {'base': cmd_base, 'review-info': cmd_review_info, 'join': cmd_join, 'tick': cmd_tick, 'record': cmd_record,
            'leave': cmd_leave, 'resubmit': cmd_resubmit, 'wait': cmd_wait, 'status': cmd_status, 'leftovers': cmd_leftovers, 'digest': cmd_digest}
    try:
        return cmds[a.cmd](adir, a)
    except (Refused, worklist.Refused) as e:
        say('refused: %s' % e)
        return 1
    except Exception as e:  # noqa: BLE001
        say('the train tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
