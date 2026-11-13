"""Tests for delete_guard.py and hooks/pre_delete_guard.py, on real temporary
folders. A real junction is made with `cmd /c mklink /J`; the tests that need it
are skipped with a plain message when that fails. Nothing outside the temporary
folder is ever deleted: the guard only looks."""
import base64
import json
import os
import random
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import delete_guard as dg  # noqa: E402

HOOK = TOOLS / 'hooks' / 'pre_delete_guard.py'


def make_junction(link, target):
    if os.name != 'nt':
        return False
    try:
        r = subprocess.run(['cmd', '/c', 'mklink', '/J', str(link), str(target)], capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        return False
    return r.returncode == 0 and os.path.lexists(str(link))


def bash_form(p):
    s = str(p).replace('\\', '/')
    if len(s) > 1 and s[1] == ':':
        return '/' + s[0].lower() + s[2:]
    return s


class GuardTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        r = Path(cls.tmp.name).resolve()
        cls.root = r
        (r / 'autopilot').mkdir()
        (r / 'app' / '.git').mkdir(parents=True)
        (r / 'server' / 'data' / 'sub').mkdir(parents=True)
        (r / 'server' / '.git').mkdir()
        plain = r / 'plain'
        (plain / 'a' / 'b').mkdir(parents=True)
        (plain / 'a' / 'b' / 'file.txt').write_text('x', encoding='utf-8')
        (plain / 'file.txt').write_text('x', encoding='utf-8')
        (r / 'plain dir' / 'x').mkdir(parents=True)
        (r / 'emptydir').mkdir()
        (r / 'src').mkdir()
        (r / 'repo' / '.git').mkdir(parents=True)
        (r / 'dotlocal' / '.local').mkdir(parents=True)
        (r / 'precious' / 'keep').mkdir(parents=True)
        (r / 'precious' / 'keep' / 'only-copy.txt').write_text('irreplaceable', encoding='utf-8')
        (r / 'withlink' / 'deep').mkdir(parents=True)
        (r / 'plain2').mkdir()
        cls.links = []
        ok1 = make_junction(r / 'withlink' / 'deep' / 'j', r / 'precious')
        ok2 = make_junction(r / 'jroot', r / 'plain2')
        if ok1:
            cls.links.append(r / 'withlink' / 'deep' / 'j')
        if ok2:
            cls.links.append(r / 'jroot')
        cls.junctions = ok1 and ok2
        cls.saved_env = {k: os.environ.get(k) for k in ('AUTOPILOT_DIR', 'AUTOPILOT_APP_REPO', 'AUTOPILOT_SERVER_REPO')}
        os.environ['AUTOPILOT_DIR'] = str(r / 'autopilot')
        os.environ['AUTOPILOT_APP_REPO'] = str(r / 'app')
        os.environ['AUTOPILOT_SERVER_REPO'] = str(r / 'server')

    @classmethod
    def tearDownClass(cls):
        for k, v in cls.saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        for link in cls.links:  # links are removed alone first, never walked through
            try:
                os.rmdir(str(link))
            except OSError:
                pass
        cls.tmp.cleanup()

    def need_junction(self):
        if not self.junctions:
            self.skipTest('a junction could not be made with "cmd /c mklink /J" on this PC; the link cases were not run')

    def subst(self, text):
        r = self.root
        return (text.replace('{T}', r.as_posix()).replace('{TB}', bash_form(r)).replace('{TW}', str(r))
                .replace('{TPY}', r.as_posix()))

    # every row: shell, command, cwd (None = the temporary root), allowed?, words the reason must hold, needs a junction
    TABLE = [
        ('bash', 'ls -la', None, True, 'not a recursive delete', False),
        ('bash', 'git status && git log -1', None, True, 'not a recursive delete', False),
        ('bash', 'rm file.txt', None, True, 'not a recursive delete', False),
        ('bash', 'rm -rf {T}/plain', None, True, 'holds no links', False),
        ('bash', 'rm -r {TB}/plain', None, True, 'holds no links', False),
        ('bash', 'rm -fr -- {T}/plain', None, True, 'holds no links', False),
        ('bash', 'cd {TB} && rm -rf plain', '/', True, 'holds no links', False),
        ('bash', 'rm -rf {T}/does-not-exist', None, True, 'does not exist', False),
        ('bash', 'rm -rf "{T}/plain dir"', None, True, 'holds no links', False),
        ('bash', 'rm -rf {T}/plain/file.txt', None, True, 'is a file', False),
        ('bash', 'echo "rm -rf /"', None, True, 'not a recursive delete', False),
        ('bash', 'grep -rn "rmtree(" src || true', None, True, 'not a recursive delete', False),
        ('bash', 'git clean -n -fdx', '{T}/repo', True, 'not a recursive delete', False),
        ('bash', 'git clean -f', '{T}/repo', True, 'not a recursive delete', False),
        ('bash', 'python -c "print(1)"', None, True, 'not a recursive delete', False),
        ('bash', "python -c \"import shutil; shutil.rmtree(r'{TPY}/plain')\"", None, True, 'holds no links', False),
        ('bash', "cat > x.sh <<'EOF'\nrm -rf /\nrm -rf {T}/withlink\nEOF\nchmod +x x.sh", None, True, 'not a recursive delete', False),
        ('bash', 'robocopy "{TW}\\src" "{TW}\\newdest" //MIR', None, True, 'does not exist yet', False),
        ('bash', "find {T}/plain -name '*.tmp' -delete", None, True, 'holds no links', False),
        ('bash', 'rmdir {T}/emptydir', None, True, 'not a recursive delete', False),
        ('bash', 'rm -rf {T}/withlink', None, False, 'folder link at', True),
        ('bash', 'rm -rf {T}/jroot', None, False, 'is itself a folder link', True),
        ('bash', 'rm -rf $HOME/x', None, False, 'write the exact path', False),
        ('bash', 'rm -rf {T}/pl*', None, False, 'wildcard', False),
        ('bash', 'rm -rf $(cat list.txt)', None, False, 'write the exact path', False),
        ('bash', 'rm -rf `pwd`/plain', None, False, 'write the exact path', False),
        ('bash', 'rm -rf /', None, False, 'root', False),
        ('bash', 'rm -rf C:/', None, False, 'drive root', False),
        ('bash', 'rm -rf {T}/repo', None, False, 'root of a git repo', False),
        ('bash', 'rm -rf {T}/repo/.git', None, False, '.git folder', False),
        ('bash', 'rm -rf {T}/server/data', None, False, 'data folder', False),
        ('bash', 'rm -rf {T}/server/data/sub', None, False, 'data folder', False),
        ('bash', 'rm -rf {T}/dotlocal/.local', None, False, '.local folder', False),
        ('bash', 'rm -rf ~', None, False, 'home folder', False),
        ('bash', 'rm -rf ~/.claude', None, False, "Claude's folder", False),
        ('bash', 'rm -rf {T}', None, False, 'holds the app repo', False),
        ('bash', 'git clean -fdx', '{T}/repo', False, 'whole repo', False),
        ('bash', 'git clean -ffdx', '{T}/repo', False, 'whole repo', False),
        ('bash', 'git worktree remove --force {T}/withlink', None, False, 'folder link at', True),
        ('bash', 'python -c "import shutil; shutil.rmtree(p)"', None, False, 'write the exact path', False),
        ('bash', "python - <<'EOF'\nimport shutil\nshutil.rmtree(r'{TW}\\withlink')\nEOF", None, False, 'folder link at', True),
        ('bash', 'cmd //c "rd /s /q {TW}\\withlink"', None, False, 'folder link at', True),
        ('bash', 'ls | xargs rm -rf', None, False, 'write the exact path', False),
        ('bash', 'bash -c "rm -rf {T}/withlink"', None, False, 'folder link at', True),
        ('bash', 'robocopy "{TW}\\src" "{TW}\\withlink" //MIR', None, False, 'folder link at', True),
        ('bash', 'rm -rf ./withlink', None, False, 'folder link at', True),
        ('bash', 'cd $X && rm -rf build', None, False, 'not known', False),
        ('bash', 'find {T}/withlink -delete', None, False, 'folder link at', True),
        ('bash', 'rm -rf {T}/plain {T}/withlink', None, False, 'folder link at', True),
        ('bash', "node -e \"require('fs').rmSync('{T}/withlink', {recursive: true})\"", None, False, 'folder link at', True),
        ('bash', 'sudo rm -Rf {T}/withlink', None, False, 'folder link at', True),
        ('powershell', 'Get-ChildItem C:\\', None, True, 'not a recursive delete', False),
        ('powershell', 'Remove-Item {TW}\\plain -Recurse -Force', None, True, 'holds no links', False),
        ('powershell', 'Remove-Item {TW}\\plain\\file.txt', None, True, 'not a recursive delete', False),
        ('powershell', "Remove-Item -LiteralPath '{TW}\\plain' -Recurse -ErrorAction SilentlyContinue", None, True, 'holds no links', False),
        ('powershell', 'Remove-Item {TW}\\withlink -Recurse -WhatIf', None, True, 'not a recursive delete', True),
        ('powershell', 'Remove-Item {TW}\\withlink -Recurse -Force', None, False, 'folder link at', True),
        ('powershell', 'rm -r {TW}\\withlink', None, False, 'folder link at', True),
        ('powershell', 'Remove-Item $env:TEMP\\x -Recurse', None, False, 'write the exact path', False),
        ('powershell', 'Get-ChildItem {TW}\\plain -Recurse | Remove-Item -Force', None, False, 'write the exact path', False),
        ('powershell', 'Get-ChildItem {TW}\\plain | ForEach-Object { Remove-Item $_.FullName -Recurse }', None, False, 'write the exact path', False),
        ('powershell', 'cmd /c rmdir /s /q {TW}\\withlink', None, False, 'folder link at', True),
        ('powershell', "[System.IO.Directory]::Delete('{TW}\\withlink', $true)", None, False, 'folder link at', True),
        ('powershell', 'Set-Location {TW}; Remove-Item withlink -Recurse', '/', False, 'folder link at', True),
        ('powershell', 'Remove-Item {TW}\\jroot -Recurse', None, False, 'is itself a folder link', True),
        ('powershell', 'rd /s /q {TW}\\withlink', None, False, 'folder link at', True),
        ('powershell', "Remove-Item -Path 'C:\\' -Recurse", None, False, 'drive root', False),
        ('powershell', 'Remove-Item {TW}\\repo -Recurse -Force', None, False, 'root of a git repo', False),
    ]

    def test_table(self):
        self.assertGreaterEqual(len(self.TABLE), 40)
        skipped = 0
        for shell, cmd, cwd, allowed, words, needs_link in self.TABLE:
            if needs_link and not self.junctions:
                skipped += 1
                continue
            text = self.subst(cmd)
            where = str(self.root) if cwd is None else self.subst(cwd)
            with self.subTest(shell=shell, command=text):
                ok, reason = dg.decide(text, shell, where)
                self.assertEqual(ok, allowed, reason)
                self.assertIn(words, reason)
        if skipped:
            print('\nnote: %d link cases skipped: a junction could not be made with "cmd /c mklink /J"' % skipped)

    def test_encoded_powershell_is_read(self):
        self.need_junction()
        inner = 'Remove-Item %s -Recurse -Force' % (self.root / 'withlink')
        enc = base64.b64encode(inner.encode('utf-16-le')).decode('ascii')
        ok, reason = dg.decide('powershell -NoProfile -EncodedCommand ' + enc, 'powershell', str(self.root))
        self.assertFalse(ok, reason)
        self.assertIn('folder link at', reason)

    def test_the_junction_is_never_followed(self):
        self.need_junction()
        ok, reason = dg.decide('rm -rf %s/withlink' % self.root.as_posix(), 'bash', str(self.root))
        self.assertFalse(ok)
        self.assertTrue((self.root / 'precious' / 'keep' / 'only-copy.txt').exists())

    def test_walk_cap_refuses_large_folder(self):
        big = self.root / 'big'
        big.mkdir()
        for k in range(150):
            (big / ('f%d' % k)).write_bytes(b'')
        ok, reason = dg.decide('rm -rf %s' % big.as_posix(), 'bash', str(self.root), max_entries=100)
        self.assertFalse(ok)
        self.assertIn('too large to check', reason)
        self.assertIn('delete in parts', reason)
        ok, reason = dg.decide('rm -rf %s' % big.as_posix(), 'bash', str(self.root))
        self.assertTrue(ok, reason)

    def test_never_raises_on_odd_input(self):
        rnd = random.Random(7)
        alphabet = 'rm -rf/\\"\'`$(){}[]*?;&|<>\n\t~@#%^RemoveItem-Recurse.'
        for _ in range(400):
            text = ''.join(rnd.choice(alphabet) for _ in range(rnd.randint(0, 60)))
            for shell in ('bash', 'powershell'):
                ok, reason = dg.decide(text, shell, str(self.root))
                self.assertIsInstance(ok, bool)
                self.assertTrue(reason)
        for odd in (None, 12, b'rm -rf x'):
            ok, reason = dg.decide(odd, 'bash', str(self.root))
            self.assertFalse(ok)
        ok, reason = dg.decide('rm -rf x', 'fish', str(self.root))
        self.assertFalse(ok)
        ok, reason = dg.decide('rm -rf "unclosed', 'bash', str(self.root))
        self.assertIsInstance(ok, bool)

    def test_cli_exit_codes(self):
        env = dict(os.environ)
        r = subprocess.run([sys.executable, str(TOOLS / 'delete_guard.py'), '--shell', 'bash', '--cwd', str(self.root),
                            'rm -rf %s/plain' % self.root.as_posix()], capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(r.returncode, 0, r.stdout)
        self.assertTrue(r.stdout.startswith('ALLOW: '))
        r = subprocess.run([sys.executable, str(TOOLS / 'delete_guard.py'), '--shell', 'bash'], input='rm -rf $HOME',
                           capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(r.returncode, 2, r.stdout)
        self.assertTrue(r.stdout.startswith('REFUSE: '))
        self.assertEqual(len(r.stdout.strip().splitlines()), 1)
        r = subprocess.run([sys.executable, str(TOOLS / 'delete_guard.py')], capture_output=True, text=True, env=env, timeout=60)
        self.assertEqual(r.returncode, 3)

    def test_quick_for_commands_that_are_not_deletes(self):
        start = time.perf_counter()
        for _ in range(1000):
            ok, _r = dg.decide('git status && npm run build -- --watch', 'bash', str(self.root))
            self.assertTrue(ok)
        self.assertLess((time.perf_counter() - start) / 1000, 0.005)

    # ---- the hook ----
    def run_hook(self, payload):
        data = payload if isinstance(payload, str) else json.dumps(payload)
        return subprocess.run([sys.executable, '-I', str(HOOK)], input=data.encode('utf-8'), capture_output=True,
                              env=dict(os.environ), timeout=60)

    def test_hook_denies_with_reason(self):
        r = self.run_hook({'tool_name': 'Bash', 'tool_input': {'command': 'rm -rf $HOME/x'}, 'cwd': str(self.root)})
        self.assertEqual(r.returncode, 0)
        out = json.loads(r.stdout.decode('utf-8'))
        h = out['hookSpecificOutput']
        self.assertEqual(h['hookEventName'], 'PreToolUse')
        self.assertEqual(h['permissionDecision'], 'deny')
        self.assertIn('write the exact path', h['permissionDecisionReason'])

    def test_hook_denies_link_delete_in_powershell(self):
        self.need_junction()
        r = self.run_hook({'tool_name': 'PowerShell', 'tool_input': {'command': 'Remove-Item %s -Recurse' % (self.root / 'withlink')},
                           'cwd': str(self.root)})
        self.assertIn('"deny"', r.stdout.decode('utf-8'))

    def test_hook_allows_silently(self):
        for payload in ({'tool_name': 'Bash', 'tool_input': {'command': 'rm -rf %s/plain' % self.root.as_posix()}, 'cwd': str(self.root)},
                        {'tool_name': 'Read', 'tool_input': {'file_path': 'x'}},
                        {'tool_name': 'Bash', 'tool_input': {}},
                        'this is not json',
                        ''):
            r = self.run_hook(payload)
            self.assertEqual(r.returncode, 0)
            self.assertEqual(r.stdout.strip(), b'')


if __name__ == '__main__':
    unittest.main()
