"""A head of the train that waits for a reading or a PC check no longer blocks the ready places behind it (registry
10.10): it moves behind the ready app and server places directly behind it that are not built on it, which are rebuilt
by script and land first; never a matcher place; its waiting clock goes with it, so it still leaves after
train_head_wait_max_min (not a try). Throwaway repos and the fake queue of trainfix.py."""
import sys
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_train_r2 import Base  # noqa: E402


class NotReadyHeadMoves(Base):
    def app_pair(self, after=False):
        a2 = self.item('A2', repo='app', owner='app', **({'after': ['A1']} if after else {}))
        self.write_list([self.item('A1', repo='app', owner='app', proof_needed='seen'), a2])
        self.ready_item(self.app, 'A1', {'src/b.js': 'b\n'}, 'app-1')
        base = self.state('app')['places'][0]['commit'] if after else self.app_base
        self.ready_item(self.app, 'A2', {'src/c.js': 'c\n'}, 'app-2', base=base)

    def order(self, repo='app'):
        return [p['item'] for p in self.state(repo)['places']]

    def test_a_head_waiting_for_its_look_moves_behind_a_ready_place_which_lands_first(self):
        self.app_pair()
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0, 'app')                                     # machine checks pass; A1's look is asked
        out = self.tick_at(t0, 1, 'app')
        self.assertIn('item A1 waits for its look: it moved behind A2 (ready)', out)
        outs = out
        for m in (2, 3, 4):
            if self.list_items()['A2']['state'] == 'done':
                break
            outs += self.tick_at(t0, m, 'app')
        self.assertIn('item A2 landed', outs)
        self.assertEqual(self.list_items()['A2']['state'], 'done')
        a1 = self.list_items()['A1']
        self.assertEqual((a1['state'], a1['attempts']), ('in_train', 0), 'moving is not a try')
        self.assertEqual(self.order(), ['A1'])
        self.assertIn('item A1 waits for its look: it moved behind A2', self.inbox('app-1'))

    def test_the_moved_heads_waiting_clock_goes_with_it(self):
        self.app_pair()
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0, 'app')
        self.assertIn('moved behind A2', self.tick_at(t0, 1, 'app'))  # its wait started here
        for m in (2, 3, 4):
            self.tick_at(t0, m, 'app')
        self.assertEqual(self.list_items()['A2']['state'], 'done')
        self.assertNotIn('ejected', self.tick_at(t0, 100, 'app'))
        out = self.tick_at(t0, 125, 'app')
        self.assertIn('item A1 was ejected from the head (not a try): it waited 124 min at the head for its look', out)
        self.assertEqual(self.list_items()['A1']['attempts'], 0)

    def test_a_place_built_on_the_head_does_not_move_ahead_of_it(self):
        self.app_pair(after=True)
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0, 'app')
        out = self.tick_at(t0, 1, 'app')
        self.assertNotIn('moved behind', out)
        self.assertIn('waits at the head for its look', out)
        self.assertEqual(self.order(), ['A1', 'A2'])

    def test_a_matcher_place_does_not_move_ahead(self):
        self.write_list([self.item('S1', train_checks=['replay']),
                         self.item('M2', owner='matcher', train_checks=['suite'])])
        self.plan(**{'S1:replay': 'ready'})
        self.ready_item(self.server, 'S1', {'src/s.js': 's\n'}, 'server-1')
        self.ready_item(self.server, 'M2', {'src/m.js': 'm\n'}, 'matcher-2', base=self.server_base)
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)
        out = self.tick_at(t0, 1)
        self.assertNotIn('moved behind', out)
        self.assertIn('waits at the head for its first reading', out)
        self.assertEqual(self.order('server'), ['S1', 'M2'])

    def test_a_matcher_head_does_not_move(self):
        self.write_list([self.item('M1', owner='matcher', train_checks=['replay']),
                         self.item('S2', train_checks=['suite'])])
        self.plan(**{'M1:replay': 'ready'})
        self.ready_item(self.server, 'M1', {'src/m.js': 'm\n'}, 'matcher-1')
        self.ready_item(self.server, 'S2', {'src/s.js': 's\n'}, 'server-2', base=self.server_base)
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0)
        out = self.tick_at(t0, 1)
        self.assertNotIn('moved behind', out)
        self.assertIn('waits at the head for its first reading', out)
        self.assertEqual(self.order('server'), ['M1', 'S2'])


if __name__ == '__main__':
    unittest.main()
