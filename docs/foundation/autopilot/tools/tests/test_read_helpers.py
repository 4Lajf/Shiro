"""More than one read helper at once (10.11, R400/R402): chats.py start <area> --read starts a read helper under the
same chats_max as every worker chat, and each one takes its own read item with worklist.py next --read."""
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_chats import ChatsCase  # noqa: E402

TOOLS = Path(__file__).resolve().parents[1]
WORKLIST = TOOLS / 'worklist.py'


def item(iid, colour='read', owner='app'):
    it = {'id': iid, 'title': iid, 'repo': 'app', 'owner': owner, 'colour': colour, 'paths': ['docs/**'],
          'may_touch_red': [], 'done_means': 'x', 'proof_needed': 'commit', 'size_hours': 1, 'state': 'todo',
          'attempts': 0}
    if colour == 'green':
        it['proof_marker'] = 'GATE_EXIT=0'
    return it


class ReadHelpers(ChatsCase):
    def write_list(self, items):
        (self.adir / 'weekend-list.json').write_text(json.dumps({'base': {}, 'items': items}), encoding='utf-8')

    def items(self):
        return {i['id']: i for i in json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))['items']}

    def worklist(self, *args):
        return self.run_tool(WORKLIST, *args)

    def take(self, who):
        """What a read helper does first: next --read, then start what it names."""
        code, out = self.worklist('next', '--area', 'app', '--read', '--who', who)
        self.assertEqual(code, 0, out)
        iid = out.strip().splitlines()[-1]
        code, out = self.worklist('start', iid, '--who', who)
        self.assertEqual(code, 0, out)
        return iid

    def test_a_second_read_helper_starts_and_takes_another_read_item(self):
        self.write_list([item('G1', colour='green'), item('R1'), item('R2'), item('R3'), item('S1', owner='server')])
        code, out = self.chats('start', 'app', '--read')
        self.assertEqual(code, 0, out)
        self.assertIn('started app-1', out)
        code, out = self.chats('start', 'app', '--read')
        self.assertEqual(code, 0, out)
        self.assertIn('started app-2', out)
        reg = self.registry()
        for n in ('app-1', 'app-2'):
            self.assertEqual((reg[n]['kind'], reg[n]['state'], reg[n].get('reads')), ('worker', 'running', True))
        prompt = self.calls()[-1]['args'][-1]
        self.assertIn('read helper "app-2"', prompt)
        self.assertIn('worklist.py next --area app --read --who app-2', prompt)
        self.assertIn('reader', self.chats('list')[1])
        first, second = self.take('app-1'), self.take('app-2')
        self.assertEqual((first, second), ('R1', 'R2'))                     # the green G1 is not a read helper's
        its = self.items()
        self.assertEqual((its['R1']['started_by'], its['R2']['started_by']), ('app-1', 'app-2'))
        self.assertEqual(its['G1']['state'], 'todo')
        self.assertEqual(self.worklist('next', '--area', 'app')[1].strip(), 'G1')   # a plain worker still gets G1

    def test_read_helpers_count_against_the_same_cap_as_every_worker(self):
        (self.adir / 'config.json').write_text(json.dumps({'chats_max': 2}), encoding='utf-8')
        self.assertEqual(self.chats('start', 'matcher')[0], 0)
        self.assertEqual(self.chats('start', 'app', '--read')[0], 0)
        code, out = self.chats('start', 'app', '--read')
        self.assertEqual(code, 1, out)
        self.assertIn('2 worker chats already run', out)

    def test_next_read_says_when_no_read_item_is_left(self):
        self.write_list([item('G1', colour='green'), item('R1')])
        self.take('app-1')
        code, out = self.worklist('next', '--area', 'app', '--read', '--who', 'app-2')
        self.assertEqual(code, 1, out)
        self.assertIn('read items only', out)


if __name__ == '__main__':
    unittest.main()
