"""The train against the real job queue: train.py's own `boxq.py submit` call (its train form: --kind --repo --commit
--item --control --prev, the job id taken from the last word printed) runs the real boxq.py, which queues real job
files; boxq's own rounds (in this process) then run them with only the outside tools faked (git worktrees, the
machines, ssh: boxq_fake.Fake), and the train reads the real result.json files and lands. Nothing between the train and
the queue is a fake. Throwaway repos and folders (trainfix.py); never a real repo, queue or rented machine."""
import gzip
import json
import os
import re
import subprocess
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trainfix import TrainCase, TOOLS  # noqa: E402
from boxq_fake import FIX, Fake  # noqa: E402

sys.path.insert(0, str(TOOLS))
import boxq  # noqa: E402
import train  # noqa: E402

TOOLS_COMMIT = '2978a0b7' + '0' * 32


class RealQueue(TrainCase):
    def setUp(self):
        super().setUp()
        self.env.pop('AUTOPILOT_BOXQ', None)          # the train calls the real boxq.py
        t = Path(self.tmp.name)
        pool = t / 'pool.env'
        pool.write_text('SHIRU_POOL_ACCOUNTS=a5,a6\nSHIRU_POOL_KEYFILES=a5:key-5,a6:key-6\nBOXQ_ONLY=1\n', encoding='utf-8')
        self.qenv = {'AUTOPILOT_DIR': str(self.adir), 'AUTOPILOT_SERVER_REPO': str(self.server),
                     'BOXQ_WT_ROOT': str(t / 'wt'), 'BOXQ_OUT_ROOT': str(t / 'out'), 'BOXQ_AB_OUT': str(t / 'ab'),
                     'SHIRU_POOL_ENV': str(pool), 'BOXQ_UPLOAD_MB_S': '100'}
        self.env.update(self.qenv)
        self.config(boxq_tools_commit=TOOLS_COMMIT, boxq_replay_pairs='pairs.txt', boxq_replay_frozen='frozen-r9',
                    boxq_parity_pack='parity27', boxq_parity_frozen='frozen-r9', boxq_first_prev_side='s7757bc1b')
        self.fake = Fake()

    # boxq's own round, in this process, with only the outside tools faked
    def round(self):
        with mock.patch.dict(os.environ, self.qenv):
            os.environ.pop('AUTOPILOT_NOW', None)
            q = boxq.Queue(self.fake, self.adir)
            q.tick()
            return q

    def queued(self, jid):
        return json.loads((self.adir / 'state' / 'boxq' / 'in' / ('%s.json' % jid)).read_text(encoding='utf-8'))

    def result(self, jid):
        p = self.adir / 'state' / 'boxq' / 'done' / jid / 'result.json'
        return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None

    def spawned(self, jid):
        return [r for r in self.fake.spawned if '%s-' % jid in r['spec']['rc_file'].replace('\\', '/').split('/')[-1]][-1]

    def running(self, jid):
        return json.loads((self.adir / 'state' / 'boxq' / 'running' / ('%s.json' % jid)).read_text(encoding='utf-8'))

    def submitted(self, out, kind):
        m = re.search(r'%s check submitted as (\S+)' % kind, out)
        self.assertTrue(m, out)
        return m.group(1)

    def test_a_server_place_runs_through_the_real_queue_and_lands(self):
        self.write_list([self.item('S1', train_checks=['content', 'suite'])])
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        place = self.state()['places'][0]
        out = self.tick()
        content, suite = self.submitted(out, 'content'), self.submitted(out, 'suite')
        self.assertRegex(content, r'^[0-9a-f]{16}$', 'the job id is the last word boxq printed')
        for jid, kind in ((content, 'content'), (suite, 'suite')):
            job = self.queued(jid)
            self.assertEqual((job['kind'], job['repo'], job['commit'], job['item']), (kind, 'server', place['commit'], 'S1'))
            self.assertEqual(job['tree'], self.git(self.server, 'rev-parse', place['commit'] + '^{tree}'))
            self.assertEqual(job['control_commit'], self.server_base)
        self.assertEqual(self.state()['places'][0]['jobs'], {'content': content, 'suite': suite})
        # the same job asked again: boxq's line still ends with the same id
        with mock.patch.dict(os.environ, self.env, clear=True):
            jid, err = train.boxq_submit(self.adir, 'content', 'server', place['commit'], 'S1', control=self.server_base)
        self.assertEqual((jid, err), (content, None))
        # boxq runs both (the tools faked), they pass
        self.round()
        self.fake.finish(self.spawned(content), 0, log=(FIX / 'content' / 'pass-2978a0b7.out').read_text(encoding='utf-8'))
        self.fake.finish(self.spawned(suite), 0, 'suite-pass-494f08b4',
                         log=(FIX / 'suite-pass-494f08b4' / 'suite.log').read_text(encoding='utf-8'),
                         into=self.running(suite)['attempt']['out'])
        self.round()
        self.assertEqual((self.result(content)['class'], self.result(suite)['class']), ('passed', 'passed'))
        out = self.tick()
        self.assertIn('landed', out)
        self.assertEqual(self.remote_weekend(self.server_bare), place['commit'])
        self.assertEqual(self.list_items()['S1']['state'], 'done')
        proof = (self.adir / 'state' / 'proofs' / 'S1.log').read_text(encoding='utf-8')
        self.assertIn('JOB content %s' % content, proof)
        self.assertIn('GATE_EXIT=0', proof)

    def test_a_cancelled_job_runs_again_through_the_real_queue_and_lands(self):
        # council r1 seat 1 #13, seat 2 #1, seat 3 #2: the real queue keeps a finished job under its id, so a cancelled
        # one asked again is the same finished job; the train asks a new run with --arg again=N
        self.write_list([self.item('S1', train_checks=['content'])])
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        place = self.state()['places'][0]
        content = self.submitted(self.tick(), 'content')
        r = subprocess.run([sys.executable, str(TOOLS / 'boxq.py'), 'cancel', content, '--why', 'a test cancel'],
                           capture_output=True, text=True, encoding='utf-8', env=self.env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.result(content)['class'], 'infra')
        with mock.patch.dict(os.environ, self.env, clear=True):
            jid, err = train.boxq_submit(self.adir, 'content', 'server', place['commit'], 'S1', control=self.server_base)
        self.assertEqual((jid, err), (content, None), 'asked again plainly: the same finished job')
        out = self.tick()
        m = re.search(r'its content job %s ended infra; a new run is submitted as (\S+) \(--arg again=1' % content, out)
        self.assertTrue(m, out)
        new = m.group(1)
        self.assertNotEqual(new, content)
        job = self.queued(new)
        self.assertEqual((job['args'], job['commit'], job['item']), ({'again': '1'}, place['commit'], 'S1'))
        self.assertEqual(self.state()['places'][0]['jobs'], {'content': new})
        self.round()
        self.fake.finish(self.spawned(new), 0, log=(FIX / 'content' / 'pass-2978a0b7.out').read_text(encoding='utf-8'))
        self.round()
        self.assertEqual(self.result(new)['class'], 'passed')
        self.assertIn('landed', self.tick())
        self.assertEqual(self.remote_weekend(self.server_bare), place['commit'])
        self.assertIn('JOB content %s' % new, (self.adir / 'state' / 'proofs' / 'S1.log').read_text(encoding='utf-8'))

    def test_a_matcher_place_gets_its_replay_control_and_full_check_from_the_train_form(self):
        self.write_list([self.item('M1', owner='matcher', train_checks=['replay', 'fullcheck'])])
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        place = self.state()['places'][0]
        out = self.tick()
        replay = self.submitted(out, 'replay')
        args = self.queued(replay)['args']
        self.assertEqual(args, {'ctl': self.server_base, 'pairs': 'pairs.txt', 'frozen': 'frozen-r9',
                                'tools_commit': TOOLS_COMMIT}, 'control = the landed tip before it; the rest from the settings')
        self.assertNotIn('fullcheck', self.state()['places'][0]['jobs'], 'the full check waits for the cheap checks')
        # the replay runs (both arms complete, every shard 0): "ready", its first reading is owed
        self.round()
        # the replay's folders: named bq-<id10> by the boxq of b938ecf9f, by its job tag (bq<id10>) after the job
        # queue's round-1 fix (council r1 seat 2 #4); both are written so this test holds on either side of that merge.
        # Each arm gets one result file ("ready" with no result files is a machine failure after seat 1 #2's fix).
        ab = Path(self.qenv['BOXQ_AB_OUT'])
        for name in sorted({'bq-' + replay[:10], boxq.job_tag(replay)}):
            for arm in ('ctl', 'arm'):
                d = ab / ('%s-%s' % (name, arm))
                d.mkdir(parents=True, exist_ok=True)
                (d / 'run.json').write_bytes((FIX / 'replay-ready' / ('after1113-later-%s' % arm) / 'run.json').read_bytes())
                with gzip.open(str(d / 'res-0.jsonl.gz'), 'wt', encoding='utf-8') as f:
                    f.write(json.dumps({'anilistId': 1, 'episode': 1, 'rows': []}) + '\n')
        self.fake.finish(self.spawned(replay), 0)
        self.round()
        self.assertEqual(self.result(replay)['class'], 'ready')
        out = self.tick()
        self.assertIn('waits at the head for its first reading', out, 'the head is asked and waited for, not ejected')
        inbox = (self.adir / 'state' / 'chats' / 'matcher-1.inbox').read_text(encoding='utf-8')
        self.assertIn(replay, inbox)
        (self.adir / 'state' / 'proofs' / 'M1.md').write_text('commit: %s\nreplay: %s\nverdict: accept\n'
                                                              % (place['commit'], replay), encoding='utf-8')
        out = self.tick()
        full = re.search(r'full check submitted as (\S+)', out)
        self.assertTrue(full, out)
        job = self.queued(full.group(1))
        self.assertEqual(job['args'], {'tools_commit': TOOLS_COMMIT, 'prev_side': 's7757bc1b'},
                         'no matcher place landed yet: the first previous side from the settings')
        self.assertEqual(job['commit'], place['commit'])
        # the full check runs through boxq on the server repo's real start and status outputs, passes, and M1 lands
        fc = full.group(1)
        self.round()
        self.fake.finish(self.spawned(fc), 0, log=(FIX / 'fullcheck' / 'start-pass.out').read_text(encoding='utf-8'))
        self.round()
        self.fake.status = (0, (FIX / 'fullcheck' / 'status-pass.txt').read_text(encoding='utf-8'))
        self.fake.server_replies = [('verdict/gate-all-s%s_1.json' % place['commit'][:8], 0,
                                     (FIX / 'fullcheck' / 'verdict-pass-prev0.json').read_text(encoding='utf-8'))]
        self.round()
        self.assertEqual(self.result(fc)['class'], 'passed', self.result(fc))
        out = self.tick()
        self.assertIn('landed', out)
        self.assertEqual(self.remote_weekend(self.server_bare), place['commit'])
        self.assertIn('FULLCHECK_EXIT=0', (self.adir / 'state' / 'proofs' / 'M1.log').read_text(encoding='utf-8'))

    def test_a_passed_full_check_with_lost_rows_is_not_landed_before_its_reading(self):
        self.write_list([self.item('M1', owner='matcher', train_checks=['fullcheck'])])
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        place = self.state()['places'][0]
        fc = re.search(r'full check submitted as (\S+)', self.tick()).group(1)
        self.round()
        self.fake.finish(self.spawned(fc), 0, log=(FIX / 'fullcheck' / 'start-pass.out').read_text(encoding='utf-8'))
        self.round()
        self.fake.status = (0, (FIX / 'fullcheck' / 'status-pass.txt').read_text(encoding='utf-8'))
        self.fake.server_replies = [('verdict/gate-all-s%s_1.json' % place['commit'][:8], 0,
                                     (FIX / 'fullcheck' / 'verdict-pass-prev-lost.json').read_text(encoding='utf-8'))]
        self.round()
        r = self.result(fc)
        self.assertEqual((r['class'], r['reading_owed']), ('passed', True))
        for _ in range(2):
            out = self.tick()
            self.assertNotIn('landed', out)
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base, 'not landed with lost rows unread')
        inbox = (self.adir / 'state' / 'chats' / 'matcher-1.inbox').read_text(encoding='utf-8')
        self.assertIn(fc, inbox)
        self.assertIn('lostRows', inbox)
        self.assertEqual(len(self.state()['places']), 1, 'its own checks are in: the head waits for the reading, not ejected')
        # the reading names each lost row with its approval class (council r2 seat 3 #1); with fewer rows named than
        # the 3 the check lost it is still owed
        md = self.adir / 'state' / 'proofs' / 'M1.md'
        head = 'commit: %s\nfullcheck: %s\nthe lost rows read by name:\n' % (place['commit'], fc)
        md.write_text(head + 'lost on-behalf: Detective Conan 1\nverdict: accept\n', encoding='utf-8')
        self.assertNotIn('landed', self.tick())
        md.write_text(head + 'lost on-behalf: Detective Conan 1\nlost on-behalf: Detective Conan 904\n'
                             'lost owner: Pocket Monsters 5\nverdict: accept\n', encoding='utf-8')
        self.assertIn('landed', self.tick())
        self.assertEqual(self.remote_weekend(self.server_bare), place['commit'])

    def test_the_previous_side_comes_from_the_last_landed_places_passed_check(self):
        sub = lambda *a: subprocess.run([sys.executable, str(TOOLS / 'boxq.py'), 'submit', '--kind', 'fullcheck',
                                         '--repo', 'server', '--commit', self.server_base, '--item', 'M2'] + list(a),
                                        capture_output=True, text=True, encoding='utf-8', env=self.env)
        prev = self.server_base
        r = sub('--control', self.server_base, '--prev', prev)
        self.assertEqual(r.returncode, 3, r.stdout)
        self.assertIn('no passed full check', r.stdout)
        done = self.adir / 'state' / 'boxq' / 'done'
        (done / 'f1').mkdir(parents=True)
        (done / 'f1.json').write_text(json.dumps({'id': 'f1', 'kind': 'fullcheck', 'commit': prev}), encoding='utf-8')
        (done / 'f1' / 'result.json').write_text(json.dumps({'id': 'f1', 'kind': 'fullcheck', 'class': 'passed',
                                                             'side': 's%s_2' % prev[:8], 'ended': '2026-11-15T10:00:00+00:00'}),
                                                 encoding='utf-8')
        r = sub('--control', self.server_base, '--prev', prev)
        self.assertEqual(r.returncode, 0, r.stdout)
        jid = r.stdout.split()[-1]
        self.assertEqual(self.queued(jid)['args']['prev_side'], 's%s_2' % prev[:8])
        r2 = sub('--control', self.server_base, '--prev', prev)
        self.assertEqual(r2.stdout.split()[-1], jid, 'asked again: the last word is the same id')
        self.assertIn('already queued', r2.stdout)
        # the form part 2 had still works, and an --arg wins
        r3 = sub('--arg', 'tools_commit=%s' % TOOLS_COMMIT, '--arg', 'prev_side=sX')
        self.assertEqual(self.queued(r3.stdout.split()[-1])['args']['prev_side'], 'sX')

    def test_a_missing_setting_is_named(self):
        self.config()
        r = subprocess.run([sys.executable, str(TOOLS / 'boxq.py'), 'submit', '--kind', 'replay', '--repo', 'server',
                            '--commit', self.server_base, '--item', 'M1', '--control', self.server_base],
                           capture_output=True, text=True, encoding='utf-8', env=self.env)
        self.assertEqual(r.returncode, 3)
        self.assertIn('boxq_replay_pairs', r.stdout)


if __name__ == '__main__':
    unittest.main()
