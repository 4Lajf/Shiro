"""Tests for the gaps found when the real tools ran against the real weekend list (13 Nov): open-work numbers and
to-list in the ledger, the state commit and read items in the gate, one path matcher, zero-failure log lines,
set-base, red lines per repo, a report that passes its own plain-words check, AUTOPILOT_DIR in the packing tools, and
the three new breakers with numbers from the config. Temporary folders and throwaway git repos only."""
import datetime as dt
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import pathmatch  # noqa: E402
import worklist  # noqa: E402

GIT_ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@example.invalid', 'GIT_COMMITTER_NAME': 't',
           'GIT_COMMITTER_EMAIL': 't@example.invalid', 'GIT_CONFIG_NOSYSTEM': '1'}


def git(repo, *args):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True,
                       encoding='utf-8', errors='replace', env=dict(os.environ, **GIT_ENV), timeout=60)
    if r.returncode != 0:
        raise RuntimeError('git %s failed: %s' % (' '.join(args), r.stderr))
    return r.stdout.strip()


def commit(repo, files, msg):
    for name, text in files.items():
        p = Path(repo) / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding='utf-8')
        git(repo, 'add', name)
    git(repo, 'commit', '-q', '-m', msg)
    return git(repo, 'rev-parse', 'HEAD')


def make_repo(path):
    path.mkdir(parents=True)
    git(path, 'init', '-q', '-b', 'master')
    git(path, 'config', 'core.autocrlf', 'false')
    return commit(path, {'README': 'x\n'}, 'start')


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.adir = self.root / 'autopilot'
        (self.adir / 'state').mkdir(parents=True)
        self.app = self.root / 'app'
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app))
        self.env.pop('AUTOPILOT_SERVER_REPO', None)
        self.env.pop('AUTOPILOT_NOW', None)

    def tearDown(self):
        self.tmp.cleanup()

    def tool(self, name, *args, env=None):
        r = subprocess.run([sys.executable, str(TOOLS / name)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=env or self.env, timeout=180)
        return r.returncode, r.stdout + r.stderr

    def write_list(self, items, base=None):
        (self.adir / 'weekend-list.json').write_text(json.dumps({'base': base or {}, 'items': items}), encoding='utf-8')


# ---- 1. a finding that is not on the weekend list has a place ----
class LedgerPlaceTest(Base):
    def setUp(self):
        super().setUp()
        (self.app / 'docs' / 'foundation').mkdir(parents=True)
        (self.app / 'docs' / 'foundation' / '04-open-work.md').write_text(
            '# 04\n\n## PART 1\n- **1.23 A question** — words.\n- **3.11 Pauses** — words.\n\n## PART 9\n'
            '- **9.47 Finding of the kit** — words; see 9.99 in passing.\n', encoding='utf-8')
        self.write_list([{'id': 'app-dates'}])

    def add(self):
        code, out = self.tool('ledger.py', 'add', '--who', 'c', '--kind', 'finding', '--text', 'x', '--source', 's')
        self.assertEqual(code, 0, out)
        return out.split()[0]

    def test_listed_accepts_weekend_items_and_open_work_numbers(self):
        for ref in ('app-dates', '9.47', '1.23', '3.11'):
            eid = self.add()
            code, out = self.tool('ledger.py', 'set', eid, '--state', 'listed', '--ref', ref)
            self.assertEqual(code, 0, '%s: %s' % (ref, out))

    def test_listed_refuses_numbers_that_are_not_items(self):
        eid = self.add()
        for ref in ('9.99', '7.1', 'nonsense'):
            code, out = self.tool('ledger.py', 'set', eid, '--state', 'listed', '--ref', ref)
            self.assertEqual(code, 1, '%s: %s' % (ref, out))
        code, out = self.tool('ledger.py', 'set', eid, '--state', 'listed', '--ref', '9.99')
        self.assertIn('open-work list has no item 9.99', out)

    def test_to_list_is_placed_for_three_hours(self):
        eid = self.add()
        code, out = self.tool('ledger.py', 'set', eid, '--state', 'listed', '--ref', 'to-list')
        self.assertEqual(code, 0, out)
        code, out = self.tool('ledger.py', 'check')
        self.assertEqual(code, 0, out)
        # three hours and a bit later: open again for the breaker
        p = self.adir / 'ledger.jsonl'
        e = json.loads(p.read_text(encoding='utf-8').splitlines()[0])
        old = (dt.datetime.now().astimezone() - dt.timedelta(hours=3, minutes=5)).isoformat(timespec='seconds')
        e['at'] = old
        e['history'][-1]['at'] = old
        p.write_text(json.dumps(e) + '\n', encoding='utf-8')
        code, out = self.tool('ledger.py', 'check')
        self.assertEqual(code, 1, out)
        self.assertIn('still not there', out)
        code, out = self.tool('ledger.py', 'set', eid, '--state', 'listed', '--ref', '9.47')
        self.assertEqual(code, 0, out)
        code, out = self.tool('ledger.py', 'check')
        self.assertEqual(code, 0, out)


# ---- 2, 3, 7. the gate: state commits, read items' pages, red lines per repo ----
class GateGapsTest(Base):
    def setUp(self):
        super().setUp()
        self.base = make_repo(self.app)
        git(self.app, 'checkout', '-q', '-b', 'weekend')
        self.server = self.root / 'server'
        self.server_base = make_repo(self.server)
        git(self.server, 'checkout', '-q', '-b', 'weekend')
        self.write_list([
            {'id': 'g1', 'repo': 'both', 'colour': 'green', 'paths': ['src/**', 'package.json'], 'may_touch_red': []},
            {'id': 'r1', 'repo': 'app', 'colour': 'read', 'paths': ['docs/foundation/04-open-work.md', 'docs/plans/**']},
            {'id': 'r2', 'repo': 'app', 'colour': 'read', 'paths': ['docs/x.md', 'src/**']},
            {'id': 'n1', 'repo': 'app', 'colour': 'never', 'paths': ['docs/y.md']},
        ])
        (self.adir / 'red-lines.json').write_text(json.dumps({'lines': [
            {'id': 'app-only', 'repo': 'app', 'rule': 'the app package file', 'paths': ['package.json']},
            {'id': 'everywhere', 'rule': 'secrets', 'paths': ['**/*.key']},
            {'id': 'decisions', 'repo': 'app', 'rule': 'decisions', 'paths': ['docs/foundation/02-decisions.md']},
        ]}), encoding='utf-8')

    def gate(self, repo, base, name='app', head='weekend'):
        return self.tool('gate.py', 'check', '--repo', str(repo), '--base', base, '--head', head, '--repo-name', name)

    def test_state_commit_with_only_state_files_passes(self):
        commit(self.app, {'docs/foundation/autopilot/ledger.jsonl': '{}\n', 'docs/foundation/autopilot/weekend-list.json': '{}\n',
                          'docs/foundation/autopilot/weekend-list.md': 'x\n', 'docs/foundation/04-open-work.md': 'x\n',
                          'docs/foundation/03-state.md': 'x\n'}, 'hourly state [autopilot-state]')
        # the state page and the open-work list go on weekend-state (PLAN-v10 section 0), never on weekend
        code, out = self.gate(self.app, self.base, head='HEAD')
        self.assertEqual(code, 0, out)
        code, out = self.gate(self.app, self.base)
        self.assertEqual(code, 1, out)
        self.assertIn('weekend-state', out)

    def test_state_commit_with_any_other_file_is_refused(self):
        for f in ('docs/foundation/02-decisions.md', 'docs/foundation/autopilot/tools/gate.py',
                  'docs/foundation/autopilot/red-lines.json', 'src/a.js'):
            with self.subTest(file=f):
                git(self.app, 'reset', '-q', '--hard', self.base)
                commit(self.app, {'docs/foundation/03-state.md': 'y %s\n' % f, f: 'z\n'}, 'state [autopilot-state]')
                code, out = self.gate(self.app, self.base)
                self.assertEqual(code, 1, out)
                self.assertIn('state commit but changes %s' % f, out)

    def test_state_commit_refused_in_server_repo_and_with_item_tag(self):
        commit(self.server, {'docs/foundation/03-state.md': 'x\n'}, 'state [autopilot-state]')
        code, out = self.gate(self.server, self.server_base, 'server')
        self.assertEqual(code, 1, out)
        self.assertIn('app repo only', out)
        commit(self.app, {'docs/foundation/03-state.md': 'x\n'}, 'state [autopilot-state] [item:g1]')
        code, out = self.gate(self.app, self.base)
        self.assertEqual(code, 1, out)
        self.assertIn('names no item', out)

    def test_read_item_lands_its_page_only(self):
        commit(self.app, {'docs/plans/ui-kit.md': 'p\n'}, 'a plan [item:r1]')
        code, out = self.gate(self.app, self.base)
        self.assertEqual(code, 0, out)
        commit(self.app, {'src/a.js': 'x\n'}, 'code under a read item [item:r1]')
        code, out = self.gate(self.app, self.base)
        self.assertEqual(code, 1, out)
        self.assertIn('read-only', out)

    def test_read_item_with_code_paths_and_never_item_are_refused(self):
        commit(self.app, {'docs/x.md': 'x\n'}, 'page [item:r2]')
        code, out = self.gate(self.app, self.base)
        self.assertEqual(code, 1, out)
        self.assertIn('paths name more than that', out)
        git(self.app, 'reset', '-q', '--hard', self.base)
        commit(self.app, {'docs/y.md': 'x\n'}, 'page [item:n1]')
        code, out = self.gate(self.app, self.base)
        self.assertEqual(code, 1, out)
        self.assertIn('not green', out)

    def test_worklist_check_flags_read_items_with_code_paths(self):
        code, out = self.tool('worklist.py', 'check')
        self.assertEqual(code, 1, out)
        self.assertIn('item r2 is not green but names paths outside docs/', out)
        self.assertNotIn('item r1 ', out)

    def test_red_line_applies_only_to_its_repo(self):
        commit(self.server, {'package.json': '{}\n'}, 'server package [item:g1]')
        code, out = self.gate(self.server, self.server_base, 'server')
        self.assertEqual(code, 0, out)
        commit(self.app, {'package.json': '{}\n'}, 'app package [item:g1]')
        code, out = self.gate(self.app, self.base)
        self.assertEqual(code, 1, out)
        self.assertIn('app-only', out)

    def test_red_line_without_repo_applies_to_both(self):
        commit(self.server, {'src/a.key': 'k\n'}, 'key [item:g1]')
        code, out = self.gate(self.server, self.server_base, 'server')
        self.assertEqual(code, 1, out)
        self.assertIn('everywhere', out)


# ---- 4. one meaning of a path pattern ----
class PathMatchTest(unittest.TestCase):
    TABLE = [
        ('src/a.js', 'src/a.js', True),
        ('src/a.js', 'src/b.js', False),
        ('src/*.js', 'src/a.js', True),
        ('src/*.js', 'src/x/a.js', False),
        ('src/**', 'src/a.js', True),
        ('src/**', 'src/x/y/a.js', True),
        ('src/**', 'srcx/a.js', False),
        ('src/**/*.js', 'src/a.js', True),
        ('src/**/*.js', 'src/x/y/a.js', True),
        ('src/**/*.js', 'src/x/a.ts', False),
        ('**/.env', '.env', True),
        ('**/.env', 'a/b/.env', True),
        ('**/.env', 'a/b/.env.example', False),
        ('**/*token', 'x/relay-token', True),
        ('**/*token.json', 'a/token.json', True),
        ('deploy/', 'deploy/x.yml', True),
        ('deploy/', 'deploy/a/b/c', True),
        ('deploy/', 'deploy', True),
        ('deploy/', 'deployx/a', False),
        ('scripts/*-selftest.mjs', 'scripts/a-selftest.mjs', True),
        ('scripts/*-selftest.mjs', 'scripts/x/a-selftest.mjs', False),
        ('src/live/rank-*.mjs', 'src/live/rank-best.mjs', True),
        ('src/live/rank-*.mjs', 'src/live/x/rank-best.mjs', False),
        ('test/rolling-*.test.mjs', 'test/rolling-due.test.mjs', True),
        ('a?c.js', 'abc.js', True),
        ('a?c.js', 'a/c.js', False),
        ('./src/a.js', 'src/a.js', True),
        ('src\\a.js', 'src/a.js', True),
        ('common/**/*.selftest.mjs', 'common/x.selftest.mjs', True),
        ('[ab].js', '[ab].js', True),
        ('[ab].js', 'a.js', False),
        ('**', 'any/thing/at/all', True),
        ('*.md', 'docs/a.md', False),
    ]

    def test_table(self):
        self.assertGreaterEqual(len(self.TABLE), 25)
        for pattern, path, want in self.TABLE:
            with self.subTest(pattern=pattern, path=path):
                self.assertEqual(pathmatch.match(path, pattern), want)

    def test_both_tools_use_it(self):
        import gate
        for pattern, path, want in self.TABLE:
            self.assertEqual(gate.matches(path, [pattern]), want, (pattern, path))
            self.assertEqual(worklist.path_matches(path, [pattern]), want, (pattern, path))


# ---- 5. proof logs ----
class ProofLogTest(unittest.TestCase):
    TABLE = [
        ('DONE 138 PASS, 0 FAIL\n', 'DONE', True),
        ('# tests 3\n# pass 3\n# fail 0\n', '# pass 3', True),
        ('suite 1464/1483 pass, 0 fail, 0 cancelled\n', 'pass', True),
        ('TEST_EXIT=0\n', 'TEST_EXIT=0', True),
        ('TEST_EXIT=0\nGUARDS_EXIT=1\n', 'TEST_EXIT=0', False),
        ('Ran 142 tests in 3.1s\n\nOK\n', 'OK', True),
        ('Ran 142 tests in 3.1s\n\nFAILED (failures=1)\n', 'Ran 142', False),
        ('', 'EXIT=0', False),
        ('building\ncompiling\nwrote 12 files\n', 'EXIT=0', False),
        ('# pass 2\n# fail 1\n', '# pass 2', False),
        ('12 passed, 2 failed\nEXIT=0\n', 'EXIT=0', False),
        ('12 passed, 0 failed\nEXIT=0\n', 'EXIT=0', True),
        ('test a ... FAIL\nEXIT=0\n', 'EXIT=0', False),
        ('failures=0\nEXIT=0\n', 'EXIT=0', True),
        ('10 FAIL\nEXIT=0\n', 'EXIT=0', False),
    ]

    def test_table(self):
        with tempfile.TemporaryDirectory() as d:
            for n, (text, marker, ok) in enumerate(self.TABLE):
                p = Path(d) / ('log%d.txt' % n)
                p.write_text(text, encoding='utf-8')
                with self.subTest(log=text, marker=marker):
                    reason = worklist.check_log(str(p), marker)
                    self.assertEqual(reason is None, ok, reason)


# ---- 6. set-base ----
class SetBaseTest(Base):
    def setUp(self):
        super().setUp()
        self.app_master = make_repo(self.app)
        self.server = self.root / 'server'
        self.server_master = make_repo(self.server)
        self.env['AUTOPILOT_SERVER_REPO'] = str(self.server)
        self.write_list([], base={'app': None, 'server': None})

    def base(self):
        return json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))['base']

    def test_writes_master_tips_then_refuses_overwrite(self):
        code, out = self.tool('worklist.py', 'set-base')
        self.assertEqual(code, 0, out)
        self.assertEqual(self.base(), {'app': self.app_master, 'server': self.server_master})
        newer = commit(self.app, {'b': 'b\n'}, 'more')
        code, out = self.tool('worklist.py', 'set-base')
        self.assertEqual(code, 1, out)
        self.assertIn('--force', out)
        self.assertEqual(self.base()['app'], self.app_master)
        code, out = self.tool('worklist.py', 'set-base', '--force')
        self.assertEqual(code, 0, out)
        self.assertEqual(self.base()['app'], newer)

    def test_uses_where_the_weekend_line_left_master(self):
        git(self.app, 'checkout', '-q', '-b', 'weekend')
        commit(self.app, {'w': 'w\n'}, 'on weekend')
        git(self.app, 'checkout', '-q', 'master')
        commit(self.app, {'m': 'm\n'}, 'on master later')
        code, out = self.tool('worklist.py', 'set-base')
        self.assertEqual(code, 0, out)
        self.assertEqual(self.base()['app'], self.app_master)
        self.assertIn('left master', out)

    def test_given_commit_must_exist(self):
        code, out = self.tool('worklist.py', 'set-base', '--app', 'feedfacefeedface')
        self.assertEqual(code, 1, out)
        self.assertEqual(self.base(), {'app': None, 'server': None})


# ---- 8. the Monday report passes its own plain-words check ----
class ReportPlainTest(Base):
    def test_report_of_a_small_state_is_plain(self):
        make_repo(self.app)
        self.env['AUTOPILOT_SERVER_REPO'] = str(self.root / 'no-server')
        saved = self.adir / 'state' / 'goal-read.txt'
        saved.write_text('goal: none\n', encoding='utf-8')
        self.write_list([
            {'id': 'app-dates', 'title': 'Dates by the patterns set in Windows', 'repo': 'app', 'colour': 'green',
             'done_means': 'dates follow Windows', 'state': 'todo', 'attempts': 0},
            {'id': 'app-poster-lock', 'title': 'The lock on a poster', 'repo': 'app', 'colour': 'green',
             'done_means': 'the lock says why', 'state': 'parked', 'attempts': 2, 'parked_why': 'the build broke twice'},
        ])
        for args in (['--kind', 'finding', '--text', 'the menu jumps when a row is added'],
                     ['--kind', 'question', '--text', 'which wording for the lock'],
                     ['--kind', 'note', '--text', 'the goal of the server chat is cleared', '--read-from', str(saved)],
                     ['--kind', 'note', '--text', 'the nightly run finished', '--reported-by', 'the server chat']):
            code, out = self.tool('ledger.py', 'add', '--who', 'coordinator', '--source', 'a look at the app', *args)
            self.assertEqual(code, 0, out)
        self.tool('ledger.py', 'set', 'L0002', '--state', 'yours', '--ref', 'the confirm page')
        (self.adir / 'state' / 'watch.log').write_text(json.dumps(
            {'at': '2026-11-14T10:00:00+01:00', 'results': [{'check': 'owner-stop', 'ok': None, 'line': 'could not reach GitHub to read the owner\'s stop'},
                                                            {'check': 'heartbeat', 'ok': False, 'line': 'the coordinator has been silent for 50 min'}],
             'stop_was_set': False, 'stop_set_now': 'heartbeat'}) + '\n', encoding='utf-8')
        out_md = self.root / 'report.md'
        code, out = self.tool('report.py', 'build', '--out', str(out_md))
        self.assertEqual(code, 0, out)
        text = out_md.read_text(encoding='utf-8')
        self.assertIn('entry 3', text)
        self.assertIn('the heartbeat check stopped the work', text)
        code, out = self.tool('report.py', 'plain-check', str(out_md))
        self.assertEqual(code, 0, out + '\n' + text)


# ---- 9. the packing tools honour AUTOPILOT_DIR ----
class PackingDirTest(Base):
    def test_make_bundle_and_preflight_read_the_practice_folder(self):
        code = ('import make_bundle as mb, json; print(json.dumps({"a": str(mb.AUTOPILOT), "i": str(mb.INCLUDE_FILE), '
                '"r": str(mb.APP_ROOT)}))')
        r = subprocess.run([sys.executable, '-c', code], capture_output=True, text=True, cwd=str(TOOLS), env=self.env, timeout=60)
        got = json.loads(r.stdout)
        self.assertEqual(Path(got['a']), self.adir.resolve())
        self.assertEqual(Path(got['i']), TOOLS.parent / 'bundle-include.json')
        self.assertEqual(Path(got['r']), TOOLS.parents[3])
        r = subprocess.run([sys.executable, '-c', 'import preflight; print(preflight.mb.AUTOPILOT)'], capture_output=True,
                           text=True, cwd=str(TOOLS), env=self.env, timeout=60)
        self.assertEqual(Path(r.stdout.strip()), self.adir.resolve(), r.stderr)


# ---- 10, 11. the new breakers and the numbers from the config ----
class BreakerTest(Base):
    def setUp(self):
        super().setUp()
        import watcher
        self.w = watcher
        self.saved = os.environ.get('AUTOPILOT_DIR')
        os.environ['AUTOPILOT_DIR'] = str(self.adir)
        self.server = self.root / 'server'
        self.pool = self.server / 'data' / 'harness' / 'local' / 'daytona' / 'pool'
        self.pool.mkdir(parents=True)
        self.now = datetime.fromisoformat('2026-11-14T10:00:00+01:00')
        self.ctx = {'now': self.now, 'repos': {'app': str(TOOLS.parents[3]), 'server': str(self.server)}}

    def tearDown(self):
        if self.saved is None:
            os.environ.pop('AUTOPILOT_DIR', None)
        else:
            os.environ['AUTOPILOT_DIR'] = self.saved
        super().tearDown()

    def config(self, **kw):
        (self.adir / 'config.json').write_text(json.dumps(kw), encoding='utf-8')

    def test_disk_room(self):
        self.config(disk_min_gb_system=0, disk_min_gb_data=0)
        ok, line = self.w.check_disk(self.ctx)
        self.assertTrue(ok, line)
        self.config(disk_min_gb_system=10 ** 9, disk_min_gb_data=0)
        ok, line = self.w.check_disk(self.ctx)
        self.assertFalse(ok)
        self.assertIn('nearly full', line)

    def suspended(self, **hours_ago):
        rec = {a: {'t': self.now.timestamp() - h * 3600, 'local': 'then', 'msg': 'Organization is suspended'}
               for a, h in hours_ago.items()}
        (self.pool / 'suspended.json').write_text(json.dumps(rec), encoding='utf-8')

    def test_rented_accounts_suspended(self):
        ok, line = self.w.check_rented(self.ctx)
        self.assertTrue(ok, line)
        self.suspended(a5=1)
        ok, line = self.w.check_rented(self.ctx)
        self.assertTrue(ok, line)
        self.assertIn('a5', line)
        self.suspended(a5=1, a6=2)
        ok, line = self.w.check_rented(self.ctx)
        self.assertFalse(ok)
        self.assertIn('suspended', line)
        self.suspended(a5=1, a6=7)  # older than 6 hours: no longer counts
        ok, line = self.w.check_rented(self.ctx)
        self.assertTrue(ok, line)
        self.config(rented_accounts=['a5'])
        ok, line = self.w.check_rented(self.ctx)
        self.assertFalse(ok)

    def test_rented_without_server_repo_could_not_run(self):
        ok, line = self.w.check_rented({'now': self.now, 'repos': {'app': 'x'}})
        self.assertIsNone(ok)

    def test_chats_in_work(self):
        # the parallel weekend's default is 13 (R402); a config may set fewer
        items = [{'id': 'i%d' % n, 'state': 'doing', 'started_by': 'chat-%d' % n} for n in range(5)]
        self.write_list(items)
        self.assertTrue(self.w.check_chats(self.ctx)[0])
        self.config(chats_in_work_max=4)
        ok, line = self.w.check_chats(self.ctx)
        self.assertFalse(ok)
        self.assertIn('5 chats', line)
        self.config(chats_in_work_max=5)
        ok, line = self.w.check_chats(self.ctx)
        self.assertTrue(ok, line)

    def test_numbers_from_the_config(self):
        (self.adir / 'state' / 'heartbeat.json').write_text(json.dumps({'coordinator': {'at': (self.now - timedelta(minutes=50)).isoformat()}}),
                                                           encoding='utf-8')
        ok, line = self.w.check_heartbeat(self.ctx)
        self.assertFalse(ok)
        self.assertIn('older than 45 min', line)
        self.config(heartbeat_max_min=90)
        ok, line = self.w.check_heartbeat(self.ctx)
        self.assertTrue(ok, line)
        self.config(heartbeat_max_min='lots')  # not a number: the default stays
        self.assertEqual(self.w.limit('heartbeat_max_min'), 45)

    def test_the_breakers_run_in_the_watcher(self):
        names = [c for c, _ in self.w.CHECKS]
        for c in ('disk', 'rented', 'chats'):
            self.assertIn(c, names)


if __name__ == '__main__':
    unittest.main()
