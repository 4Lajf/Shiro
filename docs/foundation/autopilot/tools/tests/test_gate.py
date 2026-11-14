import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
TOOL = TOOLS / 'gate.py'
REAL_PAGE = TOOLS.parents[1] / '02-decisions.md'

spec = importlib.util.spec_from_file_location('gate_under_test', TOOL)
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


def git_env(tmp):
    cfg = Path(tmp) / 'gitconfig'
    cfg.write_text('[user]\n\tname = Test\n\temail = test@example.invalid\n[safe]\n\tdirectory = *\n'
                   '[init]\n\tdefaultBranch = master\n[core]\n\tautocrlf = false\n', encoding='utf-8')
    env = dict(os.environ, GIT_CONFIG_GLOBAL=str(cfg), GIT_CONFIG_NOSYSTEM='1', AUTOPILOT_DIR=str(Path(tmp) / 'ap'))
    env.pop('AUTOPILOT_NOW', None)
    return env


class GateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.env = git_env(t)
        self._old_env = dict(os.environ)
        os.environ.update({k: self.env[k] for k in ('GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'AUTOPILOT_DIR')})
        self.ap = t / 'ap'
        self.ap.mkdir()
        self.repo = t / 'repo'
        self.repo.mkdir()
        self.git('init', '-q')
        self.write('README.md', 'base\n')
        page = self.repo / 'docs' / 'foundation' / '02-decisions.md'
        page.parent.mkdir(parents=True)
        page.write_bytes(REAL_PAGE.read_bytes())
        self.git('add', '-A')
        self.git('commit', '-q', '-m', 'base')
        self.base = self.sha('HEAD')
        self.git('checkout', '-q', '-b', 'weekend')
        items = [
            {'id': 'A', 'repo': 'app', 'colour': 'green', 'state': 'doing', 'paths': ['src/**'],
             'may_touch_red': ['src/defaults.js']},
            {'id': 'B', 'repo': 'app', 'colour': 'green', 'paths': ['src/**', 'lib/*.js']},
            {'id': 'D', 'repo': 'both', 'colour': 'green', 'paths': ['docs/foundation/**']},
            {'id': 'R', 'repo': 'app', 'colour': 'read', 'paths': ['src/**']},
            {'id': 'S', 'repo': 'server', 'colour': 'green', 'paths': ['src/**']},
        ]
        (self.ap / 'weekend-list.json').write_text(json.dumps({'base': {'app': self.base}, 'items': items}),
                                                   encoding='utf-8')
        red = {'lines': [
            {'id': 'defaults', 'rule': 'No default changes.', 'paths': ['src/defaults.js']},
            {'id': 'matcher', 'rule': 'No matcher version is switched on.', 'paths': ['src/protected/**']},
            {'id': 'decisions', 'rule': 'No decision is edited.', 'paths': []},
        ]}
        (self.ap / 'red-lines.json').write_text(json.dumps(red), encoding='utf-8')
        (self.ap / 'config.json').write_text(json.dumps({'freeze_main': True, 'weekend_branch': 'weekend'}),
                                             encoding='utf-8')

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._old_env)
        self.tmp.cleanup()

    # helpers
    def git(self, *args, repo=None, check=True):
        r = subprocess.run(['git', '-C', str(repo or self.repo)] + list(args), capture_output=True, env=self.env)
        if check and r.returncode != 0:
            raise AssertionError(r.stderr.decode('utf-8', 'replace'))
        return r

    def sha(self, ref):
        return self.git('rev-parse', ref).stdout.decode().strip()

    def write(self, rel, text):
        p = self.repo / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding='utf-8', newline='\n')

    def commit(self, message, files):
        for rel, text in files.items():
            self.write(rel, text)
        self.git('add', '-A')
        self.git('commit', '-q', '-m', message)
        return self.sha('HEAD')

    def check(self, base, head='HEAD'):
        r = subprocess.run([sys.executable, str(TOOL), 'check', '--repo', str(self.repo), '--base', base, '--head',
                            head, '--repo-name', 'app'], capture_output=True, env=self.env)
        return r.returncode, r.stdout.decode('utf-8', 'replace')

    def check_last(self):
        return self.check('HEAD~1')

    # globs
    def test_globs(self):
        m = gate.matches
        self.assertTrue(m('src/a/b.js', ['src/**']))
        self.assertTrue(m('src/b.js', ['src/**/*.js']))
        self.assertTrue(m('src/x/y/b.js', ['src/**/*.js']))
        self.assertFalse(m('src2/b.js', ['src/**']))
        self.assertTrue(m('lib/a.js', ['lib/*.js']))
        self.assertFalse(m('lib/x/a.js', ['lib/*.js']))
        self.assertTrue(m('electron/src/main/x.js', ['electron/src/main/']))
        self.assertTrue(m('a/b/c.md', ['**/c.md']))
        self.assertTrue(m('c.md', ['**/c.md']))
        self.assertFalse(m('src/a.js', []))

    # the cases that matter
    def test_good_commit_passes(self):
        self.commit('fix the list [item:A]', {'src/a.js': 'x\n'})
        code, out = self.check_last()
        self.assertEqual(code, 0, out)

    def test_commit_without_item_fails(self):
        self.commit('a change with no tag', {'src/a.js': 'x\n'})
        code, out = self.check_last()
        self.assertEqual(code, 1)
        self.assertIn('names no item', out)
        self.assertEqual(len(out.strip().splitlines()), 1)

    def test_commit_outside_paths_fails(self):
        self.commit('[item:A] touches docs', {'src/a.js': 'x\n', 'other/y.md': 'y\n'})
        code, out = self.check_last()
        self.assertEqual(code, 1)
        self.assertIn('other/y.md, outside the folders item A may touch', out)
        self.assertNotIn('src/a.js', out)

    def test_red_line_fails(self):
        self.commit('[item:B] switch it on', {'src/protected/version.js': '2\n'})
        code, out = self.check_last()
        self.assertEqual(code, 1)
        self.assertIn('red line "matcher"', out)
        self.assertIn('No matcher version is switched on.', out)

    def test_red_line_without_may_touch_red_fails(self):
        self.commit('[item:B] change a default', {'src/defaults.js': 'x\n'})
        code, out = self.check_last()
        self.assertEqual(code, 1)
        self.assertIn('red line "defaults"', out)

    def test_red_line_inside_may_touch_red_passes(self):
        self.commit('[item:A] change the named default', {'src/defaults.js': 'x\n'})
        code, out = self.check_last()
        self.assertEqual(code, 0, out)

    def test_item_not_green_or_other_repo_or_unknown_fails(self):
        self.commit('[item:R] read-only item writes', {'src/a.js': '1\n'})
        self.assertIn('not green', self.check_last()[1])
        self.commit('[item:S] server item here', {'src/a.js': '2\n'})
        self.assertIn('belongs to the server repo', self.check_last()[1])
        self.commit('[item:Z] unknown', {'src/a.js': '3\n'})
        self.assertIn('not on the weekend list', self.check_last()[1])

    def test_whole_range_names_each_commit(self):
        self.commit('[item:A] one', {'src/a.js': '1\n'})
        self.commit('no tag', {'src/b.js': '1\n'})
        self.commit('[item:B] three', {'lib/c.js': '1\n'})
        code, out = self.check(self.base)
        self.assertEqual(code, 1)
        self.assertEqual(len(out.strip().splitlines()), 1)
        self.assertIn('"no tag"', out)

    def test_merge_commit_checked_on_first_parent_diff(self):
        self.git('checkout', '-q', '-b', 'side')
        self.commit('[item:A] side work', {'src/side.js': 'x\n'})
        self.git('checkout', '-q', 'weekend')
        before = self.sha('HEAD')
        self.git('merge', '-q', '--no-ff', '-m', 'merge side [item:A]', 'side')
        code, out = self.check(before)
        self.assertEqual(code, 0, out)
        # The same merge without a tag fails, on the merge commit only.
        self.git('reset', '-q', '--hard', before)
        self.git('merge', '-q', '--no-ff', '-m', 'merge side', 'side')
        code, out = self.check('HEAD^1', 'HEAD')
        self.assertEqual(code, 1)
        self.assertIn('"merge side"', out)
        self.assertEqual(len(out.strip().splitlines()), 1)

    def test_decisions_state_change_passes_word_change_fails(self):
        page = self.repo / 'docs' / 'foundation' / '02-decisions.md'
        lines = page.read_text(encoding='utf-8').split('\n')
        i = next(n for n, l in enumerate(lines) if '· R3 ·' in l and ' · STATE:' in l)
        lines[i] = lines[i].split(' · STATE:')[0] + ' · STATE: BROKEN (test)'
        self.commit('[item:D] state of R3', {'docs/foundation/02-decisions.md': '\n'.join(lines)})
        code, out = self.check_last()
        self.assertEqual(code, 0, out)
        lines[i] = lines[i].replace('never searches', 'sometimes searches', 1)
        self.commit('[item:D] reword R3', {'docs/foundation/02-decisions.md': '\n'.join(lines)})
        code, out = self.check_last()
        self.assertEqual(code, 1)
        self.assertIn('rule R3 changed its words', out)

    def test_missing_red_lines_file_fails(self):
        (self.ap / 'red-lines.json').unlink()
        self.commit('[item:A] fine', {'src/a.js': 'x\n'})
        code, out = self.check_last()
        self.assertEqual(code, 1)
        self.assertIn('red lines file is missing', out)

    # the hook
    def push(self, *refspec):
        r = self.git('push', 'origin', *refspec, check=False)
        return r.returncode, (r.stdout + r.stderr).decode('utf-8', 'replace')

    def test_hook_refuses_master_and_checks_weekend(self):
        bare = Path(self.tmp.name) / 'remote.git'
        subprocess.run(['git', 'init', '-q', '--bare', str(bare)], check=True, env=self.env)
        self.git('remote', 'add', 'origin', str(bare))
        self.assertEqual(self.push('master')[0], 0)
        master_before = self.git('rev-parse', 'master', repo=bare).stdout.decode().strip()
        # An earlier hook that leaves a mark.
        hooks = self.repo / '.git' / 'hooks'
        mark = Path(self.tmp.name) / 'old-hook-ran'
        (hooks / 'pre-push').write_text('#!/bin/sh\ncat > /dev/null\necho ran >> "%s"\nexit 0\n'
                                        % mark.as_posix(), encoding='utf-8', newline='\n')
        r = subprocess.run([sys.executable, str(TOOL), 'install-hook', '--repo', str(self.repo), '--repo-name',
                            'app'], capture_output=True, env=self.env)
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertTrue((hooks / 'pre-push.before-autopilot').exists())

        # A push to master is refused, with one plain line from the hook.
        self.git('checkout', '-q', 'master')
        self.commit('straight to master', {'src/m.js': 'x\n'})
        code, out = self.push('master')
        self.assertNotEqual(code, 0)
        self.assertEqual(sum(1 for l in out.splitlines() if 'Push refused' in l), 1)
        self.assertEqual(self.git('rev-parse', 'master', repo=bare).stdout.decode().strip(), master_before)
        self.assertTrue(mark.exists())

        # A push of a good commit to the weekend branch passes (the train-only rule off here: test_gate_train.py).
        (self.ap / 'config.json').write_text(json.dumps({'freeze_main': True, 'weekend_branch': 'weekend',
                                                         'only_train_lands': False}), encoding='utf-8')
        self.git('checkout', '-q', 'weekend')
        self.commit('[item:A] good work', {'src/a.js': 'x\n'})
        code, out = self.push('weekend')
        self.assertEqual(code, 0, out)
        self.assertEqual(self.git('rev-parse', 'weekend', repo=bare).stdout.decode().strip(), self.sha('weekend'))

        # A bad commit on the weekend branch is refused.
        self.commit('no tag at all', {'src/b.js': 'x\n'})
        code, out = self.push('weekend')
        self.assertNotEqual(code, 0)
        self.assertIn('names no item', out)

        # With freeze_main off, master may be pushed again.
        (self.ap / 'config.json').write_text(json.dumps({'freeze_main': False}), encoding='utf-8')
        self.assertEqual(self.push('master')[0], 0)

        # remove-hook puts the earlier hook back.
        r = subprocess.run([sys.executable, str(TOOL), 'remove-hook', '--repo', str(self.repo)],
                           capture_output=True, env=self.env)
        self.assertEqual(r.returncode, 0)
        self.assertFalse((hooks / 'pre-push.before-autopilot').exists())
        self.assertIn('echo ran', (hooks / 'pre-push').read_text(encoding='utf-8'))

    def test_remove_hook_leaves_a_foreign_hook(self):
        hooks = self.repo / '.git' / 'hooks'
        (hooks / 'pre-push').write_text('#!/bin/sh\nexit 0\n', encoding='utf-8')
        r = subprocess.run([sys.executable, str(TOOL), 'remove-hook', '--repo', str(self.repo)],
                           capture_output=True, env=self.env)
        self.assertEqual(r.returncode, 1)
        self.assertTrue((hooks / 'pre-push').exists())


if __name__ == '__main__':
    unittest.main()
