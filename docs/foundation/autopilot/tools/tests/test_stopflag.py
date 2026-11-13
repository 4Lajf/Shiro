import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / 'stopflag.py'


class StopFlagTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.dir))
        self.env.pop('AUTOPILOT_NOW', None)

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args):
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, env=self.env)
        return r.returncode, r.stdout.decode('utf-8', 'replace')

    def test_clear_status_is_0(self):
        code, out = self.run_tool('status')
        self.assertEqual(code, 0)
        self.assertIn('not stopped', out)

    def test_set_makes_status_exit_2(self):
        code, _ = self.run_tool('set', '--cause', 'heartbeat', '--text', 'the coordinator is silent')
        self.assertEqual(code, 0)
        code, out = self.run_tool('status')
        self.assertEqual(code, 2)
        self.assertIn('heartbeat', out)
        self.assertEqual(len(out.strip().splitlines()), 1)
        flag = json.loads((self.dir / 'state' / 'STOP').read_text(encoding='utf-8'))
        self.assertEqual(set(flag), {'at', 'by', 'cause', 'text'})

    def test_second_set_keeps_first_cause(self):
        self.run_tool('set', '--cause', 'first', '--text', 'one')
        self.run_tool('set', '--cause', 'second', '--text', 'two')
        flag = json.loads((self.dir / 'state' / 'STOP').read_text(encoding='utf-8'))
        self.assertEqual(flag['cause'], 'first')
        hist = (self.dir / 'state' / 'stop-history.jsonl').read_text(encoding='utf-8').splitlines()
        self.assertEqual(len(hist), 2)

    def test_clear_needs_owner_or_coordinator(self):
        self.run_tool('set', '--cause', 'x', '--text', 'y')
        code, _ = self.run_tool('clear', '--by', 'somebody', '--why', 'because')
        self.assertEqual(code, 3)
        self.assertEqual(self.run_tool('status')[0], 2)
        code, out = self.run_tool('clear', '--by', 'owner', '--why', 'looked at it')
        self.assertEqual(code, 0)
        self.assertEqual(self.run_tool('status')[0], 0)
        code, out = self.run_tool('why')
        self.assertIn('last stop', out)

    def test_clear_when_not_set_fails(self):
        self.assertEqual(self.run_tool('clear', '--by', 'coordinator', '--why', 'nothing')[0], 1)

    def test_bad_usage_is_3(self):
        self.assertEqual(self.run_tool()[0], 3)
        self.assertEqual(self.run_tool('set', '--cause', 'x')[0], 3)
        self.assertEqual(self.run_tool('--help')[0], 0)


if __name__ == '__main__':
    unittest.main()
