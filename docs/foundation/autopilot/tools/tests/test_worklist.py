"""Tests for worklist.py. Each test works in its own temporary autopilot folder
(AUTOPILOT_DIR) with a throwaway git repo as the app repo (AUTOPILOT_APP_REPO)
and another as the server repo, never on the real list."""
import datetime as dt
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


def commit(repo, files, msg):
    for name, text in files.items():
        p = Path(repo) / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding='utf-8')
        git(repo, 'add', name)
    git(repo, 'commit', '-q', '-m', msg)
    return git(repo, 'rev-parse', 'HEAD')


def make_repo(path):
    path.mkdir(parents=True)
    git(path, 'init', '-q', '-b', 'master')
    git(path, 'config', 'core.autocrlf', 'false')
    commit(path, {'README': 'x\n'}, 'start')
    git(path, 'checkout', '-q', '-b', 'weekend')


class WorklistTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.adir = root / 'autopilot'
        self.adir.mkdir()
        self.app = root / 'app'
        make_repo(self.app)
        self.good = commit(self.app, {'src/player.js': 'a\n', 'src/player.test.js': 't\n'}, 'fix [item:A1]')
        self.tests_only = commit(self.app, {'src/tests/x.js': 't\n', 'src/y.spec.js': 's\n'}, 'tests [item:A1]')
        self.outside = commit(self.app, {'other/z.js': 'z\n'}, 'outside [item:A1]')
        git(self.app, 'checkout', '-q', 'master')
        self.off_branch = commit(self.app, {'src/player.js': 'b\n'}, 'on master only')
        git(self.app, 'checkout', '-q', 'weekend')
        self.server = root / 'server'
        make_repo(self.server)
        self.server_good = commit(self.server, {'lib/match.js': 'm\n'}, 'server fix [item:S1]')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app))
        self.env.pop('AUTOPILOT_SERVER_REPO', None)
        self.write_list([
            self.item('A1'),
            self.item('A2'),
            self.item('A3', colour='never'),
            self.item('R1', colour='read', paths=['docs/**']),
            self.item('S1', repo='server', paths=['lib/**']),
            self.item('B1', owner='chat-b'),
        ])
        self.log = root / 'test.log'
        self.log.write_text('running\nall 12 passed\nEXIT=0\n', encoding='utf-8')
        self.pic = root / 'seen.png'
        self.pic.write_bytes(b'png')

    def tearDown(self):
        self.tmp.cleanup()

    def item(self, iid, colour='green', owner='chat-a', repo='app', paths=None, **kw):
        it = {'id': iid, 'title': 'Title of %s' % iid, 'repo': repo, 'owner': owner, 'colour': colour,
              'paths': paths if paths is not None else ['src/**'], 'may_touch_red': [], 'done_means': 'it works',
              'proof_needed': 'commit', 'size_hours': 2, 'state': 'todo', 'attempts': 0, 'started_at': None,
              'proof': {}, 'parked_why': ''}
        if colour == 'green':
            it['proof_marker'] = 'EXIT=0'  # a green item names its own pass line (the list tool refuses one without)
        it.update(kw)
        return it

    def write_list(self, items):
        with io.open(str(self.adir / 'weekend-list.json'), 'w', encoding='utf-8') as f:
            # the real starting commits: "done" refuses a commit from before the weekend's start
            json.dump({'base': {'app': git(self.app, 'merge-base', 'master', 'weekend'),
                                'server': git(self.server, 'merge-base', 'master', 'weekend')}, 'items': items}, f, indent=2)

    def items(self):
        with io.open(str(self.adir / 'weekend-list.json'), encoding='utf-8') as f:
            return {i['id']: i for i in json.load(f)['items']}

    def run_tool(self, *args):
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=self.env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def set_stop(self):
        (self.adir / 'state').mkdir(exist_ok=True)
        (self.adir / 'state' / 'STOP').write_text(json.dumps({'at': '2026-11-14T10:00:00+01:00', 'by': 'watcher',
                                                              'cause': 'ledger', 'text': 'an entry was left'}), encoding='utf-8')

    def done(self, iid='A1', sha=None, log=None, seen='tests only', covers='the second screen', marker=None):
        args = ['done', iid, '--commit', sha or self.good, '--log', str(log or self.log), '--seen', seen, '--covers-not', covers]
        if marker:
            args += ['--pass-marker', marker]
        return self.run_tool(*args)

    # ---- start ----
    def test_start_refused_under_stop_flag(self):
        self.set_stop()
        code, out = self.run_tool('start', 'A1', '--who', 'chat-a')
        self.assertEqual(code, 2, out)
        self.assertIn('stopped', out)
        self.assertEqual(self.items()['A1']['state'], 'todo')

    def test_start_sets_doing(self):
        code, out = self.run_tool('start', 'A1', '--who', 'chat-a')
        self.assertEqual(code, 0, out)
        it = self.items()['A1']
        self.assertEqual(it['state'], 'doing')
        self.assertTrue(it['started_at'])

    def test_start_refuses_third_attempt(self):
        items = self.items()
        items['A1']['attempts'] = 2
        self.write_list(list(items.values()))
        code, out = self.run_tool('start', 'A1', '--who', 'chat-a')
        self.assertEqual(code, 1, out)
        self.assertIn('third', out)

    def test_start_refuses_second_doing_for_one_owner(self):
        code, out = self.run_tool('start', 'A1', '--who', 'chat-a')
        self.assertEqual(code, 0, out)
        code, out = self.run_tool('start', 'A2', '--who', 'chat-a')
        self.assertEqual(code, 1, out)
        self.assertIn('A1', out)
        self.assertEqual(self.items()['A2']['state'], 'todo')

    def test_start_refuses_never_item_and_other_owner(self):
        code, out = self.run_tool('start', 'A3', '--who', 'chat-a')
        self.assertEqual(code, 1, out)
        code, out = self.run_tool('start', 'B1', '--who', 'chat-a')
        self.assertEqual(code, 1, out)
        code, out = self.run_tool('start', 'NOPE', '--who', 'chat-a')
        self.assertEqual(code, 1, out)

    # ---- done ----
    def test_done_accepts_full_proof_and_render_shows_it(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done()
        self.assertEqual(code, 0, out)
        it = self.items()['A1']
        self.assertEqual(it['state'], 'done')
        self.assertEqual(it['proof']['commit'], self.good)
        code, out = self.run_tool('check')
        self.assertEqual(code, 0, out)
        code, out = self.run_tool('render')
        self.assertEqual(code, 0, out)
        md = (self.adir / 'weekend-list.md').read_text(encoding='utf-8')
        self.assertIn('Title of A1', md)
        self.assertIn('not seen working', md)
        self.assertIn('## Done (1)', md)

    def test_done_with_picture(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(seen=str(self.pic))
        self.assertEqual(code, 0, out)
        self.run_tool('render')
        self.assertIn('seen in', (self.adir / 'weekend-list.md').read_text(encoding='utf-8'))

    def test_done_refused_under_stop_flag(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        self.set_stop()
        code, out = self.done()
        self.assertEqual(code, 2, out)

    def test_done_refuses_commit_not_on_branch(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(sha=self.off_branch)
        self.assertEqual(code, 1, out)
        self.assertIn('not on', out)
        self.assertEqual(self.items()['A1']['state'], 'doing')

    def test_done_refuses_unknown_commit(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(sha='0123456789abcdef0123456789abcdef01234567')
        self.assertEqual(code, 1, out)
        self.assertIn('does not exist', out)

    def test_done_refuses_commit_touching_only_tests(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(sha=self.tests_only)
        self.assertEqual(code, 1, out)
        self.assertIn('only test files', out)

    def test_done_refuses_commit_outside_paths(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(sha=self.outside)
        self.assertEqual(code, 1, out)
        self.assertIn('no file inside', out)

    def test_done_read_item_skips_path_rule(self):
        self.run_tool('start', 'R1', '--who', 'chat-a')
        code, out = self.done('R1', sha=self.outside)
        self.assertEqual(code, 0, out)

    def test_done_refuses_log_without_marker(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        log = Path(self.tmp.name) / 'nomarker.log'
        log.write_text('all good\n', encoding='utf-8')
        code, out = self.done(log=log)
        self.assertEqual(code, 1, out)
        self.assertIn('does not show a pass', out)

    def test_done_refuses_marker_only_before_last_30_lines(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        log = Path(self.tmp.name) / 'old.log'
        log.write_text('EXIT=0\n' + 'line\n' * 30, encoding='utf-8')
        code, out = self.done(log=log)
        self.assertEqual(code, 1, out)
        self.assertIn('last 30 lines', out)

    def test_done_refuses_log_with_fail(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        log = Path(self.tmp.name) / 'fail.log'
        log.write_text('test a ... FAIL\nEXIT=0\n', encoding='utf-8')
        code, out = self.done(log=log)
        self.assertEqual(code, 1, out)
        self.assertIn('failure', out)

    def test_done_refuses_log_with_nonzero_exit(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        log = Path(self.tmp.name) / 'exit.log'
        log.write_text('done\nEXIT=1\nall passed\n', encoding='utf-8')
        code, out = self.done(log=log, marker='all passed')
        self.assertEqual(code, 1, out)
        self.assertIn('EXIT=1', out)

    def test_done_refuses_missing_log(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(log=Path(self.tmp.name) / 'none.log')
        self.assertEqual(code, 1, out)
        self.assertIn('does not exist', out)

    def test_done_refuses_empty_covers_not(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(covers='')
        self.assertEqual(code, 1, out)
        code, out = self.done(covers='   ')
        self.assertEqual(code, 1, out)
        self.assertIn('covers-not', out)

    def test_done_refuses_missing_picture(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.done(seen=str(Path(self.tmp.name) / 'missing.png'))
        self.assertEqual(code, 1, out)

    def test_done_refuses_item_not_started(self):
        code, out = self.done()
        self.assertEqual(code, 1, out)
        self.assertIn('start it first', out)

    def test_done_server_item_reads_config_local_first(self):
        with io.open(str(self.adir / 'config.json'), 'w', encoding='utf-8') as f:
            json.dump({'server_repo': str(Path(self.tmp.name) / 'nowhere'), 'weekend_branch': 'weekend'}, f)
        self.run_tool('start', 'S1', '--who', 'chat-a')
        code, out = self.done('S1', sha=self.server_good)
        self.assertEqual(code, 1, out)
        with io.open(str(self.adir / 'config.local.json'), 'w', encoding='utf-8') as f:
            json.dump({'server_repo': str(self.server)}, f)
        code, out = self.done('S1', sha=self.server_good)
        self.assertEqual(code, 0, out)

    def test_done_server_item_env_fallback(self):
        self.env['AUTOPILOT_SERVER_REPO'] = str(self.server)
        self.run_tool('start', 'S1', '--who', 'chat-a')
        code, out = self.done('S1', sha=self.server_good)
        self.assertEqual(code, 0, out)

    # ---- fail / park ----
    def test_fail_twice_parks(self):
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.run_tool('fail', 'A1', '--why', 'the test broke')
        self.assertEqual(code, 0, out)
        it = self.items()['A1']
        self.assertEqual((it['state'], it['attempts']), ('todo', 1))
        self.run_tool('start', 'A1', '--who', 'chat-a')
        code, out = self.run_tool('fail', 'A1', '--why', 'the test broke again')
        self.assertEqual(code, 0, out)
        it = self.items()['A1']
        self.assertEqual((it['state'], it['attempts']), ('parked', 2))
        self.assertIn('again', it['parked_why'])
        code, out = self.run_tool('start', 'A1', '--who', 'chat-a')
        self.assertEqual(code, 1, out)

    def test_park_needs_why(self):
        code, out = self.run_tool('park', 'A1', '--why', '')
        self.assertEqual(code, 1, out)
        code, out = self.run_tool('park', 'A1', '--why', 'the owner must choose the wording')
        self.assertEqual(code, 0, out)
        self.assertEqual(self.items()['A1']['state'], 'parked')

    # ---- check ----
    def test_check_fails_on_done_without_proof(self):
        items = self.items()
        items['A1']['state'] = 'done'
        self.write_list(list(items.values()))
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('without full proof', out)

    def test_check_fails_on_two_doing_for_one_owner(self):
        items = self.items()
        now = dt.datetime.now().astimezone().isoformat(timespec='seconds')
        for k in ('A1', 'A2'):
            items[k].update(state='doing', started_at=now)
        self.write_list(list(items.values()))
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('2 items at once', out)

    def test_check_fails_on_item_over_twice_its_size(self):
        items = self.items()
        old = (dt.datetime.now().astimezone() - dt.timedelta(hours=5)).isoformat(timespec='seconds')
        items['A1'].update(state='doing', started_at=old)
        self.write_list(list(items.values()))
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('twice its limit', out)

    def test_check_passes_on_fresh_list_and_fails_on_missing_list(self):
        code, out = self.run_tool('check')
        self.assertEqual(code, 0, out)
        (self.adir / 'weekend-list.json').unlink()
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('does not exist', out)

    def test_bad_usage_exit_3(self):
        code, out = self.run_tool('done', 'A1', '--commit', 'x')
        self.assertEqual(code, 3, out)


if __name__ == '__main__':
    unittest.main()
