"""Tests for preflight.py on small made-up folders (never real data).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests"""
import contextlib
import hashlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
import make_bundle as mb  # noqa: E402
import preflight as pf  # noqa: E402

KEY_TEXT = 'SECRET-VALUE-never-printed-0987654321'


def write(p: Path, text='x'):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding='utf-8')
    return p


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        b = Path(self.tmp.name)
        self.paths = {'app': b / 'Shiru', 'server': b / 'anime-release-index', 'guards': b / 'shiru-guards',
                      'home': b / 'home', 'memory': b / 'home' / 'm'}
        self.cfg = b / 'config.json'
        self.cfg.write_text(json.dumps({'app_repo': str(self.paths['app']), 'server_repo': str(self.paths['server']),
                                        'guards_dir': str(self.paths['guards']), 'claude_home': str(self.paths['home'])}),
                            encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def run_pf(self, *extra):
        buf = io.StringIO()
        empty = Path(self.tmp.name) / 'no-secrets'
        env = {'ARI_SECRETS_DIR': str(empty), 'ARI_HOME': str(self.paths['server'])}
        with contextlib.redirect_stdout(buf), mock.patch.dict('os.environ', env):
            code = pf.main(['--config', str(self.cfg), '--quick', '--list', str(Path(self.tmp.name) / 'none.json'), *extra])
        return code, buf.getvalue()

    def test_empty_pc_fails_with_one_line_per_missing_thing(self):
        code, out = self.run_pf()
        self.assertEqual(code, 1)
        self.assertIn('MISSING The app repo', out)
        self.assertIn('MISSING The guard checks folder', out)
        self.assertIn('The five attack tools: 0 of 5 present', out)
        self.assertIn('A rented-machine key file: missing', out)
        self.assertIn('App changes: cannot run', out)
        self.assertIn('Coolify sign-in cannot be checked', out)
        self.assertIn('Verdict', out)

    def test_key_presence_never_reads_the_key(self):
        secrets = Path(self.tmp.name) / 'secrets'
        write(secrets / 'key-5', KEY_TEXT)
        with mock.patch.dict('os.environ', {'ARI_SECRETS_DIR': str(secrets)}):
            checks = pf.rented_checks({k: v for k, v in self.paths.items()})
        key = [c for c in checks if c.name == 'rented key'][0]
        self.assertTrue(key.ok)
        self.assertNotIn(KEY_TEXT, ' '.join(c.line for c in checks))
        empty = Path(self.tmp.name) / 'empty'
        write(empty / 'key-1', '')
        with mock.patch.dict('os.environ', {'ARI_SECRETS_DIR': str(empty)}):
            checks = pf.rented_checks(self.paths)
        self.assertFalse([c for c in checks if c.name == 'rented key'][0].ok)

    def test_attack_tools_and_stop_notes_counted(self):
        tools = self.paths['app'] / '.local' / 'untrusted-security-audit-2026-11-11' / 'tools'
        for t in pf.ATTACK_TOOLS:
            write(tools / f'secaudit-{t}.mjs', '// tool')
        checks = pf.guards_checks(self.paths)
        self.assertTrue([c for c in checks if c.name == 'attack tools'][0].ok)

    def test_manifest_check_finds_changed_and_missing_files(self):
        good = write(self.paths['app'] / '.local' / 'notes' / 'a.md', 'same')
        changed = write(self.paths['app'] / '.local' / 'notes' / 'b.md', 'edited later')
        rewritten = write(self.paths['home'] / 'CLAUDE.md', 'rules for the new home')
        sha = lambda s: hashlib.sha256(s.encode()).hexdigest()
        man = {'files': [
            {'path': 'repos-local/Shiru/.local/notes/a.md', 'size': 4, 'sha256': sha('same')},
            {'path': 'repos-local/Shiru/.local/notes/b.md', 'size': 4, 'sha256': sha('original')},
            {'path': 'repos-local/Shiru/.local/notes/c.md', 'size': 4, 'sha256': sha('gone')},
            {'path': 'claude-home/CLAUDE.md', 'size': 4, 'sha256': sha('rules for the old home')},
            {'path': 'claude-home/settings.hooks.json', 'size': 4, 'sha256': sha('{}')},
        ]}
        mpath = Path(self.tmp.name) / 'MANIFEST.json'
        mpath.write_text(json.dumps(man), encoding='utf-8')
        record = Path(self.tmp.name) / 'setup-record.json'
        record.write_text(json.dumps({'installed': {'claude-home/CLAUDE.md': {
            'dest': mb.posix(rewritten), 'sha_after': sha('rules for the new home')}}}), encoding='utf-8')
        checks = pf.manifest_checks(mpath, self.paths, record)
        head = checks[0]
        self.assertFalse(head.ok)
        self.assertIn('2 match, 2 do not', head.line)
        self.assertIn('1 not placed as files', head.line)
        lines = ' '.join(c.line for c in checks[1:])
        self.assertIn('b.md: the file', lines)
        self.assertIn('c.md: not on this PC', lines)
        self.assertTrue(good.is_file() and changed.is_file())

    def test_needed_kinds_from_the_work_list(self):
        lst = Path(self.tmp.name) / 'weekend-list.json'
        lst.write_text(json.dumps({'items': [
            {'id': 'a', 'colour': 'green', 'repo': 'app', 'state': 'todo'},
            {'id': 'b', 'colour': 'read', 'repo': 'server', 'state': 'todo'},
            {'id': 'c', 'colour': 'green', 'repo': 'server', 'state': 'done'}]}), encoding='utf-8')
        kinds, _ = pf.needed_kinds(lst)
        self.assertEqual(kinds, {'app', 'read'})
        kinds, why = pf.needed_kinds(Path(self.tmp.name) / 'missing.json')
        self.assertEqual(kinds, {'app', 'server', 'read'})
        self.assertIn('no work list', why)

    def test_bad_usage(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(pf.main(['--no-such-flag']), 3)


if __name__ == '__main__':
    unittest.main()
