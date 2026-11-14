#!/usr/bin/env python
"""status: the facts chats keep stating from memory, read now, each line with where it was read and when.

usage:
  python -I docs/foundation/autopilot/tools/status.py [--queue <kit folder> ...] [--hours N] [--active-minutes N]

Quote its lines instead of a number or a state remembered from earlier in a chat. Each line ends in
[<source>, read HH:MM] (this PC's local time); the sources' full paths are listed at the end. It prints:
  - first, one line "start a fresh chat for <title>" for every chat still in use (its last record within
    --active-minutes, default 10: a chat waiting longer than that is not marked; the chat that runs this command
    has just written its record) that is older than 24 hours since its first record or was compacted 2 or more times;
  - the weekend tasks by kind and state, from autopilot/weekend-list.json (worklist.py's reader);
  - the open items of 04-open-work.md by section: tasks and registry items, counted in the page (registry_sync.py's
    reader), not taken from the counts written in its headings (a difference is shown);
  - the job queue: boxq.py's own status lines, read from its state folder in the kit folder (AUTOPILOT_DIR, else the
    folder above this tool) and in every --queue <kit folder> (a practice run keeps its queue in its own kit folder);
  - the rented machines: the pool's own record (the server repo's ledger.jsonl: machines created in the last 24 hours
    with no delete line), each with whether its job is in a queue read above. Whether they are alive at the provider
    needs its rate-limited API and is printed as "not read";
  - the local branches of both repos that are not on master, checked by content (git merge-tree --write-tree master
    <branch> gives master's own tree when the branch's content is on master), and those on master that still exist;
  - the chats of both repos whose last record is within --hours (default 48): age since the first record, time of the
    last record, times compacted (records with type "system" and subtype "compact_boundary"). A record is streamed in
    chunks (some are over 400 MB); the chats of worktree folders are not read.

It only reads: it writes no file, starts no machine, makes no network call, and puts nothing into any chat.
Exit codes: 0 every source was read; 1 a source could not be read (each one named in a "NOT READ" line at the end;
nothing is printed for it); 3 bad usage; 4 the tool itself broke.
Environment: AUTOPILOT_DIR (the kit folder), AUTOPILOT_APP_REPO, AUTOPILOT_SERVER_REPO, AUTOPILOT_NOW (the clock),
STATUS_CHATS_ROOT (the folder that holds the chats' record folders; default ~/.claude/projects).
"""
import argparse
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import boxq  # noqa: E402
import clock  # noqa: E402
import registry_sync  # noqa: E402
import worklist  # noqa: E402

AGE_FLAG_H = 24
COMPACT_FLAG = 2
COMPACT_PAT = b'"subtype":"compact_boundary"'
CHUNK = 16 * 1024 * 1024
JOB_TAG = re.compile(r'(?:^|-)(bq[0-9a-f]{10})(?:-|$)')


class NotRead(Exception):
    pass


# ---------------------------------------------------------------- times in plain words

def hhmm(t):
    return t.astimezone().strftime('%H:%M')


def when(t, today):
    t = t.astimezone()
    if t.date() == today.astimezone().date():
        return t.strftime('%H:%M')
    return '%d %s %s' % (t.day, t.strftime('%b'), t.strftime('%H:%M'))


def span(delta):
    m = max(0, int(delta.total_seconds() // 60))
    if m < 60:
        return '%d min' % m
    h, m = divmod(m, 60)
    if h < 48:
        return '%d h %d min' % (h, m)
    d, h = divmod(h, 24)
    return '%d days %d h' % (d, h)


def parse_ts(text):
    try:
        t = datetime.fromisoformat(str(text).replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return None
    return t if t.tzinfo else t.astimezone()


# ---------------------------------------------------------------- the report

class Report:
    def __init__(self):
        self.flags, self.lines, self.missing, self.sources = [], [], [], {}

    def source(self, short, full):
        self.sources.setdefault(short, str(full))
        return short

    def add(self, text, source, at, flag=False):
        (self.flags if flag else self.lines).append('%s  [%s, read %s]' % (text, source, hhmm(at)))

    def head(self, text):
        self.lines.append('')
        self.lines.append(text)

    def not_read(self, source, why):
        self.missing.append('NOT READ: %s (%s): %s' % (source, self.sources.get(source, ''), why))


def git(repo, *args, ok=(0,)):
    try:
        p = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True, encoding='utf-8',
                           errors='replace', timeout=60)
    except (OSError, subprocess.TimeoutExpired) as e:
        raise NotRead('git %s could not run (%s)' % (args[0], e))
    if p.returncode not in ok:
        raise NotRead('git %s exit %d: %s' % (' '.join(args[:2]), p.returncode, (p.stderr or p.stdout).strip()[:200]))
    return p.returncode, p.stdout


def main_checkout(repo):
    """The repo's main checkout (its chats' folder and branches are those of the main checkout)."""
    _, out = git(repo, 'rev-parse', '--path-format=absolute', '--git-common-dir')
    common = Path(out.strip())
    return common.parent if common.name == '.git' else common


# ---------------------------------------------------------------- weekend list and open work

def weekend_tasks(rep, adir):
    src = rep.source('weekend-list.json', adir / 'weekend-list.json')
    at = clock.now()
    try:
        data = worklist.load_list(adir)
    except worklist.Refused as e:
        return rep.not_read(src, str(e))
    items = data['items']
    rep.add('Weekend tasks: %d in all' % len(items), src, at)
    for colour in worklist.COLOURS:
        mine = [i for i in items if i.get('colour') == colour]
        states = {}
        for i in mine:
            states[i.get('state')] = states.get(i.get('state'), 0) + 1
        words = ', '.join('%s %d' % (s, n) for s, n in sorted(states.items(), key=lambda kv: str(kv[0])))
        letter = registry_sync.LETTERS.get(worklist.SECTION_OF_COLOUR.get(colour))
        name = registry_sync.SECTION_NAMES.get(letter, colour)
        rep.add('  %s (%s): %d%s' % (name, colour, len(mine), ': ' + words if words else ''), src, at)
    odd = [i for i in items if i.get('colour') not in worklist.COLOURS]
    if odd:
        rep.add('  of no known kind: %d (%s)' % (len(odd), ', '.join(str(i.get('id')) for i in odd)), src, at)


def open_work(rep, adir):
    path = (adir / '..' / '04-open-work.md').resolve()
    src = rep.source('04-open-work.md', path)
    at = clock.now()
    try:
        reg = registry_sync.parse_registry(registry_sync.read_text(path))
    except registry_sync.Unreadable as e:
        return rep.not_read(src, str(e))
    if not reg['sections']:
        return rep.not_read(src, 'no section heading like "## A. To build: N tasks, M registry items" in it')
    tasks, items = {}, {}
    for letter, _, _ in reg['tasks']:
        tasks[letter] = tasks.get(letter, 0) + 1
    for _, letter, _, _ in reg['full']:
        items[letter] = items.get(letter, 0) + 1
    rep.add('Open work: %d tasks, %d registry items (counted in the page)' % (sum(tasks.values()), sum(items.values())),
            src, at)
    for letter in sorted(reg['sections']):
        written = reg['sections'][letter]
        name = registry_sync.SECTION_NAMES.get(letter, '?')
        if written['tasks'] is None and not tasks.get(letter):
            line = '  %s. %s: %d registry items' % (letter, name, items.get(letter, 0))
        else:
            line = '  %s. %s: %d tasks, %d registry items' % (letter, name, tasks.get(letter, 0), items.get(letter, 0))
        if (written['tasks'] is not None and written['tasks'] != tasks.get(letter, 0)) or written['items'] != items.get(letter, 0):
            line += ' (its heading says %s%d registry items)' % (
                '%d tasks, ' % written['tasks'] if written['tasks'] is not None else '', written['items'])
        rep.add(line, src, at)


# ---------------------------------------------------------------- the job queue and the rented machines

def queue(rep, kit, label):
    """boxq's status lines for the queue of one kit folder; returns the job tags (bq<id10>) of its jobs."""
    base = kit / 'state' / 'boxq'
    src = rep.source(label, base)
    at = clock.now()
    if not base.exists():
        rep.add('Job queue %s: its state folder does not exist, so no job was ever queued from this kit folder' % label,
                src, at)
        return set()
    if not base.is_dir():
        rep.not_read(src, 'it is not a folder')
        return set()
    # A Queue without its __init__ (which creates the state folders), and boxq's readers pointed at this kit folder
    # (the stop flag, pool.env): this command writes nothing.
    q = boxq.Queue.__new__(boxq.Queue)
    q.out, q.adir, q.base, q.lines, q._live = None, kit, base, [], {}
    old = os.environ.get('AUTOPILOT_DIR')
    os.environ['AUTOPILOT_DIR'] = str(kit)
    try:
        snap = q.snapshot()
        lines = boxq.status_lines(snap, q)
        tags = {boxq.job_tag(j['id']) for where in ('in', 'running', 'done') for j in q.jobs(where) if j.get('id')}
    except Exception as e:  # noqa: BLE001
        rep.not_read(src, '%s: %s' % (type(e).__name__, e))
        return set()
    finally:
        if old is None:
            os.environ.pop('AUTOPILOT_DIR', None)
        else:
            os.environ['AUTOPILOT_DIR'] = old
    for line in lines:
        rep.add('Job queue %s: %s' % (label, line), src, at)
    accts = sorted({r.get('account') or 'the PC' for r in snap['running']})
    rep.add('Job queue %s: its running jobs use %s' % (label, ', '.join(accts) if accts else 'nothing (none runs)'),
            src, at)
    return tags


def pool_dir(server):
    cfg = boxq.read_config()
    if cfg.get('pool_dir'):
        return Path(cfg['pool_dir'])
    return Path(server) / 'data' / 'harness' / 'local' / 'daytona' / 'pool'


def machines(rep, server, today, tags):
    led = pool_dir(server) / 'ledger.jsonl'
    src = rep.source('pool record', led)
    at = clock.now()
    try:
        text = led.read_text(encoding='utf-8', errors='replace')
    except OSError as e:
        rep.not_read(src, str(e))
    else:
        opened = {}
        for line in text.splitlines():
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if not isinstance(e, dict) or not e.get('id'):
                continue
            if e.get('ev') == 'create':
                opened[e['id']] = e
            elif e.get('ev') == 'delete':
                opened.pop(e['id'], None)
        cut = (today - timedelta(hours=24)).timestamp()
        recent = [e for e in opened.values() if (e.get('t') or 0) >= cut]
        older = len(opened) - len(recent)
        rep.add('Rented machines: %d created in the last 24 h with no delete line in the pool\'s record' % len(recent),
                src, at)
        jobs = {}
        for e in recent:
            jobs.setdefault((str(e.get('account')), str(e.get('job'))), []).append(e)
        for (acct, job), es in sorted(jobs.items()):
            first = min(x.get('t') or 0 for x in es)
            m = JOB_TAG.search(job)
            if not m:
                whose = 'not started by a job queue'
            elif m.group(1) in tags:
                whose = 'a job of a queue read above'
            else:
                whose = 'a queue job whose queue folder was not read (give it with --queue <kit folder>)'
            rep.add('  %d on %s for %s, first created %s: %s' % (
                len(es), acct, job, when(datetime.fromtimestamp(first).astimezone(), today), whose), src, at)
        if older:
            rep.add('  and %d created more than 24 h ago with no delete line' % older, src, at)
    rep.add('Rented machines alive at the provider: not read (that needs the provider\'s rate-limited API)',
            'not asked', clock.now())


# ---------------------------------------------------------------- branches

def branches(rep, repo, name, today):
    src = rep.source('git merge-tree in the %s repo' % name, repo)
    at = clock.now()
    try:
        _, mtree = git(repo, 'rev-parse', 'master^{tree}')
        mtree = mtree.strip()
        _, refs = git(repo, 'for-each-ref', '--format=%(refname:short)%09%(committerdate:iso-strict)', 'refs/heads')
        _, wt = git(repo, 'worktree', 'list', '--porcelain')
        where, cur = {}, None
        for line in wt.splitlines():
            if line.startswith('worktree '):
                cur = line[9:]
            elif line.startswith('branch refs/heads/'):
                where[line[18:]] = cur
        off, on = [], []
        for line in refs.splitlines():
            b, _, date = line.partition('\t')
            if not b or b == 'master':
                continue
            rc, out = git(repo, 'merge-tree', '--write-tree', 'master', b, ok=(0, 1))
            tree = out.split('\n', 1)[0].strip()
            t = parse_ts(date)
            info = 'last commit %s, %s' % (when(t, today) if t else 'time not read',
                                           'worktree %s' % Path(where[b]).as_posix() if b in where else 'no worktree')
            if rc == 0 and tree == mtree:
                on.append((b, info))
            else:
                off.append((b, info + ('; its content conflicts with master' if rc == 1 else '')))
    except NotRead as e:
        return rep.not_read(src, str(e))
    rep.add('Branches of the %s repo not on master: %d' % (name, len(off)), src, at)
    for b, info in off:
        rep.add('  not on master: %s (%s)' % (b, info), src, at)
    for b, info in on:
        rep.add('  on master by content, the branch still exists: %s (%s)' % (b, info), src, at)


# ---------------------------------------------------------------- chats

def chat_folder(root, repo):
    """Claude Code's record folder for a checkout: every character that is not a letter or a digit becomes '-'."""
    return Path(root) / re.sub(r'[^A-Za-z0-9]', '-', str(Path(repo)))


def first_record(f):
    """(time of the first record that has one, title from the head)."""
    first, title = None, None
    for n, line in enumerate(f):
        if n > 5000 or (first is not None and n > 50):
            break
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if not isinstance(e, dict):
            continue
        if e.get('type') == 'custom-title' and e.get('customTitle'):
            title = e['customTitle']
        if first is None and e.get('timestamp'):
            first = parse_ts(e['timestamp'])
    return first, title


def tail_records(f, size):
    """(time of the last record that has one, the last title in the tail)."""
    for back in (1 << 20, 16 << 20, size):
        start = max(0, size - back)
        f.seek(start)
        lines = f.read().split(b'\n')
        if start:
            lines = lines[1:]
        last, title = None, None
        for line in reversed(lines):
            if not line.strip():
                continue
            try:
                e = json.loads(line)
            except ValueError:
                continue
            if not isinstance(e, dict):
                continue
            if last is None and e.get('timestamp'):
                last = parse_ts(e['timestamp'])
            if title is None and e.get('type') == 'custom-title' and e.get('customTitle'):
                title = e['customTitle']
            if last is not None and title is not None:
                break
        if last is not None:
            return last, title
        if start == 0:
            break
    return None, None


def compactions(f):
    """Records with type "system" and subtype "compact_boundary", streamed in chunks; the text of a message that
    only quotes those words is escaped in the record, so it does not match."""
    f.seek(0)
    n, carry = 0, b''
    while True:
        chunk = f.read(CHUNK)
        if chunk:
            buf = carry + chunk
            cut = buf.rfind(b'\n')
            if cut < 0:
                carry = buf
                continue
            buf, carry = buf[:cut], buf[cut + 1:]
        else:
            buf, carry = carry, b''
        i = buf.find(COMPACT_PAT)
        while i >= 0:
            s = buf.rfind(b'\n', 0, i) + 1
            e = buf.find(b'\n', i)
            e = len(buf) if e < 0 else e
            try:
                rec = json.loads(buf[s:e])
            except ValueError:
                rec = None
            if isinstance(rec, dict) and rec.get('type') == 'system' and rec.get('subtype') == 'compact_boundary':
                n += 1
            i = buf.find(COMPACT_PAT, e)
        if not chunk:
            return n


def chats(rep, root, repos, today, hours, active_minutes):
    cut = today - timedelta(hours=hours)
    for name, repo in repos:
        folder = chat_folder(root, repo)
        src = rep.source('chat folder of the %s repo' % name, folder)
        at = clock.now()
        if not folder.is_dir():
            rep.not_read(src, 'the folder does not exist')
            continue
        try:
            files = [p for p in folder.glob('*.jsonl') if p.is_file() and p.stat().st_mtime >= cut.timestamp()]
        except OSError as e:
            rep.not_read(src, str(e))
            continue
        rows = []
        for p in files:
            fsrc = rep.source('chat record %s' % p.stem[:8], p)
            try:
                size = p.stat().st_size
                with open(p, 'rb') as f:
                    first, title = first_record(f)
                    last, title2 = tail_records(f, size)
                    nc = compactions(f) if last is not None and last >= cut else 0
            except OSError as e:
                rep.not_read(fsrc, str(e))
                continue
            if first is None or last is None:
                rep.not_read(fsrc, 'no record with a time in it')
                continue
            if last >= cut:
                rows.append((last, first, title2 or title or '(no title)', p.stem, nc, size, fsrc))
            else:
                rep.sources.pop(fsrc, None)
        rows.sort(reverse=True)
        rep.add('Chats of the %s repo with a record in the last %g h: %d' % (name, hours, len(rows)), src, at)
        for last, first, title, sid, nc, size, fsrc in rows:
            age = today - first
            active = today - last <= timedelta(minutes=active_minutes)
            rep.add('  "%s": started %s, %s old, last record %s%s, compacted %d %s, %d MB' % (
                title, when(first, today), span(age), when(last, today), ' (in use)' if active else '',
                nc, 'time' if nc == 1 else 'times', size // (1 << 20)), fsrc, at)
            if active and (age > timedelta(hours=AGE_FLAG_H) or nc >= COMPACT_FLAG):
                why = []
                if age > timedelta(hours=AGE_FLAG_H):
                    why.append('%s old' % span(age))
                if nc >= COMPACT_FLAG:
                    why.append('compacted %d times' % nc)
                rep.add('start a fresh chat for "%s" (%s repo): %s' % (title, name, ', '.join(why)), fsrc, at, flag=True)


# ---------------------------------------------------------------- main

def build_parser():
    ap = argparse.ArgumentParser(prog='status.py', description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--queue', action='append', default=[], metavar='KIT_FOLDER',
                    help='also read the job queue of this kit folder (the folder that holds state/boxq)')
    ap.add_argument('--hours', type=float, default=48, help='chats whose last record is this recent (48)')
    ap.add_argument('--active-minutes', type=float, default=10,
                    help='a chat counts as in use when its last record is this recent, in minutes (10)')
    return ap


def run(argv=None):
    a = build_parser().parse_args(argv)
    t0 = clock.now()
    rep = Report()
    adir = boxq.autopilot_dir().resolve()
    app = Path(boxq.app_repo())
    try:
        app_main = main_checkout(app)
    except NotRead as e:
        rep.not_read(rep.source('app repo', app), str(e))
        app_main = app
    server = Path(os.environ.get('AUTOPILOT_SERVER_REPO') or boxq.read_config().get('server_repo')
                  or app_main.parent / 'anime-release-index')

    weekend_tasks(rep, adir)
    open_work(rep, adir)
    rep.head('What runs where')
    tags = queue(rep, adir, 'boxq state')
    for n, k in enumerate(a.queue, 1):
        tags |= queue(rep, Path(k).resolve(), 'boxq state %d' % n)
    machines(rep, server, t0, tags)
    rep.head('Branches')
    branches(rep, app_main, 'app', t0)
    branches(rep, server, 'server', t0)
    rep.head('Chats')
    root = Path(os.environ.get('STATUS_CHATS_ROOT') or Path.home() / '.claude' / 'projects')
    chats(rep, root, [('app', app_main), ('server', server)], t0, a.hours, a.active_minutes)

    print('Status read %s (this PC\'s time). Each line ends with where it was read and when.' % hhmm(t0))
    for line in rep.flags:
        print(line)
    if not rep.flags:
        print('No chat in use is older than %d h or compacted %d or more times.' % (AGE_FLAG_H, COMPACT_FLAG))
    print('')
    for line in rep.lines:
        print(line)
    print('')
    print('Sources:')
    for short, full in rep.sources.items():
        print('  %s: %s' % (short, Path(full).as_posix()))
    print('')
    for line in rep.missing:
        print(line)
    if rep.missing:
        print('%d source(s) could not be read; nothing is printed for them.' % len(rep.missing))
        return 1
    print('Every source was read.')
    return 0


def main(argv=None):
    try:
        sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    except (AttributeError, ValueError):
        pass
    try:
        return run(argv)
    except SystemExit as e:
        return 0 if e.code in (0, None) else 3


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001
        print('status broke: %s: %s' % (type(e).__name__, e))
        sys.exit(4)
