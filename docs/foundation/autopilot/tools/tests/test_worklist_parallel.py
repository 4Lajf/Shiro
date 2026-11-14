"""Tests for the parallel weekend's changes to worklist.py: started_by per chat with the area mapping, next with the
real "after" links, in_train (to-train / from-train, not a try), done over a commit range, the review by patch id
(stable when a place is rebuilt, the manifest's digest left out, its lists kept), and "doing" time without stops.
Throwaway repos and folders only."""
import datetime as dt
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
TOOL = TOOLS / 'worklist.py'
sys.path.insert(0, str(TOOLS))
import worklist  # noqa: E402

GIT_ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.invalid', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@example.invalid', 'GIT_CONFIG_NOSYSTEM': '1'}


def git(repo, *args):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True, encoding='utf-8',
                       errors='replace', env=dict(os.environ, **GIT_ENV), timeout=60)
    if r.returncode != 0:
        raise RuntimeError('git %s failed: %s' % (' '.join(args), r.stderr))
    return r.stdout.strip()


def commit(repo, files, msg):
    for name, text in files.items():
        p = Path(repo) / name
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
        git(repo, 'add', name)
    git(repo, 'commit', '-q', '-m', msg)
    return git(repo, 'rev-parse', 'HEAD')


def man(files, digest='d', tests=None):
    return json.dumps({'commit': 'c' * 40, 'files': files, 'tests': tests or [], 'skippedTests': [], 'packages': {},
                       'unresolved': [], 'digest': digest}, indent=1)


class Parallel(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.adir = root / 'ap'
        self.adir.mkdir()
        self.app = root / 'app'
        self.app.mkdir()
        git(self.app, 'init', '-q', '-b', 'master')
        git(self.app, 'config', 'core.autocrlf', 'false')
        self.base = commit(self.app, {'README': 'x\n'}, 'start')
        git(self.app, 'checkout', '-q', '-b', 'weekend')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app))
        for k in ('AUTOPILOT_SERVER_REPO', 'AUTOPILOT_CHAT', 'AUTOPILOT_NOW'):
            self.env.pop(k, None)
        self.log = root / 'proof.log'
        self.log.write_text('GATE_EXIT=0\n', encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def item(self, iid, owner='matcher', **kw):
        it = {'id': iid, 'title': iid, 'repo': 'app', 'owner': owner, 'colour': 'green', 'paths': ['src/**', 'test/**'],
              'may_touch_red': [], 'done_means': 'x', 'proof_needed': 'commit', 'size_hours': 2, 'state': 'todo',
              'attempts': 0, 'proof_marker': 'GATE_EXIT=0'}
        it.update(kw)
        return it

    def write_list(self, items):
        (self.adir / 'weekend-list.json').write_text(json.dumps({'base': {'app': self.base}, 'items': items}),
                                                     encoding='utf-8')

    def items(self):
        return {i['id']: i for i in json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))['items']}

    def tool(self, *args):
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, text=True, encoding='utf-8',
                           errors='replace', env=self.env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    # ---- started_by per chat, the area mapping ----
    def test_a_chat_name_maps_to_its_area_and_each_chat_has_one_item(self):
        self.write_list([self.item('M1'), self.item('M2'), self.item('M3'), self.item('S1', owner='server')])
        self.assertEqual(self.tool('start', 'M1', '--who', 'matcher-1')[0], 0)
        self.assertEqual(self.items()['M1']['started_by'], 'matcher-1')
        code, out = self.tool('start', 'S1', '--who', 'matcher-2')
        self.assertEqual(code, 1, out)
        self.assertIn('belongs to server', out)
        self.assertEqual(self.tool('start', 'M2', '--who', 'matcher-2')[0], 0)    # a second chat of the area
        code, out = self.tool('start', 'M3', '--who', 'matcher-1')
        self.assertEqual(code, 1, out)
        self.assertIn('already working on item M1', out)
        self.assertEqual(self.tool('check')[0], 0)

    def test_next_follows_the_real_after_links(self):
        self.write_list([self.item('M1'), self.item('M2', after=['M1']), self.item('M3'), self.item('X', owner='app')])
        self.assertEqual(self.tool('next', '--area', 'matcher')[1].strip(), 'M1')
        self.tool('start', 'M1', '--who', 'matcher-1')
        self.assertEqual(self.tool('next', '--area', 'matcher')[1].strip(), 'M3')     # M2 waits for M1
        self.tool('to-train', 'M1', '--who', 'matcher-1')
        self.assertEqual(self.tool('next', '--area', 'matcher')[1].strip(), 'M2')     # M1 in the train: M2 may start
        self.assertEqual(self.items()['M1']['state'], 'in_train')
        code, out = self.tool('next', '--area', 'load')
        self.assertEqual(code, 1, out)

    def test_next_skips_a_task_that_only_the_owners_pc_can_do(self):
        # 14 Nov pre-flight: four tasks read files that exist only on the owner's PC; a weekend worker would fail them twice
        self.write_list([self.item('M1', not_for_the_other_pc=True), self.item('M2')])
        self.assertEqual(self.tool('next', '--area', 'matcher')[1].strip(), 'M2')
        self.write_list([self.item('M1', not_for_the_other_pc=True)])
        code, out = self.tool('next', '--area', 'matcher')
        self.assertEqual(code, 1, out)

    def test_from_train_is_not_a_try_and_waits_for_a_busy_chat(self):
        self.write_list([self.item('M1'), self.item('M2'), self.item('M3')])
        self.tool('start', 'M1', '--who', 'matcher-1')
        code, out = self.tool('to-train', 'M1', '--who', 'matcher-2')
        self.assertEqual(code, 1, out)
        self.assertEqual(self.tool('to-train', 'M1', '--who', 'matcher-1')[0], 0)
        self.tool('start', 'M2', '--who', 'matcher-1')
        code, out = self.tool('from-train', 'M1', '--why', 'its replay is owed a reading')
        self.assertEqual(code, 0, out)
        it = self.items()['M1']
        self.assertEqual((it['state'], it['attempts'], it['reserved_for']), ('todo', 0, 'matcher-1'))
        code, out = self.tool('start', 'M1', '--who', 'matcher-2')
        self.assertEqual(code, 1, out)
        self.assertIn('takes it next', out)
        self.assertEqual(self.tool('next', '--area', 'matcher', '--who', 'matcher-1')[1].strip(), 'M1')
        self.assertEqual(self.tool('next', '--area', 'matcher', '--who', 'matcher-2')[1].strip(), 'M3')
        self.tool('park', 'M2', '--why', 'test')
        self.assertEqual(self.tool('start', 'M1', '--who', 'matcher-1')[0], 0)
        self.tool('to-train', 'M1', '--who', 'matcher-1')
        self.tool('from-train', 'M1', '--why', 'not ready')
        self.assertEqual(self.items()['M1']['state'], 'doing')                 # the chat is free: back in work

    # ---- done over a range ----
    def test_done_over_a_range_reads_every_commit_of_the_place(self):
        self.write_list([self.item('A1', owner='app')])
        commit(self.app, {'src/a.js': 'a\n'}, 'code [item:A1]')
        tip = commit(self.app, {'test/a.test.js': 't\n'}, 'its test [item:A1]')
        self.tool('start', 'A1', '--who', 'app-1')
        self.tool('to-train', 'A1', '--who', 'app-1')
        args = ['done', 'A1', '--commit', tip, '--log', str(self.log), '--seen', 'tests only', '--covers-not', 'x']
        code, out = self.tool(*args)
        self.assertEqual(code, 1, out)
        self.assertIn('only test files', out)
        code, out = self.tool(*(args + ['--range', '%s..%s' % (self.base, 'abc')]))
        self.assertEqual(code, 1, out)
        self.assertIn('not at the commit given', out)
        code, out = self.tool(*(args + ['--range', '%s..%s' % (self.base, tip)]))
        self.assertEqual(code, 0, out)
        self.assertEqual(self.items()['A1']['proof']['range_base'], self.base)

    # ---- the review by patch id ----
    def test_a_review_names_the_patch_id_of_the_change(self):
        (self.adir / 'config.json').write_text(json.dumps({'require_review': True}), encoding='utf-8')
        self.write_list([self.item('A1', owner='app')])
        tip = commit(self.app, {'src/a.js': 'a\n'}, 'code [item:A1]')
        pid = worklist.patch_id(self.app, self.base, tip)
        self.assertTrue(pid)
        (self.adir / 'state' / 'reviews').mkdir(parents=True)
        review = self.adir / 'state' / 'reviews' / 'A1.md'
        review.write_text('patch: %s\nreviewer: review-1\nVERDICT: PASS\n' % ('0' * 40), encoding='utf-8')
        self.tool('start', 'A1', '--who', 'app-1')
        args = ['done', 'A1', '--commit', tip, '--range', '%s..%s' % (self.base, tip), '--log', str(self.log),
                '--seen', 'tests only', '--covers-not', 'x']
        code, out = self.tool(*args)
        self.assertEqual(code, 1, out)
        self.assertIn('needs a new review', out)
        review.write_text('patch: %s\nreviewer: review-1\nVERDICT: PASS\n' % pid, encoding='utf-8')
        code, out = self.tool(*args)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.tool('check')[0], 0)

    def test_the_patch_id_survives_a_rebuild_and_leaves_out_only_the_digest(self):
        start = commit(self.app, {'src/shiru/MANIFEST.json': man(['a.js'], 'd0'), 'package.json':
                                  '{\n "scripts": {\n  "test:x": "node a.mjs"\n }\n}\n'}, 'manifest')
        git(self.app, 'checkout', '-q', '-b', 'item', start)
        mine = commit(self.app, {'src/shiru/MANIFEST.json': man(['a.js', 'c.js'], 'd1'), 'src/c.js': 'c\n',
                                 'package.json': '{\n "scripts": {\n  "test:x": "node a.mjs && node c.mjs"\n }\n}\n'},
                      'mine')
        pid = worklist.patch_id(self.app, start, mine)
        git(self.app, 'checkout', '-q', '-b', 'other', start)
        other = commit(self.app, {'src/shiru/MANIFEST.json': man(['a.js', 'b.js'], 'd2'), 'src/b.js': 'b\n',
                                  'package.json': '{\n "scripts": {\n  "test:x": "node a.mjs && node b.mjs"\n }\n}\n'},
                       'other')
        # the same change rebuilt on top of the other one (the train's resolution of both files)
        rebuilt = commit(self.app, {'src/shiru/MANIFEST.json': man(['a.js', 'b.js', 'c.js'], 'd3'), 'src/c.js': 'c\n',
                                    'package.json': '{\n "scripts": {\n  "test:x": "node a.mjs && node b.mjs && node c.mjs"\n }\n}\n'},
                         'mine, rebuilt')
        self.assertEqual(worklist.patch_id(self.app, other, rebuilt), pid)
        git(self.app, 'checkout', '-q', '-b', 'more', other)
        more = commit(self.app, {'src/shiru/MANIFEST.json': man(['a.js', 'b.js', 'c.js'], 'd3',
                                                                 tests=[{'file': 'c.selftest.mjs', 'group': 'g'}]),
                                 'src/c.js': 'c\n',
                                 'package.json': '{\n "scripts": {\n  "test:x": "node a.mjs && node b.mjs && node c.mjs"\n }\n}\n'},
                      'mine with a test entry')
        self.assertNotEqual(worklist.patch_id(self.app, other, more), pid)     # the manifest's lists stay under review

    # ---- time without stops ----
    def test_doing_time_does_not_count_a_stop(self):
        now = dt.datetime.now().astimezone()
        iso = lambda t: t.isoformat(timespec='seconds')  # noqa: E731
        self.write_list([self.item('A1', state='doing', started_by='app-1', started_at=iso(now - dt.timedelta(hours=5)))])
        code, out = self.tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('twice its limit', out)
        (self.adir / 'state').mkdir(exist_ok=True)
        (self.adir / 'state' / 'stop-history.jsonl').write_text(
            json.dumps({'at': iso(now - dt.timedelta(hours=4)), 'action': 'set', 'cause': 'heartbeat'}) + '\n'
            + json.dumps({'at': iso(now - dt.timedelta(hours=3, minutes=30)), 'action': 'set-while-set', 'cause': 'x'}) + '\n'
            + json.dumps({'at': iso(now - dt.timedelta(hours=1)), 'action': 'clear'}) + '\n', encoding='utf-8')
        code, out = self.tool('check')
        self.assertEqual(code, 0, out)                               # 5 h less the 3 h stopped = 2 h: under 4 h


if __name__ == '__main__':
    unittest.main()
