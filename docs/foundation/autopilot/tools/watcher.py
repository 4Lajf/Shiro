"""The watcher: runs every guard check, logs each run, and sets the stop flag on the first failure.

Usage:
  watcher.py once [--strict] [--app-repo <path>] [--server-repo <path>]
  watcher.py loop --every <seconds> [--strict] [--app-repo <path>] [--server-repo <path>] [--max-runs N]
  watcher.py beat --who <name>
  watcher.py job add --name <name> --log <file> --expect-min <minutes>
  watcher.py job done --name <name>
  watcher.py failure --item <id> --text "..."
  watcher.py why
  watcher.py last [--max-min 20]   how long ago the watcher last ran (exit 1 when older or never)

The checks, in order (each a small function returning (ok, one plain line); ok None = could not run):
  1 ledger      ledger.py check
  2 worklist    worklist.py check
  3 gate        gate.py check on each repo's weekend branch from the list's base
  4 decisions   decisions_lock.py check
  5 branches    more local branches in a repo beside master/main, the weekend branch and weekend-state than
                3 + 2 x the worker chats running (chats.py's record; 27 with 12 workers); refs/train/<item> (the
                train's copies of joined items) are not branches and do not count
  6 heartbeat   the coordinator's heartbeat (state/heartbeat.json) older than 45 minutes, or none
  7 jobs        a registered job (state/jobs.json) whose log is unchanged for 30 minutes, or past its expected end
  8 circles     running in circles: 6 hours with no item done and no new commit on a weekend branch while an item
                is doing; an item doing with 2 attempts; the same failure text recorded 3 times since the last
                lifted stop; more than 60 ledger entries in 24 hours per 4 chats (60 with up to 4 chats, 195 with
                13: the running worker and reviewer chats plus the coordinator; counted since the last lifted stop)
  9 owner-stop  a file STOP on the branch `control` of the app repo's remote (after git fetch; offline = could
                not run, never a stop)
  10 live-status config live_status_url: the page unreadable 3 times in a row (state/live-fails.json), or
                 publish.ok false
  11 disk       free room under disk_min_gb_system (15 GB) on the system drive or disk_min_gb_data (40 GB) on the
                drive that holds the repos
  12 rented     every rented-machine account the weekend uses (config rented_accounts, default a5 and a6) answered
                "suspended" in the last 6 hours, read from the server repo's pool record
                data/harness/local/daytona/pool/suspended.json (config pool_dir overrides); never the network
  13 chats      more chats with an item in work at once than chats_in_work_max (13; counted per chat name,
                started_by)
  14 landings   the train's landing log (judge 1, round 10): each repo's weekend tip, on this PC and on its remote
                (fetched), equals the newest logged landing or the starting commit, and each landing line's old
                value equals the line before's new value (train.py landing_problems); anything else is a push that
                went round the train (a --no-verify push included). Read while holding that repo's train lock
                (waits up to 10 minutes; not taken in time = could not run, never a stop)
  main-line     a repo's master (or main), on this PC or as last seen on its remote (no fetch), is no longer the commit
                recorded at the start (the list's main_at_start from worklist.py set-base; its base when missing)
The six-hour "nothing finished" counter runs from the latest of: the last item done or commit on a weekend line, the
start of an item in work, and the moment the last stop was lifted (time spent stopped does not count). While the stop
flag is set, the six-hour counter and the quiet-job check (7) are not read at all: a usage stop stays a usage stop.
The numbers above are defaults: config.json / config.local.json may set heartbeat_max_min, job_quiet_max_min,
no_progress_max_hours, same_failure_max, ledger_day_max, live_fails_max, extra_branches_max, chats_in_work_max,
disk_min_gb_system, disk_min_gb_data (see LIMITS).

`once` writes one JSON line per run to state/watch.log, sets the stop flag (via stopflag.py) on the first failure
with that check's cause and line, exits 1 on any failure and 0 when all pass. A check that could not run (a tool
missing, GitHub unreachable) is logged and counts as a failure only with --strict. A check that raises fails with
cause watcher-error. `loop` repeats `once`, never dies on an exception, keeps logging while the flag is set, and
never clears the flag.

When the stop flag is set for any cause but a pure heartbeat stop (every stop line since it went up says
heartbeat), `once` also runs `chats.py stop --workers`: every worker and reviewer chat is stopped, never the
coordinator (it obeys the flag itself). Silent workers are the coordinator's to stop, never the watcher's.

Exit codes: 0 fine, 1 a check failed, 2 refused because the stop flag is set (job add), 3 bad usage, 4 broke.
Environment: AUTOPILOT_DIR overrides the autopilot folder; AUTOPILOT_NOW (ISO time) overrides the clock.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402  (the kit's one clock: AUTOPILOT_NOW when set)

TOOLS = Path(__file__).resolve().parent
REPO_ROOT = TOOLS.parents[3]
# The breakers' numbers. config.json / config.local.json may set any of these keys; these are the defaults.
LIMITS = {
    'heartbeat_max_min': 45,        # the coordinator's heartbeat older than this stops the work
    'job_quiet_max_min': 30,        # a registered job's log unchanged this long
    'no_progress_max_hours': 6,     # no item done and no new commit this long while an item is being worked on
    'same_failure_max': 3,          # the same failure text recorded this many times
    'ledger_day_max': 60,           # more ledger entries than this in 24 hours per 4 chats
    'live_fails_max': 3,            # the live status page unreadable this many times in a row
    'extra_branches_max': 3,        # more local branches than this + 2 x the running worker chats
    'chats_in_work_max': 13,        # more chats than this with an item in work at once (R402: up to 12 workers + 1)
    'disk_min_gb_system': 15,       # free room on the system drive (C:) below this
    'disk_min_gb_data': 40,         # free room on the drive that holds the repos below this
}
HEARTBEAT_MAX = timedelta(minutes=LIMITS['heartbeat_max_min'])   # kept for readers of the old names
JOB_QUIET_MAX = timedelta(minutes=LIMITS['job_quiet_max_min'])
NO_PROGRESS_MAX = timedelta(hours=LIMITS['no_progress_max_hours'])
SAME_FAILURE_MAX = LIMITS['same_failure_max']
LEDGER_DAY_MAX = LIMITS['ledger_day_max']
LIVE_FAILS_MAX = LIMITS['live_fails_max']
EXTRA_BRANCHES_MAX = LIMITS['extra_branches_max']


# ---- small helpers (repeated in each tool on purpose: no shared module) ----

def autopilot_dir():
    return Path(os.environ.get('AUTOPILOT_DIR') or TOOLS.parent)


def state_dir():
    d = autopilot_dir() / 'state'
    d.mkdir(parents=True, exist_ok=True)
    return d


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


def limit(key):
    """A breaker's number: the config's value when it is a number, else the default in LIMITS."""
    v = config().get(key)
    if isinstance(v, (int, float)) and not isinstance(v, bool) and v >= 0:
        return v
    return LIMITS[key]


def fmt(n):
    return ('%d' % n) if float(n).is_integer() else ('%g' % n)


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


def plain_age(delta):
    mins = int(delta.total_seconds() // 60)
    return '%d min' % mins if mins < 120 else '%.1f hours' % (mins / 60)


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


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except FileNotFoundError:
        return default


def write_json(path, data):
    tmp = str(path) + '.tmp%d' % os.getpid()
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, path)


def append_line(path, obj):
    with Lock(path):
        with open(path, 'a', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(obj, ensure_ascii=False) + '\n')


def stop_flag():
    p = state_dir() / 'STOP'
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {'cause': 'unreadable', 'text': 'the stop file cannot be read'}


def last_clear_time():
    p = state_dir() / 'stop-history.jsonl'
    if not p.exists():
        return None
    for line in reversed(p.read_text(encoding='utf-8').splitlines()):
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get('action') == 'clear':
            return parse_time(e.get('at'))
    return None


def set_stop(cause, text):
    """Sets the flag through stopflag.py; writes the file itself only if that tool is missing or broke."""
    tool = TOOLS / 'stopflag.py'
    if tool.exists():
        r = subprocess.run([sys.executable, str(tool), 'set', '--cause', cause, '--text', text, '--by', 'watcher'],
                           capture_output=True)
        if r.returncode == 0:
            return
    p = state_dir() / 'STOP'
    if not p.exists():
        write_json(p, {'at': iso(now()), 'by': 'watcher', 'cause': cause, 'text': text})


def repos(args=None):
    cfg = config()
    out = {'app': (getattr(args, 'app_repo', None) or cfg.get('app_repo') or str(REPO_ROOT))}
    server = getattr(args, 'server_repo', None) or cfg.get('server_repo')
    if server:
        out['server'] = server
    return out


def git(repo, *args, timeout=120):
    return subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, timeout=timeout)


def out_text(r):
    return r.stdout.decode('utf-8', 'replace')


def first_line(text, default=''):
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return default


def weekend_list():
    return read_json(autopilot_dir() / 'weekend-list.json', None)


def run_tool(name, *args, repos_map=None):
    """(ok, line) for a kit tool run as a subprocess: exit 0 pass, 1 fail; missing = could not run."""
    tool = TOOLS / name
    if not tool.exists():
        return None, 'could not run: %s is missing' % name
    env = dict(os.environ, AUTOPILOT_DIR=str(autopilot_dir()))
    if repos_map:
        env['AUTOPILOT_APP_REPO'] = str(repos_map.get('app', ''))
        if repos_map.get('server'):
            env['AUTOPILOT_SERVER_REPO'] = str(repos_map['server'])
    r = subprocess.run([sys.executable, str(tool)] + list(args), capture_output=True, env=env, timeout=600)
    text = out_text(r) + r.stderr.decode('utf-8', 'replace')
    lines = [l.strip() for l in text.splitlines() if l.strip()]
    if r.returncode == 0:
        return True, '%s passed' % name
    more = ' (and %d more)' % (len(lines) - 1) if len(lines) > 1 else ''
    if r.returncode == 1:
        return False, '%s: %s%s' % (name, lines[0] if lines else 'failed', more)
    return False, '%s did not finish its check (exit %d): %s' % (name, r.returncode, lines[0] if lines else '')


# ---- the checks ----

def check_ledger(ctx):
    return run_tool('ledger.py', 'check', repos_map=ctx['repos'])


def check_worklist(ctx):
    return run_tool('worklist.py', 'check', repos_map=ctx['repos'])


def check_gate(ctx):
    tool = TOOLS / 'gate.py'
    if not tool.exists():
        return None, 'could not run: gate.py is missing'
    wl = weekend_list()
    if wl is None:
        return None, 'could not run the gate: the weekend list is missing'
    weekend = config().get('weekend_branch', 'weekend')
    bad, notes = [], []
    lines_to_check = []
    for name, repo in ctx['repos'].items():
        if git(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + weekend).returncode != 0:
            notes.append('no %s branch yet in the %s repo' % (weekend, name))
            continue
        lines_to_check.append((name, repo, weekend))
        if name == 'app' and git(repo, 'rev-parse', '--verify', '--quiet',
                                 'refs/heads/%s-state' % weekend).returncode == 0:
            lines_to_check.append((name, repo, weekend + '-state'))
    for name, repo, head in lines_to_check:
        base = (wl.get('base') or {}).get(name)
        if not base:
            return None, 'could not run the gate: the weekend list names no base for the %s repo' % name
        r = subprocess.run([sys.executable, str(tool), 'check', '--repo', str(repo), '--base', base,
                            '--head', head, '--repo-name', name],
                           capture_output=True, env=dict(os.environ, AUTOPILOT_DIR=str(autopilot_dir())),
                           timeout=600)
        lines = [l for l in out_text(r).splitlines() if l.strip()]
        if r.returncode != 0:
            bad.append('the %s repo%s: %s%s' % (name, '' if head == weekend else ' (line %s)' % head,
                                              lines[0] if lines else 'the gate failed (exit %d)'
                                              % r.returncode,
                                              ' (and %d more)' % (len(lines) - 1) if len(lines) > 1 else ''))
    if bad:
        return False, '; '.join(bad)
    return True, 'the weekend branches keep to the list' + ('; ' + '; '.join(notes) if notes else '')


LANDING_LOCK_WAIT_S = 600   # how long the landing check waits for a repo's train lock (seconds)


def check_landings(ctx):
    """The train's landing log against the weekend tips here and on the remote (train.py landing_problems)."""
    if config().get('only_train_lands', True) is False:   # the switch gate.py's hook reads too (practice runs only)
        return True, 'only_train_lands is off in config.json (a practice run): the landing log is not checked'
    try:
        sys.path.insert(0, str(TOOLS))
        import train
    except Exception as e:  # noqa: BLE001
        return None, 'could not read the landing logs: train.py cannot be loaded (%s)' % type(e).__name__
    wl = weekend_list() or {}
    weekend = config().get('weekend_branch', 'weekend')
    remote = config().get('remote', 'origin')
    bad, notes = [], []
    for name, repo in ctx['repos'].items():
        # The repo's train lock is held around the tip read, the fetch and the log read (round 4, seat 1): a landing
        # finishing during the fetch would leave the old local tip against a log whose newest line is pushed.
        lock = train.TrainLock(autopilot_dir(), name, wait=LANDING_LOCK_WAIT_S)
        if not lock.acquire():
            return None, ('could not check the landings: the %s train held its lock for %d minutes (a landing or a '
                          'tick still running); checked again next round' % (name, LANDING_LOCK_WAIT_S // 60))
        try:
            local = git(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + weekend)
            if local.returncode != 0:
                notes.append('no %s branch in the %s repo' % (weekend, name))
                continue
            if not (wl.get('base') or {}).get(name):
                return None, 'could not check the landings: the weekend list names no base for the %s repo' % name
            try:
                f = git(repo, 'fetch', '--quiet', remote,
                        '+refs/heads/%s:refs/remotes/%s/%s' % (weekend, remote, weekend), timeout=90)
                fetched = f.returncode == 0
            except subprocess.TimeoutExpired:
                fetched = False
            r = git(repo, 'rev-parse', '--verify', '--quiet', 'refs/remotes/%s/%s' % (remote, weekend))
            remote_tip = out_text(r).strip() if r.returncode == 0 else None
            if not fetched:
                notes.append('the %s remote could not be read now (its last known tip is checked)' % name)
            os.environ['AUTOPILOT_DIR'] = str(autopilot_dir())
            os.environ['AUTOPILOT_APP_REPO' if name == 'app' else 'AUTOPILOT_SERVER_REPO'] = str(repo)
            bad.extend(train.landing_problems(autopilot_dir(), name, out_text(local).strip(), remote_tip))
        finally:
            lock.release()
    if bad:
        return False, '; '.join(bad)
    return True, 'the weekend lines are where the train landed them' + ('; ' + '; '.join(notes) if notes else '')


def check_decisions(ctx):
    return run_tool('decisions_lock.py', 'check', '--repo', str(ctx['repos']['app']))


def chat_record():
    try:
        sys.path.insert(0, str(TOOLS))
        import chats
        return chats.registry(autopilot_dir())
    except Exception:  # noqa: BLE001
        return {}


def running_chats(kinds):
    return sorted(n for n, e in chat_record().items() if e.get('kind') in kinds and e.get('state') == 'running')


def branch_cap():
    return limit('extra_branches_max') + 2 * len(running_chats(('worker',)))


def check_branches(ctx):
    weekend = config().get('weekend_branch', 'weekend')
    bad = []
    cap = branch_cap()
    for name, repo in ctx['repos'].items():
        r = git(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads')
        if r.returncode != 0:
            return None, 'could not list the branches of the %s repo' % name
        extra = [b for b in out_text(r).split() if b not in ('master', 'main', weekend, weekend + '-state')]
        if len(extra) > cap:
            bad.append('the %s repo has %d branches beside master and %s (at most %s: 3 + 2 x the running worker chats): %s'
                       % (name, len(extra), weekend, fmt(cap), ', '.join(extra[:8])))
    if bad:
        return False, '; '.join(bad)
    return True, 'few enough branches'


def check_heartbeat(ctx):
    beats = read_json(state_dir() / 'heartbeat.json', {})
    at = parse_time((beats.get('coordinator') or {}).get('at'))
    if at is None:
        return False, 'the coordinator has never written its heartbeat'
    age = ctx['now'] - at
    if age > timedelta(minutes=limit('heartbeat_max_min')):
        return False, 'the coordinator has been silent for %s (its heartbeat is older than %s min)' % (
            plain_age(age), fmt(limit('heartbeat_max_min')))
    return True, 'the coordinator beat %s ago' % plain_age(age)


def stopped(ctx):
    """True when the stop flag was set as this round began (run_once reads it once into ctx). While stopped, the clocks
    that measure work moving (a job's quiet log, six hours with nothing finished) are not read: a usage stop of four
    hours must not turn into a "circles" or "jobs" stop and so stop being a usage stop (council round 2, seat 1 #2)."""
    if 'stopped' not in ctx:
        ctx['stopped'] = stop_flag() is not None
    return ctx['stopped']


def check_jobs(ctx):
    jobs = read_json(state_dir() / 'jobs.json', [])
    if stopped(ctx):
        return True, 'not checked while the work is stopped (%d job(s) registered)' % len(jobs)
    bad = []
    for job in jobs:
        name, log = job.get('name', '?'), job.get('log', '')
        started = parse_time(job.get('started_at')) or ctx['now']
        due = parse_time(job.get('expect_done_by'))
        if due and ctx['now'] > due:
            bad.append('the job %s is past its expected end (%s late)' % (name, plain_age(ctx['now'] - due)))
            continue
        try:
            changed = datetime.fromtimestamp(os.stat(log).st_mtime).astimezone()
        except OSError:
            changed = None
        last = changed or started
        if ctx['now'] - last > timedelta(minutes=limit('job_quiet_max_min')):
            if changed is None:
                bad.append('the job %s has written no log for %s' % (name, plain_age(ctx['now'] - started)))
            else:
                bad.append('the job %s has not written to its log for %s' % (name, plain_age(ctx['now'] - changed)))
    if bad:
        return False, '; '.join(bad)
    return True, '%d job(s) running and writing' % len(jobs)


def normalise(text):
    """Lower case, every run of digits one '#', spaces squeezed: '12 tests' and '7 tests' are the same failure."""
    return re.sub(r'\s+', ' ', re.sub(r'\d+', '#', (text or '').lower())).strip()


def branch_heads(ctx):
    weekend = config().get('weekend_branch', 'weekend')
    heads, newest = {}, None
    for name, repo in ctx['repos'].items():
        r = git(repo, 'log', '-1', '--format=%H %cI', 'refs/heads/' + weekend)
        if r.returncode == 0 and out_text(r).strip():
            sha, when = out_text(r).split()[:2]
            heads[name] = sha
            t = parse_time(when)
            if t and (newest is None or t > newest):
                newest = t
    return heads, newest


def check_circles(ctx):
    problems = []
    wl = weekend_list() or {}
    items = wl.get('items', [])
    doing = [i for i in items if i.get('state') == 'doing']
    for i in doing:
        if int(i.get('attempts') or 0) >= 2:
            problems.append('item %s has failed twice and is still being worked on' % i.get('id'))

    # Progress: an item newly done or a new commit on a weekend branch. The watcher keeps what it last saw.
    progress_path = state_dir() / 'progress.json'
    seen = read_json(progress_path, None)
    done_ids = sorted(str(i.get('id')) for i in items if i.get('state') == 'done')
    heads, newest_commit = branch_heads(ctx)
    if seen is None or seen.get('done') != done_ids or seen.get('heads') != heads:
        # First run, or something moved: progress counts from now.
        seen = {'done': done_ids, 'heads': heads, 'changed_at': iso(ctx['now'])}
        write_json(progress_path, seen)
    last = parse_time(seen.get('changed_at')) or ctx['now']
    if newest_commit and newest_commit > last:
        last = newest_commit
    # A start of an item counts as a change, and time spent stopped does not count: the counter runs from the later
    # of the last change, the last start of an item in work, and the moment the last stop was lifted.
    for i in doing:
        started = parse_time(i.get('started_at'))
        if started and started > last:
            last = started
    lifted = last_clear_time()
    if lifted and lifted > last:
        last = lifted
    if doing and not stopped(ctx) and ctx['now'] - last > timedelta(hours=limit('no_progress_max_hours')):
        problems.append('running in circles: no item done and no new commit for %s while %s is being worked on'
                        % (plain_age(ctx['now'] - last), ', '.join(str(i.get('id')) for i in doing)))

    since = last_clear_time()
    failures = read_json(state_dir() / 'attempts.json', {}).get('failures', [])
    counts = {}
    for f in failures:
        t = parse_time(f.get('at'))
        if since and t and t <= since:
            continue
        counts.setdefault(f.get('sig'), []).append(f)
    for sig, fs in counts.items():
        if len(fs) >= limit('same_failure_max'):
            problems.append('running in circles: the same failure was recorded %d times (items %s): %s'
                            % (len(fs), ', '.join(sorted({str(f.get('item')) for f in fs})), fs[-1].get('text', '')[:120]))

    ledger = autopilot_dir() / 'ledger.jsonl'
    if ledger.exists():
        window = ctx['now'] - timedelta(hours=24)
        if since and since > window:
            window = since
        n = 0
        for line in ledger.read_text(encoding='utf-8').splitlines():
            try:
                t = parse_time(json.loads(line).get('at'))
            except ValueError:
                continue
            if t and t > window:
                n += 1
        chats_now = len(running_chats(('worker', 'reviewer'))) + 1   # and the coordinator
        cap = limit('ledger_day_max') * max(4, chats_now) / 4.0
        if n > cap:
            problems.append('running in circles: %d ledger entries in the last 24 hours (more than %s for %d chats)'
                            % (n, fmt(cap), chats_now))
    if problems:
        return False, '; '.join(problems)
    return True, 'no sign of running in circles'


def check_owner_stop(ctx):
    repo = ctx['repos']['app']
    remote = config().get('remote', 'origin')
    try:
        r = git(repo, 'fetch', '--quiet', remote, '+refs/heads/control:refs/remotes/%s/control' % remote, timeout=90)
    except subprocess.TimeoutExpired:
        return None, 'could not reach GitHub to read the owner\'s stop (no answer in 90 s)'
    if r.returncode != 0:
        err = r.stderr.decode('utf-8', 'replace').lower()
        if "couldn't find remote ref" in err or 'could not find remote ref' in err:
            return True, 'no stop from the owner (there is no control branch)'
        return None, 'could not reach GitHub to read the owner\'s stop'
    ref = 'refs/remotes/%s/control:STOP' % remote
    if git(repo, 'cat-file', '-e', ref).returncode == 0:
        words = first_line(out_text(git(repo, 'show', ref)), 'STOP')[:200]
        return False, 'the owner asked to stop (file STOP on the control branch): %s' % words
    return True, 'no stop from the owner'


def check_live(ctx):
    cfg = config()
    url = cfg.get('live_status_url')
    if not url:
        return True, 'no live status page is set up (not checked)'
    fails_path = state_dir() / 'live-fails.json'
    fails = read_json(fails_path, {'count': 0})
    try:
        req = urllib.request.Request(url, headers={'User-Agent': cfg.get('user_agent', 'shiru-coord-check')})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode('utf-8', 'replace'))
    except Exception as e:  # noqa: BLE001 - any failure to read counts
        fails = {'count': int(fails.get('count', 0)) + 1, 'last_at': iso(ctx['now']), 'last_error': type(e).__name__}
        write_json(fails_path, fails)
        if fails['count'] >= limit('live_fails_max'):
            return False, 'the live status page could not be read %d times in a row' % fails['count']
        return True, 'the live status page could not be read (%d of %s before a stop)' % (fails['count'],
                                                                                        fmt(limit('live_fails_max')))
    write_json(fails_path, {'count': 0, 'last_ok': iso(ctx['now'])})
    publish = data.get('publish') if isinstance(data, dict) else None
    if isinstance(publish, dict) and publish.get('ok') is False:
        return False, 'the live server says it cannot publish'
    return True, 'the live server publishes'


def check_main_lines(ctx):
    """Each repo's main line, on this PC and as last seen on its remote (no fetch), is still the commit recorded at the
    start (the list's main_at_start, written by worklist.py set-base; the list's base when that is missing). A push
    with --no-verify goes round the hook; this catches it at the next look."""
    wl = weekend_list()
    if wl is None:
        return None, 'could not check the main lines: the weekend list is missing'
    remote = config().get('remote', 'origin')
    mains = wl.get('main_at_start') if isinstance(wl.get('main_at_start'), dict) else {}
    bases = wl.get('base') if isinstance(wl.get('base'), dict) else {}
    moved, checked, notes = [], [], []
    for name, repo in ctx['repos'].items():
        rec = mains.get(name) if isinstance(mains.get(name), dict) else None
        want = (rec or {}).get('commit') or bases.get(name)
        branch = (rec or {}).get('branch')
        if not want:
            notes.append('no starting commit recorded for the %s repo' % name)
            continue
        if not branch:
            branch = next((b for b in ('master', 'main')
                           if git(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + b).returncode == 0), None)
        if not branch:
            notes.append('the %s repo has no master or main branch' % name)
            continue
        want_full = out_text(git(repo, 'rev-parse', '--verify', '--quiet', want + '^{commit}')).strip() or want
        want_remote = (rec or {}).get('remote_commit') or want_full
        for ref, where, expect in (('refs/heads/' + branch, 'on this PC', want_full),
                                   ('refs/remotes/%s/%s' % (remote, branch), 'on its remote', want_remote)):
            r = git(repo, 'rev-parse', '--verify', '--quiet', ref)
            if r.returncode != 0:
                continue
            got = out_text(r).strip()
            if got != expect:
                moved.append('the %s repo\'s %s %s moved from %s to %s' % (name, branch, where, expect[:12], got[:12]))
        checked.append(name)
    if moved:
        return False, 'the main line moved during the weekend: ' + '; '.join(moved)
    if not checked:
        return None, 'could not check the main lines: ' + '; '.join(notes)
    return True, 'the main lines are where the weekend started (%s)%s' % (', '.join(checked), ('; ' + '; '.join(notes)) if notes else '')


def check_disk(ctx):
    """Free room: the system drive under disk_min_gb_system, the drive holding the repos under disk_min_gb_data."""
    if os.name != 'nt':
        drives = {os.path.abspath(os.sep): limit('disk_min_gb_system')}
    else:
        system = (os.environ.get('SystemDrive') or 'C:').rstrip('\\/') + '\\'
        drives = {system.upper(): limit('disk_min_gb_system')}
    for repo in ctx['repos'].values():
        d = os.path.splitdrive(os.path.abspath(str(repo)))[0]
        root = (d + '\\').upper() if d else os.path.abspath(os.sep)
        drives[root] = max(drives.get(root, 0), limit('disk_min_gb_data'))
    bad, ok = [], []
    for root, need in sorted(drives.items()):
        try:
            free = shutil.disk_usage(root).free / 1e9
        except OSError:
            return None, 'could not read the free room on %s' % root
        line = '%s has %.0f GB free (at least %s needed)' % (root.rstrip('\\'), free, fmt(need))
        (bad if free < need else ok).append(line)
    if bad:
        return False, 'the disk is nearly full: ' + '; '.join(bad)
    return True, '; '.join(ok)


SUSPEND_HOLD_S = 6 * 3600   # as the server repo's pool: a "suspended" answer keeps an account out this long


def check_rented(ctx):
    """The rented-machine provider answered "suspended" for every account the weekend uses (read from the pool's own
    record file, never from the network)."""
    cfg = config()
    pool = cfg.get('pool_dir')
    if not pool:
        server = ctx['repos'].get('server')
        if not server:
            return None, 'could not read the rented-machine record: the server repo is not known'
        pool = Path(server) / 'data' / 'harness' / 'local' / 'daytona' / 'pool'
    accounts = cfg.get('rented_accounts') or ['a5', 'a6']
    record = read_json(Path(pool) / 'suspended.json', {})
    if not isinstance(record, dict):
        return None, 'could not read the rented-machine record (suspended.json is not a record)'
    t_now = ctx['now'].timestamp()
    out = []
    for a in accounts:
        r = record.get(a)
        try:
            if isinstance(r, dict) and t_now - float(r.get('t') or 0) < SUSPEND_HOLD_S:
                out.append('%s at %s' % (a, r.get('local') or r.get('t')))
        except (TypeError, ValueError):
            continue
    if accounts and len(out) == len(accounts):
        return False, 'the rented machines cannot be used: every account the weekend uses answered "suspended" (%s)' % ', '.join(out)
    if out:
        return True, 'rented machines usable, though %s answered "suspended"' % ', '.join(out)
    return True, 'no rented-machine account answered "suspended"'


def check_chats(ctx):
    wl = weekend_list() or {}
    who = {}
    for i in wl.get('items', []):
        if i.get('state') == 'doing':
            w = i.get('started_by') or i.get('owner') or '?'
            who.setdefault(w, []).append(str(i.get('id')))
    if len(who) > limit('chats_in_work_max'):
        return False, '%d chats have an item in work at once (at most %s): %s' % (
            len(who), fmt(limit('chats_in_work_max')), ', '.join('%s on %s' % (w, '/'.join(ids)) for w, ids in sorted(who.items())))
    return True, '%d chat(s) with an item in work' % len(who)


CHECKS = [
    ('ledger', check_ledger),
    ('worklist', check_worklist),
    ('gate', check_gate),
    ('decisions', check_decisions),
    ('branches', check_branches),
    ('heartbeat', check_heartbeat),
    ('jobs', check_jobs),
    ('circles', check_circles),
    ('owner-stop', check_owner_stop),
    ('live-status', check_live),
    ('main-line', check_main_lines),
    ('disk', check_disk),
    ('rented', check_rented),
    ('chats', check_chats),
    ('landings', check_landings),
]


def stop_workers_if_needed():
    """On the owner's STOP and every breaker but a pure heartbeat stop: chats.py stop --workers (never the
    coordinator). Returns a plain line, or None when nothing was to be done."""
    flag = stop_flag()
    if flag is None:
        return None
    try:
        sys.path.insert(0, str(TOOLS))
        import chats
        if chats.heartbeat_stop_only(autopilot_dir()):
            return None
        if not chats.live_workers(autopilot_dir()):
            return None
    except Exception as e:  # noqa: BLE001
        return 'could not read the chats record (%s)' % type(e).__name__
    r = subprocess.run([sys.executable, str(TOOLS / 'chats.py'), 'stop', '--workers'], capture_output=True,
                       env=dict(os.environ, AUTOPILOT_DIR=str(autopilot_dir())), timeout=900)
    lines = [l.strip() for l in out_text(r).splitlines() if l.strip()]
    return 'stopped the worker chats (%s): %s' % ('all confirmed' if r.returncode == 0 else 'not all confirmed',
                                                  '; '.join(lines[:6]))


def run_once(args, checks=None):
    ctx = {'now': now(), 'repos': repos(args), 'stopped': stop_flag() is not None}
    results, first_fail, fails = [], None, []
    for cause, fn in (checks or CHECKS):
        try:
            ok, line = fn(ctx)
            check_cause = cause
        except Exception as e:  # noqa: BLE001 - a broken check never counts as a pass
            ok, line, check_cause = False, 'the %s check broke: %s' % (cause, type(e).__name__), 'watcher-error'
        failed = ok is False or (ok is None and args.strict)
        results.append({'check': cause, 'ok': ok, 'line': line})
        if failed:
            fails.append((check_cause, line))
        if failed and first_fail is None:
            first_fail = (check_cause, line)
    was_set = stop_flag() is not None
    if first_fail:
        set_stop(first_fail[0], first_fail[1])
        # A silence (heartbeat) found first must not hide another cause in the same round, e.g. the owner's STOP
        # during a usage stop: that cause is recorded too, so the stop is no longer "usage only" (the job queue then
        # cancels its running jobs and the workers are stopped below).
        if first_fail[0] == 'heartbeat':
            for c, l in fails:
                if c != 'heartbeat':
                    set_stop(c, l)
    try:
        workers = stop_workers_if_needed()
    except Exception as e:  # noqa: BLE001 - stopping the chats never breaks the round
        workers = 'stopping the worker chats broke: %s' % type(e).__name__
    entry = {'at': iso(ctx['now']), 'results': results, 'stop_was_set': was_set,
             'stop_set_now': first_fail[0] if first_fail and not was_set else None}
    if workers:
        entry['workers'] = workers
        print('stop %s' % workers)
    append_line(state_dir() / 'watch.log', entry)
    for r in results:
        mark = 'ok  ' if r['ok'] else ('FAIL' if r['ok'] is False else 'n/a ')
        print('%s %-11s %s' % (mark, r['check'], r['line']))
    return 1 if first_fail else 0


def cmd_once(a):
    try:
        return run_once(a)
    except Exception as e:  # noqa: BLE001
        try:
            set_stop('watcher-error', 'the watcher broke: %s' % type(e).__name__)
        finally:
            print('the watcher broke: %s' % type(e).__name__)
        return 4


def cmd_loop(a):
    runs = 0
    while True:
        try:
            run_once(a)
        except KeyboardInterrupt:
            return 0
        except Exception as e:  # noqa: BLE001 - the loop never dies on a check
            try:
                set_stop('watcher-error', 'the watcher broke: %s' % type(e).__name__)
                append_line(state_dir() / 'watch.log', {'at': iso(now()), 'error': type(e).__name__})
            except Exception:  # noqa: BLE001
                pass
        runs += 1
        if a.max_runs and runs >= a.max_runs:
            return 0
        try:
            time.sleep(a.every)
        except KeyboardInterrupt:
            return 0


def cmd_beat(a):
    p = state_dir() / 'heartbeat.json'
    with Lock(p):
        beats = read_json(p, {})
        beats[a.who] = {'at': iso(now()), 'pid': os.getpid()}
        write_json(p, beats)
    print('heartbeat written for %s' % a.who)
    return 0


def cmd_job(a):
    p = state_dir() / 'jobs.json'
    if a.job_cmd == 'add':
        flag = stop_flag()
        if flag is not None:
            print('refused: the work is stopped (%s: %s)' % (flag.get('cause'), flag.get('text')))
            return 2
        if a.expect_min <= 0:
            print('--expect-min must be more than 0')
            return 3
        t = now()
        with Lock(p):
            jobs = [j for j in read_json(p, []) if j.get('name') != a.name]
            jobs.append({'name': a.name, 'log': a.log, 'started_at': iso(t),
                         'expect_done_by': iso(t + timedelta(minutes=a.expect_min))})
            write_json(p, jobs)
        print('job %s registered; expected done by %s' % (a.name, (t + timedelta(minutes=a.expect_min))
                                                           .strftime('%H:%M')))
        return 0
    with Lock(p):
        jobs = read_json(p, [])
        left = [j for j in jobs if j.get('name') != a.name]
        if len(left) == len(jobs):
            print('no job named %s is registered' % a.name)
            return 1
        write_json(p, left)
    print('job %s done' % a.name)
    return 0


def cmd_failure(a):
    if not a.text.strip():
        print('a failure needs its text')
        return 3
    p = state_dir() / 'attempts.json'
    sig = normalise(a.text)
    with Lock(p):
        data = read_json(p, {})
        data.setdefault('failures', []).append({'at': iso(now()), 'item': a.item, 'text': ' '.join(a.text.split()),
                                                'sig': sig})
        write_json(p, data)
        since = last_clear_time()
        same = [f for f in data['failures'] if f.get('sig') == sig
                and not (since and parse_time(f.get('at')) and parse_time(f.get('at')) <= since)]
    print('failure recorded for item %s (%d time(s) with these words)' % (a.item, len(same)))
    return 0


def cmd_last(a):
    """How long ago the watcher last ran (its last line in state/watch.log): exit 0 when under --max-min, 1 otherwise."""
    p = state_dir() / 'watch.log'
    last = None
    if p.exists():
        for line in reversed(p.read_text(encoding='utf-8', errors='replace').splitlines()):
            try:
                last = parse_time(json.loads(line).get('at'))
            except (ValueError, AttributeError):
                continue
            if last:
                break
    if last is None:
        print('the watcher has never run here (no run in state/watch.log)')
        return 1
    age = now() - last
    ok = age <= timedelta(minutes=a.max_min)
    print('the watcher last ran %s ago, at %s (%s)' % (plain_age(age), last.astimezone().strftime('%d %b %H:%M'),
                                                       'fine' if ok else 'older than %s min: it is not running' % fmt(a.max_min)))
    return 0 if ok else 1


def cmd_why(a):
    flag = stop_flag()
    if flag is not None:
        print('stopped: %s: %s' % (flag.get('cause'), flag.get('text')))
        return 0
    p = state_dir() / 'stop-history.jsonl'
    if p.exists():
        for line in reversed(p.read_text(encoding='utf-8').splitlines()):
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if e.get('action') == 'set':
                print('not stopped now; the last stop was %s: %s' % (e.get('cause'), e.get('text')))
                return 0
    print('not stopped now, and nothing has stopped the work before')
    return 0


def utf8_output():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass


def main(argv=None):
    utf8_output()
    ap = argparse.ArgumentParser(prog='watcher.py', description='Runs the guard checks and stops the work on a failure.')
    sub = ap.add_subparsers(dest='cmd')
    for name in ('once', 'loop'):
        p = sub.add_parser(name)
        p.add_argument('--strict', action='store_true', help='a check that could not run counts as a failure')
        p.add_argument('--app-repo')
        p.add_argument('--server-repo')
        if name == 'loop':
            p.add_argument('--every', type=float, default=900, help='seconds between runs (default 900)')
            p.add_argument('--max-runs', type=int, default=0, help='stop after this many runs (0: never)')
    b = sub.add_parser('beat')
    b.add_argument('--who', required=True)
    j = sub.add_parser('job')
    jsub = j.add_subparsers(dest='job_cmd')
    ja = jsub.add_parser('add')
    ja.add_argument('--name', required=True)
    ja.add_argument('--log', required=True)
    ja.add_argument('--expect-min', type=float, required=True)
    jd = jsub.add_parser('done')
    jd.add_argument('--name', required=True)
    f = sub.add_parser('failure')
    f.add_argument('--item', required=True)
    f.add_argument('--text', required=True)
    sub.add_parser('why')
    la = sub.add_parser('last', help='how long ago the watcher last ran; exit 1 when older than --max-min')
    la.add_argument('--max-min', type=float, default=20)
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd or (a.cmd == 'job' and not a.job_cmd):
        ap.print_help()
        return 3
    if a.cmd == 'once':
        return cmd_once(a)
    try:
        return {'loop': cmd_loop, 'beat': cmd_beat, 'job': cmd_job, 'failure': cmd_failure, 'why': cmd_why,
                'last': cmd_last}[a.cmd](a)
    except Exception as e:  # noqa: BLE001
        print('the watcher broke: %s' % type(e).__name__)
        return 4


if __name__ == '__main__':
    sys.exit(main())
