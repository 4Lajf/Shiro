"""No time ahead of the clock in a foundation page (the owner's "yes" of 13 Nov 2026, R380: exact checks on files).

usage:
  python timecheck.py [--staged] [--all-lines] [path ...]

Which lines it reads: only the lines a change ADDS. With no path: every .md under docs/05 - Rules & State/ that differs from
HEAD in the app repo (staged or not), plus new .md files there that git does not know yet. A path given is read the
same way when git knows it; a file git does not know (a note under .local/, say) is read whole. --staged reads only
what is staged (the pre-commit hook uses it). --all-lines reads the given files whole (for a look at old pages).

What it refuses: a moment written as past ("since 13 Nov 16:10", "read 16:57", "(owner 2026-11-13 about 16:30)",
"Settled on 13 Nov, about 16:30") that carries today's or a later date and is later than the clock plus 2 minutes.
A sentence must carry one of the past words below; a sentence with a plan word ("will", "starts", "resets", "until",
"next" ...) is left alone, so planned moments ("at 04:04 the nightly run starts", "resets on 20 Nov at 09:00") pass.
A "since", "read", "checked", "started" ... right before the moment makes it past whatever else the sentence says.
A date without a time passes. A time with no date in its line passes (the rule cannot tell which day it means); a
time written alone in a line that carries today's date counts on today, but only up to 3 hours ahead (a bare 23:28
in a morning line is the night before). A moment on a later day needs that strong past word right before it.
Text inside `backticks` is left alone (commands, paths).
Replayed over every line added in historical foundation logs on 12 and 13 Nov, each at its own commit's time: 36 moments
refused, all on 13 Nov; the ones read by hand were all real (a past moment written ahead of its commit).

Exit 0: no such moment. Exit 1: one line per moment (file:line, the moment, by how many minutes it is ahead).
Exit 2: git or a file could not be read. "Now" is the kit's clock (clock.py; AUTOPILOT_NOW overrides it).
"""
from __future__ import annotations

import datetime as dt
import os
import re
import subprocess
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import clock  # noqa: E402

APP = Path(os.environ.get('AUTOPILOT_APP_REPO') or TOOLS.parents[3])
FOUNDATION = 'docs/05 - Rules & State/'
SLACK_MIN = 2

MONTHS = {m: i + 1 for i, m in enumerate(
    ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'])}
MON = r'(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?'
RE_ISO = re.compile(r'\b(20\d\d)-(\d\d)-(\d\d)\b', re.I)
RE_DMY = re.compile(r'\b(\d{1,2})\s+' + MON + r'(?:\s+(20\d\d))?(?![a-z])', re.I)
RE_MDY = re.compile(r'\b' + MON + r'\s+(\d{1,2})(?![\d:])(?:,?\s+(20\d\d))?', re.I)
RE_TIME = re.compile(r'(?<![\d:.,])([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?!\d|:\d)')
RE_TICKS = re.compile(r'`[^`]*`')
# A sentence ends at . ! ? ; followed by a space, at a table bar, at a middle dot and at a dash that sets a quote apart.
RE_SENT = re.compile(r'(?<=[.!?;])\s+|\s\|\s|\s·\s|\s—\s|^\|\s*|\s*\|$')

# Past words, from the lines of 13 Nov that had to be corrected (historical rules/state git log after 16:00:
# "in work since 13 Nov 16:10", "R367 to R369 at about 16:30" in "holds your answers", "## 9. Settled on 13 Nov,
# about 16:30", "(owner 2026-11-13 about 16:30)", "read 16:57 after the push", "is live since 17:38:44") plus the plain
# words a page uses for something that has happened.
PAST_WORDS = {
    'since', 'read', 'checked', 'seen', 'saw', 'said', 'wrote', 'written', 'answered', 'answers', 'replied', 'asked',
    'settled', 'decided', 'approved', 'corrected', 'deployed', 'pushed', 'merged', 'committed', 'passed', 'failed',
    'ran', 'finished', 'ended', 'started', 'stopped', 'launched', 'relaunched', 'restarted', 'built', 'made', 'found',
    'done', 'cleared', 'removed', 'deleted', 'sent', 'received', 'gave', 'given', 'took', 'lost', 'landed', 'published',
    'measured', 'counted', 'confirmed', 'was', 'were', 'had', 'became', 'went', 'came', 'got', 'pressed', 'cut',
    'killed', 'healthy', 'taken', 'kept', 'moved', 'packed', 'placed', 'fixed', 'closed', 'opened', 'typed',
}
RE_OWNER = re.compile(r'\(owner\b|\bowner,?\s+20\d\d-\d\d-\d\d', re.I)
# Plan words: a sentence with one of these speaks of a moment to come, and is left alone.
PLAN_WORDS = {
    'will', 'would', 'shall', 'plan', 'plans', 'planned', 'scheduled', 'schedule', 'starts', 'begins', 'resets',
    'reset', 'next', 'until', 'till', 'due', 'expected', 'expect', 'eta', 'tomorrow', 'tonight', 'going', 'runs',
    'every', 'deadline', 'waits', 'being',
}
RE_WORD = re.compile(r"[a-z][a-z'-]*", re.I)
# Words that make a moment past whatever else the sentence says, when they stand just before it ("since 13 Nov 16:10",
# "read 16:57", "checked at 18:35", "live since 17:38:44").
RE_STRONG = re.compile(r'\b(since|read|checked|seen|looked at|started|finished|deployed|pushed|corrected|settled|'
                       r'answered|stopped)\b[\s,]*(on|at|about|around|from)?[\s,]*(about|around)?[\s,]*$', re.I)
RE_BREAK = re.compile(r'[.;!?|·—()]')
RE_AFTER = re.compile(r'\s*(on|,)?\s*', re.I)
ATTACH_CHARS = 25
LEAD_CHARS = 30
TIME_ONLY_MAX_MIN = 180


def now():
    return clock.now()


def _dates(text, today):
    """[(start, end, date)] of every written date in text."""
    out = []
    for m in RE_ISO.finditer(text):
        try:
            out.append((m.start(), m.end(), dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))))
        except ValueError:
            pass
    for m in RE_DMY.finditer(text):
        try:
            y = int(m.group(3)) if m.group(3) else today.year
            out.append((m.start(), m.end(), dt.date(y, MONTHS[m.group(2).lower()[:3]], int(m.group(1)))))
        except ValueError:
            pass
    for m in RE_MDY.finditer(text):
        try:
            y = int(m.group(3)) if m.group(3) else today.year
            out.append((m.start(), m.end(), dt.date(y, MONTHS[m.group(1).lower()[:3]], int(m.group(2)))))
        except ValueError:
            pass
    return sorted(out)


def _sentence(text, pos):
    start, end = 0, len(text)
    for m in RE_SENT.finditer(text):
        if m.end() <= pos:
            start = m.end()
        elif m.start() >= pos:
            end = m.start()
            break
    return text[start:end]


def _cues(sentence):
    words = {w.lower().strip("'-") for w in RE_WORD.findall(sentence)}
    plan = bool(words & PLAN_WORDS)
    past = bool(words & PAST_WORDS) or bool(RE_OWNER.search(sentence))
    return past, plan


def _attached_date(text, dates, m):
    """The date written with this time: just before it ("13 Nov 16:10", "13 Nov, about 16:30", "2026-11-13 at 10:05",
    "13 Nov, 06:45 to 06:55") or just after it ("05:24 on 14 Nov"). (start, end, date) or None."""
    for ds, de, day in reversed(dates):
        if de <= m.start():
            gap = text[de:m.start()]
            if len(gap) <= ATTACH_CHARS and not RE_BREAK.search(gap):
                return ds, de, day
            break
    for ds, de, day in dates:
        if ds >= m.end():
            if RE_AFTER.fullmatch(text[m.end():ds]):
                return ds, de, day
            break
    return None


def scan_line(line, at):
    """The moments in one line that are stated as past and are later than `at` plus the slack: [(moment text, minutes)].

    A time written with a date counts on that date. A time written alone counts on today only when its line carries
    today's date, and only when it is at most TIME_ONLY_MAX_MIN ahead (a bare 23:28 in a line of the next morning
    is the night before, not a time ahead). A moment on a later day than today needs a strong past word right before
    it ("since", "read", "checked" ...): a later day is nearly always a plan."""
    today = at.date()
    text = RE_TICKS.sub(lambda mm: ' ' * len(mm.group(0)), line)
    dates = _dates(text, today)
    if not dates or max(d for _, _, d in dates) < today:
        return []
    line_has_today = any(d == today for _, _, d in dates)
    hits = []
    limit = at + dt.timedelta(minutes=SLACK_MIN)
    for m in RE_TIME.finditer(text):
        att = _attached_date(text, dates, m)
        if att:
            ds, de, day = att
        elif line_has_today:
            ds, de, day = None, None, today
        else:
            continue
        if day < today:
            continue
        lead = text[max(0, min(m.start(), ds if ds is not None else m.start()) - LEAD_CHARS):
                    min(m.start(), ds if ds is not None else m.start())]
        strong = bool(RE_STRONG.search(lead))
        if day > today and not strong:
            continue
        if not strong:
            past, plan = _cues(_sentence(text, m.start()))
            if not past or plan:
                continue
        moment = dt.datetime(day.year, day.month, day.day, int(m.group(1)), int(m.group(2)), int(m.group(3) or 0),
                             tzinfo=at.tzinfo)
        if moment <= limit:
            continue
        ahead = int((moment - at).total_seconds() // 60)
        if att is None and ahead > TIME_ONLY_MAX_MIN:
            continue
        if att is not None and de <= m.start():
            shown = text[ds:m.end()]
        elif att is not None:
            shown = text[m.start():de]
        else:
            shown = m.group(0)
        hits.append((' '.join(shown.split()), ahead))
    return hits


def git(*args, repo=None):
    r = subprocess.run(['git', '-C', str(repo or APP)] + list(args), capture_output=True)
    if r.returncode != 0:
        raise RuntimeError('git %s failed: %s' % (' '.join(args[:2]), r.stderr.decode('utf-8', 'replace').strip()[:200]))
    return r.stdout.decode('utf-8', 'replace')


# The tag the registry's rebuild of 13 Nov 2026 evening put at the end of each item line ("[was part 3a: broken today]").
RE_OLD_PART_TAG = re.compile(r' \[was part \d+[a-z]?: [^\]]+\]$')


def added_lines(path, staged=False, repo=None):
    """[(line number, text)] that the change adds to path: from git diff -U0 (never old lines). A line the change only
    moves (its text is among the lines it removes), or only gives its old-part tag, is not new writing and is left out."""
    args = ['diff', '-U0', '--no-color', '--no-ext-diff'] + (['--cached'] if staged else ['HEAD']) + ['--', str(path)]
    out = git(*args, repo=repo)
    lines, n, removed = [], 0, set()
    for raw in out.splitlines():
        if raw.startswith('@@'):
            m = re.match(r'@@ -\S+ \+(\d+)(?:,\d+)? @@', raw)
            n = int(m.group(1)) if m else 0
        elif raw.startswith('+') and not raw.startswith('+++'):
            lines.append((n, raw[1:].rstrip('\r')))
            n += 1
        elif raw.startswith('-') and not raw.startswith('---'):
            removed.add(raw[1:].rstrip('\r'))
    return [(n, t) for n, t in lines if t not in removed and RE_OLD_PART_TAG.sub('', t) not in removed]


def whole_file(path):
    with open(path, encoding='utf-8', errors='replace') as f:
        return [(i, l.rstrip('\r\n')) for i, l in enumerate(f, 1)]


def tracked(path, repo=None):
    r = subprocess.run(['git', '-C', str(repo or APP), 'ls-files', '--error-unmatch', '--', str(path)], capture_output=True)
    return r.returncode == 0


def changed_pages(staged=False, repo=None, prefix=FOUNDATION):
    """The .md files under docs/05 - Rules & State/ that differ from HEAD (or are staged), plus new ones git does not know."""
    if staged:
        names = git('diff', '--cached', '--name-only', '--diff-filter=ACMR', '--', prefix, repo=repo).splitlines()
    else:
        names = git('diff', 'HEAD', '--name-only', '--diff-filter=ACMR', '--', prefix, repo=repo).splitlines()
        names += git('ls-files', '--others', '--exclude-standard', '--', prefix, repo=repo).splitlines()
    return sorted({n for n in names if n.endswith('.md')})


def rel(path, repo=None):
    try:
        return Path(path).resolve().relative_to(Path(repo or APP).resolve()).as_posix()
    except ValueError:
        return Path(path).as_posix()


def collect(paths, staged=False, all_lines=False, repo=None):
    """[(shown name, [(line number, text)])] for the default pages plus the paths given."""
    repo = repo or APP
    out = []
    for name in changed_pages(staged, repo):
        f = Path(repo) / name
        if staged or tracked(name, repo):
            out.append((name, added_lines(name, staged, repo)))
        elif f.is_file():
            out.append((name, whole_file(f)))
    seen = {n for n, _ in out}
    for p in paths:
        f = Path(p) if Path(p).is_absolute() else Path(repo) / p
        name = rel(f, repo)
        if name in seen:
            continue
        seen.add(name)
        if not all_lines and tracked(f, repo):
            out.append((name, added_lines(f, staged, repo)))
        else:
            out.append((name, whole_file(f)))
    return out


def check(files, at=None):
    at = at or now()
    problems = []
    for name, lines in files:
        for n, text in lines:
            for moment, ahead in scan_line(text, at):
                problems.append('%s:%d: "%s" is later than the clock by %d min' % (name, n, moment, ahead))
    return problems


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    staged = '--staged' in argv
    all_lines = '--all-lines' in argv
    paths = [a for a in argv if not a.startswith('--')]
    try:
        files = collect(paths, staged, all_lines)
    except (RuntimeError, OSError) as e:
        print('time check could not read the changes: %s' % e)
        return 2
    at = now()
    problems = check(files, at)
    for p in problems:
        print('time check: ' + p)
    if problems:
        print('time check: %d written time(s) are later than now (%s): read the clock and write the time it shows.'
              % (len(problems), at.strftime('%d %b %H:%M')))
        return 1
    print('time check: no written time is ahead of the clock (%d file(s) read).' % len(files))
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:  # noqa: BLE001
        print('time check broke: %s: %s' % (type(e).__name__, e))
        sys.exit(2)
