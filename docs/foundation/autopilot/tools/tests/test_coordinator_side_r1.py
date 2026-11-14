"""Round-1 fixes of the coordinator's side (council on the build, 14 Nov; seat 3 findings 1, 4 and 5, seat 2 finding 3
chat half, seat 3 finding 6's 60 GB readiness line; the owner's R502 and R503 in every start text):
- a chat started by chats.py gets its name, the kit folder and pool.env through its own settings file (a background
  chat is started by Claude Code's background service, which does not pass this process's environment on) and runs
  without the desktop app's sign-in variables; the heartbeat hook takes the chat's name from its own command;
- the coordinator restarted by restart.py is named (AUTOPILOT_CHAT=coordinator), so a kit command it runs prints its
  inbox;
- a worker silent over 45 minutes is stopped and its items handed back (`chats.py silent --act`), never under a stop;
- `claude agents` marks a finished session with "state", not "status";
- the Monday report shows the landing lines (given-up ones too), the train's leftovers, the excused self-test count
  changes, the cost per job and per kind, and the holds;
- the readiness check says when the job queue's drive has under 60 GB free.
A fake claude program stands in for the real one; no real chat is started."""
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
CHATS = TOOLS / 'chats.py'
HOOK = TOOLS / 'hooks' / 'post_heartbeat.py'

FAKE = r'''
import json, os, sys
from pathlib import Path
here = Path(os.environ['FAKE_CLAUDE_DIR'])
a = sys.argv[1:]
listing = here / 'listing.json'
items = json.loads(listing.read_text(encoding='utf-8')) if listing.exists() else []
with open(here / 'calls.jsonl', 'a', encoding='utf-8') as f:
    f.write(json.dumps({'args': a, 'env': sorted(os.environ)}) + '\n')
if a and a[0] == '--bg':
    name = a[a.index('-n') + 1]
    sid = 'ab%06d' % (len(items) + 1)
    items.append({'sessionId': sid + '-0000-0000', 'name': name, 'status': 'busy'})
    listing.write_text(json.dumps(items), encoding='utf-8')
    print('Started background session %s' % sid)
elif a[:2] == ['agents', '--json']:
    print(json.dumps(items))
elif a and a[0] in ('stop', 'kill'):
    keep = [e for e in items if not (e['sessionId'].startswith(a[1]) or e['name'] == a[1])]
    listing.write_text(json.dumps(keep), encoding='utf-8')
    print('stopped')
'''

T0 = datetime.fromisoformat('2026-11-14T10:00:00+01:00')


def iso(t):
    return t.isoformat(timespec='seconds')


class Case(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.t = t
        self.adir = t / 'ap'
        (self.adir / 'state' / 'chats').mkdir(parents=True)
        (self.adir / 'pool.env').write_text('BOXQ_ONLY=1\n', encoding='utf-8')
        (t / 'fake_claude.py').write_text(FAKE, encoding='utf-8')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), FAKE_CLAUDE_DIR=str(t),
                        AUTOPILOT_CLAUDE=json.dumps([sys.executable, str(t / 'fake_claude.py')]),
                        AUTOPILOT_APP_REPO=str(t / 'no-app'), AUTOPILOT_SERVER_REPO=str(t / 'no-server'))
        for k in ('AUTOPILOT_CHAT', 'AUTOPILOT_NOW'):
            self.env.pop(k, None)

    def tearDown(self):
        self.tmp.cleanup()

    def go(self, *args, env=None, tool=CHATS):
        r = subprocess.run([sys.executable, str(tool)] + [str(a) for a in args], capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=env or self.env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def calls(self):
        p = self.t / 'calls.jsonl'
        return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines()] if p.exists() else []

    def write(self, rel, data):
        p = self.adir / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(data if isinstance(data, str) else json.dumps(data), encoding='utf-8')
        return p

    def registry(self):
        return json.loads((self.adir / 'state' / 'chats' / 'registry.json').read_text(encoding='utf-8'))


class ChatSettings(Case):
    def test_the_chat_is_named_by_its_own_settings_file_and_starts_without_the_hosts_sign_in(self):
        env = dict(self.env, CLAUDE_CODE_ENTRYPOINT='claude-desktop', CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH='1',
                   CLAUDECODE='1', CLAUDE_CODE_GIT_BASH_PATH='C:/git/bin/bash.exe')
        code, out = self.go('start', 'server', env=env)
        self.assertEqual(code, 0, out)
        call = self.calls()[-1]
        a = call['args']
        settings = json.loads(Path(a[a.index('--settings') + 1]).read_text(encoding='utf-8'))
        self.assertEqual(settings['env']['AUTOPILOT_CHAT'], 'server-1')
        self.assertEqual(Path(settings['env']['AUTOPILOT_DIR']).resolve(), self.adir.resolve())
        self.assertEqual(Path(settings['env']['SHIRU_POOL_ENV']).resolve(), (self.adir / 'pool.env').resolve())
        hook = settings['hooks']['PostToolUse'][0]['hooks'][0]['command']
        self.assertIn('--chat server-1', hook)
        self.assertIn('--dir', hook)
        for gone in ('CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SDK_HAS_HOST_AUTH_REFRESH', 'CLAUDECODE'):
            self.assertNotIn(gone, call['env'])                      # the host's sign-in does not reach the chat
        self.assertIn('CLAUDE_CODE_GIT_BASH_PATH', call['env'])     # the user's own setting is kept
        self.assertIn('SHIRU_POOL_ENV', call['env'])

    def test_the_hook_writes_the_heartbeat_named_in_its_command_without_any_variable(self):
        env = {k: v for k, v in self.env.items() if k not in ('AUTOPILOT_DIR', 'AUTOPILOT_CHAT')}
        r = subprocess.run([sys.executable, '-I', str(HOOK), '--chat', 'app-4', '--dir', str(self.adir)], input='{}',
                           capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual((r.returncode, r.stdout, r.stderr), (0, '', ''))
        self.assertTrue((self.adir / 'state' / 'chats' / 'app-4.heartbeat').is_file())

    def test_every_start_text_names_the_owners_rules_r502_and_r503(self):
        import chats
        import setup_pc
        for text in (chats.worker_prompt('app-1', 'app'), chats.reviewer_prompt('review-1', 'A1'), setup_pc.RESTART_PROMPT):
            self.assertIn('R502: weird and unpopular edge cases are fine', text)
            self.assertIn('R503: plan for the normal run', text)
        readme = (TOOLS.parent / 'README.md').read_text(encoding='utf-8')
        self.assertIn('**R502:**', readme)
        self.assertIn('**R503:**', readme)

    def test_a_finished_session_marked_by_state_is_not_running(self):
        import chats
        listing = [{'sessionId': '2f9be7ac-4cda', 'name': 'server-1', 'state': 'stopped'}]
        self.assertFalse(chats.session_running(listing, 'server-1', '2f9be7ac'))
        self.assertTrue(chats.session_running([{'sessionId': 'x1234567', 'name': 'app-1', 'status': 'idle'}], 'app-1', None))


class CoordinatorInbox(Case):
    def test_the_restarted_coordinator_is_named_and_its_kit_commands_print_its_inbox(self):
        os.environ['AUTOPILOT_DIR'] = str(self.adir)
        try:
            spec = importlib.util.spec_from_file_location('restart_r1_under_test', TOOLS / 'restart.py')
            restart = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(restart)
            cmd, env = restart.coordinator_command(['C:/u/.local/bin/claude.exe', '--bg', '-n', 'coordinator', 'go'],
                                                   {'coordinator_name': 'coordinator'})
        finally:
            os.environ.pop('AUTOPILOT_DIR', None)
        self.assertEqual(cmd[1], '--settings')
        self.assertEqual(json.loads(Path(cmd[2]).read_text(encoding='utf-8'))['env']['AUTOPILOT_CHAT'], 'coordinator')
        self.assertEqual(env['AUTOPILOT_CHAT'], 'coordinator')
        self.go('inbox', 'coordinator', '--add', 'item S1: run the look on commit abc', '--from', 'train')
        run_env = dict(self.env, **{k: env[k] for k in ('AUTOPILOT_CHAT', 'AUTOPILOT_DIR')})
        code, out = self.go('status', env=run_env, tool=TOOLS / 'train.py')
        self.assertIn('inbox: ', out)
        self.assertIn('item S1: run the look on commit abc', out)


class Silent(Case):
    def setUp(self):
        super().setUp()
        self.write('weekend-list.json', {'items': [
            {'id': 'S1', 'title': 's', 'colour': 'green', 'owner': 'server', 'state': 'doing', 'started_by': 'server-1',
             'started_at': iso(T0)},
            {'id': 'S2', 'title': 's', 'colour': 'green', 'owner': 'server', 'state': 'todo', 'reserved_for': 'server-1'},
            {'id': 'A1', 'title': 'a', 'colour': 'green', 'owner': 'app', 'state': 'doing', 'started_by': 'app-1',
             'started_at': iso(T0)}]})
        self.write('state/chats/registry.json', {
            'server-1': {'kind': 'worker', 'area': 'server', 'state': 'running', 'id': 'ab000001', 'started_at': iso(T0)},
            'app-1': {'kind': 'worker', 'area': 'app', 'state': 'running', 'id': 'ab000002', 'started_at': iso(T0)}})
        self.write('state/chats/server-1.heartbeat', iso(T0) + '\n')
        self.write('state/chats/app-1.heartbeat', iso(T0 + timedelta(minutes=40)) + '\n')
        self.write('../listing.json', [{'sessionId': 'ab000002-0', 'name': 'app-1', 'status': 'busy'}])   # server-1 gone

    def at(self, minutes):
        return dict(self.env, AUTOPILOT_NOW=iso(T0 + timedelta(minutes=minutes)))

    def items(self):
        return {i['id']: i for i in json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))['items']}

    def test_a_worker_silent_over_45_minutes_is_stopped_and_its_items_handed_back(self):
        code, out = self.go('silent', env=self.at(50))
        self.assertIn('server-1: silent for 50 min', out)
        self.assertIn('gone from claude agents', out)
        self.assertNotIn('app-1:', out)                                   # 10 minutes since its heartbeat
        self.assertEqual(self.items()['S1']['state'], 'doing')            # without --act nothing changes
        code, out = self.go('silent', '--act', env=self.at(50))
        self.assertEqual(code, 0, out)
        it = self.items()
        self.assertEqual(it['S1']['state'], 'todo')
        self.assertNotIn('started_by', it['S1'])
        self.assertEqual(it['S1'].get('attempts', 0), 0)                  # not a try
        self.assertNotIn('reserved_for', it['S2'])
        self.assertEqual(it['A1']['state'], 'doing')                      # the live worker keeps its item
        self.assertEqual(self.registry()['server-1']['state'], 'stopped')
        code, out = self.go('next', '--area', 'server', '--who', 'server-2', env=self.at(51), tool=TOOLS / 'worklist.py')
        self.assertEqual((code, out.strip().splitlines()[-1]), (0, 'S1'))  # the next chat of the area can take it

    def test_nobody_is_handed_on_during_a_stop(self):
        self.write('state/STOP', {'at': iso(T0), 'by': 'watcher', 'cause': 'heartbeat', 'text': 'silent'})
        code, out = self.go('silent', '--act', env=self.at(120))
        self.assertEqual(code, 2, out)
        self.assertEqual(self.items()['S1']['state'], 'doing')

    def test_time_under_a_stop_does_not_count(self):
        self.write('state/stop-history.jsonl', json.dumps({'at': iso(T0 + timedelta(minutes=30)), 'action': 'clear'}) + '\n')
        code, out = self.go('silent', '--act', env=self.at(50))   # 20 minutes since the stop was lifted
        self.assertEqual(self.items()['S1']['state'], 'doing', out)


class MondayReport(Case):
    def test_landings_leftovers_excused_counts_spend_and_holds_are_in_the_report(self):
        lines = [{'kind': 'landing', 'id': 'L1', 'at': iso(T0), 'item': 'S1', 'chat': 'server-1', 'old': 'a', 'new': 'b'},
                 {'kind': 'done', 'id': 'L1', 'at': iso(T0)},
                 {'kind': 'landing', 'id': 'L2', 'at': iso(T0), 'item': 'S2', 'chat': 'server-2', 'old': 'b', 'new': 'c'},
                 {'kind': 'abandoned', 'id': 'L2', 'at': iso(T0), 'why': 'push never made; its checks no longer all match'}]
        self.write('state/train/server.landings.jsonl', '\n'.join(json.dumps(l) for l in lines) + '\n')
        self.write('state/train/server-frozen-exceptions.json',
                   {'entries': [{'test': 'test/a.test.js', 'pass': True, 'asserts': 12, 'piece': 'M1'}]})
        res = [('0123456789abcdef', 'suite', 'S1', 'passed', 1.25, None),
               ('fedcba9876543210', 'selftests', 'M1', 'passed', 0.5, [['test/a.test.js', 'assert calls 10 frozen, 12 now', 'M1']]),
               ('00112233445566aa', 'fullcheck', 'M1', 'hold', None, None)]
        for jid, kind, item, cls, spend, excused in res:
            r = {'id': jid, 'kind': kind, 'item': item, 'class': cls, 'spend_usd': spend, 'ended': iso(T0),
                 'detail': 'the server has not enough disk (exit 5)' if cls == 'hold' else 'ok'}
            if excused:
                r['excused'] = excused
            self.write('state/boxq/done/%s/result.json' % jid, r)
        self.write('state/boxq/fullcheck-hold.json', {'at': iso(T0), 'why': 'the server has not enough disk', 'final': True})
        self.write('weekend-list.json', {'items': []})
        out = self.t / 'report.md'
        code, said = self.go('build', '--out', out, tool=TOOLS / 'report.py')
        self.assertEqual(code, 0, said)
        text = out.read_text(encoding='utf-8')
        self.assertIn('The server: 2 landing line(s), 1 given up.', text)
        self.assertIn('item S2 by server-2: given up (nothing landed) (push never made', text)
        self.assertIn('## Left over from the train', text)
        self.assertIn('- `test/a.test.js`: passes, 12 asserts, for item M1.', text)
        self.assertIn('excused for M1', text)
        self.assertIn('Total 1.75 dollars over 3 finished job(s); 1 job(s) recorded no cost.', text)
        self.assertIn('By kind: selftests 0.50, suite 1.25.', text)
        self.assertIn('- `0123456789abcdef`: suite check of item S1, passed, 1.25 dollars.', text)
        self.assertIn('`00112233445566aa` (item M1) ended on hold', text)
        self.assertIn('Paused now, since', text)


class Readiness(unittest.TestCase):
    def test_under_60_gb_for_the_job_queue_is_a_missing_line(self):
        import preflight
        paths = {'server': 'D:/nowhere/anime-release-index'}
        low = preflight.disk_checks(paths, {}, free_gb=lambda p: 59.0)[0]
        self.assertFalse(low.ok)
        self.assertIn('under 60 GB', low.line)
        self.assertEqual(low.kinds, {'app', 'server'})
        self.assertTrue(preflight.disk_checks(paths, {}, free_gb=lambda p: 61.0)[0].ok)


if __name__ == '__main__':
    unittest.main()
