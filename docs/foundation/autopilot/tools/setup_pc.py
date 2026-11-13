"""Set up a PC for the unattended run from a bundle made by make_bundle.py.

usage:
  python setup_pc.py --check-only [--zip <bundle.zip>] [--root <folder for the repos>]
  python setup_pc.py --zip <bundle.zip> [--zip-data <data.zip>] --root <folder for the repos> [--map-drive]
                     [--claude-home <folder>] [--no-clone] [--no-install] [--no-venv] [--no-preflight]

--zip-data    the second zip with the recorded data (make_bundle.py --out-data); its files are placed after the first
              zip's, streamed with their checksum checked, under the same rules. preflight checks both lists.

--check-only  lists the programs present and missing, with the command that installs each missing one, and what a real
              run would do. It changes nothing.
A real run, in this order: checks the programs (stops if Git, Python, Node or the GitHub tool or its sign-in is missing);
clones the two repos into --root, or brings them up to date when that is a plain fast-forward; puts every packed file in
its place (a newer file already there is kept, and the packed one goes beside it as <name>.from-bundle); installs the
command guard's hook lines into Claude's settings only where there are none; makes the rented-machine tool's Python;
installs the repos' packages; writes this PC's paths into docs/foundation/autopilot/config.local.json; installs the
app repo's pre-commit check of the foundation pages (tools/hooks/git_pre_commit.py) and the pre-push checks when
gate.py exists; runs preflight.py.
The global rules installed in Claude's folder are always the app repo's docs/foundation/handbook/claude-home/CLAUDE.md
(from the cloned repo, else the zip's copy), byte for byte; an older different file is kept beside it as
CLAUDE.md.before-bundle, which no chat loads. The old PC's rules, memory and notes (only in a zip made with --with-history)
go to old-pc-archive/ beside the repos, never into Claude's folder or a repo.
D:/Projekty: printed with the exact command; run only with --map-drive.
Hooks: the command guard, the delete guard, the lookup guard and the helper-brief guard are merged into Claude's
settings.json (hooks already there are kept; a second run adds nothing twice; the guards' paths are rewritten to this
PC's app repo).
The PC's scheduler: --schedule makes three tasks: every 15 minutes one runs restart.py run (the restart after a
usage stop) and one runs watcher.py once (the watching is done by a program, not by a chat that a usage stop can
end); every 5 minutes one runs orders.py scan and then orders.py page (the owner's open orders, read from the chats'
records; nothing is written into a chat). --with-watcher-task is kept for old command lines and changes nothing. Without
--schedule the exact schtasks command lines are printed. --unschedule removes exactly those tasks by name.
Both work alone too: `setup_pc.py --schedule` (paths from config.local.json).
Restart: when the Claude Code program is found, config.local.json gets a restart_command (its shape is a proposal no one
has verified; it names the model with --model claude-opus-5-5, R387) and restart_cwd.
The keys folder of the first zip (made with --with-keys: the key files, the server's two hidden test sets, the one real
episode the looks play) is placed at the same paths in the repos as on the old PC; each key file is named with its size,
a hidden test set only by its folder, file count and bytes. Nothing of them is opened; preflight checks them by size.
Exit codes: 0 fine, 1 something is missing or failed, 3 bad usage, 4 the tool itself broke.
"""
from __future__ import annotations

import argparse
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
TASK_EVERY_MIN = 15
TASK_ORDERS_EVERY_MIN = 5
WEEKEND_MODEL = 'claude-opus-5-5'           # owner 13 Nov 2026: "Opus 5.5 runs the weekend" (R387); claude --model takes a full name
RESTART_PROMPT = 'Read docs/foundation/autopilot/README.md and continue the weekend from where it stopped.'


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


def task_specs(paths: dict, with_watcher: bool = True, python: str = None) -> list:
    python = python or sys.executable
    ap = Path(paths['app']).joinpath(*AUTOPILOT_REL)
    tools, state = ap / 'tools', ap / 'state'
    specs = [{'name': TASK_RESTART, 'tool': 'restart.py', 'args': 'run', 'wrapper': state / 'task-restart.cmd',
              'log': state / 'restart-task.log'}]
    if with_watcher:
        specs.append({'name': TASK_WATCHER, 'tool': 'watcher.py', 'args': 'once', 'wrapper': state / 'task-watcher.cmd',
                      'log': state / 'watcher-task.log'})
    specs.append({'name': TASK_ORDERS, 'tool': 'orders.py', 'args': ['scan', 'page'], 'every': TASK_ORDERS_EVERY_MIN,
                  'wrapper': state / 'task-orders.cmd', 'log': state / 'orders-task.log'})
    for s in specs:
        runs = s['args'] if isinstance(s['args'], list) else [s['args']]
        s['every'] = s.get('every', TASK_EVERY_MIN)
        s['lines'] = ['@echo off', f'cd /d "{Path(paths["app"])}"'] + [
            f'"{python}" "{tools / s["tool"]}" {arg} >> "{s["log"]}" 2>&1' for arg in runs]
        s['create'] = ['schtasks', '/Create', '/TN', s['name'], '/SC', 'MINUTE', '/MO', str(s['every']),
                       '/TR', str(s['wrapper']), '/F']
    return specs


def shown(cmd: list) -> str:
    return ' '.join(f'"{c}"' if (' ' in c or not c) else c for c in cmd)


def write_wrappers(specs: list):
    for s in specs:
        Path(s['wrapper']).parent.mkdir(parents=True, exist_ok=True)
        Path(s['wrapper']).write_text('\r\n'.join(s['lines']) + '\r\n', encoding='utf-8')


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
        print(f'Scheduled task "{s["name"]}" (every {s.get("every", TASK_EVERY_MIN)} minutes, output to {mb.posix(s["log"])}): '
              + ('made' if code == 0 else f'NOT made ({(out or "no answer")[:200]})'))
        ok = ok and code == 0
    return ok


def unschedule(runner=default_runner) -> bool:
    ok = True
    for name in (TASK_RESTART, TASK_WATCHER, TASK_ORDERS):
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
        for line in s['lines'][2:]:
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


# ---------------------------------------------------------------- the D:/Projekty mapping

def drive_plan(root: Path, d_exists=None, projekty_exists=None):
    """-> (needed: bool, commands [str], explanation)"""
    root = Path(os.path.abspath(root))
    target = Path('D:/Projekty')
    if os.path.normcase(str(root)) == os.path.normcase(str(target)):
        return False, [], 'Your folder is D:/Projekty itself, so the older tools find the repos with no mapping.'
    d_exists = os.path.exists('D:\\') if d_exists is None else d_exists
    if d_exists:
        projekty_exists = os.path.exists('D:\\Projekty') if projekty_exists is None else projekty_exists
        if projekty_exists:
            return True, [], ('D:/Projekty already exists on this PC and is a different folder. The older tools would read that '
                              'one. Either move your repos there and run setup again with --root D:/Projekty, or rename that folder.')
        return True, [f'cmd /c mklink /J "D:\\Projekty" "{root}"'], (
            'This PC has a D: drive but no D:/Projekty folder. The command makes D:/Projekty a junction (a second name) for '
            'your folder; no file is copied or moved, and deleting the junction later does not touch your files.')
    if root.name.lower() == 'projekty':
        return True, [f'subst D: "{root.parent}"'], (
            'This PC has no D: drive. The command gives the folder above yours the drive letter D:, so D:/Projekty is your '
            'folder. It lasts until the PC restarts: run setup_pc.py --map-drive again after a restart.')
    link = root.parent / 'Projekty'
    return True, [f'cmd /c mklink /J "{link}" "{root}"', f'subst D: "{root.parent}"'], (
        'This PC has no D: drive. The first command makes a second name "Projekty" for your folder, the second gives the '
        'folder above it the drive letter D:, so D:/Projekty is your folder. Nothing is copied or moved. The drive letter '
        'lasts until the PC restarts: run setup_pc.py --map-drive again after a restart.')


def explain_drive(root: Path, hard_counts: dict | None):
    needed, cmds, why = drive_plan(root)
    n = ''
    if hard_counts:
        n = ' (' + '; '.join(f'{c["occurrences"]} places in {c["files"]} packed files name {r}' for r, c in hard_counts.items()) + ')'
    print()
    print('About D:/Projekty: many older tools, notes and one guard name the folder D:/Projekty directly' + n + '. On the old PC '
          'the two repos and the guard folder sit there. On this PC they only find them if D:/Projekty leads to the folder '
          'you chose. Without it: the guard that compares the app with the server cannot find the server repo, the '
          'rented-machine tool cannot find its keys (unless ARI_HOME is set to the server repo), and older notes point '
          'nowhere. ' + why)
    for c in cmds:
        print(f'  command: {c}')
    if needed and cmds:
        print('  It is run only when you add --map-drive.')
    return needed, cmds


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
    dest.write_bytes(data)
    if packed_mtime:
        os.utime(dest, (packed_mtime, packed_mtime))
    rec[arc] = {'dest': mb.posix(dest), 'sha_after': sha}
    return 'written'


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
    os.replace(tmp, dest)
    if packed_mtime:
        os.utime(dest, (packed_mtime, packed_mtime))
    rec[arc] = {'dest': mb.posix(dest), 'sha_after': sha}
    return 'written'


def unpack(zf: zipfile.ZipFile, man: dict, paths: dict) -> tuple[dict, list]:
    rec, problems = {}, []
    counts = {'written': 0, 'same': 0, 'kept-newer': 0}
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
                counts[install_global_rules(global_rules_bytes(zf, paths), Path(paths['home']), rec)] += 1
                continue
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
        if hidden:                      # a hidden test set: one line for its folder at the end, never a name inside it
            h = hidden_sets.setdefault(hidden, [0, 0, 0])
            h[0] += 1
            h[1] += int(f['size'])
            h[2] += how == 'kept-newer'
        elif secret:
            print(f'key file placed: {dest.name} ({f["size"]} bytes) in {mb.posix(dest.parent)}'
                  + (' (a newer one was there; the packed one is beside it)' if how == 'kept-newer' else ''))
        elif how == 'kept-newer':
            print(f'kept the newer {mb.posix(dest)}; the packed one is beside it as {dest.name}.from-bundle')
    for folder, (n, b, newer) in hidden_sets.items():
        dest = mb.dest_for(folder + '/x', paths).parent
        print(f'hidden test set placed: {mb.posix(dest)} ({n} files, {b} bytes; never open it)'
              + (f' ({newer} newer files were there; the packed ones are beside them)' if newer else ''))
    print(f'Placed {counts["written"]} files, {counts["same"]} were already the same, {counts["kept-newer"]} newer files kept.')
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


def write_config(paths: dict, app: Path, claude: str = None):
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


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='Set up this PC for the unattended run from a bundle zip.')
    ap.add_argument('--zip', help='the bundle made by make_bundle.py')
    ap.add_argument('--zip-data', help='the second zip with the recorded data (make_bundle.py --out-data), placed after --zip')
    ap.add_argument('--root', help='the folder that holds (or will hold) Shiru, anime-release-index and shiru-guards')
    ap.add_argument('--claude-home', help='Claude\'s folder (default: .claude in your user folder)')
    ap.add_argument('--check-only', action='store_true', help='list what is present and missing; change nothing')
    ap.add_argument('--map-drive', action='store_true', help='also run the D:/Projekty mapping command')
    ap.add_argument('--no-clone', action='store_true', help='do not clone or update the repos')
    ap.add_argument('--no-install', action='store_true', help='do not install the repos\' packages')
    ap.add_argument('--no-venv', action='store_true', help='do not make the rented-machine tool\'s Python')
    ap.add_argument('--no-preflight', action='store_true', help='do not run preflight.py at the end')
    ap.add_argument('--schedule', action='store_true',
                    help='make the three scheduled tasks: restart.py run and watcher.py once, each every 15 minutes, '
                         'and orders.py scan + page every 5 minutes')
    ap.add_argument('--with-watcher-task', action='store_true',
                    help='kept for old command lines; changes nothing (--schedule makes the watcher task by itself)')
    ap.add_argument('--unschedule', action='store_true', help='remove the three scheduled tasks of the kit')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    try:
        if (a.schedule or a.unschedule) and not a.zip and not a.check_only:
            paths = mb.resolve_paths(mb.load_config())
            if a.unschedule:
                return 0 if unschedule() else 1
            return 0 if schedule(task_specs(paths)) else 1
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
        root = Path(a.root).resolve() if a.root else None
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
                explain_drive(root, (man or {}).get('hardcoded_paths'))
                print()
                print_schedule(task_specs(paths))
            print()
            print('Nothing was changed (--check-only).')
            return 0 if not missing and gh_ok else 1
        if not a.zip or not root:
            print('A real run needs --zip and --root (or use --check-only).')
            return 3
        hard_missing = [r for r in missing if r[1] in NEEDED_TO_START]
        if hard_missing or (which('gh') and not gh_ok):
            print('Stopped before changing anything: install the programs marked MISSING above, sign in to GitHub, then run again.')
            return 1
        home = Path(a.claude_home) if a.claude_home else Path.home() / '.claude'
        paths = mb.resolve_paths({}, {'app': str(root / mb.APP_NAME), 'server': str(root / mb.SERVER_NAME),
                                      'guards': str(root / 'shiru-guards'), 'home': str(home)})
        root.mkdir(parents=True, exist_ok=True)
        ok = True
        if not a.no_clone:
            ok &= clone_or_update(mb.APP_NAME, (man.get('source') or {}).get('app_remote') or mb.APP_URL, paths['app'])
            srv_url = (man.get('source') or {}).get('server_remote', '')
            if srv_url:
                ok &= clone_or_update(mb.SERVER_NAME, srv_url, paths['server'])
            else:
                print('The bundle does not name the server repo\'s address: clone it by hand into ' + mb.posix(paths['server']))
                ok = False
        restore_guards(zf, paths['guards'])
        rec, problems = unpack(zf, man, paths)
        if zf_data is not None:
            print('Placing the recorded data from the data zip ...')
            sys.stdout.flush()
            rec_data, problems_data = unpack(zf_data, man_data, paths)
            rec.update(rec_data)
            problems += problems_data
        for p in problems:
            print(p)
        ok &= not problems
        install_settings_hooks(zf, man, paths['home'], paths['app'])
        state = paths['app'] / 'docs' / 'foundation' / 'autopilot' / 'state'
        state.mkdir(parents=True, exist_ok=True)
        (state / 'bundle-MANIFEST.json').write_bytes(zf.read('MANIFEST.json'))
        manifests = [state / 'bundle-MANIFEST.json']
        if zf_data is not None:
            (state / 'bundle-data-MANIFEST.json').write_bytes(zf_data.read('MANIFEST.json'))
            manifests.append(state / 'bundle-data-MANIFEST.json')
        (state / 'setup-record.json').write_text(json.dumps({'zip': mb.posix(Path(a.zip).resolve()),
                                                             'zip_data': mb.posix(Path(a.zip_data).resolve()) if a.zip_data else None,
                                                             'installed': rec},
                                                            indent=1) + '\n', encoding='utf-8', newline='\n')
        if not a.no_venv:
            ok &= make_venv(paths['server'])
        if not a.no_install:
            ok &= install_packages(paths)
        write_config(paths, paths['app'], find_claude())
        install_hooks(paths)
        specs = task_specs(paths)
        if a.schedule:
            ok &= schedule(specs)
        else:
            write_wrappers(specs)
            print_schedule(specs)
        needed, cmds = explain_drive(root, man.get('hardcoded_paths'))
        if a.map_drive and cmds:
            for c in cmds:
                line = c[len('cmd /c '):] if c.startswith('cmd /c ') else c
                r = subprocess.run(line, shell=True, capture_output=True, text=True, errors='replace')   # cmd.exe reads it as printed
                print(f'  ran: {c} -> ' + ('done' if r.returncode == 0 else f'failed ({(r.stdout + r.stderr).strip()[:200]})'))
                ok &= r.returncode == 0
        if not a.no_preflight:
            print()
            print('Preflight:')
            sys.stdout.flush()
            code = subprocess.call([sys.executable, str(Path(__file__).with_name('preflight.py'))]
                                   + [x for m in manifests for x in ('--manifest', str(m))])
            ok &= code == 0
        return 0 if ok else 1
    except Exception as e:
        print(f'setup_pc broke: {type(e).__name__}: {e}')
        return 4


if __name__ == '__main__':
    sys.exit(main())
