"""Tests for ledger.py. Each test works in its own temporary autopilot folder
(AUTOPILOT_DIR), never on the real ledger."""
import datetime as dt
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / 'ledger.py'


class LedgerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.adir = Path(self.tmp.name) / 'autopilot'
        self.adir.mkdir()
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir))

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args):
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=self.env, timeout=60)
        return r.returncode, r.stdout + r.stderr

    def add(self, text='a thing found', kind='finding'):
        code, out = self.run_tool('add', '--who', 'chat-a', '--kind', kind, '--text', text, '--source', 'test')
        self.assertEqual(code, 0, out)
        return out.strip()

    def write_raw(self, lines):
        with io.open(str(self.adir / 'ledger.jsonl'), 'a', encoding='utf-8', newline='\n') as f:
            for l in lines:
                f.write(l + '\n')

    def entries(self):
        with io.open(str(self.adir / 'ledger.jsonl'), encoding='utf-8') as f:
            return [json.loads(l) for l in f if l.strip()]

    def old_entry(self, eid='L0001', state='open', ref='', minutes=120):
        at = (dt.datetime.now().astimezone() - dt.timedelta(minutes=minutes)).isoformat(timespec='seconds')
        return json.dumps({'id': eid, 'at': at, 'who': 'chat-a', 'kind': 'promise', 'text': 'add the line',
                           'source': 'test', 'state': state, 'ref': ref})

    def test_add_numbers_entries_in_order(self):
        self.assertEqual(self.add(), 'L0001')
        self.assertEqual(self.add(), 'L0002')
        e = self.entries()
        self.assertEqual([x['state'] for x in e], ['open', 'open'])
        self.assertRegex(e[0]['at'], r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$')

    def test_add_refuses_unknown_kind_and_empty_text(self):
        code, out = self.run_tool('add', '--who', 'a', '--kind', 'rumour', '--text', 'x', '--source', 's')
        self.assertEqual(code, 1, out)
        code, out = self.run_tool('add', '--who', 'a', '--kind', 'note', '--text', '  ', '--source', 's')
        self.assertEqual(code, 1, out)
        self.assertFalse((self.adir / 'ledger.jsonl').exists())

    def test_check_passes_on_fresh_and_empty(self):
        code, out = self.run_tool('check')
        self.assertEqual(code, 0, out)
        self.add()
        code, out = self.run_tool('check')
        self.assertEqual(code, 0, out)

    def test_check_fails_on_open_entry_older_than_limit(self):
        self.write_raw([self.old_entry(minutes=61)])
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('L0001', out)
        self.assertIn('not placed', out)
        code, out = self.run_tool('check', '--max-age-min', '120')
        self.assertEqual(code, 0, out)

    def test_check_passes_on_old_entry_that_is_placed(self):
        self.write_raw([self.old_entry(state='listed', ref='A1')])
        code, out = self.run_tool('check')
        self.assertEqual(code, 0, out)

    def test_check_fails_on_malformed_line(self):
        self.add()
        self.write_raw(['{"id": "L0002", "at": '])
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('line 2', out)

    def test_check_fails_on_missing_field_and_placed_without_ref(self):
        self.write_raw([json.dumps({'id': 'L0001', 'at': '2026-11-13T10:00:00+01:00', 'who': 'a'})])
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('lacks', out)
        (self.adir / 'ledger.jsonl').unlink()
        self.write_raw([self.old_entry(state='done', ref='', minutes=1)])
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('proof', out)

    def test_check_fails_on_duplicate_id(self):
        self.write_raw([self.old_entry(state='listed', ref='A1'), self.old_entry(state='listed', ref='A1')])
        code, out = self.run_tool('check')
        self.assertEqual(code, 1, out)
        self.assertIn('twice', out)

    def test_dropped_needs_owner(self):
        eid = self.add()
        code, out = self.run_tool('set', eid, '--state', 'dropped', '--ref', 'not needed')
        self.assertEqual(code, 1, out)
        code, out = self.run_tool('set', eid, '--state', 'dropped', '--ref', 'not needed', '--by', 'coordinator')
        self.assertEqual(code, 1, out)
        self.assertEqual(self.entries()[0]['state'], 'open')
        code, out = self.run_tool('set', eid, '--state', 'dropped', '--ref', 'not needed', '--by', 'owner')
        self.assertEqual(code, 0, out)
        self.assertEqual(self.entries()[0]['state'], 'dropped')

    def test_set_needs_ref_and_known_item(self):
        eid = self.add()
        code, out = self.run_tool('set', eid, '--state', 'listed')
        self.assertEqual(code, 1, out)
        with io.open(str(self.adir / 'weekend-list.json'), 'w', encoding='utf-8') as f:
            json.dump({'base': {}, 'items': [{'id': 'A1'}]}, f)
        code, out = self.run_tool('set', eid, '--state', 'listed', '--ref', 'B9')
        self.assertEqual(code, 1, out)
        code, out = self.run_tool('set', eid, '--state', 'listed', '--ref', 'A1')
        self.assertEqual(code, 0, out)
        e = self.entries()[0]
        self.assertEqual((e['state'], e['ref']), ('listed', 'A1'))
        self.assertEqual(len(e['history']), 1)

    def test_set_unknown_id_refused(self):
        self.add()
        code, out = self.run_tool('set', 'L0099', '--state', 'done', '--ref', 'x')
        self.assertEqual(code, 1, out)

    def test_set_keeps_other_lines(self):
        self.add('one')
        self.add('two')
        self.add('three')
        code, out = self.run_tool('set', 'L0002', '--state', 'yours', '--ref', 'Q4')
        self.assertEqual(code, 0, out)
        e = self.entries()
        self.assertEqual([x['text'] for x in e], ['one', 'two', 'three'])
        self.assertEqual([x['state'] for x in e], ['open', 'yours', 'open'])

    def test_list_and_stats(self):
        self.add('one', 'finding')
        self.add('two', 'question')
        code, out = self.run_tool('list', '--state', 'open', '--who', 'chat-a')
        self.assertEqual(code, 0, out)
        self.assertIn('2 entries shown', out)
        code, out = self.run_tool('stats')
        self.assertEqual(code, 0, out)
        self.assertIn('finding 1', out)
        self.assertIn('question 1', out)

    def test_bad_usage_exit_3(self):
        code, out = self.run_tool('add', '--who', 'a')
        self.assertEqual(code, 3, out)
        code, out = self.run_tool()
        self.assertEqual(code, 3, out)

    def test_ledger_writes_under_stop_flag(self):
        (self.adir / 'state').mkdir()
        (self.adir / 'state' / 'STOP').write_text('{"at":"x","by":"watcher","cause":"test","text":"t"}', encoding='utf-8')
        self.assertEqual(self.add(), 'L0001')

    def test_stale_lock_is_taken_over(self):
        (self.adir / 'state').mkdir()
        lock = self.adir / 'state' / 'autopilot.lock'
        lock.write_text('{"pid": 1}', encoding='utf-8')
        old = time.time() - 300
        os.utime(str(lock), (old, old))
        self.assertEqual(self.add(), 'L0001')
        self.assertFalse(lock.exists())

    def test_root_argument_wins(self):
        other = Path(self.tmp.name) / 'other'
        other.mkdir()
        code, out = self.run_tool('--root', str(other), 'add', '--who', 'a', '--kind', 'finding', '--text', 't', '--source', 's')
        self.assertEqual(code, 0, out)
        self.assertTrue((other / 'ledger.jsonl').exists())
        self.assertFalse((self.adir / 'ledger.jsonl').exists())


if __name__ == '__main__':
    unittest.main()
