"""Tests for guardrail G16 (a state is either read, with where and when, or
reported, with who and "not checked") in ledger.py and report.py. Each test
works in its own temporary autopilot folder (AUTOPILOT_DIR) with a temporary
folder as the app repo, never on the real ledger."""
import datetime as dt
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
LEDGER = TOOLS / 'ledger.py'
REPORT = TOOLS / 'report.py'


class ReadOrReportedTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.adir = root / 'autopilot'
        (self.adir / 'state').mkdir(parents=True)
        self.app = root / 'app'
        self.app.mkdir()
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app))
        self.env.pop('AUTOPILOT_SERVER_REPO', None)
        self.saved = self.app / 'goal-read.txt'
        self.saved.write_text('goal: none\n', encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def tool(self, tool, *args):
        r = subprocess.run([sys.executable, str(tool)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=self.env, timeout=120, cwd=self.tmp.name)
        return r.returncode, r.stdout + r.stderr

    def add(self, *extra, text='the goal of chat B is cleared'):
        # a note needs its read-or-reported mark; an entry added here without one is a finding
        kind = 'note' if any(x in extra for x in ('--read-from', '--reported-by', '--is-state', '--read-at')) else 'finding'
        return self.tool(LEDGER, 'add', '--who', 'coordinator', '--kind', kind, '--text', text, '--source', 'test', *extra)

    def entries(self):
        with io.open(str(self.adir / 'ledger.jsonl'), encoding='utf-8') as f:
            return [json.loads(l) for l in f if l.strip()]

    def write_raw(self, objs):
        with io.open(str(self.adir / 'ledger.jsonl'), 'a', encoding='utf-8', newline='\n') as f:
            for o in objs:
                f.write(json.dumps(o) + '\n')

    def raw(self, eid, **kw):
        e = {'id': eid, 'at': dt.datetime.now().astimezone().isoformat(timespec='seconds'), 'who': 'coordinator',
             'kind': 'note', 'text': 'a state', 'source': 'test', 'state': 'listed', 'ref': 'A1'}
        e.update(kw)
        return e

    def build(self):
        out_md = Path(self.tmp.name) / 'report.md'
        code, out = self.tool(REPORT, 'build', '--out', str(out_md))
        return code, out, (out_md.read_text(encoding='utf-8') if out_md.exists() else None)

    # ---- ledger ----
    def test_add_read_mark(self):
        code, out = self.add('--read-from', str(self.saved))
        self.assertEqual(code, 0, out)
        e = self.entries()[0]
        self.assertTrue(e['is_state'])
        self.assertEqual(e['mark']['how'], 'read')
        self.assertEqual(e['mark']['where'], self.saved.resolve().as_posix())
        self.assertRegex(e['mark']['when'], r'^\d{4}-\d\d-\d\dT')

    def test_add_read_mark_with_time(self):
        code, out = self.add('--read-from', str(self.saved), '--read-at', '2026-11-13T09:15:00+01:00')
        self.assertEqual(code, 0, out)
        self.assertEqual(self.entries()[0]['mark']['when'], '2026-11-13T09:15:00+01:00')

    def test_read_mark_refuses_missing_file_under_repo_or_state(self):
        code, out = self.add('--read-from', str(self.app / 'nothing-here.txt'))
        self.assertEqual(code, 1, out)
        self.assertIn('does not exist', out)
        code, out = self.add('--read-from', str(self.adir / 'state' / 'gone.json'))
        self.assertEqual(code, 1, out)
        self.assertFalse((self.adir / 'ledger.jsonl').exists())

    def test_read_mark_outside_the_repos_is_kept_with_a_note(self):
        code, out = self.add('--read-from', 'Z:/somewhere/else.txt')
        self.assertEqual(code, 0, out)
        self.assertIn('nobody checked that it exists', out)

    def test_read_mark_accepts_a_web_read_and_refuses_bad_times(self):
        code, out = self.add('--read-from', 'https://example.invalid/status (saved with the proofs)')
        self.assertEqual(code, 0, out)
        code, out = self.add('--read-from', str(self.saved), '--read-at', 'yesterday')
        self.assertEqual(code, 1, out)
        future = (dt.datetime.now().astimezone() + dt.timedelta(hours=2)).isoformat(timespec='seconds')
        code, out = self.add('--read-from', str(self.saved), '--read-at', future)
        self.assertEqual(code, 1, out)
        self.assertIn('future', out)

    def test_add_reported_mark(self):
        code, out = self.add('--reported-by', 'chat B')
        self.assertEqual(code, 0, out)
        e = self.entries()[0]
        self.assertEqual(e['mark'], {'how': 'reported', 'who': 'chat B', 'checked': 'not checked'})

    def test_marks_refused_together_or_empty_or_bare_state(self):
        for extra in (('--read-from', str(self.saved), '--reported-by', 'chat B'),
                      ('--reported-by', ' '),
                      ('--is-state',),
                      ('--read-at', '2026-11-13T09:15:00+01:00')):
            code, out = self.add(*extra)
            self.assertEqual(code, 1, '%s: %s' % (extra, out))
        self.assertFalse((self.adir / 'ledger.jsonl').exists())

    def test_old_entries_stay_valid_and_are_not_states(self):
        code, out = self.add()
        self.assertEqual(code, 0, out)
        self.assertNotIn('is_state', self.entries()[0])
        code, out = self.tool(LEDGER, 'check')
        self.assertEqual(code, 0, out)
        code, out = self.tool(LEDGER, 'states')
        self.assertIn('0 states shown', out)

    def test_set_adds_a_mark_and_keeps_the_old_one_in_history(self):
        self.add(text='the job is running')
        code, out = self.tool(LEDGER, 'set', 'L0001', '--state', 'open', '--reported-by', 'chat C')
        self.assertEqual(code, 0, out)
        self.assertIn('not checked', out)
        code, out = self.tool(LEDGER, 'set', 'L0001', '--state', 'open', '--read-from', str(self.saved))
        self.assertEqual(code, 0, out)
        e = self.entries()[0]
        self.assertEqual(e['mark']['how'], 'read')
        self.assertEqual(e['history'][-1]['mark_was']['how'], 'reported')
        code, out = self.tool(LEDGER, 'set', 'L0001', '--state', 'open', '--is-state')
        self.assertEqual(code, 0, out)  # it already carries a mark

    def test_states_listing(self):
        self.add('--read-from', str(self.saved), text='goal cleared')
        self.add('--reported-by', 'chat B', text='build passed')
        self.add(text='plain note')
        code, out = self.tool(LEDGER, 'states')
        self.assertEqual(code, 0, out)
        self.assertIn('2 states shown', out)
        self.assertIn('read in', out)
        self.assertIn('reported by chat B, not checked', out)
        code, out = self.tool(LEDGER, 'states', '--how', 'reported')
        self.assertIn('1 state shown', out)
        self.assertNotIn('goal cleared', out)

    def test_check_fails_on_state_without_mark(self):
        self.write_raw([self.raw('L0001', is_state=True)])
        code, out = self.tool(LEDGER, 'check')
        self.assertEqual(code, 1, out)
        self.assertIn('neither where it was read nor who reported it', out)
        (self.adir / 'ledger.jsonl').unlink()
        self.write_raw([self.raw('L0001', is_state=True, mark={'how': 'reported', 'who': 'chat B'})])
        code, out = self.tool(LEDGER, 'check')
        self.assertEqual(code, 1, out)
        self.assertIn('not checked', out)

    # ---- report ----
    def test_report_prints_the_two_kinds_apart(self):
        self.add('--read-from', str(self.saved), text='the goal of chat B is cleared')
        self.add('--reported-by', 'chat C', text='the nightly run finished')
        self.add(text='an ordinary note')
        code, out, md = self.build()
        self.assertEqual(code, 0, out)
        a = md.index('Read by the coordinator (with where)')
        b = md.index('Reported by a chat, not checked')
        self.assertLess(a, b)
        read_block, rep_block = md[a:b], md[b:md.index('## ', b + 5)]
        self.assertIn('the goal of chat B is cleared', read_block)
        self.assertIn('goal-read.txt', read_block)
        self.assertNotIn('nightly run', read_block)
        self.assertIn('the nightly run finished', rep_block)
        self.assertIn('Reported by chat C, not checked', rep_block)
        self.assertNotIn('ordinary note', read_block + rep_block)

    def test_report_with_old_ledger_has_empty_blocks(self):
        self.add(text='an ordinary note')
        code, out, md = self.build()
        self.assertEqual(code, 0, out)
        self.assertIn('Reported by a chat, not checked', md)
        self.assertIn('None.', md)

    def test_report_refuses_unmarked_state(self):
        self.write_raw([self.raw('L0001', is_state=True, text='the goal is cleared'),
                        self.raw('L0002', is_state=True, mark={'how': 'read', 'where': '', 'when': 'x'}),
                        self.raw('L0003', text='fine')])
        code, out, md = self.build()
        self.assertEqual(code, 1, out)
        self.assertIsNone(md)
        self.assertIn('L0001', out)
        self.assertIn('L0002', out)
        self.assertNotIn('L0003', out)
        self.assertIn('the report was not written', out)


if __name__ == '__main__':
    unittest.main()
