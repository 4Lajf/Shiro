"""boxq's server full check: start, status reading by attempt, holds at 170 min, the process-group stop at 240 min,
the packing re-run, the pre-start holds. ssh, the tools and the provider are the fake of boxq_fake.py."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import FIX, SHA, TOOLS_SHA, Base, boxq  # noqa: E402


def status(name):
    return 0, (FIX / 'fullcheck' / name).read_text(encoding='utf-8')


def verdict(name):
    return (FIX / 'fullcheck' / name).read_text(encoding='utf-8')


class Fullcheck(Base):
    def start(self, **args):
        args.setdefault('tools_commit', TOOLS_SHA)
        args.setdefault('prev_side', 's7757bc1b')
        jid = self.submit('fullcheck', item='m1', **args)
        self.tick()
        rec = self.last()
        self.finish_last(0)
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'server')
        return jid, rec

    def test_start_command_and_environment(self):
        jid, rec = self.start(allowlist_upto='43')
        argv = rec['spec']['argv']
        self.assertEqual(argv[:4], ['bash', 'tools/daytona/server_job.sh', 'gate', SHA])
        self.assertEqual(argv[argv.index('--job') + 1], 'gate-638ff2cf-1')
        self.assertEqual(argv[argv.index('--side') + 1], 's638ff2cf-1')
        self.assertEqual(argv[argv.index('--prev-side') + 1], 's7757bc1b')
        self.assertEqual(argv[argv.index('--allowlist-upto') + 1], '43')
        self.assertEqual(rec['env']['RI_HEAVY_MAX_MIN'], '250')
        adds = [c for c in self.fake.calls if c[:1] == ['git'] and c[2:4] == ['worktree', 'add']]
        self.assertEqual(adds[-1][-1], TOOLS_SHA, 'the tools come from the pinned tools commit')
        self.assertEqual(self.running(jid)['free_disk_gb'], 50.0)

    def test_pass_with_no_lost_rows(self):
        jid, _ = self.start()
        self.fake.status = status('status-pass.txt')
        self.fake.server_replies = [('verdict/gate-all-', 0, verdict('verdict-pass-prev0.json'))]
        self.at('2026-11-14T10:10:00+00:00')
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', r['detail'])
        self.assertNotIn('reading_owed', r)
        self.assertEqual(r['server_job'], 'gate-638ff2cf-1')

    def test_pass_with_lost_rows_owes_a_reading(self):
        jid, _ = self.start()
        self.fake.status = status('status-pass.txt')
        self.fake.server_replies = [('verdict/gate-all-', 0, verdict('verdict-pass-prev-lost.json'))]
        self.at('2026-11-14T10:10:00+00:00')
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed')
        self.assertTrue(r['reading_owed'])
        self.assertIn('lost 3', r['owed'][0])

    def test_missing_verdict_file_owes_a_reading(self):
        jid, _ = self.start()
        self.fake.status = status('status-pass.txt')
        self.at('2026-11-14T10:10:00+00:00')
        self.tick()
        self.assertTrue(self.result(jid)['reading_owed'])

    def test_fail(self):
        jid, _ = self.start()
        self.fake.status = status('status-fail.txt')
        self.at('2026-11-14T10:10:00+00:00')
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'failed')

    def test_an_old_attempts_record_is_ignored(self):
        jid, _ = self.start()
        self.fake.status = status('status-old-exit.txt')
        self.at('2026-11-14T09:30:00+00:00')
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'server')
        self.assertEqual(self.running(jid)['attempt']['attempt_id'], '20261114T090000Z-4711')

    def test_early_exit_4_waits_without_a_retry(self):
        jid, _ = self.start()
        self.fake.status = status('status-early4.txt')
        self.at('2026-11-14T09:10:00+00:00')
        self.tick()
        j = self.queued(jid)
        self.assertEqual((j['infra'], j['lost']), (0, 0))
        self.assertTrue(j['not_before'])

    def test_a_failed_step_runs_the_same_job_name_again(self):
        jid, _ = self.start()
        self.fake.status = status('status-code1-step.txt')
        self.at('2026-11-14T09:40:00+00:00')
        self.tick()
        j = self.running(jid) or self.queued(jid)
        self.assertEqual(j['infra'], 1)
        self.assertEqual(self.last()['spec']['argv'][self.last()['spec']['argv'].index('--job') + 1], 'gate-638ff2cf-1')

    def test_hold_codes(self):
        for i, name in enumerate(('status-code5.txt', 'status-code2-prev.txt')):
            if i:
                self.tearDown()
                self.setUp()
            jid, _ = self.start()
            self.fake.status = status(name)
            self.at('2026-11-14T09:10:00+00:00')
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
        self.tick()
        self.finish_last(2, log='job gate-638ff2cf-1 was started at other tools than 2978a0b7: use another --job')
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'hold')

    def test_hold_at_170_clears_when_the_exit_record_appears(self):
        jid, _ = self.start()
        self.fake.status = status('status-running.txt')
        self.at('2026-11-14T11:51:00+00:00')
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'hold')
        self.assertEqual(sum(1 for t in self.fake.ledger if 'over 170 min' in t), 1)
        self.at('2026-11-14T11:56:00+00:00')
        self.tick()
        self.assertEqual(sum(1 for t in self.fake.ledger if 'over 170 min' in t), 1, 'one finding')
        self.fake.status = status('status-fail.txt')
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'failed')

    def test_stop_at_240_only_after_the_lock_is_free(self):
        jid, _ = self.start()
        self.fake.status = status('status-running.txt')
        self.at('2026-11-14T13:01:00+00:00')
        self.fake.server_replies = [('kill -TERM', 0, 'stopped group 4711'), ('flock -n', 0, 'LOCK-HELD')]
        self.tick()
        self.assertTrue(any('kill -TERM -- -"$pg"' in s and '/data/jobs/gate-638ff2cf-1' in s for s in self.fake.server_calls))
        self.assertEqual(self.running(jid)['state'], 'stopping')
        self.fake.status = status('status-gone.txt')
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'hold', 'the lock is still held: hold, nothing swept')
        self.assertTrue(any('lock is still held' in t for t in self.fake.ledger))
        self.assertEqual(self.fake.deleted, [])
        self.fake.machines_by['a5'] = [{'id': 'b1', 'cpu': 4, 'state': 'started', 'labels': {'owner': 'ari-bench', 'job': 'ga-s638ff2cf-1-x'}},
                                       {'id': 'b2', 'cpu': 4, 'state': 'started', 'labels': {'owner': 'ari-bench', 'job': 'ri-rolling-1'}}]
        self.fake.server_replies = [('flock -n', 0, 'LOCK-FREE'), ('box-labels', 0, 'ga-s638ff2cf-1-x\n')]
        self.tick()
        self.assertEqual(self.fake.deleted, [('a5', ['b1'])])
        j = self.running(jid) or self.queued(jid)
        self.assertEqual(j['infra'], 1)
        self.assertNotIn('group_stop', j.get('attempt') or {})

    def test_no_record_and_no_process_runs_the_same_name_again_then_stuck(self):
        jid, _ = self.start()
        self.fake.status = status('status-gone.txt')
        for i in range(3):
            self.at('2026-11-14T%02d:10:00+00:00' % (9 + 2 * i))
            self.tick()
            if self.queued(jid):
                self.at('2026-11-14T%02d:20:00+00:00' % (9 + 2 * i))
                self.tick()
                self.finish_last(0)
                self.tick()
        self.at('2026-11-14T16:10:00+00:00')
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'stuck')

    def test_missing_packing_reruns_the_same_job_twice_then_holds(self):
        jid, _ = self.start()
        self.fake.status = status('status-pass-no-archive.txt')
        self.fake.server_replies = [('verdict/gate-all-', 0, verdict('verdict-pass-prev0.json'))]
        self.at('2026-11-14T10:10:00+00:00')
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'passed', 'it still lands')
        self.assertIn('packing is missing', r['detail'])
        arch = jid + '-archive'
        nxt = self.submit('fullcheck', tools_commit=TOOLS_SHA, again='next', item='m2')
        base = status('status-pass-no-archive.txt')[1]
        for n, (start, end) in enumerate((('10:11', '10:15'), ('10:31', '10:35'))):
            self.at('2026-11-14T%s:00+00:00' % start)
            self.tick()
            self.assertIsNotNone(self.running(arch), 'the packing run goes first')
            self.assertIsNotNone(self.queued(nxt))
            argv = self.last()['spec']['argv']
            self.assertEqual(argv[argv.index('--job') + 1], 'gate-638ff2cf-1', 'the same job name: it resumes')
            self.finish_last(0)
            self.tick()
            # This run's own attempt: a new marker and an exit record written after its start, still no archive.done.
            text = base.replace('20261114T090000Z-4711', 'A%d' % n).replace('2026-11-14T09:00:00Z', '2026-11-14T%s:10Z' % start)
            self.fake.status = (0, text.replace('2026-11-14T10:08:41Z', '2026-11-14T%s:00Z' % end))
            self.at('2026-11-14T%s:30+00:00' % end)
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
        jid, _ = self.start()
        rc, line = self.q.cancel(jid)
        self.assertEqual(rc, 1)
        import stopflag
        stopflag.set_flag('owner', 'STOP', 'watcher')
        self.fake.status = status('status-running.txt')
        self.at('2026-11-14T09:30:00+00:00')
        self.tick()
        self.assertEqual(self.running(jid)['state'], 'server', 'a server full check finishes under any stop')


if __name__ == '__main__':
    unittest.main()
