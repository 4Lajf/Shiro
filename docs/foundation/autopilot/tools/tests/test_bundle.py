"""Tests for make_bundle.py and setup_pc.py on small made-up folders (never real data).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests"""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from pathlib import Path

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
import make_bundle as mb  # noqa: E402
import setup_pc as sp  # noqa: E402

KEY_TEXT = 'SECRET-VALUE-never-printed-1234567890'


def write(p: Path, text='x', size=None):
    p.parent.mkdir(parents=True, exist_ok=True)
    if size is not None:
        p.write_bytes(b'a' * size)
    else:
        p.write_text(text, encoding='utf-8')
    return p


def make_junction(link: Path, target: Path) -> bool:
    if os.name == 'nt':
        r = subprocess.run(f'mklink /J "{link}" "{target}"', shell=True, capture_output=True)
        return r.returncode == 0
    try:
        os.symlink(target, link, target_is_directory=True)
        return True
    except OSError:
        return False


class Tree:
    """A made-up source PC: app, server, guards, claude home."""

    def __init__(self, base: Path):
        self.base = base
        self.app = base / 'Projekty' / 'Shiru'
        self.server = base / 'Projekty' / 'anime-release-index'
        self.guards = base / 'Projekty' / 'shiru-guards'
        self.home = base / 'home' / '.claude'
        self.memory = self.home / 'projects' / 'X--Shiru' / 'memory'
        write(self.app / '.local' / 'notes' / 'a.md', 'note naming D:/Projekty/Shiru twice: D:/Projekty')
        write(self.app / '.local' / 'notes' / 'node_modules' / 'pkg' / 'index.js', 'module')
        write(self.app / '.local' / 'notes' / '.git' / 'HEAD', 'ref')
        write(self.app / '.local' / 'notes' / 'big.bin', size=3000)
        write(self.app / '.local' / 'notes' / 'key-9', KEY_TEXT)
        write(self.app / '.local' / 'notes' / '0f9c53ee-ebf9-49e9-ba70-d5bc28dff83d.jsonl', '{"chat": 1}')
        write(self.app / '.local' / 'notes' / 'runs' / 'old.log', 'old')
        write(self.app / '.local' / 'notes' / 'dist' / 'app.js', 'built')
        write(self.server / '.local' / 'daytona' / 'key-1', KEY_TEXT)
        write(self.server / '.local' / 'daytona' / 'relay-token', KEY_TEXT)
        write(self.server / '.local' / 'daytona' / 'venv' / 'pyvenv.cfg', 'home = x')
        write(self.guards / 'run-guards.mjs', '// runner')
        write(self.guards / 'runs' / 'r.log', 'old run')
        write(self.home / 'CLAUDE.md', 'rules; see C:/fake/home/.claude/scripts/open_items.py')
        write(self.home / 'hooks' / 'bash_guard.py', 'print(1)')
        write(self.home / 'hooks' / 'retired' / 'old.py', 'old')
        write(self.home / 'settings.json', json.dumps({'env': {'PYTHONUTF8': '1', 'ANTHROPIC_AUTH_TOKEN': KEY_TEXT},
                                                        'hooks': {'PreToolUse': [{'matcher': 'Bash'}]},
                                                        'enabledPlugins': {'x': True}}))
        write(self.memory / 'MEMORY.md', 'old memory index')
        self.include = base / 'include.json'
        self.include.write_text(json.dumps({'entries': [
            {'from': '{app}/.local/notes', 'to': 'repos-local/Shiru/.local/notes', 'why': 'notes', 'optional': False,
             'group': 'base', 'exclude': ['runs/**'], 'max_file_mb': 0.002},
            {'from': '{app}/.local/absent', 'to': 'repos-local/Shiru/.local/absent', 'why': 'absent', 'optional': True},
            {'from': '{guards}', 'to': 'guards', 'why': 'guards', 'exclude': ['runs/**']},
            {'from': '{home}/CLAUDE.md', 'to': 'claude-home/CLAUDE.md', 'why': 'rules'},
            {'from': '{home}/hooks', 'to': 'claude-home/hooks', 'why': 'hook', 'exclude': ['retired/**']},
            {'from': '{memory}', 'to': 'claude-home/memory-archive/{memory_name}', 'why': 'archive'},
            {'from': '{server}/.local/daytona', 'to': 'keys/anime-release-index/.local/daytona', 'why': 'keys',
             'group': 'keys', 'include': ['key-*', 'relay-token']},
        ]}), encoding='utf-8')

    def args(self, *extra):
        return ['--include', str(self.include), '--app', str(self.app), '--server', str(self.server),
                '--guards', str(self.guards), '--home', str(self.home), '--memory', str(self.memory), *extra]


def call(fn, argv):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = fn(argv)
    return code, buf.getvalue()


class GlobTests(unittest.TestCase):
    def test_patterns(self):
        self.assertTrue(mb.glob_match('a.md', '*.md'))
        self.assertFalse(mb.glob_match('x/a.md', '*.md'))
        self.assertTrue(mb.glob_match('x/y/a.md', '**/*.md'))
        self.assertTrue(mb.glob_match('a.md', '**/*.md'))
        self.assertTrue(mb.glob_match('runs/x/y.log', 'runs/**'))

    def test_keylike(self):
        for name in ('key-1', 'amenzb.key', 'relay-token', 'credentials-dc.json', '.env', '.env.local', 'animeschedule-token.txt'):
            self.assertTrue(mb.looks_like_key(name), name)
        for name in ('.env.example', 'animeschedule-token-owner-yes.md', 'keyboard.md', 'MEMORY.md'):
            self.assertFalse(mb.looks_like_key(name), name)

    @unittest.skipUnless(os.name == 'nt', 'Windows paths')
    def test_memory_slug(self):
        self.assertEqual(mb.memory_slug(Path('D:/Projekty/Shiru')), 'D--Projekty-Shiru')


class BundleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.t = Tree(Path(self.tmp.name))

    def tearDown(self):
        # unlink links first so the clean-up never walks into a target
        for p in Path(self.tmp.name).rglob('*'):
            if mb.is_link(p):
                try:
                    os.rmdir(p) if p.is_dir() else p.unlink()
                except OSError:
                    pass
        self.tmp.cleanup()

    def test_dry_run_lists_sizes_and_skips(self):
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertIn('Total:', out)
        self.assertIn('repos-local/Shiru/.local/notes', out)
        self.assertIn('installed packages', out)            # node_modules
        self.assertIn('git history', out)                   # .git
        self.assertIn('over the 0.002 MB limit', out)       # big.bin
        self.assertIn('looks like a key', out)              # key-9 outside the keys group
        self.assertIn('chat transcript', out)
        self.assertIn('left out by the list', out)          # runs/
        self.assertIn('build output', out)                  # dist/
        self.assertIn('not packed:', out)                   # the optional absent entry
        self.assertIn('Keys: not packed', out)
        self.assertNotIn(KEY_TEXT, out)
        self.assertFalse(any(Path(self.tmp.name).glob('*.zip')))

    def test_required_missing_is_exit_1(self):
        spec = json.loads(self.t.include.read_text(encoding='utf-8'))
        spec['entries'][1]['optional'] = False
        self.t.include.write_text(json.dumps(spec), encoding='utf-8')
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertEqual(code, 1)
        self.assertIn('PROBLEM', out)

    def test_zip_contents_without_keys(self):
        z = Path(self.tmp.name) / 'b.zip'
        code, out = call(mb.main, ['--out', str(z), '--store-over-mb', '0.000001', *self.t.args()])
        self.assertEqual(code, 0, out)
        with zipfile.ZipFile(z) as zf:
            names = set(zf.namelist())
            man = json.loads(zf.read('MANIFEST.json'))
            self.assertIn('README-FIRST.txt', names)
            self.assertIn('kit/setup_pc.py', names)
            self.assertIsNone(mb.dest_for('kit/setup_pc.py', mb.resolve_paths({})))
            self.assertIn('repos-local/Shiru/.local/notes/a.md', names)
            self.assertIn('claude-home/memory-archive/X--Shiru/MEMORY.md', names)
            self.assertIn('claude-home/CLAUDE.md', names)
            self.assertIn('claude-home/hooks/bash_guard.py', names)
            self.assertFalse(any('retired' in n for n in names))
            self.assertFalse(any('node_modules' in n or '/.git/' in n or n.endswith('.jsonl') for n in names))
            self.assertFalse(any(n.startswith('keys/') for n in names))
            self.assertFalse(any('runs/' in n for n in names))
            hooks = json.loads(zf.read('claude-home/settings.hooks.json'))
            self.assertEqual(set(hooks), {'hooks', 'env'})
            self.assertEqual(hooks['env'], {'PYTHONUTF8': '1'})
            for n in names:
                self.assertNotIn(KEY_TEXT, zf.read(n).decode('utf-8', errors='replace'), n)
            info = zf.getinfo('repos-local/Shiru/.local/notes/a.md')
            self.assertEqual(info.compress_type, zipfile.ZIP_STORED)   # over the (tiny) store limit
            by = {f['path']: f for f in man['files']}
            self.assertEqual(by['repos-local/Shiru/.local/notes/a.md']['sha256'],
                             mb.sha256_file(self.t.app / '.local' / 'notes' / 'a.md'))
            self.assertFalse(man['with_keys'])
            root = mb.posix(self.t.app.parent)
            self.assertGreaterEqual(man['hardcoded_paths'][root]['occurrences'], 0)

    def test_zip_with_keys_lists_names_only(self):
        z = Path(self.tmp.name) / 'k.zip'
        code, out = call(mb.main, ['--out', str(z), '--with-keys', *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertIn('keys/anime-release-index/.local/daytona/key-1', out)
        self.assertNotIn(KEY_TEXT, out)
        with zipfile.ZipFile(z) as zf:
            self.assertIn('keys/anime-release-index/.local/daytona/relay-token', zf.namelist())
            self.assertNotIn('keys/anime-release-index/.local/daytona/venv/pyvenv.cfg', zf.namelist())

    def test_refuses_existing_zip_and_bad_usage(self):
        z = Path(self.tmp.name) / 'e.zip'
        z.write_bytes(b'old')
        code, out = call(mb.main, ['--out', str(z), *self.t.args()])
        self.assertEqual(code, 3)
        self.assertEqual(z.read_bytes(), b'old')
        with contextlib.redirect_stderr(io.StringIO()):
            code, _ = call(mb.main, ['--nonsense'])
        self.assertEqual(code, 3)

    def test_links_are_listed_never_followed(self):
        outside = Path(self.tmp.name) / 'outside'
        write(outside / 'secret-data.txt', 'must not be packed')
        if not make_junction(self.t.app / '.local' / 'notes' / 'jlink', outside):
            self.skipTest('this PC cannot make a junction or link')
        z = Path(self.tmp.name) / 'l.zip'
        code, out = call(mb.main, ['--out', str(z), *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertIn('skipped link', out)
        with zipfile.ZipFile(z) as zf:
            self.assertFalse(any('secret-data' in n or 'jlink' in n for n in zf.namelist()))
            man = json.loads(zf.read('MANIFEST.json'))
            self.assertTrue(any(p.endswith('jlink') for p in man['links_skipped']))


class SetupTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.t = Tree(self.base / 'src')
        self.zip = self.base / 'b.zip'
        code, out = call(mb.main, ['--out', str(self.zip), '--with-keys', *self.t.args()])
        assert code == 0, out
        self.zf = zipfile.ZipFile(self.zip)
        self.man = json.loads(self.zf.read('MANIFEST.json'))
        self.man['source']['claude_home'] = 'C:/fake/home/.claude'
        root = self.base / 'dst'
        self.paths = mb.resolve_paths({}, {'app': str(root / 'Shiru'), 'server': str(root / 'anime-release-index'),
                                           'guards': str(root / 'shiru-guards'), 'home': str(self.base / 'newhome')})

    def tearDown(self):
        self.zf.close()
        self.tmp.cleanup()

    def test_unpack_places_files_memory_archive_only(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rec, problems = sp.unpack(self.zf, self.man, self.paths)
        out = buf.getvalue()
        self.assertEqual(problems, [])
        home = Path(self.paths['home'])
        self.assertTrue((home / 'memory-archive' / 'X--Shiru' / 'MEMORY.md').is_file())
        self.assertFalse((home / 'projects').exists())          # never installed as live memory
        self.assertTrue((Path(self.paths['app']) / '.local' / 'notes' / 'a.md').is_file())
        self.assertTrue((Path(self.paths['server']) / '.local' / 'daytona' / 'key-1').is_file())
        self.assertIn('key file placed: key-1', out)
        self.assertNotIn(KEY_TEXT, out)
        # the old home folder named in CLAUDE.md is replaced by the new one
        text = (home / 'CLAUDE.md').read_text(encoding='utf-8')
        self.assertIn(mb.posix(home) + '/scripts/open_items.py', text)
        self.assertIn('claude-home/CLAUDE.md', rec)

    def test_newer_file_is_kept_and_packed_one_goes_beside(self):
        home = Path(self.paths['home'])
        write(home / 'CLAUDE.md', 'my newer rules')
        future = time.time() + 3600
        os.utime(home / 'CLAUDE.md', (future, future))
        with contextlib.redirect_stdout(io.StringIO()) as buf:
            sp.unpack(self.zf, self.man, self.paths)
        self.assertEqual((home / 'CLAUDE.md').read_text(encoding='utf-8'), 'my newer rules')
        self.assertTrue((home / 'CLAUDE.md.from-bundle').is_file())
        self.assertIn('kept the newer', buf.getvalue())

    def test_older_different_file_is_replaced_with_a_backup(self):
        home = Path(self.paths['home'])
        write(home / 'hooks' / 'bash_guard.py', 'old guard')
        os.utime(home / 'hooks' / 'bash_guard.py', (1000000000, 1000000000))
        with contextlib.redirect_stdout(io.StringIO()):
            sp.unpack(self.zf, self.man, self.paths)
        self.assertEqual((home / 'hooks' / 'bash_guard.py').read_text(encoding='utf-8'), 'print(1)')
        self.assertEqual((home / 'hooks' / 'bash_guard.py.before-bundle').read_text(encoding='utf-8'), 'old guard')

    def test_settings_hooks_never_overwrite_existing_hooks(self):
        home = Path(self.paths['home'])
        with contextlib.redirect_stdout(io.StringIO()):
            sp.install_settings_hooks(self.zf, self.man, home)
        st = json.loads((home / 'settings.json').read_text(encoding='utf-8'))
        self.assertIn('hooks', st)
        self.assertNotIn('ANTHROPIC_AUTH_TOKEN', json.dumps(st))
        write(home / 'settings.json', json.dumps({'hooks': {'Stop': []}, 'model': 'x'}))
        with contextlib.redirect_stdout(io.StringIO()):
            sp.install_settings_hooks(self.zf, self.man, home)
        self.assertEqual(json.loads((home / 'settings.json').read_text(encoding='utf-8'))['hooks'], {'Stop': []})
        self.assertTrue((home / 'settings.hooks.from-bundle.json').is_file())

    def test_drive_plan(self):
        needed, cmds, _ = sp.drive_plan(Path('D:/Projekty'))
        self.assertFalse(needed)
        needed, cmds, _ = sp.drive_plan(Path('E:/work/Projekty'), d_exists=False)
        self.assertEqual(cmds, ['subst D: "E:\\work"' if os.name == 'nt' else 'subst D: "E:/work"'])
        needed, cmds, _ = sp.drive_plan(Path('E:/code'), d_exists=True, projekty_exists=False)
        self.assertEqual(len(cmds), 1)
        self.assertTrue(cmds[0].startswith('cmd /c mklink /J "D:\\Projekty"'))
        needed, cmds, why = sp.drive_plan(Path('E:/code'), d_exists=True, projekty_exists=True)
        self.assertEqual(cmds, [])
        self.assertIn('already exists', why)
        needed, cmds, _ = sp.drive_plan(Path('E:/code'), d_exists=False)
        self.assertEqual(len(cmds), 2)

    def test_check_only_changes_nothing(self):
        root = self.base / 'fresh'
        before = sorted(p for p in self.base.rglob('*'))
        code, out = call(sp.main, ['--check-only', '--zip', str(self.zip), '--root', str(root)])
        self.assertIn(code, (0, 1))
        self.assertIn('Nothing was changed', out)
        self.assertIn('About D:/Projekty', out)
        self.assertEqual(before, sorted(p for p in self.base.rglob('*')))
        self.assertFalse(root.exists())

    def test_real_run_needs_zip_and_root(self):
        code, out = call(sp.main, [])
        self.assertIn(code, (1, 3))


if __name__ == '__main__':
    unittest.main()
