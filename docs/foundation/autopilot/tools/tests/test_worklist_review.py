"""Tests for the second pair of eyes (guardrail G13) in worklist.py: with
"require_review": true in the config, done needs state/reviews/<id>.md by
someone other than the worker, naming the proof commit, with VERDICT: PASS.
Without the key nothing changes. Temporary folders and throwaway git repos only."""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / 'worklist.py'
GIT_ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.invalid', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@example.invalid', 'GIT_CONFIG_NOSYSTEM': '1'}


def git(repo, *args):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True,
                       encoding='utf-8', errors='replace', env=dict(os.environ, **GIT_ENV), timeout=60)
    if r.returncode != 0:
        raise RuntimeError('git %s failed: %s' % (' '.join(args), r.stderr))
    return r.stdout.strip()


class ReviewTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.adir = root / 'autopilot'
        self.adir.mkdir()
        self.app = root / 'app'
        self.app.mkdir()
        git(self.app, 'init', '-q', '-b', 'master')
        git(self.app, 'config', 'core.autocrlf', 'false')
        (self.app / 'README').write_text('x\n', encoding='utf-8')
        git(self.app, 'add', 'README')
        git(self.app, 'commit', '-q', '-m', 'start')
        git(self.app, 'checkout', '-q', '-b', 'weekend')
        (self.app / 'src').mkdir()
        (self.app / 'src' / 'player.js').write_text('a\n', encoding='utf-8')
        git(self.app, 'add', 'src/player.js')
        git(self.app, 'commit', '-q', '-m', 'fix [item:A1]')
        self.sha = git(self.app, 'rev-parse', 'HEAD')
        (self.app / 'src' / 'player.js').write_text('b\n', encoding='utf-8')
        git(self.app, 'commit', '-q', '-am', 'second [item:A1]')
        self.other_sha = git(self.app, 'rev-parse', 'HEAD')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app))
        self.env.pop('AUTOPILOT_SERVER_REPO', None)
        item = {'id': 'A1', 'title': 'Player', 'repo': 'app', 'owner': 'chat-a', 'colour': 'green', 'paths': ['src/**'],
                'may_touch_red': [], 'done_means': 'it works', 'proof_needed': 'commit', 'size_hours': 2, 'state': 'todo',
                'attempts': 0, 'started_at': None, 'proof': {}, 'parked_why': '', 'proof_marker': 'EXIT=0'}
        with io.open(str(self.adir / 'weekend-list.json'), 'w', encoding='utf-8') as f:
            json.dump({'base': {'app': git(self.app, 'merge-base', 'master', 'weekend')}, 'items': [item]}, f)
        self.log = root / 'test.log'
        self.log.write_text('all passed\nEXIT=0\n', encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def tool(self, *args):
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=self.env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def require(self, on=True):
        with io.open(str(self.adir / 'config.json'), 'w', encoding='utf-8') as f:
            json.dump({'require_review': on}, f)

    def review(self, text):
        d = self.adir / 'state' / 'reviews'
        d.mkdir(parents=True, exist_ok=True)
        (d / 'A1.md').write_text(text, encoding='utf-8')

    def good_review(self, commit=None, reviewer='helper-r', verdict='VERDICT: PASS'):
        return ('# Review of item A1\n\ncommit: %s\nreviewer: %s\n\nBreaks no rule; the proof proves the item.\n\n%s\n'
                % (commit or self.sha, reviewer, verdict))

    def done(self, sha=None):
        self.tool('start', 'A1', '--who', 'chat-a')
        return self.tool('done', 'A1', '--commit', sha or self.sha, '--log', str(self.log), '--seen', 'tests only',
                         '--covers-not', 'the second screen')

    def state(self):
        with io.open(str(self.adir / 'weekend-list.json'), encoding='utf-8') as f:
            return json.load(f)['items'][0]['state']

    def test_off_when_the_key_is_absent(self):
        code, out = self.done()
        self.assertEqual(code, 0, out)
        self.assertEqual(self.state(), 'done')

    def test_off_when_the_key_is_false(self):
        self.require(False)
        code, out = self.done()
        self.assertEqual(code, 0, out)

    def test_missing_review_refuses(self):
        self.require()
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('has no review', out)
        self.assertEqual(self.state(), 'doing')

    def test_passing_review_allows_done_and_check(self):
        self.require()
        self.review(self.good_review())
        code, out = self.done()
        self.assertEqual(code, 0, out)
        self.assertEqual(self.state(), 'done')
        code, out = self.tool('check')
        self.assertEqual(code, 0, out)

    def test_short_commit_name_is_accepted(self):
        self.require()
        self.review(self.good_review(commit=self.sha[:9]))
        code, out = self.done()
        self.assertEqual(code, 0, out)

    def test_fail_verdict_refuses(self):
        self.require()
        self.review(self.good_review(verdict='VERDICT: FAIL'))
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('says FAIL', out)

    def test_verdict_must_be_its_own_line(self):
        self.require()
        self.review(self.good_review(verdict='My VERDICT: PASS, mostly'))
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('no verdict line', out)

    def test_both_verdicts_refuse(self):
        self.require()
        self.review(self.good_review(verdict='VERDICT: PASS\nVERDICT: FAIL'))
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('both', out)

    def test_review_of_another_commit_refuses(self):
        self.require()
        self.review(self.good_review(commit=self.other_sha))
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('not the commit given as proof', out)

    def test_worker_cannot_review_own_item(self):
        self.require()
        self.review(self.good_review(reviewer='chat-a'))
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('worked on the item', out)
        self.review(self.good_review(reviewer='CHAT-A'))
        code, out = self.tool('done', 'A1', '--commit', self.sha, '--log', str(self.log), '--seen', 'tests only',
                              '--covers-not', 'x')
        self.assertEqual(code, 1, out)

    def test_review_without_reviewer_or_commit_refuses(self):
        self.require()
        self.review('VERDICT: PASS\n')
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('does not name the commit', out)
        self.assertIn('does not say who wrote it', out)

    def test_check_fails_when_the_review_goes_missing(self):
        self.require()
        self.review(self.good_review())
        self.assertEqual(self.done()[0], 0)
        (self.adir / 'state' / 'reviews' / 'A1.md').unlink()
        code, out = self.tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('has no review', out)

    def test_a_measurement_that_lands_nothing_needs_no_review(self):
        self.require()
        data = json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))
        data['items'].append({'id': 'R1', 'title': 'measure', 'repo': 'none', 'owner': 'chat-a', 'colour': 'read',
                              'paths': [], 'state': 'todo', 'attempts': 0, 'size_hours': 2, 'proof_needed': 'measure'})
        (self.adir / 'weekend-list.json').write_text(json.dumps(data), encoding='utf-8')
        self.tool('start', 'R1', '--who', 'chat-a')
        seen = Path(self.tmp.name) / 'read.txt'
        seen.write_text('measured\n', encoding='utf-8')
        code, out = self.tool('done', 'R1', '--commit', 'none', '--log', str(self.log), '--seen', str(seen),
                              '--covers-not', 'only this PC')
        self.assertEqual(code, 0, out)

    def test_help_says_the_setting(self):
        code, out = self.tool('done', '--help')
        self.assertIn('require_review', out)
        self.assertIn('Off when the key is absent', ' '.join(out.split()))


if __name__ == '__main__':
    unittest.main()
