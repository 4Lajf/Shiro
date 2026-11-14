"""Tests for chats.py (start with AUTOPILOT_CHAT and the heartbeat hook, review slots, stop --workers / --all, inbox),
the heartbeat hook tools/hooks/post_heartbeat.py (a timestamp only, prints nothing), and looks.py (the PC lock with
its owner). A fake claude program stands in for the real one; no real chat is started."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime, timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
CHATS = TOOLS / 'chats.py'
LOOKS = TOOLS / 'looks.py'
HOOK = TOOLS / 'hooks' / 'post_heartbeat.py'

FAKE_CLAUDE = r'''
import json, os, sys
from pathlib import Path
here = Path(os.environ['FAKE_CLAUDE_DIR'])
a = sys.argv[1:]
listing = here / 'listing.json'
items = json.loads(listing.read_text(encoding='utf-8')) if listing.exists() else []
with open(here / 'calls.jsonl', 'a', encoding='utf-8') as f:
    f.write(json.dumps({'args': a, 'chat': os.environ.get('AUTOPILOT_CHAT'), 'dir': os.environ.get('AUTOPILOT_DIR')}) + '\n')
if a and a[0] == '--bg':
    name = a[a.index('-n') + 1]
    n = len(items) + 1
    sid = 'ab%06d' % n
    items.append({'sessionId': sid + '-0000-0000', 'name': name, 'status': 'busy', 'kind': 'background'})
    listing.write_text(json.dumps(items), encoding='utf-8')
    print('Started background session %s' % sid)
elif a[:2] == ['agents', '--json']:
    print(json.dumps(items))
elif a and a[0] in ('stop', 'kill'):
    keep = [e for e in items if not (e['sessionId'].startswith(a[1]) or e['name'] == a[1])]
    if os.environ.get('FAKE_CLAUDE_STUCK') and a[1].startswith(os.environ['FAKE_CLAUDE_STUCK']):
        keep = items
    listing.write_text(json.dumps(keep), encoding='utf-8')
    print('stopped')
'''


class ChatsCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.adir = t / 'ap'
        (self.adir / 'state').mkdir(parents=True)
        self.fake = t / 'fake_claude.py'
        self.fake.write_text(FAKE_CLAUDE, encoding='utf-8')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), FAKE_CLAUDE_DIR=str(t),
                        AUTOPILOT_CLAUDE=json.dumps([sys.executable, str(self.fake)]))
        for k in ('AUTOPILOT_CHAT', 'AUTOPILOT_NOW', 'FAKE_CLAUDE_STUCK'):
            self.env.pop(k, None)

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, path, *args, env=None):
        r = subprocess.run([sys.executable, str(path)] + [str(a) for a in args], capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=env or self.env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def chats(self, *args, env=None):
        return self.run_tool(CHATS, *args, env=env)

    def calls(self):
        p = Path(self.tmp.name) / 'calls.jsonl'
        return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines()] if p.exists() else []

    def registry(self):
        return json.loads((self.adir / 'state' / 'chats' / 'registry.json').read_text(encoding='utf-8'))

    def set_stop(self, cause):
        now = datetime.now().astimezone().isoformat(timespec='seconds')
        (self.adir / 'state' / 'STOP').write_text(json.dumps({'at': now, 'by': 'test', 'cause': cause, 'text': 't'}),
                                                  encoding='utf-8')
        with open(self.adir / 'state' / 'stop-history.jsonl', 'a', encoding='utf-8') as f:
            f.write(json.dumps({'at': now, 'action': 'set', 'cause': cause}) + '\n')


class Chats(ChatsCase):
    def test_start_names_the_chat_sets_its_environment_and_gives_it_the_heartbeat_hook(self):
        code, out = self.chats('start', 'matcher')
        self.assertEqual(code, 0, out)
        self.assertIn('started matcher-1', out)
        call = self.calls()[-1]
        a = call['args']
        self.assertEqual(a[:3], ['--bg', '-n', 'matcher-1'])
        self.assertEqual(a[a.index('--permission-mode') + 1], 'auto')
        self.assertEqual(a[a.index('--model') + 1], 'claude-opus-5-5')
        self.assertEqual(call['chat'], 'matcher-1')                          # AUTOPILOT_CHAT for the hook
        self.assertEqual(Path(call['dir']).resolve(), self.adir.resolve())
        settings = json.loads(Path(a[a.index('--settings') + 1]).read_text(encoding='utf-8'))
        hook = settings['hooks']['PostToolUse'][0]['hooks'][0]['command']
        self.assertIn('post_heartbeat.py', hook)
        self.assertIn('matcher', a[-1])                                       # the start prompt names its area
        reg = self.registry()
        self.assertEqual((reg['matcher-1']['state'], reg['matcher-1']['id']), ('running', 'ab000001'))
        self.assertIn('started matcher-2', self.chats('start', 'matcher')[1])

    def test_start_is_refused_under_a_stop(self):
        self.set_stop('ledger')
        code, out = self.chats('start', 'app')
        self.assertEqual(code, 2, out)
        self.assertEqual(self.calls(), [])

    def test_two_review_slots(self):
        self.assertEqual(self.chats('review', 'A1')[0], 0)
        self.assertEqual(self.chats('review', 'A2')[0], 0)
        code, out = self.chats('review', 'A3')
        self.assertEqual(code, 1, out)
        self.assertIn('both review slots are taken', out)
        code, out = self.chats('review', 'A1')
        self.assertIn('being reviewed already', out)
        (self.adir / 'state' / 'reviews').mkdir(parents=True)
        time.sleep(1.1)
        (self.adir / 'state' / 'reviews' / 'A1.md').write_text('VERDICT: PASS\n', encoding='utf-8')
        code, out = self.chats('review', 'A3')
        self.assertEqual(code, 0, out)                                        # A1's slot is free once its review is written

    def test_stop_workers_never_stops_the_coordinator(self):
        self.chats('start', 'matcher')
        self.chats('start', 'server')
        self.chats('review', 'A1')
        # the coordinator, started elsewhere, is registered and listed
        listing = Path(self.tmp.name) / 'listing.json'
        items = json.loads(listing.read_text(encoding='utf-8'))
        items.append({'sessionId': 'cc000009-1', 'name': 'coordinator', 'status': 'busy'})
        listing.write_text(json.dumps(items), encoding='utf-8')
        self.chats('register', '--name', 'coordinator', '--id', 'cc000009')
        code, out = self.chats('stop', '--workers')
        self.assertEqual(code, 0, out)
        for n in ('matcher-1', 'server-1', 'review-1'):
            self.assertIn('stopped %s' % n, out)
        reg = self.registry()
        self.assertEqual(reg['coordinator']['state'], 'registered')
        self.assertEqual([e['name'] for e in json.loads(listing.read_text(encoding='utf-8'))], ['coordinator'])
        code, out = self.chats('stop', '--all')
        self.assertIn('stopped coordinator', out)

    def test_a_chat_that_does_not_go_is_said(self):
        self.chats('start', 'app')
        env = dict(self.env, FAKE_CLAUDE_STUCK='ab000001')
        code, out = self.chats('stop', 'app-1', env=env)
        self.assertEqual(code, 1, out)
        self.assertIn('could not confirm', out)
        self.assertEqual(self.registry()['app-1']['state'], 'running')

    def test_inbox_lines_are_printed_once_by_any_kit_command(self):
        self.chats('inbox', 'matcher-1', '--add', 'read the replay of item M1', '--from', 'train')
        env = dict(self.env, AUTOPILOT_CHAT='matcher-1')
        code, out = self.chats('list', env=env)
        self.assertIn('inbox:', out)
        self.assertIn('read the replay of item M1', out)
        code, out = self.chats('list', env=env)
        self.assertNotIn('inbox:', out)                                       # printed once, then marked read
        self.chats('inbox', 'matcher-1', '--add', 'second', '--from', 'train')
        code, out = self.run_tool(TOOLS / 'worklist.py', 'render', env=env)
        self.assertIn('inbox:', out)                                          # worklist.py prints it too


class Hook(ChatsCase):
    def hook(self, env, stdin='{"tool_name": "Bash"}'):
        r = subprocess.run([sys.executable, '-I', str(HOOK)], input=stdin, capture_output=True, text=True, env=env,
                           timeout=60)
        return r.returncode, r.stdout, r.stderr

    def test_writes_only_a_timestamp_and_prints_nothing(self):
        code, out, err = self.hook(dict(self.env, AUTOPILOT_CHAT='matcher-3'))
        self.assertEqual((code, out, err), (0, '', ''))
        beat = (self.adir / 'state' / 'chats' / 'matcher-3.heartbeat').read_text(encoding='utf-8')
        t = datetime.fromisoformat(beat.strip())
        self.assertLess(abs((datetime.now().astimezone() - t).total_seconds()), 60)
        self.assertEqual(sorted(p.name for p in (self.adir / 'state' / 'chats').iterdir()), ['matcher-3.heartbeat'])

    def test_does_nothing_without_a_chat_name_and_never_fails(self):
        code, out, err = self.hook(dict(self.env))
        self.assertEqual((code, out, err), (0, '', ''))
        self.assertFalse((self.adir / 'state' / 'chats').exists())
        blocked = Path(self.tmp.name) / 'a-file'
        blocked.write_text('x', encoding='utf-8')
        code, out, err = self.hook(dict(self.env, AUTOPILOT_CHAT='app-1', AUTOPILOT_DIR=str(blocked)))
        self.assertEqual((code, out, err), (0, '', ''))
        code, out, err = self.hook(dict(self.env, AUTOPILOT_CHAT='../evil'))
        self.assertEqual((code, out), (0, ''))


class Looks(ChatsCase):
    def looks(self, *args, env=None):
        return self.run_tool(LOOKS, *args, env=env)

    def beat(self, name, minutes_ago):
        d = self.adir / 'state' / 'chats'
        d.mkdir(parents=True, exist_ok=True)
        t = datetime.now().astimezone() - timedelta(minutes=minutes_ago)
        (d / ('%s.heartbeat' % name)).write_text(t.isoformat(timespec='seconds') + '\n', encoding='utf-8')

    def test_the_lock_names_its_owner_and_refuses_another(self):
        self.beat('coordinator', 0)
        code, out = self.looks('take', '--who', 'coordinator', '--why', 'look at A1', '--wait-min', '0')
        self.assertEqual(code, 0, out)
        lock = json.loads((self.adir / 'state' / 'pc.lock').read_text(encoding='utf-8'))
        self.assertEqual((lock['chat'], lock['why']), ('coordinator', 'look at A1'))
        code, out = self.looks('take', '--who', 'app-1', '--why', 'windows run', '--wait-min', '0')
        self.assertEqual(code, 1, out)
        self.assertIn('held by coordinator', out)
        self.assertEqual(self.looks('release', '--who', 'app-1')[0], 1)
        self.assertEqual(self.looks('release', '--who', 'coordinator')[0], 0)
        self.assertEqual(self.looks('take', '--who', 'app-1', '--why', 'w', '--wait-min', '0')[0], 0)

    def test_a_stale_lock_is_freed_but_not_during_a_heartbeat_stop(self):
        old = (datetime.now().astimezone() - timedelta(minutes=90)).isoformat(timespec='seconds')
        (self.adir / 'state' / 'pc.lock').write_text(json.dumps({'chat': 'app-2', 'at': old, 'mode': 'take', 'pid': 1}),
                                                     encoding='utf-8')
        self.beat('app-2', 80)
        self.set_stop('heartbeat')
        code, out = self.run_tool(LOOKS, 'status')
        self.assertIn('held by app-2', out)
        self.assertNotIn('holder is gone', out)
        (self.adir / 'state' / 'STOP').unlink()
        (self.adir / 'state' / 'stop-history.jsonl').unlink()
        code, out = self.looks('take', '--who', 'coordinator', '--why', 'look', '--wait-min', '0')
        self.assertEqual(code, 0, out)
        self.assertIn('stale lock of app-2 was freed', out)

    def test_run_holds_the_lock_for_the_command_and_waits_for_heavy_jobs(self):
        running = self.adir / 'state' / 'boxq' / 'running'
        running.mkdir(parents=True)
        (running / 'replay-x.json').write_text(json.dumps({'kind': 'replay'}), encoding='utf-8')
        (running / 'fullcheck-y.json').write_text(json.dumps({'kind': 'fullcheck'}), encoding='utf-8')
        probe = Path(self.tmp.name) / 'probe.py'
        probe.write_text('import json, os, sys\n'
                         'lock = json.load(open(os.path.join(os.environ["AUTOPILOT_DIR"], "state", "pc.lock")))\n'
                         'print("held by", lock["chat"], lock["mode"])\nsys.exit(3)\n', encoding='utf-8')
        t0 = time.time()
        code, out = self.looks('run', '--who', 'coordinator', '--why', 'windows test', '--wait-min', '0.05', '--',
                               sys.executable, str(probe))
        self.assertEqual(code, 3, out)
        self.assertGreaterEqual(time.time() - t0, 2.5)                     # it waited for the replay
        self.assertIn('held by coordinator run', out)
        self.assertIn('1 upload-heavy job(s) still run', out)              # the full check is not upload-heavy
        self.assertFalse((self.adir / 'state' / 'pc.lock').exists())        # given back after the command


if __name__ == '__main__':
    unittest.main()
