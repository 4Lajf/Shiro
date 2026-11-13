#!/usr/bin/env python
"""The weekend list and the registry of open work show the same tasks (the owner's order of 13 Nov 2026 evening:
"make the weekend file and registry quivalent and show me them both").

  registry_sync.py check [--root <autopilot folder>] [--registry <path of 04-open-work.md>]

One task is one item of weekend-list.json. Both files show the same tasks in the same three sections, in the list's
order: A "To build" (the list's green items), B "To build after your answer" (its parked items, colour "never"),
C "To read or measure" (its read items). The registry has a fourth section, D "Set-up before the weekend, not weekend
work": the registry numbers weekend-list.skipped.json holds as set-up; and a fifth, E "Found during the weekend,
waiting for your pick", where new work found on the way is written (no task names it; it is not built unasked).

How the registry is read: a section starts at a line "## A. To build: 77 tasks, 99 registry items" (D without the
tasks); a task at "### <list item id> · <title>"; an item's full text at a line "- **N.M Title** ..." (with the lines
under it); a pointer at "- (N.M: full text under <id> above; here only ...)". A name of the list that is not an item
number (such as "9a" or "2.seen-inbox") is shown by a line "- (<name>: ...)" under its task.

check exits 0 only when:
  - the list's items stand in section order, and an item's "section" (when written) fits its colour;
  - every list item has exactly one heading in the registry, in its own section, in the list's order;
  - every registry number an item names has its full text or a pointer under that item's heading, and its full text
    stands somewhere in the sections;
  - every item of the registry stands under a heading (or, for set-up, in section D), under a task that names it;
    no item number has its full text twice; section D holds exactly the set-up numbers;
  - the counts written in the registry's section headings and in its counts table, and in the page's head, agree with
    the counts of the files;
  - weekend-list.md is what worklist.py render writes now.
On a difference it prints one plain line per difference and exits 1. Exit 2: a file could not be read.
Folder: --root, or the environment AUTOPILOT_DIR, else the folder above this file; the registry is
<folder>/../04-open-work.md unless --registry names it.
"""
import argparse
import io
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import worklist  # noqa: E402

LETTERS = {'build': 'A', 'after-answer': 'B', 'read': 'C'}
SECTION_NAMES = {'A': 'To build', 'B': 'To build after your answer', 'C': 'To read or measure',
                 'D': 'Set-up before the weekend, not weekend work', 'E': 'Found during the weekend, waiting for your pick'}
NUMBER = re.compile(r'^\d+\.\d+[a-z]?$')
ITEM = re.compile(r'^- \*\*(\d+\.\d+[a-z]?) (?![(:,])')
POINTER = re.compile(r'^- \(([^\s:()]+): ')
SECTION_HEAD = re.compile(r'^## ([ABCDE])\. [^:]+: (?:(\d+) tasks?, )?(\d+) registry items?\s*$')
TASK_HEAD = re.compile(r'^### (\S+) · ')
TABLE_ROW = re.compile(r'^\| ([ABCDE])\. (?:To build|To read or measure|Set-up before the weekend|Found during the weekend)[^|]*\| *(\d+|-|–) *\| *(\d+) *\|')
PAGE_COUNT = re.compile(r'^- (To build|To build after your answer|To read or measure): (\d+)\.')


class Unreadable(Exception):
    pass


def read_text(path):
    try:
        with io.open(str(path), encoding='utf-8') as f:
            return f.read()
    except OSError as e:
        raise Unreadable('%s cannot be read (%s)' % (Path(path).as_posix(), e))


def read_json(path):
    try:
        return json.loads(read_text(path))
    except ValueError as e:
        raise Unreadable('%s is not readable JSON (%s)' % (Path(path).as_posix(), e))


def setup_numbers(adir):
    """The registry numbers the skipped file holds as set-up before the weekend (section D)."""
    p = adir / 'weekend-list.skipped.json'
    if not p.exists():
        return []
    sk = read_json(p).get('skipped') or {}
    return [k for k, v in sk.items() if str(v).strip().lower().startswith('set-up')]


def parse_registry(text):
    """Reads the sections, task headings, full item texts and pointers of the registry page."""
    r = {'sections': {}, 'tasks': [], 'full': [], 'pointers': [], 'stray': [], 'table': {}}
    letter, task = None, None
    for n, line in enumerate(text.split('\n'), 1):
        m = SECTION_HEAD.match(line)
        if m:
            letter, task = m.group(1), None
            r['sections'][letter] = {'tasks': int(m.group(2)) if m.group(2) else None, 'items': int(m.group(3)), 'line': n}
            continue
        if line.startswith('## ') or line.startswith('# '):
            letter, task = None, None
            continue
        m = TABLE_ROW.match(line)
        if m and letter is None:
            r['table'][m.group(1)] = (None if m.group(2) in ('-', '–') else int(m.group(2)), int(m.group(3)))
            continue
        m = TASK_HEAD.match(line)
        if m and letter is not None:
            task = m.group(1)
            r['tasks'].append((letter, task, n))
            continue
        m = ITEM.match(line)
        if m:
            if letter is None:
                r['stray'].append((m.group(1), n, 'outside the sections'))
            elif task is None and letter not in 'DE':
                r['stray'].append((m.group(1), n, 'in section %s under no task' % letter))
            else:
                r['full'].append((m.group(1), letter, task if letter not in 'DE' else None, n))
            continue
        m = POINTER.match(line)
        if m and letter is not None and task is not None:
            r['pointers'].append((m.group(1), letter, task, n))
    return r


def check_files(adir, registry_path, md_path=None):
    """Returns (problems, summary)."""
    data = worklist.load_list(adir) if (adir / 'weekend-list.json').exists() else None
    if data is None:
        raise Unreadable('the work list %s does not exist' % (adir / 'weekend-list.json').as_posix())
    items = data['items']
    reg = parse_registry(read_text(registry_path))
    setup = setup_numbers(adir)
    probs = []

    # the list itself: section order, section field
    order = {'build': 0, 'after-answer': 1, 'read': 2}
    last = -1
    for it in items:
        sec = worklist.section_of(it)
        if sec is None:
            probs.append('list item %s has the colour "%s", which belongs to no section' % (it.get('id'), it.get('colour')))
            continue
        if 'section' in it and it['section'] != sec:
            probs.append('list item %s says section "%s" but its colour puts it in "%s"' % (it.get('id'), it['section'], sec))
        if order[sec] < last:
            probs.append('the list is not in section order: item %s (%s) stands after an item of a later section'
                         % (it.get('id'), SECTION_NAMES[LETTERS[sec]].lower()))
        last = max(last, order[sec])

    # headings: one per list item, in its section, in the list's order
    want = {it.get('id'): LETTERS.get(worklist.section_of(it)) for it in items}
    heads = {}
    for letter, tid, n in reg['tasks']:
        heads.setdefault(tid, []).append((letter, n))
    for tid, where in heads.items():
        if len(where) > 1:
            probs.append('task %s has %d headings in the registry (lines %s)' % (tid, len(where), ', '.join(str(n) for _, n in where)))
        if tid not in want:
            probs.append('the registry has a heading for %s (line %d), which is not an item of the weekend list' % (tid, where[0][1]))
        elif want[tid] and where[0][0] != want[tid]:
            probs.append('task %s stands in section %s of the registry; the list puts it in %s (%s)'
                         % (tid, where[0][0], want[tid], SECTION_NAMES[want[tid]].lower()))
    for it in items:
        if it.get('id') not in heads and want.get(it.get('id')):
            probs.append('list item %s has no heading in the registry' % it.get('id'))
    for letter in 'ABC':
        list_seq = [it.get('id') for it in items if want.get(it.get('id')) == letter and it.get('id') in heads
                    and heads[it.get('id')][0][0] == letter]
        seen, reg_seq = set(), []
        for l2, tid, _ in reg['tasks']:
            if l2 == letter and want.get(tid) == letter and tid not in seen:
                seen.add(tid)
                reg_seq.append(tid)
        if list_seq != reg_seq:
            pos = next((i for i, (a, b) in enumerate(zip(reg_seq, list_seq)) if a != b), min(len(reg_seq), len(list_seq)))
            probs.append('section %s: the registry\'s order differs from the list\'s at place %d (%s in the registry, %s in the list)'
                         % (letter, pos + 1, reg_seq[pos] if pos < len(reg_seq) else 'nothing',
                            list_seq[pos] if pos < len(list_seq) else 'nothing'))

    # full texts and pointers
    full_at = {}
    for num, letter, task, n in reg['full']:
        full_at.setdefault(num, []).append((letter, task, n))
    for num, where in full_at.items():
        if len(where) > 1:
            probs.append('item %s has its full text %d times (lines %s)' % (num, len(where), ', '.join(str(n) for _, _, n in where)))
    for num, n, where in reg['stray']:
        probs.append('item %s stands %s (line %d)' % (num, where, n))
    names = {it.get('id'): [str(x) for x in it.get('registry') or []] for it in items}
    under = {}
    for num, letter, task, n in reg['full']:
        if task is not None:
            under.setdefault(task, set()).add(num)
            if task in names and num not in names[task]:
                probs.append('item %s stands under task %s (line %d), which does not name it' % (num, task, n))
    for ref, letter, task, n in reg['pointers']:
        under.setdefault(task, set()).add(ref)
        if task in names and ref not in names[task]:
            probs.append('a pointer to %s stands under task %s (line %d), which does not name it' % (ref, task, n))
    for it in items:
        tid = it.get('id')
        if tid not in heads:
            continue
        for ref in names[tid]:
            if ref not in under.get(tid, set()):
                probs.append('task %s names %s, but its heading in the registry holds neither its text nor a pointer to it' % (tid, ref))
            if NUMBER.match(ref) and ref not in full_at:
                probs.append('task %s names %s, whose full text stands nowhere in the registry' % (tid, ref))

    # section D: exactly the set-up numbers
    in_d = {num for num, letter, _, _ in reg['full'] if letter == 'D'}
    for num in setup:
        if num not in in_d:
            elsewhere = full_at.get(num)
            probs.append('item %s is set-up before the weekend (skipped file) but %s' % (
                num, 'stands in section %s' % elsewhere[0][0] if elsewhere else 'stands nowhere in section D'))
    for num in sorted(in_d - set(setup)):
        probs.append('item %s stands in section D but the skipped file does not hold it as set-up' % num)
    # section E (optional): work found during the weekend that is on no task yet; it waits for his pick
    named = {ref for refs in names.values() for ref in refs}
    for num, letter, _, n in reg['full']:
        if letter == 'E' and num in named:
            probs.append('item %s stands in section E (found during the weekend) but a task of the list names it (line %d)' % (num, n))

    # counts
    tasks_n = {LETTERS[k]: sum(1 for it in items if worklist.section_of(it) == k) for k in LETTERS}
    items_n = {letter: len({num for num, l2, _, _ in reg['full'] if l2 == letter}) for letter in 'ABCDE'}
    for letter in 'ABCDE':
        head = reg['sections'].get(letter)
        if head is None and letter == 'E':
            continue
        if head is None:
            probs.append('the registry has no heading for section %s (%s)' % (letter, SECTION_NAMES[letter]))
        else:
            if letter in tasks_n and head['tasks'] != tasks_n[letter]:
                probs.append('section %s\'s heading says %s tasks; the list has %d' % (letter, head['tasks'], tasks_n[letter]))
            if head['items'] != items_n[letter]:
                probs.append('section %s\'s heading says %d registry items; %d stand in it' % (letter, head['items'], items_n[letter]))
        row = reg['table'].get(letter)
        if row is None and letter == 'E':
            continue
        if row is None:
            probs.append('the registry\'s counts table has no row for section %s' % letter)
        else:
            if letter in tasks_n and row[0] != tasks_n[letter]:
                probs.append('the counts table says %s tasks for section %s; the list has %d' % (row[0], letter, tasks_n[letter]))
            if row[1] != items_n[letter]:
                probs.append('the counts table says %d registry items for section %s; %d stand in it' % (row[1], letter, items_n[letter]))

    # the page a person reads
    md_path = Path(md_path) if md_path else adir / 'weekend-list.md'
    if not md_path.exists():
        probs.append('%s does not exist: run worklist.py render' % md_path.as_posix())
    else:
        md = read_text(md_path)
        page = {}
        for line in md.split('\n'):
            m = PAGE_COUNT.match(line)
            if m and m.group(1) not in page:
                page[m.group(1)] = int(m.group(2))
        for key, letter in LETTERS.items():
            name = SECTION_NAMES[letter]
            if page.get(name) != tasks_n[letter]:
                probs.append('weekend-list.md\'s head says %s for "%s"; the list has %d' % (page.get(name, 'nothing'), name, tasks_n[letter]))
        fresh = worklist.render_text(data)
        if md.replace('\r\n', '\n') != fresh:
            a, b = md.replace('\r\n', '\n').split('\n'), fresh.split('\n')
            pos = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), min(len(a), len(b)))
            probs.append('weekend-list.md is not what worklist.py render writes now (first difference at line %d): run worklist.py render' % (pos + 1))

    summary = ('registry and weekend list agree: %d tasks (A to build %d, B to build after your answer %d, C to read or '
               'measure %d); %d registry items (A %d, B %d, C %d, D set-up %d, E found during the weekend %d)'
               % (len(items), tasks_n['A'], tasks_n['B'], tasks_n['C'], sum(items_n.values()),
                  items_n['A'], items_n['B'], items_n['C'], items_n['D'], items_n['E']))
    return probs, summary


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass
    p = argparse.ArgumentParser(prog='registry_sync.py', description='The weekend list and the registry show the same tasks.')
    p.add_argument('cmd', nargs='?', default='check', choices=['check'])
    p.add_argument('--root', help='the autopilot folder (default: AUTOPILOT_DIR or the folder above this tool)')
    p.add_argument('--registry', help='the registry page (default: 04-open-work.md beside the autopilot folder)')
    try:
        a = p.parse_args(argv)
    except SystemExit:
        return 3
    adir = worklist.autopilot_dir(a.root)
    registry = Path(a.registry) if a.registry else adir.parent / '04-open-work.md'
    try:
        probs, summary = check_files(adir, registry)
    except (Unreadable, worklist.Refused) as e:
        print('registry_sync: %s' % e)
        return 2
    for line in probs:
        print('registry_sync: ' + line)
    if probs:
        print('registry_sync: %d difference(s) between the registry and the weekend list' % len(probs))
        return 1
    print('registry_sync: ' + summary)
    return 0


if __name__ == '__main__':
    sys.exit(main())
