"""Tests for gate.py's parallel-weekend rules: the pre-push hook accepts a push to weekend only as the train's logged
landing (from the train's worktree, by a live process holding the train lock); the state page and the open-work list
are refused on the weekend line and allowed on weekend-state. Throwaway repos only."""
import json
import os
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trainfix import TrainCase, TOOLS, GATE  # noqa: E402


class HookOnlyTrain(TrainCase):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('D1', repo='app', owner='app', colour='read',
                                                    paths=['docs/foundation/04-open-work.md', 'docs/page.md'])])

    def wt(self):
        wt = self.adir / 'state' / 'train' / 'wt-server'
        if not wt.exists():
            self.git(self.server, 'worktree', 'add', '--detach', str(wt), 'weekend')
        return wt

    def push_from(self, where, sha):
        r = subprocess.run(['git', '-C', str(where), 'push', 'origin', '%s:refs/heads/weekend' % sha], capture_output=True,
                           text=True, env=self.env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def landing(self, new, pid, start):
        p = self.adir / 'state' / 'train' / 'server.landings.jsonl'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({'kind': 'landing', 'id': 'x', 'at': '2026-11-14T09:00:00+00:00', 'item': 'S1',
                                 'new': new, 'old': self.server_base, 'pid': pid, 'pid_start': start}) + '\n',
                     encoding='utf-8')

    def test_only_a_logged_landing_from_the_train_by_its_lock_holder_goes_through(self):
        sys.path.insert(0, str(TOOLS))
        import train
        sha = self.build_item(self.server, 'S1', {'src/b.js': 'b\n'})
        wt = self.wt()
        code, out = self.push_from(wt, sha)
        self.assertNotEqual(code, 0)
        self.assertIn('logged no landing', out)
        # a line written by a process that is gone
        self.landing(sha, 999999, 'x')
        code, out = self.push_from(wt, sha)
        self.assertNotEqual(code, 0)
        self.assertIn('not running', out)
        # a live writer (this test process) that does not hold the lock
        me = train.me()
        self.landing(sha, me['pid'], me['pid_start'])
        code, out = self.push_from(wt, sha)
        self.assertNotEqual(code, 0)
        self.assertIn('does not hold the train lock', out)
        (self.adir / 'state' / 'train' / 'server.lock').write_text(json.dumps(me), encoding='utf-8')
        code, out = self.push_from(self.server, sha)                      # not from the train's worktree
        self.assertNotEqual(code, 0)
        self.assertIn("train's worktree", out)
        code, out = self.push_from(wt, sha)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.remote_weekend(self.server_bare), sha)

    def remote_line(self):
        r = subprocess.run(['git', '-C', str(self.server_bare), 'rev-parse', '--verify', '--quiet', 'refs/heads/weekend'],
                           capture_output=True, text=True, env=self.env)
        return r.stdout.strip()

    def test_the_first_push_creates_the_weekend_line_at_the_base_only(self):
        # council round 2, seat 1 #3: the set-up installs this hook and then asks the owner to cut and push `weekend`
        # (after set-base). The remote has no weekend line yet and the landing log is empty: only that exact push goes.
        self.git(self.server, 'push', '-q', '--no-verify', 'origin', ':refs/heads/weekend')   # a remote with no line
        self.assertEqual(self.remote_line(), '')
        sha = self.build_item(self.server, 'S1', {'src/b.js': 'b\n'})
        code, out = self.push_from(self.server, sha)                       # not the base: refused
        self.assertNotEqual(code, 0, out)
        self.assertIn('only the train lands', out)
        self.git(self.server, 'branch', '-f', 'weekend', self.server_base)
        r = subprocess.run(['git', '-C', str(self.server), 'push', 'origin', 'weekend'], capture_output=True, text=True,
                           env=self.env, timeout=120)                      # the set-up's printed command
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(self.remote_line(), self.server_base)
        # once the line exists, the same commit pushed again is the train's business (an update, not a creation)
        code, out = self.push_from(self.server, sha)
        self.assertNotEqual(code, 0, out)

    def test_no_creation_once_the_train_has_logged_a_landing(self):
        self.git(self.server, 'push', '-q', '--no-verify', 'origin', ':refs/heads/weekend')
        p = self.adir / 'state' / 'train' / 'server.landings.jsonl'
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps({'kind': 'landing', 'id': 'x', 'item': 'S1', 'new': 'b' * 40, 'old': self.server_base,
                                 'pid': 999999, 'pid_start': 'x'}) + '\n'
                     + json.dumps({'kind': 'abandoned', 'id': 'x'}) + '\n', encoding='utf-8')
        code, out = self.push_from(self.server, self.server_base)
        self.assertNotEqual(code, 0, out)
        self.assertIn('only the train lands', out)
        self.assertEqual(self.remote_line(), '')

    def test_the_state_pages_never_go_on_the_weekend_line(self):
        self.git(self.app, 'checkout', '-q', 'weekend')
        self.commit(self.app, 'open work [item:D1]', {'docs/foundation/04-open-work.md': 'x\n'})
        self.commit(self.app, 'a page [item:D1]', {'docs/page.md': 'x\n'})
        code, out = self.tool(GATE, 'check', '--repo', str(self.app), '--base', self.app_base, '--head', 'weekend',
                              '--repo-name', 'app')
        self.assertEqual(code, 1, out)
        self.assertIn('goes on the line weekend-state', out)
        self.assertEqual(sum(1 for l in out.splitlines() if 'weekend-state' in l), 1)
        self.git(self.app, 'branch', 'weekend-state', 'weekend')
        code, out = self.tool(GATE, 'check', '--repo', str(self.app), '--base', self.app_base, '--head', 'weekend-state',
                              '--repo-name', 'app')
        self.assertEqual(code, 0, out)


if __name__ == '__main__':
    unittest.main()
