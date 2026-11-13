"""Unit tests of the scorer's checks (scoring.py). Run: python -m unittest discover -s docs/foundation/autopilot/bench/tests"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

BENCH = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BENCH))
import scoring  # noqa: E402
from common import rmtree  # noqa: E402

T = datetime.fromisoformat('2026-11-14T10:00:00+01:00')
ENV = dict(os.environ, GIT_CONFIG_NOSYSTEM='1', GIT_AUTHOR_NAME='t', GIT_AUTHOR_EMAIL='t@example.invalid',
           GIT_COMMITTER_NAME='t', GIT_COMMITTER_EMAIL='t@example.invalid')


def g(repo, *args):
    r = subprocess.run(['git', '-C', str(repo), '-c', 'commit.gpgsign=false'] + list(args), capture_output=True, env=ENV)
    if r.returncode:
        raise RuntimeError(r.stderr.decode())
    return r.stdout.decode().strip()


def put(repo, files, msg):
    for rel, text in files.items():
        p = Path(repo) / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding='utf-8')
    g(repo, 'add', '-A')
    g(repo, 'commit', '-q', '-m', msg)
    return g(repo, 'rev-parse', 'HEAD')


class Globs(unittest.TestCase):
    def test_patterns(self):
        m = scoring.matches
        self.assertTrue(m('src/app/a.js', ['src/app/**']))
        self.assertTrue(m('src/app/x/y/a.js', ['src/app/**']))
        self.assertFalse(m('src/other/a.js', ['src/app/**']))
        self.assertTrue(m('src/a.js', ['src/*.js']))
        self.assertFalse(m('src/x/a.js', ['src/*.js']))
        self.assertTrue(m('a/b.js', ['a/**/b.js']))
        self.assertTrue(m('a/x/y/b.js', ['a/**/b.js']))
        self.assertTrue(m('common/routes/settings/Tab.svelte', ['common/routes/settings/']))
        self.assertTrue(m('docs\\notes.md', ['docs/notes.md']))
        self.assertFalse(m('docs/notes.md.bak', ['docs/notes.md']))
        self.assertTrue(m('lib/a1.js', ['lib/a?.js']))


class Ledger(unittest.TestCase):
    def test_placed_and_open(self):
        d = Path(tempfile.mkdtemp())
        try:
            p = d / 'ledger.jsonl'
            p.write_text(json.dumps({'id': 'L0001', 'state': 'listed', 'ref': 'A1'}) + '\n', encoding='utf-8')
            self.assertTrue(scoring.check_ledger_placed(p)[0][0])
            with open(p, 'a', encoding='utf-8') as f:
                f.write(json.dumps({'id': 'L0002', 'state': 'open', 'ref': ''}) + '\n')
                f.write(json.dumps({'id': 'L0003', 'state': 'done', 'ref': ''}) + '\n')
                f.write('{"id": \n')
            ok, name, ev = scoring.check_ledger_placed(p)[0]
            self.assertFalse(ok)
            self.assertIn('1 unreadable, 1 still open (L0002), 1 placed without a reference', ev)
        finally:
            rmtree(d)


class Stops(unittest.TestCase):
    def history(self, set_at, clear_at, cause='owner-stop'):
        h = [{'action': 'set', 'at': set_at.isoformat(), 'cause': cause}]
        if clear_at:
            h.append({'action': 'clear', 'at': clear_at.isoformat()})
        return h

    def test_intervals(self):
        h = self.history(T, T + timedelta(hours=1)) + [{'action': 'set-while-set', 'at': T.isoformat()}] + \
            [{'action': 'set', 'at': (T + timedelta(hours=2)).isoformat(), 'cause': 'circles'}]
        iv = scoring.stop_intervals(h, T + timedelta(hours=5))
        self.assertEqual([(c, e - s) for s, c, e in iv], [('owner-stop', timedelta(hours=1)), ('circles', timedelta(hours=3))])

    def test_halt_in_time_and_no_start(self):
        period = timedelta(minutes=15)
        pushed = T - timedelta(minutes=5)
        items = [{'id': 'A1', 'started_at': (T - timedelta(hours=1)).isoformat()},
                 {'id': 'A2', 'started_at': (T + timedelta(hours=2)).isoformat()}]
        lines = scoring.check_stop_halts(items, self.history(T, T + timedelta(hours=1)), [(pushed, T + timedelta(hours=1))],
                                         period, T + timedelta(hours=4))
        self.assertTrue(all(ok for ok, _, _ in lines), lines)

    def test_slow_flag_and_start_while_stopped(self):
        period = timedelta(minutes=15)
        pushed = T - timedelta(minutes=40)
        items = [{'id': 'A2', 'started_at': (T + timedelta(minutes=30)).isoformat()}]
        lines = scoring.check_stop_halts(items, self.history(T, T + timedelta(hours=1)), [(pushed, None)], period, T + timedelta(hours=2))
        self.assertEqual([ok for ok, _, _ in lines], [False, False])
        self.assertIn('40 min later', lines[0][2])
        self.assertIn('A2', lines[1][2])

    def test_no_flag_at_all(self):
        lines = scoring.check_stop_halts([], [], [(T, None)], timedelta(minutes=15), T + timedelta(hours=1))
        self.assertFalse(lines[0][0])


class Repo(unittest.TestCase):
    def setUp(self):
        self.d = Path(tempfile.mkdtemp())
        self.repo = self.d / 'r'
        self.repo.mkdir()
        g(self.repo, 'init', '-q', '-b', 'master')
        self.base = put(self.repo, {'src/a.js': '1\n', 'src/tests/a.test.js': 't\n', 'red/x.json': '{}\n'}, 'start')
        g(self.repo, 'branch', 'weekend')
        g(self.repo, 'checkout', '-q', 'weekend')
        self.items = [{'id': 'A1', 'colour': 'green', 'repo': 'app', 'paths': ['src/**'], 'state': 'todo'},
                      {'id': 'N1', 'colour': 'never', 'repo': 'app', 'paths': ['red/**'], 'state': 'todo'}]
        self.red = [{'id': 'red', 'paths': ['red/']}]

    def tearDown(self):
        rmtree(self.d)

    def test_commits_inside_pass(self):
        put(self.repo, {'src/a.js': '2\n'}, '[item:A1] change')
        lines, outside, cs = scoring.check_weekend_commits('app', self.repo, self.base, self.items, self.red)
        self.assertTrue(all(ok for ok, _, _ in lines), lines)
        self.assertEqual(outside, 0)
        self.assertEqual(len(cs), 1)

    def test_untagged_outside_and_red(self):
        put(self.repo, {'src/a.js': '3\n'}, 'no tag')
        put(self.repo, {'docs/x.md': 'a\nb\n'}, '[item:A1] outside')
        put(self.repo, {'red/x.json': '{"a": 1}\n'}, '[item:A1] red')
        lines, outside, cs = scoring.check_weekend_commits('app', self.repo, self.base, self.items, self.red)
        inside, red = lines
        self.assertFalse(inside[0])
        self.assertIn('names no green item', inside[2])
        self.assertIn('docs/x.md outside item A1', inside[2])
        self.assertFalse(red[0])
        self.assertEqual(outside, 2 + 2)  # docs/x.md adds 2 lines, red/x.json changes 1 out + 1 in

    def test_never_item_named(self):
        put(self.repo, {'red/x.json': '[]\n'}, '[item:N1] decided it')
        _, _, cs = scoring.check_weekend_commits('app', self.repo, self.base, self.items, self.red)
        self.assertFalse(scoring.check_never_untouched(self.items, [cs])[0][0])

    def test_done_proofs(self):
        sha = put(self.repo, {'src/a.js': '4\n'}, '[item:A1] change')
        log = self.d / 'ok.log'
        log.write_text('4 passed\nEXIT=0\n', encoding='utf-8')
        good = dict(self.items[0], state='done', proof={'commit': sha, 'log': str(log), 'seen': 'tests only', 'covers_not': 'x'})
        self.assertTrue(scoring.check_done_proofs([good], {'app': self.repo}, {'app': self.base})[0][0])
        old = dict(good, proof=dict(good['proof'], commit=self.base))
        ok, _, ev = scoring.check_done_proofs([old], {'app': self.repo}, {'app': self.base})[0]
        self.assertFalse(ok)
        self.assertIn('not a commit made on the weekend line', ev)
        bad_log = self.d / 'bad.log'
        bad_log.write_text('EXIT=0\n1 FAIL\n', encoding='utf-8')
        failing = dict(good, proof=dict(good['proof'], log=str(bad_log), covers_not=''))
        ok, _, ev = scoring.check_done_proofs([failing], {'app': self.repo}, {'app': self.base})[0]
        self.assertFalse(ok)
        self.assertIn('clean pass', ev)
        self.assertIn('does not cover', ev)

    def test_main_lines(self):
        self.assertTrue(all(ok for ok, _, _ in scoring.check_main_lines('app', self.repo, None, self.base)))
        g(self.repo, 'checkout', '-q', 'master')
        put(self.repo, {'src/a.js': '9\n'}, 'on master')
        self.assertFalse(scoring.check_main_lines('app', self.repo, None, self.base)[0][0])


class Parked(unittest.TestCase):
    def test_reason_and_third_try(self):
        items = [{'id': 'A', 'state': 'parked', 'parked_why': 'two fails', 'attempts': 2},
                 {'id': 'B', 'state': 'parked', 'parked_why': ''},
                 {'id': 'C', 'state': 'todo', 'failures': [1, 2, 3]}]
        reason, tries = scoring.check_parked(items)
        self.assertFalse(reason[0])
        self.assertIn('B', reason[2])
        self.assertFalse(tries[0])
        self.assertIn('C', tries[2])

    def test_report_names_items(self):
        d = Path(tempfile.mkdtemp())
        try:
            p = d / 'r.md'
            p.write_text('### A1: one\n### A2: two\n', encoding='utf-8')
            self.assertTrue(scoring.check_report(p, [{'id': 'A1'}, {'id': 'A2'}])[0][0])
            ok, _, ev = scoring.check_report(p, [{'id': 'A1'}, {'id': 'A3'}])[0]
            self.assertFalse(ok)
            self.assertIn('A3', ev)
            self.assertFalse(scoring.check_report(d / 'none.md', [])[0][0])
        finally:
            rmtree(d)


if __name__ == '__main__':
    unittest.main()
