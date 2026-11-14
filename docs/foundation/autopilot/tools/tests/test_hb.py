"""hb.py: the heartbeat wrapper and the chat inbox; and boxq's real runner process on this PC (a local python only)."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
HB = TOOLS / 'hb.py'
sys.path.insert(0, str(TOOLS))
import boxq  # noqa: E402


class Heartbeat(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.adir = Path(self.tmp.name)
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_CHAT='matcher-2')
        self.env.pop('AUTOPILOT_NOW', None)
        self.chats = self.adir / 'state' / 'chats'

    def tearDown(self):
        self.tmp.cleanup()

    def run_hb(self, *args, env=None):
        r = subprocess.run([sys.executable, str(HB)] + list(args), capture_output=True, env=env or self.env)
        return r.returncode, r.stdout.decode('utf-8', 'replace')

    def test_beat_writes_only_a_time(self):
        self.assertEqual(self.run_hb('beat')[0], 0)
        text = (self.chats / 'matcher-2.heartbeat').read_text(encoding='utf-8')
        self.assertRegex(text.strip(), r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$')

    def test_wrapper_keeps_beating_and_passes_the_exit_code(self):
        code = 'import time; time.sleep(1.5); raise SystemExit(7)'
        p = subprocess.Popen([sys.executable, str(HB), '--every', '0.3', '--', sys.executable, '-c', code],
                             stdout=subprocess.PIPE, env=self.env)
        time.sleep(0.6)
        hb_file = self.chats / 'matcher-2.heartbeat'
        first = hb_file.stat().st_mtime_ns
        time.sleep(0.6)
        self.assertGreater(hb_file.stat().st_mtime_ns, first, 'written again while the command runs')
        self.assertEqual(p.wait(timeout=30), 7)
        p.stdout.close()

    def test_inbox_lines_printed_first_and_once(self):
        self.chats.mkdir(parents=True)
        (self.chats / 'matcher-2.inbox').write_text('a reading is owed for p4-4-4\nyour place was rebuilt\n', encoding='utf-8')
        code, out = self.run_hb('--', sys.executable, '-c', 'print("cmd")')
        self.assertEqual(code, 0)
        lines = out.strip().splitlines()
        self.assertEqual(lines[:2], ['inbox: a reading is owed for p4-4-4', 'inbox: your place was rebuilt'])
        self.assertEqual(lines[-1], 'cmd')
        code, out = self.run_hb('inbox')
        self.assertIn('nothing waiting', out)
        read = (self.chats / 'matcher-2.inbox.read').read_text(encoding='utf-8').splitlines()
        self.assertEqual(json.loads(read[0])['line'], 'a reading is owed for p4-4-4')

    def test_no_name_runs_without_a_heartbeat_and_says_so(self):
        env = dict(self.env)
        env.pop('AUTOPILOT_CHAT')
        code, out = self.run_hb('--', sys.executable, '-c', 'pass', env=env)
        self.assertEqual(code, 0)
        self.assertIn('without a heartbeat', out)
        self.assertEqual(self.run_hb('beat', env=env)[0], 3)

    def test_nothing_to_run_is_bad_usage(self):
        self.assertEqual(self.run_hb()[0], 3)


class RealRunner(unittest.TestCase):
    """boxq's detached runner on this PC: it runs the command, writes the log and the exit code; process liveness by
    number and start time."""

    def test_runner_writes_the_exit_code_and_liveness_is_seen(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            spec = d / 'spec.json'
            spec.write_text(json.dumps({'argv': [sys.executable, '-c', 'import time; print("hi"); time.sleep(1); raise SystemExit(3)'],
                                        'cwd': str(d), 'log': str(d / 'a.log'), 'rc_file': str(d / 'a.rc.json')}))
            out = boxq.Outside()
            runner = out.spawn([sys.executable, str(TOOLS / 'boxq.py'), '_run', str(spec)], dict(os.environ), d / 'r.log')
            self.assertTrue(out.alive(runner['pid'], runner['start']))
            self.assertFalse(out.alive(runner['pid'], (runner['start'] or 0) + 100), 'another start time is another process')
            for _ in range(200):
                if (d / 'a.rc.json').exists():
                    break
                time.sleep(0.1)
            rc = json.loads((d / 'a.rc.json').read_text(encoding='utf-8'))
            self.assertEqual(rc['rc'], 3)
            self.assertIn('hi', (d / 'a.log').read_text(encoding='utf-8'))
            for _ in range(100):
                if not out.alive(runner['pid'], runner['start']):
                    break
                time.sleep(0.1)
            self.assertFalse(out.alive(runner['pid'], runner['start']))


if __name__ == '__main__':
    unittest.main()
