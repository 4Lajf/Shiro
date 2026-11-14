"""Shared set-up for the train tests: a throwaway server repo (with a src/shiru copy and its MANIFEST), an app repo,
a bare remote for each, an autopilot folder, and a fake job queue (boxq.py's submit, as the train calls it) that
answers at once with the class a test asks for. Never the real repos, the real queue or a rented machine."""
import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import datetime
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
TRAIN = TOOLS / 'train.py'
WORKLIST = TOOLS / 'worklist.py'
GATE = TOOLS / 'gate.py'

FAKE_BOXQ = r'''
import hashlib, json, os, subprocess, sys
from pathlib import Path
a = sys.argv[1:]
adir = Path(os.environ['AUTOPILOT_DIR'])
done_root = adir / 'state' / 'boxq' / 'done'
pending_p = adir / 'fake-boxq-pending.json'
if a and a[0] == 'cancel':
    job, why = a[1], dict(zip(a[2::2], a[3::2])).get('--why', '')
    with open(adir / 'fake-boxq-cancels.jsonl', 'a', encoding='utf-8') as f:
        f.write(json.dumps({'job': job, 'why': why}) + '\n')
    d = done_root / job
    if (d / 'result.json').exists():
        print('job %s already has a result' % job); sys.exit(0)
    d.mkdir(parents=True, exist_ok=True)
    (d / 'result.json').write_text(json.dumps({'id': job, 'class': 'infra', 'detail': 'cancelled: ' + why,
                                               'cancelled': True}), encoding='utf-8')
    print('job %s cancelled before it started' % job); sys.exit(0)
if not a or a[0] != 'submit':
    print('fake boxq: only submit and cancel'); sys.exit(3)
args, extra, i = {}, {}, 1
while i + 1 < len(a):
    if a[i] == '--arg':
        k, _, v = a[i + 1].partition('=')
        extra[k] = v
    else:
        args[a[i]] = a[i + 1]
    i += 2
plan_p = adir / 'fake-boxq.json'
plan = json.loads(plan_p.read_text(encoding='utf-8')) if plan_p.exists() else {}
kind, item, commit = args['--kind'], args['--item'], args['--commit']
# Like the real queue (boxq.py job_id): the id is a hash of the kind, the repo, the commit's tree and the job's settings
# (--arg, a replay's control, a full check's previous place); the same job asked again prints the same id and runs
# nothing new. Only --arg again=N makes a new job of the same content.
repo = os.environ.get('AUTOPILOT_APP_REPO' if args.get('--repo') == 'app' else 'AUTOPILOT_SERVER_REPO') or '.'
r = subprocess.run(['git', '-C', repo, 'rev-parse', commit + '^{tree}'], capture_output=True, text=True)
tree = r.stdout.strip() if r.returncode == 0 and r.stdout.strip() else commit
settings = dict(extra)
if kind == 'replay' and args.get('--control'):
    settings.setdefault('ctl', args['--control'])
if kind == 'fullcheck' and args.get('--prev'):
    settings.setdefault('prev', args['--prev'])
blob = json.dumps([kind, args.get('--repo', 'server'), tree, sorted(settings.items())])
job = '%s-%s' % (kind, hashlib.sha256(blob.encode('utf-8')).hexdigest()[:12])
pending = json.loads(pending_p.read_text(encoding='utf-8')) if pending_p.exists() else []
old = done_root / job / 'result.json'
reused = old.exists() or job in pending
with open(adir / 'fake-boxq-submits.jsonl', 'a', encoding='utf-8') as f:
    f.write(json.dumps(dict(args, job=job, args=extra, reused=reused)) + '\n')
if old.exists():
    print('(already done: %s; --arg again=N for a new run) %s' % (json.loads(old.read_text(encoding='utf-8')).get('class'), job))
    sys.exit(0)
if job in pending:
    print('(already queued) %s' % job); sys.exit(0)
cls = plan.get('%s:%s' % (item, kind), plan.get(kind, 'passed'))
if cls == 'pending':
    pending_p.write_text(json.dumps(pending + [job]), encoding='utf-8')
else:
    d = adir / 'state' / 'boxq' / 'done' / job
    d.mkdir(parents=True, exist_ok=True)
    res = {'id': job, 'kind': kind, 'class': cls, 'detail': {}, 'log': '', 'account': 'a6',
           'started': '', 'ended': '', 'spend_usd': 0}
    h = plan.get('%s:%s:hash' % (item, kind))
    if h:
        res['rows_hash'] = h
    res.update(plan.get('%s:%s:extra' % (item, kind)) or {})   # more result fields (e.g. an apptest's windows_only)
    (d / 'result.json').write_text(json.dumps(res), encoding='utf-8')
print('submitted job', job)
'''


def manifest(files, commit='c' * 40, tests=None, packages=None, directory=None):
    m = {'commit': commit, 'files': sorted(files), 'tests': tests or [], 'skippedTests': [], 'packages': packages or {},
         'unresolved': [], 'digest': ''}
    if directory is not None:
        h = hashlib.sha256()
        for f in sorted(files):
            body = (Path(directory) / f).read_bytes().replace(b'\r\n', b'\n')
            h.update(('%s\0%s\n' % (f, hashlib.sha256(body).hexdigest())).encode('utf-8'))
        m['digest'] = h.hexdigest()
    return json.dumps(m, indent=1)


class TrainCase(unittest.TestCase):
    """Builds both repos and the folder; helpers run the tools as their own processes."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        cfg = t / 'gitconfig'
        cfg.write_text('[user]\n\tname = Test\n\temail = test@example.invalid\n[safe]\n\tdirectory = *\n'
                       '[init]\n\tdefaultBranch = master\n[core]\n\tautocrlf = false\n', encoding='utf-8')
        self.adir = t / 'ap'
        (self.adir / 'state').mkdir(parents=True)
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=str(cfg), GIT_CONFIG_NOSYSTEM='1', AUTOPILOT_DIR=str(self.adir))
        for k in ('AUTOPILOT_NOW', 'AUTOPILOT_CHAT', 'AUTOPILOT_CLAUDE', 'AUTOPILOT_BOOT_AT'):
            self.env.pop(k, None)
        self.server = t / 'server'
        self.app = t / 'app'
        self.make_server()
        self.make_app()
        self.env['AUTOPILOT_SERVER_REPO'] = str(self.server)
        self.env['AUTOPILOT_APP_REPO'] = str(self.app)
        fake = t / 'fake_boxq.py'
        fake.write_text(FAKE_BOXQ, encoding='utf-8')
        self.env['AUTOPILOT_BOXQ'] = str(fake)
        self.items = []
        (self.adir / 'red-lines.json').write_text(json.dumps({'lines': []}), encoding='utf-8')
        self.config()
        self.watcher_round()
        for repo, name in ((self.server, 'server'), (self.app, 'app')):
            r = self.tool(GATE, 'install-hook', '--repo', str(repo), '--repo-name', name)
            self.assertEqual(r[0], 0, r[1])

    def tearDown(self):
        self.tmp.cleanup()

    # ---- repos ----
    def git(self, repo, *args, check=True):
        r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True, encoding='utf-8',
                           errors='replace', env=self.env, timeout=120)
        if check and r.returncode != 0:
            raise AssertionError('git %s: %s' % (' '.join(args), r.stderr))
        return r.stdout.strip()

    def write(self, repo, rel, text):
        p = Path(repo) / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        with open(p, 'w', encoding='utf-8', newline='') as f:
            f.write(text)

    def commit(self, repo, msg, files, remove=()):
        for rel, text in files.items():
            self.write(repo, rel, text)
        for rel in remove:
            self.git(repo, 'rm', '-q', rel)
        self.git(repo, 'add', '-A')
        self.git(repo, 'commit', '-q', '-m', msg)
        return self.git(repo, 'rev-parse', 'HEAD')

    def make_server(self):
        self.server.mkdir()
        self.git(self.server, 'init', '-q')
        d = self.server / 'src' / 'shiru'
        self.write(self.server, 'src/shiru/a.js', 'a\n')
        self.write(self.server, 'src/shiru/MANIFEST.json', manifest(['a.js'], directory=d))
        self.write(self.server, 'README.md', 'server\n')
        self.git(self.server, 'add', '-A')
        self.git(self.server, 'commit', '-q', '-m', 'start')
        self.server_base = self.git(self.server, 'rev-parse', 'HEAD')
        self.server_bare = Path(self.tmp.name) / 'server.git'
        subprocess.run(['git', 'init', '-q', '--bare', str(self.server_bare)], check=True, env=self.env)
        self.git(self.server, 'remote', 'add', 'origin', str(self.server_bare))
        self.git(self.server, 'branch', 'weekend')
        self.git(self.server, 'push', '-q', 'origin', 'master', 'weekend')

    def make_app(self):
        self.app.mkdir()
        self.git(self.app, 'init', '-q')
        self.write(self.app, 'package.json', '{\n  "name": "x",\n  "scripts": {\n    "dev": "x",\n'
                                             '    "test:seasonal": "node a.mjs && node b.mjs",\n'
                                             '    "test": "pnpm test:seasonal"\n  }\n}\n')
        self.write(self.app, 'src/a.js', 'a\n')
        self.git(self.app, 'add', '-A')
        self.git(self.app, 'commit', '-q', '-m', 'start')
        self.app_base = self.git(self.app, 'rev-parse', 'HEAD')
        self.app_bare = Path(self.tmp.name) / 'app.git'
        subprocess.run(['git', 'init', '-q', '--bare', str(self.app_bare)], check=True, env=self.env)
        self.git(self.app, 'remote', 'add', 'origin', str(self.app_bare))
        self.git(self.app, 'branch', 'weekend')
        self.git(self.app, 'push', '-q', 'origin', 'master', 'weekend')

    # ---- the folder ----
    def config(self, **extra):
        data = {'weekend_branch': 'weekend', 'freeze_main': True, 'remote': 'origin', 'require_review': True,
                'train_digest_cmd': [sys.executable, str(TRAIN), 'digest', '--dir', 'src/shiru']}
        data.update(extra)
        (self.adir / 'config.json').write_text(json.dumps(data), encoding='utf-8')

    def watcher_round(self):
        (self.adir / 'state' / 'watch.log').write_text(
            json.dumps({'at': datetime.now().astimezone().isoformat(timespec='seconds'), 'results': []}) + '\n',
            encoding='utf-8')

    def item(self, iid, repo='server', owner='server', paths=None, **kw):
        it = {'id': iid, 'title': iid, 'repo': repo, 'owner': owner, 'colour': 'green',
              'paths': paths or ['src/**', 'test/**', 'package.json'], 'may_touch_red': [], 'done_means': 'x',
              'proof_needed': 'commit', 'size_hours': 4, 'state': 'todo', 'attempts': 0,
              'proof_marker': 'GATE_EXIT=0' if repo == 'server' else ['TEST_EXIT=0', 'GUARDS_EXIT=0']}
        if owner == 'matcher':
            it['proof_marker'] = 'FULLCHECK_EXIT=0'
        it.update(kw)
        return it

    def write_list(self, items):
        self.items = items
        (self.adir / 'weekend-list.json').write_text(json.dumps(
            {'base': {'app': self.app_base, 'server': self.server_base}, 'items': items}, indent=1), encoding='utf-8')

    def list_items(self):
        return {i['id']: i for i in json.loads((self.adir / 'weekend-list.json').read_text(encoding='utf-8'))['items']}

    def plan(self, **kinds):
        (self.adir / 'fake-boxq.json').write_text(json.dumps(kinds), encoding='utf-8')

    def tool(self, path, *args, env=None):
        r = subprocess.run([sys.executable, str(path)] + [str(a) for a in args], capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=env or self.env, timeout=600)
        return r.returncode, r.stdout + r.stderr

    def train(self, *args, env=None):
        return self.tool(TRAIN, *args, env=env)

    def worklist(self, *args):
        return self.tool(WORKLIST, *args)

    # ---- an item's work ----
    def build_item(self, repo, iid, files, chat=None, base=None, remove=(), msg=None):
        """A worker's branch claude/<iid> from base (default: the weekend tip) with one commit."""
        chat = chat or ('%s-1' % ('server' if repo == self.server else 'app'))
        start = base or self.git(repo, 'rev-parse', 'weekend')
        self.git(repo, 'branch', '-f', 'claude/' + iid, start)
        self.git(repo, 'checkout', '-q', 'claude/' + iid)
        sha = self.commit(repo, msg or ('%s [item:%s]' % (iid, iid)), files, remove)
        self.git(repo, 'checkout', '-q', '--detach', 'master')
        return sha

    def start(self, iid, chat):
        code, out = self.worklist('start', iid, '--who', chat)
        self.assertEqual(code, 0, out)

    def review(self, repo, iid, base, tip, reviewer='review-1'):
        code, out = self.worklist('patch-id', '--repo', str(repo), '--base', base, '--head', tip)
        self.assertEqual(code, 0, out)
        pid = out.strip().splitlines()[-1]
        d = self.adir / 'state' / 'reviews'
        d.mkdir(parents=True, exist_ok=True)
        (d / ('%s.md' % iid)).write_text('patch: %s\nreviewer: %s\n\nVERDICT: PASS\n' % (pid, reviewer), encoding='utf-8')
        return pid

    def join(self, iid, chat, expect=0):
        code, out = self.train('join', iid, '--who', chat, '--covers-not', 'the live server', '--branch', 'claude/' + iid)
        if expect is not None:
            self.assertEqual(code, expect, out)
        return code, out

    def ready_item(self, repo, iid, files, chat, remove=(), base=None):
        """Built, started, reviewed and joined."""
        self.start(iid, chat)
        start = base or self.git(repo, 'rev-parse', 'weekend')
        tip = self.build_item(repo, iid, files, chat, base=start, remove=remove)
        self.review(repo, iid, start, tip)
        return self.join(iid, chat)

    def finish_job(self, job, cls='passed'):
        """A pending fake job ends with this class (its result.json appears)."""
        d = self.adir / 'state' / 'boxq' / 'done' / job
        d.mkdir(parents=True, exist_ok=True)
        (d / 'result.json').write_text(json.dumps({'id': job, 'class': cls, 'detail': {}}), encoding='utf-8')

    def tick(self, repo='server'):
        code, out = self.train('tick', '--repo', repo)
        self.assertEqual(code, 0, out)
        return out

    def state(self, repo='server'):
        return json.loads((self.adir / 'state' / 'train' / ('%s.json' % repo)).read_text(encoding='utf-8'))

    def log(self, repo='server'):
        p = self.adir / 'state' / 'train' / ('%s.landings.jsonl' % repo)
        return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines()] if p.exists() else []

    def remote_weekend(self, bare):
        r = subprocess.run(['git', '-C', str(bare), 'rev-parse', 'weekend'], capture_output=True, text=True, env=self.env)
        return r.stdout.strip()

    def stop(self):
        p = self.adir / 'state' / 'STOP'
        return json.loads(p.read_text(encoding='utf-8')) if p.exists() else None

    def set_stop(self, cause='ledger'):
        sys.path.insert(0, str(TOOLS))
        old = os.environ.get('AUTOPILOT_DIR')
        os.environ['AUTOPILOT_DIR'] = str(self.adir)
        try:
            import stopflag
            stopflag.set_flag(cause, 'a test stop', by='test')
        finally:
            if old is None:
                os.environ.pop('AUTOPILOT_DIR', None)
            else:
                os.environ['AUTOPILOT_DIR'] = old

    def clear_stop(self):
        code, out = self.tool(TOOLS / 'stopflag.py', 'clear', '--by', 'coordinator', '--why', 'test')
        self.assertEqual(code, 0, out)
