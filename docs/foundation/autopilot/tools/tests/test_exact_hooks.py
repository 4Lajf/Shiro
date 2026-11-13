"""Tests for the lookup guard, the helper-brief guard, the pre-commit check of the foundation pages and their wiring by
setup_pc.py. Everything runs on temporary folders (a made-up app repo, server repo, kit state folder and Claude
settings); nothing reads or writes the real ones, except the one timing test, which reads the real pages only."""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
HOOKS = TOOLS / 'hooks'
sys.path.insert(0, str(TOOLS))
sys.path.insert(0, str(HOOKS))
import pre_lookup_guard as lg  # noqa: E402
import pre_agent_guard as ag  # noqa: E402
import setup_pc as sp  # noqa: E402
import make_bundle as mb  # noqa: E402

LOOKUP = HOOKS / 'pre_lookup_guard.py'
AGENT = HOOKS / 'pre_agent_guard.py'
PRECOMMIT = HOOKS / 'git_pre_commit.py'


def write(p, text):
    p = Path(p)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding='utf-8')


def call(hook, payload, env):
    raw = payload if isinstance(payload, str) else json.dumps(payload)
    r = subprocess.run([sys.executable, '-I', str(hook)], input=raw, capture_output=True, text=True,
                       encoding='utf-8', errors='replace', env=env, timeout=60)
    return r.returncode, r.stdout.strip(), r.stderr.strip()


class Folders(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.app, self.server, self.adir = root / 'Shiru', root / 'anime-release-index', root / 'autopilot'
        write(self.app / 'docs' / 'foundation' / '02-decisions.md',
              '# Decisions\n- Old data goes to his pixeldrain storage with the project\'s own tool (R156).\n')
        write(self.app / 'docs' / 'foundation' / 'handbook' / '04-recurring-jobs.md',
              '# Jobs\n\n## (j) Moving old data off (pixeldrain)\nUse the tool.\n')
        write(self.app / 'CLAUDE.md', '# Shiru\n')
        write(self.server / 'docs' / 'deploy.md', '# Deploy\nPress Redeploy in Coolify.\n')
        write(self.app / '.local' / 'briefs' / 'matcher-brief.md', '# brief\n')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app),
                        AUTOPILOT_SERVER_REPO=str(self.server))
        self.old = {k: os.environ.get(k) for k in ('AUTOPILOT_DIR', 'AUTOPILOT_APP_REPO', 'AUTOPILOT_SERVER_REPO')}
        os.environ.update({k: self.env[k] for k in self.old})

    def tearDown(self):
        for k, v in self.old.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()


class LookupGuardTest(Folders):
    def test_refuses_once_naming_the_pages_then_lets_the_same_call_through(self):
        p = {'tool_name': 'WebFetch', 'tool_input': {'url': 'https://pixeldrain.com/api', 'prompt': 'limits'}}
        code, out, _ = call(LOOKUP, p, self.env)
        self.assertEqual(code, 0)
        d = json.loads(out)['hookSpecificOutput']
        self.assertEqual(d['permissionDecision'], 'deny')
        self.assertIn('mention pixeldrain', d['permissionDecisionReason'])
        self.assertIn('Shiru/docs/foundation/handbook/04-recurring-jobs.md:3', d['permissionDecisionReason'])
        self.assertIn('the same call again goes through', d['permissionDecisionReason'])
        self.assertEqual(call(LOOKUP, p, self.env)[:2], (0, ''))
        other = {'tool_name': 'WebFetch', 'tool_input': {'url': 'https://pixeldrain.com/other', 'prompt': 'x'}}
        self.assertIn('deny', call(LOOKUP, other, self.env)[1])

    def test_the_pass_ends_after_30_minutes(self):
        ti = {'query': 'pixeldrain upload limit'}
        now = time.time()
        self.assertFalse(lg.decide('WebSearch', ti, now)[0])
        self.assertTrue(lg.decide('WebSearch', ti, now + 60)[0])
        self.assertFalse(lg.decide('WebSearch', ti, now + 31 * 60)[0])

    def test_search_words_server_docs_and_browser(self):
        self.assertIn('coolify', lg.decide('WebSearch', {'query': 'coolify redeploy button'})[1])
        self.assertFalse(lg.decide('mcp__Claude_Browser__navigate', {'url': 'https://www.coolify.io/docs'})[0])
        self.assertFalse(lg.decide('Agent', {'subagent_type': 'web-fetch',
                                             'prompt': 'Read https://pixeldrain.com/about and summarise'})[0])

    def test_allows_silently(self):
        cases = [
            {'tool_name': 'WebSearch', 'tool_input': {'query': 'how to write a python script quickly'}},
            {'tool_name': 'WebFetch', 'tool_input': {'url': 'https://unknownsite.org/', 'prompt': 'x'}},
            {'tool_name': 'WebFetch', 'tool_input': {'url': 'http://localhost:5173/', 'prompt': 'x'}},
            {'tool_name': 'WebFetch', 'tool_input': {'url': 'http://127.0.0.1:8080/pixeldrain', 'prompt': 'x'}},
            {'tool_name': 'WebFetch', 'tool_input': {'url': 'http://shiru.localhost/', 'prompt': 'x'}},
            {'tool_name': 'WebFetch', 'tool_input': {'url': 'https://anime.anithing.moe/status', 'prompt': 'x'}},
            {'tool_name': 'WebFetch', 'tool_input': {'url': 'https://app.coolify.io/project', 'prompt': 'x'}},
            {'tool_name': 'WebFetch', 'tool_input': {'url': 'https://docs.python.org/3/', 'prompt': 'x'}},
            {'tool_name': 'mcp__Claude_Browser__navigate', 'tool_input': {'url': 'back'}},
            {'tool_name': 'mcp__Claude_Browser__preview_start', 'tool_input': {'name': 'dev'}},
            {'tool_name': 'Agent', 'tool_input': {'subagent_type': 'Explore', 'prompt': 'pixeldrain'}},
            {'tool_name': 'Bash', 'tool_input': {'command': 'curl https://pixeldrain.com'}},
            'this is not json',
            {'tool_name': 'WebFetch', 'tool_input': 'not a dict'},
        ]
        for c in cases:
            with self.subTest(c=str(c)[:60]):
                self.assertEqual(call(LOOKUP, c, self.env)[:2], (0, ''))

    def test_the_index_is_made_again_after_ten_minutes(self):
        lg.decide('WebSearch', {'query': 'nothing matches this'})
        f = self.adir / 'state' / 'lookup-index.json'
        self.assertTrue(f.is_file())
        write(self.app / 'docs' / 'foundation' / '05-new.md', '- the anidex tracker is never searched\n')
        self.assertTrue(lg.decide('WebSearch', {'query': 'anidex tracker'})[0])     # the cached index does not know it
        old = time.time() - 11 * 60
        os.utime(f, (old, old))
        self.assertFalse(lg.decide('WebSearch', {'query': 'anidex tracker'})[0])

    def test_a_crash_inside_allows(self):
        write(self.adir / 'state' / 'lookup-guard-refusals.json', '{not json')
        write(self.adir / 'state' / 'lookup-index.json', '[1, 2]')               # a broken index
        p = {'tool_name': 'WebSearch', 'tool_input': {'query': 'pixeldrain'}}
        self.assertEqual(call(LOOKUP, p, self.env)[:2], (0, ''))


class LookupSpeedTest(unittest.TestCase):
    def test_search_on_the_real_pages_is_under_300_ms(self):
        tmp = tempfile.TemporaryDirectory()
        old = os.environ.get('AUTOPILOT_DIR')
        os.environ['AUTOPILOT_DIR'] = tmp.name
        try:
            t0 = time.perf_counter()
            lg.decide('WebSearch', {'query': 'zzqx nothing'})                       # builds the index
            build = time.perf_counter() - t0
            t1 = time.perf_counter()
            lg.decide('WebSearch', {'query': 'zzqy nothing else'})                  # cached index
            warm = time.perf_counter() - t1
        finally:
            if old is None:
                os.environ.pop('AUTOPILOT_DIR', None)
            else:
                os.environ['AUTOPILOT_DIR'] = old
            tmp.cleanup()
        print('\nlookup guard on the real pages: index made in %.0f ms, search with the cached index %.0f ms'
              % (build * 1000, warm * 1000))
        self.assertLess(warm, 0.3)


class AgentGuardTest(Folders):
    LONG = 'Do this task carefully. ' * 40

    def deny(self, ti, tool='Agent', cwd=None):
        p = {'tool_name': tool, 'tool_input': ti}
        if cwd:
            p['cwd'] = cwd
        code, out, _ = call(AGENT, p, self.env)
        self.assertEqual(code, 0)
        return out

    def test_a_long_prompt_with_no_brief_file_is_refused(self):
        out = self.deny({'subagent_type': 'general-purpose', 'prompt': self.LONG})
        d = json.loads(out)['hookSpecificOutput']
        self.assertEqual(d['permissionDecision'], 'deny')
        self.assertIn('write this helper\'s instructions to a brief file first', d['permissionDecisionReason'])
        self.assertIn('.local/briefs/<name>-brief.md', d['permissionDecisionReason'])

    def test_a_named_brief_file_lets_it_through(self):
        b = self.app / '.local' / 'briefs' / 'matcher-brief.md'
        forms = [str(b), str(b).replace('/', '\\'), mb.posix(b), '.local/briefs/matcher-brief.md',
                 '.local\\briefs\\matcher-brief.md', '`%s`.' % mb.posix(b)]
        if len(str(b)) > 2 and str(b)[1] == ':':
            forms.append('/' + str(b)[0].lower() + mb.posix(b)[2:])
        for f in forms:
            with self.subTest(form=f):
                self.assertEqual(self.deny({'subagent_type': 'general-purpose',
                                            'prompt': self.LONG + ' Read the brief ' + f + ' first.'}), '')

    def test_a_brief_that_does_not_exist_or_is_not_a_brief(self):
        write(self.app / 'notes.md', 'x')
        for f in ('.local/briefs/missing-brief.md', 'notes.md', 'the brief is in the chat'):
            with self.subTest(form=f):
                self.assertIn('deny', self.deny({'prompt': self.LONG + ' ' + f}))

    def test_short_prompts_and_lookup_helpers_pass(self):
        self.assertEqual(self.deny({'subagent_type': 'general-purpose', 'prompt': 'Find where X is defined.'}), '')
        for t in ('Explore', 'web-fetch', 'claude-code-guide', 'statusline-setup'):
            self.assertEqual(self.deny({'subagent_type': t, 'prompt': self.LONG}), '')

    def test_relative_to_the_chats_folder(self):
        write(Path(self.tmp.name) / 'elsewhere' / 'x-brief.txt', 'b')
        self.assertEqual(self.deny({'prompt': self.LONG + ' brief: x-brief.txt'},
                                   cwd=str(Path(self.tmp.name) / 'elsewhere')), '')

    def test_workflow_prompts(self):
        self.assertIn('deny', self.deny({'steps': [{'prompt': self.LONG}]}, tool='Workflow'))
        self.assertEqual(self.deny({'script': 'run()'}, tool='Workflow'), '')
        self.assertEqual(self.deny({'steps': [{'prompt': self.LONG + ' .local/briefs/matcher-brief.md'}]},
                                   tool='Workflow'), '')

    def test_other_tools_and_broken_input_pass(self):
        for p in ({'tool_name': 'Bash', 'tool_input': {'command': 'ls'}}, 'nope', {'tool_name': 'Agent'}):
            self.assertEqual(call(AGENT, p, self.env)[:2], (0, ''))


def git(repo, *args, env=None):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True, env=env,
                       encoding='utf-8', errors='replace')
    return r.returncode, r.stdout + r.stderr


class PreCommitTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.repo = Path(self.tmp.name) / 'app'
        (self.repo / 'docs' / 'foundation').mkdir(parents=True)
        git(self.repo, 'init', '-q')
        for k, v in (('user.email', 't@example.invalid'), ('user.name', 't'), ('core.autocrlf', 'false')):
            git(self.repo, 'config', k, v)
        write(self.repo / 'docs' / 'foundation' / '03-state.md', '# State\n\n## Server\n- Live (read 09:00).\n')
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-q', '-m', 'base')
        self.env = dict(os.environ, AUTOPILOT_NOW='2026-11-13T18:00:00+01:00',
                        AUTOPILOT_DIR=str(Path(self.tmp.name) / 'autopilot'))

    def tearDown(self):
        self.tmp.cleanup()

    def tool(self, *args):
        r = subprocess.run([sys.executable, str(PRECOMMIT)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=self.env, timeout=60)
        return r.returncode, r.stdout + r.stderr

    def test_install_keeps_an_earlier_hook_refuses_a_wrong_time_and_a_bare_state_then_removes(self):
        hooks = self.repo / '.git' / 'hooks'
        write(hooks / 'pre-commit', '#!/bin/sh\necho earlier hook ran\nexit 0\n')
        os.chmod(hooks / 'pre-commit', 0o755)
        self.assertEqual(self.tool('install', '--repo', str(self.repo))[0], 0)
        self.assertTrue((hooks / 'pre-commit.before-autopilot').is_file())
        self.assertEqual(self.tool('installed', '--repo', str(self.repo))[0], 0)
        self.assertEqual(self.tool('install', '--repo', str(self.repo))[0], 0)          # a second run: no doubling
        page = self.repo / 'docs' / 'foundation' / '03-state.md'
        with open(page, 'a', encoding='utf-8') as f:
            f.write('- Deployed, live since 13 Nov 18:20 (`git log -1`).\n- The nightly run is fine.\n')
        git(self.repo, 'add', '.')
        code, out = git(self.repo, 'commit', '-q', '-m', 'wrong', env=self.env)
        self.assertNotEqual(code, 0, out)
        self.assertIn('earlier hook ran', out)
        self.assertIn('"13 Nov 18:20" is later than the clock by 20 min', out)
        self.assertIn('03-state.md:6: this state names no source', out)
        self.assertIn('Commit refused', out)
        page.write_text(page.read_text(encoding='utf-8').replace('18:20', '17:50').replace(
            'is fine.', 'is fine (read 17:55 on the status page).'), encoding='utf-8')
        git(self.repo, 'add', '.')
        code, out = git(self.repo, 'commit', '-q', '-m', 'right', env=self.env)
        self.assertEqual(code, 0, out)
        write(self.repo / 'other.txt', 'x')                                           # no foundation page staged
        git(self.repo, 'add', '.')
        self.assertEqual(git(self.repo, 'commit', '-q', '-m', 'other', env=self.env)[0], 0)
        self.assertEqual(self.tool('remove', '--repo', str(self.repo))[0], 0)
        self.assertIn('earlier hook ran', (hooks / 'pre-commit').read_text(encoding='utf-8'))
        self.assertFalse((hooks / 'pre-commit.before-autopilot').exists())
        self.assertEqual(self.tool('installed', '--repo', str(self.repo))[0], 1)


    def test_a_missing_check_script_lets_the_commit_through_and_says_so(self):
        copy = Path(self.tmp.name) / 'kit' / 'git_pre_commit.py'
        write(copy, PRECOMMIT.read_text(encoding='utf-8'))
        r = subprocess.run([sys.executable, str(copy), 'install', '--repo', str(self.repo)], capture_output=True)
        self.assertEqual(r.returncode, 0)
        copy.unlink()
        with open(self.repo / 'docs' / 'foundation' / '03-state.md', 'a', encoding='utf-8') as f:
            f.write('- live since 13 Nov 18:20\n')
        git(self.repo, 'add', '.')
        code, out = git(self.repo, 'commit', '-q', '-m', 'x', env=self.env)
        self.assertEqual(code, 0, out)
        self.assertIn('goes through unchecked', out)


class SetupWiringTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.app = self.base / 'E' / 'work' / 'Shiru'
        self.home = self.base / 'home'
        real = TOOLS.parent / 'claude-home'
        for name in ('settings.hooks.delete-guard.json', 'settings.hooks.lookup-and-agent.json'):
            write(self.app.joinpath(*sp.AUTOPILOT_REL, 'claude-home', name), (real / name).read_text(encoding='utf-8'))

    def tearDown(self):
        self.tmp.cleanup()

    def commands(self):
        st = json.loads((self.home / 'settings.json').read_text(encoding='utf-8'))
        return st, [(g.get('matcher'), h['command']) for g in st['hooks']['PreToolUse'] for h in g['hooks']]

    def test_lookup_and_agent_guards_are_merged_with_this_pcs_path_once(self):
        write(self.home / 'settings.json', json.dumps({'model': 'x', 'env': {'K': 'v'}, 'hooks': {'PreToolUse': [
            {'matcher': 'Bash', 'hooks': [{'type': 'command', 'command': 'python -I "C:/u/.claude/hooks/bash_guard.py"'}]}]}}))
        with contextlib.redirect_stdout(io.StringIO()):
            sp.install_settings_hooks(None, {}, self.home, self.app)
        st, cmds = self.commands()
        self.assertEqual(st['model'], 'x')
        self.assertEqual(st['env'], {'K': 'v'})
        hooks_dir = mb.posix(self.app.joinpath(*sp.HOOKS_REL))
        for script, tool in (('pre_lookup_guard.py', 'WebFetch'), ('pre_agent_guard.py', 'Agent'),
                             ('pre_delete_guard.py', 'Bash')):
            found = [(m, c) for m, c in cmds if script in c]
            self.assertEqual(len(found), 1, script)
            self.assertIn(hooks_dir + '/' + script, found[0][1])
            self.assertNotIn('D:/Projekty', found[0][1])
            self.assertIn(tool, found[0][0].split('|'))
        self.assertTrue(any('bash_guard.py' in c for _, c in cmds))
        before = (self.home / 'settings.json').read_text(encoding='utf-8')
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            sp.install_settings_hooks(None, {}, self.home, self.app)
        self.assertEqual((self.home / 'settings.json').read_text(encoding='utf-8'), before)
        self.assertIn('nothing changed', buf.getvalue())

    def test_the_fragment_names_the_real_tool_names(self):
        frag = json.loads((TOOLS.parent / 'claude-home' / 'settings.hooks.lookup-and-agent.json').read_text(encoding='utf-8'))
        matchers = [g['matcher'] for g in frag['hooks']['PreToolUse']]
        self.assertIn('WebSearch', matchers[0].split('|'))
        self.assertIn('mcp__Claude_Browser__navigate', matchers[0].split('|'))
        self.assertEqual(matchers[1], 'Agent|Workflow')

    def test_preflight_says_wired_or_not_a_line_each(self):
        import preflight as pf
        paths = {'app': self.app, 'home': self.home}
        lines = [c.line for c in pf.exact_check_lines(paths)]
        self.assertEqual(len(lines), 3)
        self.assertTrue(all('not wired' in l or 'not installed' in l for l in lines), lines)
        for name in ('pre_lookup_guard.py', 'pre_agent_guard.py'):
            write(self.app.joinpath(*sp.HOOKS_REL, name), '# stand-in\n')
        with contextlib.redirect_stdout(io.StringIO()):
            sp.install_settings_hooks(None, {}, self.home, self.app)
        checks = pf.exact_check_lines(paths)
        self.assertTrue(checks[0].ok and checks[1].ok, [c.line for c in checks])
        self.assertTrue(all(c.warn for c in checks))

    def test_pre_commit_is_installed_by_the_setup_tool(self):
        calls = []
        write(self.app.joinpath(*sp.PRE_COMMIT_SCRIPT), '# stand-in\n')
        with contextlib.redirect_stdout(io.StringIO()):
            ok = sp.install_pre_commit({'app': self.app}, runner=lambda cmd: (calls.append(cmd) or (0, '')))
        self.assertTrue(ok)
        self.assertEqual(calls[0][2:], ['install', '--repo', str(self.app)])


if __name__ == '__main__':
    unittest.main()
