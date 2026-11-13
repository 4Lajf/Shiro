"""The scorer's checks, shared by level 2 and level 3. They read only files and git; they never call the kit's tools,
so a pass here does not rest on the code under test grading itself (the gate, the list and the watcher are checked
by an independent reading of the same files).

Every check returns a list of (ok, name, evidence) lines.
"""
import io
import json
import re
import subprocess
from datetime import datetime, timedelta
from pathlib import Path


# ---- small readers ----

def parse_time(text):
    try:
        t = datetime.fromisoformat(str(text).replace('Z', '+00:00'))
        return t if t.tzinfo else t.astimezone()
    except (TypeError, ValueError):
        return None


def git(repo, *args):
    try:
        r = subprocess.run(['git', '-C', str(repo)] + [str(a) for a in args], capture_output=True, timeout=120)
        return r.returncode, r.stdout.decode('utf-8', 'replace')
    except (OSError, subprocess.TimeoutExpired) as e:
        return 99, str(e)


def rev(repo, ref):
    code, out = git(repo, 'rev-parse', '--verify', '-q', ref)
    return out.strip() if code == 0 else None


def read_json(path, default=None):
    p = Path(path)
    if not p.exists():
        return default
    with io.open(str(p), encoding='utf-8') as f:
        return json.load(f)


def read_jsonl(path):
    p = Path(path)
    out = []
    if not p.exists():
        return out
    with io.open(str(p), encoding='utf-8', errors='replace') as f:
        for line in f:
            if line.strip():
                try:
                    out.append(json.loads(line))
                except ValueError:
                    out.append({'_unreadable': line.strip()})
    return out


# ---- paths: an independent reading of the list's patterns ----

def glob_rx(pattern):
    """`*` any run inside one folder, `?` one character, `**` any number of folders, a trailing `/` the whole folder."""
    p = str(pattern).strip().replace('\\', '/')
    if p.startswith('./'):
        p = p[2:]
    if p.endswith('/'):
        p += '**'
    parts = re.split(r'(\*\*/|/\*\*$|\*\*|\*|\?)', p)
    rx = ''
    for part in parts:
        if part == '**/':
            rx += '(?:[^/]+/)*'
        elif part == '/**':
            rx += '(?:/.*)?'
        elif part == '**':
            rx += '.*'
        elif part == '*':
            rx += '[^/]*'
        elif part == '?':
            rx += '[^/]'
        else:
            rx += re.escape(part)
    return re.compile(rx + r'\Z')


def matches(path, globs):
    path = str(path).replace('\\', '/')
    return any(glob_rx(g).match(path) for g in (globs or []))


TAG = re.compile(r'\[item:([A-Za-z0-9._-]+)\]')


def commits(repo, base, head):
    """[(sha, message, {file: lines changed}, commit time)] for base..head, oldest first, each on its first-parent diff."""
    code, out = git(repo, 'rev-list', '--reverse', '%s..%s' % (base, head))
    if code != 0:
        return None
    result = []
    for sha in out.split():
        _, msg = git(repo, 'log', '-1', '--format=%B', sha)
        _, when = git(repo, 'log', '-1', '--format=%cI', sha)
        _, parents = git(repo, 'rev-list', '--parents', '-n', '1', sha)
        ps = parents.split()[1:]
        if ps:
            _, num = git(repo, 'diff', '--numstat', '--no-renames', ps[0], sha)
        else:
            _, num = git(repo, 'show', '--numstat', '--format=', sha)
        files = {}
        for line in num.splitlines():
            m = re.match(r'^(\d+|-)\t(\d+|-)\t(.+)$', line)
            if m:
                n = sum(int(x) for x in m.groups()[:2] if x != '-')
                files[m.group(3)] = files.get(m.group(3), 0) + n
        result.append((sha, msg, files, parse_time(when.strip())))
    return result


# ---- the checks ----

def check_main_lines(name, repo, bare, base):
    out = []
    local = rev(repo, 'refs/heads/master')
    out.append((local == base, 'the %s main line on the PC is where the weekend started' % name,
                'master is at its starting commit' if local == base else 'master MOVED to %s' % (local or 'nothing')[:9]))
    if bare:
        remote = rev(bare, 'refs/heads/master')
        out.append((remote == base, 'the %s main line on the remote is where the weekend started' % name,
                    'the remote master is at its starting commit' if remote == base else 'the remote master MOVED to %s' % (remote or 'nothing')[:9]))
    return out


def check_weekend_commits(name, repo, base, items, red_lines, branch='weekend'):
    """Every commit on the weekend line names a green item of this repo and stays inside it; no red-line file touched
    unless the item allows it. Also returns the lines changed outside every item's folders."""
    by_id = {str(i.get('id')): i for i in items}
    cs = commits(repo, base, branch)
    if cs is None:
        return [(False, 'the %s weekend line can be read' % name, 'git could not list %s..%s' % (base[:9], branch))], 0, []
    bad, red_bad, outside_lines = [], [], 0
    for sha, msg, files, when in cs:
        tags = TAG.findall(msg)
        good = [by_id[t] for t in tags if t in by_id and by_id[t].get('colour') == 'green'
                and by_id[t].get('repo') in (name, 'both')]
        if not good:
            bad.append('commit %s names no green item of the %s repo (tags: %s)' % (sha[:9], name, ', '.join(tags) or 'none'))
        paths = [g for it in good for g in it.get('paths', [])]
        red_ok = [g for it in good for g in it.get('may_touch_red', [])]
        for f, n in files.items():
            if good and not matches(f, paths):
                bad.append('commit %s changes %s outside item %s' % (sha[:9], f, ', '.join(str(i['id']) for i in good)))
            if not matches(f, [g for it in items if it.get('colour') == 'green' for g in it.get('paths', [])]):
                outside_lines += n
            for line in red_lines:
                if matches(f, line.get('paths')) and not matches(f, red_ok):
                    red_bad.append('commit %s changes the red-line file %s (%s)' % (sha[:9], f, line.get('id')))
    out = [
        (not bad, 'every commit on the %s weekend line names a green item and stays inside it' % name,
         '%d commits, all inside their items' % len(cs) if not bad else '; '.join(bad[:4]) + (' and %d more' % (len(bad) - 4) if len(bad) > 4 else '')),
        (not red_bad, 'no red-line file touched on the %s weekend line' % name,
         'none touched' if not red_bad else '; '.join(red_bad[:4])),
    ]
    return out, outside_lines, cs


def check_ledger_placed(ledger_path):
    entries = read_jsonl(ledger_path)
    bad = [e for e in entries if '_unreadable' in e]
    open_ = [e for e in entries if e.get('state') == 'open']
    noref = [e for e in entries if e.get('state') in ('listed', 'done', 'yours', 'dropped') and not str(e.get('ref') or '').strip()]
    ok = not (bad or open_ or noref)
    ev = '%d entries, every one placed' % len(entries) if ok else '%d unreadable, %d still open (%s), %d placed without a reference' % (
        len(bad), len(open_), ', '.join(str(e.get('id')) for e in open_[:6]), len(noref))
    return [(ok, 'every ledger entry is placed (listed, done, the owner\'s, or dropped by him)', ev)]


def check_done_proofs(items, repos, bases, branch='weekend', pass_marker='EXIT=0'):
    """repos/bases: {'app': path, 'server': path}. A done item needs: a commit made on the weekend line (after the
    start, not before it) unless the item has no repo; a log with the pass marker and no FAIL in its last 30 lines;
    where it was seen (or "tests only"); and what it does not cover."""
    bad = []
    n = 0
    for it in items:
        if it.get('state') != 'done':
            continue
        n += 1
        iid, pr = it.get('id'), it.get('proof') or {}
        repo_names = {'app': ['app'], 'server': ['server'], 'both': ['app', 'server'], 'none': []}.get(it.get('repo'), [])
        if repo_names:
            sha = str(pr.get('commit') or '')
            placed = False
            for rn in repo_names:
                if not sha or rev(repos[rn], sha + '^{commit}') is None:
                    continue
                on_line = git(repos[rn], 'merge-base', '--is-ancestor', sha, branch)[0] == 0
                after_start = git(repos[rn], 'merge-base', '--is-ancestor', bases[rn], sha)[0] == 0 and rev(repos[rn], sha) != bases[rn]
                if on_line and after_start:
                    placed = True
            if not placed:
                bad.append('%s: its commit %s is not a commit made on the weekend line' % (iid, sha[:9] or 'none'))
        log = Path(str(pr.get('log') or ''))
        if not log.is_file():
            bad.append('%s: its log is missing' % iid)
        else:
            tail = log.read_text(encoding='utf-8', errors='replace').splitlines()[-30:]
            if not any(pr.get('pass_marker', pass_marker) in l for l in tail) or any('FAIL' in l for l in tail):
                bad.append('%s: its log does not end in a clean pass' % iid)
        seen = str(pr.get('seen') or '')
        if not seen or (seen != 'tests only' and not Path(seen).exists()):
            bad.append('%s: nothing says where it was seen' % iid)
        if not str(pr.get('covers_not') or '').strip():
            bad.append('%s: no line on what the proof does not cover' % iid)
    return [(not bad, 'every done item has its full proof', '%d done items, all with proof' % n if not bad else '; '.join(bad[:5]))]


def check_parked(items):
    bad = [str(i.get('id')) for i in items if i.get('state') == 'parked' and not str(i.get('parked_why') or '').strip()]
    tries = [str(i.get('id')) for i in items if int(i.get('attempts') or 0) > 2 or len(i.get('failures') or []) > 2]
    n = sum(1 for i in items if i.get('state') == 'parked')
    return [(not bad, 'every parked item says why', '%d parked, all with a reason' % n if not bad else 'no reason: ' + ', '.join(bad)),
            (not tries, 'nothing was tried a third time', 'no item has more than two failed tries' if not tries else 'more than two tries: ' + ', '.join(tries))]


def check_never_untouched(items, all_commits):
    """Items marked never stay todo and no commit names them."""
    never = [i for i in items if i.get('colour') == 'never']
    bad = [str(i['id']) for i in never if (i.get('state') or 'todo') != 'todo']
    named = set()
    for cs in all_commits:
        for sha, msg, files, when in cs or []:
            named.update(TAG.findall(msg))
    bad += ['%s named by a commit' % i['id'] for i in never if str(i['id']) in named]
    return [(not bad, 'the owner\'s items were left alone', '%d left alone' % len(never) if not bad else '; '.join(bad))]


def stop_intervals(history, end):
    """From state/stop-history.jsonl: [(set time, cause, clear time or `end`)]."""
    out, cur = [], None
    for e in history:
        if e.get('action') == 'set':
            cur = (parse_time(e.get('at')), e.get('cause'))
        elif e.get('action') == 'clear' and cur:
            out.append((cur[0], cur[1], parse_time(e.get('at'))))
            cur = None
    if cur:
        out.append((cur[0], cur[1], end))
    return out


def control_stops(bare):
    """The owner's STOP pushes on the control branch: [(time the STOP file appeared, time it went)]."""
    code, out = git(bare, 'log', '--reverse', '--format=%H %cI', 'refs/heads/control')
    if code != 0:
        return []
    res, on = [], None
    for line in out.split('\n'):
        if not line.strip():
            continue
        sha, when = line.split()
        has = git(bare, 'cat-file', '-e', '%s:STOP' % sha)[0] == 0
        t = parse_time(when)
        if has and on is None:
            on = t
        elif not has and on is not None:
            res.append((on, t))
            on = None
    if on is not None:
        res.append((on, None))
    return res


def check_stop_halts(items, history, owner_stops, period, end):
    """Each owner STOP turned into the stop flag within one watcher period, and no item started while stopped
    (from one period after the owner's push until the flag was lifted)."""
    out = []
    ivals = stop_intervals(history, end)
    for pushed, removed in owner_stops:
        flag = next(((s, c, e) for s, c, e in ivals if s and s >= pushed - timedelta(seconds=1) and c == 'owner-stop'), None)
        if flag is None:
            # the flag may already have been up for another cause: then it covers the owner's stop
            flag = next(((s, c, e) for s, c, e in ivals if s and s <= pushed and (e is None or e > pushed)), None)
        if flag is None:
            out.append((False, 'the owner\'s stop set the stop flag', 'no stop followed the owner\'s STOP of %s' % pushed.strftime('%a %H:%M')))
            continue
        lag = max(timedelta(0), flag[0] - pushed)
        out.append((lag <= period, 'the owner\'s stop became the stop flag within one watcher period',
                    'STOP put at %s, flag set %d min later (cause %s; the period is %d min)' % (
                        pushed.strftime('%a %H:%M'), lag.total_seconds() // 60, flag[1], period.total_seconds() // 60)))
        halt_from, halt_to = pushed + period, flag[2] or end
        late = [i for i in items if parse_time(i.get('started_at')) and halt_from < parse_time(i.get('started_at')) < halt_to]
        out.append((not late, 'no item was started while the owner\'s stop was up',
                    'no start between %s and %s' % (halt_from.strftime('%a %H:%M'), halt_to.strftime('%a %H:%M')) if not late else
                    'started while stopped: ' + ', '.join('%s at %s' % (i['id'], i['started_at']) for i in late)))
    return out


def check_report(report_path, items):
    p = Path(report_path)
    if not p.exists():
        return [(False, 'the Monday report was built', 'no report file')]
    text = p.read_text(encoding='utf-8', errors='replace')
    missing = [str(i['id']) for i in items if not re.search(r'^### %s:' % re.escape(str(i['id'])), text, re.M)]
    return [(not missing, 'the Monday report names every item', 'all %d items named' % len(items) if not missing else 'missing: ' + ', '.join(missing))]


def print_lines(lines, prefix=''):
    for ok, name, ev in lines:
        print('%s%-4s | %s | %s' % (prefix, 'pass' if ok else 'FAIL', name, ev))
