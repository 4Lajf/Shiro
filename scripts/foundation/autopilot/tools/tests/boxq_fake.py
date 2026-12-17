"""A fake of every outside call boxq makes (git, the tools, ssh, the provider, the disk, the ledger), for its tests."""
import json
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import boxq  # noqa: E402

FIX = Path(__file__).resolve().parent / 'fixtures' / 'boxq'
SHA = '638ff2cfe6f7b605609bf151da18b58582f84935'
SHA2 = '28842cf1aaaabbbbccccddddeeeeffff00001111'
TREE = 'a' * 40
TOOLS_SHA = '2978a0b7' + '0' * 32
PIN = {'commit': SHA, 'kind': 'index', 'shiruSource': '201cc3e0977df22d22b65c4826680acf9562b11d',
       'digest': '3e9cbeece25a19e3f58cd3289914a5492bb8bc16061a43a6929aa7cf49102671'}
MANIFEST_SAME = {'commit': PIN['shiruSource'], 'digest': PIN['digest'], 'files': []}
MANIFEST_NEW = {'commit': '9999999999999999999999999999999999999999', 'digest': 'b' * 64, 'files': []}


class Fake(boxq.Outside):
    def __init__(self):
        self.calls, self.spawned, self.killed, self.deleted, self.ledger, self.server_calls = [], [], [], [], [], []
        self.alive_pids = set()
        self.machines_by = {'a5': [], 'a6': []}
        self.broken = set()
        self.free = 500.0
        self.next_pid = 1000
        self.show = {'config/shiru-commit.json': json.dumps(PIN), 'src/shiru/MANIFEST.json': json.dumps(MANIFEST_SAME)}
        self.status = (0, '')
        self.server_replies = []   # (substring of the script, rc, out), first match wins
        self.on_spawn = None

    def run(self, argv, cwd=None, env=None, timeout=600, stdin_text=None):
        self.calls.append(list(argv))
        if 'tools/daytona/server_job.sh' in argv and 'status' in argv:
            return self.status
        return 0, ''

    def git(self, repo, *args, timeout=300):
        self.calls.append(['git', str(repo)] + list(args))
        if args[:2] == ('worktree', 'add'):
            Path(args[3]).mkdir(parents=True, exist_ok=True)
            return 0, ''
        if args[:2] == ('worktree', 'remove'):
            shutil.rmtree(args[3], ignore_errors=True)
            return 0, ''
        if args[0] == 'worktree':
            return 0, ''
        if args[0] == 'show':
            key = args[1].split(':', 1)[1]
            return (0, self.show[key]) if key in self.show else (128, 'fatal: no such path')
        return 0, ''

    def spawn(self, argv, env, log):
        pid = self.next_pid
        self.next_pid += 1
        self.alive_pids.add(pid)
        spec = json.loads(Path(argv[-1]).read_text(encoding='utf-8'))
        rec = {'argv': argv, 'env': env, 'spec': spec, 'pid': pid}
        self.spawned.append(rec)
        if self.on_spawn:
            self.on_spawn(self, rec)
        return {'pid': pid, 'start': 1.0}

    def alive(self, pid, start):
        return pid in self.alive_pids

    def kill_tree(self, pid):
        self.killed.append(pid)
        self.alive_pids.discard(pid)
        return 0

    def machines(self, account, keyfile):
        if account in self.broken:
            raise RuntimeError('listing broken')
        return list(self.machines_by.get(account, []))

    def delete_machines(self, account, keyfile, ids):
        self.deleted.append((account, sorted(ids)))
        self.machines_by[account] = [m for m in self.machines_by.get(account, []) if m['id'] not in ids]
        return 0

    def server(self, script, timeout=180):
        self.server_calls.append(script)
        for sub, rc, out in self.server_replies:
            if sub in script:
                return rc, out
        if 'df -Pk' in script:
            return 0, '52428800\n'   # 50 GB free
        return 0, ''

    def free_gb(self, path):
        return self.free

    def ledger_add(self, text, source):
        self.ledger.append(text)
        return 0

    # helpers for the tests
    def finish(self, rec, rc, fixture=None, log=None, into=None):
        """The runner of `rec` ends: the fixture's files land in `into` (the attempt's output), its log and exit code
        are written."""
        target = Path(into) if into else None
        if fixture and target is not None:
            src = FIX / fixture
            target.mkdir(parents=True, exist_ok=True)
            for f in src.rglob('*'):
                if f.is_file():
                    d = target / f.relative_to(src)
                    d.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(f, d)
        Path(rec['spec']['log']).write_text(log or '', encoding='utf-8')
        Path(rec['spec']['rc_file']).write_text(json.dumps({'rc': rc, 'ended': '2026-11-14T10:00:00+00:00'}), encoding='utf-8')
        self.alive_pids.discard(rec['pid'])


class Base(unittest.TestCase):
    """A fresh kit folder, server repo, worktree and output roots per test; the clock fixed by AUTOPILOT_NOW."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.adir = t / 'kit'
        (self.adir / 'state').mkdir(parents=True)
        (t / 'server').mkdir()
        pool = t / 'pool.env'
        pool.write_text('SHIRU_POOL_ACCOUNTS=a5,a6\nSHIRU_POOL_KEYFILES=a5:key-5,a6:key-6\nBOXQ_ONLY=1\n', encoding='utf-8')
        env = {'AUTOPILOT_DIR': str(self.adir), 'AUTOPILOT_SERVER_REPO': str(t / 'server'), 'BOXQ_WT_ROOT': str(t / 'wt'),
               'BOXQ_OUT_ROOT': str(t / 'out'), 'BOXQ_AB_OUT': str(t / 'ab'), 'SHIRU_POOL_ENV': str(pool),
               'AUTOPILOT_NOW': '2026-11-14T09:00:00+00:00'}
        self.env = mock.patch.dict(os.environ, env)
        self.env.start()
        for k in ('SHIRU_POOL_ACCOUNTS', 'SHIRU_POOL_KEYFILES', 'BOXQ_UPLOAD_MB_S', 'BOXQ_QUOTA_VCPU', 'AUTOPILOT_CHAT'):
            os.environ.pop(k, None)
        self.fake = Fake()
        self.q = boxq.Queue(self.fake, self.adir)

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def at(self, when):
        os.environ['AUTOPILOT_NOW'] = when

    def submit(self, kind='suite', commit=SHA, tree=TREE, item='p1', **args):
        if kind == 'fullcheck':
            args.setdefault('prev_side', 's7757bc1b')   # server-gate.sh refuses a check without --prev-side
        if kind in ('selftests', 'suite', 'compose', 'load'):
            args.setdefault('tools_commit', TOOLS_SHA)   # their tools run from the pinned tools commit
        jid, line = self.q.submit(kind, 'server', commit, args, item=item, tree=tree, full_commit=commit)
        self.assertIsNotNone(jid, line)
        return jid

    def tick(self):
        self.q.lines = []
        self.q._live = {}
        return self.q.tick()

    def result(self, jid):
        return boxq.read_json(self.q.p('done', jid, 'result.json'))

    def running(self, jid):
        return boxq.read_json(self.q.p('running', jid + '.json'))

    def queued(self, jid):
        return boxq.read_json(self.q.p('in', jid + '.json'))

    def last(self):
        return self.fake.spawned[-1]

    def finish_last(self, rc, fixture=None, log=None, into=None):
        rec = self.last()
        job = None
        for j in self.q.jobs('running'):
            if (j.get('attempt') or {}).get('rc_file') == rec['spec']['rc_file']:
                job = j
        out = into or (job['attempt']['out'] if job else None)
        self.fake.finish(rec, rc, fixture, log, into=out)
