"""Set up a PC for the unattended run from a bundle made by make_bundle.py.

usage:
  python setup_pc.py --check-only [--zip <bundle.zip>] [--root <folder for the repos>]
  python setup_pc.py [--zip <bundle.zip>] [--zip-data <data.zip>] [--root <folder for the repos>] [--no-map-drive]
                     [--claude-home <folder>] [--user-home <folder>] [--no-clone] [--no-install] [--no-venv] [--no-preflight]
  python setup_pc.py --old-name-only [--root <folder for the repos>]

--zip-data    the second zip with the recorded data (make_bundle.py --out-data); its files are placed after the first
              zip's, streamed with their checksum checked, under the same rules. preflight checks both lists.

--check-only  lists the programs present and missing, with the command that installs each missing one, and what a real
              run would do. It changes nothing.
A real run, in this order: checks the programs (stops if Git, Python, Node or the GitHub tool or its sign-in is missing);
clones the two repos into --root, or brings them up to date when that is a plain fast-forward; puts every packed file in
its place (a newer file already there is kept, and the packed one goes beside it as <name>.from-bundle); installs the
command guard's hook lines into Claude's settings only where there are none; makes the rented-machine tool's Python;
installs the repos' packages; writes this PC's paths into docs/foundation/autopilot/config.local.json, with the job
queue's settings (boxq_tools_commit = the server repo's master now; the replay's and the comparison's recorded inputs
under the server repo, boxq_replay_pairs, boxq_replay_frozen, boxq_parity_pack, boxq_parity_frozen; boxq_first_prev_side
s638ff2cf; a value set by hand is kept, except the tools commit); installs the
app repo's pre-commit check of the foundation pages (tools/hooks/git_pre_commit.py) and the pre-push checks when
gate.py exists; runs the cloned app repo's own preflight.py (<root>/Shiru/docs/foundation/autopilot/tools/preflight.py,
with --root, --claude-home and --after-setup; never the kit/ copy beside this file, which cannot know where the repos are);
ends with a short list: what is done, the next steps with the exact command for each, and what still needs D:/Projekty.
Placing prints one line per packed folder (placed, kept because this PC's file was newer, placed over an older different
file, already the same); the line of every single file goes to state/setup-placed-files-<date-time>.txt in the app repo.
Without --zip (a re-run after the zips were placed once) nothing is placed and the lists the earlier run left in state/
are checked.
The server repo's place: SHIRU_GUARDS_INDEX_CHECKOUT (the guard that compares the app with the server) and ARI_HOME (the
rented-machine tool) are merged into the env block of Claude's settings.json (every other key kept; a variable already
set to another folder is kept and named), so those two no longer need D:/Projekty.
The global rules installed in Claude's folder are always the app repo's docs/foundation/handbook/claude-home/CLAUDE.md
(from the cloned repo, else the zip's copy), byte for byte; an older different file is kept beside it as
CLAUDE.md.before-bundle, which no chat loads. The old PC's rules, memory and notes (only in a zip made with --with-history)
go to old-pc-archive/ beside the repos, never into Claude's folder or a repo.
D:/Projekty (the old folder name, kept on every PC on purpose: hundreds of older tools name it). Without --root the repos go
to D:/Projekty itself when the PC has a drive D: and D:/Projekty is free (or holds only the repos). With --root elsewhere,
the set-up makes D:/Projekty lead there by itself, before anything else changes: a folder link (junction) when drive D:
exists; with no drive D:, the folder <root's parent>/shiru-drive-d (holding a link Projekty to the root; or the root's
parent when the root is itself named Projekty) gets the letter D: by subst, a file in the user's Startup folder gives it
back at every sign-in, and the scheduled tasks' wrappers give it back to themselves (no admin rights anywhere). A
D:/Projekty that already holds something else stops the set-up with a line saying what is there; it is never deleted or
replaced. --no-map-drive leaves the old name out; --old-name-only does only this step (and rewrites the wrappers).
The wrappers also set SHIRU_APP_REPO, SHIRU_GUARDS_DIR, SHIRU_GUARDS_INDEX_CHECKOUT and ARI_HOME; the chats' settings get
the same four.
The server login: the first zip's keys/ssh/ goes into the user's own .ssh (--user-home, else SHIRU_USER_HOME, else this
user's folder): the two key files never over a different file of that name, the host block appended to .ssh/config only
when no block lycoris-new is there (a backup first), the known-hosts lines that are not there yet appended.
Hooks: the command guard, the delete guard, the lookup guard and the helper-brief guard are merged into Claude's
settings.json (hooks already there are kept; a second run adds nothing twice; the guards' paths are rewritten to this
PC's app repo).
The PC's scheduler: --schedule makes five tasks: every 15 minutes one runs restart.py run (the restart after a
usage stop) and one runs watcher.py once (the watching is done by a program, not by a chat that a usage stop can
end); every 5 minutes one runs orders.py scan and then orders.py page (the owner's open orders, read from the chats'
records; nothing is written into a chat), one runs boxq.py tick (a round of the job queue: rented machines and the
server's full check) and one runs train.py tick (a round of each repo's train: the only way work lands on the weekend
line), so the queue and the trains outlive every chat (PLAN-v10 section 0). Each starts on its own minute (/ST; the
train on a minute ending in 0 or 5, the queue 1 later, the watcher 2, the orders 3, the restart 4), so the
watcher's landing check never starts with a train round. --with-watcher-task is kept for old command lines and changes nothing. Without
--schedule the exact schtasks command lines are printed. --unschedule removes exactly those tasks by name.
Both work alone too: `setup_pc.py --schedule` (paths from config.local.json).
Restart: when the Claude Code program is found, config.local.json gets a restart_command (its shape is a proposal no one
has verified; it names the model with --model claude-opus-5-5, R387) and restart_cwd.
The keys folder of the first zip (made with --with-keys: the key files, the server's two hidden test sets, the one real
episode the looks play) is placed at the same paths in the repos as on the old PC; each key file is named with its size,
a hidden test set only by its folder, file count and bytes. Nothing of them is opened; preflight checks them by size.
Exit codes: 0 fine (only what the next steps set is left: the weekend list's starting commits, and the scheduled tasks
when --schedule was not given), 1 something is missing or failed (a repo, the packages, a key file, a hidden test set,
any other MISSING line of the final check), 3 bad usage, 4 the tool itself broke.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_bundle as mb  # noqa: E402

PREREQS = [
    # label, program, version args, winget id, other way to install
    ('Git', 'git', ['--version'], 'Git.Git', None),
    ('Node 22 or newer', 'node', ['--version'], 'OpenJS.NodeJS.LTS', None),
    ('pnpm 10', 'pnpm', ['--version'], 'pnpm.pnpm', 'or: corepack enable && corepack prepare pnpm@10.34.1 --activate'),
    ('Python 3.10 or newer', 'python', ['--version'], 'Python.Python.3.12', None),
    ('GitHub tool (gh)', 'gh', ['--version'], 'GitHub.cli', None),
]
NEEDED_TO_START = {'git', 'python', 'node', 'gh'}
INSTALL_REWRITE = ('.md', '.py', '.json')     # claude-home files whose old home folder is replaced by the new one
GLOBAL_RULES = 'claude-home/CLAUDE.md'
HANDBOOK_RULES = ('docs', 'foundation', 'handbook', 'claude-home', 'CLAUDE.md')


AUTOPILOT_REL = ('docs', 'foundation', 'autopilot')
DELETE_GUARD_SETTINGS = AUTOPILOT_REL + ('claude-home', 'settings.hooks.delete-guard.json')
DELETE_GUARD_SCRIPT = AUTOPILOT_REL + ('tools', 'hooks', 'pre_delete_guard.py')
LOOKUP_AGENT_SETTINGS = AUTOPILOT_REL + ('claude-home', 'settings.hooks.lookup-and-agent.json')
HOOKS_REL = AUTOPILOT_REL + ('tools', 'hooks')
PRE_COMMIT_SCRIPT = HOOKS_REL + ('git_pre_commit.py',)
TASK_RESTART = 'Shiru autopilot restart'
TASK_WATCHER = 'Shiru autopilot watcher'
TASK_ORDERS = 'Shiru autopilot orders'      # orders.py scan, then orders.py page: the owner's open orders (R380)
TASK_BOXQ = 'Shiru autopilot boxq'          # boxq.py tick: one round of the job queue (PLAN-v10 section B)
TASK_TRAIN = 'Shiru autopilot train'        # train.py tick: one round of each repo's train (PLAN-v10 section C)
TASKS_ALL = ('Shiru autopilot restart', 'Shiru autopilot watcher', TASK_ORDERS, TASK_BOXQ, TASK_TRAIN)
TASK_EVERY_MIN = 15
TASK_ORDERS_EVERY_MIN = 5
# Each task starts on its own minute (the minute's remainder by 5), so the watcher's landing check and the
# train's round never start together (council on the build, round 4, seat 1): the train on :00/:05/..., the
# job queue one minute after, the watcher two, the orders three, the restart four.
TASK_START_OFFSET = {TASK_TRAIN: 0, TASK_BOXQ: 1, TASK_WATCHER: 2, TASK_ORDERS: 3, TASK_RESTART: 4}


def start_time(offset: int, now=None) -> str:
    """The schtasks /ST (HH:MM): the first minute at least one minute from now whose remainder by 5 is offset."""
    t = (now or datetime.datetime.now()).replace(second=0, microsecond=0) + datetime.timedelta(minutes=1)
    while t.minute % 5 != offset % 5:
        t += datetime.timedelta(minutes=1)
    return t.strftime('%H:%M')
WEEKEND_MODEL = 'claude-opus-5-5'           # owner 13 Nov 2026: "Opus 5.5 runs the weekend" (R387); claude --model takes a full name
RESTART_PROMPT = ('Read docs/foundation/autopilot/README.md and continue the weekend from where it stopped. '
                  'The owner\'s rules for this weekend: R502: weird and unpopular edge cases are fine: not fixed, not '
                  'listed, unless they stop the weekend, land unchecked work, lose work or spend without limit. R503: '
                  'plan for the normal run: the weekend PC is online and awake the whole time; working beats perfect, '
                  'so a part that works is shipped rather than perfected.')   # the same lines as chats.py RULE_LINES


def hook_scripts(command: str) -> set:
    """The script names a hook command runs (bash_guard.py, pre_delete_guard.py): a hook is the same hook when they match."""
    return {m.lower() for m in re.findall(r'([\w.-]+\.py)\b', command or '')}


def merge_hooks(cur: dict, incoming: dict) -> list:
    """Merge incoming {'hooks': {event: [groups]}} into cur in place. A hook already there (same script) gets the new
    command; a new one is added once; every other hook is kept. Returns what changed, one line each."""
    changes = []
    hooks = cur.setdefault('hooks', {})
    for event, groups in (incoming.get('hooks') or {}).items():
        have = hooks.get(event, [])
        for g in groups:
            for h in g.get('hooks', []):
                names = hook_scripts(h.get('command', ''))
                found = False
                for eg in have:
                    for eh in eg.get('hooks', []):
                        if names and names & hook_scripts(eh.get('command', '')):
                            found = True
                            if eh.get('command') != h.get('command'):
                                eh['command'] = h.get('command')
                                changes.append(f'{event}: {", ".join(sorted(names))} now points to this PC')
                if not found:
                    ng = {k: v for k, v in g.items() if k != 'hooks'}
                    ng['hooks'] = [h]
                    have.append(ng)
                    hooks[event] = have
                    changes.append(f'{event}: {", ".join(sorted(names)) or "a hook"} added')
    return changes


def delete_guard_blob(app: Path):
    """The delete guard's settings entry from the app repo, its script path rewritten to this PC's app repo."""
    f = Path(app).joinpath(*DELETE_GUARD_SETTINGS)
    if not f.is_file():
        return None
    text = f.read_text(encoding='utf-8')
    script = mb.posix(Path(app).joinpath(*DELETE_GUARD_SCRIPT))
    text = re.sub(r'(\\?")[^"\\]*pre_delete_guard\.py(\\?")', lambda m: m.group(1) + script + m.group(2), text)
    return json.loads(text)


def lookup_agent_blob(app: Path):
    """The lookup guard's and the helper-brief guard's settings entries from the app repo, each script path rewritten
    to this PC's app repo (tools/hooks/<script>.py)."""
    f = Path(app).joinpath(*LOOKUP_AGENT_SETTINGS)
    if not f.is_file():
        return None
    text = f.read_text(encoding='utf-8')
    hooks_dir = Path(app).joinpath(*HOOKS_REL)
    text = re.sub(r'(\\?")[^"\\]*?([\w-]+\.py)(\\?")',
                  lambda m: m.group(1) + mb.posix(hooks_dir / m.group(2)) + m.group(3), text)
    return json.loads(text)


def find_claude():
    exe = which('claude')
    if exe:
        return exe
    local = Path.home() / '.local' / 'bin' / 'claude.exe'
    return str(local) if local.is_file() else None


def wrapper_env(paths: dict) -> dict:
    """The variables every scheduled task's wrapper sets (the tasks do not get the chats' settings): the app repo, the
    guard checks folder and the server repo, so the tools that read them need no old folder name."""
    app = Path(paths['app'])
    server = Path(paths.get('server') or app.parent / mb.SERVER_NAME)
    guards = Path(paths.get('guards') or app.parent / 'shiru-guards')
    return {'SHIRU_APP_REPO': mb.posix(app), 'SHIRU_GUARDS_DIR': mb.posix(guards),
            'SHIRU_GUARDS_INDEX_CHECKOUT': mb.posix(server), 'ARI_HOME': mb.posix(server)}


def task_specs(paths: dict, with_watcher: bool = True, python: str = None, drive_base=None, now=None) -> list:
    """drive_base: the folder given the drive letter D: on a PC with no drive D: (config.local.json's old_root_drive_base);
    each wrapper then gives the letter back to itself first when it is missing."""
    python = python or sys.executable
    ap = Path(paths['app']).joinpath(*AUTOPILOT_REL)
    head = [f'set "{k}={v}"' for k, v in wrapper_env(paths).items()]
    if drive_base:
        head.append(drive_line(os.path.splitdrive(OLD_ROOT)[0] or OLD_ROOT[:2], drive_base))
    tools, state = ap / 'tools', ap / 'state'
    specs = [{'name': TASK_RESTART, 'tool': 'restart.py', 'args': 'run', 'wrapper': state / 'task-restart.cmd',
              'log': state / 'restart-task.log'}]
    if with_watcher:
        specs.append({'name': TASK_WATCHER, 'tool': 'watcher.py', 'args': 'once', 'wrapper': state / 'task-watcher.cmd',
                      'log': state / 'watcher-task.log'})
    specs.append({'name': TASK_ORDERS, 'tool': 'orders.py', 'args': ['scan', 'page'], 'every': TASK_ORDERS_EVERY_MIN,
                  'wrapper': state / 'task-orders.cmd', 'log': state / 'orders-task.log'})
    specs.append({'name': TASK_BOXQ, 'tool': 'boxq.py', 'args': 'tick', 'every': TASK_ORDERS_EVERY_MIN,
                  'wrapper': state / 'task-boxq.cmd', 'log': state / 'boxq-task.log'})
    specs.append({'name': TASK_TRAIN, 'tool': 'train.py', 'args': 'tick', 'every': TASK_ORDERS_EVERY_MIN,
                  'wrapper': state / 'task-train.cmd', 'log': state / 'train-task.log'})
    for s in specs:
        runs = s['args'] if isinstance(s['args'], list) else [s['args']]
        s['every'] = s.get('every', TASK_EVERY_MIN)
        s['head'] = head
        s['runs'] = [f'"{python}" "{tools / s["tool"]}" {arg} >> "{s["log"]}" 2>&1' for arg in runs]
        s['lines'] = ['@echo off'] + head + [f'cd /d "{Path(paths["app"])}"'] + s['runs']
        s['start'] = start_time(TASK_START_OFFSET.get(s['name'], 0), now)
        s['create'] = ['schtasks', '/Create', '/TN', s['name'], '/SC', 'MINUTE', '/MO', str(s['every']),
                       '/TR', str(s['wrapper']), '/ST', s['start'], '/F']
    return specs


def shown(cmd: list) -> str:
    return ' '.join(f'"{c}"' if (' ' in c or not c) else c for c in cmd)


def write_wrappers(specs: list):
    for s in specs:
        Path(s['wrapper']).parent.mkdir(parents=True, exist_ok=True)
        Path(s['wrapper']).write_text('\r\n'.join(s['lines']) + '\r\n', encoding='utf-8', newline='')


def default_runner(cmd):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, errors='replace', timeout=60)
        return r.returncode, (r.stdout + r.stderr).strip()
    except (OSError, subprocess.SubprocessError) as e:
        return None, str(e)


def schedule(specs: list, runner=default_runner) -> bool:
    write_wrappers(specs)
    ok = True
    for s in specs:
        code, out = runner(s['create'])
        print(f'Scheduled task "{s["name"]}" (every {s.get("every", TASK_EVERY_MIN)} minutes from {s.get("start", "now")}, output to {mb.posix(s["log"])}): '
              + ('made' if code == 0 else f'NOT made ({(out or "no answer")[:200]})'))
        ok = ok and code == 0
    return ok


def unschedule(runner=default_runner) -> bool:
    ok = True
    for name in (TASK_RESTART, TASK_WATCHER, TASK_ORDERS, TASK_BOXQ, TASK_TRAIN):
        code, _ = runner(['schtasks', '/Query', '/TN', name])
        if code != 0:
            print(f'Scheduled task "{name}": not there')
            continue
        code, out = runner(['schtasks', '/Delete', '/TN', name, '/F'])
        print(f'Scheduled task "{name}": ' + ('removed' if code == 0 else f'NOT removed ({(out or "")[:200]})'))
        ok = ok and code == 0
    return ok


def print_schedule(specs: list):
    print('The PC\'s scheduler (not changed; add --schedule to make these, after the wrapper files are written):')
    for s in specs:
        print(f'  {shown(s["create"])}')
        print(f'    {mb.posix(s["wrapper"])} first sets: ' + '; '.join(s.get('head', [])))
        for line in s.get('runs', s['lines'][2:]):
            print(f'    runs {mb.posix(s["wrapper"])}: {line}')
    print('  To remove them: ' + '   and   '.join(f'schtasks /Delete /TN "{s["name"]}" /F' for s in specs))


def global_rules_bytes(zf: zipfile.ZipFile, paths: dict) -> bytes:
    """The handbook's global rules: from the cloned app repo when it has them, else the zip's copy."""
    f = Path(paths['app']).joinpath(*HANDBOOK_RULES)
    if f.is_file():
        return f.read_bytes()
    return zf.read(GLOBAL_RULES)


def install_global_rules(data: bytes, home: Path, rec: dict) -> str:
    """Always the handbook's file, whatever the dates: an old global file would be loaded by every chat."""
    dest = home / 'CLAUDE.md'
    dest.parent.mkdir(parents=True, exist_ok=True)
    sha = hashlib.sha256(data).hexdigest()
    if dest.is_file() and mb.sha256_file(dest) == sha:
        how = 'same'
    else:
        if dest.is_file():
            shutil.copy2(dest, dest.with_name('CLAUDE.md.before-bundle'))
            print('The global rules in Claude\'s folder replaced by the handbook\'s; the old file is kept as CLAUDE.md.before-bundle.')
        dest.write_bytes(data)
        how = 'written'
    rec[GLOBAL_RULES] = {'dest': mb.posix(dest), 'sha_after': sha}
    return how


def which(name):
    return shutil.which(name) or shutil.which(name + '.cmd') or shutil.which(name + '.exe')


def run(cmd, cwd=None, timeout=1800, quiet=False):
    try:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, encoding='utf-8', errors='replace')
    except FileNotFoundError:
        return None, 'not installed'
    except subprocess.TimeoutExpired:
        return None, f'did not finish within {timeout} s'
    out = ((r.stdout or '') + (r.stderr or '')).strip()
    return r.returncode, out


def check_prereqs():
    """-> (rows [(label, program, present, text, install command)], gh signed in: bool)"""
    rows = []
    for label, exe, args, winget, other in PREREQS:
        path = which(exe)
        code, out = run([path, *args], timeout=30) if path else (None, '')
        present = bool(path) and code == 0
        ver = (out.splitlines() or [''])[0] if present else ''
        cmd = f'winget install --id {winget} -e' + (f'   ({other})' if other else '')
        if present and exe == 'node':
            m = re.search(r'v?(\d+)\.', ver)
            if m and int(m.group(1)) < 22:
                present, ver = False, f'{ver} (too old)'
        rows.append((label, exe, present, ver, cmd))
    gh_ok = False
    if which('gh'):
        code, _ = run([which('gh'), 'auth', 'status'], timeout=30)
        gh_ok = code == 0
    return rows, gh_ok


def print_prereqs(rows, gh_ok):
    for label, exe, present, ver, cmd in rows:
        print(f'{"present" if present else "MISSING"}  {label}' + (f': {ver}' if present else f'. Install: {cmd}'))
    if which('gh'):
        print('present  GitHub sign-in' if gh_ok else
              'MISSING  GitHub sign-in. Both repos are private: run "gh auth login" (choose GitHub.com, HTTPS, sign in with a browser)')


# ---------------------------------------------------------------- the old folder name D:/Projekty
# Hundreds of older tools and notes name D:/Projekty/... directly (the audit of 13 Nov 2026: 578 places in 295 files of the
# app's .local tools, 489 in 260 of the server's). Rather than edit them all, every PC keeps that name leading to the folder
# that holds the three repos: the repos sit there (the default), or D:/Projekty is a folder link (junction) to them, or,
# on a PC with no drive D:, the drive letter D: is given to a folder whose Projekty leads to them.

OLD_ROOT = 'D:/Projekty'
OUR_NAMES = {'shiru', 'anime-release-index', 'shiru-guards', 'old-pc-archive'}
DRIVE_FOLDER = 'shiru-drive-d'          # with no drive D: this folder gets the letter D:; its Projekty leads to the repos
STARTUP_NAME = 'shiru-drive-d.cmd'      # in the user's Startup folder: gives D: back after every sign-in (no admin rights)


def win(p) -> str:
    return str(p).replace('/', '\\')


def same_folder(a, b) -> bool:
    """The same folder by real path (through any folder link) and by the file system's own identity."""
    try:
        if not (os.path.exists(a) and os.path.exists(b)):
            return False
        return (os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b))) or os.path.samefile(a, b)
    except OSError:
        return False


def old_root_facts(root=None, old: str = OLD_ROOT, drive_exists=None):
    """(the drive of `old` exists, what `old` is now, detail). What it is: 'absent', 'same' (leads to root already),
    'link' (a folder link to another folder; detail: where), 'file', 'empty', 'ours' (a real folder holding only the
    repos' names), 'other' (a real folder with other content; detail: how many entries and the first names)."""
    drive = os.path.splitdrive(os.path.abspath(old))[0] + os.sep
    d = os.path.exists(drive) if drive_exists is None else drive_exists
    if not d or not os.path.lexists(old):
        return d, 'absent', ''
    if root is not None and same_folder(old, root):
        return d, 'same', ''
    if mb.is_link(Path(old)):
        return d, 'link', mb.posix(os.path.realpath(old))
    if not os.path.isdir(old):
        return d, 'file', ''
    try:
        names = sorted(os.listdir(old))
    except OSError as e:
        return d, 'other', f'it could not be read ({type(e).__name__})'
    if not names:
        return d, 'empty', ''
    if all(n.lower() in OUR_NAMES for n in names):
        return d, 'ours', ', '.join(names)
    return d, 'other', f'{len(names)} entries, the first: {", ".join(names[:5])}'


def default_root(old: str = OLD_ROOT, facts=None):
    """(root, the line that says so) when --root is not given, or (None, why not)."""
    d, state, detail = facts if facts is not None else old_root_facts(None, old)
    if not d:
        return None, (f'This PC has no drive {old[:2]}, so {old} cannot be the folder for the repos: give --root <folder> '
                      f'(the set-up then gives that folder the old name {old} by itself).')
    if state in ('absent', 'empty', 'ours'):
        return Path(old), (f'No --root given: the repos go to {old} itself, the folder name the older tools use, so nothing '
                           'has to be linked.')
    if state == 'link':
        return Path(detail), f'No --root given: {old} is a folder link to {detail}; the repos go there.'
    return None, (f'{old} is already on this PC and holds other things ({detail or "a file"}): give --root <another folder>. '
                  f'{old} itself is never changed.')


def describe_taken(old: str, state: str, detail: str) -> str:
    if state == 'link':
        return f'{old} is already a folder link to another folder ({detail})'
    if state == 'file':
        return f'{old} is already a file'
    if state == 'empty':
        return f'{old} is already an empty folder'
    return f'{old} is already a folder that holds other things ({detail})'


def plan_old_root(root: Path, old: str = OLD_ROOT, facts=None) -> dict:
    """What makes `old` lead to root. {'mode': 'itself'|'already'|'junction'|'drive'|'stop', 'steps': [...], 'why': str,
    'drive_base': folder given the drive letter (mode 'drive') or None}. A step is (kind, args...): ('mkdir', folder),
    ('junction', link, target), ('subst', 'D:', folder), ('startup', 'D:', folder)."""
    root = Path(os.path.abspath(root))
    plan = {'mode': 'stop', 'steps': [], 'why': '', 'drive_base': None, 'old': old, 'root': root}
    if os.path.normcase(str(root)) == os.path.normcase(os.path.abspath(old)):
        plan.update(mode='itself', why=f'Your folder is {old} itself: the older tools find the repos with nothing to link.')
        return plan
    d, state, detail = facts if facts is not None else old_root_facts(root, old)
    if state == 'same':
        plan.update(mode='already', why=f'{old} already leads to your folder.')
        return plan
    drive = os.path.splitdrive(os.path.abspath(old))[0] or old[:2]
    if d:
        if state != 'absent':
            plan['why'] = (describe_taken(old, state, detail) + '. The set-up never deletes or replaces it, so the older '
                           f'tools would read that one, not your repos. Either move your repos into {old} and run the set-up '
                           f'with --root {old}, or rename or move what is at {old} yourself and run the set-up again '
                           '(--no-map-drive goes on without the old name; then hundreds of older tools find nothing).')
            return plan
        plan.update(mode='junction', steps=[('junction', old, root)],
                    why=f'This PC has a drive {drive} but no {old}: the set-up makes {old} a folder link (a second name) '
                        'for your folder. Nothing is copied or moved; the link stays after a restart.')
        return plan
    # no drive with the old name's letter: give that letter to a folder whose "Projekty" leads to the repos
    name = Path(old).name
    if root.name.lower() == name.lower():
        base = root.parent
        steps = []
    else:
        base = root.parent / DRIVE_FOLDER
        link = base / name
        steps = [('mkdir', base)]
        if os.path.lexists(link):
            if not same_folder(link, root):
                plan['why'] = (f'{mb.posix(link)} is already there and does not lead to your folder; the set-up never changes '
                               'it. Move it away yourself and run the set-up again.')
                return plan
        else:
            steps.append(('junction', link, root))
    steps += [('subst', drive, base), ('startup', drive, base)]
    plan.update(mode='drive', steps=steps, drive_base=base,
                why=f'This PC has no drive {drive}: the set-up gives the folder {mb.posix(base)} the drive letter {drive} '
                    f'(subst), so {old} is your folder. A drive letter made that way ends at sign-out, so a small file in '
                    'your Startup folder gives it back at every sign-in, and the five scheduled tasks give it back to '
                    'themselves before they run. No admin rights are needed. Programs started "as administrator" do not see it.')
    return plan


def startup_dir() -> Path:
    return Path(os.environ.get('APPDATA') or Path.home() / 'AppData' / 'Roaming') / 'Microsoft' / 'Windows' / 'Start Menu' \
        / 'Programs' / 'Startup'


def drive_line(drive: str, base) -> str:
    """The cmd line that gives the drive letter back when it is missing (the Startup file and the task wrappers)."""
    return f'if not exist {drive}\\ subst {drive} "{win(base)}"'


def step_text(step, startup: Path = None) -> str:
    kind = step[0]
    if kind == 'mkdir':
        return f'make the folder {mb.posix(step[1])}'
    if kind == 'junction':
        return f'cmd /c mklink /J "{win(step[1])}" "{win(step[2])}"'
    if kind == 'subst':
        return f'subst {step[1]} "{win(step[2])}"'
    return f'write {mb.posix((startup or startup_dir()) / STARTUP_NAME)} with the line: {drive_line(step[1], step[2])}'


def default_link_runner(cmd: list):
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, errors='replace', timeout=60)
        return r.returncode, (r.stdout + r.stderr).strip()
    except (OSError, subprocess.SubprocessError) as e:
        return None, str(e)


def apply_old_root(plan: dict, runner=None, startup: Path = None, verify=None) -> tuple[bool, list]:
    """Carry out the plan's steps. Never deletes or replaces anything: a link step whose name is already taken fails.
    -> (ok, one line per step). verify() (default: the old name and the root are the same folder) is asked at the end."""
    runner = runner or default_link_runner
    startup = startup or startup_dir()
    lines, ok = [], True
    for step in plan['steps']:
        kind, text = step[0], step_text(step, startup)
        if kind == 'mkdir':
            try:
                Path(step[1]).mkdir(parents=True, exist_ok=True)
                lines.append(f'  done: {text}')
            except OSError as e:
                lines.append(f'  FAILED: {text} ({type(e).__name__})')
                ok = False
                break
            continue
        if kind == 'startup':
            f = Path(startup) / STARTUP_NAME
            try:
                f.parent.mkdir(parents=True, exist_ok=True)
                f.write_text('@echo off\r\n' + drive_line(step[1], step[2]) + '\r\n', encoding='utf-8', newline='')
                lines.append(f'  done: {text}')
            except OSError as e:
                lines.append(f'  FAILED: {text} ({type(e).__name__})')
                ok = False
            continue
        if kind == 'junction':
            if os.path.lexists(step[1]):
                lines.append(f'  FAILED: {text} ({mb.posix(step[1])} is already there; it is left as it is)')
                ok = False
                break
            code, out = runner(['cmd', '/c', 'mklink', '/J', win(step[1]), win(step[2])])
        else:   # subst
            code, out = runner(['subst', step[1], win(step[2])])
        if code == 0:
            lines.append(f'  done: {text}')
        else:
            lines.append(f'  FAILED: {text} ({(out or "no answer")[:200]})')
            ok = False
            break
    if ok and plan['steps']:
        good = verify() if verify else same_folder(plan['old'], plan['root'])
        lines.append(f'  {plan["old"]} now leads to {mb.posix(plan["root"])}: ' + ('yes' if good else 'NO'))
        ok = ok and good
    return ok, lines


def explain_drive(root: Path, hard_counts: dict | None, plan: dict = None) -> dict:
    plan = plan or plan_old_root(root)
    n = ''
    if hard_counts:
        n = ' (' + '; '.join(f'{c["occurrences"]} places in {c["files"]} packed files name {r}' for r, c in hard_counts.items()) + ')'
    print()
    print(f'About {OLD_ROOT}: many older tools and notes name the folder {OLD_ROOT} directly' + n + '. Every PC keeps that '
          'name leading to the folder that holds the three repos, on purpose: then all of them work unchanged. ' + plan['why'])
    for s in plan['steps']:
        print(f'  step: {step_text(s)}')
    return plan


# ---------------------------------------------------------------- repos

def owner_repo(url: str) -> str:
    m = re.search(r'github\.com[/:]([^/]+/[^/.]+)', url or '')
    return m.group(1) if m else ''


def clone_or_update(name: str, url: str, dest: Path) -> bool:
    gh = which('gh')
    if not dest.exists():
        print(f'Cloning {name} into {mb.posix(dest)} ...')
        code, out = run([gh, 'repo', 'clone', owner_repo(url) or url, str(dest)])
        if code != 0:
            print(f'Could not clone {name}: {out.splitlines()[-1] if out else "no answer"}')
            return False
        return True
    if not (dest / '.git').exists():
        print(f'{mb.posix(dest)} exists but is not a git checkout: left as it is')
        return False
    run(['git', '-C', str(dest), 'fetch', 'origin'])
    _, branch = run(['git', '-C', str(dest), 'rev-parse', '--abbrev-ref', 'HEAD'])
    _, dirty = run(['git', '-C', str(dest), 'status', '--porcelain', '--untracked-files=no'])
    if branch.strip() not in ('master', 'main') or dirty.strip():
        print(f'{name}: left as it is (on branch {branch.strip()}' + (', with changes' if dirty.strip() else '') + ')')
        return True
    code, out = run(['git', '-C', str(dest), 'merge', '--ff-only', f'origin/{branch.strip()}'])
    print(f'{name}: ' + ('up to date with GitHub' if code == 0 else 'could not fast-forward; left as it is'))
    return True


# ---------------------------------------------------------------- unpacking

def place(data: bytes, dest: Path, packed_mtime: int, rec: dict, arc: str, secret: bool) -> str:
    """Never over a newer file: a newer one is kept and the packed one goes beside it as <name>.from-bundle; an older
    different one is kept as <name>.before-bundle."""
    sha = hashlib.sha256(data).hexdigest()
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.is_file():
        if mb.sha256_file(dest) == sha:
            rec[arc] = {'dest': mb.posix(dest), 'sha_after': sha}
            return 'same'
        if dest.stat().st_mtime > packed_mtime:
            side = dest.with_name(dest.name + '.from-bundle')
            side.write_bytes(data)
            rec[arc] = {'dest': mb.posix(side), 'sha_after': sha}
            return 'kept-newer'
        shutil.copy2(dest, dest.with_name(dest.name + '.before-bundle'))
        how = 'replaced'
    else:
        how = 'written'
    dest.write_bytes(data)
    if packed_mtime:
        os.utime(dest, (packed_mtime, packed_mtime))
    rec[arc] = {'dest': mb.posix(dest), 'sha_after': sha}
    return how


def place_stream(zf: zipfile.ZipFile, arc: str, expect_sha: str, dest: Path, packed_mtime: int, rec: dict):
    """place() for a file of any size: streamed from the zip next to its place with its checksum checked on the way, so a
    file of gigabytes never sits in memory. Same rules: never over a newer file. None: damaged in the zip, not placed."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + '.bundle-part')
    h = hashlib.sha256()
    try:
        with zf.open(arc) as fin, open(tmp, 'wb') as fout:
            for chunk in iter(lambda: fin.read(1 << 20), b''):
                h.update(chunk)
                fout.write(chunk)
    except (zipfile.BadZipFile, OSError, EOFError):
        tmp.unlink(missing_ok=True)
        return None
    sha = h.hexdigest()
    if sha != expect_sha:
        tmp.unlink(missing_ok=True)
        return None
    if dest.is_file():
        if mb.sha256_file(dest) == sha:
            tmp.unlink()
            rec[arc] = {'dest': mb.posix(dest), 'sha_after': sha}
            return 'same'
        if dest.stat().st_mtime > packed_mtime:
            side = dest.with_name(dest.name + '.from-bundle')
            os.replace(tmp, side)
            rec[arc] = {'dest': mb.posix(side), 'sha_after': sha}
            return 'kept-newer'
        shutil.copy2(dest, dest.with_name(dest.name + '.before-bundle'))
        how = 'replaced'
    else:
        how = 'written'
    os.replace(tmp, dest)
    if packed_mtime:
        os.utime(dest, (packed_mtime, packed_mtime))
    rec[arc] = {'dest': mb.posix(dest), 'sha_after': sha}
    return how


HOW_WORDS = {'written': 'placed', 'replaced': 'placed over an older different file (that one kept as .before-bundle)',
             'kept-newer': "kept because this PC's file was newer (the packed one is beside it as .from-bundle)",
             'same': 'already the same'}


def entry_of(arc: str, targets: list) -> str:
    """The packed entry (its "to" in MANIFEST.json) a file came from: the longest one that holds it."""
    for t in targets:
        if arc == t or arc.startswith(t.rstrip('/') + '/'):
            return t
    return 'other packed files (' + arc.split('/')[0] + ')'


def entry_dest(to: str, paths: dict) -> str:
    d = mb.dest_for(to, paths)
    if d is None:
        x = mb.dest_for(to.rstrip('/') + '/x', paths)
        d = x.parent if x is not None else None
    return mb.posix(d) if d is not None else to


def unpack(zf: zipfile.ZipFile, man: dict, paths: dict, files_log=None, totals: dict = None) -> tuple[dict, list]:
    """Place every packed file. Prints one line per packed entry (how many placed, kept because this PC's was newer,
    placed over an older different one, already the same), a line per key file (name and size) and per hidden test set
    (folder, count, bytes). files_log (an open text file) gets one line per file; never a name inside a hidden test set."""
    rec, problems = {}, []
    counts = {'written': 0, 'replaced': 0, 'same': 0, 'kept-newer': 0}
    targets = sorted({e['to'] for e in man.get('entries', []) if e.get('to')}, key=len, reverse=True)
    per_entry = {}
    hidden_sets = {}
    old_home = (man.get('source') or {}).get('claude_home', '')
    new_home = mb.posix(paths['home'])
    for f in man['files']:
        arc = f['path']
        dest = mb.dest_for(arc, paths)
        if dest is None:
            continue
        if dest.name.lower() in mb.RULES_NAMES and arc != GLOBAL_RULES:
            problems.append(f'{arc}: a rules file a chat would load; not placed')
            continue
        is_claude = arc.startswith('claude-home/')
        secret = arc.startswith('keys/')
        if arc == GLOBAL_RULES or (is_claude and dest.suffix.lower() in INSTALL_REWRITE):
            data = zf.read(arc)          # small text files that may be rewritten: read whole
            if hashlib.sha256(data).hexdigest() != f['sha256']:
                problems.append(f'{arc}: damaged in the zip (checksum differs); not placed')
                continue
            if arc == GLOBAL_RULES:
                how = install_global_rules(global_rules_bytes(zf, paths), Path(paths['home']), rec)
            else:
                if old_home and old_home != new_home:
                    text = data.decode('utf-8', errors='surrogateescape')
                    if text.count(old_home):
                        data = text.replace(old_home, new_home).encode('utf-8', errors='surrogateescape')
                how = place(data, dest, int(f.get('mtime') or 0), rec, arc, secret)
        else:
            how = place_stream(zf, arc, f['sha256'], dest, int(f.get('mtime') or 0), rec)
            if how is None:
                problems.append(f'{arc}: damaged in the zip (checksum differs); not placed')
                continue
        counts[how] += 1
        hidden = mb.hidden_folder(arc) if secret else None
        ent = per_entry.setdefault(entry_of(arc, targets), {'written': 0, 'replaced': 0, 'same': 0, 'kept-newer': 0,
                                                             'secret': True})
        ent[how] += 1
        ent['secret'] = ent['secret'] and secret
        if hidden:                      # a hidden test set: one line for its folder at the end, never a name inside it
            h = hidden_sets.setdefault(hidden, [0, 0, 0])
            h[0] += 1
            h[1] += int(f['size'])
            h[2] += how == 'kept-newer'
            continue
        if files_log is not None:
            placed_at = rec.get(arc, {}).get('dest') or mb.posix(dest)
            files_log.write(f'{HOW_WORDS[how]}\t{arc}\t{placed_at}\n')
        if secret:
            print(f'key file placed: {dest.name} ({f["size"]} bytes) in {mb.posix(dest.parent)}'
                  + (' (a newer one was there; the packed one is beside it)' if how == 'kept-newer' else ''))
    for to, c in per_entry.items():
        if c['secret']:                 # key files and hidden test sets have their own lines
            continue
        n = c['written'] + c['replaced'] + c['same'] + c['kept-newer']
        print(f'{to} -> {entry_dest(to, paths)}: {n} files: {c["written"]} placed, {c["kept-newer"]} kept because this '
              f"PC's file was newer, {c['replaced']} placed over an older different file, {c['same']} already the same")
    for folder, (n, b, newer) in hidden_sets.items():
        dest = mb.dest_for(folder + '/x', paths).parent
        line = (f'hidden test set placed: {mb.posix(dest)} ({n} files, {b} bytes; never open it)'
                + (f' ({newer} newer files were there; the packed ones are beside them)' if newer else ''))
        print(line)
        if files_log is not None:
            files_log.write(line + '\n')
    print(f'Placed {counts["written"] + counts["replaced"]} files ({counts["replaced"]} of them over an older different '
          f'file), {counts["same"]} were already the same, {counts["kept-newer"]} newer files kept.')
    if totals is not None:
        for k, v in counts.items():
            totals[k] = totals.get(k, 0) + v
    return rec, problems


def install_settings_hooks(zf, man: dict, home: Path, app: Path = None):
    """Merge the command guard's hook (from the zip), the delete guard's hook, and the lookup guard's and the
    helper-brief guard's hooks (both from the app repo) into Claude's settings.json. Hooks already there are kept; one
    already there is pointed at this PC instead of added twice."""
    blobs = []
    if zf is not None and 'claude-home/settings.hooks.json' in set(zf.namelist()):
        blob = json.loads(zf.read('claude-home/settings.hooks.json').decode('utf-8'))
        old_home = ((man or {}).get('source') or {}).get('claude_home', '')
        text = json.dumps(blob)
        if old_home:
            text = text.replace(old_home, mb.posix(home))
        blobs.append(json.loads(text))
    if app is not None:
        dg = delete_guard_blob(app)
        if dg is None:
            print('The delete guard was not wired: its settings entry is not in the app repo.')
        else:
            blobs.append(dg)
        la = lookup_agent_blob(app)
        if la is None:
            print('The lookup guard and the helper-brief guard were not wired: their settings entry is not in the app repo.')
        else:
            blobs.append(la)
    if not blobs:
        return []
    target = home / 'settings.json'
    home.mkdir(parents=True, exist_ok=True)
    cur = {}
    if target.is_file():
        try:
            cur = json.loads(target.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            print('Claude settings could not be read: left as they are; the hook lines were not added.')
            return []
        if not isinstance(cur, dict):
            return []
    changes = []
    for b in blobs:
        changes += merge_hooks(cur, b)
        env = cur.setdefault('env', {}) if b.get('env') else None
        for k, v in (b.get('env') or {}).items():
            if k not in env:
                env[k] = v
                changes.append(f'env {k} added')
    if not changes:
        print('Claude settings already hold every guard\'s hook: nothing changed.')
        return []
    backup = target.with_name('settings.json.before-bundle')
    if target.is_file() and not backup.exists():
        shutil.copy2(target, backup)
    target.write_text(json.dumps(cur, indent=2) + '\n', encoding='utf-8', newline='\n')
    for c in changes:
        print(f'Claude settings: {c}')
    return changes


SERVER_ENV = ('SHIRU_GUARDS_INDEX_CHECKOUT', 'ARI_HOME')   # the guard and the rented-machine tool read these (else D:/Projekty)
# The app repo and the guard checks folder, for the tools that every check depends on (coord-app-batch.sh, cdp.mjs,
# new-worktree.ps1, the server's compose test): they read these first, so one broken old folder name does not stop them.
APP_ENV = (('SHIRU_APP_REPO', 'app', 'the app repo'), ('SHIRU_GUARDS_DIR', 'guards', 'the guard checks folder'))


def install_settings_env(home: Path, paths: dict) -> list:
    """Write the server repo's place for the guard that compares the app with the server (SHIRU_GUARDS_INDEX_CHECKOUT)
    and the rented-machine tool (ARI_HOME), and the app repo's and the guard folder's (SHIRU_APP_REPO, SHIRU_GUARDS_DIR,
    when paths has them) into the env block of Claude's settings.json, so every chat on this PC has them. Merged: every
    other key is kept; a variable already set to another folder is kept and named."""
    target = Path(home) / 'settings.json'
    cur = {}
    if target.is_file():
        try:
            cur = json.loads(target.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            print('Claude settings could not be read: the server repo\'s place was not written into them.')
            return []
        if not isinstance(cur, dict):
            print('Claude settings are not a settings object: the server repo\'s place was not written into them.')
            return []
    env = cur.get('env')
    if env is None:
        env = cur['env'] = {}
    if not isinstance(env, dict):
        print('The env part of Claude settings is not a list of names and values: the server repo\'s place was not written.')
        return []
    wanted = [(name, mb.posix(paths['server']), 'the server repo') for name in SERVER_ENV]
    for name, key, what in APP_ENV:
        if paths.get(key):
            wanted.append((name, mb.posix(paths[key]), what))
    changes = []
    for name, want, what in wanted:
        have = env.get(name)
        if have is None:
            env[name] = want
            changes.append(f'env {name} = {want} added')
        elif os.path.normcase(os.path.normpath(str(have))) != os.path.normcase(os.path.normpath(want)):
            print(f'Claude settings: {name} is already set to {have}, not to {what} {want}; left as it is '
                  '(the preflight says whether it finds it)')
    if not changes:
        return []
    Path(home).mkdir(parents=True, exist_ok=True)
    backup = target.with_name('settings.json.before-bundle')
    if target.is_file() and not backup.exists():
        shutil.copy2(target, backup)
    target.write_text(json.dumps(cur, indent=2) + '\n', encoding='utf-8', newline='\n')
    for c in changes:
        print(f'Claude settings: {c}')
    return changes


# ---------------------------------------------------------------- the server login (owner 13 Nov 2026: "yes")
SSH_ARC = 'keys/ssh/'
SSH_KEYS = ('id_ed25519_lycoris', 'id_ed25519_lycoris.pub')
SSH_CONFIG_ARC = SSH_ARC + 'config.lycoris-new'
SSH_KNOWN_ARC = SSH_ARC + 'known_hosts.lycoris-new'
SSH_HOST = 'lycoris-new'


def user_home(arg=None) -> Path:
    """The user's own folder (its .ssh holds the server login): --user-home, else SHIRU_USER_HOME, else this user's."""
    return Path(arg or os.environ.get('SHIRU_USER_HOME') or Path.home())


def has_host_block(text: str, host: str = SSH_HOST) -> bool:
    """A "Host" line that names host (alone or among other names)."""
    return re.search(r'(?im)^[ \t]*Host[ \t]+(?:[^\r\n]*[ \t])?%s(?:[ \t\r]|$)' % re.escape(host), text or '') is not None


def install_ssh_login(zf: zipfile.ZipFile, home: Path) -> tuple[bool, list]:
    """The server login from the first zip's keys/ssh/ into <home>/.ssh: the two key files (never over a different file
    of that name: the packed one then goes beside it as <name>.from-bundle), the host block appended to .ssh/config only
    when no block named lycoris-new is there (a backup copy first; every byte already there kept), and the known-hosts
    lines that are not there yet appended. A key is named with its size only; its content is never printed.
    -> (ok, lines). Nothing to do (no keys/ssh/ in the zip) -> (True, [])."""
    names = set(zf.namelist())
    if not any(n.startswith(SSH_ARC) for n in names):
        return True, []
    ssh = Path(home) / '.ssh'
    ssh.mkdir(parents=True, exist_ok=True)
    lines, ok = [], True
    for key in SSH_KEYS:
        arc = SSH_ARC + key
        if arc not in names:
            lines.append(f'The server login: {key} is not in the zip')
            ok = False
            continue
        data = zf.read(arc)
        dest = ssh / key
        if dest.is_file():
            if dest.read_bytes() == data:
                lines.append(f'The server login: {key} ({len(data)} bytes) already the same in {mb.posix(ssh)}')
                continue
            side = dest.with_name(key + '.from-bundle')
            side.write_bytes(data)
            lines.append(f'The server login: a different {key} is already in {mb.posix(ssh)} and is kept; the packed one '
                         f'({len(data)} bytes) is beside it as {side.name}. The host block names {key}, so the login uses '
                         'the file that is there: swap them by hand if that one is not the server\'s key.')
            continue
        dest.write_bytes(data)
        lines.append(f'The server login: {key} placed in {mb.posix(ssh)} ({len(data)} bytes)')
    cfg = ssh / 'config'
    if SSH_CONFIG_ARC in names:
        block = zf.read(SSH_CONFIG_ARC)
        have = cfg.read_bytes() if cfg.is_file() else b''
        if has_host_block(have.decode('utf-8', errors='replace')):
            lines.append(f'The server login: {mb.posix(cfg)} already has a block for {SSH_HOST}; left as it is')
        else:
            if cfg.is_file():
                backup = cfg.with_name('config.before-bundle')
                if backup.exists():
                    backup = cfg.with_name(f'config.before-bundle-{datetime.datetime.now():%Y%m%d-%H%M%S}')
                shutil.copy2(cfg, backup)
                lines.append(f'The server login: {mb.posix(cfg)} copied to {backup.name} first')
            nl = b'\r\n' if b'\r\n' in have else b'\n'
            add = (b'' if not have or have.endswith(b'\n') else nl) + (nl if have else b'') + block
            if not add.endswith(b'\n'):
                add += nl
            with open(cfg, 'ab') as f:
                f.write(add)
            lines.append(f'The server login: the host block {SSH_HOST} added at the end of {mb.posix(cfg)}')
    else:
        lines.append('The server login: the host block is not in the zip')
        ok = False
    kh = ssh / 'known_hosts'
    if SSH_KNOWN_ARC in names:
        have = kh.read_bytes() if kh.is_file() else b''
        present = {l.strip() for l in have.decode('utf-8', errors='replace').splitlines()}
        new = [l.strip() for l in zf.read(SSH_KNOWN_ARC).decode('utf-8', errors='replace').splitlines()
               if l.strip() and l.strip() not in present]
        new = list(dict.fromkeys(new))
        if new:
            nl = '\r\n' if b'\r\n' in have else '\n'
            text = ('' if not have or have.endswith(b'\n') else nl) + nl.join(new) + nl
            with open(kh, 'ab') as f:
                f.write(text.encode('utf-8'))
        lines.append(f'The server login: {len(new)} known-hosts lines added to {mb.posix(kh)}'
                     + ('' if new else ' (all were there)'))
    return ok, lines


def restore_guards(zf: zipfile.ZipFile, guards: Path):
    if guards.exists() or 'guards-history/guards.bundle' not in zf.namelist():
        return
    tmp = Path(tempfile.mkdtemp(prefix='guards-'))
    b = tmp / 'guards.bundle'
    b.write_bytes(zf.read('guards-history/guards.bundle'))
    code, out = run(['git', 'clone', str(b), str(guards)])
    print('Guard checks folder made from its packed history.' if code == 0 else
          'The guard folder\'s history could not be unpacked; its files are placed without history.')
    if code == 0:
        run(['git', '-C', str(guards), 'remote', 'remove', 'origin'])
    shutil.rmtree(tmp, ignore_errors=True)


def make_venv(server: Path):
    venv = server / '.local' / 'daytona' / 'venv'
    py = venv / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    req = server / 'tools' / 'daytona' / 'requirements.txt'
    if py.is_file():
        print('The rented-machine tool\'s Python is already there.')
        return True
    if not req.is_file():
        print('The rented-machine tool\'s package list (tools/daytona/requirements.txt) is missing: its Python not made.')
        return False
    print('Making the rented-machine tool\'s Python (a few minutes) ...')
    code, out = run([sys.executable, '-m', 'venv', str(venv)])
    if code == 0:
        code, out = run([str(py), '-m', 'pip', 'install', '-q', '-r', str(req)])
    print('The rented-machine tool\'s Python: made.' if code == 0 else
          f'The rented-machine tool\'s Python could not be made: {(out.splitlines() or [""])[-1]}')
    return code == 0


def install_packages(paths: dict) -> bool:
    ok = True
    for repo, cmd in ((paths['app'], ['pnpm', 'install', '--frozen-lockfile']), (paths['server'], ['npm', 'ci'])):
        if not Path(repo, 'package.json').is_file():
            continue
        if Path(repo, 'node_modules').is_dir():
            print(f'Packages of {Path(repo).name}: already installed.')
            continue
        exe = which(cmd[0])
        print(f'Installing the packages of {Path(repo).name} ({" ".join(cmd)}) ...')
        code, out = run([exe or cmd[0], *cmd[1:]], cwd=str(repo), timeout=3600)
        print(f'Packages of {Path(repo).name}: ' + ('installed' if code == 0 else f'failed ({(out.splitlines() or [""])[-1]})'))
        ok = ok and code == 0
    return ok


def electron_exe(app) -> Path:
    """The program a look starts (the app's pinned Electron), or None when its package has not fetched it. The package says
    where its program is in path.txt; .local/scripts/cdp.mjs reads the same two files."""
    pkg = Path(app, 'electron', 'node_modules', 'electron')
    try:
        exe = pkg / 'dist' / (pkg / 'path.txt').read_text(encoding='utf-8').strip()
    except OSError:
        return None
    return exe if exe.is_file() else None


def ensure_electron(paths: dict) -> bool:
    """The package install does not always fetch Electron's program: on 13 Nov a set-up from the zips installed every package
    and the program was absent (pnpm took the package from its store without running its install script), so no look could
    start. Run the package's own install script when the program is missing. It downloads the program (about 360 MB)."""
    app = paths['app']
    if electron_exe(app):
        print('The app\'s Electron program: present.')
        return True
    script = Path(app, 'electron', 'node_modules', 'electron', 'install.js')
    if not script.is_file():
        print('The app\'s Electron program: its package is not installed (install the app\'s packages first).')
        return False
    print('The app\'s Electron program is missing: fetching it with the package\'s own install script ...')
    code, out = run(['node', str(script)], cwd=str(script.parent), timeout=1800)
    ok = code == 0 and electron_exe(app) is not None
    print('The app\'s Electron program: ' + ('fetched' if ok else f'NOT fetched ({(out.splitlines() or [""])[-1]})'))
    return ok


def write_old_root_config(app: Path, plan: dict):
    """Record in config.local.json how the old folder name is kept (old_root_mode; old_root_drive_base when a folder got
    the drive letter), so `setup_pc.py --schedule` alone writes the wrappers' drive line too."""
    cfg_path = Path(app).joinpath(*AUTOPILOT_REL, 'config.local.json')
    cur = {}
    if cfg_path.is_file():
        try:
            cur = json.loads(cfg_path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            cur = {}
    cur['old_root_mode'] = plan['mode']
    cur['old_root_drive_base'] = mb.posix(plan['drive_base']) if plan.get('drive_base') else None
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    cfg_path.write_text(json.dumps(cur, indent=2) + '\n', encoding='utf-8', newline='\n')


# The job queue's settings (boxq.py train_args): the replay's and the comparison's recorded inputs under the server repo
# (handbook 04, job e) and the first matcher place's previous full-check side (the live matcher version 638ff2cf).
BOXQ_DATA = {'boxq_replay_pairs': 'data/rebuild/rebuild-1109/pairs.txt',
             'boxq_replay_frozen': 'data/rebuild/rebuild-1109/frozen',
             'boxq_parity_pack': 'data/parity27',
             'boxq_parity_frozen': 'data/pack-frozen/inputs-r9'}
BOXQ_FIRST_PREV_SIDE = 's638ff2cf'


def boxq_settings(server: Path, cur: dict = None, runner=None) -> tuple[dict, list]:
    """The job queue's settings for config.local.json, and one plain line for each. boxq_tools_commit is the server
    repo's master at set-up time (written again at every set-up); the inputs' paths and the first previous side are
    written only where config.local.json has no value yet (a value set by hand is kept)."""
    cur = cur or {}
    out, lines = {}, []
    code, sha = (runner or run)(['git', '-C', str(server), 'rev-parse', '--verify', 'refs/heads/master^{commit}'])
    sha = (sha or '').strip().splitlines()[-1:] or ['']
    sha = sha[0].strip()
    if code == 0 and re.fullmatch(r'[0-9a-f]{40}', sha):
        out['boxq_tools_commit'] = sha
        lines.append(f'boxq_tools_commit: {sha[:12]} (the server repo\'s master now)')
    else:
        lines.append('boxq_tools_commit: NOT written (the server repo\'s master could not be read); suite, container '
                     'test, replay, comparison and full check jobs are refused until it is set')
    for key, rel in BOXQ_DATA.items():
        if cur.get(key):
            lines.append(f'{key}: kept as set ({cur[key]})')
            continue
        out[key] = mb.posix(Path(server) / rel)
        lines.append(f'{key}: {out[key]}')
    if cur.get('boxq_first_prev_side'):
        lines.append(f'boxq_first_prev_side: kept as set ({cur["boxq_first_prev_side"]})')
    else:
        out['boxq_first_prev_side'] = BOXQ_FIRST_PREV_SIDE
        lines.append(f'boxq_first_prev_side: {BOXQ_FIRST_PREV_SIDE}')
    return out, lines


def write_config(paths: dict, app: Path, claude: str = None, runner=None):
    cfg_path = app / 'docs' / 'foundation' / 'autopilot' / 'config.local.json'
    cur = {}
    if cfg_path.is_file():
        try:
            cur = json.loads(cfg_path.read_text(encoding='utf-8'))
        except (OSError, ValueError):
            cur = {}
    cur.update({'app_repo': mb.posix(paths['app']), 'server_repo': mb.posix(paths['server']),
                'guards_dir': mb.posix(paths['guards']), 'claude_home': mb.posix(paths['home']),
                'scratch_root': mb.posix(Path(tempfile.gettempdir()) / 'shiru-autopilot')})
    boxq, boxq_lines = boxq_settings(Path(paths['server']), cur, runner)
    cur.update(boxq)
    print('The job queue\'s settings (preflight.py says whether each is on this PC):')
    for line in boxq_lines:
        print('  ' + line)
    if claude:
        cur['restart_command'] = [claude, '--bg', '-n', 'coordinator', '--permission-mode', 'auto', '--model', WEEKEND_MODEL,
                                  RESTART_PROMPT]
        cur['restart_cwd'] = mb.posix(paths['app'])
        print(f'Restart after a usage stop: restart_command written with {claude}, on the model {WEEKEND_MODEL} (Opus 5.5, '
              'the owner\'s "Opus 5.5 runs the weekend", R387). Its shape is a proposal that no one has verified: start it '
              'once by hand before the weekend.')
    else:
        print('Restart after a usage stop: the Claude Code program was not found (not on PATH, not in '
              '%USERPROFILE%/.local/bin), so no restart_command was written: the weekend then ends at the first full usage stop.')
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    cfg_path.write_text(json.dumps(cur, indent=2) + '\n', encoding='utf-8', newline='\n')
    print(f'This PC\'s paths written to {mb.posix(cfg_path)}.')
    code, _ = run(['git', '-C', str(app), 'check-ignore', '-q', str(cfg_path)])
    if code != 0:
        print('Note: config.local.json is not in the app repo\'s ignore list yet; do not commit it.')


def install_pre_commit(paths: dict, runner=None) -> bool:
    """The app repo's pre-commit check of the foundation pages (time and state checks), installed the way the pre-push
    check is: an earlier pre-commit hook there is kept and runs first."""
    script = Path(paths['app']).joinpath(*PRE_COMMIT_SCRIPT)
    if not script.is_file():
        print('The pre-commit check was not installed: git_pre_commit.py is not in the app repo yet.')
        return False
    code, out = (runner or run)([sys.executable, str(script), 'install', '--repo', str(paths['app'])])
    print(f'Pre-commit check in {Path(paths["app"]).name}: ' + ('installed' if code == 0 else f'not installed ({out[:200]})'))
    return code == 0


def install_hooks(paths: dict):
    install_pre_commit(paths)
    gate = Path(paths['app']) / 'docs' / 'foundation' / 'autopilot' / 'tools' / 'gate.py'
    if not gate.is_file():
        print('The pre-push checks were not installed: gate.py is not in the app repo yet.')
        return
    for key in ('app', 'server'):
        code, out = run([sys.executable, str(gate), 'install-hook', '--repo', str(paths[key])])
        print(f'Pre-push check in {Path(paths[key]).name}: ' + ('installed' if code == 0 else f'not installed ({out[:200]})'))


def preflight_command(pf: Path, root: Path, home: Path, manifests: list) -> list:
    """The final check: the cloned app repo's own preflight.py (never the kit/ copy beside this file, which cannot know
    where the repos are), told the root and Claude's folder, in its after-set-up mode."""
    return ([sys.executable, str(pf), '--root', str(root), '--claude-home', str(home), '--after-setup']
            + [x for m in manifests for x in ('--manifest', str(m))])


def weekend_base_set(app: Path) -> bool:
    try:
        wl = json.loads(Path(app).joinpath(*AUTOPILOT_REL, 'weekend-list.json').read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return False
    base = wl.get('base') or {}
    return bool(base.get('app') and base.get('server'))


def closing_lines(paths: dict, a, done: list, ok: bool, pf_code, hard: dict | None, drive_needed: bool) -> list:
    """The short list the set-up ends with: what is done, what is next with the exact command for each, and what still
    needs the D:/Projekty mapping."""
    app = Path(paths['app'])
    tools = app.joinpath(*AUTOPILOT_REL, 'tools')
    py = 'python'
    out = ['', '-' * 80]
    if ok:
        out.append('Set-up finished. Nothing is missing except what the next steps below set.')
    elif pf_code not in (None, 0):
        out.append('Set-up NOT finished: the final check found real gaps (the lines marked MISSING above, named in its '
                   '"After the set-up" line). Fix them and run the set-up again (with --no-clone, and without the zips '
                   'when they were placed already).')
    else:
        out.append('Set-up NOT finished: a step above failed (its line says which). Fix it and run the set-up again.')
    out.append('Done:')
    out += [f'  - {d}' for d in done]
    out.append(f'Next, in this order (all from the app repo, {mb.posix(app)}):')
    n = 1
    # Claude starts no chat in a folder nobody has trusted yet ("Workspace not trusted"): the readiness check's real
    # background chat, and every weekend chat, need it. Accepting that prompt is the owner's own step (15 Nov clean unpack).
    out.append(f'  {n}. Open Claude once in the app folder and accept its "trust this folder" prompt, then close it '
               '(a chat cannot start in an untrusted folder); then run this set-up again with --no-clone:')
    out.append(f'       cd /d "{app}" && claude')
    if not a.schedule:
        n += 1
        out.append(f'  {n}. Make the five scheduled tasks (restart after a usage stop, the watcher, his orders page, the job queue, the trains):')
        out.append(f'       {py} "{mb.posix(tools / "setup_pc.py")}" --schedule')
    if not weekend_base_set(app):
        n += 1
        # The order matters: the push guard installed above accepts the first push of `weekend` only when it is the
        # list's starting commit, so the line is cut, its start written, and only then pushed (council round 2, seat 1 #3).
        # `weekend` is never checked out: only the train moves it. The app's main checkout goes onto weekend-state,
        # where the hourly state commits go (a state commit on `weekend` trips the watcher's landing check; council
        # round 3, seat 2).
        out.append(f'  {n}. Cut the weekend lines, put the app\'s main checkout on weekend-state, write where the lines '
                   'start, then push them:')
        out.append(f'       git -C "{mb.posix(app)}" branch weekend master')
        out.append(f'       git -C "{mb.posix(app)}" checkout -b weekend-state master')
        out.append(f'       git -C "{mb.posix(paths["server"])}" branch weekend master')
        out.append(f'     then: {py} "{mb.posix(tools / "worklist.py")}" set-base')
        out.append(f'     then: git -C "{mb.posix(app)}" push origin weekend')
        out.append(f'       git -C "{mb.posix(paths["server"])}" push origin weekend')
    if not app.joinpath(*AUTOPILOT_REL, 'decisions.lock.json').is_file():
        n += 1
        out.append(f'  {n}. Record the words of every rule on the decisions page (once):')
        out.append(f'       {py} "{mb.posix(tools / "decisions_lock.py")}" snapshot')
    n += 1
    out.append(f'  {n}. Start the coordinator on Opus 5.5 with the start page (docs/foundation/autopilot/README.md):')
    out.append(f'       cd /d "{app}" && claude --model {WEEKEND_MODEL} "Read docs/foundation/autopilot/README.md and '
               'start the weekend."')
    places = ''
    for r, c in (hard or {}).items():
        if 'Projekty' in r:
            places = f' ({c["occurrences"]} places in {c["files"]} packed files)'
    out.append(f'{OLD_ROOT} (the old folder name, kept on every PC on purpose):')
    out.append('  No longer needs it: the guard that compares the app with the server, the rented-machine tool, the '
               'coordinator\'s app checks, the look helper and the server\'s compose test (their folders are in Claude\'s '
               'settings and the scheduled tasks\' wrappers as ' + ', '.join(SERVER_ENV + tuple(n for n, _k, _w in APP_ENV))
               + ').')
    root = mb.posix(Path(paths['app']).parent)
    out.append(f'  Still needs it: the older notes and tools that name {OLD_ROOT} directly' + places
               + (f'; {OLD_ROOT} does NOT lead to your repos yet: run '
                  f'{py} "{mb.posix(tools / "setup_pc.py")}" --old-name-only --root "{root}"' if drive_needed
                  else f'; {OLD_ROOT} leads to your repos.'))
    return out


def pick_root(a):
    """(root or None, a line to print or ''). --root when given, else D:/Projekty when it can be the folder."""
    if a.root:
        return Path(a.root).resolve(), ''
    return default_root()


def old_name_only(a) -> int:
    """--old-name-only: make D:/Projekty lead to the root and rewrite the wrappers; nothing else is changed."""
    root, line = pick_root(a)
    if line:
        print(line)
    if root is None:
        return 3
    plan = explain_drive(root, None)
    if plan['mode'] == 'stop':
        print(f'Stopped: {OLD_ROOT} was not changed.')
        return 1
    ok, lines = apply_old_root(plan)
    for l in lines:
        print(l)
    app = root / mb.APP_NAME
    if app.joinpath(*AUTOPILOT_REL).is_dir():
        write_old_root_config(app, plan)
        paths = mb.resolve_paths({}, {'app': str(app), 'server': str(root / mb.SERVER_NAME),
                                      'guards': str(root / 'shiru-guards')})
        write_wrappers(task_specs(paths, drive_base=plan.get('drive_base')))
        print('The scheduled tasks\' wrapper files rewritten (their folders and the drive line).')
    return 0 if ok else 1


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='Set up this PC for the unattended run from a bundle zip.')
    ap.add_argument('--zip', help='the bundle made by make_bundle.py')
    ap.add_argument('--zip-data', help='the second zip with the recorded data (make_bundle.py --out-data), placed after --zip')
    ap.add_argument('--root', help='the folder that holds (or will hold) Shiru, anime-release-index and shiru-guards')
    ap.add_argument('--claude-home', help='Claude\'s folder (default: .claude in your user folder)')
    ap.add_argument('--check-only', action='store_true', help='list what is present and missing; change nothing')
    ap.add_argument('--map-drive', action='store_true',
                    help='kept for old command lines; changes nothing (the old folder name D:/Projekty is now made by default)')
    ap.add_argument('--no-map-drive', action='store_true',
                    help='do not make the old folder name D:/Projekty lead to the repos (hundreds of older tools then find nothing)')
    ap.add_argument('--old-name-only', action='store_true',
                    help='only make D:/Projekty lead to --root (and rewrite the scheduled tasks\' wrapper files); nothing else')
    ap.add_argument('--user-home', help='your own user folder, whose .ssh gets the server login (default: SHIRU_USER_HOME, '
                                        'else this user\'s folder)')
    ap.add_argument('--no-clone', action='store_true', help='do not clone or update the repos')
    ap.add_argument('--no-install', action='store_true', help='do not install the repos\' packages')
    ap.add_argument('--no-venv', action='store_true', help='do not make the rented-machine tool\'s Python')
    ap.add_argument('--no-preflight', action='store_true', help='do not run preflight.py at the end')
    ap.add_argument('--schedule', action='store_true',
                    help='make the five scheduled tasks: restart.py run and watcher.py once, each every 15 minutes, '
                         'and orders.py scan + page, boxq.py tick and train.py tick, each every 5 minutes')
    ap.add_argument('--with-watcher-task', action='store_true',
                    help='kept for old command lines; changes nothing (--schedule makes the watcher task by itself)')
    ap.add_argument('--unschedule', action='store_true', help='remove the five scheduled tasks of the kit')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    try:
        if (a.schedule or a.unschedule) and not a.zip and not a.check_only and not a.root:
            if not mb.IN_REPO:
                print(mb.outside_repo_text('setup_pc.py', True))
                return 3
            cfg = mb.load_config()
            paths = mb.resolve_paths(cfg)
            if a.unschedule:
                return 0 if unschedule() else 1
            return 0 if schedule(task_specs(paths, drive_base=cfg.get('old_root_drive_base'))) else 1
        if a.old_name_only:
            return old_name_only(a)
        rows, gh_ok = check_prereqs()
        print('Programs this PC needs:')
        print_prereqs(rows, gh_ok)
        missing = [r for r in rows if not r[2]]
        man, zf = None, None
        man_data, zf_data = None, None
        if a.zip:
            if not Path(a.zip).is_file():
                print(f'The zip {a.zip} is not there.')
                return 3
            zf = zipfile.ZipFile(a.zip)
            man = json.loads(zf.read('MANIFEST.json').decode('utf-8'))
        if a.zip_data:
            if not a.zip:
                print('--zip-data goes with --zip (the first zip holds the tools and the notes).')
                return 3
            if not Path(a.zip_data).is_file():
                print(f'The data zip {a.zip_data} is not there.')
                return 3
            zf_data = zipfile.ZipFile(a.zip_data)
            man_data = json.loads(zf_data.read('MANIFEST.json').decode('utf-8'))
            if man_data.get('part') != 'data':
                print(f'{a.zip_data} is not a data zip of make_bundle.py (its MANIFEST.json has no part "data").')
                return 3
            if man_data.get('made_at') != man.get('made_at'):
                print(f'Note: the data zip was made at {man_data.get("made_at")}, the first zip at {man.get("made_at")}: '
                      'they are from two different packing runs.')
        if man and man.get('data_zip') and not a.zip_data:
            dz = man['data_zip']
            print(f'Note: this zip was made together with a data zip ({dz["name"]}, {dz["files"]} files, '
                  f'{mb.human(dz["bytes"])}) that was not given: the work that reads recorded data cannot run until it is '
                  'placed (run again with --zip-data <that zip>).')
        root, root_line = pick_root(a)
        if root_line:
            print(root_line)
        if a.check_only:
            if root:
                paths = mb.resolve_paths({}, {'app': str(root / mb.APP_NAME), 'server': str(root / mb.SERVER_NAME),
                                              'guards': str(root / 'shiru-guards'), 'home': a.claude_home})
                print()
                print('A real run would:')
                for key, url in (('app', mb.APP_URL), ('server', (man or {}).get('source', {}).get('server_remote', ''))):
                    p = paths[key]
                    print(f'  {"update" if p.exists() else "clone"} {Path(p).name} at {mb.posix(p)}' + (f' from {url}' if url else ''))
                if man:
                    n = len(man['files'])
                    keys = [f for f in man['files'] if f['path'].startswith('keys/')]
                    print(f'  place {n} packed files ({len(keys)} of them key files), never over a newer file')
                if man_data:
                    nb = sum(f['size'] for f in man_data['files'])
                    print(f'  place {len(man_data["files"])} files of recorded data from the data zip ({mb.human(nb)}; '
                          'about as much free disk is needed again beside the zip)')
                print(f'  write {mb.posix(paths["app"] / "docs/foundation/autopilot/config.local.json")}')
                plan = explain_drive(root, (man or {}).get('hardcoded_paths'))
                if plan['mode'] == 'stop':
                    print(f'  A real run would stop here, before changing anything (or go on without it with --no-map-drive).')
                print()
                print_schedule(task_specs(paths, drive_base=plan.get('drive_base')))
            print()
            print('Nothing was changed (--check-only).')
            return 0 if not missing and gh_ok else 1
        if not root:
            print('A real run needs a folder for the repos (--root; and --zip the first time; or use --check-only).')
            return 3
        hard_missing = [r for r in missing if r[1] in NEEDED_TO_START]
        if hard_missing or (which('gh') and not gh_ok):
            print('Stopped before changing anything: install the programs marked MISSING above, sign in to GitHub, then run again.')
            return 1
        home = Path(a.claude_home) if a.claude_home else Path.home() / '.claude'
        paths = mb.resolve_paths({}, {'app': str(root / mb.APP_NAME), 'server': str(root / mb.SERVER_NAME),
                                      'guards': str(root / 'shiru-guards'), 'home': str(home)})
        # the old folder name first, before anything is changed: a D:/Projekty that holds something else stops the set-up
        plan = {'mode': 'off', 'steps': [], 'why': '', 'drive_base': None}
        if not a.no_map_drive:
            plan = plan_old_root(root)
            if plan['mode'] == 'stop':
                explain_drive(root, None, plan)
                print(f'Stopped before changing anything: {OLD_ROOT} was found as described above and is never changed.')
                return 1
        root.mkdir(parents=True, exist_ok=True)
        ok = True
        done = []
        mapped_now = plan['mode'] in ('itself', 'already')
        if plan['mode'] == 'itself':
            print(f'{OLD_ROOT}: your folder is {OLD_ROOT} itself; nothing to link.')
        elif plan['mode'] == 'already':
            print(f'{OLD_ROOT}: already leads to your folder.')
        elif plan['steps']:
            print(f'{OLD_ROOT}: ' + plan['why'])
            linked, lines = apply_old_root(plan)
            for l in lines:
                print(l)
            ok &= linked
            mapped_now = linked
        else:
            print(f'{OLD_ROOT}: not made (--no-map-drive); hundreds of older tools that name it will find nothing.')
        if plan['mode'] != 'off':
            done.append(f'the old folder name {OLD_ROOT}: ' + ('leads to your repos' if mapped_now else 'NOT made'))
        source = (man or {}).get('source') or {}
        if not a.no_clone:
            ok &= clone_or_update(mb.APP_NAME, source.get('app_remote') or mb.APP_URL, paths['app'])
            srv_url = source.get('server_remote', '')
            if srv_url:
                ok &= clone_or_update(mb.SERVER_NAME, srv_url, paths['server'])
            else:
                print('The ' + ('bundle does' if man else 'run without a zip does') + ' not name the server repo\'s address: '
                      'clone it by hand into ' + mb.posix(paths['server']))
                ok = False
        done.append(f'the repos: {mb.posix(paths["app"])} and {mb.posix(paths["server"])}'
                    + (' (left as they were: --no-clone)' if a.no_clone else ' (cloned or brought up to date)'))
        state = paths['app'].joinpath(*AUTOPILOT_REL, 'state')
        state.mkdir(parents=True, exist_ok=True)
        files_log_path = None
        if zf is not None:
            restore_guards(zf, paths['guards'])
            files_log_path = state / f'setup-placed-files-{datetime.datetime.now():%Y%m%d-%H%M%S}.txt'
            totals = {}
            with open(files_log_path, 'w', encoding='utf-8', newline='\n') as files_log:
                files_log.write('# one line per placed file: what happened, the packed path, where it is now '
                                '(a hidden test set only as its folder)\n')
                print('Placing the files of the first zip, one line per packed folder ...')
                rec, problems = unpack(zf, man, paths, files_log, totals)
                if zf_data is not None:
                    print('Placing the recorded data from the data zip, one line per packed folder ...')
                    sys.stdout.flush()
                    rec_data, problems_data = unpack(zf_data, man_data, paths, files_log, totals)
                    rec.update(rec_data)
                    problems += problems_data
            for p in problems:
                print(p)
            ok &= not problems
            done.append(f'packed files: {totals.get("written", 0) + totals.get("replaced", 0)} placed, '
                        f'{totals.get("kept-newer", 0)} kept because this PC\'s file was newer, '
                        f'{totals.get("replaced", 0)} placed over an older different file, {totals.get("same", 0)} already '
                        f'the same; the line of every file is in {mb.posix(files_log_path)}')
            (state / 'bundle-MANIFEST.json').write_bytes(zf.read('MANIFEST.json'))
            if zf_data is not None:
                (state / 'bundle-data-MANIFEST.json').write_bytes(zf_data.read('MANIFEST.json'))
            (state / 'setup-record.json').write_text(json.dumps({'zip': mb.posix(Path(a.zip).resolve()),
                                                                 'zip_data': mb.posix(Path(a.zip_data).resolve()) if a.zip_data else None,
                                                                 'installed': rec},
                                                                indent=1) + '\n', encoding='utf-8', newline='\n')
        else:
            print('No zip given: no file is placed. The files an earlier run placed are checked against the lists it left '
                  f'in {mb.posix(state)}.')
            done.append('packed files: none placed in this run (no zip given); the earlier run\'s lists are checked')
        # the lists of the zips placed by this run or an earlier one, for the preflight's file check
        manifests = [m for m in (state / 'bundle-MANIFEST.json', state / 'bundle-data-MANIFEST.json') if m.is_file()]
        if man is None and manifests:
            try:
                man_hard = json.loads(manifests[0].read_text(encoding='utf-8')).get('hardcoded_paths')
            except (OSError, ValueError):
                man_hard = None
        else:
            man_hard = (man or {}).get('hardcoded_paths')
        install_settings_hooks(zf, man, paths['home'], paths['app'])
        install_settings_env(paths['home'], paths)
        done.append(f'Claude\'s settings ({mb.posix(Path(paths["home"]) / "settings.json")}): the guards\' hooks, and the '
                    f'folders as {", ".join(SERVER_ENV + tuple(n for n, _k, _w in APP_ENV))}')
        if zf is not None:
            uh = user_home(a.user_home)
            login_ok, login_lines = install_ssh_login(zf, uh)
            for l in login_lines:
                print(l)
            ok &= login_ok
            if login_lines:
                done.append(f'the server login in {mb.posix(uh / ".ssh")}' + ('' if login_ok else ' (with a gap: see its lines)'))
        if not a.no_venv:
            made = make_venv(paths['server'])
            ok &= made
            if made:
                done.append('the rented-machine tool\'s Python')
        if not a.no_install:
            installed = install_packages(paths)
            ok &= installed
            if installed:
                done.append('the packages of both repos')
            got = ensure_electron(paths)
            ok &= got
            if got:
                done.append('the app\'s Electron program (every look starts it)')
        claude = find_claude()
        write_config(paths, paths['app'], claude)
        done.append(f'this PC\'s paths in {mb.posix(paths["app"].joinpath(*AUTOPILOT_REL, "config.local.json"))}'
                    + ('' if claude else ' (no restart command: the Claude Code program was not found)'))
        install_hooks(paths)
        done.append('the git checks (pre-commit in the app repo, pre-push in both)')
        if plan['mode'] != 'off':
            write_old_root_config(paths['app'], plan)
        specs = task_specs(paths, drive_base=plan.get('drive_base'))
        if a.schedule:
            ok &= schedule(specs)
            done.append('the five scheduled tasks')
        else:
            write_wrappers(specs)
            print_schedule(specs)
        explain_drive(root, man_hard, plan if plan['mode'] != 'off' else None)
        pf_code = None
        if not a.no_preflight:
            print()
            pf = paths['app'].joinpath(*AUTOPILOT_REL, 'tools', 'preflight.py')
            if not pf.is_file():
                print(f'Preflight: the app repo has no preflight.py ({mb.posix(pf)}), so the final check could not run.')
                pf_code = 1
            else:
                print(f'Preflight (the app repo\'s own, {mb.posix(pf)}):')
                sys.stdout.flush()
                pf_code = subprocess.call(preflight_command(pf, root, paths['home'], manifests))
            ok &= pf_code == 0
        for line in closing_lines(paths, a, done, ok, pf_code, man_hard, not mapped_now):
            print(line)
        return 0 if ok else 1
    except Exception as e:
        print(f'setup_pc broke: {type(e).__name__}: {e}')
        return 4


if __name__ == '__main__':
    sys.exit(main())
