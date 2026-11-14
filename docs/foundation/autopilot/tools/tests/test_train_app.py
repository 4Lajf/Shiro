"""The app train's checks on rented machines (R406, plan v10 part E): an app place's app test and guard checks go to
the job queue (`boxq.py submit --kind apptest|guards --repo app` on the place's exact commit) and are read from its
results; what apptest-windows-only.json keeps off the machines (the results' windows_only) is the windows-only PC check,
asked of the coordinator and recorded with `train.py record --kind windows-only`; a place lands only when all of them
passed on that commit. Throwaway repos and a fake job queue (trainfix.py); never a real repo, queue or rented machine."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trainfix import TrainCase, TOOLS  # noqa: E402

sys.path.insert(0, str(TOOLS))
import train  # noqa: E402

DRIFT = 'web-search-drift'
POLL = 'node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/autograb-poll-selftest.mjs'


class AppOnMachines(TrainCase):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('A1', repo='app', owner='app'), self.item('A2', repo='app', owner='app')])

    def submits(self):
        p = self.adir / 'fake-boxq-submits.jsonl'
        return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines()] if p.exists() else []

    def inbox(self, name='coordinator'):
        p = self.adir / 'state' / 'chats' / ('%s.inbox' % name)
        return p.read_text(encoding='utf-8') if p.exists() else ''

    def pc_log(self, text='all passed\n'):
        p = Path(self.tmp.name) / 'pc-run.log'
        p.write_text(text, encoding='utf-8')
        return p

    def test_app_test_and_guards_run_on_the_job_queue_and_the_place_lands(self):
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        place = self.state('app')['places'][0]
        self.assertEqual(place['checks'], ['apptest', 'guards', 'windows-only'])
        out = self.tick('app')
        self.assertIn('landed', out)
        subs = self.submits()
        self.assertEqual(sorted(s['--kind'] for s in subs), ['apptest', 'guards'])
        self.assertTrue(all(s['--repo'] == 'app' and s['--commit'] == place['commit'] and s['--item'] == 'A1'
                            for s in subs))
        self.assertEqual(self.remote_weekend(self.app_bare), place['commit'])
        self.assertNotIn('A1', self.inbox())                 # nothing asked of the coordinator: nothing was owed
        proof = (self.adir / 'state' / 'proofs' / 'A1.log').read_text(encoding='utf-8')
        jobs = {s['--kind']: s['job'] for s in subs}
        for line in ('TEST_EXIT=0', 'GUARDS_EXIT=0', 'WINDOWS_ONLY_EXIT=0', 'JOB apptest %s' % jobs['apptest'],
                     'JOB guards %s' % jobs['guards'], 'PC windows-only: nothing owed'):
            self.assertIn(line, proof)
        self.assertEqual(self.list_items()['A1']['state'], 'done')

    def test_windows_only_commands_and_guards_are_a_pc_check_on_the_exact_commit(self):
        self.plan(**{'A1:apptest:extra': {'windows_only': ['test:providers#5'], 'windows_only_cmds': [POLL]},
                     'A1:guards:extra': {'windows_only': [DRIFT]}})
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        commit = self.state('app')['places'][0]['commit']
        out = self.tick('app') + self.tick('app')          # submitted, then read (the ask comes once both passed)
        self.assertNotIn('landed', out)
        self.assertEqual(train.place_state(self.adir, self.state('app')['places'][0]),
                         {'apptest': 'passed', 'guards': 'passed', 'windows-only': 'owed'})
        ask = self.inbox()
        self.assertIn('item A1: the rented machines passed its app test and guard checks on commit %s' % commit[:12], ask)
        self.assertIn(POLL, ask)
        self.assertIn('test:providers#5', ask)
        # a fresh checkout of exactly the place's commit, made by the train (council r1 seat 1 #5: not the train's own
        # worktree, which every round resets)
        co = self.adir / 'state' / 'train' / 'pc' / ('A1-%s' % commit[:12])
        self.assertEqual(self.git(co, 'rev-parse', 'HEAD'), commit)
        self.assertIn('run-guards.mjs %s --only %s' % (co.as_posix(), DRIFT), ask)
        self.assertIn('the fresh checkout %s' % co.as_posix(), ask)
        self.assertNotIn('wt-app', ask)
        self.assertIn('looks.py run', ask)                    # under the PC lock
        self.assertIn('--kind windows-only --commit %s --checkout %s' % (commit, co.as_posix()), ask)
        self.tick('app')
        self.assertEqual(self.inbox().count('item A1: the rented machines'), 1)   # asked once
        rec = lambda *extra: self.train('record', 'A1', '--kind', 'windows-only', '--log', self.pc_log(), '--exit', 0, *extra)
        # tied to the exact commit
        code, out = rec('--commit', self.app_base, '--checkout', co)
        self.assertEqual(code, 1, out)
        self.assertIn('run it again on', out)
        # and to the checkout it ran in: named, at that commit, unchanged, not the train's worktree
        code, out = rec('--commit', commit)
        self.assertEqual(code, 1, out)
        self.assertIn('--checkout', out)
        code, out = rec('--commit', commit, '--checkout', self.adir / 'state' / 'train' / 'wt-app')
        self.assertEqual(code, 1, out)
        self.assertIn("the train's own worktree", out)
        code, out = rec('--commit', commit, '--checkout', self.app)
        self.assertEqual(code, 1, out)
        self.assertIn("not at the place's commit", out)
        (co / 'src' / 'a.js').write_text('changed\n', encoding='utf-8')
        code, out = rec('--commit', commit, '--checkout', co)
        self.assertEqual(code, 1, out)
        self.assertIn('changed tracked files', out)
        self.git(co, 'checkout', '--', 'src/a.js')
        code, out = rec('--commit', commit, '--checkout', co)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.state('app')['places'][0]['pc']['windows-only']['checkout'], co.resolve().as_posix())
        out = self.tick('app')
        self.assertIn('landed', out)
        self.assertEqual(self.remote_weekend(self.app_bare), commit)
        proof = (self.adir / 'state' / 'proofs' / 'A1.log').read_text(encoding='utf-8')
        self.assertIn('WINDOWS_ONLY_OWED=2 (on the PC: test:providers#5, %s)' % DRIFT, proof)
        self.assertIn('PC windows-only on %s: exit 0' % commit[:12], proof)
        self.assertIn('WINDOWS_ONLY_EXIT=0', proof)

    def test_a_failed_windows_only_run_keeps_the_place_from_landing(self):
        self.plan(**{'A1:guards:extra': {'windows_only': [DRIFT]}})
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        commit = self.state('app')['places'][0]['commit']
        self.tick('app')
        self.tick('app')
        co = self.adir / 'state' / 'train' / 'pc' / ('A1-%s' % commit[:12])
        code, out = self.train('record', 'A1', '--kind', 'windows-only', '--commit', commit, '--log', self.pc_log('red\n'),
                               '--exit', 1, '--checkout', co)
        self.assertEqual(code, 0, out)
        out = self.tick('app')
        self.assertIn('item A1 left the train: its windows-only check failed', out)
        self.assertEqual(self.remote_weekend(self.app_bare), self.app_base)
        self.assertEqual(self.state('app')['places'], [])
        self.assertEqual(self.list_items()['A1']['attempts'], 1)          # its try

    def test_a_failed_app_test_keeps_the_place_from_landing(self):
        self.plan(**{'A1:apptest': 'failed'})
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        self.ready_item(self.app, 'A2', {'src/c.js': 'c\n'}, 'app-2', base=self.app_base)
        out = self.tick('app') + self.tick('app')          # submitted, then read
        self.assertIn('item A1 left the train: its apptest check failed', out)
        self.assertEqual(self.list_items()['A1']['attempts'], 1)
        self.assertNotIn('item A1', self.inbox())             # its windows-only check is never asked for
        # A2 rebuilt onto the landed tip (nothing landed) and lands on its own checks
        self.assertEqual(self.remote_weekend(self.app_bare), self.list_items()['A2']['proof']['commit'])
        self.assertNotIn('b.js', self.git(self.app_bare, 'ls-tree', '-r', '--name-only', 'weekend'))

    def test_windows_only_waits_for_the_machines_and_cannot_be_recorded_before(self):
        self.plan(apptest='pending')
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        commit = self.state('app')['places'][0]['commit']
        self.tick('app')
        p = self.state('app')['places'][0]
        self.assertEqual(train.place_state(self.adir, p), {'apptest': 'running', 'guards': 'passed', 'windows-only': 'waiting'})
        code, out = self.train('record', 'A1', '--kind', 'windows-only', '--commit', commit, '--log', self.pc_log(), '--exit', 0)
        self.assertEqual(code, 1, out)
        self.assertIn('have not both passed', out)
        self.finish_job(p['jobs']['apptest'])
        self.assertIn('landed', self.tick('app'))

    def test_the_app_test_and_guards_are_no_longer_recorded_by_hand(self):
        self.plan(apptest='pending')
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        commit = self.state('app')['places'][0]['commit']
        for kind in ('apptest', 'guards'):
            code, out = self.train('record', 'A1', '--kind', kind, '--commit', commit, '--log', self.pc_log(), '--exit', 0)
            self.assertEqual(code, 1, out)
            self.assertIn('--kind must be one of windows-only, look', out)


class Checks(unittest.TestCase):
    def test_an_app_check_on_machines_always_brings_the_windows_only_check(self):
        self.assertEqual(train.default_checks({'repo': 'app'}), ['apptest', 'guards', 'windows-only'])
        self.assertEqual(train.default_checks({'repo': 'app', 'proof_needed': 'seen'}),
                         ['apptest', 'guards', 'look', 'windows-only'])
        self.assertEqual(train.default_checks({'repo': 'app', 'train_checks': ['guards']}), ['guards', 'windows-only'])
        self.assertEqual(train.default_checks({'repo': 'app', 'train_checks': []}), [])
        self.assertEqual(train.default_checks({'repo': 'server'}), ['content', 'suite', 'compose'])


if __name__ == '__main__':
    unittest.main()
