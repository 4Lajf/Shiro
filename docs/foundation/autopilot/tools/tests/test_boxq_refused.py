"""A tool's own refusal (exit 2, an argument error, no run record, no machine) is the class "refused": no retry, not
counted against the account's health, one ledger finding, the item waits; `boxq.py wait` exits 9. The paid run of
14 Nov 12:19-12:21 counted three such refusals as machine failures and paused account a5 for 30 minutes. The usage
text below is run_selftests.py's own (from that run's log, the overlay's path shortened)."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import FIX, Base, boxq  # noqa: E402

USAGE = ('usage: run_selftests.py [-h] [--commit COMMIT] --out OUT [--boxes BOXES]\n'
         '                        [--jobs JOBS] [--max-spend MAX_SPEND]\n'
         '                        [--deadline-min DEADLINE_MIN] [--ttl TTL]\n'
         '                        [--test-timeout-s TEST_TIMEOUT_S] [--only ONLY]\n'
         '                        [--no-check] [--index-tests] [--job-tag JOB_TAG]\n'
         'run_selftests.py: error: unrecognized arguments: --overlay state/boxq/overlay/x/shiru-commit.json=config/shiru-commit.json\n')


def machine(mid, job, owner='ari-bench'):
    return {'id': mid, 'cpu': 4, 'state': 'started', 'labels': {'owner': owner, 'job': job}}


class Refused(Base):
    def test_a_usage_error_is_refused_not_infra_and_three_do_not_pause_the_account(self):
        jids = []
        for n in range(3):
            jid = self.submit('suite', again=str(n), item='m%d' % n)
            jids.append(jid)
            self.tick()
            self.finish_last(2, log=USAGE)
            self.tick()
            r = self.result(jid)
            self.assertEqual(r['class'], 'refused', r)
            self.assertIn('unrecognized arguments: --overlay', r['detail'])
            self.assertEqual((r['attempts'], r['infra_retries']), (1, 0), 'no retry')
        health = boxq.read_json(self.q.p('accounts.json'), {}) or {}
        self.assertFalse(any((v or {}).get('infra') for v in health.values()), 'no account-health count')
        self.assertFalse(any((v or {}).get('paused_until') for v in health.values()), 'no account paused')
        self.assertEqual(sum(1 for t in self.fake.ledger if 'refused its own arguments' in t), 3, 'one finding each')
        self.tick()
        self.assertEqual(sum(1 for t in self.fake.ledger if 'refused its own arguments' in t), 3)
        self.assertTrue(all(self.queued(j) is None and self.running(j) is None for j in jids), 'nothing requeued')

    def test_wait_exits_9(self):
        jid = self.submit('compose')
        self.tick()
        self.finish_last(2, log='12:19:25 refused: --overlay a=b: no file a\n')
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'refused')
        rc = boxq.cmd_wait(self.q, type('A', (), {'id': jid, 'chat': None, 'timeout_min': 0.01, 'poll': 0.01})())
        self.assertEqual(rc, 9)
        self.assertNotIn(9, [v for k, v in boxq.EXIT_BY_CLASS.items() if k != 'refused'], 'its own exit code')

    def test_an_exit_2_with_a_run_record_or_a_machine_is_not_a_refusal(self):
        jid = self.submit('compose', item='a')
        self.tick()
        out = Path(self.running(jid)['attempt']['out'])
        out.mkdir(parents=True, exist_ok=True)
        (out / 'run.json').write_text((FIX / 'compose-infra-3c1a80d3' / 'run.json').read_text(encoding='utf-8'), encoding='utf-8')
        self.finish_last(2, log='refused: something\n')
        self.tick()
        j = self.running(jid) or self.queued(jid)
        self.assertIsNotNone(j, 'read by its own reader (infra, retried), not refused')
        self.assertEqual(j['history'][-1]['class'], 'infra')
        jid2 = self.submit('suite', item='b')
        self.tick()
        acct = self.running(jid2)['attempt']['account']
        self.fake.machines_by[acct] = [machine('m1', 'selftests-%s-0' % boxq.job_tag(jid2))]
        self.finish_last(2, log=USAGE)
        self.tick()
        self.assertNotEqual((self.result(jid2) or {}).get('class'), 'refused', 'a machine was made: not a refusal')

    def test_the_train_lets_a_refused_place_wait(self):
        sys.path.insert(0, str(Path(boxq.__file__).parent))
        import train
        (self.q.p('done', 'r1')).mkdir(parents=True)
        (self.q.p('done', 'r1', 'result.json')).write_text(json.dumps({'id': 'r1', 'class': 'refused'}), encoding='utf-8')
        st = train.place_state(self.adir, {'item': 'x', 'commit': 'c' * 40, 'checks': ['suite'], 'jobs': {'suite': 'r1'}})
        # "stalled": not failed, not a try; the place waits and the coordinator is told once (train.py tick_repo)
        self.assertEqual(st, {'suite': 'stalled'}, 'not failed, not a try: the item waits')


if __name__ == '__main__':
    unittest.main()
