#!/usr/bin/env python
"""The Monday report, made only from the files: the ledger, the weekend list,
the proofs, git log of the weekend branches, state/watch.log and state/STOP.

  report.py build --out <path.md>
  report.py plain-check <file>     flags commit hashes, file paths and codes such as R12
                                   in a text meant for the owner (exit 1 with the lines)

build never fails because a file or a branch is missing: it writes "not found"
for that part and goes on.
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
        return {}, 0, 'the starting point %s was not found' % base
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


# ---- build ----

def build(adir, out_path):
    cfg = read_config(adir)
    branch = cfg.get('weekend_branch') or 'weekend'
    repos = {'app': os.environ.get('AUTOPILOT_APP_REPO') or str(own_repo_root()),
             'server': cfg.get('server_repo') or os.environ.get('AUTOPILOT_SERVER_REPO') or ''}
    entries, bad = read_ledger(adir)
    data, list_problem = read_list(adir)
    items = data['items'] if data else []
    base = (data or {}).get('base') or {}
    o = []
    o.append('# What happened while you were away')
    o.append('')
    o.append('Made by report.py from the files at %s. Nothing here is written from memory.' % now_local().strftime('%d %b %Y %H:%M'))
    o.append('')

    # the stop flag now
    o.append('## Is the work stopped now')
    o.append('')
    stop = adir / 'state' / 'STOP'
    if stop.exists():
        try:
            with io.open(str(stop), encoding='utf-8') as f:
                s = json.load(f)
            o.append('Yes. Stopped at %s by %s, because: %s. %s' % (s.get('at', '?'), s.get('by', '?'), s.get('cause', '?'), one(s.get('text'))))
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
            fixed = 'yes, tests only: not seen working' if seen == TESTS_ONLY else ('yes, seen in %s' % seen if seen else 'marked done, but nothing says where it was seen')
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
            o.append('- %s (%s, from %s): %s%s' % (e.get('id'), e.get('who'), one(e.get('source'), 80), one(e.get('text')),
                                                (' -> ' + str(e.get('ref'))) if e.get('ref') else ''))
        o.append('')
    ents = entries or []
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

    # watch log
    watch = read_lines(adir / 'state' / 'watch.log')
    o.append('## Checks that could not run')
    o.append('')
    if watch is None:
        o.append('The watcher\'s log: not found.')
    else:
        pat = re.compile(r'could not|cannot|can\'t|not run|did not run|skipped|watcher-error|error', re.I)
        hits = [l for l in watch if pat.search(l)]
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
        stops = [l for l in watch if re.search(r'\bstop', l, re.I)]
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


def plain_check(path):
    lines = read_lines(path)
    if lines is None:
        say('the file %s does not exist' % Path(path).as_posix())
        return 3
    probs = []
    for n, line in enumerate(lines, 1):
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
    s = sub.add_parser('build', help='write the report')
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
