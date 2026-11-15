"""Tests for what the first real set-up run (13 Nov 2026, D:/shiru-fresh) showed, on small made-up folders:
1. the final check ran the kit/ copy of preflight.py, which guessed the repos at D:/ (now: the cloned repo's own, and a
   kit copy outside a repo refuses or takes --root);
2. the guard and the rented-machine tool needed D:/Projekty (now: their variables in Claude's settings);
3. exit 1 when only the next steps were left (now: exit 0 and a closing list);
4. 93,000 log lines (now: one line per packed folder, every file's line in a file under state/).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_bundle as mb  # noqa: E402
import preflight as pf  # noqa: E402
import setup_pc as sp  # noqa: E402
from test_bundle import Tree, call, write  # noqa: E402

KIT_FILES = ('make_bundle.py', 'setup_pc.py', 'preflight.py', 'clock.py', 'readiness.py', 'credit_probe.py')


def clean_env():
    env = {k: v for k, v in os.environ.items()
           if k not in ('AUTOPILOT_DIR', 'ARI_HOME', 'ARI_SECRETS_DIR', 'SHIRU_GUARDS_INDEX_CHECKOUT')}
    env['PYTHONIOENCODING'] = 'utf-8'
    return env


class KitCopyOutsideRepo(unittest.TestCase):
    """Fix 1: a kit/ copy started outside the app repo refuses plainly, or takes --root; it never guesses D:/."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.kit = self.base / '_from-zip' / 'kit'
        self.kit.mkdir(parents=True)
        for f in KIT_FILES:
            shutil.copy2(TOOLS / f, self.kit / f)

    def tearDown(self):
        self.tmp.cleanup()

    def run_kit(self, tool, *args):
        env = clean_env()
        env['SHIRU_USER_HOME'] = str(self.base / 'user-home')       # never this PC's own .ssh
        r = subprocess.run([sys.executable, str(self.kit / tool), *args], capture_output=True, text=True,
                           encoding='utf-8', errors='replace', timeout=300, env=env, cwd=str(self.base))
        return r.returncode, r.stdout + r.stderr

    def test_the_repo_copy_knows_it_is_in_the_repo(self):
        self.assertTrue(mb.IN_REPO)

    def test_preflight_kit_copy_refuses_without_root(self):
        code, out = self.run_kit('preflight.py', '--quick')
        self.assertEqual(code, 3, out)
        self.assertIn('run me from the app repo', out.lower())
        self.assertIn('Shiru/docs/foundation/autopilot/tools/preflight.py', out)
        self.assertNotIn('MISSING', out)

    def test_preflight_kit_copy_with_root_looks_there(self):
        root = self.base / 'fresh'
        (root / 'Shiru').mkdir(parents=True)
        code, out = self.run_kit('preflight.py', '--quick', '--offline', '--root', str(root), '--claude-home', str(self.base / 'home'),
                                 '--list', str(self.base / 'none.json'))
        self.assertEqual(code, 1, out)
        self.assertIn(f'The app repo at {mb.posix(root / "Shiru")}: missing', out)
        self.assertIn(f'The guard checks folder at {mb.posix(root / "shiru-guards")}', out)
        self.assertNotIn('The app repo at D:/:', out)

    def test_make_bundle_and_setup_schedule_kit_copies_refuse(self):
        code, out = self.run_kit('make_bundle.py', '--dry-run')
        self.assertEqual(code, 3, out)
        self.assertIn('run me from the app repo', out.lower())
        code, out = self.run_kit('setup_pc.py', '--schedule')          # refuses before any scheduler call
        self.assertEqual(code, 3, out)
        self.assertIn('run me from the app repo', out.lower())
        self.assertNotIn('Scheduled task', out)


class FakeRepoSetup(unittest.TestCase):
    """Fixes 1 and 3: setup_pc.py runs the cloned app repo's preflight.py with the root, and ends with exit 0 and the
    closing list when that check says only the next steps are left."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.root = self.base / 'fresh'
        self.app = self.root / 'Shiru'
        self.home = self.base / 'claude-home'
        self.argv_file = self.base / 'preflight-argv.json'
        fake = (f'import json, sys\njson.dump(sys.argv[1:], open({str(self.argv_file)!r}, "w"))\n'
                'print("fake preflight of the cloned repo")\nsys.exit(int(open(sys.argv[0] + ".code").read()))\n')
        self.pf = write(self.app.joinpath(*sp.AUTOPILOT_REL, 'tools', 'preflight.py'), fake)
        self.set_code(0)
        write(self.home / 'settings.json', json.dumps({'model': 'keep-me', 'env': {'PYTHONUTF8': '1'},
                                                        'hooks': {'Stop': [{'hooks': [{'command': 'x.py'}]}]}}))

    def tearDown(self):
        self.tmp.cleanup()

    def set_code(self, code):
        Path(str(self.pf) + '.code').write_text(str(code), encoding='utf-8')

    def run_setup(self, *extra):
        with mock.patch.object(sp, 'check_prereqs', return_value=([], True)), \
                mock.patch.object(sp, 'find_claude', return_value=None), \
                mock.patch.object(sp, 'install_hooks', return_value=None), \
                mock.patch.object(sp, 'old_root_facts', return_value=(True, 'same', '')):   # never this PC's D:/Projekty
            return call(sp.main, ['--root', str(self.root), '--claude-home', str(self.home), '--no-clone', '--no-install',
                                  '--no-venv', *extra])

    def test_runs_the_cloned_repos_preflight_with_the_root_and_ends_with_exit_0(self):
        code, out = self.run_setup()
        self.assertEqual(code, 0, out)
        argv = json.loads(self.argv_file.read_text())
        self.assertEqual(argv[:5], ['--root', str(self.root), '--claude-home', str(self.home), '--after-setup'])
        self.assertIn(f"Preflight (the app repo's own, {mb.posix(self.pf)})", out)
        self.assertIn('Set-up finished. Nothing is missing except what the next steps below set.', out)
        self.assertIn('No zip given: no file is placed', out)
        for want in ('setup_pc.py" --schedule', 'worklist.py" set-base', 'decisions_lock.py" snapshot',
                     'claude --model claude-opus-5-5', 'docs/foundation/autopilot/README.md',
                     'No longer needs it: the guard that compares the app with the server, the rented-machine tool',
                     'Still needs it: the older notes and tools that name D:/Projekty'):
            self.assertIn(want, out)
        self.assertLess(out.index('setup_pc.py" --schedule'), out.index('worklist.py" set-base'))
        self.assertLess(out.index('worklist.py" set-base'), out.index('decisions_lock.py" snapshot'))
        # the weekend lines are cut, their start written, and only then pushed (the push guard accepts only the base)
        self.assertLess(out.index('branch weekend master'), out.index('worklist.py" set-base'))
        self.assertLess(out.index('checkout -b weekend-state master'), out.index('worklist.py" set-base'))
        self.assertNotIn('checkout -b weekend master', out, 'the weekend line is never checked out')
        self.assertLess(out.index('worklist.py" set-base'), out.index('push origin weekend'))
        self.assertLess(out.index('decisions_lock.py" snapshot'), out.index('claude --model'))

    def test_a_real_gap_in_the_final_check_ends_non_zero(self):
        self.set_code(1)
        code, out = self.run_setup()
        self.assertEqual(code, 1, out)
        self.assertIn('Set-up NOT finished: the final check found real gaps', out)

    def test_no_preflight_in_the_cloned_repo_is_a_gap(self):
        self.pf.unlink()
        code, out = self.run_setup()
        self.assertEqual(code, 1, out)
        self.assertIn('the app repo has no preflight.py', out)

    def test_the_settings_get_both_variables_and_keep_every_key(self):
        self.run_setup()
        st = json.loads((self.home / 'settings.json').read_text(encoding='utf-8'))
        server = mb.posix(self.root / 'anime-release-index')
        self.assertEqual(st['env']['SHIRU_GUARDS_INDEX_CHECKOUT'], server)
        self.assertEqual(st['env']['ARI_HOME'], server)
        self.assertEqual(st['env']['PYTHONUTF8'], '1')
        self.assertEqual(st['model'], 'keep-me')
        self.assertEqual(st['hooks']['Stop'], [{'hooks': [{'command': 'x.py'}]}])
        self.assertTrue((self.home / 'settings.json.before-bundle').is_file())


class SettingsEnv(unittest.TestCase):
    """Fix 2: the two variables merged into Claude's settings; never a key replaced."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.home = self.base / 'home'
        self.paths = {'server': self.base / 'srv'}

    def tearDown(self):
        self.tmp.cleanup()

    def install(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            changes = sp.install_settings_env(self.home, self.paths)
        return changes, buf.getvalue()

    def test_added_once_into_a_missing_file(self):
        changes, _ = self.install()
        self.assertEqual(len(changes), 2)
        changes, _ = self.install()
        self.assertEqual(changes, [])

    def test_an_existing_other_value_is_kept_and_named(self):
        write(self.home / 'settings.json', json.dumps({'env': {'ARI_HOME': 'E:/elsewhere'}, 'permissions': {'x': 1}}))
        changes, out = self.install()
        st = json.loads((self.home / 'settings.json').read_text(encoding='utf-8'))
        self.assertEqual(st['env']['ARI_HOME'], 'E:/elsewhere')
        self.assertEqual(st['env']['SHIRU_GUARDS_INDEX_CHECKOUT'], mb.posix(self.paths['server']))
        self.assertEqual(st['permissions'], {'x': 1})
        self.assertIn('ARI_HOME is already set to E:/elsewhere', out)

    def test_unreadable_settings_are_left_alone(self):
        write(self.home / 'settings.json', '{broken')
        changes, out = self.install()
        self.assertEqual(changes, [])
        self.assertEqual((self.home / 'settings.json').read_text(encoding='utf-8'), '{broken')


class PreflightServerVars(unittest.TestCase):
    """Fix 2: the preflight says which way the server repo's place is met."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        b = Path(self.tmp.name)
        self.paths = {'app': b / 'r' / 'Shiru', 'server': b / 'r' / 'anime-release-index', 'guards': b / 'r' / 'g',
                      'home': b / 'home'}
        self.paths['server'].mkdir(parents=True)
        self.env = mock.patch.dict(os.environ, {})
        self.env.start()
        for k in ('ARI_HOME', 'ARI_SECRETS_DIR', 'SHIRU_GUARDS_INDEX_CHECKOUT'):
            os.environ.pop(k, None)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def settings(self, env):
        write(self.paths['home'] / 'settings.json', json.dumps({'env': env}))

    def test_met_by_the_settings(self):
        self.settings({'ARI_HOME': mb.posix(self.paths['server']),
                       'SHIRU_GUARDS_INDEX_CHECKOUT': mb.posix(self.paths['server'])})
        for name in pf.SERVER_VARS:
            c = pf.server_var_check(name, self.paths)
            self.assertTrue(c.ok, c.line)
            self.assertIn("in Claude's settings", c.line)

    def test_met_by_its_own_environment(self):
        os.environ['ARI_HOME'] = str(self.paths['server'])
        c = pf.server_var_check('ARI_HOME', self.paths)
        self.assertTrue(c.ok, c.line)
        self.assertIn("this program's own environment", c.line)

    def test_met_by_the_drive_mapping(self):
        with mock.patch.object(pf, 'OLD_ROOT', mb.posix(self.paths['server'].parent)):
            c = pf.server_var_check('SHIRU_GUARDS_INDEX_CHECKOUT', self.paths)
        self.assertTrue(c.ok, c.line)
        self.assertIn('drive mapping', c.line)

    def test_missing_and_wrong_folder(self):
        with mock.patch.object(pf, 'OLD_ROOT', mb.posix(Path(self.tmp.name) / 'nowhere')):
            c = pf.server_var_check('ARI_HOME', self.paths)
            self.assertFalse(c.ok)
            self.assertIn('setup_pc.py writes ARI_HOME', c.line)
            self.settings({'ARI_HOME': mb.posix(Path(self.tmp.name) / 'other')})
            c = pf.server_var_check('ARI_HOME', self.paths)
        self.assertFalse(c.ok)
        self.assertIn('which is not the server repo', c.line)

    def test_the_key_check_looks_where_the_settings_say(self):
        write(self.paths['server'] / '.local' / 'daytona' / 'key-1', 'k' * 10)
        self.settings({'ARI_HOME': mb.posix(self.paths['server'])})
        checks = {c.name: c for c in pf.rented_checks(self.paths)}
        self.assertTrue(checks['rented key'].ok, checks['rented key'].line)
        self.assertIn(mb.posix(self.paths['server']), checks['rented key'].line)
        self.assertTrue(checks['ARI_HOME'].ok, checks['ARI_HOME'].line)
        self.assertNotIn('kkkk', ' '.join(c.line for c in checks.values()))


class PreflightAfterSetup(unittest.TestCase):
    """Fix 3: in --after-setup the starting commits are a next step; every other MISSING line is a gap."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        b = Path(self.tmp.name)
        self.cfg = write(b / 'config.json', json.dumps({'app_repo': str(b / 'Shiru'), 'claude_home': str(b / 'home')}))
        self.list = b / 'none.json'

    def tearDown(self):
        self.tmp.cleanup()

    def run_pf(self, extra_checks, *args):
        C = pf.Check
        base = [C('base commits', False, "The weekend list's starting commits: not set for app, server", {'app', 'read'}),
                C('task x', False, 'Scheduled task "x": not there', set(), warn=True)]
        patches = [mock.patch.object(pf, n, return_value=[]) for n in
                   ('tool_checks', 'repo_checks', 'guards_checks', 'rented_checks', 'home_checks', 'delete_guard_checks',
                    'exact_check_lines', 'carried_checks', 'old_root_checks', 'login_checks', 'boxq_checks')]
        patches += [mock.patch.object(pf, 'kit_checks', return_value=base + list(extra_checks)),
                    mock.patch.object(pf, 'task_checks', return_value=[]),
                    mock.patch.object(pf.readiness, 'preflight_lines', return_value=[])]
        buf = io.StringIO()
        with contextlib.ExitStack() as st:
            for p in patches:
                st.enter_context(p)
            st.enter_context(contextlib.redirect_stdout(buf))
            code = pf.main(['--config', str(self.cfg), '--quick', '--list', str(self.list), *args])
        return code, buf.getvalue()

    def test_only_next_steps_left_is_exit_0(self):
        code, out = self.run_pf([], '--after-setup')
        self.assertEqual(code, 0, out)
        self.assertIn("next    The weekend list's starting commits", out)
        self.assertIn('a next step, not a gap', out)
        self.assertIn('After the set-up: nothing is missing except what the next steps set (base commits)', out)
        code, out = self.run_pf([])                       # the plain preflight still says it is missing
        self.assertEqual(code, 1, out)
        self.assertIn("MISSING The weekend list's starting commits", out)

    def test_a_missing_key_or_hidden_test_set_is_a_gap(self):
        C = pf.Check
        for extra in (C('carried key-1', False, 'Carried file x/key-1: missing', set()),
                      C('hidden test set', False, 'The hidden test set x/: missing', {'matcher'}),
                      C('app packages', False, 'Installed packages of the app repo: missing', {'app'})):
            code, out = self.run_pf([extra], '--after-setup')
            self.assertEqual(code, 1, out)
            self.assertIn('real gaps', out)


class OneLinePerEntry(unittest.TestCase):
    """Fix 4: placing prints one line per packed folder; every file's line goes to a file."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.t = Tree(self.base / 'src')
        self.zip = self.base / 'b.zip'
        code, out = call(mb.main, ['--out', str(self.zip), '--with-keys', *self.t.args()])
        assert code == 0, out
        self.zf = zipfile.ZipFile(self.zip)
        self.man = json.loads(self.zf.read('MANIFEST.json'))
        root = self.base / 'dst'
        self.paths = mb.resolve_paths({}, {'app': str(root / 'Shiru'), 'server': str(root / 'anime-release-index'),
                                           'guards': str(root / 'shiru-guards'), 'home': str(self.base / 'newhome')})

    def tearDown(self):
        self.zf.close()
        self.tmp.cleanup()

    def test_entry_lines_counts_and_the_file_list(self):
        home = Path(self.paths['home'])
        write(home / 'hooks' / 'bash_guard.py', 'my newer guard')
        future = time.time() + 3600
        os.utime(home / 'hooks' / 'bash_guard.py', (future, future))
        notes = Path(self.paths['app']) / '.local' / 'notes'
        write(notes / 'a.md', 'an older different note')
        os.utime(notes / 'a.md', (1000000000, 1000000000))
        log = io.StringIO()
        buf = io.StringIO()
        totals = {}
        with contextlib.redirect_stdout(buf):
            rec, problems = sp.unpack(self.zf, self.man, self.paths, log, totals)
        out, lines = buf.getvalue(), log.getvalue().splitlines()
        self.assertEqual(problems, [])
        self.assertNotIn('kept the newer', out)                        # no line per file on the screen
        self.assertIn(f'claude-home/hooks -> {mb.posix(home / "hooks")}: 1 files: 0 placed, 1 kept because this PC\'s '
                      'file was newer', out)
        notes_line = [l for l in out.splitlines() if l.startswith('repos-local/Shiru/.local/notes -> ')]
        self.assertEqual(len(notes_line), 1, out)
        self.assertIn('1 placed over an older different file', notes_line[0])
        self.assertIn('key file placed: key-1', out)
        placed = [m['path'] for m in self.man['files'] if mb.dest_for(m['path'], self.paths) is not None]
        self.assertEqual(len(lines), len(placed))
        self.assertTrue(any(l.startswith("kept because this PC's file was newer")
                            and '\tclaude-home/hooks/bash_guard.py\t' in l
                            and l.endswith('bash_guard.py.from-bundle') for l in lines), lines)
        self.assertTrue(any(l.startswith('placed over an older different file') and '\trepos-local/Shiru/.local/notes/a.md\t'
                            in l for l in lines), lines)
        self.assertEqual(totals['kept-newer'], 1)
        self.assertEqual(totals['replaced'], 1)
        self.assertNotIn('SECRET-VALUE', out + log.getvalue())


class ManifestLinesCapped(unittest.TestCase):
    """Fix 4: a preflight file check prints at most 20 files that do not match; all of them go to a file."""

    def test_capped_with_the_full_list_in_a_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            b = Path(tmp)
            paths = {'app': b / 'Shiru', 'server': b / 'srv', 'guards': b / 'g', 'home': b / 'home', 'archive': b / 'a'}
            man = b / 'MANIFEST.json'
            man.write_text(json.dumps({'files': [{'path': f'repos-local/Shiru/.local/n/{i}.md', 'size': 1,
                                                  'sha256': '0' * 64} for i in range(25)]}), encoding='utf-8')
            record = b / 'state' / 'setup-record.json'
            checks = pf.manifest_checks(man, paths, record)
            self.assertIn('0 match, 25 do not', checks[0].line)
            self.assertEqual(len(checks), 1 + pf.MANIFEST_LINES_SHOWN + 1)
            self.assertIn('... and 5 more', checks[-1].line)
            listed = list((b / 'state').glob('preflight-unmatched-MANIFEST-*.txt'))
            self.assertEqual(len(listed), 1)
            self.assertEqual(len(listed[0].read_text(encoding='utf-8').splitlines()), 25)


if __name__ == '__main__':
    unittest.main()


class ElectronProgram(unittest.TestCase):
    """13 Nov, the second real set-up (D:/shiru-fresh2): every package installed and Electron's program absent, so no look
    could start. The set-up now runs the package's own install script when the program is missing."""
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.app = Path(self.tmp.name) / 'Shiru'
        self.pkg = self.app / 'electron' / 'node_modules' / 'electron'
        write(self.pkg / 'install.js', '')

    def tearDown(self):
        self.tmp.cleanup()

    def test_missing_program_is_fetched_by_the_install_script(self):
        calls = []

        def fake_run(cmd, cwd=None, timeout=None):
            calls.append((cmd, cwd))
            write(self.pkg / 'path.txt', 'electron.exe')
            write(self.pkg / 'dist' / 'electron.exe', 'x')
            return 0, 'done'
        with mock.patch.object(sp, 'run', side_effect=fake_run):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertTrue(sp.ensure_electron({'app': self.app}))
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0][0][0], 'node')
        self.assertTrue(calls[0][0][1].endswith('install.js'))
        self.assertIn('fetched', out.getvalue())

    def test_present_program_runs_nothing(self):
        write(self.pkg / 'path.txt', 'electron.exe')
        write(self.pkg / 'dist' / 'electron.exe', 'x')
        with mock.patch.object(sp, 'run', side_effect=AssertionError('must not run')):
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertTrue(sp.ensure_electron({'app': self.app}))

    def test_failed_fetch_is_a_failure(self):
        with mock.patch.object(sp, 'run', return_value=(1, 'network down')):
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertFalse(sp.ensure_electron({'app': self.app}))
        self.assertIn('NOT fetched (network down)', out.getvalue())
