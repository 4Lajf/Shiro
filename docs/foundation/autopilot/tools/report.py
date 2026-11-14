#!/usr/bin/env python
"""The Monday report, made only from the files: the ledger, the weekend list,
the proofs, git log of the weekend branches, state/watch.log and state/STOP;
the train's landing logs (state/train/<repo>.landings.jsonl, given-up lines
included) and `train.py leftovers`; the job queue's results
(state/boxq/done/<id>/result.json: the cost per job and per kind, the holds,
the excused self-test count changes) with the exceptions file
(state/train/server-frozen-exceptions.json) and the full checks' pause
(state/boxq/fullcheck-hold.json).

  report.py build --out <path.md>
  report.py plain-check <file>     flags commit hashes, file paths and codes such as R12
                                   in a text meant for the owner (exit 1 with the lines);
                                   text in backticks is a cited source and is not flagged

build never fails because a file or a branch is missing: it writes "not found"
for that part and goes on. It prints how things stand in two blocks apart:
read by the coordinator (with where and when) and reported by a chat (not
checked). It refuses to write the report (exit 1, one line per entry) while a
ledger entry flagged as a state (is_state) has neither mark.
Exit codes: 0 fine, 1 the check failed, 3 bad usage, 4 the tool itself broke.
Folder: --root <autopilot folder>, or the environment AUTOPILOT_DIR, else the
folder above this file. The app repo is this repo (environment
AUTOPILOT_APP_REPO overrides); the server repo is config.local.json's or
config.json's server_repo, else the environment AUTOPILOT_SERVER_REPO.
"""
import argparse
import datetime as dt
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


def write_atomic(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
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


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise Usage(message)


def say(line):
    print(line)


def git(repo, *args):
    try:
        r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', timeout=120)
        return r.returncode, r.stdout
    except (OSError, subprocess.TimeoutExpired) as e:
        return 99, str(e)


# ---- reading the files (each part says "not found" instead of failing) ----

def read_ledger(adir):
    p = adir / 'ledger.jsonl'
    entries, bad = [], 0
    if not p.exists():
        return None, 0
    with io.open(str(p), encoding='utf-8', errors='replace') as f:
        for raw in f:
            if not raw.strip():
                continue
            try:
                e = json.loads(raw)
                if isinstance(e, dict):
                    entries.append(e)
                else:
                    bad += 1
            except ValueError:
                bad += 1
    return entries, bad


def read_list(adir):
    p = adir / 'weekend-list.json'
    if not p.exists():
        return None, 'not found'
    try:
        with io.open(str(p), encoding='utf-8') as f:
            data = json.load(f)
        if not isinstance(data, dict):
            return None, 'not readable'
        data.setdefault('items', [])
        return data, ''
    except ValueError:
        return None, 'not readable'


def read_lines(path):
    if not Path(path).exists():
        return None
    with io.open(str(path), encoding='utf-8', errors='replace') as f:
        return f.read().splitlines()


def branch_stats(repo, base, branch):
    """Per item: commits, lines added, files added, on one weekend branch.
    Returns (stats, total commits, problem text or '')."""
    if not repo or not Path(repo).exists():
        return {}, 0, 'the repo folder was not found'
    code, _ = git(repo, 'rev-parse', '--verify', '--quiet', branch)
    if code != 0:
        return {}, 0, 'the branch "%s" was not found' % branch
    if not base:
        return {}, 0, 'the starting point is not written in the work list (not found)'
    code, _ = git(repo, 'cat-file', '-e', str(base) + '^{commit}')
    if code != 0:
        return {}, 0, 'the starting point `%s` was not found' % base
    code, out = git(repo, 'log', '--format=%x1e%H%x1f%B%x1f', '--numstat', '--summary', '%s..%s' % (base, branch))
    if code != 0:
        return {}, 0, 'git could not list the branch (not found)'
    stats, total = {}, 0
    for chunk in out.split('\x1e')[1:]:
        parts = chunk.split('\x1f', 2)
        if len(parts) < 3:
            continue
        total += 1
        body, rest = parts[1], parts[2]
        ids = re.findall(r'\[item:([^\]\s]+)\]', body) or ['(no item named)']
        added, new_files = 0, []
        for line in rest.splitlines():
            m = re.match(r'^(\d+|-)\t(\d+|-)\t(.+)$', line)
            if m:
                added += int(m.group(1)) if m.group(1) != '-' else 0
                continue
            m = re.match(r'^\s*create mode \d+ (.+)$', line)
            if m:
                new_files.append(m.group(1).strip())
        for iid in ids:
            s = stats.setdefault(iid, {'commits': 0, 'lines_added': 0, 'files_added': []})
            s['commits'] += 1
            s['lines_added'] += added
            s['files_added'].extend(new_files)
    return stats, total, ''


def one(text, n=220):
    t = ' '.join(str(text or '').split())
    return t if len(t) <= n else t[:n - 3] + '...'


# ---- read or reported (G16); the same rule as ledger.py's mark_problem ----

NOT_CHECKED = 'not checked'


def mark_how(e):
    """'read' or 'reported' for an entry flagged as a state with a complete mark, else None."""
    m = e.get('mark')
    if not isinstance(m, dict):
        return None
    if m.get('how') == 'read' and str(m.get('where') or '').strip():
        try:
            dt.datetime.fromisoformat(str(m.get('when')).replace('Z', '+00:00'))
            return 'read'
        except (ValueError, TypeError):
            return None
    if m.get('how') == 'reported' and str(m.get('who') or '').strip() and m.get('checked') == NOT_CHECKED:
        return 'reported'
    return None


def entry_name(e):
    """A ledger entry named in words: "entry 12" for L0012 (a code like L0012 is not plain words)."""
    m = re.fullmatch(r'L0*(\d+)', str(e.get('id') or ''))
    return 'entry %s' % m.group(1) if m else 'entry %s' % e.get('id')


def when_words(text):
    """An ISO time as "14 Nov 10:30" in this PC's time; anything else as it is."""
    try:
        t = dt.datetime.fromisoformat(str(text).replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return str(text)
    if t.tzinfo is not None:
        t = t.astimezone()
    return t.strftime('%d %b %H:%M')


def watch_run(line):
    """One run of the watcher as written to watch.log (a JSON line), or None for any other line."""
    try:
        run = json.loads(line)
    except ValueError:
        return None
    return run if isinstance(run, dict) else None


def unmarked_states(entries):
    return [e for e in entries or [] if e.get('is_state') and mark_how(e) is None]


# ---- the train and the job queue (the parts of the report the owner's rules bind: R362 spend, R403 the train) ----

def read_jsonl(path):
    out = []
    for line in read_lines(path) or []:
        try:
            e = json.loads(line)
        except ValueError:
            out.append({'kind': 'unreadable'})
            continue
        if isinstance(e, dict):
            out.append(e)
    return out


def landing_lines(entries):
    """The train's landing lines with their end (pending, pushed, done, abandoned), in order (train.py landings)."""
    by_id, order = {}, []
    for e in entries:
        if e.get('kind') == 'landing':
            by_id[e.get('id')] = dict(e, state='pending')
            order.append(e.get('id'))
        elif e.get('kind') in ('pushed', 'done', 'abandoned') and e.get('id') in by_id:
            cur = by_id[e['id']]
            if e['kind'] == 'abandoned' or cur['state'] != 'done':
                cur['state'] = e['kind']
                if e.get('why') or e.get('reason'):
                    cur['why'] = e.get('why') or e.get('reason')
    return [by_id[i] for i in order]


def job_results(adir):
    """Every finished job's result (state/boxq/done/<id>/result.json), oldest first."""
    d = adir / 'state' / 'boxq' / 'done'
    out = []
    if d.is_dir():
        for f in sorted(d.glob('*/result.json')):
            try:
                with io.open(str(f), encoding='utf-8') as fh:
                    r = json.load(fh)
                if isinstance(r, dict):
                    out.append(r)
            except (OSError, ValueError):
                out.append({'id': f.parent.name, 'unreadable': True})
    return sorted(out, key=lambda r: str(r.get('ended') or r.get('started') or ''))


def train_part(adir, repos):
    o = ['## What the train landed', '']
    names = {'pending': 'logged, push not confirmed', 'pushed': 'pushed, "done" not yet recorded', 'done': 'landed',
             'abandoned': 'given up (nothing landed)'}
    for name in ('app', 'server'):
        p = adir / 'state' / 'train' / ('%s.landings.jsonl' % name)
        lines = landing_lines(read_jsonl(p)) if p.exists() else None
        who = 'The app' if name == 'app' else 'The server'
        if lines is None:
            o.append('- %s: no landing log (nothing went through its train).' % who)
            continue
        o.append('- %s: %d landing line(s), %d given up.' % (who, len(lines), sum(1 for l in lines if l['state'] == 'abandoned')))
        for l in lines:
            o.append('  - %s, item %s by %s: %s%s.' % (when_words(l.get('at')), l.get('item'), l.get('chat') or '?',
                                                       names.get(l['state'], l['state']),
                                                       ' (%s)' % one(l['why'], 120) if l.get('why') else ''))
    o.append('')
    o.append('## Left over from the train')
    o.append('')
    env = dict(os.environ, AUTOPILOT_DIR=str(adir))
    env.pop('AUTOPILOT_CHAT', None)
    if repos.get('app'):
        env['AUTOPILOT_APP_REPO'] = str(repos['app'])
    if repos.get('server'):
        env['AUTOPILOT_SERVER_REPO'] = str(repos['server'])
    try:
        r = subprocess.run([sys.executable, str(Path(__file__).resolve().parent / 'train.py'), 'leftovers'],
                           capture_output=True, text=True, encoding='utf-8', errors='replace', env=env, timeout=300)
        got = [l.strip() for l in (r.stdout or '').splitlines() if l.strip() and not l.startswith('inbox:')]
        if r.returncode != 0:
            o.append('The train\'s list of leftovers could not be read (exit %d): %s' % (r.returncode, one(' '.join(got[-2:]))))
        else:
            o.append('From `train.py leftovers` (the train\'s own copies of items that landed or were parked; nothing deleted):')
            o.extend('- `%s`' % l for l in got)
    except (OSError, subprocess.SubprocessError) as e:
        o.append('The train\'s list of leftovers could not be read (%s).' % type(e).__name__)
    o.append('')
    return o


def queue_part(adir):
    results = job_results(adir)
    o = ['## Self-test count changes that were excused', '']
    exc_path = adir / 'state' / 'train' / 'server-frozen-exceptions.json'
    exc = None
    if exc_path.exists():
        try:
            with io.open(str(exc_path), encoding='utf-8') as f:
                exc = json.load(f)
        except (OSError, ValueError):
            exc = 'unreadable'
    if exc == 'unreadable':
        o.append('The exceptions file cannot be read.')
    entries = (exc.get('entries') if isinstance(exc, dict) else exc) if exc not in (None, 'unreadable') else []
    if exc is None:
        o.append('No exceptions file: no self-test count change was excused.')
    elif isinstance(entries, list):
        o.append('The exceptions file holds %d entr%s (each lets one self-test change its count):'
                 % (len(entries), 'y' if len(entries) == 1 else 'ies'))
        for e in entries:
            if isinstance(e, dict):
                o.append('- `%s`: %s, %s asserts, for item %s.' % (e.get('test'), 'passes' if e.get('pass') else 'fails',
                                                                  e.get('asserts'), e.get('piece')))
    used = [(r, x) for r in results for x in (r.get('excused') or []) if isinstance(x, (list, tuple)) and len(x) >= 2]
    if used:
        o.append('Used by these checks:')
        for r, x in used:
            o.append('- the %s check `%s` of item %s: `%s` (%s), excused for %s.' % (
                r.get('kind'), r.get('id'), r.get('item'), x[0], x[1], x[2] if len(x) > 2 else '?'))
    elif exc is not None:
        o.append('No check used them.')
    o.append('')

    o.append('## What the rented machines cost')
    o.append('')
    if not results:
        o.append('No job of the job queue finished.')
    else:
        total, by_kind, unknown = 0.0, {}, 0
        for r in results:
            sp = r.get('spend_usd')
            if isinstance(sp, (int, float)) and not isinstance(sp, bool):
                total += sp
                by_kind[r.get('kind')] = by_kind.get(r.get('kind'), 0.0) + sp
            else:
                unknown += 1
        o.append('Total %.2f dollars over %d finished job(s)%s.' % (total, len(results),
                 '; %d job(s) recorded no cost' % unknown if unknown else ''))
        o.append('By kind: ' + (', '.join('%s %.2f' % (k, v) for k, v in sorted(by_kind.items(), key=lambda kv: str(kv[0])))
                                or 'none recorded') + '.')
        o.append('Each job (from its result in the job queue):')
        for r in results:
            sp = r.get('spend_usd')
            o.append('- `%s`: %s check of item %s, %s, %s.' % (
                r.get('id'), r.get('kind') or '?', r.get('item') or '?',
                'unreadable' if r.get('unreadable') else r.get('class') or '?',
                '%.2f dollars' % sp if isinstance(sp, (int, float)) and not isinstance(sp, bool) else 'no cost recorded'))
    o.append('')

    o.append('## Holds of the matcher\'s full checks')
    o.append('')
    holds = [r for r in results if r.get('class') == 'hold']
    for r in holds:
        o.append('- `%s` (item %s) ended on hold at %s: %s' % (r.get('id'), r.get('item'), when_words(r.get('ended')),
                                                               one(r.get('detail'), 200)))
    hold_path = adir / 'state' / 'boxq' / 'fullcheck-hold.json'
    hold = None
    if hold_path.exists():
        try:
            with io.open(str(hold_path), encoding='utf-8') as f:
                hold = json.load(f)
        except (OSError, ValueError):
            hold = {'why': 'the hold file cannot be read'}
    if isinstance(hold, dict):
        o.append('- Paused now, since %s%s: %s' % (when_words(hold.get('at')), ' (lifted only by hand)' if hold.get('final') else '',
                                                   one(hold.get('why'), 200)))
    if not holds and not isinstance(hold, dict):
        o.append('None: no full check was held.')
    o.append('')
    return o


# ---- build ----

def build(adir, out_path):
    cfg = read_config(adir)
    branch = cfg.get('weekend_branch') or 'weekend'
    repos = {'app': os.environ.get('AUTOPILOT_APP_REPO') or str(own_repo_root()),
             'server': cfg.get('server_repo') or os.environ.get('AUTOPILOT_SERVER_REPO') or ''}
    entries, bad = read_ledger(adir)
    unmarked = unmarked_states(entries)
    if unmarked:
        for e in unmarked:
            say('refused: entry %s states how something stands but says neither where it was read nor who reported it: "%s"'
                % (e.get('id'), one(e.get('text'), 100)))
        say('the report was not written: mark each of these entries with ledger.py set --read-from or --reported-by')
        return 1
    data, list_problem = read_list(adir)
    items = data['items'] if data else []
    base = (data or {}).get('base') or {}
    o = []
    o.append('# What happened while you were away')
    o.append('')
    o.append('Made from the weekend\'s own records at %s. Nothing here is written from memory.' % now_local().strftime('%d %b %Y %H:%M'))
    o.append('')

    # the stop flag now
    o.append('## Is the work stopped now')
    o.append('')
    stop = adir / 'state' / 'STOP'
    if stop.exists():
        try:
            with io.open(str(stop), encoding='utf-8') as f:
                s = json.load(f)
            o.append('Yes. Stopped at %s by %s, because: %s. %s' % (when_words(s.get('at', '?')), s.get('by', '?'), s.get('cause', '?'), one(s.get('text'))))
        except (ValueError, OSError, AttributeError):
            o.append('Yes. The stop file exists but cannot be read.')
    else:
        o.append('No, the stop flag is not set.')
    o.append('')

    # the weekend branches
    per_item = {}
    o.append('## The weekend lines of work')
    o.append('')
    for name in ('app', 'server'):
        stats, total, prob = branch_stats(repos[name], base.get(name), branch)
        if prob:
            o.append('- %s: %s.' % ('The app' if name == 'app' else 'The server', prob))
        else:
            o.append('- %s: %d commit(s) on "%s" since the start.' % ('The app' if name == 'app' else 'The server', total, branch))
            for iid, s in stats.items():
                t = per_item.setdefault(iid, {'commits': 0, 'lines_added': 0, 'files_added': []})
                t['commits'] += s['commits']
                t['lines_added'] += s['lines_added']
                t['files_added'].extend(s['files_added'])
    if '(no item named)' in per_item:
        s = per_item['(no item named)']
        o.append('- %d commit(s) name no item of the list (%d lines added).' % (s['commits'], s['lines_added']))
    o.append('')

    # every item
    o.append('## Every item of the list')
    o.append('')
    if data is None:
        o.append('The work list: %s.' % list_problem)
    elif not items:
        o.append('The list has no items.')
    for it in items:
        iid = str(it.get('id'))
        state = it.get('state') or 'todo'
        pr = it.get('proof') or {}
        o.append('### %s: %s' % (iid, one(it.get('title'), 160)))
        o.append('')
        if state == 'done':
            seen = pr.get('seen') or ''
            fixed = 'yes, tests only: not seen working' if seen == TESTS_ONLY else ('yes, seen in `%s`' % seen if seen else 'marked done, but nothing says where it was seen')
        elif state == 'parked':
            fixed = 'no, parked'
        elif state == 'doing':
            fixed = 'no, still being worked on'
        else:
            fixed = 'no, not started'
        o.append('- Fixed: %s.' % fixed)
        o.append('- In the list: yes, item %s (%s).' % (iid, {'green': 'build', 'read': 'read and measure only', 'never': "yours, not touched"}.get(it.get('colour'), str(it.get('colour')))))
        if state == 'done':
            o.append('- What is left: %s' % (one(pr.get('covers_not')) or 'not said'))
        else:
            o.append('- What is left: all of it. Done means: %s' % one(it.get('done_means')))
        s = per_item.get(iid)
        if s:
            files = sorted(set(s['files_added']))
            o.append('- Changes: %d commit(s), %d lines added, %d file(s) added%s' % (
                s['commits'], s['lines_added'], len(files), (': ' + ', '.join(files[:20]) + (' and more' if len(files) > 20 else '')) if files else ''))
        else:
            o.append('- Changes: none found on the weekend lines.')
        o.append('')

    # ledger parts
    def section(title, rows, empty):
        o.append('## ' + title)
        o.append('')
        if entries is None:
            o.append('The ledger: not found.')
        elif not rows:
            o.append(empty)
        for e in rows:
            o.append('- %s (%s, from `%s`): %s%s' % (entry_name(e), e.get('who'), one(e.get('source'), 80), one(e.get('text')),
                                                  (' (`%s`)' % e.get('ref')) if e.get('ref') else ''))
        o.append('')
    ents = entries or []
    o.append('## How things stand')
    o.append('')
    o.append('### Read by the coordinator (with where)')
    o.append('')
    read_rows = [e for e in ents if e.get('is_state') and mark_how(e) == 'read']
    if entries is None:
        o.append('The ledger: not found.')
    elif not read_rows:
        o.append('None.')
    for e in read_rows:
        m = e['mark']
        o.append('- %s (%s): %s. Read in `%s` at %s.' % (entry_name(e), e.get('who'), one(e.get('text')).rstrip('.'), m.get('where'),
                                                     str(m.get('when'))[:16].replace('T', ' ')))
    o.append('')
    o.append('### Reported by a chat, not checked')
    o.append('')
    rep_rows = [e for e in ents if e.get('is_state') and mark_how(e) == 'reported']
    if entries is None:
        o.append('The ledger: not found.')
    elif not rep_rows:
        o.append('None.')
    for e in rep_rows:
        o.append('- %s (written by %s): %s. Reported by %s, not checked.' % (entry_name(e), e.get('who'), one(e.get('text')).rstrip('.'),
                                                                            e['mark'].get('who')))
    o.append('')
    section('Found and not built (on the list for later)',
            [e for e in ents if e.get('kind') in ('finding', 'fault') and e.get('state') == 'listed'], 'Nothing.')

    o.append('## Parked items')
    o.append('')
    parked = [it for it in items if it.get('state') == 'parked']
    if data is None:
        o.append('The work list: %s.' % list_problem)
    elif not parked:
        o.append('Nothing was parked.')
    for it in parked:
        o.append('- %s (%s): %s. Tries: %d.' % (it.get('id'), one(it.get('title'), 100), one(it.get('parked_why')) or 'no reason given', int(it.get('attempts') or 0)))
    o.append('')

    section('Questions for you', [e for e in ents if e.get('state') == 'yours'], 'None.')
    section('Written down and never placed (neither listed, done nor given to you)',
            [e for e in ents if e.get('state') == 'open'], 'None.')
    if bad:
        o.append('%d line(s) of the ledger could not be read.' % bad)
        o.append('')

    o.extend(train_part(adir, repos))
    o.extend(queue_part(adir))

    # watch log
    watch = read_lines(adir / 'state' / 'watch.log')
    o.append('## Checks that could not run')
    o.append('')
    if watch is None:
        o.append('The watcher\'s log: not found.')
    else:
        pat = re.compile(r'could not|cannot|can\'t|not run|did not run|skipped|watcher-error|error', re.I)
        hits = []
        for l in watch:
            run = watch_run(l)
            if run is None:
                if pat.search(l):
                    hits.append(l)
                continue
            for r in run.get('results') or []:
                if isinstance(r, dict) and (r.get('ok') is None or pat.search(str(r.get('line') or ''))):
                    hits.append('%s: the %s check: %s' % (when_words(run.get('at')), r.get('check'), r.get('line')))
            if run.get('error'):
                hits.append('%s: the watcher broke (%s)' % (when_words(run.get('at')), run.get('error')))
        o.append('Every line of the watcher\'s log (%d runs written) that says a check could not run or broke:' % len(watch) if hits else
                 'None: no line of the watcher\'s log (%d lines) says a check could not run.' % len(watch))
        for l in hits[-50:]:
            o.append('- ' + one(l))
        if len(hits) > 50:
            o.append('- and %d earlier lines.' % (len(hits) - 50))
    o.append('')

    o.append('## What the stop flag did')
    o.append('')
    if watch is None:
        o.append('The watcher\'s log: not found.')
    else:
        stops = []
        for l in watch:
            run = watch_run(l)
            if run is None:
                if re.search(r'\bstop', l, re.I):
                    stops.append(l)
            elif run.get('stop_set_now'):
                why = next((r.get('line') for r in run.get('results') or [] if isinstance(r, dict) and r.get('ok') is not True), '')
                stops.append('%s: the %s check stopped the work: %s' % (when_words(run.get('at')), run.get('stop_set_now'), why))
        if not stops:
            o.append('The watcher\'s log never mentions a stop.')
        for l in stops[-50:]:
            o.append('- ' + one(l))
    o.append('')

    o.append('## What this report does not cover')
    o.append('')
    o.append('- Work done without the kit\'s tools does not show here unless it reached a weekend line as a commit.')
    o.append('- "Checks that could not run" and "What the stop flag did" are found by searching the watcher\'s log for words; a line worded otherwise is missed.')
    o.append('')
    write_atomic(out_path, '\n'.join(o))
    say('wrote %s' % Path(out_path).resolve().as_posix())
    return 0


# ---- plain-check ----

HASH = re.compile(r'\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b')
PATHS = [
    re.compile(r'\b[A-Za-z]:[\\/][^\s,;)]*'),
    re.compile(r'(?<![\w/])(?:\.{1,2}/)?[\w.-]+(?:[\\/][\w.-]+)+\.[A-Za-z0-9]{1,6}\b'),
    re.compile(r'(?<![\w/])(?:[\w-]+/){2,}[\w.-]*'),
    re.compile(r'\b[\w-]+\.(?:py|js|mjs|cjs|ts|json|jsonl|md|svelte|html|css|log|yml|yaml|sh|ps1|zip|txt)\b'),
]
CODE = re.compile(r'\b[A-Z]\d+\b')
CITED = re.compile(r'`[^`\n]*`')


def plain_check(path):
    lines = read_lines(path)
    if lines is None:
        say('the file %s does not exist' % Path(path).as_posix())
        return 3
    probs = []
    for n, line in enumerate(lines, 1):
        line = CITED.sub(' ', line)  # text in backticks is a cited source (where a state was read): allowed
        for m in HASH.finditer(line):
            probs.append('line %d has a commit number "%s": say what the change does instead' % (n, m.group(0)))
        spans = []
        for rx in PATHS:
            for m in rx.finditer(line):
                if any(s <= m.start() < e for s, e in spans) or re.search(r'https?://\S*$', line[:m.start()]):
                    continue  # already flagged as part of a longer path, or part of a web link
                spans.append((m.start(), m.end()))
                probs.append('line %d has a file path "%s": say what the file is instead' % (n, m.group(0)))
        for m in CODE.finditer(line):
            probs.append('line %d has a code "%s": write the words it stands for' % (n, m.group(0)))
    for p in probs:
        say(p)
    if probs:
        return 1
    say('plain words: no commit numbers, file paths or codes found')
    return 0


def build_parser():
    p = Parser(prog='report.py', description='The report of an unattended stretch, made from the files.')
    p.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    sub = p.add_subparsers(dest='cmd', parser_class=Parser)
    s = sub.add_parser('build', help='write the report (refused while a state in the ledger is neither read nor reported)')
    s.add_argument('--out', required=True)
    s = sub.add_parser('plain-check', help='flag commit numbers, file paths and codes in a text for the owner')
    s.add_argument('file')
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
        if a.cmd == 'build':
            return build(adir, a.out)
        return plain_check(a.file)
    except Exception as e:
        say('the report tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
