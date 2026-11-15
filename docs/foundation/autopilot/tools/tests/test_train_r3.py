"""The merge queue's round-3 fixes (council on the build, 15 Nov; findings in .local/briefs/council-build-r3-seat*.md):
a passed full check's lost-rows reading is a first reading even after a rebuild (seat 3 #1), a full check queued while
the full checks are paused counts as stalled (seat 3 #2), and the head's stall clock ends when nothing is stalled
(seat 1 #2, seat 2 minor). Throwaway repos and the fake queue of trainfix.py; never a real repo, queue or machine."""
import json
import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_train_stalls import Base  # noqa: E402

LOST_2 = {'reading_owed': True, 'owed': ['a reading of lostRows by name: recallPrev.fullpos lost 2 rows']}


class LostRowsAfterARebuild(Base):
    """Seat 3 #1 (its probe, scratchpad/r3probe/test_probe_lostrows_rebuilt.py, as a test): a matcher place rebuilt
    after its replay was read, whose full check then passes owing a reading of its lost rows, waits for that reading
    as a first one (asked, up to 2 h); it is not ejected as "a reading owed after a rebuild"."""

    def reading(self, iid, text):
        d = self.adir / 'state' / 'proofs'
        d.mkdir(parents=True, exist_ok=True)
        (d / ('%s.md' % iid)).write_text(text, encoding='utf-8')

    def test_a_rebuilt_heads_lost_rows_reading_is_a_first_reading(self):
        self.write_list([self.item('M0', owner='matcher', train_checks=['fullcheck']),
                         self.item('M1', owner='matcher', train_checks=['replay', 'fullcheck'])])
        self.plan(**{'M0:fullcheck': 'pending', 'M1:replay': 'ready', 'M1:replay:hash': 'h' * 64,
                     'M1:fullcheck:extra': LOST_2})
        base = self.git(self.server, 'rev-parse', 'weekend')
        self.ready_item(self.server, 'M0', {'src/m0.js': 'm0\n'}, 'matcher-1')
        self.ready_item(self.server, 'M1', {'src/m1.js': 'm1\n'}, 'matcher-2', base=base)
        self.tick()
        m1 = [p for p in self.state()['places'] if p['item'] == 'M1'][0]
        self.reading('M1', 'commit: %s\nreplay: %s\nverdict: accept\n' % (m1['commit'], m1['jobs']['replay']))
        self.tick()
        m0 = [p for p in self.state()['places'] if p['item'] == 'M0'][0]
        self.finish_job(m0['jobs']['fullcheck'], 'failed')
        out = self.tick() + self.tick() + self.tick()
        self.assertIn('item M0 left the train', out)
        self.assertNotIn('reading owed after a rebuild', out,
                         'a full check\'s lost-rows reading is a first reading (PLAN-final), yet the head was ejected')
        m1 = self.state()['places'][0]
        self.assertEqual(m1['item'], 'M1')
        self.assertTrue(m1.get('read_before'), 'M1 was rebuilt after its replay was read')
        self.assertIn('item M1 waits at the head for its first reading', out)
        self.assertIn('lostRows', (self.adir / 'state' / 'chats' / 'matcher-2.inbox').read_text(encoding='utf-8'))


class HeldFullCheckInTheQueue(Base):
    """Seat 3 #2: a full check that boxq keeps queued under a pause it lifts by itself (the server's disk under 30 GB,
    a5 suspended, no container, ssh failing) is stalled for the train: the coordinator is told once and the head leaves
    after the 2-hour limit (not a try), instead of holding the server train for the weekend."""

    def setUp(self):
        super().setUp()
        self.write_list([self.item('M1', owner='matcher', train_checks=['fullcheck']), self.item('S2')])

    def hold(self, job, final=False):
        q = self.adir / 'state' / 'boxq'
        (q / 'in').mkdir(parents=True, exist_ok=True)
        (q / 'in' / ('%s.json' % job)).write_text(json.dumps({'id': job, 'kind': 'fullcheck'}), encoding='utf-8')
        (q / 'fullcheck-hold.json').write_text(json.dumps(
            {'at': '2026-11-15T01:00:00+00:00', 'why': 'the server has 21.0 GB free, under 30 GB', 'final': final}),
            encoding='utf-8')

    def test_a_queued_full_check_under_a_self_clearing_pause_is_stalled_and_the_head_leaves_after_two_hours(self):
        self.plan(**{'M1:fullcheck': 'pending'})
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        self.ready_item(self.server, 'S2', {'src/c.js': 'c\n'}, 'server-2', base=self.server_base)
        t0 = datetime.now().astimezone()
        self.assertIn('full check submitted as', self.tick_at(t0, 0))
        job = self.state()['places'][0]['jobs']['fullcheck']
        self.hold(job)
        out = self.tick_at(t0, 1)
        self.assertIn('item M1: its fullcheck job %s is queued while the full checks are paused; the coordinator is '
                      'told' % job, out)
        ask = self.inbox()
        self.assertIn('under 30 GB', ask)
        self.assertIn('boxq.py clear-hold --by coordinator', ask)
        self.assertIn('`train.py leave M1 --why "<why>"`', ask)
        self.assertNotIn('ejected', self.tick_at(t0, 60))
        self.assertEqual(self.inbox().count('is queued while'), 1, 'told once')
        out = self.tick_at(t0, 125, watcher=True)
        self.assertIn('item M1 was ejected from the head (not a try): its fullcheck job stalled at the head for', out)
        self.assertEqual(self.list_items()['M1']['attempts'], 0, 'not a try')
        self.assertIn('item S2 landed', out, 'the place behind goes on')

    def test_a_running_full_check_is_not_stalled_by_a_pause(self):
        # only a queued one waits for the pause: one already running on the server finishes
        self.plan(**{'M1:fullcheck': 'pending'})
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)
        job = self.state()['places'][0]['jobs']['fullcheck']
        self.hold(job)
        (self.adir / 'state' / 'boxq' / 'in' / ('%s.json' % job)).unlink()
        self.assertNotIn('is queued while', self.tick_at(t0, 1))
        self.assertNotIn('ejected', self.tick_at(t0, 200, watcher=True))


class StallClockEnds(Base):
    """Seat 1 #2 and seat 2's minor: the head's stall clock was cleared only by a rebuild, so a later, unrelated stall
    of the same head on the same commit left at once. It now ends once every check that stalled under it has passed;
    a check still on the coordinator's new run keeps it (round 2, seat 1 #6: a new run does not restart the clock)."""

    def test_a_later_stall_of_the_same_commit_starts_its_own_clock(self):
        self.write_list([self.item('S1')])
        self.plan(**{'S1:suite': 'refused', 'S1:compose': 'pending'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)
        self.assertIn('ended refused; the coordinator is told', self.tick_at(t0, 1))
        first = self.state()['places'][0].get('stalled_since')
        self.assertTrue(first)
        self.plan(**{'S1:suite': 'pending', 'S1:compose': 'pending'})
        code, out = self.train('resubmit', 'S1', 'suite', env=self.at(t0, 10))
        self.assertEqual(code, 0, out)
        self.tick_at(t0, 20)                                           # the new run runs: the clock is kept
        self.assertEqual(self.state()['places'][0].get('stalled_since'), first)
        self.finish_job(self.state()['places'][0]['jobs']['suite'], 'passed')
        self.tick_at(t0, 30)                                           # the stalled check passed: the clock ends
        self.assertIsNone(self.state()['places'][0].get('stalled_since'))
        self.finish_job(self.state()['places'][0]['jobs']['compose'], 'refused')
        out = self.tick_at(t0, 200, watcher=True)                      # a new stall, 199 min after the first one
        self.assertNotIn('ejected', out)
        self.assertIn('its compose job', out)
        out = self.tick_at(t0, 325, watcher=True)                      # 125 min into the second stall
        self.assertIn('item S1 was ejected from the head (not a try): its compose job stalled at the head for 125 min',
                      out)


if __name__ == '__main__':
    unittest.main()
