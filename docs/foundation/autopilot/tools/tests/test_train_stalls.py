"""The merge queue's round-1 fixes (council on the build, 14 Nov; findings in .local/briefs/council-build-r1-seat*.md):
new runs of jobs the queue keeps under one id (--arg again=N), a held full check after the lift, a stalled head that
leaves after a set time, a passed full check owing a reading, dependents of a place that no longer applies, parking
that keeps the commits, the landing's own checks (the guard's check, the stop read right before the line, no line
while one is pending, a refused push given up at once), the re-push of a never-pushed landing, a rebuilt place's
re-review, and the hook refusing a deletion of weekend. Throwaway repos and the fake queue of trainfix.py, which
reuses a job id for the same content as the real queue does; never a real repo, queue or rented machine."""
import json
import os
import subprocess
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trainfix import TrainCase, TOOLS, FAKE_BOXQ  # noqa: E402

sys.path.insert(0, str(TOOLS))
import train  # noqa: E402

BENCH_FAKE = TOOLS.parent / 'bench' / 'fake_boxq.py'


class Base(TrainCase):
    def inbox(self, name='coordinator'):
        p = self.adir / 'state' / 'chats' / ('%s.inbox' % name)
        return p.read_text(encoding='utf-8') if p.exists() else ''

    def submits(self):
        p = self.adir / 'fake-boxq-submits.jsonl'
        return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines()] if p.exists() else []

    def set_list_field(self, iid, **fields):
        p = self.adir / 'weekend-list.json'
        data = json.loads(p.read_text(encoding='utf-8'))
        for it in data['items']:
            if it['id'] == iid:
                it.update(fields)
        p.write_text(json.dumps(data, indent=1), encoding='utf-8')

    def at(self, t0, m):
        return dict(self.env, AUTOPILOT_NOW=(t0 + timedelta(minutes=m)).isoformat(timespec='seconds'))

    def tick_at(self, t0, m, watcher=False):
        if watcher:
            (self.adir / 'state' / 'watch.log').write_text(json.dumps(
                {'at': (t0 + timedelta(minutes=m)).isoformat(timespec='seconds'), 'results': []}) + '\n', encoding='utf-8')
        code, out = self.train('tick', '--repo', 'server', env=self.at(t0, m))
        self.assertEqual(code, 0, out)
        return out

    def stop_between(self, t0, a, b):
        stop = TOOLS / 'stopflag.py'
        self.assertEqual(self.tool(stop, 'set', '--cause', 'ledger', '--text', 'a test stop', env=self.at(t0, a))[0], 0)
        self.assertEqual(self.tool(stop, 'clear', '--by', 'coordinator', '--why', 'test', env=self.at(t0, b))[0], 0)

    def in_process(self):
        """train's functions called in this process, with the test's folder and repos."""
        return mock.patch.dict(os.environ, self.env)


class FakeQueueLikeTheRealOne(Base):
    def run_fake(self, path, *args):
        r = subprocess.run([sys.executable, str(path), 'submit'] + list(args), capture_output=True, text=True,
                           encoding='utf-8', env=self.env)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        return r.stdout.strip()

    def test_both_fakes_reuse_the_job_id_for_the_same_content(self):
        # council r1 seat 3 #2: the fakes handed out a fresh id per submit; the real queue reuses it
        self.write_list([self.item('S1')])
        fake = Path(self.tmp.name) / 'fake_boxq.py'
        self.assertEqual(fake.read_text(encoding='utf-8'), FAKE_BOXQ)
        for path in (fake, BENCH_FAKE):
            (self.adir / 'fake-boxq.json').write_text(json.dumps({'suite': 'pending'}), encoding='utf-8')
            base = ['--kind', 'suite', '--repo', 'server', '--commit', self.server_base, '--item', 'S1']
            first = self.run_fake(path, *base).split()[-1]
            again = self.run_fake(path, *base)
            self.assertEqual(again.split()[-1], first, path)
            self.assertIn('already queued', again)
            d = self.adir / 'state' / 'boxq' / 'done' / first
            d.mkdir(parents=True)
            (d / 'result.json').write_text(json.dumps({'id': first, 'class': 'infra'}), encoding='utf-8')
            done = self.run_fake(path, *base)
            self.assertEqual(done.split()[-1], first)
            self.assertIn('already done: infra', done)
            self.assertIn('--arg again=N', done)
            other_item = self.run_fake(path, *(base[:-1] + ['S9']))
            self.assertEqual(other_item.split()[-1], first, 'the item is not part of the id, the content is')
            new = self.run_fake(path, *(base + ['--arg', 'again=1'])).split()[-1]
            self.assertNotEqual(new, first)


class NewRuns(Base):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2'), self.item('M1', owner='matcher', train_checks=['fullcheck'])])

    def test_a_held_full_check_waits_for_the_lift_then_runs_again(self):
        # council r1 seat 1 #13, seat 2 #1, seat 3 #3: a held full check is the same finished job until --arg again=N
        self.plan(fullcheck='pending')
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        self.assertIn('full check submitted as', self.tick())
        job = self.state()['places'][0]['jobs']['fullcheck']
        hold = self.adir / 'state' / 'boxq' / 'fullcheck-hold.json'
        hold.parent.mkdir(parents=True, exist_ok=True)
        hold.write_text(json.dumps({'at': '2026-11-15T10:00:00+01:00', 'why': 'gate-x: a test hold', 'final': True}),
                        encoding='utf-8')
        self.finish_job(job, 'hold')
        out = self.tick()
        self.assertIn('its fullcheck job %s ended hold; the coordinator is told' % job, out)
        self.assertIn('boxq.py clear-hold --by coordinator --why', self.inbox())
        self.tick()
        self.assertEqual(self.state()['places'][0]['jobs']['fullcheck'], job, 'nothing new while the pause lasts')
        code, out = self.train('resubmit', 'M1', 'fullcheck')
        self.assertEqual(code, 1, out)
        self.assertIn('clear-hold', out)
        hold.unlink()                                                  # boxq.py clear-hold
        out = self.tick()
        new = self.state()['places'][0]['jobs']['fullcheck']
        self.assertNotEqual(new, job)
        self.assertIn('a new run is submitted as %s (--arg again=1' % new, out)
        self.assertEqual([s['args'].get('again') for s in self.submits() if s['--kind'] == 'fullcheck'], [None, '1'])
        self.finish_job(new, 'passed')
        self.assertIn('landed', self.tick())

    def test_resubmit_is_refused_while_the_job_runs_and_for_a_passed_one(self):
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        code, out = self.train('resubmit', 'S1', 'suite')
        self.assertEqual(code, 1, out)
        self.assertIn('no result yet', out)
        code, out = self.train('resubmit', 'S1', 'content')
        self.assertEqual(code, 1, out)
        self.assertIn('nothing to run again', out)
        code, out = self.train('resubmit', 'S1', 'look')
        self.assertEqual(code, 1, out)
        self.assertIn('train.py record', out)

    def test_a_stalled_head_leaves_after_two_hours_stops_not_counted_and_the_place_behind_lands(self):
        # council r1 seat 3 #3: a stalled head held its train for good
        self.plan(**{'S1:suite': 'refused'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.ready_item(self.server, 'S2', {'src/c.js': 'c\n'}, 'server-2', base=self.server_base)
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)                                            # submitted; S1's suite ends refused
        out = self.tick_at(t0, 1)                                      # the stall starts here
        self.assertIn('ended refused; the coordinator is told', out)
        ask = self.inbox()
        self.assertIn('`train.py resubmit S1 suite`', ask)
        self.assertIn('`train.py leave S1 --why "<why>"`', ask)
        self.stop_between(t0, 10, 70)
        self.assertNotIn('ejected', self.tick_at(t0, 100))             # 99 min, 60 of them stopped: 39 min
        out = self.tick_at(t0, 185, watcher=True)                      # 124 min stalled
        self.assertIn('item S1 was ejected from the head (not a try): its suite job stalled at the head for 124 min', out)
        it = self.list_items()['S1']
        self.assertEqual((it['state'], it['attempts']), ('doing', 0), 'not a try')
        self.assertIn('item S1 left the head of the server train (not a try)', self.inbox())
        self.assertIn('item S2 landed', out, 'the place behind goes on')
        self.assertEqual(self.list_items()['S2']['state'], 'done')

    def test_a_passed_full_check_owing_a_reading_leaves_after_two_hours(self):
        # council r1 seat 2 #5: the full check was left out of the head's 2-hour reading limit
        self.plan(**{'M1:fullcheck:extra': {'reading_owed': True, 'owed': ['lostRows: 3']}})
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)                                            # the full check passes, owing a reading
        self.assertIn('waits at the head for its first reading', self.tick_at(t0, 1))
        self.assertNotIn('ejected', self.tick_at(t0, 100))
        out = self.tick_at(t0, 125)
        self.assertIn('item M1 was ejected from the head (not a try): it waited 124 min at the head', out)
        self.assertEqual(self.list_items()['M1']['attempts'], 0)
        self.assertIn('item M1 left the head of the server train', self.inbox())
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)

    def test_a_full_check_owing_a_reading_does_not_count_stopped_time(self):
        # 10.8: the reading's 2-hour wait (train_head_wait_max_min) counts worked time only, as every other reading does
        self.plan(**{'M1:fullcheck:extra': {'reading_owed': True, 'owed': ['lostRows: 3']}})
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)                                            # the full check passes, owing a reading
        self.assertIn('waits at the head for its first reading', self.tick_at(t0, 1))
        self.stop_between(t0, 10, 70)
        self.assertNotIn('ejected', self.tick_at(t0, 125))             # 124 min, 60 of them stopped: 64 min
        out = self.tick_at(t0, 185, watcher=True)                      # 124 min waited, stops not counted
        self.assertIn('item M1 was ejected from the head (not a try): it waited 124 min at the head for its reading', out)
        self.assertEqual(self.list_items()['M1']['attempts'], 0, 'not a try')


class LeavingAndParking(Base):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2'), self.item('S3', after=['S2']), self.item('P1', attempts=1)])

    def test_a_rebuild_conflict_sends_the_items_dependents_back_too(self):
        # council r1 seat 1 #7: the item that no longer applied left; the place built on it stayed
        self.plan(**{'S1:suite': 'failed'})
        self.ready_item(self.server, 'S1', {'src/lines.txt': 'one\n'}, 'server-1')
        s1 = self.state()['places'][0]['commit']
        self.ready_item(self.server, 'S2', {'src/lines.txt': 'two\n'}, 'server-2', base=s1)
        s2 = self.state()['places'][1]['commit']
        self.ready_item(self.server, 'S3', {'src/z.js': 'z\n'}, 'server-3', base=s2)
        self.tick()
        out = self.tick()                                              # S1 fails; S2 no longer applies; S3 is built on S2
        self.assertIn('item S2 left the train: it no longer applies', out)
        self.assertEqual(self.state()['places'], [])
        items = self.list_items()
        self.assertEqual((items['S2']['attempts'], items['S3']['attempts']), (0, 0))
        self.assertIn(items['S3']['state'], ('doing', 'todo'))
        self.assertIn('item S2, which it is built on, left the train', self.inbox('server-3'))
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)

    def test_parking_keeps_the_commits_under_refs_parked(self):
        # council r1 seat 1 #8, seat 3 #6: parking deleted refs/train/<item> and said they were kept
        self.plan(**{'P1:suite': 'failed'})
        self.ready_item(self.server, 'P1', {'src/p.js': 'p\n'}, 'server-1')
        tip = self.git(self.server, 'rev-parse', 'refs/train/P1')
        place = self.state()['places'][0]
        self.tick()
        self.tick()                                                    # its second failed try parks it
        self.assertEqual(self.list_items()['P1']['state'], 'parked')
        self.assertEqual(self.git(self.server, 'rev-parse', 'refs/parked/P1'), tip)
        self.assertEqual(self.git(self.server, 'for-each-ref', 'refs/train/'), '', 'deleted once the park went through')
        rec = json.loads((self.adir / 'state' / 'train' / 'parked' / 'P1.json').read_text(encoding='utf-8'))
        self.assertEqual((rec['tip'], rec['commits'], rec['commit']), (tip, place['commits'], place['commit']))
        self.assertIn('Its commits are kept as refs/parked/P1', self.inbox('server-1'))
        code, out = self.train('leftovers', '--delete')
        self.assertEqual(code, 0, out)
        self.assertIn('refs/parked/P1 keeps a parked item\'s commits', out)
        self.assertEqual(self.git(self.server, 'rev-parse', 'refs/parked/P1'), tip, 'never deleted by the train')


class Landing(Base):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2')])

    def test_a_stop_set_during_a_round_logs_no_landing(self):
        # council r1 seat 1 #14: the stop was read at the round's start; a line logged after it became a breaker
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        self.finish_job(self.state()['places'][0]['jobs']['suite'])
        self.set_stop()
        with self.in_process():
            state = train.load_state(self.adir, 'server')
            out = train.land(self.adir, 'server', state, state['places'][0])
        self.assertIn('the work was stopped during this round', out)
        self.assertEqual(self.log(), [])
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)


class ReReview(Base):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S3')])

    def test_review_info_gives_a_rebuilt_place_and_its_patch_id_which_a_re_review_names(self):
        # council r1 seat 1 #17: review-info read the item's old branch, so a rebuilt place's re-review never matched
        base = self.server_base
        self.plan(**{'S1:suite': 'failed', 'S3:suite': 'pending'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        s1 = self.state()['places'][0]['commit']
        self.ready_item(self.server, 'S3', {'src/c.js': 'c\n'}, 'server-3', base=s1)
        self.tick()
        self.tick()                                                    # S1 fails; S3 is rebuilt onto the base
        p = self.state()['places'][0]
        self.assertEqual((p['item'], p['parent']), ('S3', base))
        # a rebuild whose patch id changed (a scripted resolution, a merge): the reviewed one no longer matches
        s = self.state()
        s['places'][0]['review_patch'] = '0' * 40
        (self.adir / 'state' / 'train' / 'server.json').write_text(json.dumps(s), encoding='utf-8')
        (self.adir / 'state' / 'reviews' / 'S3.md').write_text('patch: %s\nreviewer: review-2\n\nVERDICT: PASS\n' % ('0' * 40),
                                                               encoding='utf-8')
        self.tick()
        self.assertEqual(self.state()['places'][0]['review_patch'], '0' * 40, 'an old review is not taken')
        code, out = self.train('review-info', 'S3')
        self.assertEqual(code, 0, out)
        self.assertIn('the change is %s..%s (its place in the train' % (base, p['commit']), out)
        pid = [l for l in out.splitlines() if l.startswith('patch: ')][-1].split()[-1]
        self.assertEqual(pid, p['patch'])
        (self.adir / 'state' / 'reviews' / 'S3.md').write_text('patch: %s\nreviewer: review-2\n\nVERDICT: PASS\n' % pid,
                                                               encoding='utf-8')
        self.tick()
        self.assertEqual(self.state()['places'][0]['review_patch'], p['patch'], 'the re-review is taken')
        self.finish_job(p['jobs']['suite'])
        self.assertIn('item S3 landed', self.tick())


if __name__ == '__main__':
    unittest.main()
