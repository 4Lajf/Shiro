"""boxq's queue: submit, placement and the room ledger, time limits, adoption, retries, account health, stops by cause,
the control rerun, the PC lock, proof lines and status. Every outside call is the fake of boxq_fake.py."""
import gzip
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import FIX, MANIFEST_NEW, SHA, SHA2, TOOLS_SHA, TREE, Base, boxq  # noqa: E402

import stopflag  # noqa: E402

TOOL = Path(boxq.__file__)


def machine(mid, cpu, job, owner='ari-bench', state='started'):
    return {'id': mid, 'cpu': cpu, 'state': state, 'labels': {'owner': owner, 'job': job}}


class Submit(Base):
    def test_rename_and_id_by_tree_and_args(self):
        jid = self.submit()
        self.assertTrue(self.q.p('in', jid + '.json').exists())
        self.assertEqual(list(self.q.p('in').glob('*.tmp')), [])
        self.assertEqual(jid, boxq.job_id('suite', 'server', TREE, {'tools_commit': TOOLS_SHA}))
        self.assertEqual(self.submit(commit=SHA2), jid, 'same tree, same arguments: the same job')
        self.assertNotEqual(self.submit(boxes='3'), jid)
        self.assertNotEqual(self.submit(again='1'), jid)

    def test_unknown_argument_and_bad_local_command_refused(self):
        with self.assertRaises(boxq.Usage):
            self.submit(bxoes='3')
        with self.assertRaises(boxq.Usage):
            self.submit('local', cmd='python x.py')
        with self.assertRaises(boxq.Usage):
            self.submit('replay', pairs='p')

    def test_refused_while_stopped(self):
        stopflag.set_flag('heartbeat', 'silent', 'watcher')
        jid, line = self.q.submit('suite', 'server', SHA, {'tools_commit': TOOLS_SHA}, tree=TREE, full_commit=SHA)
        self.assertIsNone(jid)
        self.assertIn('stopped', line)

    def test_cli_submit_names_the_tree_of_a_real_commit(self):
        with tempfile.TemporaryDirectory() as d:
            repo = Path(d) / 'srv'
            repo.mkdir()
            run = lambda *a: subprocess.run(['git', '-C', str(repo)] + list(a), capture_output=True, text=True, check=True).stdout
            run('init', '-q')
            (repo / 'f.txt').write_text('x\n', encoding='utf-8')
            run('add', 'f.txt')
            run('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'c')
            sha, tree = run('rev-parse', 'HEAD').strip(), run('rev-parse', 'HEAD^{tree}').strip()
            env = dict(os.environ, AUTOPILOT_SERVER_REPO=str(repo))
            r = subprocess.run([sys.executable, str(TOOL), 'submit', '--kind', 'content', '--commit', sha, '--item', 'x'],
                               capture_output=True, text=True, env=env)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertEqual(r.stdout.strip(), boxq.job_id('content', 'server', tree, {}))
            r = subprocess.run([sys.executable, str(TOOL), 'status'], capture_output=True, text=True, env=env)
            self.assertIn('1 queued', r.stdout)
            self.assertIn('spend', r.stdout)
            r = subprocess.run([sys.executable, str(TOOL), 'wait', boxq.job_id('content', 'server', tree, {}),
                                '--timeout-min', '0'], capture_output=True, text=True, env=env)
            self.assertEqual(r.returncode, 8)

    def test_help_and_bad_usage(self):
        r = subprocess.run([sys.executable, str(TOOL), '--help'], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0)
        r = subprocess.run([sys.executable, str(TOOL), 'submit'], capture_output=True, text=True)
        self.assertEqual(r.returncode, 3)


class Flow(Base):
    def test_suite_passes_with_its_labels_and_account(self):
        seen = {}
        self.fake.on_spawn = lambda f, rec: seen.update(running=self.q.p('running', rec['env']['BOXQ_JOB'] + '.json').exists())
        jid = self.submit()
        self.tick()
        rec = self.last()
        self.assertTrue(seen['running'], 'running/<id>.json exists before any machine is asked for')
        env = rec['env']
        self.assertEqual(env['BOXQ_JOB'], jid)
        self.assertEqual(env['ARI_JOB_TAG'], 'bq' + jid[:10])
        self.assertEqual(env['SHIRU_POOL_ACCOUNTS'], 'a5')
        self.assertEqual(env['SHIRU_POOL_KEYFILES'], 'a5:key-5')
        argv = rec['spec']['argv']
        self.assertIn('--index-tests', argv)
        self.assertEqual(argv[argv.index('--deadline-min') + 1], '35')
        self.assertNotIn('--overlay', argv, 'the pin matches the commit\'s matcher code')
        wt = Path(rec['spec']['cwd'])
        self.assertTrue(wt.exists())
        self.finish_last(0, 'suite-pass-494f08b4', log=(FIX / 'suite-pass-494f08b4' / 'suite.log').read_text(encoding='utf-8'))
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed')
        self.assertEqual(r['account'], 'a5')
        self.assertEqual(r['spend_usd'], 0.041)
        for k in ('id', 'kind', 'class', 'detail', 'log', 'account', 'started', 'ended', 'spend_usd'):
            self.assertIn(k, r)
        self.assertFalse(wt.exists(), 'the job worktree is removed')

    def test_throwaway_pin_overlaid_never_committed(self):
        self.fake.show['src/shiru/MANIFEST.json'] = json.dumps(MANIFEST_NEW)
        jid = self.submit('compose')
        self.tick()
        argv = self.last()['spec']['argv']
        src, dest = argv[argv.index('--overlay') + 1].split('=', 1)
        self.assertEqual(dest, 'config/shiru-commit.json')
        pin = json.loads(Path(src).read_text(encoding='utf-8'))
        self.assertEqual(pin['shiruSource'], MANIFEST_NEW['commit'])
        self.assertEqual(pin['digest'], MANIFEST_NEW['digest'])
        self.assertFalse(any(c[:1] == ['git'] and 'commit' in c[2:3] for c in self.fake.calls))
        self.assertEqual(self.last()['env']['SHIRU_APP_REPO'], str(boxq.app_repo()))
        self.finish_last(0, 'compose-pass-494f08b4')
        self.tick()
        self.assertEqual(self.q.find(jid)[1]['infra'], 1, 'a report without the overlay line proves nothing: infra')

    def test_control_rerun_green_is_infra_with_a_finding_and_red_again_later_is_the_try(self):
        jid = self.submit()
        self.tick()
        self.finish_last(0, 'suite-fail-9bd5397d', log=(FIX / 'suite-fail-9bd5397d' / 'suite.log').read_text(encoding='utf-8'))
        self.tick()        # read: red -> control queued
        self.tick()        # control starts
        argv = self.last()['spec']['argv']
        self.assertEqual(argv[argv.index('--only') + 1], 'common/modules/torrentEpisodes.selftest.mjs')
        self.assertIn('--index-tests', argv)
        self.assertEqual(self.running(jid)['phase'], 'control')
        self.finish_last(0, 'suite-fail-ac10af08', log='')
        self.tick()
        j = self.q.find(jid)[1]
        self.assertEqual(j['infra'], 1)
        self.assertEqual(j['phase'], 'main')
        self.assertTrue(any('Intermittent red' in t and 'torrentEpisodes' in t for t in self.fake.ledger))
        rec = boxq.read_json(self.q.p('intermittent.json'))
        self.assertIn('common/modules/torrentEpisodes.selftest.mjs', rec)
        self.assertEqual(self.last()['env']['SHIRU_POOL_ACCOUNTS'], 'a6', 'the retry goes to the other account first')
        self.finish_last(0, 'suite-fail-9bd5397d', log=(FIX / 'suite-fail-9bd5397d' / 'suite.log').read_text(encoding='utf-8'))
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'failed')
        self.assertIn('intermittent', r['detail'])

    def test_control_red_again_is_failed(self):
        jid = self.submit()
        self.tick()
        log = (FIX / 'suite-fail-9bd5397d' / 'suite.log').read_text(encoding='utf-8')
        self.finish_last(0, 'suite-fail-9bd5397d', log=log)
        self.tick()
        self.tick()
        self.finish_last(1, 'suite-fail-9bd5397d', log=log)
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'failed')
        self.assertIn('control', r['detail'])

    def test_replay_crash_reruns_once_in_the_same_folder(self):
        jid = self.submit('replay', ctl='11382a6a', pairs='p.txt', frozen='fz', deadline_min='60')
        self.tick()
        rec = self.last()
        env, argv = rec['env'], rec['spec']['argv']
        self.assertEqual(argv[:3], ['bash', 'tools/daytona/weekend/ab.sh', boxq.job_tag(jid)])
        self.assertEqual(env['AB_WAIT_MIN'], '5')
        self.assertEqual(env['AB_DEADLINE_MIN'], '60')
        self.assertEqual(self.running(jid)['attempt']['limit_min'], 75)
        out = Path(env['AB_OUT'])
        name = boxq.job_tag(jid)
        for arm, src in (('ctl', 'replay-ready/after1113-later-ctl'), ('arm', 'replay-run/listtgt-onafix-failed-0548')):
            (out / ('%s-%s' % (name, arm))).mkdir(parents=True, exist_ok=True)
            (out / ('%s-%s' % (name, arm)) / 'run.json').write_bytes((FIX / src / 'run.json').read_bytes())
        self.finish_last(1)
        self.tick()
        self.assertEqual(self.running(jid)['phase'], 'rerun')
        self.assertEqual(self.running(jid)['infra'], 0, 'a crash rerun uses no retry')
        self.assertEqual(self.last()['env']['AB_OUT'], str(out))
        self.finish_last(1)
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'failed')

    def test_parity_crash_reruns_only_its_shards(self):
        jid = self.submit('parity', pack='pk', frozen='fz')
        self.tick()
        self.finish_last(1, 'parity/run-dbg6918-b8ce7ce')
        self.tick()
        argv = self.last()['spec']['argv']
        self.assertEqual(argv[argv.index('--only-shards') + 1], ','.join(str(i) for i in range(48)))
        self.assertEqual(argv[argv.index('--wait-min') + 1], '5')
        self.assertEqual(argv[argv.index('--deadline-min') + 1], '90')
        self.finish_last(0, 'parity/run-np27-next1113-638ff2c')
        out = Path(self.running(jid)['attempt']['out'])
        for slot in range(6):                     # the rerun's own result files (the real run.json lists 6 machines)
            with gzip.open(str(out / ('res-%d.jsonl.gz' % slot)), 'wt', encoding='utf-8') as f:
                f.write(json.dumps({'id': '%d:1' % slot, 'cause': 'same'}) + '\n')
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'ready', r)
        self.assertEqual(r['changed_rows'], 0)


class Room(Base):
    def test_free_is_quota_minus_the_larger_of_live_and_placed(self):
        self.fake.machines_by['a5'] = [machine('m1', 96, 'ri-other-x')]
        self.submit()
        self.tick()
        self.assertEqual(self.last()['env']['SHIRU_POOL_ACCOUNTS'], 'a6')

    def test_kind_limit_per_account(self):
        for i in range(5):
            self.submit(boxes='1', again=str(i))
        self.tick()
        accts = [r['env']['SHIRU_POOL_ACCOUNTS'] for r in self.fake.spawned]
        self.assertEqual(accts.count('a5'), 4)
        self.assertEqual(accts.count('a6'), 1)

    def test_placed_peaks_count_when_the_list_lags(self):
        self.submit('replay', ctl='c', pairs='p', frozen='f', machines='6')     # 48 vCPU
        self.submit('replay', ctl='c', pairs='p', frozen='f', machines='6', again='1')
        os.environ['BOXQ_UPLOAD_MB_S'] = '100'
        self.tick()
        accts = [r['env']['SHIRU_POOL_ACCOUNTS'] for r in self.fake.spawned]
        self.assertEqual(accts, ['a5', 'a5'])
        self.submit('replay', ctl='c', pairs='p', frozen='f', machines='2', again='2')   # 16 more: 96+16 > 100
        self.tick()
        self.assertEqual(self.fake.spawned[-1]['env']['SHIRU_POOL_ACCOUNTS'], 'a6')

    def test_a5_keeps_its_other_work_at_40_beside_a_full_check_counting_the_nightly_job(self):
        self.fake.machines_by['a5'] = [machine('n%d' % i, 4, 'ri-rolling-1114-%d' % i) for i in range(9)]   # 36 vCPU
        self.fake.machines_by['a5'].append(machine('g1', 24, 'ga-s1-x-1114'))       # the check's own machines
        fc = self.submit('fullcheck', tools_commit='t', prev_side='s7757bc1b', item='m1')
        self.fake.machines_by['a5'] += [machine('n9', 8, 'ri-rolling-1114-9')]        # nightly now 44
        self.submit(item='s1')
        self.tick()
        self.assertEqual([r['env'].get('SHIRU_POOL_ACCOUNTS') for r in self.fake.spawned], ['a6'])
        self.assertIsNotNone(self.queued(fc), 'the full check waits while a5 has 44 vCPU of other work')
        self.assertTrue(any('nightly' in l for l in self.q.lines))
        self.fake.machines_by['a5'] = [m for m in self.fake.machines_by['a5'] if m['id'] not in ('n9', 'n8')]   # 28
        self.tick()
        self.assertIsNotNone(self.running(fc))

    def test_upload_heavy_cap_and_pc_lock(self):
        self.submit('replay', ctl='c', pairs='p', frozen='f', machines='1')
        self.submit('replay', ctl='c', pairs='p', frozen='f', machines='1', again='1')
        import looks
        ok, line = looks.take(self.adir, 'coordinator', 'a look', 0, 'take')   # the real lock, as looks.py takes it
        self.assertTrue(ok, line)
        self.submit(item='light')
        self.tick()
        self.assertEqual([r['spec']['argv'][1] for r in self.fake.spawned], ['tools/daytona/py'],
                         'under the PC lock only the light job starts (the taking process is gone: the lock still holds)')
        self.at('2026-11-14T09:50:00+00:00')          # the holder's heartbeat is 50 min old: the lock is stale
        self.tick()
        self.assertEqual(sum(1 for r in self.fake.spawned if 'ab.sh' in ' '.join(r['spec']['argv'])), 1, 'one upload at a time')
        self.q.p('upload-rate.json').write_text(json.dumps({'mb_s': 45}))
        self.tick()
        self.assertEqual(sum(1 for r in self.fake.spawned if 'ab.sh' in ' '.join(r['spec']['argv'])), 2)

    def test_a_look_waiting_for_the_lock_holds_new_heavy_jobs(self):
        import looks
        self.submit('local', cmd='["python","-c","1"]')
        self.tick()
        self.assertEqual(len(self.fake.spawned), 1)
        seen = []
        real_sleep = looks.time.sleep

        def sleep(s):
            seen.append(self.q.pc_lock_wanted())
            self.finish_last(0)
            self.tick()                                # boxq's round while the look waits: the job ends, nothing new
            real_sleep(0)
        self.submit('replay', ctl='c', pairs='p', frozen='f', machines='1')
        looks.time.sleep = sleep
        try:
            ok, line = looks.take(self.adir, 'coordinator', 'a look', 1, 'take')
        finally:
            looks.time.sleep = real_sleep
        self.assertTrue(ok, line)
        self.assertEqual(seen[:1], [True], 'the wait is announced to the queue (state/pc.lock.want)')
        self.assertFalse(self.q.pc_lock_wanted(), 'gone once the lock is taken')
        self.assertFalse(any('ab.sh' in ' '.join(r['spec']['argv']) for r in self.fake.spawned))

    def test_one_local_job_at_a_time(self):
        a = self.submit('local', cmd='["python","-c","1"]')
        self.submit('local', cmd='["python","-c","2"]')
        self.tick()
        self.assertEqual(len(self.fake.spawned), 1)
        self.finish_last(0)
        self.tick()
        self.assertEqual(self.result(a)['class'], 'passed')
        self.assertEqual(len(self.fake.spawned), 2)

    def test_data_drive_floor(self):
        self.fake.free = 59.0
        self.submit()
        self.tick()
        self.assertEqual(self.fake.spawned, [])
        self.assertTrue(any('60 GB' in l for l in self.q.lines))


class Limits(Base):
    def test_time_limit_from_placement_stops_and_sweeps_by_label(self):
        jid = self.submit()
        self.tick()
        tag = 'bq' + jid[:10]
        self.fake.machines_by['a5'] = [machine('x1', 4, 'ri-selftests-%s-638ff2cf-1114-0900' % tag),
                                       machine('x2', 4, 'ri-selftests-someone-else-1114'),
                                       machine('x3', 2, 'coolify-compose-%s' % tag, owner='release-index')]
        self.at('2026-11-14T09:39:00+00:00')
        self.tick()
        self.assertEqual(self.fake.killed, [])
        self.at('2026-11-14T09:41:00+00:00')
        self.tick()
        self.assertEqual(len(self.fake.killed), 1)
        self.assertEqual(self.fake.deleted, [('a5', ['x1', 'x3'])])
        j = self.running(jid)
        self.assertEqual(j['infra'], 1)
        self.assertEqual(j['avoid'], ['a5'])
        self.assertEqual(j['attempt']['account'], 'a6')

    def test_adoption_and_a_dead_runner_requeued_without_a_retry(self):
        jid = self.submit()
        self.tick()
        job = self.running(jid)
        job['attempt']['tick_pid'] = -1          # started by an earlier boxq process
        self.q.save('running', job)
        self.tick()
        self.assertTrue(self.running(jid)['attempt'].get('adopted'))
        self.fake.alive_pids.clear()            # a PC restart: the runner is gone, no result
        self.fake.machines_by['a5'] = [machine('y1', 4, 'ri-selftests-bq%s-x' % jid[:10])]
        self.tick()
        j = boxq.read_json(self.q.p('in', jid + '.json')) or self.running(jid)
        self.assertEqual(j['infra'], 0, 'an interrupted job uses no retry')
        self.assertEqual(self.fake.deleted, [('a5', ['y1'])])

    def test_two_retries_then_stuck_with_one_finding(self):
        jid = self.submit()
        for i in range(3):
            self.at('2026-11-14T%02d:00:00+00:00' % (9 + i))
            self.tick()
            self.finish_last(1, None)
            self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'stuck')
        self.assertEqual(sum(1 for t in self.fake.ledger if 'stuck' in t), 1)

    def test_account_health_pauses_and_gives_retries_back(self):
        ids = [self.submit(again=str(i)) for i in range(3)]
        self.tick()
        self.assertEqual([r['env']['SHIRU_POOL_ACCOUNTS'] for r in self.fake.spawned], ['a5'] * 3)
        for rec in list(self.fake.spawned):
            self.fake.finish(rec, 1, into=None)
        self.tick()
        h = boxq.read_json(self.q.p('accounts.json'))
        self.assertTrue(h['a5'].get('paused_until'))
        for jid in ids:
            j = self.queued(jid) or self.running(jid)
            self.assertEqual(j['infra'], 0, 'the provider outage burns no retry')
        self.assertTrue(any('paused' in t for t in self.fake.ledger))
        self.assertTrue(all(r['env']['SHIRU_POOL_ACCOUNTS'] == 'a6' for r in self.fake.spawned[3:]))

    def test_a_pause_never_resets_the_hard_cap_on_attempts(self):
        # every machine failure is "given back" by an account pause (the loop of the paid run of 14 Nov 12:53):
        # the job still runs at most ATTEMPTS_MAX times, then is stuck
        self.q.note_infra = lambda acct, jid, detail: True
        jid = self.submit()
        for i in range(12):
            self.at('2026-11-14T%02d:%02d:00+00:00' % (9 + i // 6, (i % 6) * 10))
            self.tick()
            for j in self.q.jobs('running'):
                rec = next(r for r in self.fake.spawned if r['spec']['rc_file'] == j['attempt']['rc_file'])
                if not Path(rec['spec']['rc_file']).exists():
                    self.fake.finish(rec, 1)
            self.tick()
            if self.result(jid):
                break
        r = self.result(jid)
        self.assertEqual(r['class'], 'stuck', r)
        self.assertEqual(len(self.fake.spawned), boxq.ATTEMPTS_MAX)
        self.assertEqual(r['infra_retries'], 0, 'every retry was given back, and the cap still held')
        self.assertTrue(any('its cap' in t for t in self.fake.ledger))


class Stops(Base):
    def test_usage_stop_lets_queued_and_running_finish_and_another_cause_cancels(self):
        running = self.submit(item='r')
        self.tick()
        queued = self.submit(item='q', again='1')
        self.fake.machines_by['a5'] = [machine('m', 96, 'busy')]
        self.fake.machines_by['a6'] = [machine('m6', 100, 'busy')]
        self.tick()
        self.assertIsNotNone(self.queued(queued))
        self.at('2026-11-14T09:05:00+00:00')
        stopflag.set_flag('heartbeat', 'the coordinator is silent', 'watcher')
        self.fake.machines_by = {'a5': [], 'a6': []}
        self.tick()
        self.assertIsNotNone(self.running(queued), 'a check queued before the usage stop still starts')
        self.assertIsNotNone(self.running(running), 'and a running one goes on')
        jid, _ = self.q.submit('suite', 'server', SHA, {'again': '9', 'tools_commit': TOOLS_SHA}, tree=TREE, full_commit=SHA)
        self.assertIsNone(jid, 'nothing new under a usage stop')
        stopflag.set_flag('owner', 'STOP on the control branch', 'watcher')     # set-while-set: the cause is no longer pure usage
        self.tick()
        self.assertIsNone(self.running(running))
        self.assertEqual(self.queued(running)['infra'], 0, 'stopped by the flag, no retry used')
        self.assertIsNotNone(self.queued(queued), 'nothing starts under that stop')
        self.assertTrue(self.fake.killed)

    def test_three_broken_rounds_set_the_breaker(self):
        class Broken(boxq.Queue):
            def tick(self):
                raise RuntimeError('broken')
        q = Broken(self.fake, self.adir)
        for _ in range(3):
            rc, _ = boxq.one_round(q)
            self.assertEqual(rc, 4)
        flag = stopflag.read_flag()
        self.assertEqual(flag['cause'], 'boxq')

    def test_one_instance(self):
        boxq.write_json(self.q.p('boxq.lock'), {'pid': 4242, 'start': 1.0})
        self.fake.alive_pids.add(4242)
        rc, lines = boxq.one_round(self.q)
        self.assertIn('another boxq round', lines[0])
        self.fake.alive_pids.discard(4242)
        rc, lines = boxq.one_round(self.q)
        self.assertEqual(rc, 0)
        self.assertFalse(self.q.p('boxq.lock').exists())


class ProofAndStatus(Base):
    def done(self, kind, cls, **extra):
        jid = self.submit(kind, again=kind + cls, **extra) if kind != 'fullcheck' else self.submit(
            kind, tools_commit='t', again=cls)
        job = self.queued(jid)
        self.q.finish(job, 'in', cls, 'x', data=extra.get('data'))
        r = self.result(jid)
        if kind == 'compose':
            r['spend_usd'] = 0.03
            boxq.write_json(self.q.p('done', jid, 'result.json'), r)
        return jid

    def test_gate_exit_only_when_content_suite_and_compose_passed(self):
        ids = [self.done(k, 'passed') for k in ('content', 'suite', 'compose')]
        lines = boxq.proof_lines(self.q, 'p1', ids)
        self.assertTrue(any(l.startswith('GATE_EXIT=0') for l in lines), lines)
        ids[2] = self.done('compose', 'failed')
        lines = boxq.proof_lines(self.q, 'p1', ids)
        self.assertTrue(any(l.startswith('GATE_EXIT=1') for l in lines))

    def test_fullcheck_proof_and_reading_owed(self):
        jid = self.submit('fullcheck', tools_commit='t')
        job = self.queued(jid)
        self.q.finish(job, 'in', 'passed', 'verdict PASS', data={'server_job': 'gate-638ff2cf-1', 'side': 's638ff2cf_1',
                                                                 'reading_owed': True, 'owed': ['lostRows']})
        lines = boxq.proof_lines(self.q, 'm1', [jid])
        self.assertIn('FULLCHECK_EXIT=0 (server job gate-638ff2cf-1, side s638ff2cf_1; job %s)' % jid, lines)
        self.assertTrue(any(l.startswith('READING_OWED=1') for l in lines))

    def test_status_spend_lines(self):
        self.done('compose', 'passed')
        self.done('content', 'passed')
        lines = boxq.status_lines(self.q.snapshot(), self.q)
        spend = [l for l in lines if l.startswith('spend')]
        self.assertTrue(spend and '$0.03' in spend[0], lines)
        self.assertTrue(any('not seen for 1 jobs' in l for l in lines))

    def test_cancel(self):
        jid = self.submit()
        rc, _ = self.q.cancel(jid)
        self.assertEqual(rc, 0)
        r = self.result(jid)
        self.assertEqual((r['class'], r.get('cancelled')), ('infra', True))


if __name__ == '__main__':
    unittest.main()
