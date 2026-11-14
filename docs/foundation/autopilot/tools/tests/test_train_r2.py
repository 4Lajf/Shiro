"""The merge queue's round-2 fixes (council on the build, round 2, 14 Nov; .local/briefs/council-build-r2-seat*.md):
a task that must be seen working is done with its accepted reading as where it was seen, and a refused "done" is told
once (seat 1 #1); a PC check owed at the head counts in its waiting clock, is asked again every 30 minutes and makes
the head leave after train_head_wait_max_min, not a try (seat 1 #4); the coordinator's new runs are capped at 2 per
check of a commit and the stall clock runs from the first stall (seat 1 #6); a reading carries a verdict per kind,
and a full check's lost rows are each named with their approval class (seat 3 #1). Throwaway repos and the fake queue
of trainfix.py, which reuses a job id for the same content as the real queue does; never a real repo, queue or
rented machine."""
import json
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trainfix import TrainCase  # noqa: E402

LOST_2 = {'reading_owed': True, 'owed': ['a reading of lostRows by name: recallPrev.fullpos lost 2 rows']}


class Base(TrainCase):
    def inbox(self, name='coordinator'):
        p = self.adir / 'state' / 'chats' / ('%s.inbox' % name)
        return p.read_text(encoding='utf-8') if p.exists() else ''

    def at(self, t0, m):
        return dict(self.env, AUTOPILOT_NOW=(t0 + timedelta(minutes=m)).isoformat(timespec='seconds'))

    def tick_at(self, t0, m, repo='server'):
        (self.adir / 'state' / 'watch.log').write_text(json.dumps(
            {'at': (t0 + timedelta(minutes=m)).isoformat(timespec='seconds'), 'results': []}) + '\n', encoding='utf-8')
        code, out = self.train('tick', '--repo', repo, env=self.at(t0, m))
        self.assertEqual(code, 0, out)
        return out

    def reading(self, iid, text):
        d = self.adir / 'state' / 'proofs'
        d.mkdir(parents=True, exist_ok=True)
        (d / ('%s.md' % iid)).write_text(text, encoding='utf-8')
        return d / ('%s.md' % iid)


class SeenTasks(Base):
    """Seat 1 #1: matcher and server tasks with proof_needed "seen" have no look; "done" refused "tests only"."""

    def test_a_matcher_task_that_must_be_seen_is_done_with_its_reading_as_where_it_was_seen(self):
        self.write_list([self.item('M1', owner='matcher', proof_needed='seen', train_checks=['replay', 'fullcheck'])])
        self.plan(replay='ready')
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        self.tick()                                                    # the replay is ready: its reading is owed
        p = self.state()['places'][0]
        md = self.reading('M1', 'commit: %s\nreplay: %s\nread by name: 0 rows lost\nverdict: accept\n'
                          % (p['commit'], p['jobs']['replay']))
        out = self.tick()                                              # the reading is taken; the full check passes
        self.assertIn('item M1 landed', out)
        it = self.list_items()['M1']
        self.assertEqual(it['state'], 'done', out + self.inbox())
        self.assertEqual(it['proof']['seen'], md.resolve().as_posix())
        self.assertNotIn('"done" was refused', self.inbox())

    def test_a_refused_done_is_told_to_the_coordinator_once_not_every_round(self):
        # a server task that must be seen and has no reading: nothing can show it seen; it is told once
        self.write_list([self.item('S1', proof_needed='seen', train_checks=['suite'])])
        self.ready_item(self.server, 'S1', {'src/s.js': 's\n'}, 'server-1')
        self.assertIn('landed', self.tick())
        for _ in range(3):
            self.tick()
        self.assertEqual(self.inbox().count('item S1 landed at'), 1, self.inbox())
        self.assertEqual(self.list_items()['S1']['state'], 'in_train')


class PcCheckAtTheHead(Base):
    """Seat 1 #4: a head waiting on a look or a windows-only run counted neither as waiting nor as stalled."""

    def test_an_owed_look_is_asked_again_every_30_minutes_and_the_head_leaves_after_the_wait_limit(self):
        self.write_list([self.item('A1', repo='app', owner='app', proof_needed='seen'),
                         self.item('A2', repo='app', owner='app')])
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        self.ready_item(self.app, 'A2', {'src/c.js': 'c\n'}, 'app-2', base=self.app_base)
        self.assertEqual(self.state('app')['places'][0]['checks'], ['apptest', 'guards', 'look', 'windows-only'])
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0, 'app')                                     # machine checks pass; the look is asked
        ask = 'item A1: run the look on commit'
        self.assertEqual(self.inbox().count(ask), 1)
        self.assertIn('waits at the head for its look', self.tick_at(t0, 1, 'app'))   # the wait starts here
        self.tick_at(t0, 20, 'app')
        self.assertEqual(self.inbox().count(ask), 1, 'not again within 30 minutes')
        self.tick_at(t0, 32, 'app')
        self.assertEqual(self.inbox().count(ask), 2, 'asked again after 30 minutes (a restarted coordinator sees it)')
        self.assertNotIn('ejected', self.tick_at(t0, 100, 'app'))
        out = self.tick_at(t0, 125, 'app')
        self.assertIn('item A1 was ejected from the head (not a try): it waited 124 min at the head for its look', out)
        it = self.list_items()['A1']
        self.assertEqual((it['state'], it['attempts']), ('doing', 0), 'not a try')
        self.assertIn('item A1 left the head of the app train (not a try)', self.inbox())
        self.assertIn('item A2 landed', out, 'the place behind goes on')


class CoordinatorResubmits(Base):
    """Seat 1 #6: `train.py resubmit` had no cap and reset the head's stall clock."""

    def test_two_coordinator_resubmits_per_check_and_the_stall_clock_runs_from_the_first_stall(self):
        self.write_list([self.item('S1')])
        self.plan(**{'S1:suite': 'refused'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)                                            # submitted; the suite ends refused
        self.assertIn('ended refused; the coordinator is told', self.tick_at(t0, 1))   # the stall starts here
        for m in (50, 100):
            code, out = self.train('resubmit', 'S1', 'suite', env=self.at(t0, m))
            self.assertEqual(code, 0, out)
            self.assertNotIn('ejected', self.tick_at(t0, m + 1))       # the new run ends refused again
        code, out = self.train('resubmit', 'S1', 'suite', env=self.at(t0, 110))
        self.assertEqual(code, 1, out)
        self.assertIn('2 new runs', out)
        out = self.tick_at(t0, 125)
        self.assertIn('item S1 was ejected from the head (not a try): its suite job stalled at the head for 124 min', out)
        self.assertEqual(self.list_items()['S1']['attempts'], 0)


class Verdicts(Base):
    """Seat 3 #1: a reading that named the commit and the job landed whatever it concluded."""

    def setUp(self):
        super().setUp()
        self.write_list([self.item('R1', train_checks=['content', 'replay'])])
        self.plan(replay='ready')
        self.ready_item(self.server, 'R1', {'src/r.js': 'r\n'}, 'server-1')
        self.tick()
        self.p = self.state()['places'][0]
        self.head = 'commit: %s\nreplay: %s\n3 rows changed, read by name: ...\n' % (self.p['commit'], self.p['jobs']['replay'])

    def test_a_reading_with_verdict_accept_lands(self):
        self.reading('R1', self.head + 'verdict: accept\n')
        self.assertIn('item R1 landed', self.tick())
        self.assertEqual(self.list_items()['R1']['state'], 'done')

    def test_a_reading_with_no_verdict_is_still_owed(self):
        self.reading('R1', self.head)
        for _ in range(2):
            self.assertNotIn('landed', self.tick())
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)
        self.assertEqual(len(self.state()['places']), 1, 'it waits at the head, not ejected')
        self.assertIn('"verdict: accept" or "verdict: reject"', self.inbox('server-1'))

    def test_a_reading_with_verdict_reject_leaves_and_counts_as_a_try(self):
        self.reading('R1', self.head + 'verdict: reject\n')
        out = self.tick()
        self.assertIn('item R1 left the train: its reading of the replay job says reject', out)
        self.assertNotIn('landed', out)
        it = self.list_items()['R1']
        self.assertEqual(it['attempts'], 1, 'a try')
        self.assertEqual(self.state()['places'], [])
        self.assertIn('(a try)', self.inbox('server-1'))
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)

    def test_a_verdict_belongs_to_the_kind_above_it(self):
        # a verdict written above the job's line (for another job) does not count for it
        self.reading('R1', 'commit: %s\nverdict: accept\nreplay: %s\n' % (self.p['commit'], self.p['jobs']['replay']))
        self.assertNotIn('landed', self.tick())


class LostRows(Base):
    """Seat 3 #1: a passed full check owing a reading of its lost rows: each named with its approval class."""

    def setUp(self):
        super().setUp()
        self.write_list([self.item('M1', owner='matcher', train_checks=['fullcheck'])])
        self.plan(**{'M1:fullcheck:extra': LOST_2})
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        self.tick()                                                    # the full check passes, owing a reading
        self.p = self.state()['places'][0]
        self.head = 'commit: %s\nfullcheck: %s\n' % (self.p['commit'], self.p['jobs']['fullcheck'])

    def test_every_lost_row_named_with_its_approval_lands(self):
        self.reading('M1', self.head + 'lost on-behalf: Detective Conan 1 (pk)\nlost owner: Pocket Monsters 5\n'
                                       'verdict: accept\n')
        self.assertIn('item M1 landed', self.tick())

    def test_fewer_rows_named_than_were_lost_is_still_owed(self):
        self.reading('M1', self.head + 'lost on-behalf: Detective Conan 1 (pk)\nverdict: accept\n')
        for _ in range(2):
            self.assertNotIn('landed', self.tick())
        self.assertEqual(len(self.state()['places']), 1)
        self.assertIn('lost owner|on-behalf|none: <row>', self.inbox('matcher-1'))

    def test_a_lost_row_not_approved_rejects_the_place(self):
        self.reading('M1', self.head + 'lost on-behalf: Detective Conan 1 (pk)\nlost none: Pocket Monsters 5\n'
                                       'verdict: accept\n')
        out = self.tick()
        self.assertIn('item M1 left the train', out)
        self.assertIn('not approved', out)
        self.assertEqual(self.list_items()['M1']['attempts'], 1)
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)


if __name__ == '__main__':
    unittest.main()
