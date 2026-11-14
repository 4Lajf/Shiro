"""boxq's server full check: start, status reading by attempt, holds at 170 min, the process-group stop at 240 min,
the packing re-run, the pre-start holds. ssh, the tools and the provider are the fake of boxq_fake.py; the status and
start outputs it answers with are the server repo's real scripts' own (fixtures/boxq/fullcheck/make-status.mjs)."""
import json
import re
import sys
import unittest
from datetime import timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import FIX, SHA, TOOLS_SHA, Base, boxq  # noqa: E402

FC = FIX / 'fullcheck'


def status(name):
    return 0, (FC / ('status-%s.txt' % name)).read_text(encoding='utf-8')


def start_out(name):
    p = FC / ('start-%s.out' % name)
    return p.read_text(encoding='utf-8') if p.exists() else ''


def verdict(name):
    return (FC / name).read_text(encoding='utf-8')


def marker(name):
    """(attempt id, its start time) of the newest attempt in a status output."""
    found = re.findall(r'^== attempt (\S+) start (\S+)$', status(name)[1], re.M)
    return found[-1][0], boxq.parse_time(found[-1][1])


def when(name, minutes):
    return boxq.iso(marker(name)[1] + timedelta(minutes=minutes))


class Fullcheck(Base):
    def start(self, name='pass', **args):
        """The check started (its start command's real output), the clock a minute before its attempt line."""
        args.setdefault('tools_commit', TOOLS_SHA)
        args.setdefault('prev_side', 's7757bc1b')
        self.at(when(name, -1))
        jid = self.submit('fullcheck', item='m1', **args)
        self.tick()
        rec = self.last()
        self.finish_last(0, log=start_out(name))
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'server')
        return jid, rec

    def test_start_command_and_environment(self):
        jid, rec = self.start(allowlist_upto='43')
        argv = rec['spec']['argv']
        self.assertEqual(argv[:4], ['bash', 'tools/daytona/server_job.sh', 'gate', SHA])
        self.assertEqual(argv[argv.index('--job') + 1], 'gate-638ff2cf-1')
        self.assertEqual(argv[argv.index('--side') + 1], 's638ff2cf_1')
        # the gate's own rules (server cb3b9330): gate_all.py's --side [A-Za-z0-9_.]+ (a hyphen is refused, exit 1),
        # server_job.sh's job name [A-Za-z0-9._-]
        self.assertRegex(argv[argv.index('--side') + 1], r'^[A-Za-z0-9_.]+$')
        self.assertRegex(argv[argv.index('--job') + 1], r'^[A-Za-z0-9._-]+$')
        self.assertEqual(argv[argv.index('--prev-side') + 1], 's7757bc1b')
        self.assertEqual(argv[argv.index('--allowlist-upto') + 1], '43')
        self.assertEqual(rec['env']['RI_HEAVY_MAX_MIN'], '250')
        adds = [c for c in self.fake.calls if c[:1] == ['git'] and c[2:4] == ['worktree', 'add']]
        self.assertEqual(adds[-1][-1], TOOLS_SHA, 'the tools come from the pinned tools commit')
        self.assertEqual(self.running(jid)['free_disk_gb'], 50.0)

    def test_pass_with_no_lost_rows(self):
        jid, _ = self.start()
        self.assertEqual(self.running(jid)['attempt']['attempt_id'], marker('pass')[0], 'the id the start printed')
        self.fake.status = status('pass')
        self.fake.server_replies = [('verdict/gate-all-s638ff2cf_1.json', 0, verdict('verdict-pass-prev0.json'))]
        self.at(when('pass', 70))
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', r['detail'])
        self.assertNotIn('reading_owed', r)
        self.assertNotIn('packing is missing', r['detail'])
        self.assertEqual(r['server_job'], 'gate-638ff2cf-1')
        self.assertFalse(any('keep-prev' in a for a in self.fake.spawned[0]['spec']['argv']),
                         'a PASS keeps only the new side (the server\'s default)')

    def test_the_result_carries_its_attempt_and_counts_it(self):
        # paid run 3 (14 Nov): the job file held attempt_id 20261114T122443Z-44455-17548, the result said attempts: 0
        jid, _ = self.start()
        self.fake.status = status('pass')
        self.fake.server_replies = [('verdict/gate-all-s638ff2cf_1.json', 0, verdict('verdict-pass-prev0.json'))]
        self.at(when('pass', 70))
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', r['detail'])
        self.assertEqual(r['attempts'], 1)
        self.assertEqual(r['attempt_id'], marker('pass')[0])

    def test_a_failed_check_also_carries_its_attempt(self):
        jid, _ = self.start('fail', allowlist_upto='43')
        self.fake.status = status('fail')
        self.at(when('fail', 70))
        self.tick()
        r = self.result(jid)
        self.assertEqual((r['class'], r['attempts']), ('failed', 1))
        self.assertEqual(r['attempt_id'], marker('fail')[0])

    def test_pass_with_lost_rows_owes_a_reading(self):
        jid, _ = self.start()
        self.fake.status = status('pass')
        self.fake.server_replies = [('verdict/gate-all-s638ff2cf_1.json', 0, verdict('verdict-pass-prev-lost.json'))]
        self.at(when('pass', 70))
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed')
        self.assertTrue(r['reading_owed'])
        self.assertIn('lost 3', r['owed'][0])

    def test_missing_verdict_file_owes_a_reading(self):
        jid, _ = self.start()
        self.fake.status = status('pass')
        self.at(when('pass', 70))
        self.tick()
        self.assertTrue(self.result(jid)['reading_owed'])

    def test_fail(self):
        jid, _ = self.start('fail', allowlist_upto='43')
        self.fake.status = status('fail')
        self.at(when('fail', 70))
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'failed')

    def test_an_old_attempts_record_is_ignored(self):
        # exit.json is an earlier attempt's (a failed step, code 1); this attempt met the held lock (early exit 4)
        jid, _ = self.start('old-exit')
        self.fake.status = status('old-exit')
        self.at(when('old-exit', 3))
        self.tick()
        j = self.queued(jid)
        self.assertEqual((j['infra'], j['lost']), (0, 0), 'not the old attempt\'s code 1')
        self.assertIn('exit 4', j['history'][-1]['detail'])

    def test_early_exit_4_waits_without_a_retry(self):
        jid, _ = self.start('early4')
        self.fake.status = status('early4')
        self.at(when('early4', 3))
        self.tick()
        j = self.queued(jid)
        self.assertEqual((j['infra'], j['lost']), (0, 0))
        self.assertTrue(j['not_before'])

    def test_early_exit_6_is_infra_with_its_reason(self):
        jid, _ = self.start('early6')
        self.fake.status = status('early6')
        self.at(when('early6', 3))
        self.tick()
        j = self.running(jid) or self.queued(jid)
        self.assertEqual(j['infra'], 1)
        self.assertIn('would not lead its own process group', j['history'][-1]['detail'])
        self.assertEqual(j['history'][-1]['class'], 'infra')

    def test_a_failed_step_runs_the_same_job_name_again(self):
        jid, _ = self.start('code1-step')
        self.fake.status = status('code1-step')
        self.at(when('code1-step', 3))
        self.tick()
        j = self.running(jid) or self.queued(jid)
        self.assertEqual(j['infra'], 1)
        self.assertEqual(self.last()['spec']['argv'][self.last()['spec']['argv'].index('--job') + 1], 'gate-638ff2cf-1')

    def test_a_check_that_refused_its_own_side_is_refused_and_started_once(self):
        # the paid run of 14 Nov 12:53: exit 1 at the sides step; the job log names gate_all.py's own refusal
        jid, _ = self.start('code1-step')
        self.fake.status = status('code1-step')
        self.fake.server_replies = [('job.log', 0, 'gate sides s28842cf1-1\n--side must be a plain prefix (letters/digits/_/.)\n')]
        for m in (3, 15, 30, 60):
            self.at(when('code1-step', m))
            self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'refused', r)
        self.assertIn('--side must be a plain prefix', r['detail'])
        self.assertEqual(len(self.fake.spawned), 1, 'started on the live server once')
        self.assertEqual(boxq.read_json(self.q.p('accounts.json'), {}) or {}, {}, 'no account-health count')
        self.assertEqual(sum(1 for t in self.fake.ledger if 'refused its own arguments' in t), 1)

    def test_failing_steps_never_count_on_the_account_and_never_restart_within_10_minutes(self):
        jid, _ = self.start('code1-step')
        self.fake.status = status('code1-step')
        starts = []
        for m in range(3, 120, 1):
            self.at(when('code1-step', m))
            n = len(self.fake.spawned)
            self.tick()
            if len(self.fake.spawned) > n:
                starts.append(m)
                self.finish_last(0, log=start_out('code1-step'))
                self.tick()
            if self.result(jid):
                break
        self.assertEqual(self.result(jid)['class'], 'stuck')
        self.assertEqual(len(starts), 2, 'resumed under the same job name at most twice')
        self.assertTrue(all(b - a >= 10 for a, b in zip([-1] + starts, starts)), starts)
        h = boxq.read_json(self.q.p('accounts.json'), {}) or {}
        self.assertFalse((h.get('a5') or {}).get('infra'), 'a full check never counts toward account health')
        self.assertFalse((h.get('a5') or {}).get('paused_until'))

    def test_hold_codes(self):
        for i, name in enumerate(('code5', 'code2-prev')):
            if i:
                self.tearDown()
                self.setUp()
            jid, _ = self.start(name)
            self.fake.status = status(name)
            self.at(when(name, 3))
            self.tick()
            self.assertEqual(self.result(jid)['class'], 'hold', name)
            self.assertTrue(boxq.read_json(self.q.p('fullcheck-hold.json'))['final'])
            nxt = self.submit('fullcheck', tools_commit=TOOLS_SHA, again='x')
            self.tick()
            self.assertIsNotNone(self.queued(nxt), 'the matcher\'s full checks pause until clear-hold')

    def test_start_codes(self):
        jid = self.submit('fullcheck', tools_commit=TOOLS_SHA)
        self.tick()
        self.finish_last(4)
        self.tick()
        self.assertEqual(self.queued(jid)['infra'], 0)
        self.at('2026-11-14T09:06:00+00:00')
        n = len(self.fake.spawned)
        self.tick()
        self.assertEqual(len(self.fake.spawned), n, 'never started again within 10 minutes')
        self.at('2026-11-14T09:11:00+00:00')
        self.tick()
        self.assertEqual(len(self.fake.spawned), n + 1)
        self.finish_last(2, log='job gate-638ff2cf-1 was started at other tools than 2978a0b7: use another --job')
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'hold')

    def test_hold_at_170_clears_when_the_exit_record_appears(self):
        jid, _ = self.start('running')
        self.fake.status = status('running')
        self.at(when('running', 172))
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'hold')
        self.assertEqual(sum(1 for t in self.fake.ledger if 'over 170 min' in t), 1)
        self.at(when('running', 177))
        self.tick()
        self.assertEqual(sum(1 for t in self.fake.ledger if 'over 170 min' in t), 1, 'one finding')
        self.fake.status = status('running-then-fail')        # the same attempt ends with its FAIL
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'failed')

    def test_stop_at_240_only_after_the_lock_is_free(self):
        jid, _ = self.start('running')
        self.fake.status = status('running')
        self.at(when('running', 242))
        self.fake.server_replies = [('kill -TERM', 0, 'stopped group 4711'), ('flock -n', 0, 'LOCK-HELD')]
        self.tick()
        self.assertTrue(any('kill -TERM -- -"$pg"' in s and '/data/jobs/gate-638ff2cf-1' in s for s in self.fake.server_calls))
        self.assertEqual(self.running(jid)['state'], 'stopping')
        self.fake.status = status('gone')
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'hold', 'the lock is still held: hold, nothing swept')
        self.assertTrue(any('lock is still held' in t for t in self.fake.ledger))
        self.assertEqual(self.fake.deleted, [])
        self.fake.machines_by['a5'] = [{'id': 'b1', 'cpu': 4, 'state': 'started', 'labels': {'owner': 'ari-bench', 'job': 'ga-s638ff2cf_1-x'}},
                                       {'id': 'b2', 'cpu': 4, 'state': 'started', 'labels': {'owner': 'ari-bench', 'job': 'ri-rolling-1'}}]
        self.fake.server_replies = [('flock -n', 0, 'LOCK-FREE'), ('box-labels', 0, 'ga-s638ff2cf_1-x\n')]
        self.tick()
        self.assertEqual(self.fake.deleted, [('a5', ['b1'])])
        j = self.running(jid) or self.queued(jid)
        self.assertEqual(j['infra'], 1)
        self.assertNotIn('group_stop', j.get('attempt') or {})

    def test_no_record_and_no_process_runs_the_same_name_again_then_stuck(self):
        jid, _ = self.start('gone')
        self.fake.status = status('gone')
        for i in range(3):
            self.at(when('gone', 10 + 120 * i))
            self.tick()
            if self.queued(jid):
                self.at(when('gone', 20 + 120 * i))
                self.tick()
                self.finish_last(0)
                self.tick()
        self.at(when('gone', 430))
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'stuck')

    def test_missing_packing_reruns_the_same_job_twice_then_holds(self):
        jid, _ = self.start('pass-no-archive')
        self.fake.status = status('pass-no-archive')
        self.fake.server_replies = [('verdict/gate-all-s638ff2cf_1.json', 0, verdict('verdict-pass-prev0.json'))]
        self.at(when('pass-no-archive', 70))
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', 'it still lands')
        self.assertIn('packing is missing', r['detail'])
        arch = jid + '-archive'
        nxt = self.submit('fullcheck', tools_commit=TOOLS_SHA, again='next', item='m2')
        for n, name in enumerate(('pass-no-archive-2', 'pass-no-archive-3')):
            self.at(when('pass-no-archive', 71 + 20 * n))
            self.tick()
            self.assertIsNotNone(self.running(arch), 'the packing run goes first')
            self.assertIsNotNone(self.queued(nxt))
            argv = self.last()['spec']['argv']
            self.assertEqual(argv[argv.index('--job') + 1], 'gate-638ff2cf-1', 'the same job name: it resumes')
            self.finish_last(0, log=start_out(name))       # this run's own attempt: the server's real second and third
            self.tick()
            self.fake.status = status(name)
            self.at(when('pass-no-archive', 75 + 20 * n))
            self.tick()
        self.assertEqual(self.result(arch)['class'], 'hold')
        self.assertTrue(boxq.read_json(self.q.p('fullcheck-hold.json'))['final'])
        self.assertIsNotNone(self.queued(nxt), 'the next full check waits for the packing')

    def test_low_server_disk_holds_until_it_clears(self):
        self.fake.server_replies = [('df -Pk', 0, str(25 * 1048576))]
        jid = self.submit('fullcheck', tools_commit=TOOLS_SHA)
        self.tick()
        self.assertIsNotNone(self.queued(jid))
        h = boxq.read_json(self.q.p('fullcheck-hold.json'))
        self.assertIn('25.0 GB', h['why'])
        self.assertFalse(h['final'])
        self.fake.server_replies = []
        self.tick()
        self.assertIsNotNone(self.running(jid))
        self.assertFalse(self.q.p('fullcheck-hold.json').exists())

    def test_ssh_failure_holds(self):
        self.fake.server_replies = [('df -Pk', 255, '')]
        jid = self.submit('fullcheck', tools_commit=TOOLS_SHA)
        self.tick()
        self.assertIsNotNone(self.queued(jid))
        self.assertIn('ssh', boxq.read_json(self.q.p('fullcheck-hold.json'))['why'])

    def test_a_starting_check_is_not_killed_by_a_stop(self):
        import stopflag
        jid = self.submit('fullcheck', tools_commit=TOOLS_SHA)
        self.tick()
        stopflag.set_flag('owner', 'STOP', 'watcher')
        self.tick()
        self.assertEqual(self.fake.killed, [])
        self.finish_last(0)
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'server')

    def test_a_running_check_is_not_cancelled(self):
        jid, _ = self.start('running')
        rc, line = self.q.cancel(jid)
        self.assertEqual(rc, 1)
        import stopflag
        stopflag.set_flag('owner', 'STOP', 'watcher')
        self.fake.status = status('running')
        self.at(when('running', 30))
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'server', 'a server full check finishes under any stop')


if __name__ == '__main__':
    unittest.main()
