"""Tests for status.py. Every run is on temporary folders (a kit folder, two git repos, a pool record, a chats folder),
never on the real repos, the real chats or the kit's real state folder."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import status  # noqa: E402

GIT_ENV = {'GIT_AUTHOR_NAME': 't', 'GIT_AUTHOR_EMAIL': 't@t', 'GIT_COMMITTER_NAME': 't', 'GIT_COMMITTER_EMAIL': 't@t',
           'GIT_CONFIG_NOSYSTEM': '1'}

REGISTRY = """# 04. All open work, one list

## A. To build: 2 tasks, 2 registry items

### app-one · The first task
- **1.1 First item** text.

### server-two · The second task
- **1.2 Second item** text.

## B. To build after your answer: 1 tasks, 1 registry items

### app-three · The third task
- **2.1 Third item** text.

## C. To read or measure: 0 tasks, 0 registry items

## D. Set-up before the weekend, not weekend work: 1 registry items
- **3.1 Set-up item** text.
"""


def iso(t):
    return t.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')


def git(repo, *args):
    env = dict(os.environ, **GIT_ENV)
    subprocess.run(['git', '-C', str(repo)] + list(args), check=True, capture_output=True, env=env)


def make_repo(path):
    path.mkdir(parents=True)
    git(path, 'init', '-q', '-b', 'master')
    (path / 'a.txt').write_text('a\n', encoding='utf-8')
    git(path, 'add', 'a.txt')
    git(path, 'commit', '-q', '-m', 'one')
    # a branch whose content is on master (the same change, committed again on master)
    git(path, 'checkout', '-q', '-b', 'landed')
    (path / 'b.txt').write_text('b\n', encoding='utf-8')
    git(path, 'add', 'b.txt')
    git(path, 'commit', '-q', '-m', 'b on a branch')
    git(path, 'checkout', '-q', 'master')
    (path / 'b.txt').write_text('b\n', encoding='utf-8')
    git(path, 'add', 'b.txt')
    git(path, 'commit', '-q', '-m', 'b on master')
    # a branch that is not on master
    git(path, 'checkout', '-q', '-b', 'open-work')
    (path / 'c.txt').write_text('c\n', encoding='utf-8')
    git(path, 'add', 'c.txt')
    git(path, 'commit', '-q', '-m', 'c')
    git(path, 'checkout', '-q', 'master')


def chat_record(path, first, last, compacts, title):
    lines = [{'type': 'custom-title', 'customTitle': title, 'sessionId': 's'},
             {'type': 'user', 'timestamp': iso(first), 'message': {'content': 'hello'}},
             # only quotes the words: escaped inside the text, never counted
             {'type': 'user', 'timestamp': iso(first), 'message': {'content': 'count "subtype":"compact_boundary" records'}}]
    for n in range(compacts):
        lines.append({'type': 'system', 'subtype': 'compact_boundary', 'content': 'Conversation compacted',
                      'timestamp': iso(first + (last - first) * (n + 1) / (compacts + 1))})
        lines.append({'type': 'assistant', 'timestamp': iso(first), 'message': {'content': 'x' * 5000}})
    lines.append({'type': 'assistant', 'timestamp': iso(last), 'message': {'content': 'bye'}})
    path.write_text(''.join(json.dumps(l, separators=(',', ':')) + '\n' for l in lines), encoding='utf-8')


def listing(root):
    return sorted((str(p.relative_to(root)), p.stat().st_mtime_ns if p.is_file() else 0) for p in Path(root).rglob('*')
                  if '.git' not in p.parts)


class StatusTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.app, self.server = t / 'Projekty' / 'Shiru', t / 'Projekty' / 'anime-release-index'
        make_repo(self.app)
        make_repo(self.server)
        self.kit = self.app / 'docs' / 'foundation' / 'autopilot'
        self.kit.mkdir(parents=True)
        items = [{'id': 'app-one', 'colour': 'green', 'state': 'todo'},
                 {'id': 'server-two', 'colour': 'green', 'state': 'doing'},
                 {'id': 'app-three', 'colour': 'never', 'state': 'parked'}]
        (self.kit / 'weekend-list.json').write_text(json.dumps({'items': items}), encoding='utf-8')
        (self.kit.parent / '04-open-work.md').write_text(REGISTRY, encoding='utf-8')
        now = datetime.now().astimezone()
        self.now = now
        self.chats = t / 'projects'
        self.app_chats = status.chat_folder(self.chats, self.app)
        self.server_chats = status.chat_folder(self.chats, self.server)
        self.app_chats.mkdir(parents=True)
        self.server_chats.mkdir(parents=True)
        chat_record(self.app_chats / 'aaaaaaaa-old.jsonl', now - timedelta(hours=15), now - timedelta(minutes=2), 2,
                    'Coordinator')
        chat_record(self.app_chats / 'bbbbbbbb-new.jsonl', now - timedelta(hours=1), now - timedelta(minutes=5), 0,
                    'Fresh side chat')
        # a record 3 hours old is not in use, however old or often compacted the chat is (the case of 14 Nov 17:34:
        # chats whose last record was 13:57 were marked "in use")
        chat_record(self.app_chats / 'eeeeeeee-waiting.jsonl', now - timedelta(hours=26), now - timedelta(hours=3), 3,
                    'Waiting side chat')
        chat_record(self.server_chats / 'cccccccc-day.jsonl', now - timedelta(hours=30), now - timedelta(minutes=7), 1,
                    'Server main')
        chat_record(self.server_chats / 'dddddddd-idle.jsonl', now - timedelta(hours=40), now - timedelta(hours=20), 5,
                    'Idle since yesterday')
        pool = self.server / 'data' / 'harness' / 'local' / 'daytona' / 'pool'
        pool.mkdir(parents=True)
        ts = now.timestamp()
        led = [{'t': ts - 600, 'ev': 'create', 'id': 'm1', 'account': 'a5', 'job': 'ri-suite-bq0123456789-ab-1'},
               {'t': ts - 500, 'ev': 'create', 'id': 'm2', 'account': 'a6', 'job': 'ri-selftests-master-x'},
               {'t': ts - 400, 'ev': 'create', 'id': 'm3', 'account': 'a6', 'job': 'ri-selftests-master-x'},
               {'t': ts - 300, 'ev': 'delete', 'id': 'm3', 'account': 'a6', 'job': 'ri-selftests-master-x'}]
        (pool / 'ledger.jsonl').write_text(''.join(json.dumps(e) + '\n' for e in led), encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def run_status(self, *args):
        env = {k: v for k, v in os.environ.items() if not k.startswith(('AUTOPILOT_', 'STATUS_', 'SHIRU_POOL'))}
        env.update({'AUTOPILOT_DIR': str(self.kit), 'AUTOPILOT_APP_REPO': str(self.app),
                    'AUTOPILOT_SERVER_REPO': str(self.server), 'STATUS_CHATS_ROOT': str(self.chats),
                    'SHIRU_POOL_ENV': str(self.kit / 'pool.env')})
        p = subprocess.run([sys.executable, '-I', str(TOOLS / 'status.py')] + list(args), capture_output=True,
                           text=True, encoding='utf-8', env=env, timeout=120)
        return p.returncode, p.stdout + p.stderr

    def test_every_source_read(self):
        before = listing(self.tmp.name)
        rc, out = self.run_status()
        self.assertEqual(rc, 0, out)
        self.assertIn('Every source was read.', out)
        lines = out.splitlines()
        # the flag lines come first: in use and compacted twice; in use and over 24 h; not the idle one
        self.assertTrue(lines[1].startswith('start a fresh chat for "Coordinator" (app repo): compacted 2 times'), out)
        self.assertTrue(any(l.startswith('start a fresh chat for "Server main" (server repo): 30 h') for l in lines[1:3]), out)
        self.assertNotIn('start a fresh chat for "Idle since yesterday"', out)
        self.assertNotIn('start a fresh chat for "Fresh side chat"', out)
        self.assertIn('compacted 5 times', out)   # the idle one is listed, not flagged
        self.assertNotIn('start a fresh chat for "Waiting side chat"', out)
        in_use = sorted(l.split('"')[1] for l in lines if l.startswith('  "') and '(in use)' in l)
        self.assertEqual(in_use, ['Coordinator', 'Fresh side chat', 'Server main'], out)
        waiting = [l for l in lines if l.startswith('  "Waiting side chat"')]
        self.assertEqual(len(waiting), 1, out)
        self.assertIn('compacted 3 times', waiting[0])
        # each fact line names where and when it was read
        facts = lines[1:lines.index('Sources:')]
        heads = ('', 'What runs where', 'Branches', 'Chats')
        for l in facts:
            if l not in heads:
                self.assertRegex(l, r'  \[[^\]]+, read \d\d:\d\d\]$', l)
        self.assertGreater(len([l for l in facts if l not in heads]), 20)
        self.assertIn('Weekend tasks: 3 in all', out)
        self.assertIn('To build (green): 2: doing 1, todo 1', out)
        self.assertIn('To build after your answer (never): 1: parked 1', out)
        self.assertIn('Open work: 3 tasks, 4 registry items (counted in the page)', out)
        self.assertIn('D. Set-up before the weekend, not weekend work: 1 registry items', out)
        self.assertIn('Job queue boxq state: its state folder does not exist', out)
        self.assertIn('Rented machines: 2 created in the last 24 h with no delete line', out)
        self.assertIn('for ri-suite-bq0123456789-ab-1', out)
        self.assertIn('a queue job whose queue folder was not read', out)
        self.assertIn('1 on a6 for ri-selftests-master-x', out)
        self.assertIn('Rented machines alive at the provider: not read', out)
        self.assertIn('Branches of the app repo not on master: 1', out)
        self.assertIn('not on master: open-work (', out)
        self.assertIn('on master by content, the branch still exists: landed (', out)
        self.assertIn('Chats of the app repo with a record in the last 48 h: 3', out)
        self.assertIn('Chats of the server repo with a record in the last 48 h: 2', out)
        self.assertEqual(listing(self.tmp.name), before, 'the command wrote or changed a file')

    def test_a_missing_source_is_named_and_fails(self):
        (self.kit / 'weekend-list.json').unlink()
        rc, out = self.run_status()
        self.assertEqual(rc, 1, out)
        self.assertIn('NOT READ: weekend-list.json', out)
        self.assertNotIn('Weekend tasks:', out)
        self.assertIn('1 source(s) could not be read', out)
        self.assertNotIn('Every source was read', out)
        self.assertIn('Open work: 3 tasks', out)   # the other sources are still read

    def test_a_missing_chat_folder_and_pool_record_fail(self):
        for f in self.server_chats.iterdir():
            f.unlink()
        self.server_chats.rmdir()
        (self.server / 'data' / 'harness' / 'local' / 'daytona' / 'pool' / 'ledger.jsonl').unlink()
        rc, out = self.run_status()
        self.assertEqual(rc, 1, out)
        self.assertIn('NOT READ: chat folder of the server repo', out)
        self.assertIn('NOT READ: pool record', out)
        self.assertNotIn('Rented machines: ', out)
        self.assertIn('2 source(s) could not be read', out)

    def test_a_queue_given_with_its_kit_folder(self):
        q = Path(self.tmp.name) / 'practice-kit'
        for d in ('in', 'running', 'done'):
            (q / 'state' / 'boxq' / d).mkdir(parents=True)
        job = {'id': '0123456789abcdef', 'kind': 'suite', 'item': 'server-two', 'commit': 'f' * 40, 'state': 'running',
               'attempt': {'account': 'a5', 'started': iso(self.now - timedelta(minutes=10)), 'limit_min': 40}}
        (q / 'state' / 'boxq' / 'running' / (job['id'] + '.json')).write_text(json.dumps(job), encoding='utf-8')
        before = listing(self.tmp.name)
        rc, out = self.run_status('--queue', str(q))
        self.assertEqual(rc, 0, out)
        self.assertIn('Job queue boxq state 1: boxq: 0 queued, 1 running, 0 done', out)
        self.assertIn('running: 0123456789abcdef suite of item server-two', out)
        self.assertIn('Job queue boxq state 1: its running jobs use a5', out)
        self.assertIn('a job of a queue read above', out)
        self.assertEqual(listing(self.tmp.name), before, 'the command wrote or changed a file')

    def test_bad_usage(self):
        rc, out = self.run_status('--no-such-option')
        self.assertEqual(rc, 3, out)


class CompactionStreamTest(unittest.TestCase):
    def test_counts_across_chunk_edges(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / 'c.jsonl'
            now = datetime.now().astimezone()
            chat_record(p, now - timedelta(hours=3), now, 3, 'x')
            old = status.CHUNK
            try:
                for size in (7, 64, 1000, 1 << 20):
                    status.CHUNK = size
                    with open(p, 'rb') as f:
                        self.assertEqual(status.compactions(f), 3, size)
            finally:
                status.CHUNK = old


if __name__ == '__main__':
    unittest.main()
