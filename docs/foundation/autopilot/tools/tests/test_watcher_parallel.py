"""Tests for watcher.py's parallel-weekend rules: 13 chats in work, the branch cap 3 + 2 x workers (weekend-state not
counted), the ledger limit 60 per 4 chats, the landing-log breaker (judge 1's wording), and the watcher stopping the
worker chats (never the coordinator) on every stop but a pure heartbeat one. Throwaway repos and a fake claude."""
import argparse
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('watcher_parallel_under_test', TOOLS / 'watcher.py')
watcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(watcher)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_chats import FAKE_CLAUDE  # noqa: E402


class WatcherParallel(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        cfg = t / 'gitconfig'
        cfg.write_text('[user]\n\tname = Test\n\temail = test@example.invalid\n[safe]\n\tdirectory = *\n'
                       '[init]\n\tdefaultBranch = master\n[core]\n\tautocrlf = false\n', encoding='utf-8')
        self._old = dict(os.environ)
        self.ap = t / 'ap'
        (self.ap / 'state' / 'chats').mkdir(parents=True)
        self.repo = t / 'repo'
        self.repo.mkdir()
        self.fake = t / 'fake_claude.py'
        self.fake.write_text(FAKE_CLAUDE, encoding='utf-8')
        os.environ.update({'GIT_CONFIG_GLOBAL': str(cfg), 'GIT_CONFIG_NOSYSTEM': '1', 'AUTOPILOT_DIR': str(self.ap),
                           'FAKE_CLAUDE_DIR': str(t), 'AUTOPILOT_CLAUDE': json.dumps([sys.executable, str(self.fake)]),
                           'AUTOPILOT_APP_REPO': str(self.repo)})
        for k in ('AUTOPILOT_NOW', 'AUTOPILOT_CHAT', 'AUTOPILOT_SERVER_REPO'):
            os.environ.pop(k, None)
        self.git('init', '-q')
        (self.repo / 'a.txt').write_text('a\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'base')
        self.base = self.git('rev-parse', 'HEAD')
        (self.ap / 'config.json').write_text(json.dumps({'app_repo': str(self.repo), 'weekend_branch': 'weekend'}),
                                             encoding='utf-8')
        (self.ap / 'weekend-list.json').write_text(json.dumps({'base': {'app': self.base}, 'items': []}), encoding='utf-8')
        self.args = argparse.Namespace(strict=False, app_repo=None, server_repo=None)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._old)
        self.tmp.cleanup()

    def git(self, *args, repo=None):
        r = subprocess.run(['git', '-C', str(repo or self.repo)] + list(args), capture_output=True, text=True)
        if r.returncode != 0:
            raise AssertionError(r.stderr)
        return r.stdout.strip()

    def ctx(self):
        return {'now': watcher.now(), 'repos': watcher.repos(self.args)}

    def chats(self, **kinds):
        reg = {}
        for name, kind in kinds.items():
            reg[name.replace('_', '-')] = {'kind': kind, 'state': 'running', 'id': 'ab%06d' % (len(reg) + 1)}
        (self.ap / 'state' / 'chats' / 'registry.json').write_text(json.dumps(reg), encoding='utf-8')
        listing = [{'sessionId': e['id'] + '-0', 'name': n, 'status': 'busy'} for n, e in reg.items()]
        (Path(self.tmp.name) / 'listing.json').write_text(json.dumps(listing), encoding='utf-8')

    def test_thirteen_chats_may_have_an_item_in_work(self):
        now = datetime.now().astimezone().isoformat(timespec='seconds')
        items = [{'id': 'I%d' % n, 'state': 'doing', 'started_by': 'matcher-%d' % n, 'owner': 'matcher', 'started_at': now}
                 for n in range(13)]
        (self.ap / 'weekend-list.json').write_text(json.dumps({'base': {'app': self.base}, 'items': items}), encoding='utf-8')
        self.assertTrue(watcher.check_chats(self.ctx())[0])
        items.append(dict(items[0], id='I99', started_by='app-1'))
        (self.ap / 'weekend-list.json').write_text(json.dumps({'base': {'app': self.base}, 'items': items}), encoding='utf-8')
        self.assertFalse(watcher.check_chats(self.ctx())[0])

    def test_the_branch_cap_grows_with_the_workers_and_weekend_state_is_not_counted(self):
        for b in ('weekend', 'weekend-state', 'w1', 'w2', 'w3', 'w4', 'w5'):
            self.git('branch', b)
        ok, line = watcher.check_branches(self.ctx())
        self.assertFalse(ok)
        self.assertIn('5 branches', line)                     # weekend-state not among them
        self.chats(matcher_1='worker', review_1='reviewer')
        self.assertTrue(watcher.check_branches(self.ctx())[0])  # 3 + 2 x 1 worker = 5
        self.git('branch', 'w6')
        self.assertFalse(watcher.check_branches(self.ctx())[0])
        self.git('update-ref', 'refs/train/M1', 'HEAD')       # the train's copies are not branches
        self.chats(matcher_1='worker', matcher_2='worker')
        self.assertTrue(watcher.check_branches(self.ctx())[0])

    def test_the_ledger_limit_is_60_per_4_chats(self):
        t = datetime.now().astimezone().isoformat(timespec='seconds')
        with open(self.ap / 'ledger.jsonl', 'w', encoding='utf-8') as f:
            for n in range(100):
                f.write(json.dumps({'id': 'L%04d' % n, 'at': t, 'kind': 'note', 'text': 'x'}) + '\n')
        ok, line = watcher.check_circles(self.ctx())
        self.assertFalse(ok)
        self.assertIn('more than 60 for 1 chats', line)
        self.chats(**{'w%d' % n: 'worker' for n in range(7)})  # 7 workers + the coordinator = 8 chats: 120
        self.assertTrue(watcher.check_circles(self.ctx())[0])

    def test_a_weekend_tip_outside_the_landing_log_is_a_breaker(self):
        bare = Path(self.tmp.name) / 'remote.git'
        subprocess.run(['git', 'init', '-q', '--bare', str(bare)], check=True)
        self.git('remote', 'add', 'origin', str(bare))
        self.git('branch', 'weekend')
        self.git('push', '-q', 'origin', 'weekend')
        ok, line = watcher.check_landings(self.ctx())
        self.assertTrue(ok, line)
        self.git('checkout', '-q', 'weekend')
        (self.repo / 'b.txt').write_text('b\n', encoding='utf-8')
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'straight onto weekend')
        self.git('push', '-q', '--no-verify', 'origin', 'weekend')
        ok, line = watcher.check_landings(self.ctx())
        self.assertFalse(ok)
        self.assertIn('on this PC', line)
        self.assertIn('on the remote', line)
        self.assertEqual(watcher.run_once(self.args, [('landings', watcher.check_landings)]), 1)
        self.assertEqual(json.loads((self.ap / 'state' / 'STOP').read_text(encoding='utf-8'))['cause'], 'landings')
        # the practice-run switch gate.py's hook reads (only_train_lands false) turns this check off too
        (self.ap / 'config.json').write_text(json.dumps({'app_repo': str(self.repo), 'weekend_branch': 'weekend',
                                                         'only_train_lands': False}), encoding='utf-8')
        ok, line = watcher.check_landings(self.ctx())
        self.assertTrue(ok)
        self.assertIn('only_train_lands is off', line)

    def test_a_breaker_stops_the_workers_and_never_the_coordinator(self):
        self.chats(matcher_1='worker', review_1='reviewer', coordinator='coordinator')
        reg = json.loads((self.ap / 'state' / 'chats' / 'registry.json').read_text(encoding='utf-8'))
        reg['coordinator']['state'] = 'registered'
        (self.ap / 'state' / 'chats' / 'registry.json').write_text(json.dumps(reg), encoding='utf-8')
        self.assertEqual(watcher.run_once(self.args, [('ledger', lambda c: (False, 'an entry was left'))]), 1)
        reg = json.loads((self.ap / 'state' / 'chats' / 'registry.json').read_text(encoding='utf-8'))
        self.assertEqual(reg['matcher-1']['state'], 'stopped')
        self.assertEqual(reg['review-1']['state'], 'stopped')
        self.assertEqual(reg['coordinator']['state'], 'registered')
        names = [e['name'] for e in json.loads((Path(self.tmp.name) / 'listing.json').read_text(encoding='utf-8'))]
        self.assertEqual(names, ['coordinator'])
        log = json.loads((self.ap / 'state' / 'watch.log').read_text(encoding='utf-8').splitlines()[-1])
        self.assertIn('stopped the worker chats', log['workers'])

    def test_a_pure_heartbeat_stop_leaves_the_workers_running(self):
        self.chats(matcher_1='worker')
        self.assertEqual(watcher.run_once(self.args, [('heartbeat', lambda c: (False, 'silent for 46 min'))]), 1)
        reg = json.loads((self.ap / 'state' / 'chats' / 'registry.json').read_text(encoding='utf-8'))
        self.assertEqual(reg['matcher-1']['state'], 'running')
        # an owner STOP on top of it: now the workers are stopped
        self.assertEqual(watcher.run_once(self.args, [('owner-stop', lambda c: (False, 'the owner asked to stop'))]), 1)
        reg = json.loads((self.ap / 'state' / 'chats' / 'registry.json').read_text(encoding='utf-8'))
        self.assertEqual(reg['matcher-1']['state'], 'stopped')

    def test_the_owners_stop_in_the_same_round_as_a_silence_is_recorded_too(self):
        # the real order of the checks: heartbeat comes before owner-stop; a usage stop must not hide the owner's STOP
        self.chats(matcher_1='worker')
        both = [('heartbeat', lambda c: (False, 'silent for 46 min')), ('owner-stop', lambda c: (False, 'the owner asked to stop'))]
        self.assertEqual(watcher.run_once(self.args, both), 1)
        hist = [json.loads(l) for l in (self.ap / 'state' / 'stop-history.jsonl').read_text(encoding='utf-8').splitlines()]
        self.assertEqual([(e['action'], e['cause']) for e in hist], [('set', 'heartbeat'), ('set-while-set', 'owner-stop')])
        reg = json.loads((self.ap / 'state' / 'chats' / 'registry.json').read_text(encoding='utf-8'))
        self.assertEqual(reg['matcher-1']['state'], 'stopped', 'not a usage-only stop: the workers are stopped')


if __name__ == '__main__':
    unittest.main()
