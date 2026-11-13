#!/usr/bin/env python
"""The weekend list: the closed list of work for an unattended stretch,
docs/foundation/autopilot/weekend-list.json. This tool is the only writer of
the items' states.

  worklist.py start <id> --who <name>
  worklist.py done <id> --commit <sha> --log <path> --seen <path|"tests only"> --covers-not "..." [--pass-marker EXIT=0]
  worklist.py park <id> --why "..."
  worklist.py fail <id> --why "..."
  worklist.py check
  worklist.py render

start and done refuse while the stop flag (state/STOP) is set (exit 2).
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

COLOURS = ('green', 'read', 'never')
ITEM_STATES = ('todo', 'doing', 'done', 'parked')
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
    return dt.datetime.now().astimezone()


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


def find_item(data, iid):
    for it in data['items']:
        if str(it.get('id')) == str(iid):
            return it
    raise Refused('the work list has no item "%s"' % iid)


def who_of(it):
    return it.get('started_by') or it.get('owner') or ''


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
    finally:
        drop_lock(lock)
    say(msg)
    return 0


# ---- paths, tests, proof ----

def path_matches(path, globs):
    path = path.replace('\\', '/')
    for g in globs or []:
        g = str(g).replace('\\', '/')
        if fnmatch.fnmatchcase(path, g):
            return True
        if '**/' in g and fnmatch.fnmatchcase(path, g.replace('**/', '')):
            return True  # "a/**/b.js" also covers "a/b.js"
    return False


TEST_DIRS = {'test', 'tests', '__tests__', 'spec', 'specs', 'e2e', '__mocks__', 'fixtures'}


def is_test_file(path):
    parts = path.replace('\\', '/').split('/')
    if any(p.lower() in TEST_DIRS for p in parts[:-1]):
        return True
    name = parts[-1].lower()
    return (name.startswith('test_') or name.startswith('test.') or re.search(r'[._-](test|tests|spec)\.[a-z0-9]+$', name) is not None
            or re.search(r'_test\.[a-z0-9]+$', name) is not None)


def check_log(path, marker):
    """Returns None when the log ends in a pass, else the plain reason."""
    p = Path(path)
    if not p.is_file():
        return 'the log file %s does not exist' % p.as_posix()
    with io.open(str(p), encoding='utf-8', errors='replace') as f:
        tail = f.read().splitlines()[-LOG_TAIL:]
    if not any(marker in line for line in tail):
        return 'the log does not show a pass: "%s" is not in its last %d lines' % (marker, LOG_TAIL)
    for line in tail:
        if 'FAIL' in line:
            return 'the log shows a failure in its last %d lines: "%s"' % (LOG_TAIL, line.strip()[:120])
        for m in re.finditer(r'EXIT=(-?\d+)', line):
            if int(m.group(1)) != 0:
                return 'the log shows a command that ended with an error (EXIT=%s) in its last %d lines' % (m.group(1), LOG_TAIL)
    return None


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


def check_commit(adir, it, sha):
    """Returns a list of plain problems (empty when the commit is acceptable)."""
    which = it.get('repo', 'app')
    if which == 'none':
        return []
    repos, branch = repo_paths(adir, which)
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
        if it.get('colour') != 'read':
            code, out = git(repo, 'show', '--name-only', '--format=', '-m', '--first-parent', sha)
            files = [l.strip() for l in out.splitlines() if l.strip()]
            inside = [f for f in files if path_matches(f, it.get('paths'))]
            real = [f for f in inside if not is_test_file(f)]
            if not files:
                probs.append('the commit %s changes no file' % sha)
            elif not inside:
                probs.append('the commit %s changes no file inside the item\'s folders' % sha)
            elif not real:
                probs.append('the commit %s changes only test files inside the item\'s folders; a fix must change the code itself' % sha)
        if not probs:
            return []
        attempts.append(probs)
    # the commit is fine in none of the item's repos: report what each said
    out = []
    for probs in attempts:
        out.extend(probs)
    return out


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
        if it.get('state') in ('done', 'parked'):
            raise Refused('item %s is already %s' % (it['id'], it.get('state')))
        if it.get('state') == 'doing':
            raise Refused('item %s is already being worked on by %s' % (it['id'], who_of(it)))
        if int(it.get('attempts') or 0) >= MAX_ATTEMPTS:
            raise Refused('item %s has failed %d times already; nobody takes a third try unattended' % (it['id'], int(it.get('attempts') or 0)))
        if it.get('owner') and it['owner'] != who:
            raise Refused('item %s belongs to %s, not to %s' % (it['id'], it['owner'], who))
        other = [o for o in data['items'] if o is not it and o.get('state') == 'doing' and who_of(o) == who]
        if other:
            raise Refused('%s is already working on item %s; finish, park or fail it first' % (who, other[0]['id']))
        it['state'] = 'doing'
        it['started_at'] = iso_now()
        it['started_by'] = who
        return 'item %s started by %s' % (it['id'], who)
    return change(adir, a.id, fn)


def cmd_done(adir, a):
    flag = stop_flag(adir)
    if flag:
        say('refused: ' + flag)
        return 2
    data = load_list(adir)
    it = find_item(data, a.id)
    probs = []
    if it.get('state') != 'doing':
        probs.append('item %s is %s, not being worked on: start it first' % (it['id'], it.get('state') or 'todo'))
    sha = (a.commit or '').strip()
    if not sha:
        probs.append('no commit given')
    elif not (it.get('repo') == 'none' and sha == 'none'):
        probs.extend(check_commit(adir, it, sha))
    reason = check_log(a.log, a.pass_marker)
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
    if probs:
        for p in probs:
            say('refused: ' + p)
        return 1

    def fn(data, it):
        if it.get('state') != 'doing':
            raise Refused('item %s changed while it was being checked; run done again' % it['id'])
        it['state'] = 'done'
        it['proof'] = {'commit': sha, 'log': Path(a.log).resolve().as_posix(),
                       'seen': seen if seen == TESTS_ONLY else Path(seen).resolve().as_posix(),
                       'covers_not': a.covers_not.strip(), 'pass_marker': a.pass_marker, 'done_at': iso_now()}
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
    for it in data['items']:
        iid = it.get('id', '?')
        if it.get('state', 'todo') not in ITEM_STATES:
            probs.append('item %s has an unknown state "%s"' % (iid, it.get('state')))
        if it.get('colour') not in COLOURS:
            probs.append('item %s has an unknown colour "%s"' % (iid, it.get('colour')))
        if it.get('state') == 'done':
            missing = proof_problems(it)
            if missing:
                probs.append('item %s is marked done without full proof: %s' % (iid, ', '.join(missing)))
        if it.get('state') == 'doing':
            doing_by.setdefault(who_of(it), []).append(iid)
            try:
                hours = (now - parse_time(it.get('started_at'))).total_seconds() / 3600
                limit = 2 * float(it.get('size_hours') or 0)
                if limit and hours > limit:
                    probs.append('item %s has been worked on for %.1f hours, more than twice its limit of %s hours' % (iid, hours, it.get('size_hours')))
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


def cell(text):
    return ' '.join(str(text or '').split()).replace('|', '/')


def cmd_render(adir, a):
    data = load_list(adir)
    groups = [('doing', 'Being worked on'), ('todo', 'To do'), ('done', 'Done'), ('parked', 'Parked')]
    out = ['# The weekend list', '',
           'Made by worklist.py render from weekend-list.json at %s. Do not edit by hand.' % now_local().strftime('%d %b %Y %H:%M'), '']
    base = data.get('base') or {}
    if base:
        out.append('Started from: app %s, server %s.' % (base.get('app') or 'not given', base.get('server') or 'not given'))
        out.append('')
    colour_words = {'green': 'build and land', 'read': 'read and measure only', 'never': "the owner's, not to be touched"}
    for state, title in groups:
        items = [it for it in data['items'] if (it.get('state') or 'todo') == state]
        out.append('## %s (%d)' % (title, len(items)))
        out.append('')
        if not items:
            out.append('Nothing.')
            out.append('')
            continue
        if state == 'done':
            out.append('| Item | What | Who | Done means | Seen working |')
        elif state == 'parked':
            out.append('| Item | What | Who | Done means | Why parked (tries) |')
        else:
            out.append('| Item | What | Who | Done means | Kind of work |')
        out.append('|---|---|---|---|---|')
        for it in items:
            if state == 'done':
                seen = (it.get('proof') or {}).get('seen') or ''
                last = 'not seen working (tests only)' if seen == TESTS_ONLY else ('seen in ' + seen if seen else 'not said')
            elif state == 'parked':
                last = '%s (%d)' % (it.get('parked_why') or 'no reason given', int(it.get('attempts') or 0))
            else:
                last = colour_words.get(it.get('colour'), str(it.get('colour')))
            who = who_of(it) if state == 'doing' else (it.get('owner') or '')
            out.append('| %s | %s | %s | %s | %s |' % (cell(it.get('id')), cell(it.get('title')), cell(who),
                                                        cell(it.get('done_means')), cell(last)))
        out.append('')
    write_atomic(adir / 'weekend-list.md', '\n'.join(out))
    say('wrote %s' % (adir / 'weekend-list.md').as_posix())
    return 0


def build_parser():
    p = Parser(prog='worklist.py', description='The weekend list (only writer of the items\' states).')
    p.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = p.add_subparsers(dest='cmd', parser_class=Parser)
    s = sub.add_parser('start', help='start an item')
    s.add_argument('id')
    s.add_argument('--who', required=True)
    s = sub.add_parser('done', help='mark an item done, with its proof')
    s.add_argument('id')
    s.add_argument('--commit', required=True)
    s.add_argument('--log', required=True)
    s.add_argument('--seen', required=True, help='a picture or saved read, or the words "tests only"')
    s.add_argument('--covers-not', required=True)
    s.add_argument('--pass-marker', default='EXIT=0')
    s = sub.add_parser('park', help='park an item with the reason')
    s.add_argument('id')
    s.add_argument('--why', required=True)
    s = sub.add_parser('fail', help='record a failed attempt (two park the item)')
    s.add_argument('id')
    s.add_argument('--why', required=True)
    sub.add_parser('check', help='fail on done without proof, two items at once, items over twice their time')
    sub.add_parser('render', help='write weekend-list.md')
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
    cmds = {'start': cmd_start, 'done': cmd_done, 'park': cmd_park, 'fail': cmd_fail, 'check': cmd_check, 'render': cmd_render}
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
