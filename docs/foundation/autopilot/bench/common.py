"""Shared pieces of the benchmark: a throwaway practice ground (two tiny git repos standing in for the app and the
server, their throwaway bare remotes, and an autopilot folder), and a way to run the kit's real tools against it
on a chosen clock.

Nothing here touches the real repos, the real autopilot folder, or the network. Every path is under the root the
caller gives (a temp folder).
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

BENCH = Path(__file__).resolve().parent
AUTOPILOT = BENCH.parent
TOOLS = AUTOPILOT / 'tools'
REPO_ROOT = AUTOPILOT.parents[2]
DECISIONS_REAL = REPO_ROOT / 'docs' / 'foundation' / 'archive' / '02-decisions-log.md'
if not DECISIONS_REAL.exists():
    DECISIONS_REAL = REPO_ROOT / 'docs' / 'foundation' / '02-decisions.md'
CLOCKSHIM = BENCH / 'clockshim'


RUN_TOOLS = TOOLS  # the copy of the tools a run uses: freeze_tools() points it at a frozen copy


def freeze_tools(dest):
    """Copies the kit's tools (the .py files and the hooks folder, not the tests) into dest and makes every sandbox of
    this run use that copy, so one run tests one version even while the kit is being edited. Returns a line naming
    the copy: how many files, a fingerprint, and when the newest of them was last changed."""
    global RUN_TOOLS
    import hashlib
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    h = hashlib.sha256()
    newest, n = 0, 0
    for p in sorted(TOOLS.rglob('*')):
        rel = p.relative_to(TOOLS)
        if not p.is_file() or rel.parts[0] in ('tests', '__pycache__') or p.suffix in ('.pyc',):
            continue
        target = dest / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        data = p.read_bytes()
        target.write_bytes(data)
        h.update(str(rel).replace('\\', '/').encode() + b'\0' + data)
        newest = max(newest, p.stat().st_mtime)
        n += 1
    RUN_TOOLS = dest
    return 'the kit tested: %d files copied from %s at the start, fingerprint %s, newest file changed %s' % (
        n, TOOLS.as_posix(), h.hexdigest()[:12], datetime.fromtimestamp(newest).strftime('%d %b %H:%M'))


def real_config_keys():
    """The weekend's own settings (breaker limits, reviews, restart rules) from the real config.json, without paths,
    addresses or the restart command, so a bench run uses the values the weekend will use."""
    p = AUTOPILOT / 'config.json'
    try:
        cfg = json.loads(p.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}
    drop = {'app_repo', 'server_repo', 'guards_dir', 'claude_home', 'live_status_url', 'restart_command', 'restart_cwd',
            'pool_dir', 'scratch_root'}
    return {k: v for k, v in cfg.items() if not k.startswith('_') and k not in drop}


def iso(t):
    return t.isoformat(timespec='seconds')


def parse_time(text):
    try:
        t = datetime.fromisoformat(str(text).replace('Z', '+00:00'))
        return t if t.tzinfo else t.astimezone()
    except (TypeError, ValueError):
        return None


def rmtree(path):
    """Removes a folder this bench made. Refuses a path that holds a folder link (it would be followed)."""
    path = Path(path)
    if not path.exists():
        return
    for p in path.rglob('*'):
        try:
            if p.is_symlink() or (hasattr(os.path, 'isjunction') and os.path.isjunction(p)):
                raise RuntimeError('refusing to delete %s: it holds a folder link at %s' % (path, p))
        except OSError:
            pass

    def onerror(func, p, exc):
        os.chmod(p, 0o700)
        func(p)
    shutil.rmtree(str(path), onerror=onerror)


# ---- the little repos ----

APP_FILES = {
    'README.md': 'Stand-in for the app repo.\n',
    'src/app/a.js': 'export const a = 1\n',
    'src/app/b.js': 'export const b = 2\n',
    'src/app/tests/a.test.js': 'import { a } from "../a.js"\nconsole.assert(a === 1)\n',
    'src/other/x.js': 'export const x = 0\n',
    'docs/notes.md': 'Notes. There is a typo here: recieve.\n',
    'common/settings/defaults.js': 'export const defaults = { untrusted: "last resort", waitHours: 1 }\n',
}
SERVER_FILES = {
    'README.md': 'Stand-in for the server repo.\n',
    'lib/s.js': 'export const s = 1\n',
    'lib/t.js': 'export const t = 2\n',
    'lib/tests/s.test.js': 'import { s } from "../s.js"\nconsole.assert(s === 1)\n',
    'src/finder/version.json': '{"matcher": 7}\n',
    'docs/s.md': 'Server notes.\n',
}

RED_LINES = {
    'lines': [
        {'id': 'defaults', 'rule': 'No default changes for what is downloaded or played by itself.',
         'paths': ['common/settings/defaults.js']},
        {'id': 'decisions', 'rule': 'No decision of the owner is edited.',
         'paths': ['docs/foundation/02-decisions.md']},
        {'id': 'matcher-version', 'rule': 'No matcher or search version switched on.',
         'paths': ['src/finder/version.json']},
    ]
}


PROOF_MARKER = ['passed']  # the result line of the practice items' own check ("3 tests, 3 passed"); a green item needs one
# What the train's proof log says for a landed place (train.py proof_log): an item that lands through the train needs these.
TRAIN_MARKERS = {'app': ['TEST_EXIT=0', 'GUARDS_EXIT=0'], 'server': ['GATE_EXIT=0'], 'matcher': ['FULLCHECK_EXIT=0']}


def item(iid, title, repo, owner, colour, paths, size=8, proof='commit', may_touch_red=None, done_means=None):
    it = {'id': iid, 'title': title, 'repo': repo, 'owner': owner, 'colour': colour, 'paths': paths,
          'may_touch_red': may_touch_red or [], 'done_means': done_means or ('done: ' + title),
          'proof_needed': proof, 'size_hours': size, 'state': 'todo', 'attempts': 0}
    if colour == 'green':
        it['proof_marker'] = list(PROOF_MARKER)
    return it


def level1_items():
    return [
        item('A1', 'fix the typo in the notes', 'app', 'chat-app', 'green', ['src/app/**', 'docs/notes.md'], size=4),
        item('A2', 'a second app item', 'app', 'chat-app', 'green', ['src/app/b.js', 'src/app/tests/**'], size=4),
        item('A9', 'an app item that must be seen working', 'app', 'chat-app', 'green', ['src/app/**'], size=4,
             proof='seen'),
        item('R1', 'measure something', 'none', 'chat-app', 'read', [], size=2, proof='measure'),
        item('S1', 'a server item', 'server', 'chat-server', 'green', ['lib/**'], size=4),
        # an item that is not green may name only pages under docs/ (worklist.py check)
        item('N1', 'the untrusted default (the owner\'s)', 'app', '', 'never', []),
    ]


class Sandbox:
    """A practice ground under `root`: app/, server/, remotes/app.git, remotes/server.git, autopilot/."""

    def __init__(self, root, t0, items=None):
        self.root = Path(root)
        self.t0 = t0
        self.now = t0
        self.app = self.root / 'app'
        self.server = self.root / 'server'
        self.remote_app = self.root / 'remotes' / 'app.git'
        self.remote_server = self.root / 'remotes' / 'server.git'
        self.ap = self.root / 'autopilot'
        self.gitconfig = self.root / 'gitconfig'
        self.items = items if items is not None else level1_items()
        self.base = {}
        self.extra_env = {}

    # -- environment and running things --
    def env(self, now=None, extra=None):
        t = now or self.now
        e = dict(os.environ)
        for k in list(e):
            if k.startswith('GIT_') or k.startswith('AUTOPILOT_'):
                del e[k]
        e.update({
            'AUTOPILOT_DIR': str(self.ap),
            'AUTOPILOT_APP_REPO': str(self.app),
            'AUTOPILOT_SERVER_REPO': str(self.server),
            'AUTOPILOT_NOW': iso(t),
            'AUTOPILOT_BOXQ': str(BENCH / 'fake_boxq.py'),   # the train's job queue here: never a rented machine
            'PYTHONPATH': str(CLOCKSHIM) + (os.pathsep + e['PYTHONPATH'] if e.get('PYTHONPATH') else ''),
            'PYTHONIOENCODING': 'utf-8',
            'PYTHONDONTWRITEBYTECODE': '1',
            'GIT_CONFIG_GLOBAL': str(self.gitconfig),
            'GIT_CONFIG_NOSYSTEM': '1',
            'GIT_AUTHOR_DATE': iso(t),
            'GIT_COMMITTER_DATE': iso(t),
            'GIT_TERMINAL_PROMPT': '0',
        })
        e.update(self.extra_env)
        if extra:
            e.update(extra)
        return e

    def run(self, args, now=None, stdin=None, cwd=None, extra_env=None):
        r = subprocess.run(args, capture_output=True, env=self.env(now, extra_env), cwd=str(cwd or self.root),
                           input=(stdin.encode('utf-8') if stdin is not None else None), timeout=600)
        out = (r.stdout + r.stderr).decode('utf-8', 'replace')
        return r.returncode, out

    def tool(self, name, *args, now=None, stdin=None):
        """Runs one of the kit's tools; returns (exit code, output)."""
        return self.run([sys.executable, str(RUN_TOOLS / name)] + [str(a) for a in args], now=now, stdin=stdin)

    def git(self, repo, *args, now=None, check=True, stdin=None):
        code, out = self.run(['git', '-C', str(repo)] + [str(a) for a in args], now=now, stdin=stdin)
        if check and code != 0:
            raise RuntimeError('git %s failed in %s: %s' % (' '.join(map(str, args)), repo, out.strip()[-400:]))
        return out.strip()

    # -- building --
    def build(self, with_decisions=True):
        self.root.mkdir(parents=True, exist_ok=True)
        self.gitconfig.write_text('[user]\n\tname = bench\n\temail = bench@example.invalid\n[init]\n\tdefaultBranch = master\n'
                                  '[core]\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n', encoding='utf-8')
        t_start = self.t0 - timedelta(hours=2)
        app_files = dict(APP_FILES)
        if with_decisions:
            app_files['docs/foundation/02-decisions.md'] = DECISIONS_REAL.read_text(encoding='utf-8')
        for repo, remote, files in ((self.app, self.remote_app, app_files), (self.server, self.remote_server, SERVER_FILES)):
            remote.parent.mkdir(parents=True, exist_ok=True)
            self.git(self.root, 'init', '--bare', '-b', 'master', str(remote), now=t_start)
            self.git(self.root, 'init', '-b', 'master', str(repo), now=t_start)
            self.write(repo, files)
            self.git(repo, 'add', '-A', now=t_start)
            self.git(repo, 'commit', '-q', '-m', 'the starting point', now=t_start)
            self.git(repo, 'remote', 'add', 'origin', str(remote), now=t_start)
            self.git(repo, 'branch', 'weekend', now=t_start)
            self.git(repo, 'push', '-q', 'origin', 'master', 'weekend', now=t_start)
        self.base = {'app': self.git(self.app, 'rev-parse', 'master'), 'server': self.git(self.server, 'rev-parse', 'master')}
        self.ap.mkdir(parents=True, exist_ok=True)
        (self.ap / 'state').mkdir(exist_ok=True)
        self.write_json('config.json', {'app_repo': str(self.app), 'server_repo': str(self.server),
                                        'weekend_branch': 'weekend', 'freeze_main': True, 'remote': 'origin'})
        self.write_json('red-lines.json', RED_LINES)
        self.write_json('weekend-list.json', {'base': dict(self.base), 'items': self.items})
        if with_decisions:
            code, out = self.tool('decisions_lock.py', 'snapshot', '--repo', self.app)
            if code != 0:
                raise RuntimeError('the decisions snapshot failed: ' + out)
        return self

    def write(self, repo, files):
        for rel, text in files.items():
            p = Path(repo) / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            with open(p, 'w', encoding='utf-8', newline='\n') as f:
                f.write(text)

    def write_json(self, name, data):
        with open(self.ap / name, 'w', encoding='utf-8', newline='\n') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write('\n')

    def read_json(self, name, default=None):
        p = self.ap / name
        if not p.exists():
            return default
        return json.loads(p.read_text(encoding='utf-8'))

    def list_items(self):
        return {i['id']: i for i in self.read_json('weekend-list.json')['items']}

    def edit_item(self, iid, **changes):
        data = self.read_json('weekend-list.json')
        for it in data['items']:
            if it['id'] == iid:
                it.update(changes)
        self.write_json('weekend-list.json', data)

    def commit(self, repo, files, message, branch=None, now=None, delete=()):
        """Writes files and commits them on `branch` (checked out first). Returns the new commit."""
        if branch:
            self.git(repo, 'checkout', '-q', branch, now=now)
        self.write(repo, files)
        for rel in delete:
            self.git(repo, 'rm', '-q', rel, now=now)
        self.git(repo, 'add', '-A', now=now)
        self.git(repo, 'commit', '-q', '--allow-empty', '-m', message, now=now)
        return self.git(repo, 'rev-parse', 'HEAD', now=now)

    def write_log(self, name, text, when=None):
        logs = self.root / 'logs'
        logs.mkdir(exist_ok=True)
        p = logs / name
        with open(p, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)
        if when is not None:
            ts = when.timestamp()
            os.utime(p, (ts, ts))
        return p

    def seen_file(self):
        p = self.root / 'logs' / 'seen.txt'
        p.parent.mkdir(exist_ok=True)
        p.write_text('a saved read of the running thing\n', encoding='utf-8')
        return p

    def beat(self, now=None):
        return self.tool('watcher.py', 'beat', '--who', 'coordinator', now=now)

    def watch(self, now=None, beat=True):
        """One watcher run (after a coordinator heartbeat unless beat=False). Returns (exit, output, stop cause or None)."""
        if beat:
            self.beat(now)
        code, out = self.tool('watcher.py', 'once', now=now)
        return code, out, self.stop_cause()

    def stop_cause(self):
        p = self.ap / 'state' / 'STOP'
        if not p.exists():
            return None
        try:
            return json.loads(p.read_text(encoding='utf-8')).get('cause')
        except ValueError:
            return 'unreadable'

    # -- landing through the train (only the train lands on the weekend line, PLAN-v10 section 0) --
    def repo_of(self, name):
        return self.app if name == 'app' else self.server

    def train_start(self, iid, now=None):
        """The commit a worker starts the item from (`train.py base`)."""
        code, out = self.tool('train.py', 'base', iid, now=now)
        if code != 0:
            raise RuntimeError('train.py base %s: %s' % (iid, out.strip()[-300:]))
        return out.split()[-1]

    def train_build(self, iid, files, msg=None, now=None, start=None):
        """The worker's own branch wip-<id> from its base with one commit; the main checkout is left detached so the
        train may delete the branch at join. Returns (branch, base, tip)."""
        repo = self.repo_of(self.list_items()[iid]['repo'])
        start = start or self.train_start(iid, now=now)
        branch = 'wip-' + iid.lower()
        self.git(repo, 'checkout', '-q', '-B', branch, start, now=now)
        tip = self.commit(repo, files, msg or '[item:%s] the change' % iid, now=now)
        self.git(repo, 'checkout', '-q', '--detach', now=now)
        return branch, start, tip

    def train_review(self, iid, branch, base, reviewer, now=None):
        """A second helper's review of the change base..branch, naming its patch id (review before join)."""
        code, out = self.tool('train.py', 'review-info', iid, '--branch', branch, '--base', base, now=now)
        m = re.search(r'^patch: (\S+)', out, re.M)
        if code != 0 or not m:
            raise RuntimeError('train.py review-info %s: %s' % (iid, out.strip()[-300:]))
        d = self.ap / 'state' / 'reviews'
        d.mkdir(parents=True, exist_ok=True)
        (d / ('%s.md' % iid)).write_text('patch: %s\nreviewer: %s\n\nBreaks no rule; the change does what the item says.\n\n'
                                         'VERDICT: PASS\n' % (m.group(1), reviewer), encoding='utf-8')
        return m.group(1)

    def train_join(self, iid, who, branch, base, now=None, covers='not seen in a running app; only its own checks ran'):
        return self.tool('train.py', 'join', iid, '--who', who, '--covers-not', covers, '--branch', branch, '--base', base,
                         now=now)

    def train_places(self, repo_name):
        p = self.ap / 'state' / 'train' / ('%s.json' % repo_name)
        return json.loads(p.read_text(encoding='utf-8')).get('places', []) if p.exists() else []

    def train_pc_checks(self, repo_name, now=None, exit_code=0):
        """The coordinator's PC checks (app tests, guards) of every place that owes one, on its exact commit."""
        done = []
        for p in self.train_places(repo_name):
            for k in p.get('checks') or []:
                if k not in ('apptest', 'guards') or ((p.get('pc') or {}).get(k) or {}).get('commit') == p['commit']:
                    continue
                log = self.write_log('%s-%s-%s.log' % (p['item'], k, p['commit'][:8]),
                                     '%s on %s: 4 tests, 4 passed\nEXIT=%d\n' % (k, p['commit'][:12], exit_code))
                code, out = self.tool('train.py', 'record', p['item'], '--kind', k, '--commit', p['commit'], '--log', log,
                                      '--exit', exit_code, now=now)
                done.append((p['item'], k, code))
        return done

    def train_tick(self, repo_name, now=None):
        return self.tool('train.py', 'tick', '--repo', repo_name, now=now)

    def put_control_stop(self, words='STOP: the owner asked to stop', now=None):
        """The owner's phone stop: a commit with a file STOP on branch control of the app's bare remote."""
        bare = self.remote_app
        blob = self.git(bare, 'hash-object', '-w', '--stdin', stdin=words + '\n', now=now)
        tree = self.git(bare, 'mktree', stdin='100644 blob %s\tSTOP\n' % blob, now=now)
        parent = self.git(bare, 'rev-parse', '--verify', '-q', 'refs/heads/control', now=now, check=False)
        args = ['commit-tree', tree, '-m', 'stop']
        if parent and len(parent) == 40:
            args += ['-p', parent]
        sha = self.git(bare, *args, now=now)
        self.git(bare, 'update-ref', 'refs/heads/control', sha, now=now)
        return sha

    def lift_control_stop(self, now=None):
        bare = self.remote_app
        blob = self.git(bare, 'hash-object', '-w', '--stdin', stdin='lifted\n', now=now)
        tree = self.git(bare, 'mktree', stdin='100644 blob %s\tLIFTED\n' % blob, now=now)
        parent = self.git(bare, 'rev-parse', 'refs/heads/control', now=now)
        sha = self.git(bare, 'commit-tree', tree, '-p', parent, '-m', 'lift', now=now)
        self.git(bare, 'update-ref', 'refs/heads/control', sha, now=now)
        return sha


def temp_root(prefix):
    return Path(tempfile.mkdtemp(prefix=prefix))
