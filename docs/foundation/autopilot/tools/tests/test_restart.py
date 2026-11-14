"""Tests for restart.py. Each test works in its own temporary autopilot folder
(AUTOPILOT_DIR), with the clock set by AUTOPILOT_NOW and a harmless fake
command (python printing one line) in place of the coordinator."""
import json
import os
import subprocess
import sys
import tempfile
import time
import types
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parents[1]
TOOL = TOOLS / 'restart.py'
T0 = datetime.fromisoformat('2026-11-14T10:00:00+01:00')
GIT_ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.invalid', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@example.invalid', 'GIT_CONFIG_NOSYSTEM': '1'}


def iso(t):
    return t.isoformat(timespec='seconds')


class RestartTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.adir = root / 'autopilot'
        (self.adir / 'state').mkdir(parents=True)
        self.app = root / 'app'
        self.app.mkdir()
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app))
        self.env.pop('AUTOPILOT_SERVER_REPO', None)
        self.write_list([{'id': 'A1', 'colour': 'green', 'state': 'todo', 'attempts': 0},
                         {'id': 'A2', 'colour': 'never', 'state': 'todo', 'attempts': 0}])
        self.fake = [sys.executable, '-c', 'import sys; print("fake coordinator started", sys.argv[1:])', 'hello']

    def tearDown(self):
        self.remove_folder()

    def remove_folder(self, wait_s=30):
        """restart.py starts the coordinator detached, its output into state/restart-<n>.log; the fake one may still
        hold that file for a moment after its line is in (on a busy PC: seconds), and Windows refuses to delete an
        open file (WinError 32). The folder is removed once it lets go, within wait_s (14 Nov ~16:00 a full kit run
        failed here; alone it passed). A second cleanup() removes what the first one left."""
        end = time.time() + wait_s
        while True:
            try:
                self.tmp.cleanup()
                return
            except PermissionError:
                if time.time() > end:
                    raise
                time.sleep(0.2)

    def write_list(self, items, base=None):
        (self.adir / 'weekend-list.json').write_text(
            json.dumps({'base': base or {'app': 'aaa', 'server': 'bbb'}, 'items': items}), encoding='utf-8')

    def config(self, **kw):
        (self.adir / 'config.json').write_text(json.dumps(kw), encoding='utf-8')

    def beat(self, t):
        (self.adir / 'state' / 'heartbeat.json').write_text(json.dumps({'coordinator': {'at': iso(t)}}), encoding='utf-8')

    def run_tool(self, *args, at=None):
        env = dict(self.env)
        if at is not None:
            env['AUTOPILOT_NOW'] = iso(at)
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def history(self):
        p = self.adir / 'state' / 'restarts.jsonl'
        if not p.exists():
            return []
        return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines() if l.strip()]

    def stop(self):
        p = self.adir / 'state' / 'STOP'
        return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None

    def wait_for_log(self, n=1):
        log = self.adir / 'state' / ('restart-%d.log' % n)
        end = time.time() + 20
        while time.time() < end:
            if log.exists() and 'fake coordinator started' in log.read_text(encoding='utf-8', errors='replace'):
                return log.read_text(encoding='utf-8', errors='replace')
            time.sleep(0.2)
        self.fail('the fake command wrote nothing to %s' % log)

    # ---- nothing to do ----
    def test_no_heartbeat_ever_means_no_restart(self):
        code, out = self.run_tool('run', at=T0)
        self.assertEqual(code, 1, out)
        self.assertIn('never written', out)
        self.assertEqual(self.history(), [])

    def test_recent_heartbeat_means_no_restart(self):
        self.beat(T0)
        code, out = self.run_tool('run', at=T0 + timedelta(minutes=200))
        self.assertEqual(code, 1, out)
        self.assertIn('beat 200 min ago', out)

    def test_no_open_work_means_no_restart(self):
        self.write_list([{'id': 'A1', 'colour': 'green', 'state': 'done'},
                         {'id': 'A2', 'colour': 'green', 'state': 'todo', 'attempts': 2},
                         {'id': 'A3', 'colour': 'never', 'state': 'todo'}])
        self.beat(T0)
        code, out = self.run_tool('run', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 1, out)
        self.assertIn('no open work', out)

    def test_stop_flag_blocks(self):
        self.config(restart_command=self.fake)
        self.beat(T0)
        (self.adir / 'state' / 'STOP').write_text(json.dumps({'at': iso(T0), 'by': 'watcher', 'cause': 'ledger', 'text': 'x'}),
                                                  encoding='utf-8')
        code, out = self.run_tool('run', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 2, out)
        self.assertIn('stopped', out)
        self.assertEqual(self.history(), [])

    def test_heartbeat_stop_blocks_unless_opted_in(self):
        self.beat(T0)
        (self.adir / 'state' / 'STOP').write_text(json.dumps({'at': iso(T0), 'by': 'watcher', 'cause': 'heartbeat',
                                                              'text': 'silent'}), encoding='utf-8')
        self.config(restart_command=self.fake)
        code, out = self.run_tool('check', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 2, out)
        self.config(restart_command=self.fake, restart_through_silence_stop=True)
        code, out = self.run_tool('run', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 0, out)
        self.wait_for_log()
        self.assertEqual(self.stop()['cause'], 'heartbeat')  # left for the coordinator to lift

    def test_owner_stop_on_control_branch_blocks(self):
        def git(*a):
            subprocess.run(['git', '-C', str(self.app)] + list(a), check=True, capture_output=True,
                           env=dict(os.environ, **GIT_ENV), timeout=60)
        git('init', '-q', '-b', 'master')
        (self.app / 'STOP').write_text('stop please\n', encoding='utf-8')
        git('add', 'STOP')
        git('commit', '-q', '-m', 'stop')
        sha = subprocess.run(['git', '-C', str(self.app), 'rev-parse', 'HEAD'], capture_output=True, text=True).stdout.strip()
        git('update-ref', 'refs/remotes/origin/control', sha)
        self.config(restart_command=self.fake)
        self.beat(T0)
        code, out = self.run_tool('run', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 2, out)
        self.assertIn('owner', out)

    # ---- acting ----
    def test_without_command_records_would_restart(self):
        self.beat(T0)
        code, out = self.run_tool('check', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 0, out)
        self.assertIn('would restart now', out)
        self.assertEqual(self.history(), [])  # check changes nothing
        code, out = self.run_tool('run', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 3, out)
        self.assertIn('no restart_command', out)
        h = self.history()
        self.assertEqual([e['action'] for e in h], ['would-restart'])
        self.assertFalse((self.adir / 'ledger.jsonl').exists())

    def test_restart_runs_command_and_writes_ledger(self):
        self.config(restart_command=self.fake)
        self.beat(T0)
        t1 = T0 + timedelta(hours=6)
        code, out = self.run_tool('run', at=t1)
        self.assertEqual(code, 0, out)
        self.assertIn('restart 1 of 3', out)
        log = self.wait_for_log(1)
        self.assertIn('hello', log)
        h = self.history()
        self.assertEqual([e['action'] for e in h], ['restart'])
        self.assertEqual(h[0]['n'], 1)
        entries = [json.loads(l) for l in (self.adir / 'ledger.jsonl').read_text(encoding='utf-8').splitlines() if l.strip()]
        self.assertEqual(len(entries), 1)
        e = entries[0]
        self.assertEqual((e['kind'], e['state'], e['who']), ('note', 'done', 'restart'))
        self.assertTrue(e['is_state'])
        self.assertEqual(e['mark']['how'], 'read')
        self.assertIn('heartbeat.json', e['mark']['where'])
        # right after: waiting for the heartbeat, no second start
        code, out = self.run_tool('run', at=t1 + timedelta(minutes=5))
        self.assertEqual(code, 1, out)
        self.assertIn('waiting for its heartbeat', out)
        code, out = self.run_tool('status', at=t1 + timedelta(minutes=5))
        self.assertEqual(code, 0, out)
        self.assertIn('restarts this weekend: 1 of 3', out)

    def test_one_silent_restart_is_recorded_and_the_next_follows(self):
        # PLAN-v10 A: one restart without a heartbeat is not yet the weekly limit; the next restart follows the gap
        self.config(restart_command=self.fake)
        self.beat(T0)
        t1 = T0 + timedelta(hours=6)
        code, out = self.run_tool('run', at=t1)
        self.assertEqual(code, 0, out)
        self.wait_for_log(1)
        code, out = self.run_tool('check', at=t1 + timedelta(minutes=16))
        self.assertNotIn('silent', [e['action'] for e in self.history()])  # check changes nothing
        code, out = self.run_tool('run', at=t1 + timedelta(minutes=16))
        self.assertEqual(code, 1, out)
        self.assertIn('at least 60 min apart', out)
        self.assertEqual([e['action'] for e in self.history()], ['restart', 'silent'])
        self.assertIsNone(self.stop())
        code, out = self.run_tool('run', at=t1 + timedelta(minutes=61))
        self.assertEqual(code, 0, out)
        self.assertIn('restart 2 of 3', out)
        self.wait_for_log(2)

    def test_two_silent_restarts_in_a_row_are_the_weekly_stop(self):
        self.config(restart_command=self.fake)
        self.beat(T0)
        t1 = T0 + timedelta(hours=6)
        self.assertEqual(self.run_tool('run', at=t1)[0], 0)
        self.wait_for_log(1)
        self.assertEqual(self.run_tool('run', at=t1 + timedelta(minutes=16))[0], 1)
        self.assertEqual(self.run_tool('run', at=t1 + timedelta(minutes=61))[0], 0)
        self.wait_for_log(2)
        code, out = self.run_tool('run', at=t1 + timedelta(minutes=61 + 10))
        self.assertEqual(code, 1, out)          # under 15 min: still waiting for the second one's heartbeat
        code, out = self.run_tool('run', at=t1 + timedelta(minutes=61 + 16))
        self.assertEqual(code, 2, out)
        self.assertIn('weekly limit', out)
        s = self.stop()
        self.assertEqual(s['cause'], 'weekly-limit')
        self.assertTrue((self.adir / 'state' / 'weekly_stop.json').exists())
        self.assertIn('weekly-stop', [e['action'] for e in self.history()])
        self.assertIn('report', [e for e in self.history() if e['action'] == 'weekly-stop'][0])
        # never again this weekend, even with the flag lifted
        (self.adir / 'state' / 'STOP').unlink()
        code, out = self.run_tool('run', at=t1 + timedelta(hours=12))
        self.assertEqual(code, 2, out)
        self.assertIn('weekly limit', out)
        self.assertFalse((self.adir / 'state' / 'restart-3.log').exists())

    def test_limit_message_in_the_restarted_session_log_is_the_weekly_stop(self):
        fake_claude = Path(self.tmp.name) / 'fake_claude.py'
        fake_claude.write_text(
            'import json, sys\n'
            'a = sys.argv[1:]\n'
            'if a[:2] == ["agents", "--json"]: print(json.dumps([]))\n'
            'elif a[:1] == ["logs"]: print("You have hit your limit. It resets Thursday 09:00.")\n',
            encoding='utf-8')
        self.env['AUTOPILOT_CLAUDE'] = json.dumps([sys.executable, str(fake_claude)])
        # the restart command prints the session id, as claude --bg does
        self.config(restart_command=[sys.executable, '-c', 'print("fake coordinator started 1a2b3c4d")'])
        self.beat(T0)
        t1 = T0 + timedelta(hours=6)
        self.assertEqual(self.run_tool('run', at=t1)[0], 0)
        self.wait_for_log(1)
        code, out = self.run_tool('run', at=t1 + timedelta(minutes=3))
        self.assertEqual(code, 2, out)
        self.assertEqual(self.stop()['cause'], 'weekly-limit')

    def test_boot_after_the_last_heartbeat_restarts_at_once(self):
        self.config(restart_command=self.fake)
        self.beat(T0)
        code, out = self.run_tool('run', at=T0 + timedelta(minutes=20))
        self.assertEqual(code, 1, out)                       # no boot seen: the 300-minute wait holds
        self.env['AUTOPILOT_BOOT_AT'] = iso(T0 + timedelta(minutes=10))
        code, out = self.run_tool('run', at=T0 + timedelta(minutes=20))
        self.assertEqual(code, 0, out)
        self.assertIn('booted', out)
        self.wait_for_log(1)

    def test_a_crashed_coordinator_restarts_at_once_but_not_a_live_one(self):
        fake_claude = Path(self.tmp.name) / 'fake_claude.py'
        listing = Path(self.tmp.name) / 'listing.json'
        listing.write_text(json.dumps([{'sessionId': 'abcdef12-0000', 'name': 'coordinator', 'status': 'busy'}]),
                           encoding='utf-8')
        fake_claude.write_text(
            'import sys\n'
            'a = sys.argv[1:]\n'
            'if a[:2] == ["agents", "--json"]: print(open(%r, encoding="utf-8").read())\n'
            'elif a[:1] == ["logs"]: print("working on item A1")\n' % str(listing), encoding='utf-8')
        self.env['AUTOPILOT_CLAUDE'] = json.dumps([sys.executable, str(fake_claude)])
        (self.adir / 'state' / 'chats').mkdir(parents=True, exist_ok=True)
        (self.adir / 'state' / 'chats' / 'registry.json').write_text(json.dumps(
            {'coordinator': {'kind': 'coordinator', 'id': 'abcdef12', 'state': 'registered'}}), encoding='utf-8')
        self.config(restart_command=self.fake)
        self.beat(T0)
        code, out = self.run_tool('run', at=T0 + timedelta(minutes=20))
        self.assertEqual(code, 1, out)                       # its session still runs: no restart
        listing.write_text('[]', encoding='utf-8')
        code, out = self.run_tool('run', at=T0 + timedelta(minutes=20))
        self.assertEqual(code, 0, out)
        self.assertIn('crash', out)
        self.wait_for_log(1)

    def test_beat_after_restart_then_next_wave_restarts_again(self):
        self.config(restart_command=self.fake)
        self.beat(T0)
        t1 = T0 + timedelta(hours=6)
        self.assertEqual(self.run_tool('run', at=t1)[0], 0)
        self.wait_for_log(1)
        self.beat(t1 + timedelta(minutes=10))
        t2 = t1 + timedelta(minutes=10) + timedelta(hours=6)
        code, out = self.run_tool('run', at=t2)
        self.assertEqual(code, 0, out)
        self.assertIn('restart 2 of 3', out)
        self.wait_for_log(2)

    def test_after_third_restart_silence_stops(self):
        self.config(restart_command=self.fake)
        key = 'app aaa, server bbb'
        with open(self.adir / 'state' / 'restarts.jsonl', 'w', encoding='utf-8') as f:
            for n in (1, 2, 3):
                f.write(json.dumps({'at': iso(T0 + timedelta(hours=n)), 'action': 'restart', 'weekend': key, 'n': n}) + '\n')
            f.write(json.dumps({'at': iso(T0), 'action': 'restart', 'weekend': 'app old, server old', 'n': 1}) + '\n')
        self.beat(T0 + timedelta(hours=3, minutes=10))
        code, out = self.run_tool('run', at=T0 + timedelta(hours=9))
        self.assertEqual(code, 2, out)
        s = self.stop()
        self.assertEqual(s['cause'], 'restarts-used')
        self.assertIn('third restart', s['text'])
        self.assertFalse((self.adir / 'state' / 'restart-4.log').exists())

    def test_other_weekends_do_not_count(self):
        self.config(restart_command=self.fake)
        with open(self.adir / 'state' / 'restarts.jsonl', 'w', encoding='utf-8') as f:
            for n in (1, 2, 3):
                f.write(json.dumps({'at': iso(T0 - timedelta(days=7)), 'action': 'restart', 'weekend': 'app old, server old', 'n': n}) + '\n')
        self.beat(T0)
        code, out = self.run_tool('run', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 0, out)
        self.assertIn('restart 1 of 3', out)
        self.wait_for_log(1)

    def test_a_coordinator_still_holding_its_log_does_not_break_the_clean_up(self):
        # the fake keeps its log open 3 s after its line, as a slow exit on a busy PC does
        self.config(restart_command=[sys.executable, '-c', 'import sys, time; print("fake coordinator started"); '
                                     'sys.stdout.flush(); time.sleep(3)'])
        self.beat(T0)
        self.assertEqual(self.run_tool('run', at=T0 + timedelta(hours=6))[0], 0)
        self.wait_for_log(1)
        self.remove_folder()
        self.assertFalse(Path(self.tmp.name).exists())

    def test_command_that_cannot_start_sets_stop(self):
        self.config(restart_command=[str(Path(self.tmp.name) / 'no-such-program.exe')])
        self.beat(T0)
        code, out = self.run_tool('run', at=T0 + timedelta(hours=6))
        self.assertEqual(code, 2, out)
        self.assertEqual(self.stop()['cause'], 'restart-failed')

    def test_bad_usage(self):
        code, out = self.run_tool()
        self.assertEqual(code, 3, out)
        code, out = self.run_tool('jump')
        self.assertEqual(code, 3, out)


class FakeTick:
    """Stands in for kernel32.GetTickCount64 the way ctypes calls it: the count is returned through the restype set
    on the function (ctypes' default: a signed 32-bit int, which wraps a count past 24.9 days)."""
    def __init__(self, ms, raw=False):
        import ctypes
        self.ms, self.raw, self.restype, self.argtypes = ms, raw, ctypes.c_int, None

    def __call__(self):
        return self.ms if self.raw else self.restype(self.ms).value


class BootTimeTest(unittest.TestCase):
    """The boot read from this PC's uptime (council round 2, seat 1 #5)."""
    def setUp(self):
        sys.path.insert(0, str(TOOLS))
        import restart
        self.restart = restart
        self.env = mock.patch.dict(os.environ)
        self.env.start()
        os.environ.pop('AUTOPILOT_NOW', None)
        os.environ.pop('AUTOPILOT_BOOT_AT', None)

    def tearDown(self):
        self.env.stop()

    def boot_with(self, tick):
        import ctypes
        fake = types.SimpleNamespace(kernel32=types.SimpleNamespace(GetTickCount64=tick))
        with mock.patch.object(self.restart.os, 'name', 'nt'), mock.patch.object(ctypes, 'windll', fake, create=True):
            return self.restart.boot_time()

    def test_thirty_days_of_uptime_is_a_boot_thirty_days_ago(self):
        days30 = 30 * 24 * 3600 * 1000
        before = datetime.now().astimezone()
        boot = self.boot_with(FakeTick(days30))
        self.assertIsNotNone(boot)
        self.assertLess(boot, before)
        self.assertLess(abs((before - boot) - timedelta(days=30)), timedelta(minutes=1))

    def test_a_boot_later_than_now_is_unknown(self):
        self.assertIsNone(self.boot_with(FakeTick(-5 * 60 * 1000, raw=True)))

    def test_a_short_uptime_still_reads(self):
        boot = self.boot_with(FakeTick(2 * 3600 * 1000))
        self.assertLess(abs((datetime.now().astimezone() - boot) - timedelta(hours=2)), timedelta(minutes=1))


if __name__ == '__main__':
    unittest.main()
