#!/usr/bin/env python
"""The weekend list: the closed list of work for an unattended stretch,
docs/foundation/autopilot/weekend-list.json. This tool is the only writer of
the items' states.

  worklist.py start <id> --who <name>
      <name> is the chat's own name (matcher-2) or its area (matcher); the area is the name without a trailing
      "-<number>" and must be the item's owner; the full name is written to started_by, so one item "doing" is
      counted per chat, not per area (the parallel weekend, R402/R403).
  worklist.py next --area <area> [--who <chat>]
      prints the first item in list order the area may start: green or read, to do, fewer than 2 tries, not held
      for another chat, and every item it names under "after" done or in the train. An item handed back to <chat>
      by the train comes first. --read: read items only (a read helper, chats.py start <area> --read; 10.11).
  worklist.py to-train <id> --who <chat>        (train.py runs it) doing -> in_train: the item rides the train
  worklist.py from-train <id> --why "..."       (train.py runs it) in_train -> back to its chat, not a try:
      "doing" again when that chat has no other item doing, else "todo" held for that chat (it takes it next)
  worklist.py done <id> --commit <sha> [--range <base>..<sha>] --log <path> --seen <path|"tests only"> --covers-not "..." [--pass-marker EXIT=0]
  worklist.py park <id> --why "..."
  worklist.py fail <id> --why "..."
  worklist.py patch-id --repo <path> --base <commit> --head <commit>
      prints the change's patch id (what a review names, see below)
  worklist.py check
  worklist.py render
      writes weekend-list.md, the page a person reads: the three sections (to build; to build after your answer; to
      read or measure) in the list's order, then the progress. It is also written again after every change the tool
      makes, and it holds no time, so the same list always gives the same page (registry_sync.py compares them).
  worklist.py set-base [--app <commit>] [--server <commit>] [--force]
      writes the commit each weekend line starts from into the list's "base" (what the gate and the watcher
      read): by default where the weekend line left master (master's tip when there is no weekend line yet);
      refuses to replace a different commit already written unless --force. It also records where each repo's
      main line stands on this PC and on its remote ("main_at_start"); watcher.py stops the work when either moves.

start and done refuse while the stop flag (state/STOP) is set (exit 2).

What done needs beyond its arguments:
  - a green item names its own pass line(s) as "proof_marker" in the list (a text or a list of texts); every one must
    be in the log's last 30 lines. --pass-marker is used only for an item without one (a read item). start and
    check refuse a green item without a proof_marker.
  - a log that shows nothing ran ("Ran 0 tests", "# tests 0", "0 passed", "collected 0 items") is refused.
  - the commit must come after the weekend line's starting commit (the list's "base", see set-base) and not be it.
  - a commit that changes only tests is refused, unless every path the item names is a test path.

A second pair of eyes (guardrail G13): when config.json or config.local.json
says "require_review": true (the weekend's config does; when the key is absent
it is OFF, so the tests and the benchmark work without reviews), done also
needs state/reviews/<item id>.md written by a helper who did not work on the
item, with the lines
  commit: <the commit given to done>      or      patch: <the change's patch id>
  reviewer: <a name other than the item's owner and the one who started it>
  VERDICT: PASS
(the verdict on a line of its own; VERDICT: FAIL or no review refuses done),
and check then fails on a done item whose review is missing or not a pass.
A review that names "patch:" is compared with the patch id of the change given
to done (--range base..commit, else the commit against its first parent):
`git patch-id --stable` over `git diff -U0`, with src/shiru/MANIFEST.json
written in its sync tool's form and only its digest value left out. Line
numbers do not count, so a place the train rebuilt onto a newer line keeps its
patch id and needs no new review; a change to the manifest's file or test lists
does count.
"done" over a range (--range) reads the files of the whole range, not of one
commit; done accepts an item that is "doing" or "in_train".
check counts an item's "doing" time without the time the work was stopped
(state/stop-history.jsonl): a stop of five hours does not push a three-hour
item over its limit.
Exit codes: 0 fine, 1 the check failed or the change was refused, 2 stop flag
set, 3 bad usage, 4 the tool itself broke.
Folder: --root <autopilot folder>, or the environment AUTOPILOT_DIR, else the
folder above this file. The app repo is this repo (environment
AUTOPILOT_APP_REPO overrides); the server repo is config.local.json's or
config.json's server_repo, else the environment AUTOPILOT_SERVER_REPO.
"""
import argparse
import datetime as dt
import fnmatch
import io
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402  (the kit's one clock: AUTOPILOT_NOW when set)

sys.path.insert(0, str(Path(__file__).resolve().parent))
import pathmatch  # noqa: E402

COLOURS = ('green', 'read', 'never')
ITEM_STATES = ('todo', 'doing', 'in_train', 'done', 'parked')
MANIFEST = 'src/shiru/MANIFEST.json'   # the server's copy record: its digest value is left out of a patch id
REPOS = ('app', 'server', 'both', 'none')
MAX_ATTEMPTS = 2
LOG_TAIL = 30
LOCK_STALE_S = 120
TESTS_ONLY = 'tests only'


# ---- the few helpers every tool of the kit repeats (kept here on purpose) ----

def autopilot_dir(arg=None):
    if arg:
        return Path(arg).resolve()
    env = os.environ.get('AUTOPILOT_DIR')
    if env:
        return Path(env).resolve()
    return Path(__file__).resolve().parents[1]


def own_repo_root():
    return Path(__file__).resolve().parents[4]


def now_local():
    return clock.now()


def iso_now():
    return now_local().isoformat(timespec='seconds')


def parse_time(text):
    t = dt.datetime.fromisoformat(str(text).replace('Z', '+00:00'))
    if t.tzinfo is None:
        t = t.astimezone()
    return t


def read_config(adir):
    """config.json, with config.local.json's values winning where it has them."""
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


def stop_flag(adir):
    """Returns the one line that says why work is stopped, or None."""
    p = adir / 'state' / 'STOP'
    if not p.exists():
        return None
    try:
        with io.open(str(p), encoding='utf-8') as f:
            s = json.load(f)
        return 'work is stopped since %s by %s (%s): %s' % (s.get('at', '?'), s.get('by', '?'), s.get('cause', '?'), s.get('text', ''))
    except (ValueError, OSError, AttributeError):
        return 'work is stopped (the stop file exists but cannot be read)'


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
                    os.remove(str(lock))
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
    for attempt in range(40):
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


class Refused(Exception):
    pass


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Usage(message)


def say(line):
    print(line)


def git(repo, *args):
    """Runs git in repo; returns (exit code, output). Never raises for git's own errors."""
    try:
        r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', timeout=60)
        return r.returncode, r.stdout
    except (OSError, subprocess.TimeoutExpired) as e:
        return 99, str(e)


# ---- the list ----

def list_path(adir):
    return adir / 'weekend-list.json'


def load_list(adir):
    p = list_path(adir)
    if not p.exists():
        raise Refused('the work list file weekend-list.json does not exist in %s' % adir.as_posix())
    with io.open(str(p), encoding='utf-8') as f:
        try:
            data = json.load(f)
        except ValueError as e:
            raise Refused('the work list file cannot be read (%s)' % e)
    if not isinstance(data, dict) or not isinstance(data.get('items', []), list):
        raise Refused('the work list file has no list of items')
    data.setdefault('items', [])
    return data


def save_list(adir, data):
    write_atomic(list_path(adir), json.dumps(data, ensure_ascii=False, indent=2) + '\n')


def refresh_page(adir, data):
    """After every change of the list its page weekend-list.md is written again, so the page never lags the list
    (registry_sync.py check fails on a page that differs from what render writes). A failure here never undoes the
    change: it is said, and render can be run by hand."""
    try:
        write_page(adir, data)
    except Exception as e:  # noqa: BLE001
        say('note: weekend-list.md was not written again (%s: %s); run worklist.py render' % (type(e).__name__, e))


def find_item(data, iid):
    for it in data['items']:
        if str(it.get('id')) == str(iid):
            return it
    raise Refused('the work list has no item "%s"' % iid)


def who_of(it):
    return it.get('started_by') or it.get('owner') or ''


def area_of(who):
    """A chat's area: its name without a trailing "-<number>" (matcher-2 -> matcher; coordinator -> coordinator)."""
    return re.sub(r'-\d+$', '', str(who or '').strip())


def stop_periods(adir, until):
    """The stretches of time the work was stopped, from state/stop-history.jsonl: [(start, end)], a stop still set
    running to `until`. A second "set" while set keeps the first start."""
    p = adir / 'state' / 'stop-history.jsonl'
    out, start = [], None
    if not p.exists():
        return out
    try:
        lines = p.read_text(encoding='utf-8', errors='replace').splitlines()
    except OSError:
        return out
    for line in lines:
        try:
            e = json.loads(line)
            t = parse_time(e.get('at'))
        except (ValueError, TypeError, AttributeError):
            continue
        if e.get('action') == 'set' and start is None:
            start = t
        elif e.get('action') == 'clear' and start is not None:
            out.append((start, t))
            start = None
    if start is not None or (adir / 'state' / 'STOP').exists():
        out.append((start or until, until))
    return out


def worked_seconds(adir, start, end):
    """Seconds from start to end, without the time the work was stopped."""
    total = (end - start).total_seconds()
    for a, b in stop_periods(adir, end):
        lo, hi = max(a, start), min(b, end)
        if hi > lo:
            total -= (hi - lo).total_seconds()
    return max(0.0, total)


def change(adir, iid, fn):
    """Reads the list under the lock, lets fn change one item, writes it back."""
    lock = take_lock(adir)
    if not lock:
        say('could not take the write lock for 30 seconds; nothing was changed')
        return 4
    try:
        data = load_list(adir)
        it = find_item(data, iid)
        msg = fn(data, it)
        save_list(adir, data)
        refresh_page(adir, data)
    finally:
        drop_lock(lock)
    say(msg)
    return 0


# ---- paths, tests, proof ----

def path_matches(path, globs):
    """One meaning for the whole kit (pathmatch.py): * inside one folder, ** across folders, a trailing / the
    folder and everything under it."""
    return pathmatch.matches(path, globs)


TEST_DIRS = {'test', 'tests', '__tests__', 'spec', 'specs', 'e2e', '__mocks__', 'fixtures'}


def is_test_file(path):
    parts = path.replace('\\', '/').split('/')
    if any(p.lower() in TEST_DIRS for p in parts[:-1]):
        return True
    name = parts[-1].lower()
    return (name.startswith('test_') or name.startswith('test.') or re.search(r'[._-](test|tests|spec)\.[a-z0-9]+$', name) is not None
            or re.search(r'_test\.[a-z0-9]+$', name) is not None)


# A count of zero failures is not a failure: "0 FAIL", "0 failed", "fail 0", "# fail 0", "failures=0".
ZERO_FAILS = re.compile(r'(?i)(?<![\w.])0\s+fail(?:ed|s|ures?)?\b|\bfail(?:ed|s|ures?)?\s*[:=]?\s*0(?![\d.])')
NONZERO_FAILS = re.compile(r'(?i)(?<![\w.])[1-9]\d*\s+fail(?:ed|s|ures?)?\b|\bfail(?:ed|s|ures?)?\s*[:=]?\s*[1-9]')


def line_shows_failure(line):
    """FAIL in capitals anywhere, a non-zero count of failures, or the words fail/failed, once the zero counts are
    taken out of the line."""
    rest = ZERO_FAILS.sub(' ', line)
    return ('FAIL' in rest or NONZERO_FAILS.search(rest) is not None
            or re.search(r'\b(?:fail|failed)\b', rest) is not None)


# A run that ran nothing is not a pass: "Ran 0 tests", "# tests 0", "0 passed", "0 tests", "tests: 0", "0 checks".
ZERO_RUN = re.compile(r'(?i)\bran\s+0\s+(?:tests?|checks?)\b|#\s*(?:tests?|pass)\s+0(?![\d.])|(?<![\w./])0\s+(?:tests?|checks?|passed|passing)\b'
                      r'|\b(?:tests?|checks?)\s*[:=]\s*0(?![\d.])|\bno\s+tests?\s+(?:ran|run|found|collected)\b|\bcollected\s+0\s+items\b')


def check_log(path, marker):
    """Returns None when the log ends in a pass, else the plain reason. `marker` is one text or a list of texts that
    must all be in the last lines (the item's proof_marker, or --pass-marker for an item without one)."""
    p = Path(path)
    if not p.is_file():
        return 'the log file %s does not exist' % p.as_posix()
    with io.open(str(p), encoding='utf-8', errors='replace') as f:
        tail = f.read().splitlines()[-LOG_TAIL:]
    for line in tail:
        if line_shows_failure(line):
            return 'the log shows a failure in its last %d lines: "%s"' % (LOG_TAIL, line.strip()[:120])
        for m in re.finditer(r'EXIT=(-?\d+)', line):
            if int(m.group(1)) != 0:
                return 'the log shows a command that ended with an error (EXIT=%s) in its last %d lines' % (m.group(1), LOG_TAIL)
        if ZERO_RUN.search(line):
            return 'the log shows a run in which no test or check ran: "%s"' % line.strip()[:120]
    for one in ([marker] if isinstance(marker, str) else list(marker)):
        if not any(str(one) in line for line in tail):
            return 'the log does not show a pass: "%s" is not in its last %d lines' % (one, LOG_TAIL)
    return None


def proof_marker_of(it):
    """The item's own pass line(s): a text or a list of texts its proof log must hold. None when not given."""
    m = it.get('proof_marker')
    if isinstance(m, str) and m.strip():
        return [m.strip()]
    if isinstance(m, list) and m and all(isinstance(x, str) and x.strip() for x in m):
        return [x.strip() for x in m]
    return None


def is_test_item(it):
    """An item whose whole job is tests says so by its paths: every path it names is a test path."""
    paths = [str(p) for p in it.get('paths') or []]
    return bool(paths) and all(is_test_file(p.replace('**', 'x').replace('*', 'x')) for p in paths)


def repo_paths(adir, which):
    cfg = read_config(adir)
    app = os.environ.get('AUTOPILOT_APP_REPO') or str(own_repo_root())
    server = cfg.get('server_repo') or os.environ.get('AUTOPILOT_SERVER_REPO') or ''
    out = []
    if which in ('app', 'both'):
        out.append(('app', app))
    if which in ('server', 'both'):
        out.append(('server', server))
    return out, cfg.get('weekend_branch') or 'weekend'


def check_commit(adir, it, sha, bases=None, range_base=None):
    """Returns a list of plain problems (empty when the commit is acceptable). `bases`: the list's starting commit per
    repo; the commit must come after it (a commit from before the weekend is not this weekend's work). `range_base`:
    the item's change is range_base..sha (a train place of several commits); its files are read over the whole range."""
    which = it.get('repo', 'app')
    if which == 'none':
        return []
    repos, branch = repo_paths(adir, which)
    bases = bases if isinstance(bases, dict) else {}
    attempts = []
    for name, repo in repos:
        if not repo:
            attempts.append(['the %s repo is not known (no server_repo in config.json and no AUTOPILOT_SERVER_REPO)' % name])
            continue
        probs = []
        code, _ = git(repo, 'cat-file', '-e', sha + '^{commit}')
        if code != 0:
            attempts.append(['the commit %s does not exist in the %s repo' % (sha, name)])
            continue
        code, _ = git(repo, 'rev-parse', '--verify', '--quiet', branch)
        if code != 0:
            attempts.append(['the %s repo has no branch "%s"' % (name, branch)])
            continue
        code, _ = git(repo, 'merge-base', '--is-ancestor', sha, branch)
        if code != 0:
            probs.append('the commit %s is not on the %s repo\'s branch "%s"' % (sha, name, branch))
        base = str(bases.get(name) or '').strip()
        if not base or git(repo, 'cat-file', '-e', base + '^{commit}')[0] != 0:
            probs.append('the list names no starting commit for the %s repo that exists there, so "done" cannot tell this '
                         'weekend\'s work from older work: run worklist.py set-base' % name)
        else:
            full = git(repo, 'rev-parse', sha + '^{commit}')[1].strip()
            base_full = git(repo, 'rev-parse', base + '^{commit}')[1].strip()
            if full == base_full or git(repo, 'merge-base', '--is-ancestor', base, sha)[0] != 0:
                probs.append('the commit %s is not one made on the weekend line after its start (%s): a commit from before '
                             'the weekend is not this weekend\'s proof' % (sha, base[:12]))
        if range_base and git(repo, 'cat-file', '-e', range_base + '^{commit}')[0] != 0:
            probs.append('the start of the range %s does not exist in the %s repo' % (range_base, name))
        elif range_base and git(repo, 'merge-base', '--is-ancestor', range_base, sha)[0] != 0:
            probs.append('the range %s..%s is not a line of work: %s is not below %s' % (range_base, sha, range_base, sha))
        if it.get('colour') != 'read':
            if range_base:
                code, out = git(repo, 'diff', '--name-only', '--no-renames', range_base, sha)
            else:
                code, out = git(repo, 'show', '--name-only', '--format=', '-m', '--first-parent', sha)
            files = [l.strip() for l in out.splitlines() if l.strip()]
            inside = [f for f in files if path_matches(f, it.get('paths'))]
            real = [f for f in inside if not is_test_file(f)]
            if not files:
                probs.append('the commit %s changes no file' % sha)
            elif not inside:
                probs.append('the commit %s changes no file inside the item\'s folders' % sha)
            elif not real and not is_test_item(it):
                probs.append('the commit %s changes only test files inside the item\'s folders; a fix must change the code itself' % sha)
        if not probs:
            return []
        attempts.append(probs)
    # the commit is fine in none of the item's repos: report what each said
    out = []
    for probs in attempts:
        out.extend(probs)
    return out


# ---- the second pair of eyes (G13) ----

def review_required(adir):
    v = read_config(adir).get('require_review', False)
    if isinstance(v, str):
        return v.strip().lower() in ('true', 'yes', 'on', '1')
    return bool(v)


def review_path(adir, iid):
    return adir / 'state' / 'reviews' / ('%s.md' % iid)


NORMALISED = (MANIFEST, 'package.json')   # compared entry by entry in a patch id (see normal_form)


def normal_form(path, text):
    """A JSON record file in a form where every entry of a list is a line of its own, with no commas or brackets
    around it, so an entry added beside entries another item added gives the same lines (and the same patch id):
    src/shiru/MANIFEST.json with only its digest value left out, and the app's package.json with each test script
    ("test", "test:<group>") split into its commands at " && ". Text that is not such a JSON object is returned as
    it is."""
    try:
        m = json.loads(text)
    except (ValueError, TypeError):
        return text
    if not isinstance(m, dict):
        return text
    out = []

    def flat(v, at):
        if isinstance(v, dict):
            for k, x in v.items():
                flat(x, '%s.%s' % (at, k) if at else str(k))
        elif isinstance(v, list):
            for x in v:
                out.append('%s[]: %s' % (at, json.dumps(x, ensure_ascii=False, sort_keys=True)))
        else:
            out.append('%s= %s' % (at, json.dumps(v, ensure_ascii=False)))
    for k, v in m.items():
        if path == MANIFEST and k == 'digest':
            out.append('digest=')
        elif path == 'package.json' and k == 'scripts' and isinstance(v, dict):
            for name, cmd in v.items():
                if re.match(r'^test(?::.*)?$', str(name)) and isinstance(cmd, str):
                    for part in [x.strip() for x in cmd.split('&&') if x.strip()]:
                        out.append('scripts.%s[]: %s' % (name, part))
                else:
                    flat(cmd, 'scripts.%s' % name)
        else:
            flat(v, str(k))
    return '\n'.join(out) + '\n'


def manifest_form(text):
    """src/shiru/MANIFEST.json in the patch id's form (normal_form)."""
    return normal_form(MANIFEST, text)


def git_bytes(repo, *args, stdin=None):
    try:
        r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, input=stdin, timeout=120)
        return r.returncode, r.stdout
    except (OSError, subprocess.TimeoutExpired):
        return 99, b''


def patch_id(repo, base, head):
    """The change base..head's patch id: `git patch-id --stable` over `git diff -U0` (no context lines, and line
    numbers never count, so a change rebuilt onto a newer line keeps it), with src/shiru/MANIFEST.json and package.json
    compared entry by entry (normal_form; the manifest's digest value left out). None when the change is empty or git
    cannot read it."""
    code, names = git_bytes(repo, 'diff', '--name-only', '--no-renames', base, head)
    if code != 0:
        return None
    files = [l.strip() for l in names.decode('utf-8', 'replace').splitlines() if l.strip()]
    code, rest = git_bytes(repo, 'diff', '-U0', '--no-color', '--no-ext-diff', '--no-renames', '--full-index', base,
                           head, '--', '.', *[':(exclude)' + n for n in NORMALISED])
    if code != 0:
        return None
    text = rest
    import tempfile
    for name in NORMALISED:
        if name not in files:
            continue
        old = git_bytes(repo, 'show', '%s:%s' % (base, name))
        new = git_bytes(repo, 'show', '%s:%s' % (head, name))
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d) / 'a.txt', Path(d) / 'b.txt'
            a.write_text(normal_form(name, old[1].decode('utf-8', 'replace')) if old[0] == 0 else '', encoding='utf-8', newline='\n')
            b.write_text(normal_form(name, new[1].decode('utf-8', 'replace')) if new[0] == 0 else '', encoding='utf-8', newline='\n')
            r = subprocess.run(['git', 'diff', '--no-index', '-U0', '--no-color', '--no-ext-diff', str(a), str(b)],
                               capture_output=True, timeout=120)
        lines = ['diff --git a/%s b/%s' % (name, name), '--- a/%s' % name, '+++ b/%s' % name]
        seen_hunk = False
        for line in r.stdout.decode('utf-8', 'replace').splitlines():
            if line.startswith('@@'):
                seen_hunk = True
            if seen_hunk:
                lines.append(line)
        if seen_hunk:
            text = text + ('\n'.join(lines) + '\n').encode('utf-8')
    if not text.strip():
        return None
    code, out = git_bytes(repo, 'patch-id', '--stable', stdin=text)
    parts = out.decode('utf-8', 'replace').split()
    return parts[0] if code == 0 and parts else None


def review_fields(adir, iid):
    """(fields, verdicts) of state/reviews/<iid>.md, or None when there is none."""
    p = review_path(adir, iid)
    if not p.is_file():
        return None
    with io.open(str(p), encoding='utf-8', errors='replace') as f:
        lines = f.read().splitlines()
    fields, verdicts = {}, []
    for line in lines:
        s = line.strip()
        if s in ('VERDICT: PASS', 'VERDICT: FAIL'):
            verdicts.append(s.split(': ')[1])
            continue
        m = re.match(r'^[-*\s]*(commit|reviewer|patch)\s*:\s*(\S.*?)\s*$', s, re.I)
        if m and m.group(1).lower() not in fields:
            fields[m.group(1).lower()] = m.group(2).strip('`* ')
    return fields, verdicts


def item_repo_path(adir, it):
    repos, _ = repo_paths(adir, it.get('repo', 'app') if it.get('repo') in ('app', 'server') else 'app')
    return repos[0][1] if repos else ''


def review_problems(adir, it, sha, range_base=None):
    """The plain reasons the item's review file does not allow "done" (empty when it does)."""
    iid = str(it.get('id'))
    if not re.fullmatch(r'[A-Za-z0-9._-]+', iid) or iid in ('.', '..'):
        return ['item "%s" has an id that cannot name a review file' % iid]
    p = review_path(adir, iid)
    got = review_fields(adir, iid)
    if got is None:
        return ['item %s has no review: a helper who did not build it must write %s with the lines "commit: <sha>" (or "patch: <patch id>"), "reviewer: <name>" and "VERDICT: PASS"'
                % (iid, p.as_posix())]
    fields, verdicts = got
    probs = []
    named = fields.get('commit', '').lower()
    want = (sha or '').strip().lower()
    patch = fields.get('patch', '').lower()
    if patch:
        repo = item_repo_path(adir, it)
        base = range_base or (sha + '^')
        have = patch_id(repo, base, sha) if repo else None
        if have is None:
            probs.append('the review of item %s names a patch id, but the change %s..%s gives none (empty, or git cannot read it)'
                         % (iid, base[:12], sha[:12]))
        elif have.lower() != patch:
            probs.append('the review of item %s read the change with patch id %s, not this change (%s): it needs a new review'
                         % (iid, patch[:12], have[:12]))
    elif not named:
        probs.append('the review of item %s does not name the commit it read (a line "commit: <sha>")' % iid)
    elif not (named == want or (min(len(named), len(want)) >= 7 and (want.startswith(named) or named.startswith(want)))):
        probs.append('the review of item %s read the commit %s, not the commit given as proof (%s)' % (iid, named, want))
    reviewer = fields.get('reviewer', '').strip()
    workers = {str(x).strip().lower() for x in (it.get('owner'), it.get('started_by')) if str(x or '').strip()}
    if not reviewer:
        probs.append('the review of item %s does not say who wrote it (a line "reviewer: <name>")' % iid)
    elif reviewer.lower() in workers:
        probs.append('the review of item %s was written by %s, who worked on the item; it needs someone else' % (iid, reviewer))
    if not verdicts:
        probs.append('the review of item %s has no verdict line "VERDICT: PASS" or "VERDICT: FAIL" on a line of its own' % iid)
    elif len(set(verdicts)) > 1:
        probs.append('the review of item %s has both a PASS and a FAIL verdict' % iid)
    elif verdicts[0] == 'FAIL':
        probs.append('the review of item %s says FAIL: fix what it names or park the item' % iid)
    return probs


def lands_a_change(it, sha):
    """A review reads a change that lands on a weekend line; an item with no repo whose proof is a measurement
    (commit "none") lands nothing, so it needs no review."""
    return not (it.get('repo') == 'none' and str(sha or '').strip().lower() == 'none')


def proof_problems(it):
    """For check: what is missing from a done item's proof."""
    pr = it.get('proof') or {}
    probs = []
    if it.get('repo') != 'none' and not str(pr.get('commit') or '').strip():
        probs.append('no commit')
    if not str(pr.get('log') or '').strip():
        probs.append('no log')
    elif not Path(pr['log']).is_file():
        probs.append('its log file is gone')
    seen = str(pr.get('seen') or '').strip()
    if not seen:
        probs.append('nothing saying where it was seen')
    elif seen != TESTS_ONLY and not Path(seen).exists():
        probs.append('the picture or read it was seen in is gone')
    if not str(pr.get('covers_not') or '').strip():
        probs.append('no line saying what it does not cover')
    return probs


# ---- commands ----

def cmd_start(adir, a):
    flag = stop_flag(adir)
    if flag:
        say('refused: ' + flag)
        return 2
    who = a.who.strip()

    def fn(data, it):
        if it.get('colour') not in ('green', 'read'):
            raise Refused('item %s is marked "%s": it is not to be worked on unattended' % (it['id'], it.get('colour')))
        if it.get('colour') == 'green' and proof_marker_of(it) is None:
            raise Refused('item %s names no proof_marker (the result line of its own check); the list must give one first' % it['id'])
        if it.get('state') in ('done', 'parked'):
            raise Refused('item %s is already %s' % (it['id'], it.get('state')))
        if it.get('state') == 'doing':
            raise Refused('item %s is already being worked on by %s' % (it['id'], who_of(it)))
        if int(it.get('attempts') or 0) >= MAX_ATTEMPTS:
            raise Refused('item %s has failed %d times already; nobody takes a third try unattended' % (it['id'], int(it.get('attempts') or 0)))
        if it.get('owner') and it['owner'] != who and it['owner'] != area_of(who):
            raise Refused('item %s belongs to %s, not to %s' % (it['id'], it['owner'], who))
        held = str(it.get('reserved_for') or '').strip()
        if held and held != who:
            raise Refused('item %s came back from the train to %s, who takes it next; not to %s' % (it['id'], held, who))
        other = [o for o in data['items'] if o is not it and o.get('state') == 'doing' and who_of(o) == who]
        if other:
            raise Refused('%s is already working on item %s; finish, park or fail it first' % (who, other[0]['id']))
        it['state'] = 'doing'
        it['started_at'] = iso_now()
        it['started_by'] = who
        it.pop('reserved_for', None)
        return 'item %s started by %s' % (it['id'], who)
    return change(adir, a.id, fn)


def after_of(it):
    a = it.get('after')
    if isinstance(a, str) and a.strip():
        return [a.strip()]
    return [str(x) for x in a or [] if str(x).strip()] if isinstance(a, list) else []


def cmd_next(adir, a):
    """The first item in list order the area may start (see the module's help)."""
    data = load_list(adir)
    by_id = {str(i.get('id')): i for i in data['items']}
    who = (a.who or '').strip()
    area = a.area.strip()

    def ready(it):
        if it.get('colour') not in ('green', 'read') or (it.get('state') or 'todo') != 'todo':
            return False
        if getattr(a, 'read', False) and it.get('colour') != 'read':
            return False
        if it.get('owner') and it['owner'] != area:
            return False
        if it.get('not_for_the_other_pc'):
            # files that exist only on the owner's own PC (14 Nov pre-flight): the coordinator does these there, by hand,
            # after the owner's yes; a weekend worker would fail them twice on missing files
            return False
        if int(it.get('attempts') or 0) >= MAX_ATTEMPTS:
            return False
        held = str(it.get('reserved_for') or '').strip()
        if held and held != who:
            return False
        for dep in after_of(it):
            d = by_id.get(dep)
            if d is None or d.get('state') not in ('done', 'in_train'):
                return False
        return True
    mine = [it for it in data['items'] if who and str(it.get('reserved_for') or '') == who and ready(it)]
    pick = mine[0] if mine else next((it for it in data['items'] if ready(it)), None)
    if pick is None:
        say('nothing the %s area may start now%s' % (area, ' (read items only)' if getattr(a, 'read', False) else ''))
        return 1
    say(str(pick.get('id')))
    return 0


def cmd_to_train(adir, a):
    who = a.who.strip()

    def fn(data, it):
        if it.get('state') != 'doing':
            raise Refused('item %s is %s, not being worked on; only an item in work joins the train' % (it['id'], it.get('state') or 'todo'))
        if who_of(it) != who:
            raise Refused('item %s was started by %s, not by %s' % (it['id'], who_of(it), who))
        it['state'] = 'in_train'
        it['in_train_at'] = iso_now()
        return 'item %s is in the train; %s may start its next item' % (it['id'], who)
    return change(adir, a.id, fn)


def cmd_from_train(adir, a):
    if not (a.why or '').strip():
        say('refused: --why is empty: say why the item left the train')
        return 1

    def fn(data, it):
        if it.get('state') != 'in_train':
            raise Refused('item %s is %s, not in the train' % (it['id'], it.get('state') or 'todo'))
        chat = who_of(it)
        it.setdefault('left_train', []).append({'at': iso_now(), 'why': a.why.strip()})
        busy = [o for o in data['items'] if o is not it and o.get('state') == 'doing' and who_of(o) == chat]
        it.pop('in_train_at', None)
        if busy:
            it['state'] = 'todo'
            it['reserved_for'] = chat
            return 'item %s left the train (not a try); %s takes it after item %s' % (it['id'], chat, busy[0]['id'])
        it['state'] = 'doing'
        it['started_at'] = iso_now()
        return 'item %s left the train (not a try) and is back with %s' % (it['id'], chat)
    return change(adir, a.id, fn)


def cmd_patch_id(adir, a):
    pid = patch_id(a.repo, a.base, a.head)
    if pid is None:
        say('no patch id: the change %s..%s is empty or git cannot read it' % (a.base, a.head))
        return 1
    say(pid)
    return 0


def cmd_done(adir, a):
    flag = stop_flag(adir)
    if flag:
        say('refused: ' + flag)
        return 2
    a.pass_marker_given = a.pass_marker is not None
    a.pass_marker = a.pass_marker or 'EXIT=0'
    data = load_list(adir)
    it = find_item(data, a.id)
    probs = []
    if it.get('state') not in ('doing', 'in_train'):
        probs.append('item %s is %s, not being worked on: start it first' % (it['id'], it.get('state') or 'todo'))
    sha = (a.commit or '').strip()
    range_base = None
    if a.range:
        left, sep, right = a.range.strip().partition('..')
        if not sep or not left.strip() or not right.strip():
            probs.append('--range must read <base>..<commit>')
        elif right.strip() != sha:
            probs.append('--range ends at %s, not at the commit given (%s)' % (right.strip(), sha))
        else:
            range_base = left.strip()
    if not sha:
        probs.append('no commit given')
    elif not (it.get('repo') == 'none' and sha == 'none'):
        probs.extend(check_commit(adir, it, sha, data.get('base'), range_base=range_base))
    marker = proof_marker_of(it)
    if marker is None and it.get('colour') == 'green':
        probs.append('item %s names no proof_marker (the result line of its own check that the proof log must hold); '
                     'the list must give one before it can be done' % it['id'])
        reason = None
    else:
        if marker is not None and a.pass_marker_given and a.pass_marker not in marker:
            say('note: item %s names its own pass line (%s); --pass-marker %s is not used'
                % (it['id'], ', '.join(marker), a.pass_marker))
        reason = check_log(a.log, marker if marker is not None else a.pass_marker)
    if reason:
        probs.append(reason)
    seen = (a.seen or '').strip()
    if not seen:
        probs.append('--seen is empty: give the picture or saved read, or the words "tests only"')
    elif seen.lower() == TESTS_ONLY:
        seen = TESTS_ONLY
        if it.get('proof_needed') == 'seen':
            probs.append('item %s must be seen working; "tests only" is not enough for it' % it['id'])
    elif not Path(seen).exists():
        probs.append('the picture or saved read %s does not exist' % Path(seen).as_posix())
    if not (a.covers_not or '').strip():
        probs.append('--covers-not is empty: say what this does not cover')
    if review_required(adir) and sha and lands_a_change(it, sha):
        probs.extend(review_problems(adir, it, sha, range_base=range_base))
    if probs:
        for p in probs:
            say('refused: ' + p)
        return 1
    state_before = it.get('state')

    def fn(data, it):
        if it.get('state') != state_before:
            raise Refused('item %s changed while it was being checked; run done again' % it['id'])
        it['state'] = 'done'
        it.pop('in_train_at', None)
        it['proof'] = {'commit': sha, 'range_base': range_base, 'log': Path(a.log).resolve().as_posix(),
                       'seen': seen if seen == TESTS_ONLY else Path(seen).resolve().as_posix(),
                       'covers_not': a.covers_not.strip(),
                       'pass_marker': marker[-1] if marker else a.pass_marker,
                       'pass_markers': marker or [a.pass_marker],
                       'done_at': iso_now()}
        return 'item %s is done%s' % (it['id'], ' (tests only: not seen working)' if seen == TESTS_ONLY else '')
    return change(adir, a.id, fn)


def cmd_park(adir, a):
    if not (a.why or '').strip():
        say('refused: --why is empty: say why it is parked and what was tried')
        return 1

    def fn(data, it):
        if it.get('state') == 'done':
            raise Refused('item %s is done; it cannot be parked' % it['id'])
        it['state'] = 'parked'
        it['parked_why'] = a.why.strip()
        it['parked_at'] = iso_now()
        return 'item %s parked' % it['id']
    return change(adir, a.id, fn)


def cmd_fail(adir, a):
    if not (a.why or '').strip():
        say('refused: --why is empty: say what failed')
        return 1

    def fn(data, it):
        if it.get('state') in ('done', 'parked'):
            raise Refused('item %s is already %s' % (it['id'], it.get('state')))
        n = int(it.get('attempts') or 0) + 1
        it['attempts'] = n
        it.setdefault('failures', []).append({'at': iso_now(), 'why': a.why.strip()})
        if n >= MAX_ATTEMPTS:
            it['state'] = 'parked'
            it['parked_why'] = 'failed %d times; last: %s' % (n, a.why.strip())
            it['parked_at'] = iso_now()
            return 'item %s failed %d times and is now parked' % (it['id'], n)
        it['state'] = 'todo'
        return 'item %s failed (attempt %d of %d); it is back on the list' % (it['id'], n, MAX_ATTEMPTS)
    return change(adir, a.id, fn)


def cmd_check(adir, a):
    data = load_list(adir)
    probs = []
    now = now_local()
    doing_by = {}
    reviews = review_required(adir)
    for it in data['items']:
        iid = it.get('id', '?')
        if it.get('state', 'todo') not in ITEM_STATES:
            probs.append('item %s has an unknown state "%s"' % (iid, it.get('state')))
        if it.get('colour') not in COLOURS:
            probs.append('item %s has an unknown colour "%s"' % (iid, it.get('colour')))
        elif 'section' in it and it.get('section') != section_of(it):
            probs.append('item %s says section "%s" but its colour "%s" puts it in "%s"' % (iid, it.get('section'), it.get('colour'), section_of(it)))
        if it.get('colour') == 'green' and proof_marker_of(it) is None:
            probs.append('item %s is green but names no proof_marker (the result line of its own check that a proof log must hold)' % iid)
        if it.get('colour') == 'read' and any(
                not str(p).replace('\\', '/').startswith('docs/') or '..' in str(p) for p in it.get('paths') or []):
            probs.append('item %s is not green but names paths outside docs/; it may only land a page under docs/' % iid)
        if it.get('state') == 'done':
            missing = proof_problems(it)
            if missing:
                probs.append('item %s is marked done without full proof: %s' % (iid, ', '.join(missing)))
            if reviews and lands_a_change(it, (it.get('proof') or {}).get('commit')):
                pr = it.get('proof') or {}
                for r in review_problems(adir, it, pr.get('commit') or '', range_base=pr.get('range_base')):
                    probs.append('item %s is marked done but %s' % (iid, r))
        if it.get('state') == 'doing':
            doing_by.setdefault(who_of(it), []).append(iid)
            try:
                # the time the work was stopped does not count (a usage stop of hours is nobody's slowness)
                hours = worked_seconds(adir, parse_time(it.get('started_at')), now) / 3600
                limit = 2 * float(it.get('size_hours') or 0)
                if limit and hours > limit:
                    probs.append('item %s has been worked on for %.1f hours (stops not counted), more than twice its limit of %s hours' % (iid, hours, it.get('size_hours')))
            except (ValueError, TypeError):
                probs.append('item %s is being worked on but its start time is missing or unreadable' % iid)
    for who, ids in sorted(doing_by.items()):
        if len(ids) > 1:
            probs.append('%s is working on %d items at once: %s' % (who or 'nobody named', len(ids), ', '.join(map(str, ids))))
    for p in probs:
        say(p)
    if probs:
        return 1
    say('work list fine: %d items' % len(data['items']))
    return 0


def main_line_commit(repo, weekend):
    """The commit a weekend line starts from: where it left the main line when it exists, else the main line's tip.
    Returns (sha, how) or (None, plain reason)."""
    main = None
    for name in ('master', 'main'):
        if git(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + name)[0] == 0:
            main = name
            break
    if main is None:
        return None, 'has no master or main branch'
    if git(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + weekend)[0] == 0:
        code, out = git(repo, 'merge-base', main, weekend)
        if code == 0 and out.strip():
            return out.strip(), 'where "%s" left %s' % (weekend, main)
    code, out = git(repo, 'rev-parse', main)
    if code != 0 or not out.strip():
        return None, 'cannot read its %s branch' % main
    return out.strip(), 'the tip of %s' % main


def cmd_set_base(adir, a):
    repos, weekend = repo_paths(adir, 'both')
    found, probs = {}, []
    for name, repo in repos:
        given = (getattr(a, name) or '').strip()
        if not repo:
            if given:
                probs.append('the %s repo is not known (no server_repo in config.json and no AUTOPILOT_SERVER_REPO), so %s cannot be checked' % (name, given))
            else:
                say('note: the %s repo is not known (no server_repo in config.local.json or config.json, no AUTOPILOT_SERVER_REPO); its starting commit was not written' % name)
            continue
        if given:
            code, out = git(repo, 'rev-parse', '--verify', '--quiet', given + '^{commit}')
            if code != 0:
                probs.append('the %s repo has no commit "%s"' % (name, given))
                continue
            found[name] = (out.strip(), 'given')
        else:
            sha, how = main_line_commit(repo, weekend)
            if sha is None:
                probs.append('the %s repo %s' % (name, how))
                continue
            found[name] = (sha, how)
    if probs:
        for p in probs:
            say('refused: ' + p)
        return 1
    if not found:
        say('refused: neither repo is known, so no starting commit was written')
        return 1
    # the main line's tip in each repo now: the watcher checks that it never moves during the weekend
    tips = {}
    for name, repo in repos:
        if name in found:
            for main in ('master', 'main'):
                code, out = git(repo, 'rev-parse', '--verify', '--quiet', 'refs/heads/' + main)
                if code == 0 and out.strip():
                    tips[name] = {'branch': main, 'commit': out.strip()}
                    remote = read_config(adir).get('remote') or 'origin'
                    rc, rout = git(repo, 'rev-parse', '--verify', '--quiet', 'refs/remotes/%s/%s' % (remote, main))
                    if rc == 0 and rout.strip():
                        tips[name]['remote_commit'] = rout.strip()
                    break

    lock = take_lock(adir)
    if not lock:
        say('could not take the write lock for 30 seconds; nothing was changed')
        return 4
    try:
        data = load_list(adir)
        base = data.get('base') if isinstance(data.get('base'), dict) else {}
        mains = data.get('main_at_start') if isinstance(data.get('main_at_start'), dict) else {}
        for name, (sha, how) in found.items():
            old = base.get(name)
            if old and old != sha and not a.force:
                raise Refused('the %s line already starts from %s; give --force to write %s instead' % (name, old, sha))
            old_tip = (mains.get(name) or {}).get('commit') if isinstance(mains.get(name), dict) else None
            if old_tip and name in tips and old_tip != tips[name]['commit'] and not a.force:
                raise Refused('the %s main line was recorded at %s and is now at %s; give --force to record the new one'
                              % (name, old_tip, tips[name]['commit']))
        for name, (sha, how) in found.items():
            base[name] = sha
        mains.update(tips)
        data['base'] = base
        data['main_at_start'] = mains
        save_list(adir, data)
        refresh_page(adir, data)
    finally:
        drop_lock(lock)
    for name, (sha, how) in sorted(found.items()):
        say('the %s weekend line starts from %s (%s)%s' % (name, sha, how, '; its %s is recorded at %s' % (
            tips[name]['branch'], tips[name]['commit']) if name in tips else ''))
    return 0


def cell(text):
    return ' '.join(str(text or '').split()).replace('|', '/')


# The three sections of the list (the owner's order of 13 Nov 2026 evening: the weekend file and the registry of open
# work show the same tasks in the same sections and order; tools/registry_sync.py proves it). Each item's "section"
# follows from its colour.
SECTIONS = (
    ('build', 'green', 'To build', 'clear work: built, checked and landed on the weekend line, one item at a time.'),
    ('after-answer', 'never', 'To build after your answer',
     'each waits for a choice of yours and stays parked until you answer; the question is under the item.'),
    ('read', 'read', 'To read or measure', 'read, measured or prepared only; nothing lands in the code.'),
)
SECTION_OF_COLOUR = {colour: key for key, colour, _, _ in SECTIONS}
CHOICE_ID = re.compile(r'^[A-Z]\d{1,2}$')


def section_of(it):
    return SECTION_OF_COLOUR.get(it.get('colour'))


def short(text, limit=160):
    """One line, cut at a word before `limit` characters."""
    s = ' '.join(str(text or '').split())
    if len(s) <= limit:
        return s
    cut = s[:limit].rsplit(' ', 1)[0].rstrip(' ,;:')
    return cut + ' ...'


def question_lines(it):
    """The parked item's question(s) in short, with the choice id on the choices page when the item names one."""
    out = []
    for q in it.get('questions') or []:
        if not isinstance(q, dict):
            continue
        qid = str(q.get('id') or '')
        text = short(q.get('question'), 150)
        out.append('- %s%s' % ('Choice %s on the choices page: ' % qid if CHOICE_ID.match(qid) else '', text))
    if not out and str(it.get('question') or '').strip():
        out.append('- ' + short(it.get('question'), 150))
    if not out:
        out.append('- ' + short(it.get('parked_why') or 'no question written', 150))
    return out


def state_words(it):
    state = it.get('state') or 'todo'
    if state == 'done':
        seen = (it.get('proof') or {}).get('seen') or ''
        return 'done, ' + ('not seen working (tests only)' if seen == TESTS_ONLY else ('seen in ' + seen if seen else 'where seen not said'))
    if state == 'doing':
        return 'being worked on by %s' % (who_of(it) or 'nobody named')
    if state == 'in_train':
        return 'built by %s, in the train (its checks run on the commit that lands)' % (who_of(it) or 'nobody named')
    if state == 'parked' and it.get('colour') != 'never':
        return 'parked: %s' % short(it.get('parked_why') or 'no reason given', 120)
    return None


def render_text(data):
    """The page a person reads (weekend-list.md): a short head with the three counts, then the three sections, then
    the progress tables. Made only from the list, so the same list always gives the same page."""
    items = data['items']
    by_section = {key: [it for it in items if section_of(it) == key] for key, _, _, _ in SECTIONS}
    out = ['# The weekend list', '',
           'Made by worklist.py render from weekend-list.json. Do not edit by hand. The registry of open work '
           '(`docs/foundation/04-open-work.md`) shows the same tasks in the same sections and the same order; '
           '`tools/registry_sync.py check` proves that the two agree.', '']
    base = data.get('base') or {}
    if base:
        out.append('Started from: app %s, server %s.' % (base.get('app') or 'not given', base.get('server') or 'not given'))
        out.append('')
    out.append('**%d tasks in three sections:**' % len(items))
    for key, _, title, meaning in SECTIONS:
        out.append('- %s: %d. %s' % (title, len(by_section[key]), meaning[0].upper() + meaning[1:]))
    other = [it for it in items if section_of(it) is None]
    if other:
        out.append('- In no section (unknown colour): %d.' % len(other))
    out.append('')
    for key, _, title, _ in SECTIONS:
        out.append('## %s (%d)' % (title, len(by_section[key])))
        out.append('')
        if not by_section[key]:
            out.append('Nothing.')
            out.append('')
        for it in by_section[key]:
            out.append('### %s · %s' % (it.get('id'), cell(it.get('title'))))
            out.append('')
            area = 'yours' if it.get('owner') == 'owner' else (it.get('owner') or 'not given')
            out.append('Repo: %s. Area: %s. Registry: %s.' % (it.get('repo') or 'not given', area,
                                                             ', '.join(str(r) for r in it.get('registry') or []) or 'none'))
            words = state_words(it)
            if words:
                out.append('State: %s.' % words.rstrip('.'))
            if key == 'build':
                out.append('Done means: %s' % cell(it.get('done_means')))
            elif key == 'after-answer':
                out.append('Waits for:')
                out.extend(question_lines(it))
            out.append('')
    counts = {s: sum(1 for it in items if (it.get('state') or 'todo') == s) for s in ITEM_STATES}
    out.append('## Progress')
    out.append('')
    out.append('%d to do, %d being worked on, %d done, %d parked (the %d to build after your answer are parked until you answer).'
               % (counts['todo'], counts['doing'], counts['done'], counts['parked'], len(by_section['after-answer'])))
    out.append('')
    groups = [('doing', 'Being worked on'), ('done', 'Done'), ('parked', 'Parked during the work')]
    for state, title in groups:
        rows = [it for it in items if (it.get('state') or 'todo') == state and not (state == 'parked' and it.get('colour') == 'never')]
        out.append('## %s (%d)' % (title, len(rows)))
        out.append('')
        if not rows:
            out.append('Nothing.')
            out.append('')
            continue
        if state == 'done':
            out.append('| Item | What | Who | Done means | Seen working |')
        elif state == 'parked':
            out.append('| Item | What | Who | Done means | Why parked (tries) |')
        else:
            out.append('| Item | What | Who | Done means | Started |')
        out.append('|---|---|---|---|---|')
        for it in rows:
            if state == 'done':
                seen = (it.get('proof') or {}).get('seen') or ''
                last = 'not seen working (tests only)' if seen == TESTS_ONLY else ('seen in ' + seen if seen else 'not said')
            elif state == 'parked':
                last = '%s (%d)' % (it.get('parked_why') or 'no reason given', int(it.get('attempts') or 0))
            else:
                last = it.get('started_at') or 'not said'
            who = who_of(it) if state == 'doing' else (it.get('owner') or '')
            out.append('| %s | %s | %s | %s | %s |' % (cell(it.get('id')), cell(it.get('title')), cell(who),
                                                        cell(it.get('done_means')), cell(last)))
        out.append('')
    return '\n'.join(out).rstrip('\n') + '\n'


def write_page(adir, data):
    write_atomic(adir / 'weekend-list.md', render_text(data))


def cmd_render(adir, a):
    data = load_list(adir)
    write_page(adir, data)
    say('wrote %s' % (adir / 'weekend-list.md').as_posix())
    return 0


def print_inbox(adir):
    """The calling chat's waiting inbox lines (AUTOPILOT_CHAT), printed before anything else (chats.py keeps them)."""
    try:
        import chats
        chats.print_inbox(adir)
    except Exception:  # noqa: BLE001 - an unreadable inbox never stops the list tool
        pass


def build_parser():
    p = Parser(prog='worklist.py', description='The weekend list (only writer of the items\' states).',
               epilog='Review rule: when the config says "require_review": true (off when the key is absent), done also needs '
                      'state/reviews/<item id>.md by someone other than the item\'s worker, naming the proof commit '
                      '("commit: <sha>"), the reviewer ("reviewer: <name>") and "VERDICT: PASS" on a line of its own.')
    p.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = p.add_subparsers(dest='cmd', parser_class=Parser)
    s = sub.add_parser('start', help='start an item')
    s.add_argument('id')
    s.add_argument('--who', required=True)
    s = sub.add_parser('done', help='mark an item done, with its proof (and its review when require_review is on)',
                       epilog='When the config says "require_review": true, done also needs state/reviews/<item id>.md '
                              'with "commit: <the --commit sha>", "reviewer: <not the worker>" and "VERDICT: PASS" '
                              'on a line of its own. Off when the key is absent.')
    s.add_argument('id')
    s.add_argument('--commit', required=True)
    s.add_argument('--range', help='<base>..<commit>: the item\'s whole change (a train place); its files are read over the range')
    s.add_argument('--log', required=True)
    s.add_argument('--seen', required=True, help='a picture or saved read, or the words "tests only"')
    s.add_argument('--covers-not', required=True)
    s.add_argument('--pass-marker', default=None,
                   help='only for an item without its own proof_marker (read items): the text the log must hold '
                        '(default EXIT=0); a green item\'s pass line comes from its proof_marker in the list, never from here')
    s = sub.add_parser('park', help='park an item with the reason')
    s.add_argument('id')
    s.add_argument('--why', required=True)
    s = sub.add_parser('fail', help='record a failed attempt (two park the item)')
    s.add_argument('id')
    s.add_argument('--why', required=True)
    s = sub.add_parser('next', help='the first item an area may start now (its "after" items done or in the train)')
    s.add_argument('--area', required=True)
    s.add_argument('--who', help='the chat asking: an item the train handed back to it comes first')
    s.add_argument('--read', action='store_true', help='read items only (a read helper)')
    s = sub.add_parser('to-train', help='(train.py) the item joins the train: doing -> in_train')
    s.add_argument('id')
    s.add_argument('--who', required=True)
    s = sub.add_parser('from-train', help='(train.py) the item leaves the train back to its chat, not a try')
    s.add_argument('id')
    s.add_argument('--why', required=True)
    s = sub.add_parser('patch-id', help='the patch id a review names for a change')
    s.add_argument('--repo', required=True)
    s.add_argument('--base', required=True)
    s.add_argument('--head', required=True)
    sub.add_parser('check', help='fail on done without proof, two items at once, items over twice their time')
    sub.add_parser('render', help='write weekend-list.md (the three sections, then the progress)')
    s = sub.add_parser('set-base', help='write the commit each weekend line starts from into the list (the gate reads it)')
    s.add_argument('--app', help='a commit of the app repo (default: where the weekend line left master, else master\'s tip)')
    s.add_argument('--server', help='a commit of the server repo (default: the same rule there)')
    s.add_argument('--force', action='store_true', help='replace a starting commit that is already written')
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
    cmds = {'start': cmd_start, 'done': cmd_done, 'park': cmd_park, 'fail': cmd_fail, 'check': cmd_check, 'render': cmd_render,
            'set-base': cmd_set_base, 'next': cmd_next, 'to-train': cmd_to_train, 'from-train': cmd_from_train,
            'patch-id': cmd_patch_id}
    print_inbox(adir)
    try:
        return cmds[a.cmd](adir, a)
    except Refused as e:
        say(('refused: ' if a.cmd not in ('check', 'render') else '') + str(e))
        return 1
    except Exception as e:
        say('the work list tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
