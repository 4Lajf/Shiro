"""A state on the state page names where it was read (the owner's "yes" of 13 Nov 2026, R380: exact checks on files).

usage:
  python statecheck.py [--staged] [--all-lines] [path ...]

Which lines it reads: only the lines a change ADDS
  - to docs/05 - Rules & State/Current State.md (from `git diff -U0 HEAD`, or `--cached` with --staged);
  - to any file .local/*/parked/*.md or .local/*/*/parked/*.md of the app repo (not deeper: see parked_files). Those files are not in git, so the tool keeps the lines it
    has already accepted in the kit's state folder (state/statecheck-parked.json); a line not there is a line the change
    adds. The first run ever records every parked note as it is and checks nothing in them (it says so). A note that
    fails is not recorded until it passes, so a failing line keeps failing until it is fixed.
  - to any path given (whole, when git does not know it or with --all-lines).

What it refuses: an added bullet (a line starting with "- ", "* " or "1. ") that has none of
  - a source in backticks: a path, a command, a commit, an address (`D:/x/y.md`, `git branch -a`, `f4bed580`,
    `https://...`);
  - a clock time of reading: "read 17:39", "checked at 18:35", "at 17:38:44", "seen 13 Nov 05:57", "as of 12:50";
  - the words "reported" and "not checked" (told by someone else, not checked);
  and whose section does not carry one either: a bullet under a heading, or under the first plain line after a
heading, that names a source or a time of reading ("### Not seen working (known on 2026-11-13 at 10:05)", "Read 13 Nov
12:50 with `git branch -a` and `git worktree list` in both.") inherits it.
Exit 0: every added bullet names where it was read. Exit 1: one line per bullet that does not. Exit 2: git or a file
could not be read.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import timecheck as tc  # noqa: E402

APP = Path(os.environ.get('AUTOPILOT_APP_REPO') or TOOLS.parents[3])
STATE_PAGE = 'docs/05 - Rules & State/Current State.md'

RE_BULLET = re.compile(r'^\s*[-*+]\s+\S')
RE_HEADING = re.compile(r'^\s*#{1,6}\s')
RE_TICK = re.compile(r'`([^`]+)`')
RE_SHA = re.compile(r'^[0-9a-f]{7,40}$')
RE_TIME = r'\d{1,2}:\d{2}(?::\d{2})?'
RE_READ_AT = re.compile(
    r'\b(read|reads|checked|seen|measured|counted|looked|verified|at|as of|known on)\b'
    r'[^.;|]{0,30}?(?<![\d:])' + RE_TIME + r'(?!\d|:\d)', re.I)
# Where it was read, in words: "read in the code", "read on the live server", "checked on the settings page".
RE_READ_WHERE = re.compile(r'\b(read|checked|seen|counted|measured|looked)\s+(in|on|from|with|at)\s+(the|its|his|this|a)\s+\w+',
                           re.I)
RE_REPORTED = re.compile(r'\breported\b', re.I)
RE_NOT_CHECKED = re.compile(r'\bnot checked\b', re.I)
# Loosened after the table test on the real lines of 13 Nov (see the tests): a commit written without backticks
# ("pin 638ff2cf"), and a time to the second ("started 14:41:07", "(14:42:38)"), which is copied from a record.
RE_BARE_SHA = re.compile(r'\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b')
RE_SECONDS = re.compile(r'(?<![\d:])\d{1,2}:\d{2}:\d{2}(?!\d)')
# A bullet that asks or plans states nothing: a question, or one that starts "Whether", "How to", "Next", "To do".
RE_NOT_A_STATE = re.compile(r'\?|^\s*[-*+]\s+(\*\*)?(whether|how to|next|to do|todo|question|ask)\b', re.I)


def autopilot_dir():
    return Path(os.environ.get('AUTOPILOT_DIR') or TOOLS.parent)


def is_source(span):
    s = span.strip()
    if len(s) < 3:
        return False
    if RE_SHA.match(s):
        return True
    return any(c in s for c in '/\\:') or ' ' in s or bool(re.search(r'\.[A-Za-z0-9]{1,5}$', s))


def has_mark(text):
    """Why the text counts as read or reported, or '' when it carries no mark."""
    for span in RE_TICK.findall(text):
        if is_source(span):
            return 'source'
    if RE_READ_AT.search(RE_TICK.sub(' ', text)):
        return 'time'
    if RE_READ_WHERE.search(text):
        return 'where'
    if RE_BARE_SHA.search(text):
        return 'commit'
    if RE_SECONDS.search(RE_TICK.sub(' ', text)):
        return 'time to the second'
    if RE_REPORTED.search(text) and RE_NOT_CHECKED.search(text):
        return 'reported'
    return ''


def indent(line):
    return len(line) - len(line.lstrip(' \t'))


def section_marks(all_lines):
    """For each line number (1-based) whether what it stands under carries a mark: its section (the heading, or the
    first plain line under it), or a less indented bullet above it (a sub-bullet inherits its parent's source)."""
    marked, current, intro_open = {}, False, False
    parents = []                                   # [(indent, marked)] of the bullets above, outermost first
    for n, line in enumerate(all_lines, 1):
        inherited = current
        if RE_HEADING.match(line):
            current, intro_open, parents = bool(has_mark(line)), True, []
            inherited = current
        elif RE_BULLET.match(line):
            intro_open = False
            ind = indent(line)
            parents = [p for p in parents if p[0] < ind]
            inherited = current or any(m for _, m in parents)
            parents.append((ind, bool(has_mark(line)) or inherited))
        elif line.strip():
            if intro_open:
                current = current or bool(has_mark(line))
                intro_open = False
                inherited = current
            if indent(line) == 0:
                parents = []
        marked[n] = inherited
    return marked


def check_lines(name, added, all_lines=None):
    """Problems (one line each) for the added bullets of one file. added: [(line number, text)]."""
    sec = section_marks(all_lines) if all_lines is not None else {}
    problems = []
    for n, text in added:
        if not RE_BULLET.match(text) or RE_NOT_A_STATE.search(text):
            continue
        if has_mark(text) or sec.get(n):
            continue
        shown = ' '.join(text.split())
        if len(shown) > 90:
            shown = shown[:87] + '...'
        problems.append('%s:%d: this state names no source, no time it was read, and is not marked "reported, not '
                        'checked": %s' % (name, n, shown))
    return problems


def read_lines(path):
    with open(path, encoding='utf-8', errors='replace') as f:
        return [l.rstrip('\r\n') for l in f]


def line_key(text):
    return hashlib.sha1(' '.join(text.split()).encode('utf-8')).hexdigest()[:16]


def parked_files(repo):
    """.local/<folder>/parked/*.md and .local/<folder>/<folder>/parked/*.md. Not deeper: a walk of the whole .local
    (gigabytes of recorded data) took 95 s on 13 Nov; these two levels take about 0.3 s."""
    base = Path(repo) / '.local'
    if not base.is_dir():
        return []
    found = list(base.glob('*/parked/*.md')) + list(base.glob('*/*/parked/*.md'))
    return sorted(p for p in found if p.is_file())


def check_parked(repo, record_file):
    """Problems for the lines added to parked notes since they were last accepted. Updates the record for each note
    that passes. Returns (problems, note line or '')."""
    files = parked_files(repo)
    try:
        record = json.loads(record_file.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        record = None
    first = record is None
    record = record or {}
    problems, changed = [], False
    for f in files:
        name = tc.rel(f, repo)
        lines = read_lines(f)
        keys = [line_key(l) for l in lines]
        known = set(record.get(name, [])) if not first else set(keys)
        if name not in record and not first:
            known = set()
        added = [(i, l) for i, (l, k) in enumerate(zip(lines, keys), 1) if k not in known and l.strip()]
        p = check_lines(name, added, lines)
        problems += p
        if not p and record.get(name) != sorted(set(keys)):
            record[name] = sorted(set(keys))
            changed = True
    note = ''
    if first:
        note = ('state check: first run: %d parked note(s) recorded as they are; lines added to them from now on are '
                'checked.' % len(files))
    if changed or first:
        try:
            record_file.parent.mkdir(parents=True, exist_ok=True)
            record_file.write_text(json.dumps(record, indent=1, sort_keys=True) + '\n', encoding='utf-8')
        except OSError:
            pass
    return problems, note


def run(paths=(), staged=False, all_lines=False, repo=None, parked=True):
    repo = Path(repo or APP)
    problems, notes, read = [], [], 0
    page = repo / STATE_PAGE
    targets = list(paths) if paths else ([STATE_PAGE] if page.is_file() else [])
    for p in targets:
        f = Path(p) if Path(p).is_absolute() else repo / p
        name = tc.rel(f, repo)
        if not f.is_file():
            continue
        lines = read_lines(f)
        if not all_lines and tc.tracked(name, repo):
            added = tc.added_lines(name, staged, repo)
        else:
            added = list(enumerate(lines, 1))
        read += 1
        problems += check_lines(name, added, lines)
    if parked and not staged:
        p, note = check_parked(repo, autopilot_dir() / 'state' / 'statecheck-parked.json')
        problems += p
        if note:
            notes.append(note)
    return problems, notes, read


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    staged = '--staged' in argv
    all_lines = '--all-lines' in argv
    no_parked = '--no-parked' in argv
    paths = [a for a in argv if not a.startswith('--')]
    try:
        problems, notes, read = run(paths, staged, all_lines, parked=not no_parked)
    except (RuntimeError, OSError) as e:
        print('state check could not read the changes: %s' % e)
        return 2
    for n in notes:
        print(n)
    for p in problems:
        print('state check: ' + p)
    if problems:
        print('state check: %d added state line(s) say neither where they were read nor that they are only reported: add '
              'the source in backticks, the time you read it ("read 17:39"), or "reported by <who>, not checked".'
              % len(problems))
        return 1
    print('state check: every added state line names where it was read.')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001
        print('state check broke: %s: %s' % (type(e).__name__, e))
        sys.exit(2)
