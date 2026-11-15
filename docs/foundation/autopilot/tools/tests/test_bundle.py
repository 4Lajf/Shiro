"""Tests for make_bundle.py, setup_pc.py and bundle-include.json, on small made-up folders (never real data).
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
HANDBOOK_TEXT = '# Global instructions (install as ~/.claude/CLAUDE.md)\nthe handbook rules\n'
OLD_RULES_TEXT = 'old global rules; see C:/fake/home/.claude/scripts/open_items.py'
NF = [{'page': 'app:x.md', 'find': 'x'}]


def write(p: Path, text='x', size=None):
    p.parent.mkdir(parents=True, exist_ok=True)
    if size is not None:
        p.write_bytes(b'a' * size)
    else:
        p.write_text(text, encoding='utf-8', newline='\n')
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
        write(self.app.joinpath(*sp.HANDBOOK_RULES), HANDBOOK_TEXT)
        notes = self.app / '.local' / 'notes'
        write(notes / 'a.md', 'note naming D:/Projekty/Shiru twice: D:/Projekty')
        write(notes / 'node_modules' / 'pkg' / 'index.js', 'module')
        write(notes / '.git' / 'HEAD', 'ref')
        write(notes / 'big.bin', size=3000)
        write(notes / 'key-9', KEY_TEXT)
        write(notes / '0f9c53ee-ebf9-49e9-ba70-d5bc28dff83d.jsonl', '{"chat": 1}')
        write(notes / 'runs' / 'old.log', 'old')
        write(notes / 'dist' / 'app.js', 'built')
        write(notes / 'old-server-copy' / 'CLAUDE.md', 'old server rules')
        write(notes / 'old-server-copy' / 'AGENTS.md', 'old agent rules')
        write(notes / 'old-server-copy' / '.claude' / 'settings.json', '{}')
        write(self.app / '.local' / 'loose-note.md', 'an old loose note')
        write(self.server / '.local' / 'daytona' / 'key-1', KEY_TEXT)
        write(self.server / '.local' / 'daytona' / 'relay-token', KEY_TEXT)
        write(self.server / '.local' / 'daytona' / 'venv' / 'pyvenv.cfg', 'home = x')
        write(self.guards / 'run-guards.mjs', '// runner')
        write(self.guards / 'runs' / 'r.log', 'old run')
        write(self.home / 'CLAUDE.md', OLD_RULES_TEXT)
        write(self.home / 'hooks' / 'bash_guard.py', 'print(1)')
        write(self.home / 'hooks' / 'retired' / 'old.py', 'old')
        write(self.home / 'scheduled-tasks' / 'task' / 'SKILL.md', 'old task')
        write(self.home / 'plugins' / 'p.json', '{}')
        write(self.home / '.credentials.json', KEY_TEXT)
        write(self.home / 'scripts' / 'open_items.py', 'print(2)')
        write(self.home / 'settings.json', json.dumps({'env': {'PYTHONUTF8': '1', 'ANTHROPIC_AUTH_TOKEN': KEY_TEXT},
                                                        'hooks': {'PreToolUse': [{'matcher': 'Bash', 'hooks': [
                                                            {'type': 'command', 'command':
                                                             'python -I "C:/fake/home/.claude/hooks/bash_guard.py"'}]}]},
                                                        'enabledPlugins': {'x': True}}))
        write(self.memory / 'MEMORY.md', 'old memory index')
        self.include = base / 'include.json'
        self.include.write_text(json.dumps({'entries': [
            {'from': '{app}/docs/foundation/handbook/claude-home/CLAUDE.md', 'to': 'claude-home/CLAUDE.md', 'why': 'rules',
             'rules_file': True, 'needed_for': NF},
            {'from': '{app}/.local/notes', 'to': 'repos-local/Shiru/.local/notes', 'why': 'notes', 'optional': False,
             'group': 'base', 'exclude': ['runs/**'], 'max_file_mb': 0.002, 'needed_for': NF},
            {'from': '{app}/.local/absent', 'to': 'repos-local/Shiru/.local/absent', 'why': 'absent', 'optional': True,
             'needed_for': NF},
            {'from': '{guards}', 'to': 'guards', 'why': 'guards', 'exclude': ['runs/**'], 'needed_for': NF},
            {'from': '{home}/hooks', 'to': 'claude-home/hooks', 'why': 'hook', 'needed_for': NF},
            {'from': '{home}/CLAUDE.md', 'to': 'old-pc-archive/claude-home/old-global-rules.md', 'why': 'history',
             'group': 'history', 'rules_file': True, 'needed_for': NF},
            {'from': '{home}/scripts/open_items.py', 'to': 'old-pc-archive/claude-home/scripts/open_items.py',
             'why': 'history', 'group': 'history', 'needed_for': NF},
            {'from': '{memory}', 'to': 'old-pc-archive/memory/{memory_name}', 'why': 'history', 'group': 'history',
             'needed_for': NF},
            {'from': '{app}/.local', 'to': 'old-pc-archive/Shiru-local', 'why': 'history', 'group': 'history',
             'include': ['*.md'], 'needed_for': NF},
            {'from': '{server}/.local/daytona', 'to': 'keys/anime-release-index/.local/daytona', 'why': 'keys',
             'group': 'keys', 'allow': ['key'], 'include': ['key-*', 'relay-token'], 'needed_for': NF},
        ]}), encoding='utf-8')

    def args(self, *extra):
        return ['--include', str(self.include), '--app', str(self.app), '--server', str(self.server),
                '--guards', str(self.guards), '--home', str(self.home), '--memory', str(self.memory), *extra]


def call(fn, argv):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = fn(argv)
    return code, buf.getvalue()


def unlink_links(root: Path):
    for p in root.rglob('*'):
        if mb.is_link(p):
            try:
                os.rmdir(p) if p.is_dir() else p.unlink()
            except OSError:
                pass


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


class IncludeListTests(unittest.TestCase):
    """The real bundle-include.json: every entry names who uses it, and that page or script exists and says so."""

    def setUp(self):
        self.spec = json.loads(mb.INCLUDE_FILE.read_text(encoding='utf-8'))
        self.paths = mb.resolve_paths(mb.load_config())

    def test_every_entry_names_an_existing_user(self):
        bad = []
        for e in self.spec['entries']:
            nf = e.get('needed_for')
            if not nf or not isinstance(nf, list):
                bad.append(f'{e["from"]}: no needed_for')
                continue
            for ref in nf:
                repo, _, rel = (ref.get('page') or '').partition(':')
                if repo not in ('app', 'server') or not rel or not ref.get('find'):
                    bad.append(f'{e["from"]}: needed_for entry {ref} is not app:<path>/server:<path> with find')
                    continue
                base = mb.APP_ROOT if repo == 'app' else self.paths['server']
                page = Path(base) / rel
                if repo == 'server' and not Path(base).is_dir():
                    self.skipTest('the server repo is not on this PC')
                if not page.is_file():
                    bad.append(f'{e["from"]}: {ref["page"]} does not exist')
                elif ref['find'] not in page.read_text(encoding='utf-8', errors='replace'):
                    bad.append(f'{e["from"]}: {ref["page"]} does not hold "{ref["find"]}"')
        self.assertEqual(bad, [])

    def test_only_the_handbook_rules_go_to_the_live_global_file(self):
        live = [e for e in self.spec['entries'] if e['to'] == 'claude-home/CLAUDE.md']
        self.assertEqual(len(live), 1)
        self.assertEqual(live[0]['from'], '{app}/docs/foundation/handbook/claude-home/CLAUDE.md')
        for e in self.spec['entries']:
            if e['from'].startswith('{home}/CLAUDE.md'):
                self.assertTrue(e['to'].startswith('old-pc-archive/'), e)
                self.assertEqual(e.get('group'), 'history', e)

    def test_old_tools_and_notes_are_history_only(self):
        for e in self.spec['entries']:
            src = e['from']
            old = (src in ('{memory}', '{home}/open-items.md', '{home}/scripts/open_items.py', '{home}/scripts')
                   or 'behavior-bench' in src or 'rec-ledger' in src or src == '{app}/.local'
                   or 'audit' in src.split('/')[-1] and '/tools' not in src and src != '{app}/.local/coordinator-audit-2026-11-13'
                   or 'foundation-choices' in src)
            audit_cited = (e.get('group') == 'registry-data' and src.startswith('{app}/.local/')
                           and any(r['page'] == 'app:docs/foundation/04-open-work.md' for r in e['needed_for']))
            # the old open list may also travel frozen, read-only, to its own folder beside the app's notes (13 Nov evening:
            # open work and weekend tasks cite its lines by number); never to a place a chat loads or writes
            frozen_ref = (src == '{home}/open-items.md' and e.get('reference_only') is True and e.get('group') == 'base'
                          and e['to'].startswith('repos-local/Shiru/.local/old-open-list/'))
            if old and not audit_cited and not frozen_ref:   # an audit open work cites travels in place with the registry data
                self.assertEqual(e.get('group'), 'history', src)
                self.assertTrue(e['to'].startswith('old-pc-archive/'), src)
            if e.get('group') == 'history':
                self.assertTrue(e['to'].startswith('old-pc-archive/'), src)
            if e['to'].startswith('claude-home/'):
                self.assertNotIn('memory', e['to'])
                self.assertFalse(any(x in src for x in ('open_items', 'open-items', 'behavior-bench', 'rec-ledger', 'retired',
                                                        'scheduled-tasks')), src)


class BundleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.t = Tree(Path(self.tmp.name))

    def tearDown(self):
        unlink_links(Path(self.tmp.name))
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
        self.assertIn('(history)', out)                     # history parts named as left out
        self.assertNotIn(KEY_TEXT, out)
        self.assertFalse(any(Path(self.tmp.name).glob('*.zip')))

    def test_required_missing_is_exit_1(self):
        spec = json.loads(self.t.include.read_text(encoding='utf-8'))
        spec['entries'][2]['optional'] = False
        self.t.include.write_text(json.dumps(spec), encoding='utf-8')
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertEqual(code, 1)
        self.assertIn('PROBLEM', out)

    def test_entry_without_needed_for_is_refused(self):
        spec = json.loads(self.t.include.read_text(encoding='utf-8'))
        del spec['entries'][1]['needed_for']
        self.t.include.write_text(json.dumps(spec), encoding='utf-8')
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertEqual(code, 3)
        self.assertIn('needed_for', out)

    def test_zip_contents_default(self):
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
            self.assertEqual(zf.read('claude-home/CLAUDE.md').decode('utf-8'), HANDBOOK_TEXT)
            self.assertIn('claude-home/hooks/bash_guard.py', names)
            self.assertFalse(any('retired' in n for n in names))
            self.assertFalse(any(n.startswith('old-pc-archive/') for n in names))     # history only with --with-history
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

    def test_no_rules_file_from_a_packed_folder(self):
        z = Path(self.tmp.name) / 'r.zip'
        code, out = call(mb.main, ['--out', str(z), '--with-history', '--with-keys', *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertIn('a rules file a chat would load', out)
        with zipfile.ZipFile(z) as zf:
            loaded = [n for n in zf.namelist() if n.rsplit('/', 1)[-1].lower() in mb.RULES_NAMES]
            self.assertEqual(loaded, ['claude-home/CLAUDE.md'])
            self.assertFalse(any('/.claude/' in n for n in zf.namelist()))

    def test_history_goes_to_old_pc_archive_only(self):
        z = Path(self.tmp.name) / 'h.zip'
        code, out = call(mb.main, ['--out', str(z), '--with-history', *self.t.args()])
        self.assertEqual(code, 0, out)
        with zipfile.ZipFile(z) as zf:
            names = set(zf.namelist())
            self.assertEqual(zf.read('old-pc-archive/claude-home/old-global-rules.md').decode('utf-8'), OLD_RULES_TEXT)
            self.assertIn('old-pc-archive/memory/X--Shiru/MEMORY.md', names)
            self.assertIn('old-pc-archive/claude-home/scripts/open_items.py', names)
            self.assertIn('old-pc-archive/Shiru-local/loose-note.md', names)
            self.assertFalse(any(n.startswith('repos-local/') and n.endswith('loose-note.md') for n in names))
            self.assertFalse(any(n.startswith('claude-home/') and ('memory' in n or 'open_items' in n) for n in names))

    def test_old_pc_account_state_never_packed(self):
        spec = json.loads(self.t.include.read_text(encoding='utf-8'))
        spec['entries'].append({'from': '{home}', 'to': 'claude-home/everything', 'why': 'test', 'needed_for': NF})
        self.t.include.write_text(json.dumps(spec), encoding='utf-8')
        z = Path(self.tmp.name) / 's.zip'
        code, out = call(mb.main, ['--out', str(z), *self.t.args()])
        self.assertEqual(code, 0, out)
        with zipfile.ZipFile(z) as zf:
            names = zf.namelist()
            for bad in ('scheduled-tasks', 'retired', 'plugins', '.credentials.json', 'everything/settings.json'):
                self.assertFalse(any(bad in n for n in names), bad)
            for n in names:
                self.assertNotIn(KEY_TEXT, zf.read(n).decode('utf-8', errors='replace'), n)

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
        code, out = call(mb.main, ['--out', str(self.zip), '--with-keys', '--with-history', *self.t.args()])
        assert code == 0, out
        self.zf = zipfile.ZipFile(self.zip)
        self.man = json.loads(self.zf.read('MANIFEST.json'))
        self.man['source']['claude_home'] = 'C:/fake/home/.claude'
        root = self.base / 'dst'
        self.paths = mb.resolve_paths({}, {'app': str(root / 'Shiru'), 'server': str(root / 'anime-release-index'),
                                           'guards': str(root / 'shiru-guards'), 'home': str(self.base / 'newhome')})
        # the cloned app repo on the new PC holds the handbook's rules
        self.handbook = write(Path(self.paths['app']).joinpath(*sp.HANDBOOK_RULES), HANDBOOK_TEXT)

    def tearDown(self):
        self.zf.close()
        self.tmp.cleanup()

    def unpack(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            rec, problems = sp.unpack(self.zf, self.man, self.paths)
        return rec, problems, buf.getvalue()

    def assert_global_is_handbook(self):
        installed = Path(self.paths['home']) / 'CLAUDE.md'
        self.assertEqual(installed.read_bytes(), self.handbook.read_bytes())

    def test_installed_global_rules_are_the_handbook_byte_for_byte(self):
        rec, problems, out = self.unpack()
        self.assertEqual(problems, [])
        self.assert_global_is_handbook()

    def test_a_newer_old_global_file_is_still_replaced(self):
        home = Path(self.paths['home'])
        write(home / 'CLAUDE.md', OLD_RULES_TEXT)
        future = time.time() + 3600
        os.utime(home / 'CLAUDE.md', (future, future))
        self.unpack()
        self.assert_global_is_handbook()
        self.assertEqual((home / 'CLAUDE.md.before-bundle').read_text(encoding='utf-8'), OLD_RULES_TEXT)
        self.assertFalse((home / 'CLAUDE.md.from-bundle').exists())

    def test_handbook_from_the_zip_when_the_repo_is_not_cloned(self):
        self.handbook.unlink()
        self.unpack()
        self.assertEqual((Path(self.paths['home']) / 'CLAUDE.md').read_text(encoding='utf-8'), HANDBOOK_TEXT)

    def test_history_lands_beside_the_repos_never_where_chats_load(self):
        rec, problems, out = self.unpack()
        home, archive = Path(self.paths['home']), Path(self.paths['archive'])
        self.assertTrue((archive / 'memory' / 'X--Shiru' / 'MEMORY.md').is_file())
        self.assertTrue((archive / 'claude-home' / 'old-global-rules.md').is_file())
        self.assertTrue((archive / 'Shiru-local' / 'loose-note.md').is_file())
        self.assertFalse((home / 'projects').exists())          # never live memory
        self.assertFalse((home / 'scripts').exists())           # open_items.py not a live tool
        self.assertFalse((Path(self.paths['app']) / '.local' / 'loose-note.md').exists())
        for repo in (self.paths['app'], self.paths['server']):
            self.assertNotIn(Path(repo).resolve(), archive.resolve().parents)
        for p in self.base.rglob('*'):
            if p.name.lower() in mb.RULES_NAMES and p.is_file():
                self.assertTrue(p == home / 'CLAUDE.md' or p == self.handbook or str(p).startswith(str(self.base / 'src')), p)

    def test_unpack_places_files_and_keys_quietly(self):
        rec, problems, out = self.unpack()
        self.assertEqual(problems, [])
        self.assertTrue((Path(self.paths['app']) / '.local' / 'notes' / 'a.md').is_file())
        self.assertTrue((Path(self.paths['server']) / '.local' / 'daytona' / 'key-1').is_file())
        self.assertIn('key file placed: key-1', out)
        self.assertNotIn(KEY_TEXT, out)
        self.assertIn('claude-home/CLAUDE.md', rec)

    def test_newer_file_is_kept_and_packed_one_goes_beside(self):
        home = Path(self.paths['home'])
        write(home / 'hooks' / 'bash_guard.py', 'my newer guard')
        future = time.time() + 3600
        os.utime(home / 'hooks' / 'bash_guard.py', (future, future))
        rec, problems, out = self.unpack()
        self.assertEqual((home / 'hooks' / 'bash_guard.py').read_text(encoding='utf-8'), 'my newer guard')
        self.assertTrue((home / 'hooks' / 'bash_guard.py.from-bundle').is_file())
        # one line per packed folder on the screen (since 13 Nov: the per-file lines filled 93,000 lines of the log)
        self.assertIn("1 kept because this PC's file was newer", out)
        self.assertNotIn('kept the newer', out)

    def test_older_different_file_is_replaced_with_a_backup(self):
        home = Path(self.paths['home'])
        write(home / 'hooks' / 'bash_guard.py', 'old guard')
        os.utime(home / 'hooks' / 'bash_guard.py', (1000000000, 1000000000))
        self.unpack()
        self.assertEqual((home / 'hooks' / 'bash_guard.py').read_text(encoding='utf-8'), 'print(1)')
        self.assertEqual((home / 'hooks' / 'bash_guard.py.before-bundle').read_text(encoding='utf-8'), 'old guard')

    def test_settings_hooks_never_overwrite_existing_hooks(self):
        home = Path(self.paths['home'])
        with contextlib.redirect_stdout(io.StringIO()):
            sp.install_settings_hooks(self.zf, self.man, home)
        st = json.loads((home / 'settings.json').read_text(encoding='utf-8'))
        self.assertIn('hooks', st)
        self.assertNotIn('ANTHROPIC_AUTH_TOKEN', json.dumps(st))
        guard = [h['command'] for g in st['hooks']['PreToolUse'] for h in g['hooks']]
        self.assertEqual(guard, [f'python -I "{mb.posix(home)}/hooks/bash_guard.py"'])   # old home rewritten
        write(home / 'settings.json', json.dumps({'hooks': {'Stop': [{'hooks': [{'command': 'x.py'}]}]}, 'model': 'x'}))
        for _ in range(2):                                     # merged, kept, and not added twice
            with contextlib.redirect_stdout(io.StringIO()):
                sp.install_settings_hooks(self.zf, self.man, home)
        st = json.loads((home / 'settings.json').read_text(encoding='utf-8'))
        self.assertEqual(st['hooks']['Stop'], [{'hooks': [{'command': 'x.py'}]}])
        self.assertEqual(st['model'], 'x')
        self.assertEqual(sum('bash_guard.py' in h['command'] for g in st['hooks']['PreToolUse'] for h in g['hooks']), 1)

    def test_drive_plan(self):
        # made-up facts only: nothing here looks at or changes this PC's real D:/Projekty
        plan = sp.plan_old_root(Path('D:/Projekty'), facts=(True, 'other', 'x'))
        self.assertEqual(plan['mode'], 'itself')
        plan = sp.plan_old_root(Path('E:/work/Projekty'), facts=(False, 'absent', ''))
        self.assertEqual([s[0] for s in plan['steps']], ['subst', 'startup'])
        self.assertEqual(sp.step_text(plan['steps'][0]), 'subst D: "E:\\work"' if os.name == 'nt' else 'subst D: "E:/work"')
        plan = sp.plan_old_root(Path('E:/code'), facts=(True, 'absent', ''))
        self.assertEqual(len(plan['steps']), 1)
        self.assertTrue(sp.step_text(plan['steps'][0]).startswith('cmd /c mklink /J "D:\\Projekty"'))
        plan = sp.plan_old_root(Path('E:/code'), facts=(True, 'other', '3 entries, the first: a, b, c'))
        self.assertEqual((plan['mode'], plan['steps']), ('stop', []))
        self.assertIn('already a folder that holds other things (3 entries, the first: a, b, c)', plan['why'])
        plan = sp.plan_old_root(Path('E:/code'), facts=(False, 'absent', ''))
        self.assertEqual([s[0] for s in plan['steps']], ['mkdir', 'junction', 'subst', 'startup'])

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


DG_OLD = {'hooks': {'PreToolUse': [{'matcher': 'Bash|PowerShell', 'hooks': [{
    'type': 'command', 'command': 'python -I "D:/Projekty/Shiru/docs/foundation/autopilot/tools/hooks/pre_delete_guard.py"',
    'timeout': 60}]}]}}


class WiringTests(unittest.TestCase):
    """The delete guard's hook, the scheduled tasks and the restart command, on made-up folders; schtasks is faked."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.app = self.base / 'E' / 'work' / 'Shiru'
        self.home = self.base / 'home'
        write(self.app.joinpath(*sp.DELETE_GUARD_SETTINGS), json.dumps(DG_OLD, indent=2))
        self.paths = {'app': self.app, 'home': self.home}

    def tearDown(self):
        self.tmp.cleanup()

    def settings(self):
        return json.loads((self.home / 'settings.json').read_text(encoding='utf-8'))

    def delete_guard_commands(self):
        return [h['command'] for g in self.settings()['hooks'].get('PreToolUse', []) for h in g['hooks']
                if 'pre_delete_guard.py' in h['command']]

    def test_delete_guard_wired_with_this_pcs_path_once_and_others_kept(self):
        write(self.home / 'settings.json', json.dumps({'model': 'x', 'hooks': {'PreToolUse': [
            {'matcher': 'Bash', 'hooks': [{'type': 'command', 'command': 'python -I "C:/u/.claude/hooks/bash_guard.py"'}]}],
            'Stop': [{'hooks': [{'type': 'command', 'command': 'python other.py'}]}]}}))
        with contextlib.redirect_stdout(io.StringIO()):
            sp.install_settings_hooks(None, {}, self.home, self.app)
        cmds = self.delete_guard_commands()
        self.assertEqual(len(cmds), 1)
        self.assertIn(mb.posix(self.app.joinpath(*sp.DELETE_GUARD_SCRIPT)), cmds[0])
        self.assertNotIn('D:/Projekty', cmds[0])
        st = self.settings()
        self.assertEqual(st['model'], 'x')
        self.assertTrue(any('bash_guard.py' in h['command'] for g in st['hooks']['PreToolUse'] for h in g['hooks']))
        self.assertEqual(st['hooks']['Stop'][0]['hooks'][0]['command'], 'python other.py')
        before = (self.home / 'settings.json').read_text(encoding='utf-8')
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            sp.install_settings_hooks(None, {}, self.home, self.app)          # a second run adds nothing
        self.assertEqual((self.home / 'settings.json').read_text(encoding='utf-8'), before)
        self.assertIn('nothing changed', buf.getvalue())

    def test_an_old_pc_path_already_wired_is_pointed_here_not_doubled(self):
        write(self.home / 'settings.json', json.dumps(DG_OLD))
        with contextlib.redirect_stdout(io.StringIO()):
            sp.install_settings_hooks(None, {}, self.home, self.app)
        cmds = self.delete_guard_commands()
        self.assertEqual(len(cmds), 1)
        self.assertIn(mb.posix(self.app), cmds[0])

    def test_schedule_with_a_fake_runner(self):
        calls = []
        specs = sp.task_specs(self.paths, with_watcher=True, python='C:/py/python.exe')
        with contextlib.redirect_stdout(io.StringIO()):
            ok = sp.schedule(specs, runner=lambda cmd: (calls.append(cmd) or (0, '')))
        self.assertTrue(ok)
        self.assertEqual([c[3] for c in calls], [sp.TASK_RESTART, sp.TASK_WATCHER, sp.TASK_ORDERS, sp.TASK_BOXQ,
                                                 sp.TASK_TRAIN])
        for c in calls:
            self.assertEqual(c[:2], ['schtasks', '/Create'])
            self.assertEqual(c[c.index('/MO') + 1], '5' if c[3] in (sp.TASK_ORDERS, sp.TASK_BOXQ, sp.TASK_TRAIN) else '15')
            self.assertNotIn('/RU', c)                       # the current user, no admin rights
        orders_text = Path(specs[2]['wrapper']).read_text(encoding='utf-8')
        self.assertLess(orders_text.index('orders.py" scan >>'), orders_text.index('orders.py" page >>'))
        restart = specs[0]
        text = Path(restart['wrapper']).read_text(encoding='utf-8')
        self.assertIn('restart.py" run >>', text)
        self.assertIn('C:/py/python.exe', text)
        self.assertIn(str(self.app.joinpath(*sp.AUTOPILOT_REL, 'state')), text)
        self.assertIn('watcher.py" once >>', Path(specs[1]['wrapper']).read_text(encoding='utf-8'))
        # the job queue's and the trains' rounds, every 5 minutes, outliving every chat (PLAN-v10 section 0)
        self.assertIn('boxq.py" tick >>', Path(specs[3]['wrapper']).read_text(encoding='utf-8'))
        self.assertIn('train.py" tick >>', Path(specs[4]['wrapper']).read_text(encoding='utf-8'))
        self.assertIn('SHIRU_APP_REPO=', Path(specs[4]['wrapper']).read_text(encoding='utf-8'))

    def test_each_task_starts_on_its_own_minute_so_the_watcher_never_starts_with_the_train(self):
        import datetime as dt
        specs = sp.task_specs(self.paths, python='C:/py/python.exe', now=dt.datetime(2026, 11, 15, 9, 58, 30))
        start = {s['name']: s['create'][s['create'].index('/ST') + 1] for s in specs}
        self.assertEqual(start[sp.TASK_TRAIN], '10:00')
        self.assertEqual(start[sp.TASK_BOXQ], '10:01')
        self.assertEqual(start[sp.TASK_WATCHER], '10:02')
        self.assertEqual(start[sp.TASK_ORDERS], '10:03')
        self.assertEqual(start[sp.TASK_RESTART], '09:59')
        # every 5 or 15 minutes from those starts: the minutes' remainders by 5 never meet
        self.assertEqual(len({int(v[-2:]) % 5 for v in start.values()}), 5)

    def test_default_schedules_the_restart_and_the_watcher(self):
        # the watching is done by a program the scheduler runs, not by a chat (a usage stop ends every chat at once)
        self.assertEqual([s['name'] for s in sp.task_specs(self.paths)],
                         [sp.TASK_RESTART, sp.TASK_WATCHER, sp.TASK_ORDERS, sp.TASK_BOXQ, sp.TASK_TRAIN])
        self.assertEqual([s['name'] for s in sp.task_specs(self.paths, with_watcher=False)],
                         [sp.TASK_RESTART, sp.TASK_ORDERS, sp.TASK_BOXQ, sp.TASK_TRAIN])

    def test_print_only_runs_nothing(self):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            sp.print_schedule(sp.task_specs(self.paths, with_watcher=True))
        out = buf.getvalue()
        self.assertIn(f'schtasks /Create /TN "{sp.TASK_RESTART}" /SC MINUTE /MO 15 /TR', out)
        self.assertIn(sp.TASK_WATCHER, out)
        self.assertIn(f'schtasks /Create /TN "{sp.TASK_ORDERS}" /SC MINUTE /MO 5 /TR', out)
        self.assertIn(f'schtasks /Delete /TN "{sp.TASK_ORDERS}" /F', out)
        self.assertIn(f'schtasks /Create /TN "{sp.TASK_BOXQ}" /SC MINUTE /MO 5 /TR', out)
        self.assertIn(f'schtasks /Create /TN "{sp.TASK_TRAIN}" /SC MINUTE /MO 5 /TR', out)
        self.assertFalse(self.app.joinpath(*sp.AUTOPILOT_REL, 'state').exists())

    def test_unschedule_removes_exactly_the_two_names(self):
        calls = []

        def runner(cmd):
            calls.append(cmd)
            return (0 if cmd[1] == '/Delete' or cmd[3] == sp.TASK_RESTART else 1), ''
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertTrue(sp.unschedule(runner=runner))
        deletes = [c for c in calls if c[1] == '/Delete']
        self.assertEqual(deletes, [['schtasks', '/Delete', '/TN', sp.TASK_RESTART, '/F']])
        self.assertEqual({c[3] for c in calls}, {sp.TASK_RESTART, sp.TASK_WATCHER, sp.TASK_ORDERS, sp.TASK_BOXQ, sp.TASK_TRAIN})

    def test_restart_command_only_when_claude_is_found(self):
        paths = {'app': self.app, 'server': self.base / 's', 'guards': self.base / 'g', 'home': self.home}
        cfg = self.app.joinpath(*sp.AUTOPILOT_REL, 'config.local.json')
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            sp.write_config(paths, self.app, 'C:/u/.local/bin/claude.exe')
        c = json.loads(cfg.read_text(encoding='utf-8'))
        self.assertEqual(c['restart_command'][:6], ['C:/u/.local/bin/claude.exe', '--bg', '-n', 'coordinator',
                                                   '--permission-mode', 'auto'])
        self.assertEqual(c['restart_command'][6:8], ['--model', 'claude-opus-5-5'])     # R387: Opus 5.5 runs the weekend
        self.assertIn('README.md', c['restart_command'][-1])
        self.assertEqual(c['restart_cwd'], mb.posix(self.app))
        self.assertIn('no one has verified', buf.getvalue())
        cfg.unlink()
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            sp.write_config(paths, self.app, None)
        self.assertNotIn('restart_command', json.loads(cfg.read_text(encoding='utf-8')))
        self.assertIn('ends at the first full usage stop', buf.getvalue())

    def test_the_old_hook_tests_are_not_packed(self):
        spec = json.loads(mb.INCLUDE_FILE.read_text(encoding='utf-8'))
        hooks = [e for e in spec['entries'] if e['to'] == 'claude-home/hooks']
        self.assertEqual(len(hooks), 1)
        self.assertEqual(hooks[0].get('include'), ['bash_guard.py'])


if __name__ == '__main__':
    unittest.main()
