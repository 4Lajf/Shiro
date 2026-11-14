import argparse
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
TOOL = TOOLS / 'watcher.py'
REAL_PAGE = TOOLS.parents[1] / '02-decisions.md'

spec = importlib.util.spec_from_file_location('watcher_under_test', TOOL)
watcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watcher)


def stamp(t):
    return t.isoformat(timespec='seconds')


class WatcherTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        cfg = t / 'gitconfig'
        cfg.write_text('[user]\n\tname = Test\n\temail = test@example.invalid\n[safe]\n\tdirectory = *\n'
                       '[init]\n\tdefaultBranch = master\n[core]\n\tautocrlf = false\n', encoding='utf-8')
        self._old_env = dict(os.environ)
        self.ap = t / 'ap'
        self.ap.mkdir()
        self.repo = t / 'repo'
        self.repo.mkdir()
        os.environ.update({'GIT_CONFIG_GLOBAL': str(cfg), 'GIT_CONFIG_NOSYSTEM': '1', 'AUTOPILOT_DIR': str(self.ap)})
        os.environ.pop('AUTOPILOT_NOW', None)
        self.git('init', '-q')
        (self.repo / 'a.txt').write_text('a\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'base')
        self.base = self.git('rev-parse', 'HEAD').stdout.decode().strip()
        self.config({})
        self.args = argparse.Namespace(strict=False, app_repo=None, server_repo=None)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._old_env)
        self.tmp.cleanup()

    # helpers
    def git(self, *args, repo=None):
        r = subprocess.run(['git', '-C', str(repo or self.repo)] + list(args), capture_output=True)
        if r.returncode != 0:
            raise AssertionError(r.stderr.decode('utf-8', 'replace'))
        return r

    def config(self, extra):
        data = {'app_repo': str(self.repo), 'weekend_branch': 'weekend', 'freeze_main': True}
        data.update(extra)
        (self.ap / 'config.json').write_text(json.dumps(data), encoding='utf-8')

    def work_list(self, items):
        (self.ap / 'weekend-list.json').write_text(json.dumps({'base': {'app': self.base}, 'items': items}),
                                                   encoding='utf-8')

    def at(self, t):
        os.environ['AUTOPILOT_NOW'] = stamp(t)

    def cli(self, *args):
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True)
        return r.returncode, r.stdout.decode('utf-8', 'replace')

    def ctx(self):
        return {'now': watcher.now(), 'repos': watcher.repos(self.args)}

    def stop(self):
        p = self.ap / 'state' / 'STOP'
        return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None

    def once(self, *checks):
        return watcher.run_once(self.args, [(c, getattr(watcher, 'check_' + c.replace('-', '_'))) for c in checks])

    # heartbeat
    def test_old_heartbeat_sets_the_flag(self):
        t0 = datetime.now().astimezone()
        self.at(t0)
        self.assertEqual(self.cli('beat', '--who', 'coordinator')[0], 0)
        self.at(t0 + timedelta(minutes=30))
        self.assertTrue(watcher.check_heartbeat(self.ctx())[0])
        self.at(t0 + timedelta(minutes=46))
        self.assertEqual(self.once('heartbeat'), 1)
        self.assertEqual(self.stop()['cause'], 'heartbeat')
        self.assertIn('silent', self.stop()['text'])

    def test_no_heartbeat_fails(self):
        ok, line = watcher.check_heartbeat(self.ctx())
        self.assertFalse(ok)

    # jobs
    def test_quiet_job_log_sets_the_flag(self):
        log = self.ap / 'job.log'
        log.write_text('working\n', encoding='utf-8')
        self.assertEqual(self.cli('job', 'add', '--name', 'replay', '--log', str(log), '--expect-min', '600')[0], 0)
        self.assertTrue(watcher.check_jobs(self.ctx())[0])
        old = time.time() - 31 * 60
        os.utime(log, (old, old))
        self.assertEqual(self.once('jobs'), 1)
        self.assertEqual(self.stop()['cause'], 'jobs')
        self.assertIn('replay', self.stop()['text'])

    def test_job_past_its_end_and_job_done(self):
        log = self.ap / 'job.log'
        log.write_text('x\n', encoding='utf-8')
        t0 = datetime.now().astimezone()
        self.at(t0)
        self.cli('job', 'add', '--name', 'build', '--log', str(log), '--expect-min', '10')
        self.at(t0 + timedelta(minutes=11))
        os.utime(log, None)
        ok, line = watcher.check_jobs(self.ctx())
        self.assertFalse(ok)
        self.assertIn('past its expected end', line)
        self.assertEqual(self.cli('job', 'done', '--name', 'build')[0], 0)
        self.assertTrue(watcher.check_jobs(self.ctx())[0])
        self.assertEqual(self.cli('job', 'done', '--name', 'build')[0], 1)

    def test_job_add_refused_while_stopped(self):
        (self.ap / 'state').mkdir(exist_ok=True)
        (self.ap / 'state' / 'STOP').write_text(json.dumps({'cause': 'x', 'text': 'y'}), encoding='utf-8')
        self.assertEqual(self.cli('job', 'add', '--name', 'n', '--log', 'l', '--expect-min', '5')[0], 2)

    # running in circles
    def test_three_identical_failures_set_the_flag(self):
        self.cli('failure', '--item', 'A', '--text', 'Test 12 FAILED  at line 40')
        self.cli('failure', '--item', 'A', '--text', 'test 13 failed at line 41')
        self.assertTrue(watcher.check_circles(self.ctx())[0])
        self.cli('failure', '--item', 'B', '--text', 'TEST 7 failed at   line 9')
        self.assertEqual(self.once('circles'), 1)
        self.assertEqual(self.stop()['cause'], 'circles')
        self.assertIn('same failure was recorded 3 times', self.stop()['text'])
        data = json.loads((self.ap / 'state' / 'attempts.json').read_text(encoding='utf-8'))
        self.assertEqual(data['failures'][0]['sig'], 'test # failed at line #')

    def test_failures_count_again_after_the_stop_is_lifted(self):
        for _ in range(3):
            self.cli('failure', '--item', 'A', '--text', 'same words')
        self.assertFalse(watcher.check_circles(self.ctx())[0])
        subprocess.run([sys.executable, str(TOOLS / 'stopflag.py'), 'set', '--cause', 'c', '--text', 't'],
                       capture_output=True)
        time.sleep(1.1)
        subprocess.run([sys.executable, str(TOOLS / 'stopflag.py'), 'clear', '--by', 'owner', '--why', 'seen'],
                       capture_output=True)
        self.assertTrue(watcher.check_circles(self.ctx())[0])

    def test_six_hours_without_progress_sets_the_flag(self):
        self.git('checkout', '-q', '-b', 'weekend')
        self.work_list([{'id': 'A', 'state': 'doing', 'attempts': 0, 'colour': 'green'}])
        t0 = datetime.now().astimezone()
        self.at(t0)
        self.assertTrue(watcher.check_circles(self.ctx())[0])
        self.at(t0 + timedelta(hours=5))
        self.assertTrue(watcher.check_circles(self.ctx())[0])
        self.at(t0 + timedelta(hours=7))
        self.assertEqual(self.once('circles'), 1)
        self.assertIn('no item done and no new commit', self.stop()['text'])

    def test_a_usage_stop_stays_a_usage_stop_through_the_watcher_rounds(self):
        # council round 2, seat 1 #2: the coordinator goes silent (a usage stop), an item and a job are in work; the
        # watcher keeps running every 15 minutes for 8 hours. Only "heartbeat" may be recorded: the six-hour counter
        # and the quiet job are not read while the flag is set, so the restart still sees a usage stop.
        sys.path.insert(0, str(TOOLS))
        import chats
        self.git('checkout', '-q', '-b', 'weekend')
        self.work_list([{'id': 'A', 'state': 'doing', 'attempts': 0, 'colour': 'green'}])
        log = self.ap / 'job.log'
        log.write_text('working\n', encoding='utf-8')
        t0 = datetime.now().astimezone()
        self.at(t0)
        self.assertEqual(self.cli('beat', '--who', 'coordinator')[0], 0)
        self.assertEqual(self.cli('job', 'add', '--name', 'replay', '--log', str(log), '--expect-min', '6000')[0], 0)
        self.assertEqual(self.once('heartbeat', 'jobs', 'circles'), 0)
        last_write = (t0 + timedelta(minutes=50)).timestamp()   # the job wrote until 50 min, then went quiet
        os.utime(log, (last_write, last_write))
        for n in range(4, 33):      # 1 h to 8 h after the last beat, every 15 minutes
            self.at(t0 + timedelta(minutes=15 * n))
            self.once('heartbeat', 'jobs', 'circles')
        self.assertEqual(self.stop()['cause'], 'heartbeat')
        hist = [json.loads(l) for l in (self.ap / 'state' / 'stop-history.jsonl').read_text(encoding='utf-8').splitlines()]
        self.assertEqual({e.get('cause') for e in hist if e.get('action') in ('set', 'set-while-set')}, {'heartbeat'})
        self.assertTrue(chats.heartbeat_stop_only(self.ap))
        last = json.loads((self.ap / 'state' / 'watch.log').read_text(encoding='utf-8').splitlines()[-1])
        lines = {r['check']: r for r in last['results']}
        self.assertTrue(lines['jobs']['ok'])
        self.assertIn('not checked while the work is stopped', lines['jobs']['line'])
        self.assertTrue(lines['circles']['ok'])

    def test_no_progress_counts_again_once_the_stop_is_lifted(self):
        self.git('checkout', '-q', '-b', 'weekend')
        self.work_list([{'id': 'A', 'state': 'doing', 'attempts': 0, 'colour': 'green'}])
        t0 = datetime.now().astimezone()
        self.at(t0)
        self.assertTrue(watcher.check_circles(self.ctx())[0])
        subprocess.run([sys.executable, str(TOOLS / 'stopflag.py'), 'set', '--cause', 'heartbeat', '--text', 'silent'],
                       capture_output=True)
        self.at(t0 + timedelta(hours=7))
        self.assertTrue(watcher.check_circles(self.ctx())[0])
        subprocess.run([sys.executable, str(TOOLS / 'stopflag.py'), 'clear', '--by', 'owner', '--why', 'seen'],
                       capture_output=True)
        self.at(t0 + timedelta(hours=7, minutes=15))
        self.assertTrue(watcher.check_circles(self.ctx())[0])
        self.at(t0 + timedelta(hours=13, minutes=30))
        ok, line = watcher.check_circles(self.ctx())
        self.assertFalse(ok)
        self.assertIn('no item done and no new commit', line)

    def test_no_progress_is_fine_when_nothing_is_doing(self):
        self.work_list([{'id': 'A', 'state': 'todo', 'attempts': 0}])
        t0 = datetime.now().astimezone()
        self.at(t0)
        watcher.check_circles(self.ctx())
        self.at(t0 + timedelta(hours=9))
        self.assertTrue(watcher.check_circles(self.ctx())[0])

    def test_new_commit_counts_as_progress(self):
        self.git('checkout', '-q', '-b', 'weekend')
        self.work_list([{'id': 'A', 'state': 'doing', 'attempts': 0}])
        t0 = datetime.now().astimezone()
        self.at(t0 - timedelta(hours=7))
        watcher.check_circles(self.ctx())
        self.at(t0)
        (self.repo / 'b.txt').write_text('b\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'progress')
        self.assertTrue(watcher.check_circles(self.ctx())[0])

    def test_item_with_two_attempts_still_doing_fails(self):
        self.work_list([{'id': 'A', 'state': 'doing', 'attempts': 2}])
        ok, line = watcher.check_circles(self.ctx())
        self.assertFalse(ok)
        self.assertIn('item A has failed twice', line)

    def test_too_many_ledger_entries_fail(self):
        t = stamp(datetime.now().astimezone())
        with open(self.ap / 'ledger.jsonl', 'w', encoding='utf-8') as f:
            for n in range(61):
                f.write(json.dumps({'id': 'L%04d' % n, 'at': t, 'kind': 'note', 'text': 'x'}) + '\n')
        ok, line = watcher.check_circles(self.ctx())
        self.assertFalse(ok)
        self.assertIn('61 ledger entries', line)

    # a check that raises
    def test_a_check_that_raises_sets_watcher_error(self):
        def boom(ctx):
            raise ValueError('inside the check')
        code = watcher.run_once(self.args, [('ledger', lambda c: (True, 'fine')), ('boom', boom)])
        self.assertEqual(code, 1)
        self.assertEqual(self.stop()['cause'], 'watcher-error')
        last = json.loads((self.ap / 'state' / 'watch.log').read_text(encoding='utf-8').splitlines()[-1])
        self.assertEqual([r['ok'] for r in last['results']], [True, False])
        self.assertEqual(last['stop_set_now'], 'watcher-error')

    def test_could_not_run_is_a_failure_only_when_strict(self):
        missing = [('x', lambda c: (None, 'could not run: x.py is missing'))]
        self.assertEqual(watcher.run_once(self.args, missing), 0)
        self.assertIsNone(self.stop())
        self.args.strict = True
        self.assertEqual(watcher.run_once(self.args, missing), 1)
        self.assertEqual(self.stop()['cause'], 'x')

    def test_missing_tool_is_could_not_run(self):
        ok, line = watcher.run_tool('no_such_tool.py', 'check')
        self.assertIsNone(ok)
        self.assertEqual(line, 'could not run: no_such_tool.py is missing')

    def test_first_failure_wins_and_all_pass_exits_0(self):
        checks = [('one', lambda c: (True, 'a')), ('two', lambda c: (False, 'first problem')),
                  ('three', lambda c: (False, 'second problem'))]
        self.assertEqual(watcher.run_once(self.args, checks), 1)
        self.assertEqual(self.stop()['cause'], 'two')
        self.assertEqual(self.stop()['text'], 'first problem')
        (self.ap / 'state' / 'STOP').unlink()
        self.assertEqual(watcher.run_once(self.args, [('one', lambda c: (True, 'a'))]), 0)
        self.assertIsNone(self.stop())

    # branches, gate, decisions
    def test_too_many_branches_fail(self):
        for b in ('weekend', 'x1', 'x2', 'x3'):
            self.git('branch', b)
        self.assertTrue(watcher.check_branches(self.ctx())[0])
        self.git('branch', 'x4')
        ok, line = watcher.check_branches(self.ctx())
        self.assertFalse(ok)
        self.assertIn('4 branches', line)

    def test_gate_check_on_weekend_branch(self):
        self.work_list([{'id': 'A', 'state': 'doing', 'colour': 'green', 'repo': 'app', 'paths': ['src/**']}])
        (self.ap / 'red-lines.json').write_text(json.dumps({'lines': []}), encoding='utf-8')
        self.assertTrue(watcher.check_gate(self.ctx())[0])  # no weekend branch yet
        self.git('checkout', '-q', '-b', 'weekend')
        (self.repo / 'src').mkdir()
        (self.repo / 'src' / 'a.js').write_text('x\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', '[item:A] good')
        self.assertTrue(watcher.check_gate(self.ctx())[0])
        (self.repo / 'src' / 'b.js').write_text('x\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'untagged')
        ok, line = watcher.check_gate(self.ctx())
        self.assertFalse(ok)
        self.assertIn('names no item', line)

    def test_decisions_check(self):
        page = self.repo / 'docs' / 'foundation' / '02-decisions.md'
        page.parent.mkdir(parents=True)
        shutil.copyfile(REAL_PAGE, page)
        self.assertFalse(watcher.check_decisions(self.ctx())[0])  # no record yet
        subprocess.run([sys.executable, str(TOOLS / 'decisions_lock.py'), 'snapshot', '--repo', str(self.repo)],
                       capture_output=True, check=True)
        self.assertTrue((self.ap / 'decisions.lock.json').exists())
        self.assertTrue(watcher.check_decisions(self.ctx())[0])
        text = page.read_text(encoding='utf-8')
        page.write_text(text.replace('never searches by itself', 'searches by itself', 1), encoding='utf-8')
        ok, line = watcher.check_decisions(self.ctx())
        self.assertFalse(ok)
        self.assertIn('R3', line)

    # the owner's stop
    def test_owner_stop_on_control_branch(self):
        bare = Path(self.tmp.name) / 'remote.git'
        subprocess.run(['git', 'init', '-q', '--bare', str(bare)], check=True)
        self.git('remote', 'add', 'origin', str(bare))
        ok, line = watcher.check_owner_stop(self.ctx())
        self.assertTrue(ok, line)  # no control branch at all
        self.git('checkout', '-q', '--orphan', 'control')
        self.git('rm', '-q', '-rf', '.')
        (self.repo / 'STOP').write_text('stop now please\n', encoding='utf-8')
        self.git('add', 'STOP')
        self.git('commit', '-q', '-m', 'stop')
        self.git('push', '-q', 'origin', 'control')
        self.git('checkout', '-q', 'master')
        self.git('branch', '-D', 'control')
        self.assertEqual(self.once('owner-stop'), 1)
        self.assertEqual(self.stop()['cause'], 'owner-stop')
        self.assertIn('stop now please', self.stop()['text'])

    def test_owner_stop_offline_is_could_not_run(self):
        self.git('remote', 'add', 'origin', str(Path(self.tmp.name) / 'nowhere.git'))
        ok, line = watcher.check_owner_stop(self.ctx())
        self.assertIsNone(ok)
        self.assertIn('could not reach GitHub', line)
        self.assertEqual(self.once('owner-stop'), 0)
        self.assertIsNone(self.stop())

    # the live status page
    def test_live_status_three_failures_then_stop(self):
        self.config({'live_status_url': 'http://127.0.0.1:9/status.json'})
        self.assertTrue(watcher.check_live(self.ctx())[0])
        self.assertTrue(watcher.check_live(self.ctx())[0])
        ok, line = watcher.check_live(self.ctx())
        self.assertFalse(ok)
        self.assertIn('3 times in a row', line)
        self.assertEqual(json.loads((self.ap / 'state' / 'live-fails.json').read_text(encoding='utf-8'))['count'], 3)

    def test_live_status_publish_false_and_user_agent(self):
        seen = {}

        class Handler(BaseHTTPRequestHandler):
            body = b'{"publish": {"ok": false}}'

            def do_GET(self):
                seen['ua'] = self.headers.get('User-Agent')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(Handler.body)

            def log_message(self, *a):
                pass

        server = HTTPServer(('127.0.0.1', 0), Handler)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            self.config({'live_status_url': 'http://127.0.0.1:%d/s' % server.server_port,
                         'user_agent': 'shiru-coord-check'})
            ok, line = watcher.check_live(self.ctx())
            self.assertFalse(ok)
            self.assertIn('cannot publish', line)
            self.assertEqual(seen['ua'], 'shiru-coord-check')
            Handler.body = b'{"publish": {"ok": true}}'
            self.assertTrue(watcher.check_live(self.ctx())[0])
        finally:
            server.shutdown()
            server.server_close()

    # the command line
    def test_once_cli_logs_and_stops(self):
        code, out = self.cli('once', '--app-repo', str(self.repo))
        self.assertEqual(code, 1)  # no heartbeat, no decisions record
        log = (self.ap / 'state' / 'watch.log').read_text(encoding='utf-8').splitlines()
        self.assertEqual(len(log), 1)
        entry = json.loads(log[0])
        self.assertEqual([r['check'] for r in entry['results']],
                         ['ledger', 'worklist', 'gate', 'decisions', 'branches', 'heartbeat', 'jobs', 'circles',
                          'owner-stop', 'live-status', 'main-line', 'disk', 'rented', 'chats', 'landings'])
        self.assertIsNotNone(self.stop())
        code, out = self.cli('why')
        self.assertTrue(out.startswith('stopped:'))

    def test_loop_keeps_logging_while_stopped_and_never_clears(self):
        (self.ap / 'state').mkdir(exist_ok=True)
        (self.ap / 'state' / 'STOP').write_text(json.dumps({'cause': 'owner-stop', 'text': 'x'}), encoding='utf-8')
        code, _ = self.cli('loop', '--every', '0', '--max-runs', '2', '--app-repo', str(self.repo))
        self.assertEqual(code, 0)
        log = (self.ap / 'state' / 'watch.log').read_text(encoding='utf-8').splitlines()
        self.assertEqual(len(log), 2)
        self.assertTrue(all(json.loads(l)['stop_was_set'] for l in log))
        self.assertEqual(self.stop()['cause'], 'owner-stop')

    def test_bad_usage(self):
        self.assertEqual(self.cli()[0], 3)
        self.assertEqual(self.cli('job')[0], 3)
        self.assertEqual(self.cli('--help')[0], 0)


if __name__ == '__main__':
    unittest.main()
