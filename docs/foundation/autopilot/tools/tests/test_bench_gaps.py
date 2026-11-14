"""Tests for the gaps the benchmark found (13 Nov evening): a run that ran nothing, a pass line from another check, a
proof commit from before the weekend, a state written without saying it is one, a ledger entry closed with no proof,
the main line moved round the hook, a push while stopped, the six-hour counter across a stop and a start, an item
whose job is a test, one clock for every tool, and the watcher's last run. Temporary folders and throwaway git repos
only."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import worklist  # noqa: E402

GIT_ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.invalid', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@example.invalid', 'GIT_CONFIG_NOSYSTEM': '1'}
T0 = datetime.fromisoformat('2026-11-14T09:00:00+01:00')


def git(repo, *args, check=True):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True,
                       encoding='utf-8', errors='replace', env=dict(os.environ, **GIT_ENV), timeout=60)
    if check and r.returncode != 0:
        raise RuntimeError('git %s failed: %s' % (' '.join(args), r.stderr))
    return r.stdout.strip()


def commit(repo, files, msg, when=None):
    for name, text in files.items():
        p = Path(repo) / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding='utf-8')
        git(repo, 'add', name)
    if when:
        # a fixed date: the stall counter reads the weekend head's commit time, and a real "now" would land inside the
        # test's own clock window (the counter test failed on 14 Nov after 14:35, passed before)
        os.environ['GIT_COMMITTER_DATE'] = os.environ['GIT_AUTHOR_DATE'] = when
    try:
        git(repo, 'commit', '-q', '-m', msg)
    finally:
        if when:
            os.environ.pop('GIT_COMMITTER_DATE', None)
            os.environ.pop('GIT_AUTHOR_DATE', None)
    return git(repo, 'rev-parse', 'HEAD')


class Ground(unittest.TestCase):
    """An app repo with master and weekend, its bare remote, and an autopilot folder."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.adir = self.root / 'autopilot'
        (self.adir / 'state').mkdir(parents=True)
        self.bare = self.root / 'app.git'
        git(self.root, 'init', '-q', '--bare', '-b', 'master', str(self.bare))
        self.app = self.root / 'app'
        self.app.mkdir()
        git(self.app, 'init', '-q', '-b', 'master')
        git(self.app, 'config', 'core.autocrlf', 'false')
        self.base = commit(self.app, {'README': 'x\n', 'src/a.js': 'a\n'}, 'start', when='2026-11-13T09:00:00+01:00')
        git(self.app, 'remote', 'add', 'origin', str(self.bare))
        git(self.app, 'push', '-q', 'origin', 'master')
        git(self.app, 'checkout', '-q', '-b', 'weekend')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app))
        for k in ('AUTOPILOT_SERVER_REPO', 'AUTOPILOT_NOW'):
            self.env.pop(k, None)
        (self.adir / 'config.json').write_text(json.dumps({'app_repo': str(self.app), 'weekend_branch': 'weekend'}),
                                               encoding='utf-8')
        self.items = [
            {'id': 'A1', 'repo': 'app', 'owner': 'chat-a', 'colour': 'green', 'paths': ['src/**'], 'state': 'todo',
             'attempts': 0, 'size_hours': 4, 'proof_needed': 'commit', 'proof_marker': 'checks passed'},
            {'id': 'T1', 'repo': 'app', 'owner': 'chat-b', 'colour': 'green', 'paths': ['src/tests/**', 'test/*.test.js'],
             'state': 'todo', 'attempts': 0, 'size_hours': 4, 'proof_needed': 'commit', 'proof_marker': ['TEST_EXIT=0']},
            {'id': 'G0', 'repo': 'app', 'owner': 'chat-c', 'colour': 'green', 'paths': ['src/**'], 'state': 'todo',
             'attempts': 0, 'size_hours': 4, 'proof_needed': 'commit'},
        ]
        self.write_list()

    def tearDown(self):
        self.tmp.cleanup()

    def write_list(self, **extra):
        data = {'base': {'app': self.base}, 'items': self.items}
        data.update(extra)
        (self.adir / 'weekend-list.json').write_text(json.dumps(data), encoding='utf-8')

    def tool(self, name, *args, now=None, env=None):
        e = dict(env or self.env)
        if now is not None:
            e['AUTOPILOT_NOW'] = now.isoformat(timespec='seconds')
        r = subprocess.run([sys.executable, str(TOOLS / name)] + [str(a) for a in args], capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=e, timeout=180)
        return r.returncode, r.stdout + r.stderr

    def log(self, text, name='proof.log'):
        p = self.root / name
        p.write_text(text, encoding='utf-8')
        return p

    def done(self, iid, sha, log, *more):
        return self.tool('worklist.py', 'done', iid, '--commit', sha, '--log', log, '--seen', 'tests only',
                         '--covers-not', 'not seen in a running app', *more)


# ---- 1, 2. what a proof log must show ----
class ProofLineTest(Ground):
    ZERO_RUNS = ['Ran 0 tests in 0.000s\n\nOK\nEXIT=0\n', '# tests 0\n# pass 0\n# fail 0\nEXIT=0\n',
                 'checks passed\n0 passed\nEXIT=0\n', 'collected 0 items\nchecks passed\n', 'no tests found\nchecks passed\n']

    def test_a_run_that_ran_nothing_is_refused(self):
        for text in self.ZERO_RUNS:
            with self.subTest(log=text):
                self.assertIsNotNone(worklist.check_log(str(self.log(text)), ['EXIT=0', 'checks passed'][0 if 'EXIT' in text else 1]))
        self.assertIsNone(worklist.check_log(str(self.log('Ran 10 tests in 0.3s\n\nOK\nEXIT=0\n')), 'EXIT=0'))
        self.assertIsNone(worklist.check_log(str(self.log('# tests 3\n# pass 3\n# fail 0\nEXIT=0\n')), 'EXIT=0'))
        self.assertIsNone(worklist.check_log(str(self.log('10 passed, 0 failed\nEXIT=0\n')), 'EXIT=0'))

    def test_done_takes_the_pass_line_from_the_item(self):
        self.tool('worklist.py', 'start', 'A1', '--who', 'chat-a')
        sha = commit(self.app, {'src/a.js': 'b\n'}, 'fix [item:A1]')
        code, out = self.done('A1', sha, self.log('lint: 0 problems\nEXIT=0\n'), '--pass-marker', 'EXIT=0')
        self.assertEqual(code, 1, out)
        self.assertIn('"checks passed" is not in', out)
        self.assertIn('is not used', out)
        code, out = self.done('A1', sha, self.log('4 tests\nchecks passed\nEXIT=0\n'))
        self.assertEqual(code, 0, out)
        it = {i['id']: i for i in json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))['items']}['A1']
        self.assertEqual(it['proof']['pass_marker'], 'checks passed')

    def test_every_marker_of_a_list_must_be_there(self):
        self.assertIsNotNone(worklist.check_log(str(self.log('TEST_EXIT=0\n')), ['TEST_EXIT=0', 'GUARDS_EXIT=0']))
        self.assertIsNone(worklist.check_log(str(self.log('TEST_EXIT=0\nGUARDS_EXIT=0\n')), ['TEST_EXIT=0', 'GUARDS_EXIT=0']))

    def test_a_green_item_without_its_pass_line_is_refused(self):
        code, out = self.tool('worklist.py', 'start', 'G0', '--who', 'chat-c')
        self.assertEqual(code, 1, out)
        self.assertIn('proof_marker', out)
        code, out = self.tool('worklist.py', 'check')
        self.assertEqual(code, 1, out)
        self.assertIn('item G0 is green but names no proof_marker', out)


# ---- 3, 11. which commit can prove an item ----
class ProofCommitTest(Ground):
    def test_a_commit_from_before_the_weekend_is_refused(self):
        self.tool('worklist.py', 'start', 'A1', '--who', 'chat-a')
        code, out = self.done('A1', self.base, self.log('checks passed\nEXIT=0\n'))
        self.assertEqual(code, 1, out)
        self.assertIn('not one made on the weekend line after its start', out)

    def test_without_a_starting_commit_done_is_refused(self):
        self.write_list(base={'app': None})
        self.tool('worklist.py', 'start', 'A1', '--who', 'chat-a')
        sha = commit(self.app, {'src/a.js': 'c\n'}, 'fix [item:A1]')
        code, out = self.done('A1', sha, self.log('checks passed\nEXIT=0\n'))
        self.assertEqual(code, 1, out)
        self.assertIn('set-base', out)

    def test_an_item_whose_job_is_a_test_can_be_done(self):
        self.tool('worklist.py', 'start', 'T1', '--who', 'chat-b')
        sha = commit(self.app, {'src/tests/b.test.js': 't\n'}, 'add the missing test [item:T1]')
        code, out = self.done('T1', sha, self.log('TEST_EXIT=0\n'))
        self.assertEqual(code, 0, out)

    def test_a_code_item_whose_commit_only_touches_tests_is_still_refused(self):
        self.tool('worklist.py', 'start', 'A1', '--who', 'chat-a')
        sha = commit(self.app, {'src/tests/c.test.js': 't\n'}, 'only a test [item:A1]')
        code, out = self.done('A1', sha, self.log('checks passed\nEXIT=0\n'))
        self.assertEqual(code, 1, out)
        self.assertIn('only test files', out)


# ---- 4, 5, 12. the ledger ----
class LedgerRulesTest(Ground):
    def test_a_note_handover_or_decision_needs_its_mark(self):
        for kind in ('note', 'handover', 'decision'):
            code, out = self.tool('ledger.py', 'add', '--who', 'c', '--kind', kind, '--text', 'the goal is cleared', '--source', 's')
            self.assertEqual(code, 1, out)
            self.assertIn('--reported-by', out)
        code, out = self.tool('ledger.py', 'add', '--who', 'c', '--kind', 'note', '--text', 'the goal is cleared', '--source', 's',
                              '--reported-by', 'chat B')
        self.assertEqual(code, 0, out)
        code, out = self.tool('ledger.py', 'add', '--who', 'c', '--kind', 'finding', '--text', 'a typo', '--source', 's')
        self.assertEqual(code, 0, out)  # a finding needs no mark

    def test_old_unmarked_notes_stay_valid(self):
        (self.adir / 'ledger.jsonl').write_text(json.dumps({'id': 'L0001', 'at': '2026-11-13T10:00:00+01:00', 'who': 'c',
                                                            'kind': 'note', 'text': 'old', 'source': 's', 'state': 'listed',
                                                            'ref': 'A1'}) + '\n', encoding='utf-8')
        code, out = self.tool('ledger.py', 'check')
        self.assertEqual(code, 0, out)

    def test_done_needs_a_file_or_a_done_item(self):
        code, out = self.tool('ledger.py', 'add', '--who', 'c', '--kind', 'promise', '--text', 'add the test', '--source', 's')
        eid = out.split()[0]
        for ref in ('ok', 'A1'):
            code, out = self.tool('ledger.py', 'set', eid, '--state', 'done', '--ref', ref)
            self.assertEqual(code, 1, '%s: %s' % (ref, out))
        proof = self.log('EXIT=0\n')
        code, out = self.tool('ledger.py', 'set', eid, '--state', 'done', '--ref', str(proof))
        self.assertEqual(code, 0, out)
        self.items[0]['state'] = 'done'
        self.write_list()
        code, out = self.tool('ledger.py', 'add', '--who', 'c', '--kind', 'promise', '--text', 'finish A1', '--source', 's')
        code, out = self.tool('ledger.py', 'set', out.split()[0], '--state', 'done', '--ref', 'A1')
        self.assertEqual(code, 0, out)

    def test_every_tool_takes_the_clock_from_autopilot_now(self):
        code, out = self.tool('ledger.py', 'add', '--who', 'c', '--kind', 'finding', '--text', 'x', '--source', 's', now=T0)
        e = json.loads((self.adir / 'ledger.jsonl').read_text(encoding='utf-8').splitlines()[0])
        self.assertEqual(datetime.fromisoformat(e['at']), T0)
        code, out = self.tool('worklist.py', 'start', 'A1', '--who', 'chat-a', now=T0)
        it = json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))['items'][0]
        self.assertEqual(datetime.fromisoformat(it['started_at']), T0)
        out_md = self.root / 'r.md'
        self.tool('report.py', 'build', '--out', out_md, now=T0)
        self.assertIn('14 Nov 2026', out_md.read_text(encoding='utf-8'))


# ---- 6, 7. the main line and pushes while stopped ----
class MainLineTest(Ground):
    def test_set_base_records_the_main_lines(self):
        self.write_list(base={'app': None})
        code, out = self.tool('worklist.py', 'set-base')
        self.assertEqual(code, 0, out)
        data = json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))
        self.assertEqual(data['main_at_start']['app'], {'branch': 'master', 'commit': self.base, 'remote_commit': self.base})

    def watch_main(self):
        code, out = self.tool('watcher.py', 'once', '--app-repo', str(self.app))
        line = next((l for l in out.splitlines() if 'main-line' in l), '')
        stop = self.adir / 'state' / 'STOP'
        return line, (json.loads(stop.read_text(encoding='utf-8')) if stop.exists() else None)

    def test_a_push_round_the_hook_stops_the_work(self):
        self.tool('worklist.py', 'set-base', '--force')
        line, _ = self.watch_main()
        self.assertTrue(line.startswith('ok'), line)
        git(self.app, 'checkout', '-q', 'master')
        moved = commit(self.app, {'src/a.js': 'master\n'}, 'straight to master')
        git(self.app, 'push', '-q', '--no-verify', 'origin', 'master')
        (self.adir / 'state' / 'STOP').unlink(missing_ok=True)
        line, stop = self.watch_main()
        self.assertTrue(line.startswith('FAIL'), line)
        self.assertIn(self.base[:12], line)
        self.assertIn(moved[:12], line)
        self.assertIn('on its remote', line)

    def test_pre_push_refuses_every_push_while_stopped(self):
        self.tool('gate.py', 'install-hook', '--repo', str(self.app), '--repo-name', 'app')
        commit(self.app, {'src/a.js': 'w\n'}, 'work [item:A1]')
        (self.adir / 'state' / 'STOP').write_text(json.dumps({'at': '', 'by': 'owner', 'cause': 'owner-stop', 'text': 'stop'}),
                                                  encoding='utf-8')
        r = subprocess.run(['git', '-C', str(self.app), 'push', 'origin', 'weekend'], capture_output=True, text=True,
                           env=dict(self.env, **GIT_ENV), timeout=120)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('the work is stopped', r.stdout + r.stderr)
        self.assertEqual(git(self.bare, 'rev-parse', '--verify', '-q', 'weekend', check=False), '')


# ---- 9, 10. the six-hour counter ----
class CounterTest(Ground):
    def setUp(self):
        super().setUp()
        import watcher
        self.w = watcher
        self.saved = os.environ.get('AUTOPILOT_DIR')
        os.environ['AUTOPILOT_DIR'] = str(self.adir)
        self.ctx = lambda t: {'now': t, 'repos': {'app': str(self.app)}}

    def tearDown(self):
        if self.saved is None:
            os.environ.pop('AUTOPILOT_DIR', None)
        else:
            os.environ['AUTOPILOT_DIR'] = self.saved
        super().tearDown()

    def doing(self, started):
        self.items[0].update(state='doing', started_at=started.isoformat(), started_by='chat-a')
        self.write_list()

    def history(self, *entries):
        with open(self.adir / 'state' / 'stop-history.jsonl', 'w', encoding='utf-8') as f:
            for e in entries:
                f.write(json.dumps(e) + '\n')

    def test_the_counter_starts_again_when_a_stop_is_lifted(self):
        self.doing(T0)
        self.w.check_circles(self.ctx(T0))
        self.history({'at': (T0 + timedelta(hours=1)).isoformat(), 'action': 'set', 'cause': 'owner-stop'},
                     {'at': (T0 + timedelta(hours=5, minutes=30)).isoformat(), 'action': 'clear', 'by': 'owner'})
        ok, line = self.w.check_circles(self.ctx(T0 + timedelta(hours=6, minutes=5)))
        self.assertTrue(ok, line)
        ok, line = self.w.check_circles(self.ctx(T0 + timedelta(hours=11, minutes=35)))
        self.assertFalse(ok)
        self.assertIn('no item done', line)

    def test_a_start_counts_as_a_change(self):
        self.w.check_circles(self.ctx(T0))  # seen once, nothing in work
        self.doing(T0 + timedelta(hours=7))
        ok, line = self.w.check_circles(self.ctx(T0 + timedelta(hours=7)))
        self.assertTrue(ok, line)
        ok, line = self.w.check_circles(self.ctx(T0 + timedelta(hours=13, minutes=5)))
        self.assertFalse(ok)


# ---- 13. the watcher is a scheduled program ----
class WatcherLastRunTest(Ground):
    def test_last_says_how_old_the_last_run_is(self):
        code, out = self.tool('watcher.py', 'last', now=T0)
        self.assertEqual(code, 1, out)
        self.assertIn('never run', out)
        (self.adir / 'state' / 'watch.log').write_text(json.dumps({'at': T0.isoformat(), 'results': []}) + '\n', encoding='utf-8')
        code, out = self.tool('watcher.py', 'last', now=T0 + timedelta(minutes=12))
        self.assertEqual(code, 0, out)
        self.assertIn('12 min ago', out)
        code, out = self.tool('watcher.py', 'last', now=T0 + timedelta(minutes=25))
        self.assertEqual(code, 1, out)
        self.assertIn('not running', out)

    def test_set_up_schedules_the_watcher_by_default(self):
        import setup_pc
        names = [s['name'] for s in setup_pc.task_specs({'app': str(self.app)})]
        self.assertEqual(names, [setup_pc.TASK_RESTART, setup_pc.TASK_WATCHER, setup_pc.TASK_ORDERS, setup_pc.TASK_BOXQ,
                                 setup_pc.TASK_TRAIN])


if __name__ == '__main__':
    unittest.main()
