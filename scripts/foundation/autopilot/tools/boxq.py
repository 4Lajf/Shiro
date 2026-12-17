"""boxq: the weekend's job queue, the only thing on the weekend PC that starts rented machines and the server's full check.

Usage:
  boxq.py submit --kind K --repo server|app --commit SHA [--item ID] [--chat NAME] [--arg key=value ...]
                 [--control <commit>] [--prev <commit>]
                                          queue a job; its id is the last word printed (the same job asked again
                                          prints the same id). The train's form gives no --arg: --control is a
                                          replay's control arm; --prev the last landed matcher place, whose passed
                                          full check's side is a full check's previous side (none landed yet: the
                                          setting boxq_first_prev_side); the rest from the weekend's settings in
                                          config.local.json: boxq_tools_commit (the full check's pinned tools),
                                          boxq_replay_pairs, boxq_replay_frozen, boxq_parity_pack, boxq_parity_frozen,
                                          boxq_fullcheck_allowlist_upto (optional). An --arg given wins.
  boxq.py wait <id> [--timeout-min N] [--chat NAME]
                                          block until the job has a result; writes the chat's heartbeat every minute
  boxq.py cancel <id> [--why TEXT]        a queued job ends at once; a running one at the next round (not a server
                                          full check: that one always finishes)
  boxq.py status [--json]                 the queue, the running jobs, the accounts, holds and the spend report lines
  boxq.py tick                            one scheduling round (the PC's scheduler runs it every 5 minutes)
  boxq.py run [--every 60] [--rounds N]   rounds in a loop while this process holds boxq's lock
  boxq.py proof --item ID <id> [<id> ...] append the jobs' proof lines to state/proofs/<item>.log
  boxq.py clear-hold --by coordinator --why TEXT
                                          lift the pause of the matcher's full checks after a hold
  boxq.py set-upload-rate <MB/s>          the PC's measured upload rate (sets how many upload-heavy jobs run at once)

Every kind but content and fullcheck runs its tool from a worktree of the pinned tools commit (--arg tools_commit, else
the setting boxq_tools_commit) and gives it the commit under test as --commit: an older commit's own copy of a tool may
lack today's options. content runs in the commit's own worktree (its own tests); fullcheck as below.
Kinds (the plan's section B): content (the server's three content tests on the PC), selftests and suite
(run_selftests.py, suite with --index-tests; the throwaway pin overlaid when the commit's matcher code differs from its
pin, unless --arg overlay=off; self-test count changes excused only by exact entries of the exceptions file), compose
(coolify_compose_test.py, same overlay), replay (tools/daytona/weekend/ab.sh), parity (run_pipeline_parity.py), fullcheck (the server's full
check through tools/daytona/server_job.sh gate/status: its attempt id from the start's "attempt <id>" line, its result
from exit.json or an early "EXIT=<code> ATTEMPT=<id>" line of that attempt, the verdict from <job>/verdict/gate-all-<side>.json;
never --keep-prev, so after a PASS only the new side stays unpacked and the next check unpacks the previous one), local (a large readout on the PC, one at a time), load
(tools/load/run_load.py, --arg data=<copy.tar.zst>; ready: the numbers are read), apptest and guards (--repo app: the app's whole
test, or its guard checks, on rented machines through the server repo's tools/daytona/run_app_tests.py, run from the pinned tools
commit and given the app commit; apptest = every command of the app's `pnpm test` with its own exit code and check count, one machine
per test group; a command that checked nothing fails; a red reruns only the failing commands once; guards = run-guards.mjs of the
guards folder (config guards_dir) with its verdict per guard. Commands and guards named in apptest-windows-only.json beside this kit
are not judged on machines: the result names them as owed on the PC, where the coordinator runs them).

Files (under the autopilot folder's state/boxq/): in/<id>.json, running/<id>.json, done/<id>.json and
done/<id>/result.json = {id, kind, class, detail, log, account, started, ended, spend_usd, ...}; class is passed,
failed, infra, hold, stuck or ready. A replay's and a comparison's result also has rows_hash at its top level (the
sha256 of the sorted changed-rows list the chat reads; the train carries a reading over when it is equal) and
changed_rows (how many). Machines get BOXQ_JOB=<id> (pool.py refuses to create one without a running job)
and the job tag bq<id10> in their labels, so a job's machines are found and deleted by their exact labels; the tools
that take --job-label (coolify_compose_test.py, run_load.py) get exactly <kind>-bq<id10>-<attempt>, and only a machine
with that job label (and owner=release-index) is swept for them.

Exit codes: 0 fine (wait: passed or ready), 1 failed (wait: the job failed), 2 refused because the work is stopped,
3 bad usage, 4 the tool itself broke; wait also: 5 hold, 6 stuck, 7 infra (cancelled), 8 no result within --timeout-min,
9 refused (the tool refused its own arguments: exit 2 before any machine or run record, or a full check's own step
refused them; no retry, the item waits). Every job runs its tool at most 4 times (a pause never resets that); a full
check's failures never count toward account health, and the same full check is never started again within 10 min.
A job whose runner dies without a result more than 3 times is stuck. A replay or comparison is "ready" only with
machines in its run.json and result files to read; a comparison's rerun of crashed shards is read joined with the first
run's whole files. Under 60 GB free on the data drive nothing new starts: `status` says so and the coordinator gets one
inbox line per spell.
Environment: AUTOPILOT_DIR (the kit folder), AUTOPILOT_NOW (the clock, tests), AUTOPILOT_SERVER_REPO, SHIRU_POOL_ENV,
SHIRU_POOL_ACCOUNTS / SHIRU_POOL_KEYFILES (win over pool.env), BOXQ_WT_ROOT, BOXQ_OUT_ROOT, BOXQ_QUOTA_VCPU,
BOXQ_UPLOAD_MB_S, RI_SERVER_SSH, RI_SERVER_CONTAINER.
"""
import argparse
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import clock  # noqa: E402
import hb  # noqa: E402
import stopflag  # noqa: E402

KINDS = ('content', 'selftests', 'suite', 'compose', 'replay', 'parity', 'fullcheck', 'local', 'load', 'apptest', 'guards', 'appe2e', 'image')
CLASSES = ('passed', 'failed', 'infra', 'hold', 'stuck', 'ready', 'refused')
MACHINE_KINDS = ('selftests', 'suite', 'compose', 'replay', 'parity', 'load', 'apptest', 'guards', 'appe2e', 'image')
APP_KINDS = ('apptest', 'guards', 'appe2e')      # --repo app; the tool is the server repo's, at the pinned tools commit
UPLOAD_HEAVY = ('replay', 'parity')
# Per-account limits on jobs of one kind at once (each limit's peak sum stays at or under 96 vCPU).
KIND_LIMIT = {'replay': 2, 'parity': 2, 'suite': 4, 'selftests': 4, 'compose': 2, 'load': 2, 'apptest': 2, 'guards': 2, 'appe2e': 2, 'image': 1}
APPTEST_MACHINES = 7                  # one per test group of the app's `pnpm test` (7 on 14 Nov)
APPE2E_MACHINES = 2                   # test:e2e:sync + test:e2e:app (baked Electron + Xvfb + libmpv2 + ffmpeg)
WINDOWS_ONLY = 'apptest-windows-only.json'   # beside this kit: commands and guards judged on the PC only
# Arguments each kind takes (anything else is refused, so a typo never makes a different job).
KIND_ARGS = {
    'content': set(),
    'selftests': {'boxes', 'exceptions', 'tools_commit', 'overlay'},
    'suite': {'boxes', 'exceptions', 'tools_commit', 'overlay'},
    'compose': {'tools_commit', 'overlay'},
    'replay': {'ctl', 'pairs', 'frozen', 'machines', 'deadline_min', 'tools_commit', 'max_spend'},
    'parity': {'pack', 'frozen', 'boxes', 'deadline_min', 'max_spend', 'tools_commit'},
    'fullcheck': {'prev_side', 'tools_commit', 'allowlist_upto', 'n'},
    'local': {'cmd', 'cwd', 'limit_min'},
    'load': {'data', 'levels', 'max_spend', 'tools_commit'},
    'apptest': {'tools_commit'},
    'guards': {'tools_commit'},
    'appe2e': {'tools_commit', 'working_tree', 'group', 'only', 'max_spend', 'deadline_min'},
    'image': {'tools_commit', 'image_repo', 'all_accounts'},
}
# Kinds whose tool runs from a worktree of the pinned tools commit (boxq_tools_commit) and is given the commit under
# test as --commit: an older commit's own copy of the tool may lack today's options (28842cf1 has no --overlay).
TOOLS_KINDS = ('selftests', 'suite', 'compose', 'replay', 'parity', 'load', 'apptest', 'guards', 'appe2e', 'image')
KIND_NEEDS = {'replay': ('ctl', 'pairs', 'frozen'), 'parity': ('pack', 'frozen'), 'fullcheck': ('tools_commit',),
              'local': ('cmd',), 'load': ('data',)}
COMMON_ARGS = {'again'}   # --arg again=N: a new run of a job that already has a result
TIME_LIMIT_MIN = {'content': 15, 'selftests': 20, 'suite': 40, 'compose': 60, 'local': 60, 'fullcheck': 30, 'apptest': 30,
                  'guards': 15, 'appe2e': 30, 'image': 25}
DEFAULT_DEADLINE = {'replay': 140, 'parity': 90}
# passed to run_selftests.py / run_app_tests.py, under the kit's limits
TOOL_DEADLINE = {'selftests': 15, 'suite': 35, 'apptest': 25, 'guards': 12, 'appe2e': 25}
QUOTA_VCPU = 100
GATE_OTHERS_MAX = 40          # a5's other work beside a full check
GATE_JOB_PREFIXES = ('ga-', 'ns-', 'rpost-', 'cmpsides-')   # the full check's own machines (pool.py:72-90)
INFRA_RETRIES = 2
RUNNER_LOST_MAX = 3      # a job whose runner dies without a result more often than this is stuck
# Every job's hard cap on the attempts its tool really ran (a wait for a lock or for room is not one): the main run,
# 2 retries after machine failures and one rerun (a red's control or a crashed shard). An account pause gives
# machine-failure retries back but never resets this count (the paid run of 14 Nov 12:53: 4 full checks in 5 min).
ATTEMPTS_MAX = 4
FULLCHECK_RESTART_GAP_MIN = 10      # the same full check is never started again within this
# A full check that refused its own arguments (its job log or job.out): e.g. gate_all.py's "--side must be a plain
# prefix", argparse's "usage:" / ": error:".
FULLCHECK_REFUSAL_RE = re.compile(r'(^usage: |^\S+: error: (argument|unrecognized|the following arguments)|unrecognized arguments: |(^|\s)--[a-z][\w-]* (must|needs) )', re.M)
HEALTH_COUNT, HEALTH_WINDOW_MIN, HEALTH_PAUSE_MIN = 3, 30, 30
DISK_FLOOR_GB = 0
SERVER_DISK_HOLD_GB = 0
FULLCHECK_HOLD_MIN, FULLCHECK_STOP_MIN, HEAVY_MAX_MIN = 170, 240, 250
ARCHIVE_TRIES = 2
WAIT_BACKOFF_MIN = 5
PC_LOCK_WANT_MAX_MIN = 25
CONTENT_TESTS = ('test/no-shiru-paths.test.mjs', 'test/no-committed-secrets.test.mjs', 'test/env-example.test.mjs')
PIN_PATH = 'config/shiru-commit.json'
MANIFEST_PATH = 'src/shiru/MANIFEST.json'
OWNERS = ('ari-bench', 'release-index')


class Usage(Exception):
    pass


# ---------------------------------------------------------------- small helpers

def now():
    return clock.now()


def iso(t=None):
    return (t or now()).isoformat(timespec='seconds')


def parse_time(text):
    if not text:
        return None
    try:
        t = datetime.fromisoformat(str(text).strip().replace('Z', '+00:00'))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def minutes_since(text, at=None):
    t = parse_time(text)
    if t is None:
        return 0.0
    return ((at or now()) - t).total_seconds() / 60.0


def plain_time(text):
    t = parse_time(text)
    return t.astimezone().strftime('%d %b %H:%M') if t else '?'


def read_json(path, default=None):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return default


def write_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + '.tmp%d' % os.getpid())
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
    os.replace(str(tmp), str(path))


def append_jsonl(path, entry):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(str(path), 'a', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(entry, ensure_ascii=False) + '\n')


def read_text(path, limit=None):
    try:
        text = Path(path).read_text(encoding='utf-8', errors='replace')
    except OSError:
        return None
    return text if limit is None else text[-limit:]


def sha256_file(path):
    h = hashlib.sha256()
    with open(str(path), 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 16), b''):
            h.update(chunk)
    return h.hexdigest()


def job_id(kind, repo, tree, args):
    blob = json.dumps([kind, repo, tree, sorted((k, str(v)) for k, v in (args or {}).items())], ensure_ascii=False)
    return hashlib.sha256(blob.encode('utf-8')).hexdigest()[:16]


def job_tag(jid):
    """The tag the tools put into their machines' job labels (ARI_JOB_TAG): unique per job."""
    return 'bq' + jid[:10]


def job_label(kind, jid, n):
    """The exact job label boxq gives the tools that take --job-label (coolify_compose_test.py, run_load.py): the
    kind, the job tag and the attempt, e.g. compose-bq0123456789-1 (a-z 0-9 . _ -, at most 63, as they check)."""
    return '%s-%s-%d' % (kind, job_tag(jid), int(n))


# ---------------------------------------------------------------- where things are

def autopilot_dir():
    return Path(os.environ.get('AUTOPILOT_DIR') or TOOLS.parent)


def app_repo():
    """AUTOPILOT_APP_REPO, else config app_repo, else the checkout this kit folder sits in (as the other kit tools)."""
    env = os.environ.get('AUTOPILOT_APP_REPO')
    if env:
        return Path(env)
    cfg = read_config().get('app_repo')
    if cfg:
        return Path(cfg)
    return autopilot_dir().resolve().parents[2]


def read_config():
    adir = autopilot_dir()
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        data = read_json(adir / name, {})
        if isinstance(data, dict):
            cfg.update(data)
    return cfg


def server_repo():
    env = os.environ.get('AUTOPILOT_SERVER_REPO')
    if env:
        return Path(env)
    cfg = read_config().get('server_repo')
    if cfg:
        return Path(cfg)
    return app_repo().parent / 'anime-release-index'


def guards_dir():
    """The guard checks' folder: AUTOPILOT_GUARDS_DIR, else config guards_dir, else shiru-guards beside the app checkout."""
    env = os.environ.get('AUTOPILOT_GUARDS_DIR')
    if env:
        return Path(env)
    cfg = read_config().get('guards_dir')
    return Path(cfg) if cfg else app_repo().parent / 'shiru-guards'


def repo_path(repo):
    if repo == 'server':
        return server_repo()
    if repo == 'app':
        return app_repo()
    raise Usage('--repo is server or app, not %r' % repo)


def worktree_root():
    return Path(os.environ.get('BOXQ_WT_ROOT') or (app_repo().parent / '.boxq-wt'))


def out_root():
    return Path(os.environ.get('BOXQ_OUT_ROOT') or (server_repo() / 'data' / 'boxq'))


def ab_out_root():
    """Replays write where they always did (R2 kept): the server repo's data/rebuild/ab."""
    return Path(os.environ.get('BOXQ_AB_OUT') or (server_repo() / 'data' / 'rebuild' / 'ab'))


def pool_env_path():
    p = os.environ.get('SHIRU_POOL_ENV')
    return Path(p) if p else autopilot_dir() / 'pool.env'


def read_pool_env():
    """pool.env's KEY=VALUE lines; values set in the environment win."""
    values = {}
    text = read_text(pool_env_path()) or ''
    for line in text.splitlines():
        line = line.strip()
        if line and not line.startswith('#') and '=' in line:
            k, v = line.split('=', 1)
            values[k.strip()] = v.strip()
    for k in ('SHIRU_POOL_ACCOUNTS', 'SHIRU_POOL_KEYFILES', 'BOXQ_ONLY'):
        if os.environ.get(k):
            values[k] = os.environ[k]
    return values


def accounts():
    pe = read_pool_env()
    names = [a.strip() for a in pe.get('SHIRU_POOL_ACCOUNTS', 'a5,a6').split(',') if a.strip()]
    keys = {}
    for pair in pe.get('SHIRU_POOL_KEYFILES', '').split(','):
        if ':' in pair:
            a, k = pair.split(':', 1)
            keys[a.strip()] = k.strip()
    return names, keys


def quota():
    try:
        return int(os.environ.get('BOXQ_QUOTA_VCPU') or QUOTA_VCPU)
    except ValueError:
        return QUOTA_VCPU


# ---------------------------------------------------------------- processes (outside calls, replaced by a fake in tests)

def proc_start(pid):
    """The process's start time (seconds), or None when no such process runs."""
    try:
        pid = int(pid)
    except (TypeError, ValueError):
        return None
    if pid <= 0:
        return None
    if os.name == 'nt':
        import ctypes
        from ctypes import wintypes
        k32 = ctypes.WinDLL('kernel32', use_last_error=True)
        k32.OpenProcess.restype = wintypes.HANDLE
        k32.OpenProcess.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.DWORD)
        k32.GetExitCodeProcess.argtypes = (wintypes.HANDLE, ctypes.POINTER(wintypes.DWORD))
        k32.GetProcessTimes.argtypes = (wintypes.HANDLE,) + (ctypes.POINTER(wintypes.FILETIME),) * 4
        k32.CloseHandle.argtypes = (wintypes.HANDLE,)
        h = k32.OpenProcess(0x1000, False, pid)   # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return None
        try:
            code = wintypes.DWORD()
            if k32.GetExitCodeProcess(h, ctypes.byref(code)) and code.value != 259:   # 259 = still running
                return None
            c, e, k, u = (wintypes.FILETIME() for _ in range(4))
            if not k32.GetProcessTimes(h, ctypes.byref(c), ctypes.byref(e), ctypes.byref(k), ctypes.byref(u)):
                return None
            return ((c.dwHighDateTime << 32) | c.dwLowDateTime) / 1e7 - 11644473600.0
        finally:
            k32.CloseHandle(h)
    try:
        stat = Path('/proc/%d/stat' % pid).read_text()
        return float(stat.rsplit(')', 1)[1].split()[19])
    except (OSError, IndexError, ValueError):
        try:
            os.kill(pid, 0)
            return 0.0
        except OSError:
            return None


def _resolve_bash(argv):
    if os.name != 'nt' or not argv or argv[0] != 'bash':
        return argv
    for cand in (
        os.environ.get('CLAUDE_CODE_GIT_BASH_PATH'),
        os.path.join(os.environ.get('LOCALAPPDATA', ''), 'Programs', 'Git', 'bin', 'bash.exe'),
        r'C:\Program Files\Git\bin\bash.exe',
        shutil.which('bash'),
    ):
        if cand and os.path.isfile(cand) and 'system32' not in cand.lower() and 'windowsapps' not in cand.lower():
            return [cand] + list(argv[1:])
    return argv


class Outside:
    """Every call that leaves this process: git, the tools, ssh, the provider, the disk, the ledger."""

    def run(self, argv, cwd=None, env=None, timeout=600, stdin_text=None):
        # stdin goes as bytes: text mode on Windows turns every \n into \r\n, and the server's sh then reads a stray
        # \r at the end of each line (paid run 4: `head: invalid trailing option -- \r`).
        data = None if stdin_text is None else stdin_text.replace('\r\n', '\n').encode('utf-8')
        try:
            r = subprocess.run(_resolve_bash(argv), cwd=str(cwd) if cwd else None, env=env, input=data, capture_output=True,
                               timeout=timeout)
            dec = lambda b: (b or b'').decode('utf-8', 'replace').replace('\r\n', '\n')
            return r.returncode, dec(r.stdout) + dec(r.stderr)
        except subprocess.TimeoutExpired:
            return 124, 'timed out after %s s' % timeout
        except OSError as e:
            return 127, 'could not start %s: %s' % (argv[0], e)

    def git(self, repo, *args, timeout=300):
        """git with 3 tries 2 s apart while another git holds index.lock."""
        rc, out = 1, ''
        for i in range(3):
            rc, out = self.run(['git', '-C', str(repo)] + list(args), timeout=timeout)
            if rc == 0 or 'index.lock' not in out:
                break
            time.sleep(2)
        return rc, out

    def spawn(self, argv, env, log):
        """Starts a runner that outlives this process and its tree. On Windows `taskkill /T` follows parent process
        numbers, and the scheduler stops a task through its job object: the runner is started by a short-lived
        launcher (boxq.py _launch) whose own exit leaves it with no living parent, detached, in its own process group
        and, where allowed, broken away from the job object. A queue crash or stop then leaves it running for the next
        round to adopt. Elsewhere: its own session."""
        if os.name != 'nt':
            with open(str(log), 'ab') as lf:
                p = subprocess.Popen(argv, start_new_session=True, stdin=subprocess.DEVNULL, stdout=lf,
                                     stderr=subprocess.STDOUT, env=env, close_fds=True)
            return {'pid': p.pid, 'start': proc_start(p.pid)}
        r = subprocess.run([sys.executable, str(TOOLS / 'boxq.py'), '_launch', str(log)] + list(argv), env=env,
                           stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=120,
                           creationflags=0x08000000)   # no console window for the launcher
        m = re.search(r'^RUNNER (\d+)$', r.stdout or '', re.M)
        if r.returncode != 0 or not m:
            raise RuntimeError('the runner could not be started: %s' % ((r.stdout or '') + (r.stderr or '')).strip()[-200:])
        pid = int(m.group(1))
        return {'pid': pid, 'start': proc_start(pid)}

    def alive(self, pid, start):
        s = proc_start(pid)
        if s is None:
            return False
        return start is None or abs(float(s) - float(start)) < 2.0

    def kill_tree(self, pid):
        if os.name == 'nt':
            return self.run(['taskkill', '/PID', str(int(pid)), '/T', '/F'], timeout=60)[0]
        try:
            os.killpg(int(pid), 15)
            return 0
        except OSError:
            return 1

    def provider(self, account, keyfile, *args):
        """The server repo's Daytona python, on one account: list (JSON) or delete <ids>."""
        env = dict(os.environ, SHIRU_POOL_ACCOUNTS=account, PYTHONUTF8='1')
        if keyfile:
            env['SHIRU_POOL_KEYFILES'] = '%s:%s' % (account, keyfile)
        repo = server_repo()
        return self.run(['bash', 'tools/daytona/py', '-c', PROVIDER_SCRIPT] + list(args), cwd=repo, env=env, timeout=180)

    def machines(self, account, keyfile):
        rc, out = self.provider(account, keyfile, 'list')
        if rc != 0:
            raise RuntimeError('the machine list of %s could not be read (exit %s)' % (account, rc))
        line = [l for l in out.splitlines() if l.startswith('[')]
        return json.loads(line[-1]) if line else []

    def delete_machines(self, account, keyfile, ids):
        if not ids:
            return 0
        return self.provider(account, keyfile, 'delete', *ids)[0]

    def server(self, script, timeout=180):
        """Runs a sh script inside the server's index container (stdin), the way server_job.sh reaches it."""
        host = os.environ.get('RI_SERVER_SSH', 'root@13.140.153.84')
        prefix = os.environ.get('RI_SERVER_CONTAINER', 'index-rzkrzd1kkoxtcgwsf0mwjybe')
        remote = ("c=$(docker ps --format '{{.Names}}' | grep '^%s' | head -1); [ -n \"$c\" ] || exit 8; "
                  "docker exec -i -u node \"$c\" sh -s" % prefix)
        return self.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', host, remote], timeout=timeout,
                        stdin_text=script)

    def free_gb(self, path):
        p = Path(path)
        while not p.exists() and p.parent != p:
            p = p.parent
        return shutil.disk_usage(str(p)).free / 1e9

    def ledger_add(self, text, source):
        env = dict(os.environ, AUTOPILOT_DIR=str(autopilot_dir()))
        return self.run([sys.executable, str(TOOLS / 'ledger.py'), 'add', '--who', 'boxq', '--kind', 'finding',
                         '--text', text, '--source', source], env=env, timeout=60)[0]


PROVIDER_SCRIPT = r'''
import json, sys
from shiru_bench.common import client
c = client()
if sys.argv[1] == "list":
    out = []
    for sb in c.list():
        st = str(getattr(sb.state, "value", sb.state)).lower()
        out.append({"id": sb.id, "cpu": int(getattr(sb, "cpu", 0) or 0), "state": st, "labels": dict(sb.labels or {})})
    print(json.dumps(out))
elif sys.argv[1] == "delete":
    want = set(sys.argv[2:])
    for sb in c.list():
        lab = dict(sb.labels or {})
        if sb.id in want and lab.get("owner") in ("ari-bench", "release-index"):
            c.delete(sb)
            print("deleted", sb.id)
'''


# ---------------------------------------------------------------- readers (each tested on saved real logs)

def outcome(cls=None, detail='', nxt=None, **data):
    """One attempt's reading: class (or None when `nxt` says what follows), a plain detail, and what comes next:
    'wait' (back to the queue, no retry), 'control' (the failing tests once more), 'rerun' (crashed shards once more),
    'interrupted' (requeued, no retry), 'hold' (the full check's matchers pause)."""
    return {'class': cls, 'detail': detail, 'next': nxt, 'data': data}


DIFF_RE = re.compile(r'^DIFF (.+?) - (.*)$')


def parse_diff(line):
    m = DIFF_RE.match(line.strip())
    if not m:
        return None
    key, what = m.group(1).strip(), m.group(2)
    what = what.split(' | ', 1)[0].strip()
    if what.startswith('|'):
        what = ''
    return key, what


def selftest_diffs(run, log_text):
    """The frozen check's DIFF lines: run.json's check.diffs (step 0), else the lines the tool printed."""
    check = run.get('check') if isinstance(run, dict) else None
    lines = check.get('diffs') if isinstance(check, dict) and isinstance(check.get('diffs'), list) else None
    if lines is None:
        lines = [l for l in (log_text or '').splitlines() if l.startswith('DIFF ')]
    out = []
    for line in lines:
        line = line if str(line).startswith('DIFF ') else 'DIFF ' + str(line)
        d = parse_diff(line)
        if d:
            out.append(d)
    return out


def load_exceptions(path):
    """The exceptions file (the running total over landed and ahead matcher places): a list, or {"entries": [...]},
    each {test, pass, asserts, piece}. Returns (entries, problems)."""
    data = read_json(path, None) if path else None
    if data is None:
        return [], []
    entries = data.get('entries') if isinstance(data, dict) else data
    if not isinstance(entries, list):
        return [], ['the exceptions file %s is not a list of entries' % path]
    return entries, []


def check_exception(entry, frozen_tests):
    """Why an entry is refused, or None: an entry may change an assert count or add a new passing test; it may never
    turn a test that passes in the frozen file into a failure, nor add a failing test."""
    if not isinstance(entry, dict):
        return 'an entry is not an object'
    test, piece = str(entry.get('test') or '').strip(), str(entry.get('piece') or '').strip()
    if not test or not piece:
        return 'an entry without its test or its piece'
    if not isinstance(entry.get('pass'), bool):
        return 'the entry for %s does not say whether the test passes' % test
    if not isinstance(entry.get('asserts'), int) or isinstance(entry.get('asserts'), bool) or entry['asserts'] < 0:
        return 'the entry for %s has no assert count' % test
    if entry['pass'] is False:
        if not frozen_tests:
            return 'the entry for %s expects a failure and the frozen file is not here to check it (refused)' % test
        frozen = frozen_tests.get(test)
        if frozen is None:
            return 'the entry for %s adds a failing test (refused)' % test
        if frozen.get('pass') is True:
            return 'the entry for %s turns a test that passes in the frozen file into a failure (refused)' % test
    return None


def excuse_diffs(diffs, results, frozen_tests, entries):
    """(unexcused [(key, what)], excused [(key, what, piece)], refused entries [text])."""
    refused, valid = [], {}
    for e in entries:
        why = check_exception(e, frozen_tests)
        if why:
            refused.append(why)
        else:
            valid[e['test'].strip()] = e        # the last entry for a test is the one in force
    res = {}
    for r in (results or {}).get('results') or []:
        key = ' '.join([r.get('file', '')] + list(r.get('args') or []))
        res[key] = r
    bad, ok = [], []
    for key, what in diffs:
        e = valid.get(key)
        r = res.get(key)
        m = re.match(r'assert calls (\d+) frozen, (\d+) now', what)
        if e and r is not None and m:
            passes = r.get('code') == 0
            if int(m.group(2)) == e['asserts'] == r.get('asserts') and e['pass'] == passes:
                ok.append((key, what, e['piece']))
                continue
        if e and r is not None and what.startswith('not in the frozen file'):
            if e['pass'] is True and r.get('code') == 0 and r.get('asserts') == e['asserts']:
                ok.append((key, what, e['piece']))
                continue
        bad.append((key, what))
    return bad, ok, refused


def index_suite(text):
    """(counts dict or None, top-level failing test names) of `node --test` output."""
    if not text:
        return None, []
    num = {}
    for k in ('tests', 'pass', 'fail', 'cancelled', 'skipped'):
        m = re.search(r'^# %s (\d+)' % k, text, re.M)
        num[k] = int(m.group(1)) if m else None
    if num['tests'] is None:
        return None, []
    names = [re.sub(r'^not ok \d+ - ', '', l).strip() for l in text.splitlines() if l.startswith('not ok ')]
    return num, names


def read_selftests(out, rc, log_text, kind, ctx):
    """selftests / suite: run.json, the frozen check's DIFF lines with the exceptions, the overlay, index-tests.txt.
    ctx: exceptions (entries), overlay {dest, sha256} or None, control (the tests rerun) or None, intermittent (keys)."""
    out = Path(out)
    run = read_json(out / 'run.json')
    if run is None:
        if rc == 3 or 'no Daytona headroom' in (log_text or ''):
            return outcome(None, 'no room on the account within the tool\'s wait (no run.json)', 'wait')
        return outcome('infra', 'selftests: no run.json (exit %s)' % rc)
    s = run.get('summary') or {}
    boxes = run.get('boxes') or {}
    bad = ['box %s: %s' % (k, str(b.get('error'))[:120]) for k, b in boxes.items() if isinstance(b, dict) and b.get('error')]
    bad += ['box %s: deadline' % k for k, b in boxes.items() if isinstance(b, dict) and b.get('deadline')]
    if bad:
        return outcome('infra', '; '.join(bad), spend=run.get('spend_usd'))
    if s.get('infra'):
        return outcome('infra', 'tests failed on a missing native module, not on code: %s' % ', '.join(s['infra'])[:200],
                       spend=run.get('spend_usd'))
    if not s.get('complete'):
        return outcome('infra', 'selftests incomplete (%s of %s finished)' % (s.get('finished'), s.get('tests')),
                       spend=run.get('spend_usd'))
    want = ctx.get('overlay')
    if want:
        got = run.get('overlay') or []
        if not any(isinstance(o, dict) and o.get('dest') == want['dest'] and o.get('sha256') == want['sha256'] for o in got):
            return outcome('infra', 'the run does not record the throwaway pin overlay %s (sha256 %s...)' % (
                want['dest'], want['sha256'][:12]), spend=run.get('spend_usd'))
    check = run.get('check')
    control = ctx.get('control')
    if not isinstance(check, dict):
        return outcome('infra', 'the frozen check is not recorded in run.json', spend=run.get('spend_usd'))
    if 'skipped' in check:
        return outcome('failed', 'the frozen check was skipped (%s): nothing proves the self-test counts' % check['skipped'],
                       spend=run.get('spend_usd'))
    diffs = selftest_diffs(run, log_text)
    if check.get('rc') not in (0, None) and not diffs:
        return outcome('infra', 'the frozen check exited %s but no DIFF line was recorded' % check.get('rc'),
                       spend=run.get('spend_usd'))
    results = read_json(out / 'results.json', {})
    frozen = read_json(out / 'frozen-at-commit.json', {}) or {}
    frozen_tests = {t.get('key'): t for t in frozen.get('tests') or [] if isinstance(t, dict)}
    if control is not None:
        rerun = set(control.get('selftests') or [])
        diffs = [d for d in diffs if d[0] in rerun]
    unexcused, excused, refused = excuse_diffs(diffs, results, frozen_tests, ctx.get('exceptions') or [])
    failing_self = [k for k, _ in unexcused]
    failing_index = []
    if kind == 'suite' and (control is None or control.get('index')):
        counts, names = index_suite(read_text(out / 'index-tests.txt'))
        if counts is None:
            return outcome('infra', 'the server suite left no result (index-tests.txt)', spend=run.get('spend_usd'))
        if counts['fail'] or counts['cancelled']:
            failing_index = names or ['(%s failed, %s cancelled; no names)' % (counts['fail'], counts['cancelled'])]
        if control is not None:
            failing_index = [n for n in failing_index if n in set(control.get('index') or [])]
    notes = []
    if excused:
        notes.append('excused by exact entries: ' + '; '.join('%s (%s, piece %s)' % e for e in excused))
    if refused:
        notes.append('refused entries: ' + '; '.join(refused))
    data = dict(spend=run.get('spend_usd'), excused=[list(e) for e in excused], refused=refused,
                failing_selftests=failing_self, failing_index=failing_index,
                unexcused=['%s - %s' % d for d in unexcused],
                summary='%s/%s self-tests passed, check rc %s' % (s.get('passed'), s.get('tests'), check.get('rc')))
    if not failing_self and not failing_index:
        if control is not None:
            return outcome('infra', 'the control rerun is green: the failure did not repeat (intermittent)', **data)
        return outcome('passed', '; '.join([data['summary']] + notes), **data)
    what = []
    if failing_self:
        what.append('self-tests off their frozen counts: ' + '; '.join('%s - %s' % d for d in unexcused)[:400])
    if failing_index:
        what.append('server tests failing: ' + '; '.join(failing_index)[:400])
    if control is not None:
        return outcome('failed', 'red again on the control rerun (fresh machines, same commit): ' + ' | '.join(what), **data)
    seen = set(ctx.get('intermittent') or [])
    again = [t for t in failing_self + failing_index if t in seen]
    if again:
        return outcome('failed', 'red again after an earlier intermittent red this weekend (counts as the item\'s try): '
                       + ', '.join(again), **data)
    return outcome(None, ' | '.join(what + notes), 'control', **data)


def read_compose(out, rc, log_text, ctx):
    out = Path(out)
    run = read_json(out / 'run.json')
    if run is None:
        return outcome('infra', 'the container test left no run.json (exit %s)' % rc)
    spend = run.get('est_cost_usd')
    if run.get('error'):
        return outcome('infra', 'the container test run failed: %s' % str(run['error'])[:200], spend=spend)
    report = read_text(out / 'report.txt')
    if run.get('exit') is None or report is None:
        return outcome('infra', 'the container test did not finish (no exit code or no report)', spend=spend)
    want = ctx.get('overlay')
    if want:
        line = 'OVERLAY %s %s' % (want['dest'], want['sha256'])
        if line not in [l.strip() for l in report.splitlines()]:
            return outcome('infra', 'the report does not record the throwaway pin overlay %s' % want['dest'], spend=spend)
    fails = [l.strip() for l in report.splitlines() if l.startswith('FAIL ')]
    done = re.search(r'^DONE (\d+) PASS, (\d+) FAIL', report, re.M)
    if done and int(done.group(2)) == 0 and not fails and run.get('exit') == 0:
        return outcome('passed', 'DONE %s PASS, 0 FAIL' % done.group(1), spend=spend)
    if fails:
        return outcome('failed', '%d check(s) failed: %s' % (len(fails), '; '.join(fails[:4])[:400]), spend=spend,
                       fails=fails)
    return outcome('infra', 'the container test exited %s without a failing check' % run.get('exit'), spend=spend)


def read_content(rc, log_text):
    text = log_text or ''
    m = re.search(r'^# skipped (\d+)', text, re.M)
    skipped = int(m.group(1)) if m else None
    tests = re.search(r'^# tests (\d+)', text, re.M)
    names = [re.sub(r'^not ok \d+ - ', '', l).strip() for l in text.splitlines() if l.startswith('not ok ')]
    if rc == 0 and skipped == 0 and tests and int(tests.group(1)) > 0:
        return outcome('passed', 'the content tests pass (%s tests, 0 skipped)' % tests.group(1))
    why = names or (['%s skipped' % skipped] if skipped else ['exit %s' % rc])
    return outcome('failed', 'the content tests are not clean: ' + '; '.join(why)[:400], failing=names)


def classify_boxes(run, label=''):
    """Per shard from run.json's boxes: (infra reasons, crashed [(shard, rc)], ok)."""
    infra, crashed = [], []
    boxes = run.get('boxes') or []
    if isinstance(boxes, dict):
        boxes = list(boxes.values())
    pre = (label + ' ') if label else ''
    if not any(isinstance(b, dict) for b in boxes):
        # No machine listed: nothing ran, whatever "complete" says (a "ready" here would be read from nothing).
        return ['%srun.json lists no machine' % pre], []
    for b in boxes:
        if not isinstance(b, dict):
            continue
        slot = b.get('slot', b.get('box', '?'))
        for k in ('error', 'deadline', 'stopped'):
            if b.get(k):
                infra.append('%sbox %s: %s %s' % (pre, slot, k, str(b[k])[:120]))
        if b.get('failed'):
            for shard, why in (b['failed'] or {}).items():
                infra.append('%sshard %s: %s' % (pre, shard, str((why or {}).get('why', why))[:120]))
        for shard, rc in (b.get('rc') or {}).items():
            rc = str(rc).strip()
            if rc == '0':
                continue
            if rc in ('short', 'none') or not re.match(r'^-?\d+$', rc):
                infra.append('%sshard %s: rc %s' % (pre, shard, rc))
            elif not any(b.get(k) for k in ('error', 'deadline', 'stopped', 'failed')):
                crashed.append((shard, rc, b.get('shards') or [shard]))
    crashed_files = {'res-%s.jsonl.gz' % s for s, _, _ in crashed}
    missing = [m for m in (run.get('missing') or []) if m not in crashed_files]
    if missing and not infra:
        infra.append('%sno result file for %s' % (pre, ', '.join(missing[:6])))
    if not run.get('complete') and not infra and not crashed:
        infra.append('%sthe run is not complete' % pre)
    return infra, crashed


def _res_lines(folder):
    """Every JSON line of a run's result files (<folder>/res-*.jsonl.gz), one at a time."""
    import gzip
    for f in sorted(Path(folder).glob('res-*.jsonl.gz')):
        with gzip.open(str(f), 'rt', encoding='utf-8', errors='replace') as h:
            for line in h:
                line = line.strip()
                if not line:
                    continue
                try:
                    yield json.loads(line)
                except ValueError:
                    continue


def _row_sig(j):
    """A replay answer's delivered rows, as ab_diff.py / changed_detail.py compare them (kept as a short digest)."""
    sig = '|'.join(str(r.get('btih') or (r.get('nzb') or {}).get('guid')) + str(r.get('file')) for r in j.get('rows') or [])
    return hashlib.sha256(sig.encode('utf-8')).hexdigest()[:24]


def replay_rows_hash(ctl_dir, arm_dir):
    """(sha256 of the sorted changed-rows list, how many rows changed) of a replay: every answer in both arms whose
    delivered rows differ (the list changed_detail.py prints for the chat), each as `<anilist id>/<episode> <control
    rows> <arm rows>`; None when an arm has no result file. Equal hashes = the same rows changed the same way."""
    if not list(Path(ctl_dir).glob('res-*.jsonl.gz')) or not list(Path(arm_dir).glob('res-*.jsonl.gz')):
        return None, None
    ctl = {(j.get('anilistId'), j.get('episode')): _row_sig(j) for j in _res_lines(ctl_dir)}
    lines = []
    for j in _res_lines(arm_dir):
        k = (j.get('anilistId'), j.get('episode'))
        if k in ctl and ctl[k] != _row_sig(j):
            lines.append('%s/%s %s %s' % (k[0], k[1], ctl[k], _row_sig(j)))
    lines.sort()
    return hashlib.sha256('\n'.join(lines).encode('utf-8')).hexdigest(), len(lines)


def parity_rows_hash(out):
    """(sha256 of the sorted changed-rows list, how many) of a comparison: every row whose cause is not "same" (the
    rows the chat reads), each as [id, cause, ours]; None when the run left no result file."""
    if not list(Path(out).glob('res-*.jsonl.gz')):
        return None, None
    lines = sorted(json.dumps([j.get('id'), j.get('cause'), j.get('ours')], sort_keys=True, ensure_ascii=False)
                   for j in _res_lines(out) if j.get('cause') != 'same')
    return hashlib.sha256('\n'.join(lines).encode('utf-8')).hexdigest(), len(lines)


def read_replay(out_root_dir, name, rc, phase):
    """ab.sh's two arms: <out>/<name>-ctl/run.json and <name>-arm/run.json, the report <name>.report.txt."""
    if rc == 3:
        return outcome(None, 'held: no room beside a full check (ab.sh exit 3)', 'wait')
    infra, crashed, spend = [], [], 0.0
    for arm in ('ctl', 'arm'):
        run = read_json(Path(out_root_dir) / ('%s-%s' % (name, arm)) / 'run.json')
        if run is None:
            infra.append('%s: no run.json' % arm)
            continue
        spend += float(run.get('spend_usd') or 0)
        i, c = classify_boxes(run, arm)
        infra += i
        crashed += [(arm, s, r) for s, r, _ in c]
    report = Path(out_root_dir) / ('%s.report.txt' % name)
    data = dict(spend=round(spend, 3), report=str(report), crashed=['%s shard %s rc %s' % c for c in crashed])
    if infra:
        return outcome('infra', '; '.join(infra)[:400], **data)
    if crashed:
        logs = ', '.join('%s-%s/log-%s.txt' % (name, a, s) for a, s, _ in crashed)
        if phase == 'rerun':
            return outcome('failed', 'crashed again on fresh machines (the item\'s code; read %s)' % logs, **data)
        return outcome(None, 'a shard exited non-zero without a machine fault: %s; rerun once' % ', '.join(data['crashed']),
                       'rerun', **data)
    if rc not in (0, None):
        return outcome('infra', 'ab.sh exited %s with every shard at 0' % rc, **data)
    h, n = replay_rows_hash(Path(out_root_dir) / ('%s-ctl' % name), Path(out_root_dir) / ('%s-arm' % name))
    if h is None or n is None:
        return outcome('infra', 'every shard 0 but an arm left no result file (res-*.jsonl.gz): nothing to read', **data)
    data.update(rows_hash=h, changed_rows=n)
    return outcome('ready', 'both arms complete, every shard 0; the reading decides (%s%s)' % (
        report.name, ', %d changed rows' % n if n is not None else ''), **data)


def _parity_boxes(run):
    boxes = run.get('boxes') or []
    return [b for b in (list(boxes.values()) if isinstance(boxes, dict) else boxes) if isinstance(b, dict)]


def _parity_box_ok(b):
    """A comparison box with no machine fault whose every process exited "0" (its result file is whole)."""
    rcs = b.get('rc') or {}
    return bool(rcs) and not any(b.get(k) for k in ('error', 'deadline', 'stopped', 'failed')) and all(
        str(v).strip() == '0' for v in rcs.values())


def merge_parity(first, out, run):
    """(folder, None) holding the first run's whole result files and every result file of the rerun of its crashed
    shards, or (None, why). run_pipeline_parity.py writes one file per machine (res-<slot>), and a rerun with
    --only-shards numbers its machines from 0 again, so the files are copied under new numbers; merged.json says
    which file came from where. The two runs must cover the first run's pack shards exactly, with no shard twice."""
    if not isinstance(first, dict) or 'good_files' not in first or not first.get('all_shards'):
        return None, 'the first run\'s whole shards are not recorded, so the rerun cannot be joined to it'
    want = {int(x) for x in first['all_shards']}
    good = {int(x) for x in first.get('good_shards') or []}
    again = {int(x) for b in _parity_boxes(run) for x in b.get('shards') or []}
    if good & again:
        return None, 'the rerun ran shards the first run had whole: %s' % ','.join(map(str, sorted(good & again)[:12]))
    if (good | again) != want:
        return None, 'the first run and the rerun do not cover the pack: shards %s missing%s' % (
            ','.join(map(str, sorted(want - good - again)[:12])) or 'none',
            ', shards %s not in the first run' % ','.join(map(str, sorted((good | again) - want)[:12])) if (good | again) - want else '')
    src = Path(first.get('first_out') or '')
    files = {}
    for name in sorted(first['good_files']):
        p = src / name
        if not p.is_file():
            return None, 'the first run\'s result file %s is gone' % p
        files['res-%d.jsonl.gz' % len(files)] = str(p)
    rerun_files = sorted(Path(out).glob('res-*.jsonl.gz'))
    if not rerun_files:
        return None, 'the rerun left no result file'
    for p in rerun_files:
        files['res-%d.jsonl.gz' % len(files)] = str(p)
    merged = Path(out).parent / ('%s-merged' % Path(out).name)
    merged.mkdir(parents=True, exist_ok=True)
    for dst, s in files.items():
        shutil.copyfile(s, str(merged / dst))
    write_json(merged / 'merged.json', {'first': str(src), 'rerun': str(out), 'shards': sorted(want),
                                        'first_shards': sorted(good), 'rerun_shards': sorted(again), 'files': files})
    return merged, None


def read_parity(out, rc, phase, first=None):
    """run_pipeline_parity.py's run.json. A crashed box: its pack shards rerun once; the rerun's reading (and its
    rows_hash) covers the first run's whole files and the rerun's together (`first`: the first reading's data)."""
    run = read_json(Path(out) / 'run.json')
    if run is None:
        return outcome('infra', 'the comparison left no run.json (exit %s)' % rc)
    infra, crashed = classify_boxes(run)
    data = dict(spend=run.get('spend_usd'), out=str(out))
    if infra:
        return outcome('infra', '; '.join(infra)[:400], **data)
    if crashed:
        shards = sorted({int(x) for _, _, sh in crashed for x in sh})
        data['rerun_shards'] = shards
        if phase == 'rerun':
            return outcome('failed', 'crashed again on fresh machines (the item\'s code; read the box logs in %s)' % out, **data)
        boxes = _parity_boxes(run)
        whole = [b for b in boxes if _parity_box_ok(b)]
        data.update(first_out=str(out), good_files=sorted('res-%s.jsonl.gz' % s for b in whole for s in b['rc']),
                    good_shards=sorted({int(x) for b in whole for x in b.get('shards') or []}),
                    all_shards=sorted({int(x) for b in boxes for x in b.get('shards') or []}
                                      | {int(x) for x in run.get('missingShards') or []}))
        return outcome(None, 'box(es) %s exited non-zero; pack shards %s rerun once' % (
            ', '.join('%s rc %s' % (s, r) for s, r, _ in crashed), ','.join(map(str, shards))), 'rerun', **data)
    read_dir = Path(out)
    if phase == 'rerun' and first is not None:
        merged, why = merge_parity(first, out, run)
        if why:
            return outcome('infra', why, **data)
        read_dir = merged
        data.update(out=str(merged), merged_from=[str(first.get('first_out')), str(out)])
    h, n = parity_rows_hash(read_dir)
    if h is None or n is None:
        return outcome('infra', 'every shard 0 but the comparison left no result file (res-*.jsonl.gz): nothing to read',
                       **data)
    data.update(rows_hash=h, changed_rows=n)
    return outcome('ready', 'every shard 0; the reading decides%s' % (
        ' (%d rows not the same)' % n if n is not None else ''), **data)


def load_minutes(levels):
    """How long run_load.py's load runs: the levels' seconds (default 1:60,10:120,50:120,200:120), plus 30 min for its
    box, the copy and the warm-up."""
    secs = 0
    for part in str(levels or '1:60,10:120,50:120,200:120').split(','):
        try:
            secs += float(part.split(':')[1])
        except (IndexError, ValueError):
            secs += 120
    return int(math.ceil(secs / 60.0)) + 30


def read_load(out, rc):
    """run_load.py: exit 0 with its run.json and no error = ready (the numbers are read); otherwise the run broke."""
    run = read_json(Path(out) / 'run.json')
    if run is None:
        return outcome('infra', 'the load run left no run.json (exit %s)' % rc)
    if run.get('error') or rc != 0:
        return outcome('infra', 'the load run failed: %s' % str(run.get('error') or 'exit %s' % rc)[:200])
    return outcome('ready', 'the load ran on %s (label %s); the numbers are read' % (
        ', '.join(c[:12] for c in run.get('commits') or []), (run.get('labels') or {}).get('job')), out=str(out))


# The app's jobs on rented machines (run_app_tests.py).

def windows_only(adir=None):
    """(commands, guards) judged on the PC only: apptest-windows-only.json beside the kit, {"commands": [{"cmd", "why"}],
    "guards": [{"name", "why"}]}. A command is named by its text (its place in a group moves when one is added)."""
    data = read_json(Path(adir or autopilot_dir()) / WINDOWS_ONLY, {}) or {}
    cmds = [str(e.get('cmd')).strip() for e in data.get('commands') or [] if isinstance(e, dict) and e.get('cmd')]
    guards = [str(e.get('name')).strip() for e in data.get('guards') or [] if isinstance(e, dict) and e.get('name')]
    return cmds, guards


def _app_run(out, rc, log_text, what):
    """run.json of run_app_tests.py, or the outcome when it is missing or a machine failed."""
    run = read_json(Path(out) / 'run.json')
    if run is None:
        if rc == 3 or 'no Daytona headroom' in (log_text or ''):
            return None, outcome(None, 'no room on the account within the tool\'s wait (no run.json)', 'wait')
        return None, outcome('infra', '%s: no run.json (exit %s)' % (what, rc))
    spend = run.get('spend_usd')
    boxes = run.get('boxes') or {}
    bad = ['machine %s (%s): %s' % (k, b.get('group') or what, str(b.get('error'))[:120]) for k, b in boxes.items()
           if isinstance(b, dict) and b.get('error')]
    bad += ['machine %s (%s): deadline' % (k, b.get('group') or what) for k, b in boxes.items() if isinstance(b, dict) and b.get('deadline')]
    if bad:
        return None, outcome('infra', '; '.join(bad)[:400], spend=spend)
    if not run.get('complete'):
        return None, outcome('infra', '%s did not finish on every machine' % what, spend=spend)
    return run, None


def read_apptest(out, rc, log_text, ctx):
    """apptest: every command's record (steps.json). Not judged: the Windows-only commands (owed on the PC). A red goes to
    the control rerun of only the failing commands; red again = failed; green on the rerun = infra + a finding."""
    run, early = _app_run(out, rc, log_text, 'the app test')
    if early:
        return early
    spend = run.get('spend_usd')
    steps = (read_json(Path(out) / 'steps.json', {}) or {}).get('steps')
    if not steps:
        return outcome('infra', 'the app test left no command records (steps.json)', spend=spend)
    win = set(ctx.get('windows_only') or [])
    owed = [s['id'] for s in steps if str(s.get('cmd', '')).strip() in win]
    owed_cmds = [str(s.get('cmd', '')).strip() for s in steps if str(s.get('cmd', '')).strip() in win]
    judged = [s for s in steps if str(s.get('cmd', '')).strip() not in win]
    control = ctx.get('control')
    if control is not None:
        rerun = set(control.get('steps') or [])
        judged = [s for s in judged if s.get('id') in rerun]
    bad = [s for s in judged if s.get('status') != 'pass']
    checks = sum(int(s.get('calls') or 0) for s in judged)
    data = dict(spend=spend, failing_steps=[s['id'] for s in bad], failing_cmds=[str(s.get('cmd', '')).strip() for s in bad],
                windows_only=owed, windows_only_cmds=owed_cmds, summary='%d/%d commands passed (%d checks)' % (len(judged) - len(bad), len(judged), checks))
    owed_note = ('; owed on the PC (Windows-only): ' + ', '.join(owed)) if owed else ''
    if not bad:
        if control is not None:
            return outcome('infra', 'the control rerun is green: the failure did not repeat (intermittent)', **data)
        return outcome('passed', data['summary'] + owed_note, **data)
    what = 'commands not passing: ' + '; '.join('%s %s (rc %s, %s checks)' % (s['id'], s.get('status'), s.get('rc'), s.get('calls'))
                                                 for s in bad)[:400]
    if control is not None:
        return outcome('failed', 'red again on the control rerun (fresh machines, same commit): ' + what, **data)
    seen = set(ctx.get('intermittent') or [])
    again = [c for c in data['failing_cmds'] if c in seen]
    if again:
        return outcome('failed', 'red again after an earlier intermittent red this weekend (counts as the item\'s try): '
                       + ', '.join(again)[:300], **data)
    return outcome(None, what, 'control', **data)


def read_guards(out, rc, log_text, ctx):
    """guards: each guard's verdict (run-guards.mjs's own record). A guard that failed = failed; one that could not run
    on the machine = infra; Windows-only guards are not judged here."""
    run, early = _app_run(out, rc, log_text, 'the guard checks')
    if early:
        return early
    spend = run.get('spend_usd')
    g = run.get('guards') or {}
    results = g.get('results')
    if not isinstance(results, list) or not results:
        return outcome('infra', 'the guard checks left no per-guard record (guards.json)', spend=spend)
    win = set(ctx.get('windows_only_guards') or [])
    owed = [r['name'] for r in results if r.get('name') in win]
    judged = [r for r in results if r.get('name') not in win]
    failed = [r['name'] for r in judged if r.get('code') == 1]
    broke = [r['name'] for r in judged if r.get('code') not in (0, 1)]
    data = dict(spend=spend, failing_guards=failed, broken_guards=broke, windows_only=owed, guards_commit=run.get('guardsCommit'))
    notes = []
    if owed:
        notes.append('owed on the PC (Windows-only): ' + ', '.join(owed))
    if run.get('guardsUncommitted'):
        notes.append('the guards folder has uncommitted changes (%s); the machine ran its commit %s' % (
            ', '.join(run['guardsUncommitted'][:4]), str(run.get('guardsCommit'))[:12]))
    if failed:
        return outcome('failed', 'guards failed: %s' % ', '.join(failed) + ''.join('; ' + n for n in notes), **data)
    if broke:
        return outcome('infra', 'guards could not run on the machine: %s' % ', '.join(broke), **data)
    return outcome('passed', '%d guards held (guards %s)' % (len(judged), str(run.get('guardsCommit'))[:12])
                   + ''.join('; ' + n for n in notes), **data)


# The full check (server-driven).

def parse_status(text):
    """server_job.sh status <job>: exit.json, steps, job.out tail, docker top (step 0's order)."""
    st = {'exit': None, 'exit_raw': None, 'steps': [], 'tail': [], 'top': None, 'ok': False}
    lines = (text or '').splitlines()
    i, seen = 0, set()
    while i < len(lines):
        line = lines[i]
        if line.startswith('exit.json:'):
            seen.add('exit')
            raw = line[len('exit.json:'):].strip()
            st['exit_raw'] = raw
            if raw and raw != 'none':
                try:
                    st['exit'] = json.loads(raw)
                except ValueError:
                    st['exit'] = None
        elif line.startswith('steps:'):
            seen.add('steps')
            st['steps'] = line[len('steps:'):].split()
        elif line.startswith('job.out tail:'):
            seen.add('tail')
            i += 1
            while i < len(lines) and not lines[i].startswith('docker top:'):
                st['tail'].append(lines[i])
                i += 1
            continue
        elif line.startswith('docker top:'):
            seen.add('top')
            raw = line[len('docker top:'):].strip()
            st['top'] = None if raw in ('', 'none') else raw
        i += 1
    st['ok'] = {'exit', 'steps', 'tail', 'top'} <= seen
    return st


ATTEMPT_RE = re.compile(r'^== attempt (\S+) start (\S+)')
START_ATTEMPT_RE = re.compile(r'^attempt (\S+)\s*$', re.M)   # server_job.sh gate prints the attempt id it gave
EARLY_RE = re.compile(r'EXIT=(\d+) ATTEMPT=(\S+)')


def current_exit(st, attempt, started):
    """The exit record of THIS attempt: exit.json naming it (or written after our start), else an early exit line."""
    e = st.get('exit')
    if isinstance(e, dict):
        if attempt and e.get('attempt') == attempt:
            return e
        at = parse_time(e.get('at'))
        t0 = parse_time(started)
        if not attempt and at and t0 and at >= t0 - timedelta(minutes=2):
            return e
    for line in reversed(st.get('tail') or []):
        m = EARLY_RE.search(line)
        if m and (not attempt or m.group(2) == attempt):
            return {'attempt': m.group(2), 'code': int(m.group(1)), 'verdict': None, 'early': True}
    return None


def attempt_marker(st, started):
    t0 = parse_time(started)
    for line in reversed(st.get('tail') or []):
        m = ATTEMPT_RE.match(line.strip())
        if m:
            at = parse_time(m.group(2))
            if t0 is None or at is None or at >= t0 - timedelta(minutes=2):
                return m.group(1)
    return None


def recall_prev(verdict):
    """(owed reasons) from the verdict file's recallPrev: a missing record never counts as 0 lost."""
    owed = []
    rp = verdict.get('recallPrev') if isinstance(verdict, dict) else None
    for k in ('fullpos', 'pk'):
        rec = rp.get(k) if isinstance(rp, dict) else None
        lost = rec.get('lost') if isinstance(rec, dict) else None
        if not isinstance(lost, int) or isinstance(lost, bool):
            owed.append('recallPrev.%s has no lost count' % k)
        elif lost != 0:
            owed.append('recallPrev.%s lost %d rows' % (k, lost))
    return owed


def map_fullcheck_exit(e, st):
    """A finished attempt's exit record -> (class, detail, next). next: 'wait', 'rerun' (same job name), None."""
    code, verdict = e.get('code'), e.get('verdict')
    tail = '\n'.join(st.get('tail') or [])
    if code == 0 and verdict == 'PASS':
        return 'passed', 'verdict PASS', None
    if code == 9 and verdict == 'FAIL':
        return 'failed', 'verdict FAIL (the item\'s result; the verdict files are in the job\'s verdict/ folder)', None
    if code == 4:
        return None, 'another server job held the lock (exit 4)', 'wait'
    if code == 6:
        return 'infra', ('the check would not lead its own process group (gate-start.sh exit 6: started without setsid?), '
                         'so no check started and no process group was recorded to stop'), 'rerun'
    if code in (5, 3):
        return 'hold', {5: 'the server has not enough disk (exit 5)', 3: 'the server has no rented-machine key (exit 3)'}[code], None
    if code == 2 and re.search(r'\bno (rows of the previous side|.*seed-gate|side \S+ to compare)|the history copy has no commit', tail):
        return 'hold', 'a missing input or previous side (exit 2): %s' % [l for l in st['tail'] if 'no ' in l][-1:], None
    return 'infra', 'the check stopped at a step (exit %s, verdict %s)' % (code, verdict), 'rerun'


GROUP_STOP = '''J=/data/jobs/{job}
read pg st < "$J/pgid" || {{ echo "no pgid"; exit 3; }}
now=$(sed 's/.*) //' /proc/$pg/stat 2>/dev/null | cut -d' ' -f20)
if [ "$now" != "$st" ]; then echo "the leader $pg is not the check's (start $now, recorded $st)"; exit 4; fi
kill -TERM -- -"$pg" && echo "stopped group $pg" || exit 5
'''
LOCK_CHECK = 'flock -n /data/jobs/lock true && echo LOCK-FREE || echo LOCK-HELD\n'
DISK_CHECK = "df -Pk /data | awk 'NR==2 {print $4}'\n"


# ---------------------------------------------------------------- the queue

class Queue:
    def __init__(self, outside=None, adir=None):
        self.out = outside or Outside()
        self.adir = Path(adir or autopilot_dir())
        self.base = self.adir / 'state' / 'boxq'
        for d in ('in', 'running', 'done', 'attempts', 'overlay'):
            (self.base / d).mkdir(parents=True, exist_ok=True)
        self.lines = []
        self._live = {}

    # -- files
    def p(self, *parts):
        return self.base.joinpath(*parts)

    def say(self, line):
        self.lines.append(line)

    def event(self, jid, what, **kw):
        append_jsonl(self.p('events.jsonl'), dict({'at': iso(), 'job': jid, 'what': what}, **kw))

    def finding(self, text, source, key=None):
        """One ledger finding (once per key)."""
        if key:
            seen = read_json(self.p('findings-keys.json'), {}) or {}
            if key in seen:
                return False
            seen[key] = iso()
            write_json(self.p('findings-keys.json'), seen)
        append_jsonl(self.p('findings.jsonl'), {'at': iso(), 'text': text, 'source': source})
        try:
            self.out.ledger_add(text, source)
        except Exception as e:  # noqa: BLE001
            self.say('the ledger could not take a finding (%s); it is in state/boxq/findings.jsonl' % type(e).__name__)
        return True

    def jobs(self, where):
        out = []
        for f in sorted(self.p(where).glob('*.json')):
            j = read_json(f)
            if isinstance(j, dict):
                out.append(j)
        return out

    def find(self, jid):
        for where in ('in', 'running', 'done'):
            j = read_json(self.p(where, jid + '.json'))
            if j:
                return where, j
        return None, None

    def save(self, where, job):
        write_json(self.p(where, job['id'] + '.json'), job)

    def move(self, job, src, dst):
        self.save(dst, job)
        if src != dst:
            try:
                self.p(src, job['id'] + '.json').unlink()
            except OSError:
                pass

    # -- stop state
    def stop_state(self):
        """('none'|'usage'|'full', flag time). A pure usage stop: every stop line since the flag went up is heartbeat."""
        flag = stopflag.read_flag()
        if flag is None:
            return 'none', None
        hist = stopflag.history()
        idx = None
        for i, e in enumerate(hist):
            if e.get('action') == 'set':
                idx = i
        lines = [e for e in hist[idx:] if e.get('action') in ('set', 'set-while-set')] if idx is not None else []
        causes = {e.get('cause') for e in lines} | {flag.get('cause')}
        return ('usage' if causes == {'heartbeat'} else 'full'), flag.get('at')

    # -- submit
    def train_args(self, kind, args, control=None, prev=None):
        """The train's form (`--control <commit>`, `--prev <commit>`, no --arg): what each kind needs, filled from those
        two commits and the weekend's settings (config.json / config.local.json). An --arg given wins."""
        args = dict(args or {})
        cfg = read_config()

        def need(key, cfg_key):
            if not str(args.get(key) or '').strip():
                v = cfg.get(cfg_key)
                if v in (None, ''):
                    raise Usage('the kind %s needs --arg %s=... or the setting %s in config.local.json (set at the '
                                'weekend\'s set-up)' % (kind, key, cfg_key))
                args[key] = str(v)

        if kind in ('selftests', 'suite', 'compose', 'load', 'apptest', 'guards', 'appe2e', 'image'):
            need('tools_commit', 'boxq_tools_commit')
            if kind in ('selftests', 'suite', 'compose') and str(args.get('overlay', 'on')).lower() not in ('on', 'off'):
                raise Usage('--arg overlay= is on (the default) or off, not %r' % args.get('overlay'))
        if kind == 'replay':
            if control and not args.get('ctl'):
                args['ctl'] = control
            need('ctl', 'boxq_replay_ctl')
            need('pairs', 'boxq_replay_pairs')
            need('frozen', 'boxq_replay_frozen')
            if cfg.get('boxq_tools_commit') and not args.get('tools_commit'):
                args['tools_commit'] = str(cfg['boxq_tools_commit'])
        elif kind == 'parity':
            need('pack', 'boxq_parity_pack')
            need('frozen', 'boxq_parity_frozen')
            if cfg.get('boxq_tools_commit') and not args.get('tools_commit'):
                args['tools_commit'] = str(cfg['boxq_tools_commit'])
        elif kind == 'fullcheck':
            need('tools_commit', 'boxq_tools_commit')
            if not args.get('prev_side'):
                if prev:
                    side = self.side_of(prev)
                    if not side:
                        raise Usage('the previous matcher place %s has no passed full check in the queue\'s results, so '
                                    'its side is not known: give --arg prev_side=<its side>' % str(prev)[:12])
                    args['prev_side'] = side
                else:
                    need('prev_side', 'boxq_first_prev_side')
            if cfg.get('boxq_fullcheck_allowlist_upto') not in (None, '') and not args.get('allowlist_upto'):
                args['allowlist_upto'] = str(cfg['boxq_fullcheck_allowlist_upto'])
        return args

    def side_of(self, commit):
        """The side of the newest passed full check of `commit` (full sha or a prefix of at least 7)."""
        c = str(commit).lower()
        if len(c) < 7:
            return None
        best = None
        for j in self.jobs('done'):
            if j.get('kind') != 'fullcheck' or not str(j.get('commit', '')).lower().startswith(c):
                continue
            r = read_json(self.p('done', j['id'], 'result.json'), {}) or {}
            if r.get('class') == 'passed' and r.get('side') and (best is None or str(r.get('ended')) > str(best.get('ended'))):
                best = r
        return best.get('side') if best else None

    def submit(self, kind, repo, commit, args=None, item=None, chat=None, tree=None, full_commit=None, control=None,
               prev=None):
        if kind not in KINDS:
            raise Usage('the kind %r is not one of: %s' % (kind, ', '.join(KINDS)))
        args = self.train_args(kind, args, control, prev)
        allowed = KIND_ARGS[kind] | COMMON_ARGS
        for k in args:
            if k not in allowed:
                raise Usage('the kind %s takes no argument %r (it takes: %s)' % (kind, k, ', '.join(sorted(allowed)) or 'none'))
        for k in KIND_NEEDS.get(kind, ()):
            if not str(args.get(k) or '').strip():
                raise Usage('the kind %s needs --arg %s=...' % (kind, k))
        if kind == 'local':
            try:
                cmd = json.loads(args['cmd'])
                assert isinstance(cmd, list) and cmd and all(isinstance(x, str) for x in cmd)
            except (ValueError, AssertionError):
                raise Usage('local: --arg cmd= is a JSON list of strings, e.g. ["python","x.py"]')
        if kind in APP_KINDS and repo != 'app':
            raise Usage('the kind %s tests an app commit (--repo app)' % kind)
        if kind not in APP_KINDS and kind not in ('local', 'image') and repo != 'server':
            raise Usage('the kind %s runs on the server repo (--repo server)' % kind)
        state, _ = self.stop_state()
        if state != 'none':
            return None, 'refused: the work is stopped (%s); nothing new is queued' % stopflag.describe(stopflag.read_flag())
        if tree is None or full_commit is None:
            rp = repo_path(repo)
            rc, out = self.out.git(rp, 'rev-parse', '--verify', '%s^{commit}' % commit)
            if rc != 0:
                raise Usage('%s is not a commit of the %s repo' % (commit, repo))
            full_commit = out.strip().splitlines()[-1]
            rc, out = self.out.git(rp, 'rev-parse', '%s^{tree}' % full_commit)
            tree = out.strip().splitlines()[-1]
        jid = job_id(kind, repo, tree, args)
        where, old = self.find(jid)
        # Every line ends with the job id: the train takes the last word printed.
        if old:
            if where == 'done':
                res = read_json(self.p('done', jid, 'result.json'), {}) or {}
                return jid, '(already done: %s; --arg again=N for a new run) %s' % (res.get('class'), jid)
            return jid, '(already %s) %s' % ('queued' if where == 'in' else 'running', jid)
        job = {'id': jid, 'kind': kind, 'repo': repo, 'commit': full_commit, 'tree': tree, 'args': args, 'item': item,
               'chat': chat, 'submitted': iso(), 'state': 'queued', 'phase': 'main', 'infra': 0, 'lost': 0, 'n': 0,
               'history': [], 'avoid': [], 'control_commit': control, 'prev_commit': prev}
        tmp = self.p('in', jid + '.json.tmp')
        tmp.write_text(json.dumps(job, indent=1, ensure_ascii=False) + '\n', encoding='utf-8', newline='\n')
        os.replace(str(tmp), str(self.p('in', jid + '.json')))
        self.event(jid, 'submitted', kind=kind, commit=full_commit, item=item)
        return jid, jid

    def cancel(self, jid, why='cancelled'):
        where, job = self.find(jid)
        if job is None:
            return 1, 'no job %s' % jid
        if where == 'done':
            return 0, 'job %s already has a result' % jid
        if where == 'in':
            self.finish(job, 'in', 'infra', 'cancelled: %s' % why, cancelled=True)
            return 0, 'job %s cancelled before it started' % jid
        if job['kind'] == 'fullcheck':
            return 1, 'job %s is the server\'s full check: once started it always finishes (not cancelled)' % jid
        job['cancel'] = why
        self.save('running', job)
        return 0, 'job %s will be stopped at the next round' % jid

    # -- accounts: health and room
    def health(self):
        return read_json(self.p('accounts.json'), {}) or {}

    def paused(self, acct, h=None):
        h = h if h is not None else self.health()
        until = parse_time((h.get(acct) or {}).get('paused_until'))
        return until is not None and until > now()

    def note_infra(self, acct, jid, detail):
        """Account health: 3 infra on one account within 30 min -> paused 30 min, those jobs' retries given back.
        Returns True when this job's infra is not counted (the account is paused for it)."""
        if not acct:
            return False
        h = self.health()
        rec = h.setdefault(acct, {})
        hist = [e for e in rec.get('infra', []) if minutes_since(e['at']) <= HEALTH_WINDOW_MIN]
        hist.append({'at': iso(), 'job': jid})
        rec['infra'] = hist
        suspended = 'suspended' in (detail or '').lower()
        pause = suspended or len(hist) >= HEALTH_COUNT
        refund = False
        if pause and not self.paused(acct, h):
            rec['paused_until'] = iso(now() + timedelta(minutes=HEALTH_PAUSE_MIN))
            rec['why'] = 'the account is suspended' if suspended else '%d machine failures in %d min' % (len(hist), HEALTH_WINDOW_MIN)
            rec['suspended'] = suspended
            self.finding('Account %s paused for %d minutes: %s; its jobs move to the other account or wait, without using a retry'
                         % (acct, HEALTH_PAUSE_MIN, rec['why']), 'boxq account health', key='pause-%s-%s' % (acct, iso()[:16]))
            for e in hist:
                if e['job'] == jid or e.get('refunded'):
                    e['refunded'] = True
                    continue
                for where in ('in', 'running'):
                    j = read_json(self.p(where, e['job'] + '.json'))
                    if j and j.get('infra', 0) > 0:
                        j['infra'] -= 1
                        self.save(where, j)
                        e['refunded'] = True
            refund = True
        elif self.paused(acct, h):
            refund = True
        write_json(self.p('accounts.json'), h)
        return refund

    def live(self, acct):
        """The account's machines this round (cached), or None when the list cannot be read."""
        if acct not in self._live:
            _, keys = accounts()
            try:
                self._live[acct] = self.out.machines(acct, keys.get(acct))
            except Exception as e:  # noqa: BLE001
                self.say('the machine list of %s could not be read (%s): nothing new is placed there this round' % (
                    acct, str(e)[:120]))
                self._live[acct] = None
        return self._live[acct]

    @staticmethod
    def counts(machine):
        return str(machine.get('state', '')).lower() not in ('destroyed', 'archived', 'stopped', 'error', 'build_failed')

    def room(self, acct, running):
        """(free vCPU, live vCPU, placed peaks, other work beside a full check) of one account."""
        ms = self.live(acct)
        if ms is None:
            return None
        live = sum(int(m.get('cpu') or 0) for m in ms if self.counts(m))
        gate = sum(int(m.get('cpu') or 0) for m in ms if self.counts(m)
                   and str((m.get('labels') or {}).get('job', '')).startswith(GATE_JOB_PREFIXES))
        placed = sum(peak(j) for j in running if (j.get('attempt') or {}).get('account') == acct
                     and j['kind'] in MACHINE_KINDS)
        return {'free': quota() - max(live, placed), 'live': live, 'placed': placed, 'other': max(live - gate, placed)}

    # -- the PC
    def pc_lock(self):
        """The PC lock (state/pc.lock, owned by looks.py), read by looks.py's own rule: a `run` lock while its process
        runs, a `take` lock while its chat's heartbeat (or the taking) is under 45 min old, any lock during a heartbeat
        stop. An unreadable lock file counts as held."""
        if not (self.adir / 'state' / 'pc.lock').exists():
            return False
        try:
            import looks
        except ImportError:
            return False
        h = looks.holder(self.adir)
        if h is None:
            return True
        return looks.holder_alive(self.adir, h)

    def pc_lock_wanted(self):
        p = self.adir / 'state' / 'pc.lock.want'
        if not p.exists():
            return False
        return (time.time() - p.stat().st_mtime) / 60.0 < PC_LOCK_WANT_MAX_MIN

    def upload_cap(self):
        rate = os.environ.get('BOXQ_UPLOAD_MB_S') or (read_json(self.p('upload-rate.json'), {}) or {}).get('mb_s')
        try:
            return max(1, int(math.floor(float(rate) / 20.0)))
        except (TypeError, ValueError):
            return 1

    # -- the tick
    def tick(self):
        self._live = {}
        state, flag_at = self.stop_state()
        if state == 'full':
            self.say('stopped (%s): nothing starts; running jobs are stopped (a server full check finishes)'
                     % stopflag.describe(stopflag.read_flag()))
        elif state == 'usage':
            self.say('usage stop: nothing new; running jobs and the checks queued before it go on')
        for job in self.jobs('running'):
            try:
                self.check_running(job, state)
            except Exception as e:  # noqa: BLE001
                self.say('job %s could not be checked this round: %s: %s' % (job['id'], type(e).__name__, str(e)[:160]))
        if state != 'full':
            self.start_queued(state, flag_at)
        snap = self.snapshot()
        write_json(self.p('status.json'), snap)
        return snap

    # -- running jobs
    def check_running(self, job, state):
        a = job.get('attempt') or {}
        if job['kind'] == 'fullcheck' and job.get('state') in ('server', 'hold', 'stopping'):
            return self.poll_fullcheck(job, state)
        runner = a.get('runner') or {}
        rcf = Path(a['rc_file']) if a.get('rc_file') else None
        rcrec = read_json(rcf) if rcf else None
        if rcrec is not None:
            return self.read_attempt(job, rcrec)
        alive = self.out.alive(runner.get('pid'), runner.get('start'))
        if not alive:
            self.sweep(job)
            job['runner_lost'] = job.get('runner_lost', 0) + 1
            if job['runner_lost'] > RUNNER_LOST_MAX:
                self.finding('Job %s (%s of item %s on %s): its runner died without a result %d times; its machines are '
                             'deleted and it is stuck' % (job['id'], job['kind'], job.get('item'), job['commit'][:12],
                                                          job['runner_lost']), 'boxq job %s' % job['id'],
                             key='runner-lost-%s' % job['id'])
                return self.finish(job, 'running', 'stuck', 'stuck: the runner died without a result %d times (a boxq '
                                   'crash, a PC restart or the runner itself); last attempt %s' % (
                                       job['runner_lost'], a.get('n')))
            return self.requeue(job, 'the runner is gone without a result (a boxq crash or a PC restart, %d of %d): '
                                'requeued, no retry' % (job['runner_lost'], RUNNER_LOST_MAX), interrupted=True)
        if not a.get('adopted') and a.get('tick_pid') != os.getpid():
            a['adopted'] = iso()
            self.save('running', job)
            self.event(job['id'], 'adopted', runner=runner)
        if job.get('cancel'):
            self.stop_runner(job)
            return self.finish(job, 'running', 'infra', 'cancelled: %s' % job['cancel'], cancelled=True)
        if state == 'full' and job['kind'] != 'fullcheck':   # a full check's start may already have launched it
            self.stop_runner(job)
            return self.requeue(job, 'stopped by the stop flag (not a failure): requeued, no retry', interrupted=True)
        limit = a.get('limit_min') or 60
        if minutes_since(a.get('started')) > limit:
            self.stop_runner(job)
            return self.settle(job, outcome('infra', 'over its time limit of %d min (from placement): stopped, its machines '
                                                     'deleted by their labels' % limit))

    def stop_runner(self, job):
        a = job.get('attempt') or {}
        pid = (a.get('runner') or {}).get('pid')
        if pid and self.out.alive(pid, (a.get('runner') or {}).get('start')):
            self.out.kill_tree(pid)
        self.sweep(job)

    def sweep(self, job):
        """Deletes the job's machines on its account, found by the exact job labels that carry its tag."""
        a = job.get('attempt') or {}
        acct = a.get('account')
        if not acct or job['kind'] not in MACHINE_KINDS:
            return 0
        ms = self.live(acct) or []
        tag = job_tag(job['id'])
        exact = a.get('job_label')

        def ours(lab):
            if lab.get('owner') not in OWNERS:
                return False
            if exact:   # a tool given --job-label: only that exact label
                return lab.get('job') == exact
            return tag in str(lab.get('job', '')) or lab.get('boxq') == job['id']
        mine = [m for m in ms if ours(m.get('labels') or {})]
        if mine:
            _, keys = accounts()
            self.out.delete_machines(acct, keys.get(acct), [m['id'] for m in mine])
            self.event(job['id'], 'swept', account=acct, labels=sorted({(m.get('labels') or {}).get('job') for m in mine}))
            self._live.pop(acct, None)
        return len(mine)

    def read_attempt(self, job, rcrec):
        a = job['attempt']
        rc = rcrec.get('rc')
        log_text = read_text(a.get('log'), limit=200000)
        kind, phase = job['kind'], job.get('phase', 'main')
        ctx = {'overlay': a.get('overlay'), 'exceptions': a.get('exceptions') or [], 'control': a.get('control'),
               'intermittent': list((read_json(self.p('intermittent.json'), {}) or {}).keys()),
               'windows_only': a.get('windows_only') or [], 'windows_only_guards': a.get('windows_only_guards') or []}
        if kind == 'fullcheck':
            return self.fullcheck_started(job, rc, log_text)
        why = self.tool_refused(job, rc, log_text)
        if why:
            return self.refused(job, why)
        if kind in ('selftests', 'suite'):
            o = read_selftests(a['out'], rc, log_text, kind, ctx)
        elif kind == 'compose':
            o = read_compose(a['out'], rc, log_text, ctx)
        elif kind == 'content':
            o = read_content(rc, log_text)
        elif kind == 'replay':
            o = read_replay(a['out'], a['ab_name'], rc, phase)
        elif kind == 'parity':
            o = read_parity(a['out'], rc, phase, first=(job.get('rerun') or {}) if phase == 'rerun' else None)
        elif kind == 'load':
            o = read_load(a['out'], rc)
        elif kind in ('apptest', 'appe2e'):
            o = read_apptest(a['out'], rc, log_text, ctx)
        elif kind == 'guards':
            o = read_guards(a['out'], rc, log_text, ctx)
        elif kind == 'image':
            lines = [l.strip() for l in (log_text or '').splitlines() if 'snapshot ' in l]
            detail = '; '.join(lines[-4:])[:360] if lines else ('exit %s' % rc)
            o = outcome('passed' if rc == 0 else 'failed', detail)
        else:
            o = outcome('passed' if rc == 0 else 'failed', 'exit %s' % rc)
        return self.settle(job, o)

    def tool_refused(self, job, rc, log_text):
        """The tool's own refusal, or None: exit 2 with an argument error (argparse's "usage:" and "error:", or its
        own "refused:" line), no run record written and no machine of the job's on its account. Not a machine failure."""
        if rc != 2 or job['kind'] not in MACHINE_KINDS:
            return None
        a = job.get('attempt') or {}
        out = Path(a.get('out') or '.')
        records = [out / 'run.json']
        if job['kind'] == 'replay':
            records = [out / ('%s-%s' % (a.get('ab_name'), arm)) / 'run.json' for arm in ('ctl', 'arm')]
        if any(r.exists() for r in records):
            return None
        lines = [l.strip() for l in (log_text or '').splitlines() if l.strip()]
        own = re.compile(r'^(\d\d:\d\d:\d\d )?refused: ')      # the tools' own refusal line (their log() adds the time)
        said = [l for l in lines if re.search(r'^\S+: error: |^error: ', l) or own.search(l)]
        if not said or not (any(l.startswith('usage: ') for l in lines) or any(own.search(l) for l in said)):
            return None
        acct = a.get('account')
        if acct and job['kind'] in MACHINE_KINDS:
            tag, exact = job_tag(job['id']), a.get('job_label')
            for m in self.live(acct) or []:
                lab = m.get('labels') or {}
                if lab.get('owner') in OWNERS and ((exact and lab.get('job') == exact) or tag in str(lab.get('job', ''))):
                    return None   # a machine was made: not a refusal before any work
        return said[-1][:300]

    def refused(self, job, why):
        """A tool refused its own arguments: no retry, not counted against the account, one ledger finding; the job
        ends "refused" and its item waits (the coordinator fixes the call or the tool, then asks again)."""
        a = job.get('attempt') or {}
        rec = {'n': job.get('n'), 'phase': job.get('phase'), 'account': a.get('account'), 'started': a.get('started'),
               'ended': iso(), 'class': 'refused', 'next': None, 'detail': why, 'log': a.get('log'), 'out': a.get('out'),
               'spend': None}
        job.setdefault('history', []).append(rec)
        self.event(job['id'], 'attempt', n=rec['n'], phase=rec['phase'], cls='refused', next=None, detail=why)
        self.finding('The %s tool refused its own arguments for job %s (item %s, %s): %s; not a machine failure, not '
                     'retried; the item waits until the call or the tool is fixed (then --arg again=N)' % (
                         job['kind'], job['id'], job.get('item'), job['commit'][:12], why[:200]),
                     'boxq job %s' % job['id'], key='refused-%s' % job['id'])
        return self.finish(job, 'running', 'refused', 'the tool refused its own arguments (exit 2, no machine, no run '
                           'record): %s' % why)

    def settle(self, job, o):
        """What follows one attempt's reading."""
        a = job.get('attempt') or {}
        rec = {'n': job.get('n'), 'phase': job.get('phase'), 'account': a.get('account'), 'started': a.get('started'),
               'ended': iso(), 'class': o['class'], 'next': o['next'], 'detail': o['detail'], 'log': a.get('log'),
               'out': a.get('out'), 'spend': (o.get('data') or {}).get('spend')}
        if a.get('attempt_id'):
            rec['attempt_id'] = a['attempt_id']   # a full check's attempt id on the server
        job.setdefault('history', []).append(rec)
        self.event(job['id'], 'attempt', **{k: rec[k] for k in ('n', 'phase', 'class', 'next', 'detail')})
        self.remove_worktree(job)
        nxt = o['next']
        if nxt == 'wait':
            return self.requeue(job, o['detail'], interrupted=True, backoff=True)
        job['tries'] = job.get('tries', 0) + 1
        again = nxt in ('control', 'rerun') or o['class'] == 'infra'
        if again and job['tries'] >= ATTEMPTS_MAX:
            self.finding('Job %s (%s of item %s on %s) ran %d times, its cap: stuck (last: %s)' % (
                job['id'], job['kind'], job.get('item'), job['commit'][:12], job['tries'], o['detail'][:200]),
                'boxq job %s' % job['id'], key='cap-%s' % job['id'])
            return self.finish(job, 'running', 'stuck', 'stuck: %d attempts ran, the most a job gets; last: %s' % (
                job['tries'], o['detail']))
        if nxt == 'control':
            data = o['data']
            job['phase'] = 'control'
            job['control'] = {'selftests': data.get('failing_selftests') or [], 'index': data.get('failing_index') or [],
                              'first': o['detail']}
            if job['kind'] in ('apptest', 'appe2e'):   # the app's failing commands: ids to rerun, texts to remember
                job['control'].update(steps=data.get('failing_steps') or [], cmds=data.get('failing_cmds') or [])
            return self.requeue(job, 'red: only the failing tests rerun once on fresh machines (%s)' % o['detail'][:200],
                                interrupted=True)
        if nxt == 'rerun':
            job['phase'] = 'rerun'
            job['rerun'] = o['data']
            return self.requeue(job, o['detail'], interrupted=True)
        if o['class'] == 'infra':
            if job.get('phase') == 'control' and job.get('control') and 'intermittent' in o['detail']:
                self.intermittent(job)
            job['phase'] = 'main'
            job.pop('control', None)
            job.pop('rerun', None)
            return self.infra(job, o['detail'])
        return self.finish(job, 'running', o['class'], o['detail'], data=o.get('data'))

    def intermittent(self, job):
        c = job['control']
        tests = list(c.get('selftests') or []) + list(c.get('index') or []) + list(c.get('cmds') or [])
        rec = read_json(self.p('intermittent.json'), {}) or {}
        for t in tests:
            rec.setdefault(t, []).append({'job': job['id'], 'item': job.get('item'), 'commit': job['commit'], 'at': iso()})
        write_json(self.p('intermittent.json'), rec)
        self.finding('Intermittent red on %s (item %s, job %s): %s failed, then passed on the control rerun; the same test red '
                     'again on any later run counts as that item\'s try' % (job['commit'][:12], job.get('item'), job['id'],
                                                                           '; '.join(tests)[:300]),
                     'boxq control rerun of job %s' % job['id'])

    def infra(self, job, detail):
        acct = (job.get('attempt') or {}).get('account')
        # A full check runs on the server, not on rented machines of its own: its failures say nothing about the
        # account's health (and an account pause must never give its retries back).
        refunded = False if job['kind'] == 'fullcheck' else self.note_infra(acct, job['id'], detail)
        if not refunded:
            job['infra'] = job.get('infra', 0) + 1
        if job['infra'] > INFRA_RETRIES:
            self.finding('Job %s (%s of item %s on %s) is stuck after %d machine failures: %s' % (
                job['id'], job['kind'], job.get('item'), job['commit'][:12], job['infra'], detail[:200]),
                'boxq job %s' % job['id'], key='stuck-%s-%s' % (job.get('item') or job['id'], job['kind']))
            return self.finish(job, 'running', 'stuck', 'stuck after %d machine failures; last: %s' % (job['infra'], detail))
        if acct and job['kind'] != 'fullcheck':
            job['avoid'] = [acct]
        return self.requeue(job, 'infra (%s): retry %d of %d%s' % (detail[:200], job['infra'], INFRA_RETRIES,
                                                                 ', the other account first' if acct else ''))

    def requeue(self, job, detail, interrupted=False, backoff=False):
        job['state'] = 'queued'
        job['last'] = detail
        if backoff:
            job['not_before'] = iso(now() + timedelta(minutes=WAIT_BACKOFF_MIN))
        job.pop('cancel', None)
        self.remove_worktree(job)
        job['attempt'] = None
        where, _ = self.find(job['id'])
        self.move(job, where or 'running', 'in')
        self.event(job['id'], 'requeued', detail=detail, retry_used=not interrupted)
        self.say('job %s requeued: %s' % (job['id'], detail[:200]))

    def finish(self, job, where, cls, detail, data=None, cancelled=False):
        a = job.get('attempt') or {}
        hist = job.setdefault('history', [])
        if a and not (hist and hist[-1].get('n') == a.get('n') and hist[-1].get('started') == a.get('started')):
            # An attempt that ends the job without settle() (a full check's verdict, a cancel) still counts as one ran.
            rec = {'n': a.get('n'), 'phase': job.get('phase'), 'account': a.get('account'), 'started': a.get('started'),
                   'ended': iso(), 'class': cls, 'next': None, 'detail': detail, 'log': a.get('log'), 'out': a.get('out'),
                   'spend': None}
            if a.get('attempt_id'):
                rec['attempt_id'] = a['attempt_id']
            hist.append(rec)
            self.event(job['id'], 'attempt', **{k: rec[k] for k in ('n', 'phase', 'class', 'next', 'detail')})
        spends = [h.get('spend') for h in hist if isinstance(h.get('spend'), (int, float))]
        first = next((h.get('started') for h in hist if h.get('started')), a.get('started'))
        result = {'id': job['id'], 'kind': job['kind'], 'class': cls, 'detail': detail, 'log': a.get('log') or (
            hist[-1].get('log') if hist else None), 'account': a.get('account') or (hist[-1].get('account') if hist else None),
            'started': first, 'ended': iso(), 'spend_usd': round(sum(spends), 3) if spends else None,
            'commit': job['commit'], 'tree': job['tree'], 'repo': job['repo'], 'item': job.get('item'),
            'attempts': len(hist), 'infra_retries': job.get('infra', 0)}
        attempt_id = a.get('attempt_id') or next((h['attempt_id'] for h in reversed(hist) if h.get('attempt_id')), None)
        if attempt_id:
            result['attempt_id'] = attempt_id   # the server's id of the full check's last attempt (its exit.json's)
        if cancelled:
            result['cancelled'] = True
        if str((job.get('args') or {}).get('overlay', 'on')).lower() == 'off':
            result['overlay'] = 'off'   # run without the throwaway pin on purpose
        if data:
            for k in ('owed', 'reading_owed', 'report', 'excused', 'refused', 'failing_selftests', 'failing_index',
                      'server_job', 'side', 'free_disk_gb', 'out', 'rows_hash', 'changed_rows', 'failing_steps', 'windows_only',
                      'windows_only_cmds', 'failing_guards', 'broken_guards', 'guards_commit', 'merged_from'):
                if k in data:
                    result[k] = data[k]
        job['state'] = 'done'
        job['result'] = cls
        self.remove_worktree(job)
        write_json(self.p('done', job['id'], 'result.json'), result)
        self.move(job, where, 'done')
        self.event(job['id'], 'done', cls=cls, detail=detail[:300])
        self.say('job %s (%s): %s - %s' % (job['id'], job['kind'], cls, detail[:200]))
        return result

    # -- starting
    def start_queued(self, state, flag_at):
        free = None
        try:
            free = self.out.free_gb(out_root())
        except Exception:  # noqa: BLE001
            free = None
        if free is not None and free < DISK_FLOOR_GB:
            self.say('the data drive has %.0f GB free (under %d GB): no new job starts' % (free, DISK_FLOOR_GB))
            self.disk_low(free)
            return
        if free is not None and self.p('disk-low.json').exists():
            try:
                self.p('disk-low.json').unlink()
            except OSError:
                pass
        queued = self.jobs('in')
        queued.sort(key=lambda j: (j.get('phase', 'main') == 'main', j.get('submitted', '')))
        flag_t = parse_time(flag_at)
        for job in queued:
            nb = parse_time(job.get('not_before'))
            if nb and nb > now():
                continue
            if state == 'usage' and flag_t and (parse_time(job.get('submitted')) or now()) >= flag_t:
                continue
            running = self.jobs('running')
            try:
                if job['kind'] == 'fullcheck':
                    self.try_fullcheck(job, running)
                else:
                    self.try_start(job, running)
            except Exception as e:  # noqa: BLE001
                self.say('job %s could not start: %s: %s' % (job['id'], type(e).__name__, str(e)[:200]))

    def disk_low(self, free):
        """Under the floor: state/boxq/disk-low.json (status shows it) and ONE inbox line to the coordinator per spell
        (the file goes when a round finds the floor met again)."""
        rec = read_json(self.p('disk-low.json'))
        first = not isinstance(rec, dict)
        rec = rec if not first else {'since': iso()}
        rec.update(free_gb=round(free, 1), at=iso(), path=str(out_root()))
        if first:
            cfg = {}
            for name in ('config.json', 'config.local.json'):
                data = read_json(self.adir / name, {})
                if isinstance(data, dict):
                    cfg.update(data)
            who = cfg.get('coordinator_name') or 'coordinator'
            try:
                import chats
                chats.inbox_add(self.adir, who, 'the data drive of the job queue (%s) has %.0f GB free, under %d GB: no new '
                                'job starts until space is freed (running jobs go on); `boxq.py status` shows it'
                                % (out_root(), free, DISK_FLOOR_GB), 'boxq')
                rec['told'] = who
            except Exception as e:  # noqa: BLE001
                self.say('the coordinator could not be told of the low disk (%s: %s)' % (type(e).__name__, str(e)[:120]))
        write_json(self.p('disk-low.json'), rec)

    def try_start(self, job, running):
        kind = job['kind']
        if kind in UPLOAD_HEAVY or kind == 'local':
            if self.pc_lock() or self.pc_lock_wanted():
                return self.say('job %s waits: the PC lock is held or asked for (a look)' % job['id'])
        if kind == 'local' and any(j['kind'] == 'local' for j in running):
            return
        if kind in UPLOAD_HEAVY and sum(1 for j in running if j['kind'] in UPLOAD_HEAVY) >= self.upload_cap():
            return
        acct = None
        if kind in MACHINE_KINDS:
            acct = self.place(job, running)
            if acct is None:
                return
        self.launch(job, acct)

    def gate_active(self, running):
        """A full check runs on a5, or one is queued and not paused (before releasing it, a5 keeps its other work at
        40 vCPU)."""
        if any(j['kind'] == 'fullcheck' for j in running):
            return True
        hold = self.hold_state()
        return not (hold and hold.get('final')) and any(j['kind'] == 'fullcheck' for j in self.jobs('in'))

    def place(self, job, running):
        names, _ = accounts()
        h = self.health()
        order = [a for a in names if a not in (job.get('avoid') or [])] + [a for a in names if a in (job.get('avoid') or [])]
        need = peak(job)
        why = []
        for acct in order:
            if self.paused(acct, h):
                why.append('%s paused' % acct)
                continue
            if sum(1 for j in running if j['kind'] == job['kind'] and (j.get('attempt') or {}).get('account') == acct) >= KIND_LIMIT[job['kind']]:
                why.append('%s at its %s limit' % (acct, job['kind']))
                continue
            r = self.room(acct, running)
            if r is None:
                continue
            if r['free'] < need:
                why.append('%s has %d vCPU free of %d needed' % (acct, r['free'], need))
                continue
            if acct == 'a5' and self.gate_active(running) and r['other'] + need > GATE_OTHERS_MAX:
                why.append('a5 keeps its other work at %d vCPU beside the full check (now %d)' % (GATE_OTHERS_MAX, r['other']))
                continue
            return acct
        if why:
            job['waiting'] = '; '.join(why)
            self.save('in', job)
        return None

    def worktree(self, job, repo, commit):
        root = worktree_root()
        root.mkdir(parents=True, exist_ok=True)
        path = root / ('%s-%d' % (job['id'], job['n']))
        if path.exists():
            self.remove_tree(repo, path)
        rc, out = self.out.git(repo, 'worktree', 'add', '--detach', str(path), commit)
        if rc != 0:
            raise RuntimeError('the job worktree could not be made: %s' % out.strip()[-200:])
        return path

    def remove_tree(self, repo, path):
        path = Path(path)
        if not path.exists():
            return True
        links = [str(p) for p in find_links(path)]
        if links:
            self.finding('The job worktree %s holds folder links (%s); it is left for the coordinator, never deleted with them'
                         % (path, ', '.join(links[:3])), 'boxq worktree clean-up', key='links-%s' % path)
            return False
        rc, out = self.out.git(repo, 'worktree', 'remove', '--force', str(path))
        self.out.git(repo, 'worktree', 'prune')
        return rc == 0

    def remove_worktree(self, job):
        a = job.get('attempt') or {}
        wt = a.get('worktree')
        if wt and job['kind'] != 'fullcheck':
            # An app/image job's worktree is of the server repo (its tool), at the tools commit.
            self.remove_tree(server_repo() if job['kind'] in APP_KINDS + ('image',) else repo_path(job['repo']), wt)
            a['worktree'] = None
        if wt and job['kind'] == 'fullcheck' and job.get('state') in ('done', 'queued'):
            self.remove_tree(repo_path(job['repo']), wt)
            a['worktree'] = None

    def overlay(self, job, repo):
        """The throwaway pin when the commit's matcher code differs from its pin, else None (nothing is committed).
        --arg overlay=off: never (for the proof that without it exactly the version test and the copy check fail)."""
        if str((job.get('args') or {}).get('overlay', 'on')).lower() == 'off':
            return None
        rc1, pin_text = self.out.git(repo, 'show', '%s:%s' % (job['commit'], PIN_PATH))
        rc2, man_text = self.out.git(repo, 'show', '%s:%s' % (job['commit'], MANIFEST_PATH))
        if rc1 != 0 or rc2 != 0:
            raise RuntimeError('the commit has no %s or %s' % (PIN_PATH, MANIFEST_PATH))
        pin, man = json.loads(pin_text), json.loads(man_text)
        certified = [pin.get('digest')] + [e.get('digest') for e in pin.get('sameAnswers') or [] if isinstance(e, dict)]
        if man.get('digest') in certified and man.get('commit') == pin.get('shiruSource'):
            return None
        throwaway = dict(pin)
        throwaway['shiruSource'] = man.get('commit')
        throwaway['digest'] = man.get('digest')
        throwaway['about'] = 'THROWAWAY pin made by boxq for job %s: overlaid on the archive the machines get, never committed' % job['id']
        f = self.p('overlay', job['id'], 'shiru-commit.json')
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(throwaway, indent=1) + '\n', encoding='utf-8', newline='\n')
        return {'src': str(f), 'dest': PIN_PATH, 'sha256': sha256_file(f)}

    def launch(self, job, acct):
        kind = job['kind']
        repo = repo_path(job['repo'])
        job['n'] = job.get('n', 0) + 1
        n = job['n']
        names, keys = accounts()
        attempt = {'n': n, 'account': acct, 'started': iso(), 'tick_pid': os.getpid()}
        env = dict(os.environ, BOXQ_JOB=job['id'], AUTOPILOT_DIR=str(self.adir), ARI_JOB_TAG=job_tag(job['id']),
                   PYTHONUTF8='1', SHIRU_POOL_ENV=str(pool_env_path()))
        if acct:
            env['SHIRU_POOL_ACCOUNTS'] = acct
            if keys.get(acct):
                env['SHIRU_POOL_KEYFILES'] = '%s:%s' % (acct, keys[acct])
        out = out_root() / job['id'] / str(n)
        argv, cwd, wt = None, None, None
        args = job.get('args') or {}
        if kind in ('content', 'selftests', 'suite', 'compose', 'parity', 'replay', 'load', 'image') + APP_KINDS:
            at = args.get('tools_commit') if kind in TOOLS_KINDS and args.get('tools_commit') else job['commit']
            if kind in TOOLS_KINDS and at == 'local':
                wt = None
                cwd = server_repo()
            else:
                wt = self.worktree(job, server_repo() if kind in APP_KINDS + ('image',) else repo, at)
                cwd = wt
        if kind == 'content':
            argv = ['node', '--test'] + list(CONTENT_TESTS)
            limit = TIME_LIMIT_MIN['content']
        elif kind in ('selftests', 'suite'):
            ov = self.overlay(job, repo)
            attempt['overlay'] = {'dest': ov['dest'], 'sha256': ov['sha256']} if ov else None
            exc_path = args.get('exceptions') or str(self.adir / 'state' / 'train' / 'server-frozen-exceptions.json')
            entries, problems = load_exceptions(exc_path)
            for pr in problems:
                self.say(pr)
            attempt['exceptions'] = entries
            boxes = str(args.get('boxes') or 2)
            argv = ['bash', 'tools/daytona/py', 'tools/daytona/run_selftests.py', '--out', str(out), '--commit', job['commit'],
                    '--boxes', boxes, '--max-spend', '1', '--deadline-min', str(TOOL_DEADLINE[kind])]
            control = job.get('control') if job.get('phase') == 'control' else None
            if kind == 'suite' and (control is None or control.get('index')):
                argv.append('--index-tests')
            if control is not None:
                only = [k.split(' ')[0] for k in control.get('selftests') or []]
                if not only:
                    only = [cheapest_selftest(repo, job['commit'], self.out)]
                for f in only:
                    argv += ['--only', f]
                attempt['control'] = control
            if ov:
                argv += ['--overlay', '%s=%s' % (ov['src'], ov['dest'])]
            limit = TIME_LIMIT_MIN[kind]
        elif kind == 'compose':
            ov = self.overlay(job, repo)
            attempt['overlay'] = {'dest': ov['dest'], 'sha256': ov['sha256']} if ov else None
            attempt['job_label'] = job_label(kind, job['id'], n)
            argv = ['bash', 'tools/daytona/py', 'tools/daytona/coolify_compose_test.py', '--commit', job['commit'],
                    '--out', str(out), '--max-spend', '2', '--max-minutes', '45', '--wait-min', '5',
                    '--job-label', attempt['job_label']]
            if ov:
                argv += ['--overlay', '%s=%s' % (ov['src'], ov['dest'])]
            env['SHIRU_APP_REPO'] = str(app_repo())
            limit = TIME_LIMIT_MIN['compose']
        elif kind == 'replay':
            deadline = float(args.get('deadline_min') or DEFAULT_DEADLINE['replay'])
            name = job_tag(job['id'])   # ab.sh's --job-tag matcher-<name>-<arm>: the machines carry the tag sweep() finds
            out = ab_out_root()
            attempt['ab_name'] = name
            argv = ['bash', 'tools/daytona/weekend/ab.sh', name, args['ctl'], job['commit'], args['pairs'], args['frozen'],
                    str(args.get('machines') or 4)]
            env.update(AB_RUNNER=str(wt), AB_OUT=str(out), AB_DEADLINE_MIN=str(int(deadline)), AB_WAIT_MIN='5')
            py = server_repo() / '.local' / 'daytona' / 'venv' / 'Scripts' / 'python.exe'
            env['AB_PY'] = os.environ.get('BOXQ_AB_PY') or (str(py) if py.exists() else 'python')
            if args.get('max_spend'):
                env['MAXSPEND'] = str(args['max_spend'])
            limit = deadline + 15
        elif kind == 'parity':
            deadline = float(args.get('deadline_min') or DEFAULT_DEADLINE['parity'])
            argv = ['bash', 'tools/daytona/py', 'tools/daytona/run_pipeline_parity.py', '--pack', args['pack'], '--out', str(out),
                    '--frozen', args['frozen'], '--ari-commit', job['commit'], '--boxes', str(args.get('boxes') or 6),
                    '--deadline-min', str(int(deadline)), '--wait-min', '5']
            if args.get('max_spend'):
                argv += ['--max-spend', str(args['max_spend'])]
            if job.get('phase') == 'rerun' and (job.get('rerun') or {}).get('rerun_shards'):
                argv += ['--only-shards', ','.join(map(str, job['rerun']['rerun_shards']))]
            limit = deadline + 15
        elif kind == 'load':
            attempt['job_label'] = job_label(kind, job['id'], n)
            argv = ['bash', 'tools/daytona/py', 'tools/load/run_load.py', '--data', args['data'], '--commits', job['commit'],
                    '--out', str(out), '--max-spend', str(args.get('max_spend') or 1), '--job-label', attempt['job_label']]
            if args.get('levels'):
                argv += ['--levels', args['levels']]
            limit = load_minutes(args.get('levels')) + 15
        elif kind in APP_KINDS:
            rat_kind = 'e2e' if kind == 'appe2e' else ('tests' if kind == 'apptest' else 'guards')
            deadline = str(int(float(args.get('deadline_min') or TOOL_DEADLINE[kind])))
            max_spend = str(args.get('max_spend') or '1.5')
            argv = ['bash', 'tools/daytona/py', 'tools/daytona/run_app_tests.py', '--kind', rat_kind,
                    '--commit', job['commit'], '--app-repo', str(app_repo()), '--out', str(out), '--max-spend', max_spend,
                    '--deadline-min', deadline, '--wait-min', '5']
            if kind == 'guards':
                argv += ['--guards', str(guards_dir())]
            if kind == 'appe2e':
                if str(args.get('working_tree') or '').lower() in ('1', 'true', 'yes'):
                    argv.append('--working-tree')
                for g in [x.strip() for x in str(args.get('group') or '').split(',') if x.strip()]:
                    argv += ['--group', g]
                for oid in [x.strip() for x in str(args.get('only') or '').split(',') if x.strip()]:
                    argv += ['--only', oid]
            control = job.get('control') if job.get('phase') == 'control' else None
            if control is not None:
                for sid in control.get('steps') or []:
                    argv += ['--only', sid]
                attempt['control'] = control
            win_cmds, win_guards = windows_only(self.adir)
            attempt['windows_only'], attempt['windows_only_guards'] = win_cmds, win_guards
            limit = max(TIME_LIMIT_MIN[kind], int(deadline) + 5)
        elif kind == 'image':
            image_repo = str(args.get('image_repo') or ('app-e2e' if job['repo'] == 'app' else 'index')).strip()
            if str(args.get('all_accounts') or '').lower() in ('1', 'true', 'yes'):
                env['SHIRU_POOL_ACCOUNTS'] = ','.join(names)
                kf = ','.join('%s:%s' % (a, keys[a]) for a in names if keys.get(a))
                if kf:
                    env['SHIRU_POOL_KEYFILES'] = kf
            argv = ['bash', 'tools/daytona/py', '-m', 'shiru_bench.image', '--repo', image_repo, '--commit', job['commit']]
            if image_repo in ('app', 'app-e2e'):
                argv += ['--app-repo', str(app_repo())]
            limit = TIME_LIMIT_MIN['image']
        elif kind == 'local':
            argv = json.loads(args['cmd'])
            cwd = Path(args.get('cwd') or app_repo())
            limit = float(args.get('limit_min') or TIME_LIMIT_MIN['local'])
        else:
            raise RuntimeError('no launcher for %s' % kind)
        attempt.update({'out': str(out), 'worktree': str(wt) if wt else None, 'limit_min': limit, 'argv': argv,
                        'cwd': str(cwd) if cwd else None})
        self.spawn_attempt(job, attempt, env)
        self.say('job %s (%s of item %s) started%s, limit %d min' % (job['id'], kind, job.get('item'),
                                                                   ' on %s' % acct if acct else '', limit))

    def spawn_attempt(self, job, attempt, env):
        Path(attempt['out']).mkdir(parents=True, exist_ok=True)
        base = self.p('attempts', '%s-%d' % (job['id'], attempt['n']))
        attempt['log'] = str(base) + '.log'
        attempt['rc_file'] = str(base) + '.rc.json'
        spec = str(base) + '.spec.json'
        write_json(spec, {'argv': attempt['argv'], 'cwd': attempt['cwd'], 'log': attempt['log'], 'rc_file': attempt['rc_file']})
        try:
            Path(attempt['rc_file']).unlink()
        except OSError:
            pass
        job['attempt'] = attempt
        job['state'] = 'running' if job['kind'] != 'fullcheck' else job.get('state', 'starting')
        job.pop('waiting', None)
        job.pop('not_before', None)
        self.move(job, 'in', 'running')   # running/<id>.json exists before any machine is asked for (BOXQ_JOB)
        attempt['runner'] = self.out.spawn([sys.executable, str(TOOLS / 'boxq.py'), '_run', spec], env, attempt['log'])
        self.save('running', job)
        self.event(job['id'], 'started', n=attempt['n'], account=attempt.get('account'), runner=attempt['runner'])

    # -- the full check
    def fullcheck_names(self, job):
        """(server job name, side). The side has no hyphen: the gate's gate_all.py takes only letters, digits, _ and .
        in --side (a hyphen is refused, exit 1); server_job.sh's job names may hold . _ -."""
        n = str((job.get('args') or {}).get('n') or 1)
        return 'gate-%s-%s' % (job['commit'][:8], n), 's%s_%s' % (job['commit'][:8], n)

    def hold_state(self):
        return read_json(self.p('fullcheck-hold.json'))

    def set_hold(self, why, final, key):
        h = {'at': iso(), 'why': why, 'final': final}
        write_json(self.p('fullcheck-hold.json'), h)
        self.finding('The matcher\'s full checks pause: %s' % why, 'boxq full check', key=key)

    def try_fullcheck(self, job, running):
        if any(j['kind'] == 'fullcheck' for j in running):
            return
        hold = self.hold_state()
        if hold and hold.get('final'):
            return self.say('full check %s waits: the matcher\'s full checks are paused (%s); boxq.py clear-hold lifts it'
                            % (job['id'], hold.get('why')))
        if job.get('last_start') and minutes_since(job['last_start']) < FULLCHECK_RESTART_GAP_MIN:
            return self.say('full check %s waits: it was started %.0f min ago (never again within %d min)' % (
                job['id'], minutes_since(job['last_start']), FULLCHECK_RESTART_GAP_MIN))
        if job.get('phase') != 'archive' and any(j.get('phase') == 'archive' for j in self.jobs('in')
                                                 if j['id'] != job['id']):
            return self.say('full check %s waits for the packing of the check before it' % job['id'])
        h = self.health()
        if (h.get('a5') or {}).get('suspended') and self.paused('a5', h):
            return self.set_hold('account a5 is suspended', False, 'hold-a5-suspended')
        r = self.room('a5', running)
        if r is None:
            return self.say('full check %s waits: the machine list of a5 cannot be read' % job['id'])
        if r['other'] > GATE_OTHERS_MAX:
            return self.say('full check %s waits: a5 has %d vCPU of other work (incl. the nightly job), at most %d before it starts'
                            % (job['id'], r['other'], GATE_OTHERS_MAX))
        rc, out = self.out.server(DISK_CHECK, timeout=120)
        if rc in (8, 255) or rc != 0:
            return self.set_hold({8: 'the server has no running index container (exit 8)', 255: 'ssh to the server fails (255)'}
                                 .get(rc, 'the server\'s free disk could not be read (exit %s)' % rc), False, 'hold-server-%s' % rc)
        try:
            free_gb = int(out.strip().splitlines()[-1]) / 1048576.0
        except (ValueError, IndexError):
            return self.set_hold('the server\'s free disk could not be read', False, 'hold-disk-unread')
        job['free_disk_gb'] = round(free_gb, 1)
        self.event(job['id'], 'server-disk', free_gb=round(free_gb, 1))
        if free_gb < SERVER_DISK_HOLD_GB:
            self.save('in', job)
            return self.set_hold('the server has %.1f GB free, under %d GB (nothing may be deleted outside a check)'
                                 % (free_gb, SERVER_DISK_HOLD_GB), False, 'hold-disk')
        if hold and not hold.get('final'):
            try:
                self.p('fullcheck-hold.json').unlink()
            except OSError:
                pass
        repo = repo_path(job['repo'])
        jobname, side = self.fullcheck_names(job)
        args = job.get('args') or {}
        job['n'] = job.get('n', 0) + 1
        job['last_start'] = iso()
        wt = self.worktree(job, repo, args['tools_commit'])
        argv = ['bash', 'tools/daytona/server_job.sh', 'gate', job['commit'], '--job', jobname, '--side', side]
        if args.get('prev_side'):
            argv += ['--prev-side', args['prev_side']]
        if args.get('allowlist_upto'):
            argv += ['--allowlist-upto', str(args['allowlist_upto'])]
        env = dict(os.environ, RI_HEAVY_MAX_MIN=str(HEAVY_MAX_MIN), BOXQ_JOB=job['id'], AUTOPILOT_DIR=str(self.adir),
                   PYTHONUTF8='1')
        attempt = {'n': job['n'], 'account': 'a5', 'started': iso(), 'tick_pid': os.getpid(), 'worktree': str(wt),
                   'cwd': str(wt), 'argv': argv, 'out': str(out_root() / job['id'] / str(job['n'])),
                   'limit_min': TIME_LIMIT_MIN['fullcheck'], 'server_job': jobname, 'side': side,
                   'free_disk_gb': job['free_disk_gb']}
        job['state'] = 'starting'
        self.spawn_attempt(job, attempt, env)
        self.say('full check %s of %s started as %s (side %s, free disk %.0f GB)' % (job['id'], job['commit'][:12], jobname,
                                                                                  side, free_gb))

    def fullcheck_started(self, job, rc, log_text):
        """The start command's exit: 0 started; 4 wait; 2 hold; 8 or 255 pause; other infra."""
        a = job['attempt']
        if rc == 0:
            m = START_ATTEMPT_RE.findall(log_text or '')
            if m:
                a['attempt_id'] = m[-1]
            job['state'] = 'server'
            a['server_started'] = iso()
            self.save('running', job)
            self.event(job['id'], 'on-server', server_job=a['server_job'])
            return None
        if rc == 4:
            return self.settle(job, outcome(None, 'the server\'s heavy-job lock is held: waits', 'wait'))
        if rc in (8, 255):
            self.set_hold('the start found %s' % ('no index container (exit 8)' if rc == 8 else 'ssh failing (255)'), False,
                          'hold-start-%s' % rc)
            return self.settle(job, outcome(None, 'start exit %s: the full check waits for the server' % rc, 'wait'))
        if rc == 2:
            self.set_hold('the start of %s was refused (exit 2): %s' % (a['server_job'], (log_text or '').strip()[-200:]),
                          True, 'hold-start-2-%s' % job['id'])
            return self.settle(job, outcome('hold', 'the start was refused (exit 2): %s' % (log_text or '').strip()[-200:]))
        return self.settle_fullcheck(job, outcome('infra', 'the start exited %s' % rc, 'rerun'))

    def settle_fullcheck(self, job, o):
        """A full-check reading: 'rerun' = the same job name again (it resumes); counts as infra."""
        if o['next'] == 'rerun':
            o = dict(o, next=None)
            job['phase'] = job.get('phase') if job.get('phase') == 'archive' else 'main'
        return self.settle(job, o)

    def poll_fullcheck(self, job, stop):
        a = job['attempt']
        wt = a.get('worktree')
        rc, text = self.out.run(['bash', 'tools/daytona/server_job.sh', 'status', a['server_job']], cwd=wt, timeout=180)
        st = parse_status(text)
        if rc != 0 or not st['ok']:
            return self.say('full check %s: the status could not be read this round (exit %s)' % (job['id'], rc))
        started = a.get('server_started') or a.get('started')
        if not a.get('attempt_id'):
            mark = attempt_marker(st, started)
            if mark:
                a['attempt_id'] = mark
                self.save('running', job)
        e = current_exit(st, a.get('attempt_id'), started)
        mins = minutes_since(started)
        if a.get('group_stop'):
            # Stopped at 240 min (its exit record, if any, is that stop's): the lock must be free and the process gone.
            if a['group_stop'].get('rc') == 0 or not st['top']:
                return self.after_group_stop(job, st)
            return self.group_stop(job)
        if e is not None:
            if job.get('state') == 'hold':
                self.event(job['id'], 'hold-cleared', why='the check wrote its exit record')
            job['state'] = 'server'
            return self.fullcheck_result(job, e, st)
        if st['top']:
            if mins > FULLCHECK_STOP_MIN:
                return self.group_stop(job)
            if mins > FULLCHECK_HOLD_MIN and job.get('state') != 'hold':
                job['state'] = 'hold'
                a['hold_since'] = iso()
                self.save('running', job)
                self.finding('The full check %s of %s runs over %d min: held (not cancelled); it clears when it writes its exit '
                             'record or its process is gone' % (a['server_job'], job['commit'][:12], FULLCHECK_HOLD_MIN),
                             'boxq full check %s' % job['id'], key='hold170-%s-%s' % (job['id'], a['n']))
            return None
        if mins < 2:
            return None   # just started: its process may not be listed yet
        if job.get('state') == 'hold':
            self.event(job['id'], 'hold-cleared', why='the check\'s process is gone')
            job['state'] = 'server'
        # No exit record of this attempt and no process: run the same job name again (it resumes from its steps).
        job['lost'] = job.get('lost', 0) + 1
        if job['lost'] > INFRA_RETRIES:
            return self.settle(job, outcome('stuck', 'no exit record and no process, %d times' % job['lost']))
        return self.settle(job, outcome(None, 'no exit record of this attempt and no process: the same job name again', 'wait'))

    def fullcheck_result(self, job, e, st):
        a = job['attempt']
        cls, detail, nxt = map_fullcheck_exit(e, st)
        if cls == 'infra':
            why = self.fullcheck_refusal(a['server_job'], st)
            if why:
                return self.refused(job, 'the check refused its own arguments (exit %s): %s' % (e.get('code'), why))
        data = {'server_job': a['server_job'], 'side': a['side'], 'free_disk_gb': a.get('free_disk_gb')}
        if job.get('phase') == 'archive':
            return self.archive_result(job, cls, detail, st, data)
        if cls == 'passed':
            owed = []
            # server-gate.sh copies out-<side>'s top-level files to <job>/verdict/: the verdict is gate-all-<side>.json
            rc, vtext = self.out.server('cat /data/jobs/%s/verdict/gate-all-%s.json 2>/dev/null\n'
                                        % (a['server_job'], a['side']), timeout=120)
            try:
                verdict = json.loads(vtext) if rc == 0 and vtext.strip() else None
            except ValueError:
                verdict = None
            if verdict is None:
                owed.append('the verdict file is not in the job\'s verdict/ folder')
            else:
                owed += recall_prev(verdict)
            if owed:
                data['owed'] = ['a reading of lostRows by name: ' + '; '.join(owed)]
                data['reading_owed'] = True
                detail += '; a reading of lostRows by name is owed (%s)' % '; '.join(owed)
            if 'archive' not in st['steps']:
                detail += '; its packing is missing (archive.done): the same job name runs again for it'
                self.queue_archive(job)
            return self.finish(job, 'running', 'passed', detail, data=data)
        if cls == 'hold':
            self.set_hold('%s: %s' % (a['server_job'], detail), True, 'hold-code-%s' % job['id'])
            return self.finish(job, 'running', 'hold', detail, data=data)
        if nxt == 'wait':
            return self.settle(job, outcome(None, detail, 'wait'))
        if nxt == 'rerun':
            return self.settle_fullcheck(job, outcome('infra', detail, 'rerun'))
        return self.finish(job, 'running', cls, detail, data=data)

    def fullcheck_refusal(self, server_job, st):
        """The line of the check's own step that refused its arguments, from its job.out tail or its job log, or None."""
        rc, text = self.out.server('tail -n 60 /data/jobs/%s/job.log 2>/dev/null\n' % server_job, timeout=120)
        lines = list(st.get('tail') or []) + ((text or '').splitlines() if rc == 0 else [])
        hits = [l.strip() for l in lines if FULLCHECK_REFUSAL_RE.search(l.strip())]
        return hits[-1][:300] if hits else None

    def queue_archive(self, job):
        arch = dict(job)
        arch.update({'id': job['id'] + '-archive', 'phase': 'archive', 'state': 'queued', 'infra': 0, 'lost': 0, 'n': 0,
                     'history': [], 'attempt': None, 'submitted': iso(), 'archive_of': job['id'], 'archive_tries': 1})
        self.save('in', arch)
        self.event(arch['id'], 'submitted', kind='fullcheck', phase='archive')

    def archive_result(self, job, cls, detail, st, data):
        if cls == 'passed' and 'archive' in st['steps']:
            return self.finish(job, 'running', 'passed', 'the packing is done (archive.done)', data=data)
        tries = job.get('archive_tries', 1)
        if tries >= ARCHIVE_TRIES:
            self.set_hold('the packing of %s is still missing after %d runs' % (data['server_job'], tries), True,
                          'hold-archive-%s' % job['id'])
            return self.finish(job, 'running', 'hold', 'the packing is still missing after %d runs' % tries, data=data)
        job['archive_tries'] = tries + 1
        return self.requeue(job, 'the packing is still missing: the same job name again (%d of %d)' % (tries + 1, ARCHIVE_TRIES),
                            interrupted=True)

    def group_stop(self, job):
        """At 240 min: the check's whole process group, its leader checked with its start time in the same command."""
        a = job['attempt']
        rc, out = self.out.server(GROUP_STOP.format(job=a['server_job']), timeout=120)
        a['group_stop'] = {'at': iso(), 'rc': rc, 'out': out.strip()[-200:]}
        job['state'] = 'stopping'
        self.save('running', job)
        self.event(job['id'], 'group-stop', rc=rc, out=out.strip()[-200:])
        if rc != 0:
            job['state'] = 'hold'
            self.save('running', job)
            self.finding('The full check %s ran over %d min and its process group could not be stopped: %s' % (
                a['server_job'], FULLCHECK_STOP_MIN, out.strip()[-160:]), 'boxq full check %s' % job['id'],
                key='stopfail-%s-%s' % (job['id'], a['n']))
        return None

    def after_group_stop(self, job, st):
        a = job['attempt']
        rc, out = self.out.server(LOCK_CHECK, timeout=120)
        if 'LOCK-FREE' not in out or st['top']:
            job['state'] = 'hold'
            self.save('running', job)
            self.finding('The full check %s was stopped at %d min but %s: held' % (
                a['server_job'], FULLCHECK_STOP_MIN, 'the server\'s job lock is still held' if 'LOCK-FREE' not in out
                else 'its process is still listed'), 'boxq full check %s' % job['id'], key='lockheld-%s-%s' % (job['id'], a['n']))
            return None
        rc, labels = self.out.server('cat /data/jobs/%s/box-labels 2>/dev/null\n' % a['server_job'], timeout=60)
        names = {l.strip() for l in labels.splitlines() if l.strip()}
        ms = self.live('a5') or []
        ids = [m['id'] for m in ms if (m.get('labels') or {}).get('job') in names
               and (m.get('labels') or {}).get('owner') in OWNERS]
        if ids:
            _, keys = accounts()
            self.out.delete_machines('a5', keys.get('a5'), ids)
        self.event(job['id'], 'swept', account='a5', labels=sorted(names), machines=len(ids))
        job['state'] = 'server'
        return self.settle_fullcheck(job, outcome('infra', 'stopped at %d min (lock free, process gone, %d machines deleted by '
                                                           'label): the same job name again' % (FULLCHECK_STOP_MIN, len(ids)),
                                                  'rerun'))

    # -- status
    def snapshot(self):
        running, queued, done = self.jobs('running'), self.jobs('in'), self.jobs('done')
        results = [read_json(self.p('done', j['id'], 'result.json'), {}) or {} for j in done]
        by_class = {}
        for r in results:
            by_class[r.get('class')] = by_class.get(r.get('class'), 0) + 1
        spend, by_kind, unknown = 0.0, {}, 0
        for r in results:
            s = r.get('spend_usd')
            if isinstance(s, (int, float)):
                spend += s
                by_kind[r.get('kind')] = by_kind.get(r.get('kind'), 0.0) + s
            else:
                unknown += 1
        h = self.health()
        names, _ = accounts()
        state, _ = self.stop_state()
        return {'at': iso(), 'stop': state, 'queued': [{k: j.get(k) for k in ('id', 'kind', 'item', 'commit', 'phase',
                                                                               'waiting', 'last', 'submitted')} for j in queued],
                'running': [{'id': j['id'], 'kind': j['kind'], 'item': j.get('item'), 'commit': j['commit'],
                             'state': j.get('state'), 'phase': j.get('phase'),
                             'account': (j.get('attempt') or {}).get('account'),
                             'minutes': round(minutes_since((j.get('attempt') or {}).get('server_started')
                                                            or (j.get('attempt') or {}).get('started')), 1),
                             'limit_min': (j.get('attempt') or {}).get('limit_min'),
                             'server_job': (j.get('attempt') or {}).get('server_job')} for j in running],
                'done': by_class, 'accounts': {a: {'paused_until': (h.get(a) or {}).get('paused_until'),
                                                   'why': (h.get(a) or {}).get('why')} for a in names},
                'fullcheck_hold': self.hold_state(), 'pc_heavy_running': [j['id'] for j in running
                                                                          if j['kind'] in UPLOAD_HEAVY + ('local',)],
                'spend_usd': round(spend, 3), 'spend_by_kind': {k: round(v, 3) for k, v in by_kind.items()},
                'spend_unknown_jobs': unknown, 'disk_low': read_json(self.p('disk-low.json'))}


def peak(job):
    """The job's most vCPU at once (4 per machine)."""
    args = job.get('args') or {}
    k = job['kind']
    if k in ('selftests', 'suite'):
        return 4 * int(args.get('boxes') or 2)
    if k == 'compose':
        return 2
    if k == 'load':
        return 4
    if k == 'replay':
        return 2 * 4 * int(args.get('machines') or 4)
    if k == 'parity':
        return 4 * int(args.get('boxes') or 6)
    if k == 'apptest':
        steps = (job.get('control') or {}).get('steps') if job.get('phase') == 'control' else None
        groups = {s.split('#')[0] for s in steps} if steps else None
        return 4 * (min(len(groups), APPTEST_MACHINES) if groups else APPTEST_MACHINES)
    if k == 'appe2e':
        steps = (job.get('control') or {}).get('steps') if job.get('phase') == 'control' else None
        groups = {s.split('#')[0] for s in steps} if steps else None
        if groups:
            return 4 * min(len(groups), APPE2E_MACHINES)
        return 4 if (args.get('group') or args.get('only')) else 4 * APPE2E_MACHINES
    if k in ('guards', 'image'):
        return 4
    return 0


def cheapest_selftest(repo, commit, outside):
    """For a control rerun of only the server's own tests: run_selftests.py needs one self-test so box 0 exists."""
    rc, text = outside.git(repo, 'show', '%s:test/shiru-selftests-frozen.json' % commit)
    try:
        tests = json.loads(text).get('tests') or []
        best = min((t for t in tests if t.get('pass')), key=lambda t: t.get('seconds') or 0)
        return best['file']
    except (ValueError, AttributeError, KeyError):
        return 'common/modules/anime/anitomyParse.selftest.mjs'


def find_links(root):
    """Folder links and junctions under root (never followed)."""
    found = []
    for dirpath, dirnames, filenames in os.walk(str(root)):
        for name in list(dirnames) + list(filenames):
            p = Path(dirpath) / name
            try:
                st = os.lstat(str(p))
            except OSError:
                continue
            if os.path.islink(str(p)) or (getattr(st, 'st_file_attributes', 0) & 0x400):
                found.append(p)
                if name in dirnames:
                    dirnames.remove(name)
    return found


def proof_lines(q, item, ids):
    """The proof log lines of an item's boxq results (the train writes them into state/proofs/<item>.log)."""
    lines, by = [], {}
    for jid in ids:
        r = read_json(q.p('done', jid, 'result.json'))
        if not r:
            lines.append('boxq job %s: no result yet' % jid)
            continue
        by.setdefault(r['commit'], {})[r['kind']] = r
        lines.append('boxq job %s: %s on %s, %s' % (jid, r['kind'], r['commit'][:12], r['class']))
    for commit, kinds in by.items():
        gate = [kinds.get(k) for k in ('content', 'suite', 'compose')]
        if any(gate):
            ok = all(g and g['class'] == 'passed' for g in gate)
            lines.append('GATE_EXIT=%d (content, suite and container test on %s; jobs %s)' % (
                0 if ok else 1, commit[:12], ' '.join(g['id'] for g in gate if g)))
        if 'fullcheck' in kinds:
            r = kinds['fullcheck']
            lines.append('FULLCHECK_EXIT=%d (server job %s, side %s; job %s)' % (
                0 if r['class'] == 'passed' else 1, r.get('server_job'), r.get('side'), r['id']))
            if r.get('reading_owed'):
                lines.append('READING_OWED=1 (%s)' % '; '.join(r.get('owed') or []))
        for kind, marker, what in (('apptest', 'TEST_EXIT', 'the app\'s whole test on rented machines'),
                                   ('appe2e', 'E2E_EXIT', 'the app\'s offline Electron E2E suite on rented machines'),
                                   ('guards', 'GUARDS_EXIT', 'the guard checks on a rented machine')):
            r = kinds.get(kind)
            if r:
                lines.append('%s=%d (%s on %s; job %s)' % (marker, 0 if r['class'] == 'passed' else 1, what, commit[:12], r['id']))
                if r.get('windows_only'):
                    lines.append('WINDOWS_ONLY_OWED=%d (%s on the PC: %s)' % (len(r['windows_only']), kind, ', '.join(r['windows_only'])))
    return lines


# ---------------------------------------------------------------- the runner (a detached process per attempt)

DETACHED = 0x00000008 | 0x00000200 | 0x01000000   # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP | CREATE_BREAKAWAY_FROM_JOB


def launch_detached(log, argv):
    """boxq.py _launch <log> <argv...> (Windows): starts argv detached from every process tree and job it can leave,
    prints "RUNNER <pid>" and exits at once, so the runner has no living parent."""
    with open(str(log), 'ab') as lf:
        kw = dict(stdin=subprocess.DEVNULL, stdout=lf, stderr=subprocess.STDOUT, close_fds=True)
        try:
            p = subprocess.Popen(_resolve_bash(argv), creationflags=DETACHED, **kw)
        except OSError:   # the job object does not allow breaking away: still detached, in its own group
            p = subprocess.Popen(_resolve_bash(argv), creationflags=DETACHED & ~0x01000000, **kw)
    print('RUNNER %d' % p.pid, flush=True)
    return 0


def run_attempt(spec_path):
    spec = read_json(spec_path)
    t0 = time.time()
    flags = 0x08000000 if os.name == 'nt' else 0   # no console window for the tool
    with open(spec['log'], 'ab') as lf:
        try:
            p = subprocess.Popen(_resolve_bash(spec['argv']), cwd=spec.get('cwd'), stdin=subprocess.DEVNULL, stdout=lf,
                                 stderr=subprocess.STDOUT, creationflags=flags)
            rc = p.wait()
        except OSError as e:
            lf.write(('could not start the tool: %s\n' % e).encode('utf-8'))
            rc = 127
    write_json(spec['rc_file'], {'rc': rc, 'ended': iso(), 'seconds': round(time.time() - t0)})
    return 0


# ---------------------------------------------------------------- the instance lock and the breaker

class InstanceLock:
    """boxq's one-instance lock, state/boxq/boxq.lock = {pid, start, at, token}. It is made by an exclusive create, so of
    two rounds starting at once exactly one holds it. A dead holder's lock (its process gone, checked with its start
    time) is moved aside by a rename and the create tried again; the taker checks that what it moved is the dead record
    it read, and puts back a lock taken meanwhile. A lock file still empty for under 30 s is being written: held."""
    EMPTY_HELD_S = 30

    def __init__(self, q):
        self.q = q
        self.path = q.p('boxq.lock')
        self.held = False
        self.token = '%d-%s' % (os.getpid(), os.urandom(6).hex())

    def _create(self):
        rec = {'pid': os.getpid(), 'start': proc_start(os.getpid()), 'at': iso(), 'token': self.token}
        try:
            fd = os.open(str(self.path), os.O_CREAT | os.O_EXCL | os.O_WRONLY | getattr(os, 'O_BINARY', 0))
        except FileExistsError:
            return False
        try:
            os.write(fd, (json.dumps(rec) + '\n').encode('utf-8'))
        finally:
            os.close(fd)
        return True

    def take(self):
        for _ in range(4):
            if self._create():
                self.held = True
                return True
            cur = read_json(self.path)
            if cur is None:
                try:
                    age = time.time() - self.path.stat().st_mtime
                except OSError:
                    continue            # gone meanwhile: create again
                if age < self.EMPTY_HELD_S:
                    return False        # its taker is writing it
            elif cur.get('token') == self.token:
                self.held = True
                return True
            elif self.q.out.alive(cur.get('pid'), cur.get('start')):
                return False
            aside = self.path.with_name('boxq.lock.dead-%s' % self.token)
            try:
                os.replace(str(self.path), str(aside))
            except OSError:
                continue                # another taker moved it first
            moved = read_json(aside)
            if moved != cur:
                # Not the dead record read above: a lock another round took meanwhile. Back it goes (a link fails when
                # yet another round made a new one since; then that one holds).
                try:
                    os.link(str(aside), str(self.path))
                except OSError:
                    pass
                try:
                    aside.unlink()
                except OSError:
                    pass
                return False
            try:
                aside.unlink()
            except OSError:
                pass
        return False

    def drop(self):
        if self.held:
            cur = read_json(self.path) or {}
            if cur.get('token') == self.token:
                try:
                    self.path.unlink()
                except OSError:
                    pass
            self.held = False


def tick_failed(q, e):
    rec = read_json(q.p('tick-failures.json'), {}) or {}
    rec['count'] = rec.get('count', 0) + 1
    rec['last'] = '%s: %s' % (type(e).__name__, str(e)[:200])
    write_json(q.p('tick-failures.json'), rec)
    if rec['count'] >= 3:
        stopflag.set_flag('boxq', 'the job queue failed to run %d rounds in a row (%s)' % (rec['count'], rec['last']), by='boxq')
    return rec['count']


def tick_ok(q):
    if q.p('tick-failures.json').exists():
        write_json(q.p('tick-failures.json'), {'count': 0})


def one_round(q):
    lock = InstanceLock(q)
    if not lock.take():
        return 0, ['another boxq round holds the lock; nothing done']
    try:
        q.tick()
        tick_ok(q)
        return 0, q.lines
    except Exception as e:  # noqa: BLE001
        n = tick_failed(q, e)
        return 4, q.lines + ['the round broke (%d in a row): %s: %s' % (n, type(e).__name__, str(e)[:200])]
    finally:
        lock.drop()


# ---------------------------------------------------------------- status lines

def status_lines(snap, q):
    lines = []
    lines.append('boxq: %d queued, %d running, %d done (%s); stop: %s' % (
        len(snap['queued']), len(snap['running']), sum(snap['done'].values()),
        ', '.join('%s %d' % (k, v) for k, v in sorted(snap['done'].items(), key=lambda kv: str(kv[0]))) or 'none yet',
        snap['stop']))
    for r in snap['running']:
        extra = ' on the server as %s' % r['server_job'] if r.get('server_job') else ''
        lines.append('running: %s %s of item %s on %s%s, %s, %s of %s min (%s)' % (
            r['id'], r['kind'], r['item'], r['commit'][:12], extra, r.get('account') or 'the PC', r['minutes'],
            r.get('limit_min'), r.get('state')))
    for j in snap['queued']:
        lines.append('queued: %s %s of item %s on %s%s' % (j['id'], j['kind'], j.get('item'), (j.get('commit') or '')[:12],
                                                          ' (%s)' % j['waiting'] if j.get('waiting') else ''))
    for a, v in snap['accounts'].items():
        if v.get('paused_until') and parse_time(v['paused_until']) > now():
            lines.append('account %s paused until %s: %s' % (a, plain_time(v['paused_until']), v.get('why')))
    low = snap.get('disk_low')
    if isinstance(low, dict):
        lines.append('the data drive (%s) had %s GB free at %s, under %d GB: no new job starts until space is freed '
                     '(since %s)' % (low.get('path'), low.get('free_gb'), plain_time(low.get('at')), DISK_FLOOR_GB,
                                    plain_time(low.get('since'))))
    if snap.get('fullcheck_hold'):
        h = snap['fullcheck_hold']
        lines.append('the matcher\'s full checks are paused since %s: %s%s' % (plain_time(h.get('at')), h.get('why'),
                                                                               ' (boxq.py clear-hold lifts it)' if h.get('final') else ''))
    lines.append('spend (the tools\' own estimates; a report only, no limit): $%.2f over %d jobs with a figure%s' % (
        snap['spend_usd'], sum(snap['done'].values()) - snap['spend_unknown_jobs'],
        '; ' + ', '.join('%s $%.2f' % (k, v) for k, v in sorted(snap['spend_by_kind'].items())) if snap['spend_by_kind'] else ''))
    if snap['spend_unknown_jobs']:
        lines.append('spend not seen for %d jobs (the server\'s full check and the PC jobs record none)' % snap['spend_unknown_jobs'])
    return lines


# ---------------------------------------------------------------- the command line

def parse_kv(items):
    out = {}
    for it in items or []:
        if '=' not in it:
            raise Usage('--arg takes key=value, not %r' % it)
        k, v = it.split('=', 1)
        out[k.strip()] = v
    return out


EXIT_BY_CLASS = {'passed': 0, 'ready': 0, 'failed': 1, 'hold': 5, 'stuck': 6, 'infra': 7, 'refused': 9}


def cmd_wait(q, a):
    name = hb.chat_name(a.chat)
    if name:
        hb.print_inbox(name)
    t0 = time.time()
    last_beat = 0.0
    while True:
        r = read_json(q.p('done', a.id, 'result.json'))
        if r:
            print('job %s (%s on %s): %s - %s' % (r['id'], r['kind'], r['commit'][:12], r['class'], r['detail']))
            return EXIT_BY_CLASS.get(r['class'], 4)
        where, job = q.find(a.id)
        if job is None:
            print('no job %s' % a.id)
            return 3
        if name and time.time() - last_beat >= 60:
            hb.beat(name)
            last_beat = time.time()
        if a.timeout_min is not None and time.time() - t0 >= a.timeout_min * 60:
            print('job %s has no result after %s min (%s)' % (a.id, a.timeout_min, job.get('state')))
            return 8
        time.sleep(a.poll)


def main(argv=None):
    stopflag.utf8_output()
    argv = list(sys.argv[1:] if argv is None else argv)
    if argv[:1] == ['_run']:
        return run_attempt(argv[1])
    if argv[:1] == ['_launch']:
        return launch_detached(argv[1], argv[2:])
    ap = argparse.ArgumentParser(prog='boxq.py', description='The weekend job queue (rented machines and the full check).')
    sub = ap.add_subparsers(dest='cmd')
    s = sub.add_parser('submit')
    s.add_argument('--kind', required=True)
    s.add_argument('--repo', default='server')
    s.add_argument('--commit', required=True)
    s.add_argument('--item')
    s.add_argument('--chat')
    s.add_argument('--arg', action='append', default=[])
    s.add_argument('--control', help='the train\'s form: the commit the job compares with (replay: its control arm)')
    s.add_argument('--prev', help='the train\'s form: the last landed matcher place (fullcheck: its side is the previous side)')
    w = sub.add_parser('wait')
    w.add_argument('id')
    w.add_argument('--timeout-min', type=float)
    w.add_argument('--chat')
    w.add_argument('--poll', type=float, default=10.0, help=argparse.SUPPRESS)
    c = sub.add_parser('cancel')
    c.add_argument('id')
    c.add_argument('--why', default='cancelled by hand')
    st = sub.add_parser('status')
    st.add_argument('--json', action='store_true')
    sub.add_parser('tick')
    r = sub.add_parser('run')
    r.add_argument('--every', type=float, default=60.0)
    r.add_argument('--rounds', type=int, default=0)
    pr = sub.add_parser('proof')
    pr.add_argument('--item', required=True)
    pr.add_argument('ids', nargs='+')
    ch = sub.add_parser('clear-hold')
    ch.add_argument('--by', required=True, choices=['coordinator', 'owner'])
    ch.add_argument('--why', required=True)
    ur = sub.add_parser('set-upload-rate')
    ur.add_argument('mb_s', type=float)
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    try:
        q = Queue()
        if a.cmd in ('submit', 'wait', 'cancel', 'status', 'proof'):
            name = hb.chat_name(getattr(a, 'chat', None))
            if name and a.cmd != 'wait':
                hb.print_inbox(name)
        if a.cmd == 'submit':
            jid, line = q.submit(a.kind, a.repo, a.commit, parse_kv(a.arg), item=a.item, chat=a.chat, control=a.control,
                                 prev=a.prev)
            print(line)
            return 2 if jid is None else 0
        if a.cmd == 'wait':
            return cmd_wait(q, a)
        if a.cmd == 'cancel':
            rc, line = q.cancel(a.id, a.why)
            print(line)
            return rc
        if a.cmd == 'status':
            snap = q.snapshot()
            if a.json:
                print(json.dumps(snap, indent=1, ensure_ascii=False))
            else:
                for line in status_lines(snap, q):
                    print(line)
            return 0
        if a.cmd == 'tick':
            rc, lines = one_round(q)
            for line in lines:
                print(line)
            return rc
        if a.cmd == 'run':
            lock = InstanceLock(q)
            if not lock.take():
                print('another boxq round holds the lock; not started')
                return 0
            n = 0
            try:
                while True:
                    q.lines = []
                    try:
                        q.tick()
                        tick_ok(q)
                    except Exception as e:  # noqa: BLE001
                        tick_failed(q, e)
                        q.say('the round broke: %s: %s' % (type(e).__name__, str(e)[:200]))
                    for line in q.lines:
                        print(line, flush=True)
                    n += 1
                    if a.rounds and n >= a.rounds:
                        return 0
                    time.sleep(a.every)
            finally:
                lock.drop()
        if a.cmd == 'proof':
            lines = proof_lines(q, a.item, a.ids)
            d = q.adir / 'state' / 'proofs'
            d.mkdir(parents=True, exist_ok=True)
            with open(str(d / (a.item + '.log')), 'a', encoding='utf-8', newline='\n') as f:
                for line in lines:
                    f.write(line + '\n')
            for line in lines:
                print(line)
            return 0
        if a.cmd == 'clear-hold':
            h = q.hold_state()
            if not h:
                print('the matcher\'s full checks are not paused')
                return 0
            append_jsonl(q.p('holds.jsonl'), dict(h, cleared=iso(), by=a.by, why_cleared=a.why))
            q.p('fullcheck-hold.json').unlink()
            print('the pause of the matcher\'s full checks is lifted by %s: %s (it was: %s)' % (a.by, a.why, h.get('why')))
            return 0
        if a.cmd == 'set-upload-rate':
            write_json(q.p('upload-rate.json'), {'mb_s': a.mb_s, 'at': iso()})
            print('upload rate %.1f MB/s: %d upload-heavy job(s) at once' % (a.mb_s, q.upload_cap()))
            return 0
    except Usage as e:
        print(str(e))
        return 3
    except Exception as e:  # noqa: BLE001
        print('boxq broke: %s: %s' % (type(e).__name__, str(e)[:300]))
        return 4
    return 3


if __name__ == '__main__':
    sys.exit(main())
