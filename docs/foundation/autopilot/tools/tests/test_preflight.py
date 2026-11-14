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
        env = {'ARI_SECRETS_DIR': str(empty), 'ARI_HOME': str(self.paths['server']),
               'SHIRU_USER_HOME': str(Path(self.tmp.name) / 'user-home')}      # never this PC's own .ssh
        with contextlib.redirect_stdout(buf), mock.patch.dict('os.environ', env):
            code = pf.main(['--config', str(self.cfg), '--quick', '--offline', '--list', str(Path(self.tmp.name) / 'none.json'), *extra])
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
        # the job queue's settings are lines of the whole run too
        self.assertIn('MISSING The job queue\'s tools commit (boxq_tools_commit): missing in config.local.json', out)
        self.assertIn('(boxq_first_prev_side): missing', out)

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

    def test_carried_files_by_size_and_the_matcher_line(self):
        spec = Path(self.tmp.name) / 'include.json'
        spec.write_text(json.dumps({'entries': [
            {'from': '{server}/data/holdout', 'to': 'keys/anime-release-index/data/holdout', 'group': 'keys',
             'allow': ['holdout']},
            {'from': '{server}/data/cloud', 'to': 'keys/anime-release-index/data/cloud', 'group': 'keys',
             'allow': ['key'], 'include': ['ledger-token']},
            {'from': '{app}/.local/x.mkv', 'to': 'keys/Shiru/.local/x.mkv', 'group': 'keys', 'allow': ['video']},
            {'from': '{server}/data/nyaa', 'to': 'repos-local/anime-release-index/data/nyaa', 'group': 'server-data'},
        ]}), encoding='utf-8')
        write(self.paths['server'] / 'data' / 'cloud' / 'scrape.json', '{}')     # not a carried file
        checks = pf.carried_checks(self.paths, spec)
        self.assertEqual(len(checks), 3)
        self.assertFalse(any(c.ok for c in checks))
        hidden = [c for c in checks if c.name == 'hidden test set'][0]
        self.assertEqual(hidden.kinds, {'matcher'})
        self.assertIn('missing', hidden.line)
        write(self.paths['server'] / 'data' / 'holdout' / 'cases.json', KEY_TEXT)
        write(self.paths['server'] / 'data' / 'cloud' / 'ledger-token', KEY_TEXT)
        write(self.paths['app'] / '.local' / 'x.mkv', 'v' * 10)
        checks = pf.carried_checks(self.paths, spec)
        self.assertTrue(all(c.ok for c in checks), [c.line for c in checks])
        text = ' '.join(c.line for c in checks)
        self.assertIn(f'present (1 files, {len(KEY_TEXT)} bytes)', text)
        self.assertIn('x.mkv: present (10 bytes)', text)
        self.assertNotIn(KEY_TEXT, text)
        self.assertNotIn('cases.json', text)

    def test_matcher_verdict_line_when_the_hidden_set_is_missing(self):
        code, out = self.run_pf()
        self.assertIn('Matcher versions (the server\'s full check of one): cannot run: the hidden test set is missing', out)
        self.assertIn('The hidden test set', out)
        self.assertIn('note    The model: set it to Opus 5.5 (claude-opus-5-5) before the coordinator starts', out)

    def test_electron_program_missing_then_present(self):
        # 13 Nov: a set-up installed every package and Electron's program was absent; the check must say so.
        app = self.paths['app']
        write(app / 'package.json', '{}')
        (app / '.git').mkdir(parents=True)
        (app / 'node_modules').mkdir()
        pkg = app / 'electron' / 'node_modules' / 'electron'
        write(pkg / 'install.js', '')
        line = [c for c in pf.repo_checks(self.paths, quick=True) if c.name == 'electron program']
        self.assertEqual(len(line), 1)
        self.assertFalse(line[0].ok)
        self.assertIn('node install.js', line[0].line)
        write(pkg / 'path.txt', 'electron.exe')
        write(pkg / 'dist' / 'electron.exe', 'x')
        line = [c for c in pf.repo_checks(self.paths, quick=True) if c.name == 'electron program']
        self.assertTrue(line[0].ok)

    def test_bad_usage(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(pf.main(['--no-such-flag']), 3)


REAL_GUARD = TOOLS / 'hooks' / 'pre_delete_guard.py'


class WiringChecks(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        b = Path(self.tmp.name)
        self.paths = {'app': b / 'Shiru', 'server': b / 's', 'guards': b / 'g', 'home': b / 'home', 'memory': b / 'm'}

    def tearDown(self):
        self.tmp.cleanup()

    def wire(self, script, matcher='Bash|PowerShell'):
        write(self.paths['home'] / 'settings.json', json.dumps({'hooks': {'PreToolUse': [{'matcher': matcher, 'hooks': [
            {'type': 'command', 'command': f'python -I "{mb.posix(script)}"'}]}]}}))

    def by_name(self, checks):
        return {c.name: c for c in checks}

    @unittest.skipUnless(REAL_GUARD.is_file(), 'the delete guard is not in this checkout')
    def test_wired_guard_answers_and_refuses(self):
        self.wire(REAL_GUARD)
        c = self.by_name(pf.delete_guard_checks(self.paths))
        self.assertTrue(c['delete guard wired'].ok, c['delete guard wired'].line)
        self.assertTrue(c['delete guard answers'].ok, c['delete guard answers'].line)
        refuses = c['delete guard refuses']
        self.assertTrue(refuses.ok or refuses.warn, refuses.line)   # warn only where no link can be made
        self.assertEqual(list(Path(tempfile.gettempdir()).glob('pf-delete-guard-*/box/link')), [])

    def test_not_wired_is_a_missing_line(self):
        c = self.by_name(pf.delete_guard_checks(self.paths))
        self.assertFalse(c['delete guard wired'].ok)
        self.assertIn('not wired', c['delete guard wired'].line)
        self.wire(REAL_GUARD, matcher='Read')
        c = self.by_name(pf.delete_guard_checks(self.paths))
        self.assertIn('does not cover the Bash tool', c['delete guard wired'].line)

    def test_tasks_are_lines_not_failures(self):
        if pf.os.name != 'nt':
            self.skipTest('Windows only')
        seen = []
        checks = pf.task_checks(runner=lambda cmd: (seen.append(cmd) or (0 if 'restart' in cmd[3] else 1)))
        self.assertEqual([c[:3] for c in seen], [['schtasks', '/Query', '/TN']] * len(pf.TASK_NAMES))
        self.assertTrue(all(c.warn for c in checks))
        self.assertIn('there', checks[0].line)
        self.assertIn('not there', checks[1].line)
        self.assertIn('Shiru autopilot orders', checks[2].line)
        self.assertIn('never writes into a chat', checks[2].line)
        # the job queue's and the trains' tasks are reported too (setup_pc.py --schedule makes them)
        self.assertEqual([c[3] for c in seen][3:], ['Shiru autopilot boxq', 'Shiru autopilot train'])
        self.assertIn('job queue', checks[3].line)
        self.assertIn('not there (setup_pc.py --schedule makes it)', checks[4].line)
        import setup_pc
        self.assertEqual(set(pf.TASK_NAMES), set(setup_pc.TASKS_ALL), 'the readiness check knows every task the set-up makes')

    def test_kit_checks(self):
        ap = self.paths['app'].joinpath(*pf.AUTOPILOT_REL)
        write(ap / 'config.json', json.dumps({'require_review': False}))
        write(ap / 'red-lines.json', '{not json')
        write(ap / 'weekend-list.json', json.dumps({'base': {'app': None, 'server': 'abc'}, 'items': []}))
        c = self.by_name(pf.kit_checks(self.paths, {'require_review': False}))
        self.assertTrue(c['config.json'].ok)
        self.assertFalse(c['red-lines.json'].ok)
        self.assertFalse(c['require_review'].ok)
        self.assertIn('set-base', c['base commits'].line)
        self.assertIn('not set for app', c['base commits'].line)
        self.assertFalse(c['worklist check'].ok)                  # worklist.py is not in the made-up repo
        write(ap / 'tools' / 'worklist.py', 'import sys; print("work list fine: 0 items"); sys.exit(0)')
        write(ap / 'weekend-list.json', json.dumps({'base': {'app': 'a1', 'server': 'b2'}, 'items': []}))
        c = self.by_name(pf.kit_checks(self.paths, {'require_review': True}))
        self.assertTrue(c['worklist check'].ok, c['worklist check'].line)
        self.assertTrue(c['base commits'].ok)
        self.assertTrue(c['require_review'].ok)

    def test_boxq_settings_present_or_missing(self):
        # none set: a missing line for each of the six, the tools commit counted for server work, the rest for matcher work
        c = self.by_name(pf.boxq_checks(self.paths, {}, runner=lambda cmd: (0, '')))
        names = ['boxq_tools_commit', 'boxq_replay_pairs', 'boxq_replay_frozen', 'boxq_parity_pack', 'boxq_parity_frozen',
                 'boxq_first_prev_side']
        self.assertEqual(sorted(c), sorted(names))
        for n in names:
            self.assertFalse(c[n].ok, n)
            self.assertIn(n, c[n].line)
            self.assertIn('missing', c[n].line)
        self.assertEqual(c['boxq_tools_commit'].kinds, {'server'})
        self.assertEqual(c['boxq_parity_pack'].kinds, {'matcher'})
        # all set and on this PC (the commit held by the server repo: the runner answers git cat-file with 0)
        srv = self.paths['server']
        write(srv / 'data/rebuild/rebuild-1109/pairs.txt', '1 1\n')
        for d in ('data/rebuild/rebuild-1109/frozen', 'data/parity27', 'data/pack-frozen/inputs-r9'):
            write(srv / d / 'a.json', '{}')
        cfg = {'boxq_tools_commit': 'c' * 40, 'boxq_replay_pairs': str(srv / 'data/rebuild/rebuild-1109/pairs.txt'),
               'boxq_replay_frozen': str(srv / 'data/rebuild/rebuild-1109/frozen'), 'boxq_parity_pack': str(srv / 'data/parity27'),
               'boxq_parity_frozen': str(srv / 'data/pack-frozen/inputs-r9'), 'boxq_first_prev_side': 's638ff2cf'}
        seen = []
        c = self.by_name(pf.boxq_checks(self.paths, cfg, runner=lambda cmd: (seen.append(cmd), (0, ''))[1]))
        for n in names:
            self.assertTrue(c[n].ok, c[n].line)
            self.assertIn('present', c[n].line)
        self.assertEqual(seen, [['git', '-C', str(srv), 'cat-file', '-e', 'c' * 40 + '^{commit}']])
        # a commit the server repo does not hold, an empty folder and a missing file are missing lines
        (srv / 'data/parity27/a.json').unlink()
        (srv / 'data/rebuild/rebuild-1109/pairs.txt').unlink()
        c = self.by_name(pf.boxq_checks(self.paths, cfg, runner=lambda cmd: (128, 'fatal')))
        self.assertFalse(c['boxq_tools_commit'].ok)
        self.assertIn('does not hold it', c['boxq_tools_commit'].line)
        self.assertFalse(c['boxq_parity_pack'].ok)
        self.assertFalse(c['boxq_replay_pairs'].ok)
        self.assertTrue(c['boxq_replay_frozen'].ok)


class WeekendLineOnRemoteTests(unittest.TestCase):
    """The readiness line that each repo's weekend line on its remote stands at the list's starting commit (council
    round 2, seat 1 #3). Real git repos with a throwaway bare remote; no network."""
    def setUp(self):
        import os
        import subprocess
        self.sp = subprocess
        self.tmp = tempfile.TemporaryDirectory()
        b = Path(self.tmp.name)
        gc = write(b / 'gitconfig', '[user]\n\tname = T\n\temail = t@example.invalid\n[init]\n\tdefaultBranch = master\n'
                                    '[safe]\n\tdirectory = *\n[core]\n\tautocrlf = false\n')
        self.env = mock.patch.dict(os.environ, {'GIT_CONFIG_GLOBAL': str(gc), 'GIT_CONFIG_NOSYSTEM': '1'})
        self.env.start()
        self.paths = {}
        self.base = {}
        for key in ('app', 'server'):
            repo, bare = b / key, b / (key + '.git')
            self.git(b, 'init', '-q', str(repo))
            self.git(b, 'init', '-q', '--bare', str(bare))
            write(repo / 'a.txt', key)
            self.git(repo, 'add', '-A')
            self.git(repo, 'commit', '-q', '-m', 'start')
            self.git(repo, 'remote', 'add', 'origin', str(bare))
            self.git(repo, 'push', '-q', 'origin', 'master')
            self.base[key] = self.git(repo, 'rev-parse', 'HEAD')
            self.paths[key] = repo
        self.ap = self.paths['app'].joinpath(*pf.AUTOPILOT_REL)
        write(self.ap / 'weekend-list.json', json.dumps({'base': self.base, 'items': []}))

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def git(self, repo, *args):
        r = self.sp.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout.strip()

    def lines(self):
        import readiness
        return {c.name: c for c in readiness.weekend_line_checks(pf.Check, self.paths, {}, self.ap)}

    def test_not_pushed_then_at_the_base_then_moved_round_the_train(self):
        c = self.lines()
        self.assertFalse(c['weekend line app'].ok)
        self.assertIn('not there', c['weekend line app'].line)
        self.assertIn('push origin weekend', c['weekend line app'].line)
        self.assertEqual(c['weekend line server'].kinds, {'server'})
        for key in ('app', 'server'):
            self.git(self.paths[key], 'push', '-q', 'origin', 'master:refs/heads/weekend')
        c = self.lines()
        self.assertTrue(c['weekend line app'].ok, c['weekend line app'].line)
        self.assertTrue(c['weekend line server'].ok, c['weekend line server'].line)
        self.assertIn("at the list's starting commit", c['weekend line server'].line)
        # a commit on the remote line that the train did not log
        repo = self.paths['server']
        write(repo / 'b.txt', 'b')
        self.git(repo, 'add', '-A')
        self.git(repo, 'commit', '-q', '-m', 'more')
        sha = self.git(repo, 'rev-parse', 'HEAD')
        self.git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/weekend')
        c = self.lines()
        self.assertFalse(c['weekend line server'].ok)
        self.assertIn('neither', c['weekend line server'].line)
        # the same commit, once the train's landing log names it
        write(self.ap / 'state' / 'train' / 'server.landings.jsonl',
              json.dumps({'kind': 'landing', 'id': 'x', 'new': sha, 'old': self.base['server']}) + '\n')
        c = self.lines()
        self.assertTrue(c['weekend line server'].ok, c['weekend line server'].line)

    def test_no_starting_commit_and_an_unreachable_remote(self):
        write(self.ap / 'weekend-list.json', json.dumps({'base': {'app': self.base['app']}, 'items': []}))
        self.git(self.paths['app'], 'remote', 'set-url', 'origin', str(Path(self.tmp.name) / 'no-such.git'))
        c = self.lines()
        self.assertFalse(c['weekend line server'].ok)
        self.assertIn('no starting commit', c['weekend line server'].line)
        self.assertTrue(c['weekend line app'].warn)
        self.assertIn('could not be read', c['weekend line app'].line)
        self.assertIn('weekend line app', pf.NEXT_STEP_CHECKS)


class SetupBoxqSettingsTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.b = Path(self.tmp.name)
        self.paths = {'app': self.b / 'Shiru', 'server': self.b / 'anime-release-index', 'guards': self.b / 'shiru-guards',
                      'home': self.b / 'home'}

    def tearDown(self):
        self.tmp.cleanup()

    def test_write_config_writes_the_job_queue_settings(self):
        import setup_pc
        sha = 'ab' * 20
        calls = []

        def runner(cmd):
            calls.append(cmd)
            return 0, sha + '\n'
        with contextlib.redirect_stdout(io.StringIO()) as buf:
            setup_pc.write_config(self.paths, self.paths['app'], None, runner=runner)
        cfg = json.loads((self.paths['app'] / 'docs/foundation/autopilot/config.local.json').read_text(encoding='utf-8'))
        srv = mb.posix(self.paths['server'])
        self.assertEqual(cfg['boxq_tools_commit'], sha)
        self.assertEqual(calls[0], ['git', '-C', str(self.paths['server']), 'rev-parse', '--verify', 'refs/heads/master^{commit}'])
        self.assertEqual(cfg['boxq_replay_pairs'], srv + '/data/rebuild/rebuild-1109/pairs.txt')
        self.assertEqual(cfg['boxq_replay_frozen'], srv + '/data/rebuild/rebuild-1109/frozen')
        self.assertEqual(cfg['boxq_parity_pack'], srv + '/data/parity27')
        self.assertEqual(cfg['boxq_parity_frozen'], srv + '/data/pack-frozen/inputs-r9')
        self.assertEqual(cfg['boxq_first_prev_side'], 's638ff2cf')
        self.assertIn('boxq_tools_commit: ' + sha[:12], buf.getvalue())
        # a second set-up: the tools commit is the master of now; a value set by hand is kept
        cfg['boxq_parity_pack'] = 'E:/elsewhere/parity27'
        (self.paths['app'] / 'docs/foundation/autopilot/config.local.json').write_text(json.dumps(cfg), encoding='utf-8')
        sha2 = 'cd' * 20
        with contextlib.redirect_stdout(io.StringIO()):
            setup_pc.write_config(self.paths, self.paths['app'], None, runner=lambda cmd: (0, sha2))
        cfg2 = json.loads((self.paths['app'] / 'docs/foundation/autopilot/config.local.json').read_text(encoding='utf-8'))
        self.assertEqual(cfg2['boxq_tools_commit'], sha2)
        self.assertEqual(cfg2['boxq_parity_pack'], 'E:/elsewhere/parity27')

    def test_master_not_readable_writes_no_tools_commit(self):
        import setup_pc
        out, lines = setup_pc.boxq_settings(self.paths['server'], {}, runner=lambda cmd: (128, 'fatal: not a git repository'))
        self.assertNotIn('boxq_tools_commit', out)
        self.assertIn('NOT written', lines[0])
        self.assertEqual(out['boxq_first_prev_side'], 's638ff2cf')


if __name__ == '__main__':
    unittest.main()
