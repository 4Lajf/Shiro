"""Tests for report.py. Each test works in its own temporary autopilot folder
(AUTOPILOT_DIR) with a throwaway git repo as the app repo, never on the real files."""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / 'report.py'
GIT_ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.invalid', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@example.invalid', 'GIT_CONFIG_NOSYSTEM': '1'}


def git(repo, *args):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True,
                       encoding='utf-8', errors='replace', env=dict(os.environ, **GIT_ENV), timeout=60)
    if r.returncode != 0:
        raise RuntimeError('git %s failed: %s' % (' '.join(args), r.stderr))
    return r.stdout.strip()


def commit(repo, files, msg):
    for name, text in files.items():
        p = Path(repo) / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding='utf-8')
        git(repo, 'add', name)
    git(repo, 'commit', '-q', '-m', msg)
    return git(repo, 'rev-parse', 'HEAD')


class ReportTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.adir = self.root / 'autopilot'
        self.adir.mkdir()
        self.app = self.root / 'app'
        self.app.mkdir()
        git(self.app, 'init', '-q', '-b', 'master')
        self.base = commit(self.app, {'README': 'x\n'}, 'start')
        self.out = self.root / 'out' / 'report.md'
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app),
                        AUTOPILOT_SERVER_REPO=str(self.root / 'no-server'))

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args):
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=self.env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def report(self):
        code, out = self.run_tool('build', '--out', str(self.out))
        self.assertEqual(code, 0, out)
        return self.out.read_text(encoding='utf-8')

    def test_build_with_nothing_at_all(self):
        text = self.report()
        self.assertIn('The work list: not found', text)
        self.assertIn('The ledger: not found', text)
        self.assertIn('was not found', text)  # no weekend branch
        self.assertIn("The watcher's log: not found", text)

    def test_build_with_empty_files(self):
        (self.adir / 'ledger.jsonl').write_text('', encoding='utf-8')
        (self.adir / 'weekend-list.json').write_text('{"base": {}, "items": []}', encoding='utf-8')
        text = self.report()
        self.assertIn('The list has no items', text)
        self.assertIn('Nothing.', text)

    def test_build_full(self):
        git(self.app, 'checkout', '-q', '-b', 'weekend')
        sha = commit(self.app, {'src/a.js': 'one\ntwo\nthree\n'}, 'fix the player\n\n[item:A1]')
        commit(self.app, {'src/b.js': 'x\n'}, 'stray change')
        items = [
            {'id': 'A1', 'title': 'Player resumes', 'repo': 'app', 'owner': 'chat-a', 'colour': 'green', 'paths': ['src/**'],
             'done_means': 'resumes', 'state': 'done', 'attempts': 0,
             'proof': {'commit': sha, 'log': 'x', 'seen': 'tests only', 'covers_not': 'the second window'}},
            {'id': 'A2', 'title': 'Poster sizes', 'repo': 'app', 'owner': 'chat-a', 'colour': 'green', 'paths': ['src/**'],
             'done_means': 'equal', 'state': 'parked', 'attempts': 2, 'parked_why': 'failed twice; the build broke'},
        ]
        (self.adir / 'weekend-list.json').write_text(json.dumps({'base': {'app': self.base, 'server': 'abc'}, 'items': items}), encoding='utf-8')
        rows = [
            {'id': 'L0001', 'at': '2026-11-14T10:00:00+01:00', 'who': 'chat-a', 'kind': 'finding', 'text': 'the menu jumps',
             'source': 'look', 'state': 'listed', 'ref': 'A9'},
            {'id': 'L0002', 'at': '2026-11-14T10:00:00+01:00', 'who': 'chat-a', 'kind': 'question', 'text': 'which wording',
             'source': 'look', 'state': 'yours', 'ref': 'Q1'},
            {'id': 'L0003', 'at': '2026-11-14T10:00:00+01:00', 'who': 'chat-a', 'kind': 'promise', 'text': 'add a line',
             'source': 'chat', 'state': 'open', 'ref': ''},
        ]
        with io.open(str(self.adir / 'ledger.jsonl'), 'w', encoding='utf-8', newline='\n') as f:
            for r in rows:
                f.write(json.dumps(r) + '\n')
            f.write('{broken\n')
        (self.adir / 'state').mkdir()
        (self.adir / 'state' / 'watch.log').write_text(
            '2026-11-14 10:00 all checks passed\n2026-11-14 10:15 the gate could not run: no branch\n2026-11-14 10:30 stop flag set: ledger\n',
            encoding='utf-8')
        (self.adir / 'state' / 'STOP').write_text(json.dumps({'at': '10:30', 'by': 'watcher', 'cause': 'ledger', 'text': 'entry left'}), encoding='utf-8')
        text = self.report()
        self.assertIn('### A1: Player resumes', text)
        self.assertIn('yes, tests only: not seen working', text)
        self.assertIn('the second window', text)
        self.assertIn('1 commit(s), 3 lines added, 1 file(s) added: src/a.js', text)
        self.assertIn('1 commit(s) name no item', text)
        self.assertIn('failed twice; the build broke. Tries: 2', text)
        self.assertIn('the menu jumps', text)
        self.assertIn('which wording', text)
        self.assertIn('add a line', text)
        self.assertIn('1 line(s) of the ledger could not be read', text)
        self.assertIn('could not run: no branch', text)
        self.assertIn('Yes. Stopped at 10:30 by watcher', text)
        self.assertIn('The server: the repo folder was not found', text)

    def test_build_with_unknown_base(self):
        git(self.app, 'checkout', '-q', '-b', 'weekend')
        (self.adir / 'weekend-list.json').write_text(json.dumps({'base': {'app': '0123456789abcdef0123456789abcdef01234567'}, 'items': []}), encoding='utf-8')
        text = self.report()
        self.assertIn('was not found', text)

    def test_plain_check_flags_codes_paths_hashes(self):
        f = self.root / 'msg.txt'
        f.write_text('The player now resumes.\nSee commit 9510bda42 for it.\nRule R357 holds.\n'
                     'The file docs/foundation/02-decisions.md changed.\nAlso D:/Projekty/Shiru moved.\n', encoding='utf-8')
        code, out = self.run_tool('plain-check', str(f))
        self.assertEqual(code, 1, out)
        self.assertIn('line 2 has a commit number "9510bda42"', out)
        self.assertIn('line 3 has a code "R357"', out)
        self.assertIn('line 4 has a file path', out)
        self.assertIn('line 5 has a file path', out)
        self.assertNotIn('line 1', out)

    def test_plain_check_passes_plain_text(self):
        f = self.root / 'msg.txt'
        f.write_text('The player now resumes where you left off.\nNothing else changed, and 12 tests passed.\n', encoding='utf-8')
        code, out = self.run_tool('plain-check', str(f))
        self.assertEqual(code, 0, out)

    def test_bad_usage_exit_3(self):
        code, out = self.run_tool('build')
        self.assertEqual(code, 3, out)


if __name__ == '__main__':
    unittest.main()
