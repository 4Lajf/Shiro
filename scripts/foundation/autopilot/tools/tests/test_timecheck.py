"""Tests for timecheck.py: the table is built from real lines of 13 Nov 2026 (git log -p of docs/foundation/ that day),
each read at its own commit's time, the moment the line was written at the latest. The git part runs on a temporary
repo, never on the real one."""
import datetime as dt
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import timecheck as tc  # noqa: E402

TZ = dt.timezone(dt.timedelta(hours=1))


def at(hhmmss, day=13):
    h, m, s = (int(x) for x in hhmmss.split(':'))
    return dt.datetime(2026, 11, day, h, m, s, tzinfo=TZ)


# (commit, its time, the real line as it was added, the moments it must refuse)
WRONG = [
    ('6422d5eb5', '16:01:08', '- **The guardrails are built today, not over the weekend.** — "your timings are always wrong '
     'so i bet we can finish it by today" (2026-11-13) · R360 · STATE: PROCESS (in work since 13 Nov 16:10)',
     ['13 Nov 16:10']),
    ('65df03ba3', '16:09:44', '## 9. Settled on 13 Nov, about 16:30: "they are good and stay" (R368). The six choices as '
     'you kept them', ['13 Nov, about 16:30']),
    ('a9c551e6b', '16:04:04', '| R367 | When the limit of the strongest model is reached, the work continues on Opus 5.5 — '
     '"if fable limit is reached continue on opus 5.5" (owner 2026-11-13 about 16:40). State then: PROCESS.',
     ['2026-11-13 about 16:40']),
    ('07db3dc1b', '16:16:56', '- Section 14 holds your **40** answers of 2026-11-13 (R333 to R352 at midday, R353 and '
     'R354 at about 13:45, R357 at 13:28, R355 at about 15:20, R356 at about 15:40, R358 to R366 at about 16:00 on the '
     'unattended weekend, R367 to R369 at about 16:30, R370 to R372 between 16:20 and 17:15).',
     ['16:30', '16:20', '17:15']),
    ('75ccd13aa', '07:05:22', '(2026-11-13) · R317 · STATE: NOT BUILT (in work: the name is not set in the server\'s '
     'settings at all, read on the settings page on 13 Nov 07:10, six server settings listed and this one not among them',
     ['13 Nov 07:10']),
]

# The same places after they were corrected (feccba0ad at 16:17:54), and lines that are right.
RIGHT = [
    ('feccba0ad', '16:17:54', '- Section 14 holds your **40** answers of 2026-11-13 (R333 to R352 at midday, R353 and '
     'R354 at about 13:45, R357 at 13:28, R355 at about 15:20, R356 at about 15:40, R358 to R366 between 15:45 and 15:56 '
     'on the unattended weekend, R367 at 16:04, R371 at 16:06, R368 and R369 at 16:09, R370 at 16:10, R372 at 16:14; '
     'these times are read from the chat\'s own record).'),
    ('feccba0ad', '16:17:54', '## 9. Settled on 13 Nov, 16:09: "they are good and stay" (R368). The six choices as you '
     'kept them'),
    ('f4e03bbae', '17:40:22', '- **Sixth deploy of 13 Nov, live since 17:38:44** (main line at `f4bed580`)'),
]

# Moments to come, and other things the rule leaves alone (now = the given time on 13 Nov).
PLANS = [
    ('03:00:00', '- 13 Nov: at 04:04 the nightly run starts on the version deployed yesterday.'),
    ('03:00:00', '- The rented-machine account resets on 20 Nov at 09:00; it was checked on 13 Nov.'),
    ('14:08:06', '- and, only after the server\'s daily air-date file is first written at about 05:24 on 14 Nov, JoJo '
     'Steel Ball Run 2nd & 3rd stage (read on 13 Nov).'),                                  # fd09d1171, a plan
    ('05:06:40', '- **3.11 (freezes): worse than recorded.** 10 since the start, 1.1 to 2.5 s each (23:40:05, 00:00:07, '
     '00:00:21). **Being measured (13 Nov 05:06 to 06:02):** a probe that asks the server.'),  # a90623652
    ('10:00:00', '- The deploy was pressed on 13 Nov; nothing else was done.'),            # a date with no time
    ('10:00:00', '- `schtasks /Create /ST 23:00` was run on 13 Nov at 09:58.'),            # a time inside backticks
    ('10:00:00', '- The server restarted after the deploy of 12 Nov 23:26, read 13 Nov 06:35.'),  # yesterday's time
    ('10:00:00', '- 13 Nov 11:30 is when the owner wants the report.'),                    # no past word
]


class TableTest(unittest.TestCase):
    def test_real_wrong_lines_are_refused(self):
        for commit, t, line, want in WRONG:
            with self.subTest(commit=commit):
                got = [m for m, _ in tc.scan_line(line, at(t))]
                self.assertEqual(len(got), len(want), got)
                for w in want:
                    self.assertTrue(any(w in g for g in got), (w, got))

    def test_how_far_ahead_is_said(self):
        hits = tc.scan_line(WRONG[0][2], at('16:01:08'))
        self.assertEqual(hits[0][1], 8)

    def test_corrected_and_right_lines_pass(self):
        for commit, t, line in RIGHT:
            with self.subTest(commit=commit):
                self.assertEqual(tc.scan_line(line, at(t)), [])

    def test_plans_and_dateless_times_pass(self):
        for t, line in PLANS:
            with self.subTest(line=line[:40]):
                self.assertEqual(tc.scan_line(line, at(t)), [])

    def test_a_minute_ahead_is_inside_the_two_minutes_allowed(self):
        # 187967392 at 16:56:54 wrote "read 16:57 after the push"; corrected to 16:56 a minute later. Not caught.
        line = '- **Server:** `master` on this PC and on GitHub at `f4bed580` (read 16:57 after the push) on 13 Nov'
        self.assertEqual(tc.scan_line(line, at('16:56:54')), [])
        self.assertEqual(len(tc.scan_line(line.replace('16:57', '17:00'), at('16:56:54'))), 1)

    def test_a_later_day_needs_a_strong_past_word(self):
        self.assertEqual(len(tc.scan_line('- Live since 14 Nov 08:00 on the server.', at('10:00:00'))), 1)
        self.assertEqual(tc.scan_line('- The report is due 14 Nov 08:00.', at('10:00:00')), [])

    def test_date_forms(self):
        for line in ('- read 13 Nov 18:12 on the live server', '- read 13 Nov, 18:12', '- read 13 Nov at 18:12',
                     '- read 2026-11-13 18:12', '- (13 Nov, about 18:12) it was checked', '- checked on Nov 13 18:12',
                     '- on 13 Nov: live since 18:12:44'):
            with self.subTest(line=line):
                self.assertEqual(len(tc.scan_line(line, at('18:00:00'))), 1, line)


def git(repo, *args, env=None):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True, env=env)
    if r.returncode != 0:
        raise AssertionError(r.stderr)
    return r.stdout


class GitDiffTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = Path(self.tmp.name) / 'app'
        (self.repo / 'docs' / '05 - Rules & State').mkdir(parents=True)
        git(self.repo, 'init', '-q')
        git(self.repo, 'config', 'user.email', 't@example.invalid')
        git(self.repo, 'config', 'user.name', 't')
        git(self.repo, 'config', 'core.autocrlf', 'false')
        self.page = self.repo / 'docs' / '05 - Rules & State' / 'Current State.md'
        # An old line with a moment ahead of the test clock: old lines are never read.
        self.page.write_text('# State\n\n- Old: read 13 Nov 23:00 on the server.\n', encoding='utf-8')
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-q', '-m', 'base')
        self.env = dict(os.environ, AUTOPILOT_NOW='2026-11-13T18:00:00+01:00', AUTOPILOT_APP_REPO=str(self.repo))

    def tearDown(self):
        self.tmp.cleanup()

    def tool(self, *args):
        r = subprocess.run([sys.executable, '-I', str(TOOLS / 'timecheck.py')] + list(args), capture_output=True,
                           text=True, encoding='utf-8', errors='replace', env=self.env, timeout=60)
        return r.returncode, r.stdout + r.stderr

    def test_only_added_lines_are_read(self):
        code, out = self.tool()
        self.assertEqual(code, 0, out)
        with open(self.page, 'a', encoding='utf-8') as f:
            f.write('- New: deployed, live since 13 Nov 18:25.\n- Plan: the run starts at 19:00 on 13 Nov.\n')
        code, out = self.tool()
        self.assertEqual(code, 1, out)
        self.assertIn('docs/05 - Rules & State/Current State.md:4: "13 Nov 18:25" is later than the clock by 25 min', out)
        self.assertNotIn(':3:', out)
        self.assertNotIn('19:00', out)

    def test_a_moved_or_tagged_line_is_not_new_writing(self):
        self.page.write_text('# State\n\n## Moved\n\n- Old: read 13 Nov 23:00 on the server. [was part 2b: on the main line, not seen working]\n',
                             encoding='utf-8')
        code, out = self.tool()
        self.assertEqual(code, 0, out)
        self.page.write_text('# State\n\n- Old: read 13 Nov 23:30 on the server. [was part 2b: on the main line]\n', encoding='utf-8')
        code, out = self.tool()
        self.assertEqual(code, 1, out)
        self.assertIn('13 Nov 23:30', out)

    def test_staged_reads_only_what_is_staged(self):
        with open(self.page, 'a', encoding='utf-8') as f:
            f.write('- New: read 13 Nov 18:30.\n')
        self.assertEqual(self.tool('--staged')[0], 0)
        git(self.repo, 'add', '.')
        code, out = self.tool('--staged')
        self.assertEqual(code, 1, out)

    def test_a_new_page_git_does_not_know_is_read_whole(self):
        (self.repo / 'docs' / '05 - Rules & State' / 'new.md').write_text('- checked 13 Nov 18:40\n', encoding='utf-8')
        code, out = self.tool()
        self.assertEqual(code, 1, out)
        self.assertIn('new.md:1', out)

    def test_a_path_outside_git_is_read_whole(self):
        note = Path(self.tmp.name) / 'note.md'
        note.write_text('## 13 Nov\n- read 13 Nov 18:50 in the log\n', encoding='utf-8')
        code, out = self.tool(str(note))
        self.assertEqual(code, 1, out)


if __name__ == '__main__':
    unittest.main()
