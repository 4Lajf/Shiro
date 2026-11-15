"""readiness.py: the live lines of preflight.py (Claude sign-in, rented-machine credit, free room, a chat's heartbeat).
Every program is a fake here: no real claude, no rented machine, no chat."""
import io
import contextlib
import json
import re
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import preflight as pf  # noqa: E402
import readiness as rd  # noqa: E402

C = pf.Check


class SignIn(unittest.TestCase):
    def test_a_real_answer_is_ok(self):
        seen = []
        c = rd.signin_check(C, runner=lambda cmd, timeout: (seen.append(cmd), (0, 'ready\n'))[1])
        self.assertTrue(c.ok, c.line)
        self.assertIn('-p', seen[0])
        self.assertIn(rd.MODEL, seen[0])
        self.assertEqual(c.kinds, {'app', 'server', 'read'})

    def test_not_signed_in_is_missing_and_says_how(self):
        c = rd.signin_check(C, runner=lambda cmd, timeout: (1, 'Invalid API key · Please run /login\n'))
        self.assertFalse(c.ok)
        self.assertFalse(c.warn)
        self.assertIn('/login', c.line)

    def test_an_answer_without_the_word_is_missing(self):
        self.assertFalse(rd.signin_check(C, runner=lambda cmd, timeout: (0, '')).ok)
        self.assertFalse(rd.signin_check(C, runner=lambda cmd, timeout: (None, 'not installed')).ok)


class Credit(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        b = Path(self.tmp.name)
        self.ap = b / 'autopilot'
        self.ap.mkdir()
        (self.ap / 'pool.env').write_text('SHIRU_POOL_ACCOUNTS=a5,a6\nSHIRU_POOL_KEYFILES=a5:key-5,a6:key-6\nBOXQ_ONLY=1\n',
                                          encoding='utf-8')
        self.py = b / 'python.exe'
        self.py.write_text('', encoding='utf-8')
        self.secrets = b / 'secrets'
        self.paths = {'app': b, 'server': b}

    def tearDown(self):
        self.tmp.cleanup()

    def checks(self, out, code=0, cfg=None):
        self.cmd = None

        def runner(cmd, timeout):
            self.cmd = cmd
            return code, out
        return {c.name: c for c in rd.credit_checks(C, self.paths, cfg or {}, self.ap, self.py, self.secrets, runner)}

    def test_pool_env_names_the_key_files(self):
        self.assertEqual(rd.pool_keyfiles(self.ap), {'a5': 'key-5', 'a6': 'key-6'})

    def test_both_start_a_machine(self):
        cs = self.checks('a5 ok 1.5\na6 ok 1.4\n')
        self.assertTrue(cs['rented credit'].ok)
        self.assertNotIn('rented credit some', cs)
        self.assertIn('a5:key-5', self.cmd)
        self.assertIn('a6:key-6', self.cmd)
        self.assertEqual(self.cmd[self.cmd.index('--secrets') + 1], str(self.secrets))

    def test_one_out_of_credit_is_a_note_and_names_it(self):
        cs = self.checks('a5 ok 1.5\na6 refused DaytonaForbiddenError: Organization is suspended: Depleted credits\n')
        self.assertTrue(cs['rented credit'].ok)
        self.assertTrue(cs['rented credit some'].warn)
        self.assertIn('a6', cs['rented credit some'].line)
        self.assertIn('Depleted credits', cs['rented credit some'].line)

    def test_none_with_credit_is_missing_for_server_work(self):
        cs = self.checks('a5 refused X: Depleted credits\na6 nokey\n')
        c = cs['rented credit']
        self.assertFalse(c.ok)
        self.assertFalse(c.warn)
        self.assertEqual(c.kinds, {'server'})
        self.assertIn('a6 has no key file', c.line)

    def test_no_answer_at_all_is_missing(self):
        self.assertFalse(self.checks('Traceback: ImportError daytona\n', code=1)['rented credit'].ok)

    def test_the_accounts_come_from_the_config(self):
        self.checks('a7 ok 1\n', cfg={'rented_accounts': ['a7']})
        self.assertIn('a7:key-7', self.cmd)

    def test_no_python_is_missing(self):
        self.py.unlink()
        self.assertFalse(self.checks('a5 ok 1\n')['rented credit'].ok)

    def test_an_undeleted_machine_is_named(self):
        cs = self.checks('a5 ok 1\na5 undeleted box-1\na6 ok 1\n')
        self.assertTrue(cs['rented credit'].ok)
        self.assertIn('box-1', cs['rented credit leftover'].line)

    def test_the_probe_prints_no_key(self):
        """credit_probe.py itself: a key file's text is never printed, also when the provider's error echoes it."""
        import credit_probe
        (self.secrets).mkdir()
        (self.secrets / 'key-5').write_text('SECRETKEY123', encoding='utf-8')

        class Boom(Exception):
            pass

        fake = mock.MagicMock()
        fake.Daytona.side_effect = Boom('bad key SECRETKEY123')
        buf = io.StringIO()
        with mock.patch.dict('sys.modules', {'daytona': fake}), contextlib.redirect_stdout(buf):
            code = credit_probe.main(['--secrets', str(self.secrets), 'a5:key-5', 'a6:key-6'])
        self.assertEqual(code, 0)
        out = buf.getvalue()
        self.assertNotIn('SECRETKEY123', out)
        self.assertIn('a5 refused', out)
        self.assertIn('a6 nokey', out)


class Disk(unittest.TestCase):
    def test_floors_from_the_watcher(self):
        paths = {'app': Path(tempfile.gettempdir())}
        cs = rd.disk_checks(C, paths, {}, measure=lambda p: 100.0)
        self.assertTrue(all(c.ok for c in cs))
        self.assertEqual({c.name for c in cs}, {'disk_min_gb_system', 'disk_min_gb_data'})
        cs = rd.disk_checks(C, paths, {}, measure=lambda p: 20.0)
        by = {c.name: c for c in cs}
        self.assertTrue(by['disk_min_gb_system'].ok)          # 15 GB floor
        self.assertFalse(by['disk_min_gb_data'].ok)           # 40 GB floor
        cs = rd.disk_checks(C, paths, {'disk_min_gb_data': 10}, measure=lambda p: 20.0)
        self.assertTrue(all(c.ok for c in cs))


class Heartbeat(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ap = Path(self.tmp.name)
        (self.ap / 'state' / 'chats').mkdir(parents=True)
        self.paths = {'app': self.ap}
        self.calls = []

    def tearDown(self):
        self.tmp.cleanup()

    def runner(self, beat, name='preflight-2'):
        """A fake chats.py: the started chat writes its heartbeat (beat) and, as its prompt asks, the AUTOPILOT_CHAT its
        shell sees into the name file (name; None writes nothing)."""
        def run(cmd, timeout, cwd=None, env=None):
            self.calls.append(cmd[2:4])
            self.assertEqual(env['AUTOPILOT_DIR'], str(self.ap))
            if cmd[2] == 'start':
                self.prompt = cmd[cmd.index('--prompt') + 1]
                if beat:
                    (self.ap / 'state' / 'chats' / 'preflight-2.heartbeat').write_text('now', encoding='utf-8')
                if name is not None:
                    m = re.search(r"open\('([^']+)', 'w'\)", self.prompt)
                    Path(m.group(1)).write_text(name, encoding='utf-8')
                return 0, 'started preflight-2 (session abc)\n'
            return 0, 'stopped preflight-2 (gone from claude agents)\n'
        return run

    def clock(self):
        t = [0.0]

        def clock():
            t[0] += 1.0
            return t[0] + 1e9
        return clock

    def test_a_heartbeat_and_its_own_name_after_the_start_is_ok_and_the_chat_is_stopped(self):
        c = rd.heartbeat_check(C, self.paths, self.ap, runner=self.runner(True), wait_s=5, poll_s=0, sleep=lambda s: None)
        self.assertTrue(c.ok, c.line)
        self.assertIn('AUTOPILOT_CHAT=preflight-2', c.line)
        self.assertEqual(self.calls, [['start', 'preflight'], ['stop', 'preflight-2']])
        self.assertIn('AUTOPILOT_CHAT', self.prompt)
        self.assertIn((self.ap / 'state' / 'chats' / rd.NAME_FILE).as_posix(), self.prompt)

    def test_a_chat_whose_commands_do_not_see_its_name_is_missing(self):
        # council round 3, seat 1 #1: without AUTOPILOT_CHAT a chat's kit commands print no inbox
        for said, want in ((None, 'did not write AUTOPILOT_CHAT'), ('(not set)', 'AUTOPILOT_CHAT=(not set), not preflight-2'),
                           ('coordinator', 'AUTOPILOT_CHAT=coordinator, not preflight-2')):
            self.calls = []
            c = rd.heartbeat_check(C, self.paths, self.ap, runner=self.runner(True, name=said), wait_s=5, poll_s=0,
                                   sleep=lambda s: None, clock=self.clock() if said is None else time.time)
            self.assertFalse(c.ok, said)
            self.assertFalse(c.warn)
            self.assertIn(want, c.line)
            self.assertEqual(self.calls[-1], ['stop', 'preflight-2'])

    def test_a_name_file_from_an_earlier_run_does_not_count(self):
        old = self.ap / 'state' / 'chats' / rd.NAME_FILE
        old.write_text('preflight-2', encoding='utf-8')
        c = rd.heartbeat_check(C, self.paths, self.ap, runner=self.runner(True, name=None), wait_s=5, poll_s=0,
                               sleep=lambda s: None, clock=self.clock())
        self.assertFalse(c.ok, c.line)

    def test_no_heartbeat_is_missing_and_the_chat_is_still_stopped(self):
        t = [0.0]

        def clock():
            t[0] += 1.0
            return t[0] + 1e9
        c = rd.heartbeat_check(C, self.paths, self.ap, runner=self.runner(False), wait_s=5, poll_s=0,
                               sleep=lambda s: None, clock=clock)
        self.assertFalse(c.ok)
        self.assertIn('wrote no', c.line)
        self.assertEqual(self.calls[-1], ['stop', 'preflight-2'])

    def test_a_failed_start_is_missing(self):
        c = rd.heartbeat_check(C, self.paths, self.ap, runner=lambda cmd, timeout, cwd=None, env=None:
                               (2, 'refused: the work is stopped'), wait_s=1, sleep=lambda s: None)
        self.assertFalse(c.ok)
        self.assertIn('refused', c.line)


class Offline(unittest.TestCase):
    def test_offline_lines_are_missing_so_the_start_is_not_ready(self):
        cs = rd.live_checks(C, {'app': Path(tempfile.gettempdir())}, {}, Path('.'), Path('x'), Path('y'), offline=True)
        live = [c for c in cs if c.name in ('claude sign-in', 'rented credit', 'chat heartbeat')]
        self.assertEqual(len(live), 3)
        self.assertTrue(all(not c.ok and not c.warn for c in live))

    def test_no_sign_in_skips_the_chat(self):
        with mock.patch.object(rd, 'signin_check', return_value=C('claude sign-in', False, 'no', {'app'})), \
                mock.patch.object(rd, 'credit_checks', return_value=[]), \
                mock.patch.object(rd, 'heartbeat_check') as hb:
            cs = rd.live_checks(C, {'app': Path(tempfile.gettempdir())}, {}, Path('.'), Path('x'), Path('y'))
        hb.assert_not_called()
        self.assertFalse({c.name: c for c in cs}['chat heartbeat'].ok)

    def test_preflight_main_calls_the_live_lines(self):
        with mock.patch.object(rd, 'preflight_lines', return_value=[C('claude sign-in', False, 'Claude: NO', {'app'})]) as pl:
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                pf.main(['--quick', '--offline', '--list', str(Path(tempfile.gettempdir()) / 'none-xyz.json')])
        self.assertTrue(pl.called)
        self.assertTrue(pl.call_args.args[-1])            # --offline reaches it
        self.assertIn('MISSING Claude: NO', buf.getvalue())


if __name__ == '__main__':
    unittest.main()
