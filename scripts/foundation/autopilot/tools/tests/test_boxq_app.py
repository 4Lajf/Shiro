"""The app's jobs on rented machines (plan v10 section E, R406): boxq's kinds apptest and guards. They test an app commit
(--repo app) with the server repo's tools/daytona/run_app_tests.py from a worktree of the pinned tools commit; apptest reads
every command's own record (a command that checked nothing fails), reruns only the failing commands once, and leaves the
Windows-only commands to the PC; guards reads each guard's verdict."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import Base, SHA, TOOLS_SHA, boxq  # noqa: E402

APP_SHA = '0ca25a241' + '7' * 31
CMD_A = 'node --experimental-default-type=module scripts/a-selftest.mjs'
CMD_B = 'node --import ./scripts/shiro-node-hooks.mjs --experimental-default-type=module scripts/b-selftest.mjs'
CMD_WIN = 'node --experimental-default-type=module scripts/windows-paths-selftest.mjs'


def step(sid, cmd, status='pass', calls=5):
    return {'id': sid, 'group': sid.split('#')[0], 'cmd': cmd, 'rc': 0 if status in ('pass', 'no-checks') else 1, 'status': status,
            'calls': 0 if status == 'no-checks' else calls}


class AppJobs(Base):
    def submit_app(self, kind='apptest', **args):
        args.setdefault('tools_commit', TOOLS_SHA)
        jid, line = self.q.submit(kind, 'app', APP_SHA, args, item='app-item', tree='b' * 40, full_commit=APP_SHA)
        self.assertIsNotNone(jid, line)
        return jid

    def end(self, rc, steps=None, guards=None, boxes=None, complete=True, log=''):
        """The last runner ends, leaving run_app_tests.py's records in its attempt's output."""
        rec = self.last()
        job = [j for j in self.q.jobs('running') if (j.get('attempt') or {}).get('rc_file') == rec['spec']['rc_file']][0]
        out = Path(job['attempt']['out'])
        out.mkdir(parents=True, exist_ok=True)
        run = {'job': 'ri-apptest-bq-x', 'commit': APP_SHA, 'boxes': boxes or {'0': {'box': 0, 'group': 'test:a', 'rc': '0'}},
               'complete': complete, 'spend_usd': 0.12}
        if guards is not None:
            run.update(guards={'verdict': 'VERDICT PASS', 'results': guards}, guardsCommit='e4386f0' + '0' * 33, guardsUncommitted=[])
        (out / 'run.json').write_text(json.dumps(run), encoding='utf-8')
        if steps is not None:
            (out / 'steps.json').write_text(json.dumps({'commit': APP_SHA, 'steps': steps}), encoding='utf-8')
        self.fake.finish(rec, rc, log=log)
        return job

    def test_app_kinds_take_an_app_commit_and_server_kinds_refuse_it(self):
        with self.assertRaises(boxq.Usage):
            self.q.submit('apptest', 'server', SHA, {'tools_commit': TOOLS_SHA}, tree='a' * 40, full_commit=SHA)
        with self.assertRaises(boxq.Usage):
            self.q.submit('suite', 'app', APP_SHA, {'tools_commit': TOOLS_SHA}, tree='a' * 40, full_commit=APP_SHA)
        with self.assertRaises(boxq.Usage):   # no pinned tools commit given and none in the settings
            self.q.submit('guards', 'app', APP_SHA, {}, tree='a' * 40, full_commit=APP_SHA)
        self.assertTrue(self.submit_app('guards'))

    def test_apptest_runs_the_server_tool_from_the_tools_commit_on_the_app_commit(self):
        jid = self.submit_app()
        self.fake.machines_by['a5'] = [{'id': 'm1', 'cpu': 80, 'state': 'started', 'labels': {'owner': 'x', 'job': 'other'}}]
        self.tick()
        rec = self.last()
        argv = rec['spec']['argv']
        self.assertEqual(argv[:4], ['bash', 'tools/daytona/py', 'tools/daytona/run_app_tests.py', '--kind'])
        self.assertEqual(argv[4], 'tests')
        self.assertEqual(argv[argv.index('--commit') + 1], APP_SHA)
        self.assertEqual(argv[argv.index('--app-repo') + 1], str(boxq.app_repo()))
        self.assertEqual(argv[argv.index('--deadline-min') + 1], '25')
        self.assertEqual(argv[argv.index('--wait-min') + 1], '5')
        self.assertNotIn('--guards', argv)
        add = [c for c in self.fake.calls if c[:4] == ['git', str(boxq.server_repo()), 'worktree', 'add']]
        self.assertEqual(add[-1][-1], TOOLS_SHA, 'the tool comes from the pinned tools commit of the SERVER repo')
        self.assertEqual(rec['spec']['cwd'], add[-1][-2])
        self.assertEqual(rec['env']['BOXQ_JOB'], jid)
        job = self.running(jid)
        self.assertEqual(job['attempt']['account'], 'a6', 'a5 had 20 vCPU free, the app test takes 28 (7 machines)')
        self.assertEqual(boxq.peak(job), 28)
        self.assertEqual(job['attempt']['limit_min'], 30)
        self.end(0, [step('test:a#1', CMD_A), step('test:b#1', CMD_B)])
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', r)
        self.assertIn('2/2 commands passed (10 checks)', r['detail'])
        rm = [c for c in self.fake.calls if c[:4] == ['git', str(boxq.server_repo()), 'worktree', 'remove']]
        self.assertTrue(rm, 'the job worktree is removed from the server repo it was made in')
        lines = boxq.proof_lines(self.q, 'app-item', [jid])
        self.assertIn('TEST_EXIT=0 (the app\'s whole test on rented machines on %s; job %s)' % (APP_SHA[:12], jid), lines)

    def test_a_red_command_reruns_alone_once_and_red_again_fails(self):
        jid = self.submit_app()
        self.tick()
        self.end(1, [step('test:a#1', CMD_A), step('test:b#1', CMD_B, 'fail')])
        self.tick()
        job = self.queued(jid) or self.running(jid)
        self.assertEqual(job['phase'], 'control')
        self.assertEqual(job['control']['steps'], ['test:b#1'])
        self.assertEqual(job['control']['cmds'], [CMD_B])
        self.assertEqual(boxq.peak(job), 4, 'one group: one machine')
        if self.queued(jid):
            self.tick()
        argv = self.last()['spec']['argv']
        self.assertEqual(argv[argv.index('--only') + 1], 'test:b#1')
        self.assertEqual(argv.count('--only'), 1)
        self.end(1, [step('test:b#1', CMD_B, 'fail')])
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'failed', r)
        self.assertIn('red again on the control rerun', r['detail'])
        self.assertEqual(r['failing_steps'], ['test:b#1'])
        self.assertIn('TEST_EXIT=1', ' '.join(boxq.proof_lines(self.q, 'app-item', [jid])))

    def test_a_red_that_turns_green_on_the_rerun_is_a_finding_and_red_again_later_is_the_try(self):
        jid = self.submit_app()
        self.tick()
        self.end(1, [step('test:a#1', CMD_A, 'fail')])
        self.tick()
        if self.queued(jid):
            self.tick()
        self.end(0, [step('test:a#1', CMD_A)])
        self.tick()
        rec = boxq.read_json(self.q.p('intermittent.json'), {})
        self.assertIn(CMD_A, rec, 'the command is remembered by its text')
        self.assertTrue(any('Intermittent red' in t for t in self.fake.ledger), self.fake.ledger)
        job = self.queued(jid) or self.running(jid)
        self.assertEqual(job['phase'], 'main')
        if self.queued(jid):
            self.tick()
        # The same command red again on a later run: the item's try, no second rerun.
        self.end(1, [step('test:a#1', CMD_A, 'fail')])
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'failed', r)
        self.assertIn('earlier intermittent red', r['detail'])

    def test_a_command_that_checked_nothing_is_not_a_pass(self):
        o = self._read([step('test:a#1', CMD_A), step('test:a#2', CMD_B, 'no-checks')])
        self.assertIsNone(o['class'])
        self.assertEqual(o['next'], 'control')
        self.assertEqual(o['data']['failing_steps'], ['test:a#2'])
        self.assertIn('test:a#2 no-checks (rc 0, 0 checks)', o['detail'])

    def _read(self, steps, ctx=None, run=None, rc=0):
        out = Path(self.tmp.name) / 'read' / str(len(list((Path(self.tmp.name) / 'read').glob('*'))) if (Path(self.tmp.name) / 'read').exists() else 0)
        out.mkdir(parents=True, exist_ok=True)
        (out / 'run.json').write_text(json.dumps(run or {'complete': True, 'boxes': {}, 'spend_usd': 0.1}), encoding='utf-8')
        if steps is not None:
            (out / 'steps.json').write_text(json.dumps({'steps': steps}), encoding='utf-8')
        return boxq.read_apptest(out, rc, '', ctx or {})

    def test_windows_only_commands_are_owed_on_the_pc_not_judged_on_machines(self):
        (self.adir / boxq.WINDOWS_ONLY).write_text(json.dumps({'commands': [{'cmd': CMD_WIN, 'why': 'reads D:\\ paths'}],
                                                              'guards': [{'name': 'build-electron-pinned', 'why': 'x'}]}),
                                                  encoding='utf-8')
        jid = self.submit_app()
        self.tick()
        self.end(1, [step('test:a#1', CMD_A), step('test:a#2', CMD_WIN, 'fail')])
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', r)
        self.assertEqual(r['windows_only'], ['test:a#2'])
        self.assertEqual(r['windows_only_cmds'], [CMD_WIN])   # the text the train's ask of the coordinator names
        self.assertIn('owed on the PC (Windows-only): test:a#2', r['detail'])
        lines = boxq.proof_lines(self.q, 'app-item', [jid])
        self.assertIn('WINDOWS_ONLY_OWED=1 (apptest on the PC: test:a#2)', lines)
        self.assertEqual(boxq.windows_only(self.adir), ([CMD_WIN], ['build-electron-pinned']))

    def test_machine_failures_and_missing_records_are_infra_and_no_room_waits(self):
        o = self._read([step('test:a#1', CMD_A)], run={'complete': False, 'boxes': {'3': {'group': 'test:modules', 'error': 'RuntimeError: setup failed'}}})
        self.assertEqual(o['class'], 'infra')
        self.assertIn('machine 3 (test:modules): RuntimeError: setup failed', o['detail'])
        o = self._read([step('test:a#1', CMD_A)], run={'complete': False, 'boxes': {}})
        self.assertEqual(o['class'], 'infra')
        o = self._read(None)
        self.assertEqual(o['class'], 'infra')
        self.assertIn('no command records', o['detail'])
        missing = Path(self.tmp.name) / 'nothing'
        self.assertEqual(boxq.read_apptest(missing, 3, '', {})['next'], 'wait')
        self.assertEqual(boxq.read_apptest(missing, 5, '', {})['class'], 'infra')
        jid = self.submit_app()
        self.tick()
        first = self.running(jid)['attempt']['account']
        self.end(5, [step('test:a#1', CMD_A)], boxes={'0': {'group': 'test:a', 'error': 'x'}}, complete=False)
        self.tick()
        job = self.queued(jid) or self.running(jid)
        self.assertEqual(job['infra'], 1)
        self.assertEqual(job['avoid'], [first], 'the other account first')

    def test_guards_reads_each_guard_and_its_windows_only_list(self):
        jid = self.submit_app('guards')
        self.tick()
        argv = self.last()['spec']['argv']
        self.assertEqual(argv[4], 'guards')
        self.assertEqual(argv[argv.index('--guards') + 1], str(boxq.guards_dir()))
        self.assertEqual(argv[argv.index('--deadline-min') + 1], '12')
        self.assertEqual(boxq.peak(self.running(jid)), 4)
        self.end(0, guards=[{'name': 'finder-moved', 'code': 0}, {'name': 'poster-box', 'code': 0}])
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', r)
        self.assertIn('2 guards held (guards e4386f000000)', r['detail'])
        self.assertIn('GUARDS_EXIT=0', ' '.join(boxq.proof_lines(self.q, 'app-item', [jid])))
        out = Path(self.tmp.name) / 'g'
        out.mkdir()
        run = {'complete': True, 'boxes': {}, 'guardsCommit': 'abc', 'guards': {'results': [
            {'name': 'finder-moved', 'code': 1}, {'name': 'poster-box', 'code': 0}]}}
        (out / 'run.json').write_text(json.dumps(run), encoding='utf-8')
        o = boxq.read_guards(out, 1, '', {})
        self.assertEqual((o['class'], o['data']['failing_guards']), ('failed', ['finder-moved']))
        self.assertEqual(boxq.read_guards(out, 1, '', {'windows_only_guards': ['finder-moved']})['class'], 'passed')
        run['guards']['results'][0]['code'] = 2
        (out / 'run.json').write_text(json.dumps(run), encoding='utf-8')
        o = boxq.read_guards(out, 2, '', {})
        self.assertEqual((o['class'], o['data']['broken_guards']), ('infra', ['finder-moved']))
        run['guards']['results'] = []
        (out / 'run.json').write_text(json.dumps(run), encoding='utf-8')
        self.assertEqual(boxq.read_guards(out, 0, '', {})['class'], 'infra')

    def test_saved_real_runs(self):
        """The paid runs of 14 Nov through boxq (fixtures/boxq/README.md)."""
        fix = Path(__file__).resolve().parent / 'fixtures' / 'boxq'
        # A planted failing check (d426aff8): red, its failing commands to the control rerun.
        o = boxq.read_apptest(fix / 'apptest-fail-d426aff8', 1, '', {})
        self.assertEqual(o['next'], 'control')
        self.assertIn('test:verified-selection#1', o['data']['failing_steps'])
        self.assertIn('scripts/nzb-client-report-selftest.mjs', ' '.join(o['data']['failing_cmds']))
        # The guards: on the main line every guard but the Windows-only one held; the planted breach fails finder-moved.
        win = boxq.windows_only(boxq.TOOLS.parent)
        self.assertIn('web-search-drift', win[1])
        o = boxq.read_guards(fix / 'guards-pass-0ca25a24', 1, '', {'windows_only_guards': win[1]})
        self.assertEqual(o['class'], 'passed', o)
        self.assertIn('21 guards held', o['detail'])
        self.assertEqual(boxq.read_guards(fix / 'guards-pass-0ca25a24', 1, '', {})['class'], 'failed',
                         'without the list, the Linux-only failure of web-search-drift would fail every app item')
        o = boxq.read_guards(fix / 'guards-fail-3639a43c', 1, '', {'windows_only_guards': win[1]})
        self.assertEqual((o['class'], o['data']['failing_guards']), ('failed', ['finder-moved']))

    def test_the_guards_folder_comes_from_the_settings(self):
        (self.adir / 'config.local.json').write_text(json.dumps({'guards_dir': 'D:/x/guards'}), encoding='utf-8')
        self.assertEqual(boxq.guards_dir(), Path('D:/x/guards'))

    def test_appe2e_and_image_kinds_run_under_boxq(self):
        # 1. image kind builds app-e2e snapshot with BOXQ_JOB and all_accounts
        img_id = self.submit_app('image', tools_commit='local', image_repo='app-e2e', all_accounts='1')
        self.tick()
        rec = self.last()
        argv = rec['spec']['argv']
        self.assertEqual(argv[:6], ['bash', 'tools/daytona/py', '-m', 'shiru_bench.image', '--repo', 'app-e2e'])
        self.assertEqual(argv[argv.index('--commit') + 1], APP_SHA)
        self.assertEqual(argv[argv.index('--app-repo') + 1], str(boxq.app_repo()))
        self.assertEqual(rec['spec']['cwd'], str(boxq.server_repo()))
        self.assertEqual(rec['env']['BOXQ_JOB'], img_id)
        self.assertIn('a5', rec['env']['SHIRU_POOL_ACCOUNTS'])
        self.assertIn('a6', rec['env']['SHIRU_POOL_ACCOUNTS'])
        self.fake.finish(rec, 0, log='12:00:00 a5: snapshot ari-app-e2e-node22-1234567890: active in 95s\n')
        self.tick()
        r = self.result(img_id)
        self.assertEqual(r['class'], 'passed', r)
        self.assertIn('ari-app-e2e-node22-1234567890', r['detail'])

        # 2. appe2e kind invokes run_app_tests.py --kind e2e with working_tree & reads steps.json
        e2e_id = self.submit_app('appe2e', tools_commit='local', working_tree='1')
        self.tick()
        rec = self.last()
        argv = rec['spec']['argv']
        self.assertEqual(argv[:5], ['bash', 'tools/daytona/py', 'tools/daytona/run_app_tests.py', '--kind', 'e2e'])
        self.assertIn('--working-tree', argv)
        self.assertEqual(boxq.peak(self.running(e2e_id)), 8)
        self.end(0, [step('test:e2e:sync#1', CMD_A, calls=24), step('test:e2e:app#1', CMD_B, calls=56)])
        self.tick()
        r = self.result(e2e_id)
        self.assertEqual(r['class'], 'passed', r)
        self.assertIn('2/2 commands passed (80 checks)', r['detail'])
        self.assertIn('E2E_EXIT=0', ' '.join(boxq.proof_lines(self.q, 'app-item', [e2e_id])))


if __name__ == '__main__':
    unittest.main()
