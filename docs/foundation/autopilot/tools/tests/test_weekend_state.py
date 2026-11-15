"""Council round 3, seat 2: the set-up's cut step left the app's main checkout on `weekend`, so the README's first hourly
state commit moved the weekend line past the train's newest landing and the watcher's landing check stopped every
worker. This follows the set-up's printed cut step literally in throwaway repos (with the push guard installed as the
set-up does), lands once the way the train does, makes the README's hourly state commit from the main checkout, and
requires the watcher's landing rule (train.landing_problems) to find nothing. Never a real repo or remote."""
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

TOOLS = Path(__file__).resolve().parents[1]
KIT = TOOLS.parent
sys.path.insert(0, str(TOOLS))
import preflight as pf  # noqa: E402
import readiness as rd  # noqa: E402
import setup_pc as sp  # noqa: E402
import train  # noqa: E402

STATE_FILES = ('docs/foundation/autopilot/ledger.jsonl', 'docs/foundation/autopilot/weekend-list.json',
               'docs/foundation/autopilot/weekend-list.md', 'docs/foundation/04-open-work.md',
               'docs/foundation/03-state.md')


class SetUpThenAStateCommit(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        cfg = t / 'gitconfig'
        cfg.write_text('[user]\n\tname = Test\n\temail = test@example.invalid\n[safe]\n\tdirectory = *\n'
                       '[init]\n\tdefaultBranch = master\n[core]\n\tautocrlf = false\n', encoding='utf-8')
        self.app, self.server = t / 'Shiru', t / 'anime-release-index'
        self.adir = self.app / 'docs' / 'foundation' / 'autopilot'
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=str(cfg), GIT_CONFIG_NOSYSTEM='1', AUTOPILOT_DIR=str(self.adir),
                        AUTOPILOT_APP_REPO=str(self.app), AUTOPILOT_SERVER_REPO=str(self.server),
                        PYTHONIOENCODING='utf-8')
        for k in ('AUTOPILOT_NOW', 'AUTOPILOT_CHAT', 'AUTOPILOT_CLAUDE'):
            self.env.pop(k, None)
        # the app repo's master as it is before the weekend: the kit's list (no base yet), its config and red lines,
        # and the state pages the hourly commit names
        self.adir.mkdir(parents=True)
        listing = json.loads((KIT / 'weekend-list.json').read_text(encoding='utf-8'))
        listing['base'] = {'app': None, 'server': None}
        listing.pop('main_at_start', None)
        (self.adir / 'weekend-list.json').write_text(json.dumps(listing, indent=1), encoding='utf-8')
        for f in ('config.json', 'red-lines.json', 'weekend-list.md'):
            shutil.copy2(KIT / f, self.adir / f)
        # no ledger.jsonl: the ledger is made during the weekend, so master does not track it (round 4, seat 3)
        for f in ('03-state.md', '04-open-work.md'):
            (self.app / 'docs' / 'foundation' / f).write_text('# %s\n' % f, encoding='utf-8')
        (self.app / '.gitignore').write_text('docs/foundation/autopilot/state/\n', encoding='utf-8')
        self.server.mkdir()
        (self.server / 'README.md').write_text('server\n', encoding='utf-8')
        for repo in (self.app, self.server):
            bare = t / (repo.name + '.git')
            self.git(t, 'init', '-q', '--bare', str(bare))
            self.git(repo, 'init', '-q')
            self.git(repo, 'add', '-A')
            self.git(repo, 'commit', '-q', '-m', 'before the weekend')
            self.git(repo, 'remote', 'add', 'origin', str(bare))
            self.git(repo, 'push', '-q', 'origin', 'master')
        (self.adir / 'state').mkdir()
        self.base = {'app': self.git(self.app, 'rev-parse', 'master'), 'server': self.git(self.server, 'rev-parse', 'master')}
        # the push guard, as the set-up installs it before its closing list
        for repo, name in ((self.app, 'app'), (self.server, 'server')):
            code, out = self.run_cmd([sys.executable, str(TOOLS / 'gate.py'), 'install-hook', '--repo', str(repo),
                                      '--repo-name', name])
            self.assertEqual(code, 0, out)

    def tearDown(self):
        self.tmp.cleanup()

    def run_cmd(self, cmd, cwd=None):
        r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', env=self.env,
                           cwd=str(cwd or self.app), timeout=300)
        return r.returncode, r.stdout + r.stderr

    def git(self, repo, *args):
        code, out = self.run_cmd(['git', '-C', str(repo)] + list(args), cwd=repo if Path(repo).is_dir() else None)
        self.assertEqual(code, 0, 'git %s: %s' % (' '.join(args), out))
        return out.strip()

    def cut_step(self):
        """The set-up's closing step that cuts the weekend lines, as the commands it prints."""
        with mock.patch.dict(os.environ, self.env):
            lines = sp.closing_lines({'app': self.app, 'server': self.server}, SimpleNamespace(schedule=True), [], True,
                                     0, {}, False)
        start = next(i for i, l in enumerate(lines) if 'Cut the weekend lines' in l)
        cmds = []
        for l in lines[start + 1:]:
            if re.match(r'\s*\d+\. ', l):
                break
            l = l.strip()
            if l.startswith('then: '):
                l = l[len('then: '):]
            cmds.append(shlex.split(l))
        return cmds

    def test_the_set_up_cut_a_landing_and_the_hourly_state_commit_leave_the_landing_check_clean(self):
        cmds = self.cut_step()
        self.assertTrue(any(c[:1] == ['git'] and 'push' in c for c in cmds), cmds)
        for c in cmds:
            if c[0] == 'python':                      # the kit's own tool, run from this kit
                c = [sys.executable, str(TOOLS / Path(c[1]).name)] + c[2:]
            self.assertNotEqual(c[-3:], ['checkout', '-b', 'weekend'], 'the weekend line is never checked out')
            code, out = self.run_cmd(c)
            self.assertEqual(code, 0, '%s: %s' % (' '.join(c), out))
        self.assertEqual(self.git(self.app, 'symbolic-ref', '--short', 'HEAD'), 'weekend-state')
        self.assertTrue(rd.main_checkout_check(pf.Check, {'app': self.app}).ok)
        listing = json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))
        self.assertEqual(listing['base'], self.base)
        for repo in (self.app, self.server):
            self.assertEqual(self.git(repo, 'ls-remote', 'origin', 'refs/heads/weekend').split()[0],
                             self.base['app' if repo == self.app else 'server'])

        # one landing the way the train does: a commit built in its own worktree, the landing logged, pushed, and the
        # local ref moved by update-ref (train.finish_landing)
        wt = Path(self.tmp.name) / 'wt-app'
        self.git(self.app, 'worktree', 'add', '-q', '--detach', str(wt), self.base['app'])
        (wt / 'src.txt').write_text('a change\n', encoding='utf-8')
        self.git(wt, 'add', 'src.txt')
        self.git(wt, 'commit', '-q', '-m', 'a change [item:A1]')
        landed = self.git(wt, 'rev-parse', 'HEAD')
        log = self.adir / 'state' / 'train' / 'app.landings.jsonl'
        log.parent.mkdir(parents=True)
        log.write_text(''.join(json.dumps(x) + '\n' for x in (
            {'kind': 'landing', 'id': 'L1', 'item': 'A1', 'new': landed, 'old': self.base['app'],
             'at': '2026-11-15T02:00:00+01:00'}, {'kind': 'pushed', 'id': 'L1'}, {'kind': 'done', 'id': 'L1'})),
            encoding='utf-8')
        # (the train's own push passes the guard only from a live train holding its lock; that part is test_train's)
        self.git(wt, 'push', '-q', '--no-verify', 'origin', '%s:refs/heads/weekend' % landed)
        self.git(self.app, 'update-ref', 'refs/heads/weekend', landed, self.base['app'])

        # the README's hourly state commit, from the main checkout
        readme = (KIT / 'README.md').read_text(encoding='utf-8')
        m = re.search(r'`(git add -- [^`&]+?) && (git commit -m "Hourly state \[autopilot-state\]" -- [^`]+)`', readme)
        self.assertIsNotNone(m, 'the README names the hourly state commit, its git add first')
        add, commit = shlex.split(m.group(1)), shlex.split(m.group(2))
        self.assertEqual(tuple(add[add.index('--') + 1:]), STATE_FILES)
        self.assertEqual(tuple(commit[commit.index('--') + 1:]), STATE_FILES)
        self.assertEqual(self.git(self.app, 'ls-files', '--', STATE_FILES[0]), '', 'the ledger is new on weekend-state')
        with open(self.adir / 'ledger.jsonl', 'a', encoding='utf-8') as f:     # the weekend's first ledger entry
            f.write('{"id": "L0001"}\n')
        for step in (add, commit):                                            # a && b: the commit only after the add
            code, out = self.run_cmd(step)
            self.assertEqual(code, 0, '%s: %s' % (' '.join(step), out))
        self.assertIn('ledger.jsonl', self.git(self.app, 'show', '--name-only', '--format=', 'weekend-state'))

        self.assertEqual(self.git(self.app, 'log', '-1', '--format=%s', 'weekend-state'), 'Hourly state [autopilot-state]')
        with mock.patch.dict(os.environ, self.env):
            for name, repo in (('app', self.app), ('server', self.server)):
                local = self.git(repo, 'rev-parse', 'refs/heads/weekend')
                remote = self.git(repo, 'ls-remote', 'origin', 'refs/heads/weekend').split()[0]
                self.assertEqual(train.landing_problems(self.adir, name, local, remote), [], name)
        self.assertEqual(self.git(self.app, 'rev-parse', 'refs/heads/weekend'), landed)


class MainCheckoutLine(unittest.TestCase):
    def check(self, code, out):
        return rd.main_checkout_check(pf.Check, {'app': Path('D:/x')}, runner=lambda cmd, timeout=60: (code, out))

    def test_on_weekend_state_is_ok(self):
        self.assertTrue(self.check(0, 'weekend-state\n').ok)

    def test_elsewhere_is_missing_and_says_how(self):
        for code, out, said in ((0, 'weekend\n', 'on weekend'), (0, 'master\n', 'on master'),
                                (1, '', 'no branch (a detached HEAD)')):
            c = self.check(code, out)
            self.assertFalse(c.ok)
            self.assertFalse(c.warn)
            self.assertIn(said, c.line)
            self.assertIn('checkout -b weekend-state master', c.line)

    def test_after_the_set_up_it_is_a_next_step(self):
        self.assertIn('main checkout line', pf.NEXT_STEP_CHECKS)


if __name__ == '__main__':
    unittest.main()
