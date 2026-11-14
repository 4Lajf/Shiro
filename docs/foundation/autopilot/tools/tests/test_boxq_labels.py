"""Exact job labels: boxq gives coolify_compose_test.py and run_load.py (both take --job-label since the server repo's
step 0) a label holding its job tag bq<id10>, and sweeps only the machine with exactly that label. The provider and the
tools are the fake of boxq_fake.py."""
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import SHA, Base, boxq  # noqa: E402

LABEL_RE = re.compile(r'[a-z0-9][a-z0-9._-]{0,62}')   # what both tools accept (their job_label())


def box(mid, job, owner='release-index'):
    return {'id': mid, 'cpu': 2, 'state': 'started', 'labels': {'owner': owner, 'job': job}}


class Labels(Base):
    def test_the_container_test_gets_the_label_and_only_that_box_is_swept(self):
        jid = self.submit('compose', item='s1')
        self.tick()
        argv = self.last()['spec']['argv']
        label = argv[argv.index('--job-label') + 1]
        self.assertEqual(label, 'compose-%s-1' % boxq.job_tag(jid))
        self.assertIn(boxq.job_tag(jid), label)
        self.assertTrue(LABEL_RE.fullmatch(label))
        acct = self.running(jid)['attempt']['account']
        self.fake.machines_by[acct] = [box('mine', label), box('other', 'compose-bq0000000000-1'),
                                       box('stale', 'coolify-compose-test'), box('bench', label, owner='someone-else')]
        self.at('2026-11-14T10:01:00+00:00')                  # over its 60 min limit: stopped, its box deleted
        self.tick()
        self.assertEqual(self.fake.deleted, [(acct, ['mine'])])
        j = self.running(jid) or self.queued(jid)
        self.assertIn('time limit', j['history'][-1]['detail'])

    def test_a_second_attempt_gets_its_own_label(self):
        jid = self.submit('compose')
        self.tick()
        first = self.last()['spec']['argv']
        self.at('2026-11-14T10:01:00+00:00')
        self.tick()
        self.at('2026-11-14T10:02:00+00:00')
        self.tick()
        second = self.last()['spec']['argv']
        self.assertNotEqual(first[first.index('--job-label') + 1], second[second.index('--job-label') + 1])
        self.assertTrue(second[second.index('--job-label') + 1].endswith('-2'))

    def test_the_load_run_gets_the_label(self):
        jid = self.submit('load', data='copy.tar.zst', item='s2')
        self.tick()
        argv = self.last()['spec']['argv']
        self.assertEqual(argv[:4], ['bash', 'tools/daytona/py', 'tools/load/run_load.py', '--data'])
        self.assertEqual(argv[argv.index('--commits') + 1], SHA)
        label = argv[argv.index('--job-label') + 1]
        self.assertEqual(label, 'load-%s-1' % boxq.job_tag(jid))
        self.assertTrue(LABEL_RE.fullmatch(label))
        self.assertEqual(self.running(jid)['attempt']['limit_min'], 7 + 30 + 15, 'the levels\' 7 min + set-up + 15')
        with self.assertRaises(boxq.Usage):
            self.submit('load')

    def test_a_load_result(self):
        jid = self.submit('load', data='copy.tar.zst')
        self.tick()
        out = Path(self.running(jid)['attempt']['out'])
        out.mkdir(parents=True, exist_ok=True)
        (out / 'run.json').write_text('{"labels": {"owner": "release-index", "job": "load-x"}, "commits": ["%s"], '
                                      '"results": {}}' % SHA, encoding='utf-8')
        self.finish_last(0)
        self.tick()
        self.assertEqual(self.result(jid)['class'], 'ready')

    def test_tools_without_the_option_are_still_swept_by_their_tag(self):
        jid = self.submit('suite')
        self.tick()
        acct = self.running(jid)['attempt']['account']
        tag = boxq.job_tag(jid)
        self.fake.machines_by[acct] = [box('s1', 'selftests-%s-0' % tag, owner='ari-bench'), box('s2', 'selftests-x-0', owner='ari-bench')]
        self.at('2026-11-14T09:41:00+00:00')
        self.tick()
        self.assertEqual(self.fake.deleted, [(acct, ['s1'])])


if __name__ == '__main__':
    unittest.main()
