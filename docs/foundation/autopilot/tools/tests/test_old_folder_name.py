"""Tests for keeping the old folder name D:/Projekty on every PC (setup_pc.py, preflight.py), the four folder variables in
the chats' settings and the scheduled tasks' wrappers, the delete guard with a folder link named like D:/Projekty above
the repos, and the server login placed into a made-up user folder.

Nothing here looks at or changes this PC's real D:/Projekty, its drive letters, its scheduled tasks, its Startup folder
or its .ssh: the drive facts are made up, the commands go to a fake runner, and the one real folder link is made inside
a temp folder (and unlinked before the temp folder is removed).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests"""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import delete_guard as dg  # noqa: E402
import make_bundle as mb  # noqa: E402
import preflight as pf  # noqa: E402
import setup_pc as sp  # noqa: E402
from test_bundle import call, write  # noqa: E402

KEY_TEXT = 'PRIVATE-KEY-never-printed-1234567890'


def junction(link: Path, target: Path) -> bool:
    if os.name != 'nt':
        try:
            os.symlink(target, link, target_is_directory=True)
            return True
        except OSError:
            return False
    r = subprocess.run(['cmd', '/c', 'mklink', '/J', str(link), str(target)], capture_output=True, timeout=30)
    return r.returncode == 0 and os.path.lexists(link)


def unlink(link: Path):
    try:
        if mb.is_link(link):
            os.rmdir(link) if os.name == 'nt' else os.unlink(link)
    except OSError:
        pass


def repos(root: Path):
    for name in ('Shiru', 'anime-release-index', 'shiru-guards'):
        (root / name / '.git').mkdir(parents=True, exist_ok=True)
    return {'app': root / 'Shiru', 'server': root / 'anime-release-index', 'guards': root / 'shiru-guards',
            'home': root.parent / 'claude-home'}


class Plans(unittest.TestCase):
    """What the set-up decides in each case, from made-up drive facts."""

    def test_default_root(self):
        root, line = sp.default_root(facts=(True, 'absent', ''))
        self.assertEqual(root, Path('D:/Projekty'))
        self.assertIn('the repos go to D:/Projekty itself', line)
        self.assertEqual(sp.default_root(facts=(True, 'ours', 'Shiru'))[0], Path('D:/Projekty'))
        self.assertEqual(sp.default_root(facts=(True, 'empty', ''))[0], Path('D:/Projekty'))
        self.assertEqual(sp.default_root(facts=(True, 'link', 'E:/code'))[0], Path('E:/code'))
        root, line = sp.default_root(facts=(True, 'other', '7 entries, the first: a'))
        self.assertIsNone(root)
        self.assertIn('give --root', line)
        root, line = sp.default_root(facts=(False, 'absent', ''))
        self.assertIsNone(root)
        self.assertIn('no drive D:', line)

    def test_every_case(self):
        p = sp.plan_old_root(Path('D:/Projekty'), facts=(True, 'other', 'x'))
        self.assertEqual((p['mode'], p['steps']), ('itself', []))
        p = sp.plan_old_root(Path('E:/code'), facts=(True, 'same', ''))
        self.assertEqual((p['mode'], p['steps']), ('already', []))
        p = sp.plan_old_root(Path('E:/code'), facts=(True, 'absent', ''))
        self.assertEqual(p['mode'], 'junction')
        self.assertEqual(p['steps'], [('junction', 'D:/Projekty', Path(os.path.abspath('E:/code')))])
        for state, detail, words in (('link', 'F:/x', 'a folder link to another folder (F:/x)'),
                                     ('file', '', 'already a file'), ('empty', '', 'an empty folder'),
                                     ('ours', 'Shiru', 'holds other things'),
                                     ('other', '9 entries, the first: a, b', 'holds other things (9 entries, the first: a, b)')):
            p = sp.plan_old_root(Path('E:/code'), facts=(True, state, detail))
            self.assertEqual((p['mode'], p['steps']), ('stop', []), state)
            self.assertIn(words, p['why'])
            self.assertIn('never deletes or replaces it', p['why'])
        p = sp.plan_old_root(Path('E:/work/Projekty'), facts=(False, 'absent', ''))
        self.assertEqual(p['mode'], 'drive')
        self.assertEqual(p['drive_base'], Path(os.path.abspath('E:/work')))
        self.assertEqual([s[0] for s in p['steps']], ['subst', 'startup'])
        p = sp.plan_old_root(Path('E:/code'), facts=(False, 'absent', ''))
        self.assertEqual([s[0] for s in p['steps']], ['mkdir', 'junction', 'subst', 'startup'])
        self.assertEqual(p['drive_base'], Path(os.path.abspath('E:/shiru-drive-d')))
        self.assertIn('No admin rights are needed', p['why'])

    def test_facts_of_a_made_up_old_name(self):
        with tempfile.TemporaryDirectory() as tmp:
            b = Path(tmp).resolve()
            root = b / 'root'
            root.mkdir()
            old = b / 'X' / 'Projekty'
            self.assertEqual(sp.old_root_facts(root, str(old))[1:], ('absent', ''))
            old.mkdir(parents=True)
            self.assertEqual(sp.old_root_facts(root, str(old))[1], 'empty')
            (old / 'Shiru').mkdir()
            self.assertEqual(sp.old_root_facts(root, str(old))[1], 'ours')
            (old / 'notes.txt').write_text('x', encoding='utf-8')
            d, state, detail = sp.old_root_facts(root, str(old))
            self.assertEqual(state, 'other')
            self.assertIn('2 entries, the first: Shiru, notes.txt', detail)
            # the real folder is never changed by a plan that stops
            p = sp.plan_old_root(root, str(old))
            self.assertEqual(p['mode'], 'stop')
            self.assertTrue((old / 'notes.txt').is_file())
            link = b / 'Y' / 'Projekty'
            link.parent.mkdir()
            if not junction(link, root):
                self.skipTest('no folder link could be made on this PC')
            try:
                self.assertEqual(sp.old_root_facts(root, str(link))[1], 'same')
                other = b / 'other'
                other.mkdir()
                self.assertEqual(sp.old_root_facts(other, str(link))[1], 'link')
            finally:
                unlink(link)


class Apply(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.b = Path(self.tmp.name).resolve()

    def tearDown(self):
        for l in getattr(self, 'links', []):
            unlink(l)
        self.tmp.cleanup()

    def test_no_drive_d_with_a_fake_runner(self):
        root = self.b / 'E' / 'code'
        root.mkdir(parents=True)
        plan = sp.plan_old_root(root, facts=(False, 'absent', ''))
        calls = []
        startup = self.b / 'Startup'
        ok, lines = sp.apply_old_root(plan, runner=lambda c: (calls.append(c) or (0, '')), startup=startup,
                                      verify=lambda: True)
        self.assertTrue(ok, lines)
        base = self.b / 'E' / 'shiru-drive-d'
        self.assertTrue(base.is_dir())
        self.assertEqual(calls, [['cmd', '/c', 'mklink', '/J', sp.win(base / 'Projekty'), sp.win(root)],
                                 ['subst', 'D:', sp.win(base)]])
        text = (startup / sp.STARTUP_NAME).read_bytes().decode('utf-8')
        self.assertEqual(text, f'@echo off\r\nif not exist D:\\ subst D: "{sp.win(base)}"\r\n')

    def test_a_taken_link_name_is_never_replaced(self):
        root = self.b / 'root'
        taken = self.b / 'taken'
        write(taken / 'keep.txt', 'mine')
        calls = []
        plan = {'mode': 'junction', 'steps': [('junction', str(taken), root)], 'old': str(taken), 'root': root}
        ok, lines = sp.apply_old_root(plan, runner=lambda c: (calls.append(c) or (0, '')))
        self.assertFalse(ok)
        self.assertEqual(calls, [])
        self.assertIn('is already there; it is left as it is', lines[0])
        self.assertEqual((taken / 'keep.txt').read_text(encoding='utf-8'), 'mine')

    def test_a_real_link_and_the_readiness_check_through_it(self):
        """One real folder link X/Projekty -> a temp root, made by the set-up's own step, and the readiness check's
        same-folder comparison run through it."""
        root = self.b / 'root'
        paths = repos(root)
        old = self.b / 'X' / 'Projekty'
        old.parent.mkdir()
        plan = sp.plan_old_root(root, str(old), facts=sp.old_root_facts(root, str(old)))
        self.assertEqual(plan['mode'], 'junction')
        ok, lines = sp.apply_old_root(plan)
        self.links = [old]
        if not ok and 'mklink' in ' '.join(lines) and not os.path.lexists(old):
            self.skipTest('no folder link could be made on this PC: ' + ' '.join(lines))
        self.assertTrue(ok, lines)
        self.assertIn('now leads to', lines[-1])
        self.assertTrue(lines[-1].endswith('yes'))
        self.assertTrue(mb.is_link(old))
        sp.write_wrappers(sp.task_specs(paths, python='C:/py/python.exe'))
        with mock.patch.object(pf, 'OLD_ROOT', mb.posix(old)):
            checks = {c.name: c for c in pf.old_root_checks(paths)}
            self.assertTrue(checks['old folder name'].ok, checks['old folder name'].line)
            self.assertTrue(checks['old folder name for tasks'].ok, checks['old folder name for tasks'].line)
            # a second set of repos elsewhere: the same link does not lead to them
            other = repos(self.b / 'elsewhere')
            c = pf.old_root_checks(other)[0]
            self.assertFalse(c.ok)
            self.assertEqual(c.kinds, {'app', 'server', 'read'})
            self.assertIn('--old-name-only --root', c.line)
            self.assertIn(mb.posix(self.b / 'elsewhere'), c.line)
        # a second run finds it done and changes nothing
        self.assertEqual(sp.plan_old_root(root, str(old))['mode'], 'already')

    def test_wrapper_check_needs_the_drive_line_when_a_letter_was_given(self):
        root = self.b / 'root'
        paths = repos(root)
        sp.write_wrappers(sp.task_specs(paths))
        c = pf.old_root_checks(paths, {'old_root_drive_base': 'E:/shiru-drive-d'})[1]
        self.assertFalse(c.ok)
        self.assertIn('does not give the drive letter back to itself', c.line)
        sp.write_wrappers(sp.task_specs(paths, drive_base='E:/shiru-drive-d'))
        c = pf.old_root_checks(paths, {'old_root_drive_base': 'E:/shiru-drive-d'})[1]
        self.assertTrue(c.ok, c.line)
        (paths['app'].joinpath(*sp.AUTOPILOT_REL, 'state', 'task-orders.cmd')).unlink()
        c = pf.old_root_checks(paths)[1]
        self.assertFalse(c.ok)
        self.assertIn('task-orders.cmd not written', c.line)


class Wrappers(unittest.TestCase):
    def test_set_lines_and_the_drive_line(self):
        paths = {'app': Path('E:/code/Shiru'), 'server': Path('E:/code/anime-release-index'),
                 'guards': Path('E:/code/shiru-guards')}
        s = sp.task_specs(paths, python='C:/py/python.exe')[0]
        self.assertEqual(s['lines'][1:5], ['set "SHIRU_APP_REPO=E:/code/Shiru"', 'set "SHIRU_GUARDS_DIR=E:/code/shiru-guards"',
                                           'set "SHIRU_GUARDS_INDEX_CHECKOUT=E:/code/anime-release-index"',
                                           'set "ARI_HOME=E:/code/anime-release-index"'])
        self.assertFalse(any('subst' in l for l in s['lines']))
        s = sp.task_specs(paths, python='C:/py/python.exe', drive_base='E:/shiru-drive-d')[0]
        self.assertIn('if not exist D:\\ subst D: "E:\\shiru-drive-d"', s['lines'])
        self.assertLess(s['lines'].index('if not exist D:\\ subst D: "E:\\shiru-drive-d"'),
                        next(i for i, l in enumerate(s['lines']) if 'restart.py' in l))

    def test_the_chats_settings_get_all_four(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / 'home'
            paths = {'app': Path(tmp) / 'r' / 'Shiru', 'server': Path(tmp) / 'r' / 'anime-release-index',
                     'guards': Path(tmp) / 'r' / 'shiru-guards'}
            with contextlib.redirect_stdout(io.StringIO()):
                changes = sp.install_settings_env(home, paths)
            env = json.loads((home / 'settings.json').read_text(encoding='utf-8'))['env']
            self.assertEqual(len(changes), 4)
            self.assertEqual(env['SHIRU_APP_REPO'], mb.posix(paths['app']))
            self.assertEqual(env['SHIRU_GUARDS_DIR'], mb.posix(paths['guards']))
            self.assertEqual(env['ARI_HOME'], mb.posix(paths['server']))


class MainCases(unittest.TestCase):
    """The set-up's real run with made-up drive facts: it stops before changing anything when D:/Projekty holds other
    things, goes on with --no-map-drive, and carries out the plan otherwise (the steps go to a recording stand-in)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.b = Path(self.tmp.name).resolve()
        self.root = self.b / 'fresh'
        self.home = self.b / 'claude-home'

    def tearDown(self):
        self.tmp.cleanup()

    def run_main(self, facts, *extra, applied=None):
        def fake_apply(plan, *a, **k):
            if applied is not None:
                applied.append(plan)
            return True, ['  done: (stand-in)']
        with mock.patch.object(sp, 'check_prereqs', return_value=([], True)), \
                mock.patch.object(sp, 'find_claude', return_value=None), \
                mock.patch.object(sp, 'install_hooks', return_value=None), \
                mock.patch.object(sp, 'old_root_facts', return_value=facts), \
                mock.patch.object(sp, 'apply_old_root', side_effect=fake_apply):
            return call(sp.main, ['--root', str(self.root), '--claude-home', str(self.home), '--no-clone', '--no-install',
                                  '--no-venv', '--no-preflight', *extra])

    def test_taken_old_name_stops_before_anything_changes(self):
        applied = []
        code, out = self.run_main((True, 'other', '2 entries, the first: a, b'), applied=applied)
        self.assertEqual(code, 1, out)
        self.assertIn('D:/Projekty is already a folder that holds other things (2 entries, the first: a, b)', out)
        self.assertIn('Stopped before changing anything', out)
        self.assertEqual(applied, [])
        self.assertFalse(self.root.exists())
        self.assertFalse(self.home.exists())

    def test_no_map_drive_goes_on_without_it(self):
        applied = []
        code, out = self.run_main((True, 'other', 'x'), '--no-map-drive', applied=applied)
        self.assertEqual(applied, [])
        self.assertTrue(self.root.is_dir())
        self.assertIn('not made (--no-map-drive)', out)
        self.assertIn('--old-name-only --root', out)

    def test_free_old_name_is_linked_without_being_asked(self):
        applied = []
        code, out = self.run_main((True, 'absent', ''), applied=applied)
        self.assertEqual(code, 0, out)
        self.assertEqual(len(applied), 1)
        self.assertEqual(applied[0]['steps'], [('junction', 'D:/Projekty', self.root)])
        cfg = json.loads(self.root.joinpath('Shiru', *sp.AUTOPILOT_REL, 'config.local.json').read_text(encoding='utf-8'))
        self.assertEqual(cfg['old_root_mode'], 'junction')
        self.assertIsNone(cfg['old_root_drive_base'])
        self.assertIn('D:/Projekty leads to your repos.', out)

    def test_no_drive_d_writes_the_drive_line_into_the_wrappers(self):
        code, out = self.run_main((False, 'absent', ''))
        self.assertEqual(code, 0, out)
        state = self.root.joinpath('Shiru', *sp.AUTOPILOT_REL, 'state')
        for w in pf.WRAPPERS:
            text = (state / w).read_text(encoding='utf-8')
            self.assertIn('subst D:', text)
            self.assertIn(f'set "SHIRU_APP_REPO={mb.posix(self.root / "Shiru")}"', text)

    def test_default_root_is_the_old_name_when_it_is_free(self):
        with mock.patch.object(sp, 'old_root_facts', return_value=(True, 'absent', '')):
            root, line = sp.pick_root(type('A', (), {'root': None})())
        self.assertEqual(root, Path('D:/Projekty'))
        self.assertIn('the repos go to D:/Projekty itself', line)
        self.assertEqual(sp.plan_old_root(root, facts=(True, 'absent', ''))['mode'], 'itself')


class DeleteGuardThroughLink(unittest.TestCase):
    """A folder link named like D:/Projekty above the repos: ordinary work inside the repos through it is allowed, the
    protected places stay protected through it, and deleting the link or the folder that holds it is refused."""

    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        b = Path(cls.tmp.name).resolve()
        cls.b = b
        real = b / 'real'
        (real / 'Shiru' / '.git').mkdir(parents=True)
        write(real / 'Shiru' / 'build' / 'tmp' / 'out.js', 'x')
        (real / 'anime-release-index' / '.git').mkdir(parents=True)
        write(real / 'anime-release-index' / 'data' / 'sub' / 'f.json', '{}')
        (b / 'autopilot').mkdir()
        (b / 'D').mkdir()
        cls.link = b / 'D' / 'Projekty'
        cls.ok = junction(cls.link, real)
        cls.saved = {k: os.environ.get(k) for k in ('AUTOPILOT_DIR', 'AUTOPILOT_APP_REPO', 'AUTOPILOT_SERVER_REPO')}
        os.environ['AUTOPILOT_DIR'] = str(b / 'autopilot')

    @classmethod
    def tearDownClass(cls):
        for k, v in cls.saved.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        unlink(cls.link)
        cls.tmp.cleanup()

    def setUp(self):
        if not self.ok:
            self.skipTest('no folder link could be made on this PC')

    def decide(self, path):
        return dg.decide(f'rm -rf "{mb.posix(path)}"', 'bash', str(self.b))

    def check_table(self):
        L = self.link
        for path, allowed, words in ((L / 'Shiru' / 'build' / 'tmp', True, 'holds no links'),
                                     (L / 'Shiru' / 'build', True, 'holds no links'),
                                     (self.b / 'real' / 'Shiru' / 'build', True, 'holds no links'),
                                     (L / 'anime-release-index' / 'data' / 'sub', False, 'data folder'),
                                     (L / 'anime-release-index' / 'data', False, 'data folder'),
                                     (L / 'Shiru', False, 'the app repo'),
                                     (L, False, 'is itself a folder link'),
                                     (self.b / 'D', False, ('folder link at', 'holds the app repo')),
                                     (self.b / 'real', False, 'holds the app repo')):
            with self.subTest(path=mb.posix(path)):
                ok, reason = self.decide(path)
                self.assertEqual(ok, allowed, reason)
                self.assertTrue(any(w in reason for w in ((words,) if isinstance(words, str) else words)), reason)
        self.assertTrue((self.b / 'real' / 'Shiru' / 'build' / 'tmp' / 'out.js').is_file())

    def test_places_named_by_their_real_folders(self):
        os.environ['AUTOPILOT_APP_REPO'] = str(self.b / 'real' / 'Shiru')
        os.environ['AUTOPILOT_SERVER_REPO'] = str(self.b / 'real' / 'anime-release-index')
        self.check_table()

    def test_places_named_through_the_link(self):
        os.environ['AUTOPILOT_APP_REPO'] = str(self.link / 'Shiru')
        os.environ['AUTOPILOT_SERVER_REPO'] = str(self.link / 'anime-release-index')
        self.check_table()
        ok, reason = self.decide(self.b / 'real' / 'anime-release-index' / 'data' / 'sub')
        self.assertFalse(ok, reason)


def ssh_zip(path: Path, extra=None) -> Path:
    files = {'MANIFEST.json': '{}', 'keys/ssh/id_ed25519_lycoris': KEY_TEXT,
             'keys/ssh/id_ed25519_lycoris.pub': 'ssh-ed25519 AAAAPUBLIC user@old',
             'keys/ssh/config.lycoris-new': 'Host lycoris-new\n  HostName 203.0.113.7\n  User deploy\n'
                                            '  IdentityFile ~/.ssh/id_ed25519_lycoris\n',
             'keys/ssh/known_hosts.lycoris-new': '203.0.113.7 ssh-ed25519 AAAAHOSTKEY1\n203.0.113.7 ecdsa-sha2 AAAAHOSTKEY2\n'}
    files.update(extra or {})
    with zipfile.ZipFile(path, 'w') as z:
        for k, v in files.items():
            z.writestr(k, v)
    return path


class ServerLogin(unittest.TestCase):
    """The server login from the zip into a made-up user folder (never this PC's own .ssh)."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.b = Path(self.tmp.name)
        self.home = self.b / 'user'
        self.ssh = self.home / '.ssh'
        self.zip = ssh_zip(self.b / 'b.zip')

    def tearDown(self):
        self.tmp.cleanup()

    def install(self):
        with zipfile.ZipFile(self.zip) as zf:
            return sp.install_ssh_login(zf, self.home)

    def test_fresh_home(self):
        ok, lines = self.install()
        self.assertTrue(ok, lines)
        self.assertEqual((self.ssh / 'id_ed25519_lycoris').read_text(encoding='utf-8'), KEY_TEXT)
        self.assertTrue(sp.has_host_block((self.ssh / 'config').read_text(encoding='utf-8')))
        self.assertEqual(len((self.ssh / 'known_hosts').read_text(encoding='utf-8').splitlines()), 2)
        text = '\n'.join(lines)
        self.assertNotIn(KEY_TEXT, text)
        self.assertIn(f'id_ed25519_lycoris placed in {mb.posix(self.ssh)} ({len(KEY_TEXT)} bytes)', text)
        c = pf.login_checks(self.home)[0]
        self.assertTrue(c.ok, c.line)
        self.assertEqual(c.line, f'The server login: key present ({len(KEY_TEXT)} bytes), host block present')
        self.assertNotIn(KEY_TEXT, c.line)

    def test_existing_files_are_kept(self):
        write(self.ssh / 'id_ed25519_lycoris', 'a different key')
        old_cfg = b'Host github.com\r\n  User git\r\n# my note'
        self.ssh.joinpath('config').write_bytes(old_cfg)
        self.ssh.joinpath('known_hosts').write_bytes(b'github.com ssh-ed25519 AAAAGH\n203.0.113.7 ssh-ed25519 AAAAHOSTKEY1\n')
        ok, lines = self.install()
        text = '\n'.join(lines)
        self.assertEqual((self.ssh / 'id_ed25519_lycoris').read_text(encoding='utf-8'), 'a different key')
        self.assertEqual((self.ssh / 'id_ed25519_lycoris.from-bundle').read_text(encoding='utf-8'), KEY_TEXT)
        self.assertIn('is kept; the packed one', text)
        self.assertNotIn(KEY_TEXT, text)
        cfg = (self.ssh / 'config').read_bytes()
        self.assertTrue(cfg.startswith(old_cfg))                       # every byte already there kept
        self.assertEqual((self.ssh / 'config.before-bundle').read_bytes(), old_cfg)
        self.assertTrue(sp.has_host_block(cfg.decode()))
        self.assertIn(b'# my note\r\n\r\nHost lycoris-new', cfg)
        kh = (self.ssh / 'known_hosts').read_text(encoding='utf-8').splitlines()
        self.assertEqual(kh, ['github.com ssh-ed25519 AAAAGH', '203.0.113.7 ssh-ed25519 AAAAHOSTKEY1',
                              '203.0.113.7 ecdsa-sha2 AAAAHOSTKEY2'])
        before = {p.name: p.read_bytes() for p in self.ssh.iterdir()}
        ok, lines = self.install()                                     # a second run adds nothing
        self.assertEqual({p.name: p.read_bytes() for p in self.ssh.iterdir() if p.name in before}, before)
        self.assertIn('already has a block for lycoris-new', '\n'.join(lines))

    def test_a_block_already_there_is_left_alone(self):
        cfg = b'Host other lycoris-new\n  HostName 10.0.0.1\n'
        write(self.ssh / 'config', '')
        self.ssh.joinpath('config').write_bytes(cfg)
        self.install()
        self.assertEqual((self.ssh / 'config').read_bytes(), cfg)
        self.assertFalse((self.ssh / 'config.before-bundle').exists())

    def test_missing_login_is_named_in_the_verdict(self):
        c = pf.login_checks(self.home)[0]
        self.assertFalse(c.ok)
        self.assertEqual(c.kinds, {'server', 'matcher'})
        self.assertIn('key missing', c.line)
        cfgf = write(self.b / 'config.json', json.dumps({'app_repo': str(self.b / 'Shiru'), 'claude_home': str(self.b / 'h')}))
        patches = [mock.patch.object(pf, n, return_value=[]) for n in
                   ('tool_checks', 'repo_checks', 'guards_checks', 'rented_checks', 'home_checks', 'delete_guard_checks',
                    'exact_check_lines', 'carried_checks', 'old_root_checks', 'kit_checks', 'task_checks')]
        patches.append(mock.patch.object(pf.readiness, 'preflight_lines', return_value=[]))
        buf = io.StringIO()
        with contextlib.ExitStack() as st:
            for p in patches:
                st.enter_context(p)
            st.enter_context(contextlib.redirect_stdout(buf))
            code = pf.main(['--config', str(cfgf), '--quick', '--list', str(self.b / 'none.json'),
                            '--user-home', str(self.home)])
        out = buf.getvalue()
        self.assertEqual(code, 1, out)
        self.assertIn('Server and matcher changes: read-only (no change can be checked), missing: server login', out)
        self.assertIn("Matcher versions (the server's full check of one): cannot run: the server login is missing", out)

    def test_the_set_up_takes_the_home_from_the_variable(self):
        with mock.patch.dict(os.environ, {'SHIRU_USER_HOME': str(self.home)}):
            self.assertEqual(sp.user_home(), self.home)
            self.assertEqual(pf.user_home(), self.home)
        self.assertEqual(sp.user_home(str(self.b)), self.b)


if __name__ == '__main__':
    unittest.main()
