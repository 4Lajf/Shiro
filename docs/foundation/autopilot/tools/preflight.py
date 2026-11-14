"""Say, for each thing the unattended run needs, whether this PC has it; then which kinds of work can run.

usage:
  python preflight.py [--config <file>] [--list <weekend-list.json>] [--manifest <MANIFEST.json>] [--quick]
                      [--root <folder for the repos>] [--claude-home <folder>] [--after-setup]

  --manifest     also check every file a bundle placed on this PC against the bundle's list of sizes and checksums
                 (the first 20 that do not match are printed; all of them go to a file under state/ it names)
  --quick        leave out the slow parts (the foundation's own check)
  --root         the folder that holds the three repos; the app repo's config files are read from there. A copy of this
                 file outside the app repo (kit/ in the zip) refuses to run without it instead of guessing.
  --after-setup  as setup_pc.py runs it: the weekend list's starting commits are a "next step" line, every other
                 MISSING line is a gap, and the exit code says only that (0: no gap).
The server repo's place for the guard that compares the app with the server (SHIRU_GUARDS_INDEX_CHECKOUT) and for the
rented-machine tool (ARI_HOME) is met by the variable in Claude's settings, the variable in this program's environment,
or the D:/Projekty mapping; the line says which.
The old folder name: a hard line that D:/Projekty/Shiru, D:/Projekty/anime-release-index and D:/Projekty/shiru-guards are
the repos the set-up placed (same folder by real path), and a second that the five scheduled tasks' wrapper files would
see them too; missing is "not ready", with the command that fixes it (setup_pc.py --old-name-only).
The job queue's settings in config.local.json (setup_pc.py writes them): a line each, present or missing:
boxq_tools_commit (held by the server repo; needed for server work), boxq_replay_pairs, boxq_replay_frozen,
boxq_parity_pack, boxq_parity_frozen (on this PC) and boxq_first_prev_side (set) (needed for matcher work); and the free room on the
drive of the queue's results (60 GB at least, or the queue starts no job: needed for app and server work).
Each repo's weekend line on GitHub (git ls-remote, read-only): a line that it stands at the list's starting commit (or
at a landing the train logged); not there or elsewhere is missing, unreachable a note; after the set-up it is a next step.
The server login (--user-home, else SHIRU_USER_HOME, else this user's folder): the key's size and the host block in
.ssh/config, no network; server and matcher work need it.

Exit 0: everything the work list's green items need is here (with no work list: everything for app and server work).
Exit 1: something they need is missing (each missing thing has its own line). 3 bad usage, 4 the tool itself broke.
It reads no key: for a key it only looks whether the file is there and not empty. Each file of the bundle list's keys group
(the key files, the server's two hidden test sets, the look's episode) gets a line, present or missing, by size only; a
missing hidden test set gives "Matcher versions ...: cannot run: the hidden test set is missing". That line does not
change the exit code.
The live lines (readiness.py; --offline leaves them out and makes each a MISSING line): one real "claude -p" answer,
credit on each rented account (one throwaway machine started and deleted), free room against the watcher's floors, one
real background chat writing its heartbeat.
"""
from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import re
import shutil
import tempfile
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_bundle as mb  # noqa: E402
import readiness  # noqa: E402  (the live lines: Claude sign-in, rented credit, free room, a chat's heartbeat)

ATTACK_TOOLS = ['name-attack', 'store-attack', 'bringin-attack', 'bringin-types', 'round3']
MANIFEST_LINES_SHOWN = 20          # more files that do not match go to a file under state/, not onto the screen
# What the steps after the set-up set by design: after setup_pc.py these are "next step" lines, not gaps (--after-setup).
NEXT_STEP_CHECKS = {'base commits': 'set when the weekend lines are cut (worklist.py set-base)',
                    'weekend line app': 'pushed after set-base', 'weekend line server': 'pushed after set-base'}
HANDBOOK_RULES = ('docs', 'foundation', 'handbook', 'claude-home', 'CLAUDE.md')
OLD_ROOT = 'D:/Projekty'


class Check:
    def __init__(self, name: str, ok: bool, line: str, kinds: set, warn: bool = False):
        self.name, self.ok, self.line, self.kinds, self.warn = name, ok, line, kinds, warn


def run(cmd, timeout=60, cwd=None, env=None):
    """(exit code, first line of output) or (None, why it could not start)."""
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=cwd, env=env,
                           encoding='utf-8', errors='replace')
    except FileNotFoundError:
        return None, 'not installed'
    except subprocess.TimeoutExpired:
        return None, f'did not answer within {timeout} s'
    except OSError as e:
        return None, str(e)
    text = (r.stdout or '') + (r.stderr or '')
    first = next((l.strip() for l in text.splitlines() if l.strip()), '')
    return r.returncode, first


def which(name: str):
    return shutil.which(name) or shutil.which(name + '.cmd') or shutil.which(name + '.exe')


def version_tuple(text: str):
    m = re.search(r'(\d+)\.(\d+)(?:\.(\d+))?', text or '')
    return tuple(int(x or 0) for x in m.groups()) if m else None


def tool_checks(paths: dict) -> list:
    out = []
    specs = [
        ('Node', 'node', ['--version'], (22, 0), {'app', 'server'}),
        ('pnpm', 'pnpm', ['--version'], (10, 0), {'app'}),
        ('Python', sys.executable and 'python', ['--version'], (3, 10), {'app', 'server', 'read'}),
        ('Git', 'git', ['--version'], (2, 30), {'app', 'server', 'read'}),
        ('GitHub tool (gh)', 'gh', ['--version'], (2, 0), {'app', 'server', 'read'}),
    ]
    for label, exe, args, need, kinds in specs:
        path = which(exe)
        if not path:
            out.append(Check(label, False, f'{label}: missing', kinds))
            continue
        code, first = run([path, *args])
        v = version_tuple(first)
        if code != 0 or v is None:
            out.append(Check(label, False, f'{label}: present but did not answer ({first})', kinds))
        elif v[:2] < need:
            out.append(Check(label, False, f'{label}: version {".".join(map(str, v))} is too old, {need[0]}.{need[1]} or newer is needed', kinds))
        else:
            out.append(Check(label, True, f'{label}: present ({".".join(map(str, v))})', kinds))
    gh = which('gh')
    if gh:
        code, first = run([gh, 'auth', 'status'], timeout=30)
        ok = code == 0
        out.append(Check('GitHub sign-in', ok, 'GitHub sign-in: present' if ok else
                         'GitHub sign-in: missing (run "gh auth login"; both repos are private)', {'app', 'server', 'read'}))
    return out


def repo_checks(paths: dict, quick: bool) -> list:
    out = []
    for key, label, kinds in (('app', 'the app repo', {'app', 'read'}), ('server', 'the server repo', {'server', 'read'})):
        p = Path(paths[key])
        ok = (p / '.git').exists() and (p / 'package.json').is_file()
        out.append(Check(label, ok, f'{label.capitalize()} at {mb.posix(p)}: ' + ('present' if ok else 'missing'), kinds))
        if ok:
            nm = (p / 'node_modules').is_dir()
            cmd = 'pnpm install' if key == 'app' else 'npm ci'
            out.append(Check(f'{label} packages', nm, f'Installed packages of {label}: ' + (
                'present' if nm else f'missing (run "{cmd}" in {mb.posix(p)})'), {key}))
            if key == 'app' and nm:
                # Every look starts the app's pinned Electron (.local/scripts/cdp.mjs reads the same path.txt). On 13 Nov a
                # set-up installed every package and this program was absent, which the old check did not see.
                pkg = p / 'electron' / 'node_modules' / 'electron'
                try:
                    exe = pkg / 'dist' / (pkg / 'path.txt').read_text(encoding='utf-8').strip()
                    has = exe.is_file()
                except OSError:
                    has = False
                out.append(Check('electron program', has, 'The app\'s Electron program (every look starts it): ' + (
                    'present' if has else f'missing (run "node install.js" in {mb.posix(pkg)}; it downloads about 360 MB)'),
                    {'app', 'read'}))
    app = Path(paths['app'])
    chk = app / 'docs' / 'foundation' / 'check.py'
    if quick:
        pass
    elif chk.is_file():
        code, first = run([sys.executable, '-I', str(chk)], timeout=180, cwd=str(app))
        out.append(Check('foundation check', code == 0, 'The foundation\'s own check: ' + (
            'passes' if code == 0 else f'fails ({first or "no output"})'), {'app', 'server', 'read'}))
    else:
        out.append(Check('foundation check', False, 'The foundation\'s own check: missing (docs/foundation/check.py)',
                         {'app', 'server', 'read'}))
    briefs = app / 'docs' / 'foundation' / 'handbook' / '06-where-each-chat-left-off.md'
    out.append(Check('start briefs', briefs.is_file(), 'The start briefs of the four stopped chats (handbook page 06): ' + (
        'present' if briefs.is_file() else 'missing'), {'read'}))
    return out


def same_folder(a, b) -> bool:
    try:
        return Path(a).exists() and os.path.samefile(a, b)
    except OSError:
        return False


def old_root_ok(paths: dict) -> bool:
    """Whether D:/Projekty leads to the folder that holds the repos (the old tools name it directly)."""
    return same_folder(Path(OLD_ROOT, 'Shiru'), paths['app'])


def settings_env(home) -> dict:
    """The env block of Claude's settings.json (every chat on this PC gets it), or {}."""
    try:
        st = json.loads((Path(home) / 'settings.json').read_text(encoding='utf-8'))
        env = st.get('env') if isinstance(st, dict) else None
        return env if isinstance(env, dict) else {}
    except (OSError, ValueError):
        return {}


# The two things that named the old PC's folder for the server repo, and the variable each reads instead.
SERVER_VARS = {
    'SHIRU_GUARDS_INDEX_CHECKOUT': ('guards server path', 'One guard reads the server repo (on the old PC at D:/Projekty)',
                                    {'app'}),
    'ARI_HOME': ('ARI_HOME', 'The rented-machine tool finds the server repo (on the old PC at D:/Projekty)', {'server'}),
}


def server_var(name: str, paths: dict, senv: dict = None):
    """(folder the tool will use or None, how it is met, why not). Ways, in this order: the variable in Claude's
    settings (what every chat gets), the variable in this program's own environment, the D:/Projekty mapping."""
    server = paths['server']
    senv = settings_env(paths['home']) if senv is None else senv
    wrong = []
    v = senv.get(name)
    if v:
        if same_folder(v, server):
            return Path(v), f'met by the variable {name} in Claude\'s settings ({mb.posix(v)})', ''
        wrong.append(f'{name} in Claude\'s settings is {mb.posix(v)}, which is not the server repo')
    v = os.environ.get(name)
    if v:
        if same_folder(v, server):
            return Path(v), f'met by the variable {name} in this program\'s own environment ({mb.posix(v)})', ''
        wrong.append(f'{name} in this program\'s environment is {mb.posix(v)}, which is not the server repo')
    mapped = Path(OLD_ROOT, mb.SERVER_NAME)
    if same_folder(mapped, server):
        return mapped, f'met by the drive mapping ({OLD_ROOT} leads to your repos)', ''
    return None, '', '; '.join(wrong)


def server_var_check(name: str, paths: dict, senv: dict = None) -> Check:
    check_name, label, kinds = SERVER_VARS[name]
    folder, how, wrong = server_var(name, paths, senv)
    if folder is not None:
        return Check(check_name, True, f'{label}: {how}', kinds)
    return Check(check_name, False, f'{label}: it will not find it' + (f' ({wrong})' if wrong else '')
                 + f'. setup_pc.py writes {name} into Claude\'s settings; or set {name} to {mb.posix(paths["server"])}; '
                 'or make D:/Projekty lead to the repos with setup_pc.py --old-name-only', kinds)


def guards_checks(paths: dict) -> list:
    out = []
    g = Path(paths['guards'])
    runner, manifest = g / 'run-guards.mjs', g / 'manifest.mjs'
    if not runner.is_file() or not manifest.is_file():
        out.append(Check('guards', False, f'The guard checks folder at {mb.posix(g)}: missing (no app change can be checked)', {'app'}))
    else:
        node = which('node')
        if not node:
            out.append(Check('guards', False, 'The guard checks folder: present, but Node is missing to run it', {'app'}))
        else:
            # Loads the guards' list without running a guard: proves the folder is whole and Node can read it.
            code, first = run([node, '--input-type=module', '-e',
                               'const m = await import(process.argv[1]); console.log(m.GUARDS.length)', manifest.as_uri()])
            ok = code == 0 and first.isdigit() and int(first) > 0
            out.append(Check('guards', ok, f'The guard checks folder: ' + (
                f'present, {first} guards' if ok else f'present but its list did not load ({first})'), {'app'}))
    out.append(server_var_check('SHIRU_GUARDS_INDEX_CHECKOUT', paths))
    tools = Path(paths['app']) / '.local' / 'untrusted-security-audit-2026-11-11' / 'tools'
    have = [t for t in ATTACK_TOOLS if (tools / f'secaudit-{t}.mjs').is_file()]
    out.append(Check('attack tools', len(have) == len(ATTACK_TOOLS),
                     f'The five attack tools: {len(have)} of 5 present' + ('' if len(have) == 5 else f' (looked in {mb.posix(tools)})'),
                     {'app'}))
    return out


def rented_checks(paths: dict) -> list:
    out = []
    server = Path(paths['server'])
    senv = settings_env(paths['home'])
    ari_found, _how, _wrong = server_var('ARI_HOME', paths, senv)
    # where the tool will look: the folder found above, else what it falls back to (common.py: D:/Projekty/...)
    ari_home = ari_found or Path(senv.get('ARI_HOME') or os.environ.get('ARI_HOME') or (OLD_ROOT + '/anime-release-index'))
    secrets = Path(senv.get('ARI_SECRETS_DIR') or os.environ.get('ARI_SECRETS_DIR') or (ari_home / '.local' / 'daytona'))
    py = server / '.local' / 'daytona' / 'venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    if not py.is_file():
        out.append(Check('rented python', False, 'The rented-machine tool\'s Python: missing (setup_pc.py makes it)', {'server'}))
    else:
        code, first = run([str(py), '-c', 'import daytona; print("ok")'], timeout=60)
        out.append(Check('rented python', code == 0, 'The rented-machine tool\'s Python: ' + (
            'present and starts' if code == 0 else f'present but does not start ({first})'), {'server'}))
    keys = sorted(secrets.glob('key-*')) if secrets.is_dir() else []
    usable = [k for k in keys if k.is_file() and k.stat().st_size > 0]
    where = mb.posix(secrets)
    if not usable:
        out.append(Check('rented key', False, f'A rented-machine key file: missing (looked in {where}, where the tool '
                         'looks: ARI_SECRETS_DIR, else ARI_HOME, else D:/Projekty)', {'server'}))
    else:
        out.append(Check('rented key', True, f'A rented-machine key file: present ({len(usable)} files in {where})', {'server'}))
    budget = server / 'data' / 'harness' / 'local' / 'daytona' / 'pool' / 'budget.json'
    out.append(Check('spend caps', budget.is_file(), 'The rented machines\' spending caps (budget.json): ' + (
        'present' if budget.is_file() else 'missing (without it no spending cap holds)'), {'server'}))
    out.append(server_var_check('ARI_HOME', paths, senv))
    return out


def home_checks(paths: dict) -> list:
    h = Path(paths['home'])
    out = []
    rules, handbook = h / 'CLAUDE.md', Path(paths['app']).joinpath(*HANDBOOK_RULES)
    if not rules.is_file():
        out.append(Check('CLAUDE.md', False, f'The global rules for chats: missing in {mb.posix(h)}', {'read'}))
    elif handbook.is_file() and rules.read_bytes() != handbook.read_bytes():
        out.append(Check('CLAUDE.md', False, 'The global rules for chats: an older file, not the handbook\'s '
                         '(setup_pc.py installs the handbook\'s)', {'read'}))
    else:
        out.append(Check('CLAUDE.md', True, 'The global rules for chats: the handbook\'s', {'read'}))
    ok = (h / 'hooks' / 'bash_guard.py').is_file()
    out.append(Check('hooks/bash_guard.py', ok, 'The command guard: ' + ('present' if ok else f'missing in {mb.posix(h)}'),
                     {'read'}))
    return out


# ---------------------------------------------------------------- the old folder name D:/Projekty (kept on every PC)
REPO_NAMES = (('app', 'Shiru'), ('server', 'anime-release-index'), ('guards', 'shiru-guards'))
WRAPPERS = ('task-restart.cmd', 'task-watcher.cmd', 'task-orders.cmd')


def same_real(a, b) -> bool:
    """The same folder: by real path through any folder link, or by the file system's own identity."""
    try:
        if not (os.path.exists(a) and os.path.exists(b)):
            return False
        return os.path.normcase(os.path.realpath(a)) == os.path.normcase(os.path.realpath(b)) or os.path.samefile(a, b)
    except OSError:
        return False


def old_name_fix(paths: dict) -> str:
    app = Path(paths['app'])
    return (f'python "{mb.posix(app.joinpath(*AUTOPILOT_REL, "tools", "setup_pc.py"))}" --old-name-only '
            f'--root "{mb.posix(app.parent)}"')


def old_root_checks(paths: dict, cfg: dict = None) -> list:
    """Two hard lines: D:/Projekty/<repo> is each repo the set-up placed (same folder by real path), and the five
    scheduled tasks' wrapper files would see it too (they set the four folders; with a drive letter made by subst they
    give it back to themselves first)."""
    cfg = cfg or {}
    kinds = {'app', 'server', 'read'}
    bad = [f'{OLD_ROOT}/{name} is not {mb.posix(paths[key])}' for key, name in REPO_NAMES
           if not same_real(Path(OLD_ROOT, name), paths[key])]
    if not bad:
        line = (f'The old folder name {OLD_ROOT} leads to the three repos (Shiru, anime-release-index, shiru-guards; '
                'hundreds of older tools name it): yes')
    else:
        line = (f'The old folder name {OLD_ROOT} leads to the three repos: NO ({"; ".join(bad)}). Hundreds of older tools '
                f'name {OLD_ROOT} and find nothing. Fix: {old_name_fix(paths)}')
    out = [Check('old folder name', not bad, line, kinds)]
    state = Path(paths['app']).joinpath(*AUTOPILOT_REL, 'state')
    base = cfg.get('old_root_drive_base')
    want_set = f'set "SHIRU_APP_REPO={mb.posix(paths["app"])}"'
    problems = []
    for w in WRAPPERS:
        f = state / w
        if not f.is_file():
            problems.append(f'{w} not written')
            continue
        text = f.read_text(encoding='utf-8', errors='replace')
        if want_set.lower() not in text.lower():
            problems.append(f'{w} does not set SHIRU_APP_REPO to the app repo')
        if base and 'subst ' not in text.lower():
            problems.append(f'{w} does not give the drive letter back to itself')
    how = (f'they give the drive letter {OLD_ROOT[:2]} back to themselves ({mb.posix(base)})' if base else
           f'{OLD_ROOT} is a folder or folder link every program of this user sees')
    out.append(Check('old folder name for tasks', not problems,
                     'The scheduled tasks would see the repos too: ' + (
                         f'yes (each wrapper sets the four folders; {how})' if not problems else
                         f'NO ({"; ".join(problems)}). Fix: {old_name_fix(paths)}'), kinds))
    return out


# ---------------------------------------------------------------- the server login (owner 13 Nov 2026: "yes")
SSH_KEY = 'id_ed25519_lycoris'
SSH_HOST = 'lycoris-new'


def user_home(arg=None) -> Path:
    return Path(arg or os.environ.get('SHIRU_USER_HOME') or Path.home())


def login_checks(home) -> list:
    """One line, no network: the login key is there (its size only, never opened) and ~/.ssh/config has a block for the
    server. Server and matcher work need it (the matcher's full check runs on the live server)."""
    ssh = Path(home) / '.ssh'
    key = ssh / SSH_KEY
    size = key.stat().st_size if key.is_file() else 0
    try:
        cfg = (ssh / 'config').read_text(encoding='utf-8', errors='replace')
    except OSError:
        cfg = ''
    block = re.search(r'(?im)^[ \t]*Host[ \t]+(?:[^\r\n]*[ \t])?%s(?:[ \t\r]|$)' % re.escape(SSH_HOST), cfg) is not None
    ok = size > 0 and block
    line = ('The server login: ' + (f'key present ({size} bytes)' if size else f'key missing ({mb.posix(key)})')
            + ', ' + ('host block present' if block else f'host block {SSH_HOST} missing in {mb.posix(ssh / "config")}'))
    if not ok:
        line += ' (it comes in the keys folder of the first zip; setup_pc.py places it)'
    return [Check('server login', ok, line, {'server', 'matcher'})]


AUTOPILOT_REL = ('docs', 'foundation', 'autopilot')
GUARD_SCRIPT_REL = AUTOPILOT_REL + ('tools', 'hooks', 'pre_delete_guard.py')
TASK_NAMES = ('Shiru autopilot restart', 'Shiru autopilot watcher', 'Shiru autopilot orders', 'Shiru autopilot boxq',
              'Shiru autopilot train')


def wired_delete_guard(home: Path):
    """The delete guard's script path as Claude's settings.json runs it, or None (with why)."""
    f = home / 'settings.json'
    if not f.is_file():
        return None, f'no settings.json in {mb.posix(home)}'
    try:
        st = json.loads(f.read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        return None, f'settings.json could not be read ({e})'
    for g in ((st.get('hooks') or {}).get('PreToolUse') or []):
        for h in g.get('hooks', []):
            cmd = h.get('command') or ''
            if 'pre_delete_guard.py' in cmd:
                if 'Bash' not in (g.get('matcher') or ''):
                    return None, 'its settings entry does not cover the Bash tool'
                m = re.search(r'"([^"]*pre_delete_guard\.py)"', cmd) or re.search(r'(\S*pre_delete_guard\.py)', cmd)
                return Path(m.group(1)), ''
    return None, 'not in the PreToolUse hooks of settings.json'


def ask_guard(script: Path, command: str, cwd: str = None):
    payload = json.dumps({'tool_name': 'Bash', 'tool_input': {'command': command}, 'cwd': cwd or os.getcwd()})
    try:
        r = subprocess.run([sys.executable, '-I', str(script)], input=payload, capture_output=True, text=True,
                           timeout=60, encoding='utf-8', errors='replace')
    except (OSError, subprocess.SubprocessError) as e:
        return None, str(e)
    return r.returncode, (r.stdout or '').strip()


def make_link(link: Path, target: Path) -> bool:
    if os.name == 'nt':
        r = subprocess.run(f'mklink /J "{link}" "{target}"', shell=True, capture_output=True)
        return r.returncode == 0
    try:
        os.symlink(target, link, target_is_directory=True)
        return True
    except OSError:
        return False


def delete_guard_checks(paths: dict) -> list:
    out = []
    kinds = {'app', 'server'}
    script, why = wired_delete_guard(Path(paths['home']))
    if script is None:
        out.append(Check('delete guard wired', False, f'The delete guard: not wired ({why}; setup_pc.py wires it)', kinds))
        script = Path(paths['app']).joinpath(*GUARD_SCRIPT_REL)
    elif not script.is_file():
        out.append(Check('delete guard wired', False, f'The delete guard: wired to {mb.posix(script)}, which is not there', kinds))
        return out
    else:
        out.append(Check('delete guard wired', True, f'The delete guard: wired ({mb.posix(script)})', kinds))
    if not script.is_file():
        return out
    code, text = ask_guard(script, 'ls')
    ok = code == 0 and text == ''
    out.append(Check('delete guard answers', ok, 'The delete guard lets a plain command through: ' + (
        'yes' if ok else f'no (exit {code}, said: {text[:120]})'), kinds))
    tmp = Path(tempfile.mkdtemp(prefix='pf-delete-guard-'))
    link = tmp / 'box' / 'link'
    try:
        (tmp / 'box').mkdir()
        (tmp / 'target').mkdir()
        if not make_link(link, tmp / 'target'):
            out.append(Check('delete guard refuses', False, 'The delete guard\'s refusal: not tried (this PC could not make a '
                             'folder link to test with)', set(), warn=True))
        else:
            code, text = ask_guard(script, f'rm -rf "{mb.posix(tmp / "box")}"', str(tmp))
            ok = code == 0 and '"deny"' in text
            out.append(Check('delete guard refuses', ok, 'The delete guard refuses deleting a folder that holds a link: ' + (
                'yes' if ok else f'no (exit {code}, said: {text[:120] or "nothing"})'), kinds))
    finally:
        try:
            if mb.is_link(link):
                os.rmdir(link) if os.name == 'nt' else os.unlink(link)
        except OSError:
            pass
        if not mb.is_link(link):
            shutil.rmtree(tmp, ignore_errors=True)
    return out


# The exact checks of 13 Nov (the owner's "yes", R380): two hooks in Claude's settings, one git hook in the app repo.
EXACT_HOOKS = (
    ('pre_lookup_guard.py', 'WebFetch', 'The lookup guard (looks in the project\'s pages before a web lookup)'),
    ('pre_agent_guard.py', 'Agent', 'The helper-brief guard (a long helper prompt names a brief file)'),
)


def wired_hook(home: Path, script_name: str, tool: str):
    """(the script path as Claude's settings.json runs it, '') or (None, why not)."""
    f = home / 'settings.json'
    if not f.is_file():
        return None, f'no settings.json in {mb.posix(home)}'
    try:
        st = json.loads(f.read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        return None, f'settings.json could not be read ({type(e).__name__})'
    for g in ((st.get('hooks') or {}).get('PreToolUse') or []):
        for h in g.get('hooks', []):
            cmd = h.get('command') or ''
            if script_name in cmd:
                if tool not in (g.get('matcher') or '').split('|'):
                    return None, f'its settings entry does not cover the {tool} tool'
                m = re.search(r'"([^"]*%s)"' % re.escape(script_name), cmd) or re.search(r'(\S*%s)' % re.escape(script_name), cmd)
                return Path(m.group(1)), ''
    return None, 'not in the PreToolUse hooks of settings.json'


def exact_check_lines(paths: dict) -> list:
    """A line each: the lookup guard and the helper-brief guard wired in Claude's settings, the pre-commit check of the
    foundation pages installed in the app repo. Notes only: none of them stops other work."""
    out = []
    for script_name, tool, label in EXACT_HOOKS:
        script, why = wired_hook(Path(paths['home']), script_name, tool)
        if script is None:
            line = f'{label}: not wired ({why}; setup_pc.py wires it)'
        elif not script.is_file():
            line = f'{label}: wired to {mb.posix(script)}, which is not there'
            script = None
        else:
            line = f'{label}: wired ({mb.posix(script)})'
        out.append(Check(script_name, script is not None, line, set(), warn=True))
    pc = Path(paths['app']).joinpath(*AUTOPILOT_REL, 'tools', 'hooks', 'git_pre_commit.py')
    ok = False
    if pc.is_file():
        code, text = run([sys.executable, '-I', str(pc), 'installed', '--repo', str(paths['app'])], timeout=30)
        ok = code == 0
    out.append(Check('pre-commit check', ok, 'The pre-commit check of the foundation pages (times and state lines): ' + (
        'installed' if ok else 'not installed (setup_pc.py installs it: git_pre_commit.py install --repo <app repo>)'),
        set(), warn=True))
    return out


def task_checks(runner=None) -> list:
    """Whether the kit's scheduled tasks exist: a line each, never a failure (the owner may start them by hand)."""
    out = []
    if os.name != 'nt':
        return [Check('tasks', True, 'Scheduled tasks: not a Windows PC, not checked', set(), warn=True)]

    def default(cmd):
        try:
            r = subprocess.run(cmd, capture_output=True, text=True, errors='replace', timeout=30)
            return r.returncode
        except (OSError, subprocess.SubprocessError):
            return None
    runner = runner or default
    what = {'Shiru autopilot restart': 'opens the coordinator again after a usage stop',
            'Shiru autopilot watcher': 'runs every check every 15 minutes, whether or not a chat is alive',
            'Shiru autopilot orders': 'every 5 minutes reads what the owner typed and writes the page of his open '
                                      'orders, state/orders-open.md; never writes into a chat',
            'Shiru autopilot boxq': 'every 5 minutes one round of the job queue (rented machines and the server\'s full '
                                    'check), whether or not a chat is alive',
            'Shiru autopilot train': 'every 5 minutes one round of each repo\'s train (the only way work lands on the '
                                     'weekend line)'}
    for name in TASK_NAMES:
        code = runner(['schtasks', '/Query', '/TN', name])
        if code == 0:
            line = f'Scheduled task "{name}" ({what.get(name, "")}): there'
        elif name == 'Shiru autopilot watcher':
            line = (f'Scheduled task "{name}" ({what[name]}): not there; setup_pc.py --schedule makes it. Without it the '
                    'coordinator must start "watcher.py loop --every 900" itself, and a usage stop ends the watching too')
        else:
            line = f'Scheduled task "{name}" ({what.get(name, "")}): not there (setup_pc.py --schedule makes it)'
        out.append(Check(f'task {name}', code == 0, line, set(), warn=True))
    return out


def kit_checks(paths: dict, cfg: dict) -> list:
    """The kit's own files load, review is required, the list's starting commits are set, worklist.py check passes."""
    out = []
    kinds = {'app', 'server', 'read'}
    ap = Path(paths['app']).joinpath(*AUTOPILOT_REL)
    loaded = {}
    for name in ('config.json', 'red-lines.json', 'weekend-list.json'):
        f = ap / name
        try:
            loaded[name] = json.loads(f.read_text(encoding='utf-8'))
            out.append(Check(name, True, f'{name}: loads', kinds))
        except (OSError, ValueError) as e:
            out.append(Check(name, False, f'{name}: does not load ({type(e).__name__})', kinds))
    rr = cfg.get('require_review')
    out.append(Check('require_review', rr is True, 'A second review before an item is done (require_review): ' + (
        'on' if rr is True else 'NOT on: set "require_review": true in config.json'), kinds))
    wl = loaded.get('weekend-list.json')
    if wl is not None:
        base = wl.get('base') or {}
        unset = [k for k in ('app', 'server') if not base.get(k)]
        out.append(Check('base commits', not unset, 'The weekend list\'s starting commits: ' + (
            'set' if not unset else f'not set for {", ".join(unset)} (run: python docs/foundation/autopilot/tools/worklist.py '
            'set-base --app <commit> --server <commit>)'), kinds))
    wtool = ap / 'tools' / 'worklist.py'
    if wtool.is_file():
        try:
            r = subprocess.run([sys.executable, str(wtool), 'check'], capture_output=True, text=True, timeout=120,
                               encoding='utf-8', errors='replace', cwd=str(paths['app']))
            first = next((l.strip() for l in (r.stdout + r.stderr).splitlines() if l.strip()), '')
            out.append(Check('worklist check', r.returncode == 0, f'worklist.py check: ' + (
                f'passes ({first})' if r.returncode == 0 else f'fails (exit {r.returncode}: {first})'), kinds))
        except (OSError, subprocess.SubprocessError) as e:
            out.append(Check('worklist check', False, f'worklist.py check: could not run ({e})', kinds))
    else:
        out.append(Check('worklist check', False, f'worklist.py: missing in {mb.posix(ap / "tools")}', kinds))
    return out


def weekend_line_checks(paths: dict, ap: Path, cfg: dict) -> list:
    """For each repo: the weekend line on GitHub (git ls-remote, read-only) stands at the list's starting commit, or at a
    commit the train's landing log names (once work has landed). Missing there, or elsewhere, is a line: the train's
    first landing finds no remote tip and stops the work (council round 2, seat 1 #3). Unreachable is a note."""
    out = []
    remote = cfg.get('remote') or 'origin'
    weekend = cfg.get('weekend_branch') or 'weekend'
    try:
        base = (json.loads((ap / 'weekend-list.json').read_text(encoding='utf-8')).get('base') or {})
    except (OSError, ValueError, AttributeError):
        base = {}
    for key, kinds in (('app', {'app', 'read'}), ('server', {'server'})):
        name = f'weekend line {key}'
        label = f'The {key} repo\'s {weekend} line on GitHub'
        start = str(base.get(key) or '').strip()
        if not start:
            out.append(Check(name, False, f'{label}: not checked (the list names no starting commit for it yet)', kinds))
            continue
        repo = str(paths[key])
        code, full = run(['git', '-C', repo, 'rev-parse', '--verify', '--quiet', start + '^{commit}'])
        full = full if code == 0 else start
        code, first = run(['git', '-C', repo, 'ls-remote', '--exit-code', remote, 'refs/heads/' + weekend], timeout=60)
        if code == 2:
            out.append(Check(name, False, f'{label}: not there (push it: git -C "{mb.posix(repo)}" push {remote} {weekend}; '
                             'the push guard takes this first push only at the starting commit)', kinds))
            continue
        if code != 0 or not first:
            out.append(Check(name, False, f'{label}: could not be read ({first or "no answer"}); not checked', kinds,
                             warn=True))
            continue
        tip = first.split()[0]
        landed = set()
        log = ap / 'state' / 'train' / f'{key}.landings.jsonl'
        if log.is_file():
            for line in log.read_text(encoding='utf-8', errors='replace').splitlines():
                try:
                    e = json.loads(line)
                except ValueError:
                    continue
                if isinstance(e, dict) and e.get('kind') == 'landing' and e.get('new'):
                    landed.add(str(e['new']))
        if tip == full:
            out.append(Check(name, True, f'{label}: at the list\'s starting commit {tip[:12]}', kinds))
        elif tip in landed:
            out.append(Check(name, True, f'{label}: at {tip[:12]}, a landing the train logged', kinds))
        else:
            out.append(Check(name, False, f'{label}: at {tip[:12]}, which is neither the list\'s starting commit '
                             f'{full[:12]} nor a landing the train logged', kinds))
    return out


BOXQ_PATHS = {'boxq_replay_pairs': ('file', 'the replay\'s pairs file'),
              'boxq_replay_frozen': ('dir', 'the replay\'s recorded inputs'),
              'boxq_parity_pack': ('dir', 'the comparison\'s pack'),
              'boxq_parity_frozen': ('dir', 'the comparison\'s recorded inputs')}


def boxq_checks(paths: dict, cfg: dict, runner=None) -> list:
    """The job queue's settings in config.local.json (setup_pc.py writes them): the tools commit is in the server repo,
    each input path is there, the first previous side is set. A missing one is a line; boxq refuses the kinds that need it.
    The tools commit counts for server work (suite, container test), the rest for matcher work."""
    out = []
    sha = str(cfg.get('boxq_tools_commit') or '').strip()
    if not sha:
        out.append(Check('boxq_tools_commit', False, 'The job queue\'s tools commit (boxq_tools_commit): missing in '
                         'config.local.json (setup_pc.py writes the server repo\'s master)', {'server'}))
    else:
        code, _ = (runner or run)(['git', '-C', str(paths['server']), 'cat-file', '-e', sha + '^{commit}'])
        out.append(Check('boxq_tools_commit', code == 0, 'The job queue\'s tools commit (boxq_tools_commit) %s: ' % sha[:12] + (
            'present in the server repo' if code == 0 else 'missing: the server repo does not hold it'), {'server'}))
    for key, (kind, what) in BOXQ_PATHS.items():
        v = str(cfg.get(key) or '').strip()
        if not v:
            out.append(Check(key, False, f'{what[0].upper() + what[1:]} ({key}): missing in config.local.json', {'matcher'}))
            continue
        p = Path(v)
        ok = p.is_file() if kind == 'file' else (p.is_dir() and any(p.iterdir()))
        out.append(Check(key, ok, f'{what[0].upper() + what[1:]} ({key}) {mb.posix(p)}: ' + (
            'present' if ok else 'missing (not on this PC' + (', or the folder is empty' if kind == 'dir' else '') + ')'),
            {'matcher'}))
    side = str(cfg.get('boxq_first_prev_side') or '').strip()
    out.append(Check('boxq_first_prev_side', bool(side), 'The first matcher place\'s previous full-check side '
                     '(boxq_first_prev_side): ' + (f'present ({side})' if side else 'missing in config.local.json'),
                     {'matcher'}))
    return out


BOXQ_DISK_FLOOR_GB = 60   # boxq.py DISK_FLOOR_GB: under this much free room on its data drive no job starts at all


def disk_checks(paths: dict, cfg: dict, free_gb=None) -> list:
    """Free room where the job queue writes its results (BOXQ_OUT_ROOT, else the server repo's data/boxq): under 60 GB
    the queue starts no job of any kind, so every item that lands through the train waits. The watcher's own floors
    (disk_min_gb_system, disk_min_gb_data) stop the work later; this line says it before the start."""
    def measure(p):
        p = Path(p)
        while not p.exists() and p.parent != p:
            p = p.parent
        return shutil.disk_usage(str(p)).free / 1e9
    free_gb = free_gb or measure
    where = Path(os.environ.get('BOXQ_OUT_ROOT') or (Path(paths['server']) / 'data' / 'boxq'))
    try:
        free = free_gb(where)
    except OSError as e:
        return [Check('boxq disk', False, f"Free room for the job queue's results ({mb.posix(where)}): could not be read "
                      f'({type(e).__name__})', {'app', 'server'})]
    ok = free >= BOXQ_DISK_FLOOR_GB
    return [Check('boxq disk', ok, f"Free room for the job queue's results ({mb.posix(where)}): {free:.0f} GB " + (
        f'(at least {BOXQ_DISK_FLOOR_GB} GB)' if ok else
        f'is under {BOXQ_DISK_FLOOR_GB} GB: the job queue starts no job, so nothing lands; free room on that drive first'),
        {'app', 'server'})]


def carried_checks(paths: dict, include_file: Path = None) -> list:
    """A line for each entry of the bundle list's keys group (key files, the hidden test sets, the look's episode): present
    or missing at its place on this PC, by size only. Nothing is opened; a hidden test set is named by its folder, file
    count and bytes. A missing hidden test set marks matcher work as unable to run; the rest are lines that stop nothing."""
    include_file = Path(include_file or mb.INCLUDE_FILE)
    try:
        spec = json.loads(include_file.read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        return [Check('carried files', False, f'The bundle list {include_file.name}: could not be read ({type(e).__name__})',
                      set(), warn=True)]
    out = []
    for e in spec.get('entries', []):
        if e.get('group') != 'keys':
            continue
        dest = mb.dest_for(mb.fill(e['to'], paths).strip('/'), paths)
        if dest is None:
            continue
        hidden = 'holdout' in (e.get('allow') or [])
        kinds = {'matcher'} if hidden else set()
        what = 'The hidden test set' if hidden else 'Carried file'
        if dest.is_file():
            size = dest.stat().st_size
            out.append(Check(f'carried {dest.name}', True, f'{what} {mb.posix(dest)}: present ({size} bytes'
                             + (', empty' if size == 0 else '') + ')', kinds))
            continue
        if dest.is_dir():
            inc = e.get('include')
            n = b = 0
            for dp, _dn, fn in os.walk(dest):
                for f in fn:
                    rel = mb.posix(Path(dp, f).relative_to(dest))
                    if inc and not any(mb.glob_match(rel, p) for p in inc):
                        continue
                    n += 1
                    b += os.lstat(Path(dp, f)).st_size
            ok = n > 0
            label = f'{what} {mb.posix(dest)}/: ' + (f'present ({n} files, {b} bytes)' if ok else 'missing (the folder holds none of its files)')
            out.append(Check('hidden test set' if hidden else f'carried {dest.name}', ok, label, kinds))
            continue
        out.append(Check('hidden test set' if hidden else f'carried {dest.name}', False,
                         f'{what} {mb.posix(dest)}: missing (it comes in the keys folder of a zip made with --with-keys)', kinds))
    return out


def manifest_checks(manifest_path: Path, paths: dict, record_path: Path) -> list:
    try:
        man = json.loads(manifest_path.read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        return [Check('manifest', False, f'The bundle\'s list {manifest_path}: could not be read ({e})', {'read'})]
    record = {}
    if record_path.is_file():
        try:
            record = json.loads(record_path.read_text(encoding='utf-8')).get('installed', {})
        except (OSError, ValueError):
            record = {}
    bad, good, not_placed = [], 0, 0
    for f in man.get('files', []):
        dest = mb.dest_for(f['path'], paths)
        if dest is None:
            not_placed += 1
            continue
        rec = record.get(f['path'], {})
        if rec.get('dest'):
            dest = Path(rec['dest'])
        if not dest.is_file():
            bad.append(f'{f["path"]}: not on this PC (expected at {mb.posix(dest)})')
            continue
        if f['path'].startswith('keys/'):      # a key is never opened: its size only
            if dest.stat().st_size == f['size']:
                good += 1
            else:
                bad.append(f'{f["path"]}: the key file at {mb.posix(dest)} has another size than the packed one')
            continue
        sha = mb.sha256_file(dest)
        if sha == f['sha256'] or sha == rec.get('sha_after'):
            good += 1
        else:
            bad.append(f'{f["path"]}: the file at {mb.posix(dest)} differs from the packed one')
    out = [Check('manifest', not bad, f'Files placed from the bundle ({manifest_path.name}): {good} match, {len(bad)} do not'
                 + (f', {not_placed} not placed as files (by design)' if not_placed else ''), {'read'})]
    out += [Check('manifest file', False, '  ' + line, {'read'}) for line in bad[:MANIFEST_LINES_SHOWN]]
    if len(bad) > MANIFEST_LINES_SHOWN:
        listed = record_path.parent / f'preflight-unmatched-{manifest_path.stem}-{_dt.datetime.now():%Y%m%d-%H%M%S}.txt'
        try:
            listed.parent.mkdir(parents=True, exist_ok=True)
            listed.write_text('\n'.join(bad) + '\n', encoding='utf-8', newline='\n')
            where = f'every one is listed in {mb.posix(listed)}'
        except OSError as e:
            where = f'the full list could not be written ({type(e).__name__})'
        out.append(Check('manifest file', False, f'  ... and {len(bad) - MANIFEST_LINES_SHOWN} more; {where}', {'read'}))
    return out


def needed_kinds(list_path: Path):
    if not list_path.is_file():
        return {'app', 'server', 'read'}, 'no work list found: judged for app and server work'
    try:
        items = json.loads(list_path.read_text(encoding='utf-8')).get('items', [])
    except (OSError, ValueError) as e:
        return {'app', 'server', 'read'}, f'the work list could not be read ({e}): judged for app and server work'
    kinds = {'read'}
    for it in items:
        if it.get('colour') != 'green' or it.get('state') in ('done', 'parked'):
            continue
        repo = it.get('repo')
        if repo in ('app', 'both'):
            kinds.add('app')
        if repo in ('server', 'both'):
            kinds.add('server')
    return kinds, f'judged for the green items of {list_path.name}'


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description='Check that this PC has what the unattended run needs.')
    ap.add_argument('--config', help='a settings file instead of config.json / config.local.json')
    ap.add_argument('--list', help='the work list (default: ../weekend-list.json)')
    ap.add_argument('--manifest', action='append',
                    help='a bundle\'s MANIFEST.json: check the placed files against it (may be given twice: the first zip '
                         'and the data zip)')
    ap.add_argument('--quick', action='store_true', help='leave out the foundation\'s own check')
    ap.add_argument('--offline', action='store_true',
                    help='leave out the live lines (readiness.py: Claude sign-in, rented-machine credit, a background '
                         'chat\'s heartbeat); each is then a MISSING line, so the verdict is never "ready"')
    ap.add_argument('--root', help='the folder that holds Shiru, anime-release-index and shiru-guards (needed when this '
                                   'copy is not inside the app repo, as the kit/ copy of the zip is)')
    ap.add_argument('--claude-home', help='Claude\'s folder (default: claude_home of config.local.json, else .claude in '
                                          'your user folder)')
    ap.add_argument('--user-home', help='your own user folder, whose .ssh holds the server login (default: SHIRU_USER_HOME, '
                                        'else this user\'s folder)')
    ap.add_argument('--after-setup', action='store_true',
                    help='as setup_pc.py runs it: what the next steps set (the weekend list\'s starting commits) is a '
                         '"next step" line, and every other missing line is a gap (exit 1)')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    try:
        try:
            if a.root:
                root = Path(a.root).resolve()
                ap_dir = (root / mb.APP_NAME).joinpath(*AUTOPILOT_REL)
                cfg = mb.load_config(a.config, folder=ap_dir)
                paths = mb.resolve_paths(cfg, {'app': str(root / mb.APP_NAME), 'server': str(root / mb.SERVER_NAME),
                                               'guards': str(root / 'shiru-guards'), 'home': a.claude_home})
                include = ap_dir / 'bundle-include.json'
            else:
                cfg = mb.load_config(a.config)
                if not mb.IN_REPO and not os.environ.get('AUTOPILOT_DIR') and not cfg.get('app_repo'):
                    print(mb.outside_repo_text('preflight.py', True))
                    return 3
                paths = mb.resolve_paths(cfg, {'home': a.claude_home})
                ap_dir = mb.AUTOPILOT if (mb.IN_REPO or os.environ.get('AUTOPILOT_DIR')) else \
                    Path(paths['app']).joinpath(*AUTOPILOT_REL)
                include = mb.INCLUDE_FILE if mb.IN_REPO else ap_dir / 'bundle-include.json'
        except mb.Usage as e:
            print(str(e))
            return 3
        list_path = Path(a.list) if a.list else ap_dir / 'weekend-list.json'
        checks = []
        checks += tool_checks(paths)
        checks += repo_checks(paths, a.quick)
        checks += guards_checks(paths)
        checks += rented_checks(paths)
        checks += home_checks(paths)
        checks += old_root_checks(paths, cfg)
        checks += login_checks(user_home(a.user_home))
        checks += readiness.preflight_lines(sys.modules[__name__], paths, cfg, ap_dir, a.offline)
        checks += delete_guard_checks(paths)
        checks += exact_check_lines(paths)
        checks += kit_checks(paths, cfg)
        checks += weekend_line_checks(paths, Path(paths['app']).joinpath(*AUTOPILOT_REL), cfg)
        checks += boxq_checks(paths, cfg)
        checks += disk_checks(paths, cfg)
        checks += task_checks()
        checks += carried_checks(paths, include)
        for m in a.manifest or []:
            checks += manifest_checks(Path(m), paths, ap_dir / 'state' / 'setup-record.json')
        next_steps = []
        if a.after_setup:
            for c in checks:
                if not c.ok and c.name in NEXT_STEP_CHECKS:
                    c.warn = True
                    c.next_step = True
                    next_steps.append(c)
        for c in checks:
            mark = 'ok     ' if c.ok else ('next   ' if getattr(c, 'next_step', False) else 'note   ' if c.warn else 'MISSING')
            print(f'{mark} {c.line}' + ('; a next step, not a gap' if getattr(c, 'next_step', False) else ''))
        print('note    The model: set it to Opus 5.5 (claude-opus-5-5) before the coordinator starts, and for every chat and '
              'helper it starts ("Opus 5.5 runs the weekend", R387). No tool can read which model a chat runs on.')
        stop = ap_dir / 'state' / 'STOP'
        if stop.is_file():
            print('note    The stop flag is set (state/STOP): nothing may start until it is cleared.')

        def missing_for(kind):
            return [c for c in checks if not c.ok and not c.warn and kind in c.kinds]
        print()
        app_miss = missing_for('app')
        print('App changes: ' + ('can run' if not app_miss else 'cannot run, missing: ' + '; '.join(c.name for c in app_miss)))
        srv_miss = missing_for('server')
        print('Server and matcher changes: ' + ('can run' if not srv_miss else
              'read-only (no change can be checked), missing: ' + '; '.join(c.name for c in srv_miss)))
        matcher_miss = missing_for('matcher')
        what = {'hidden test set': 'the hidden test set is missing', 'server login': 'the server login is missing'}
        print('Matcher versions (the server\'s full check of one): ' + (
            'can run' if not matcher_miss and srv_miss == [] else
            'cannot run: ' + '; '.join(dict.fromkeys(what.get(c.name, c.name + ' is missing') for c in sorted(matcher_miss, key=lambda c: c.name != 'hidden test set')))
            if matcher_miss else 'cannot run: the server changes above cannot run'))
        read_miss = missing_for('read')
        print('Read-only items: ' + ('can run' if not read_miss else 'cannot run, missing: ' + '; '.join(c.name for c in read_miss)))
        print('Deploys: no tool deploys. The Coolify sign-in cannot be checked by any tool; only you hold it.')
        need, why = needed_kinds(list_path)
        blocked = [k for k in sorted(need) if missing_for(k)]
        print(f'Verdict ({why}): ' + ('everything needed is here' if not blocked else
              'not ready, missing for ' + ', '.join({'app': 'app items', 'server': 'server items', 'read': 'read-only items'}[k]
                                                   for k in blocked)))
        if a.after_setup:
            gaps = [c for c in checks if not c.ok and not c.warn]
            names = sorted({c.name for c in gaps})
            print('After the set-up: ' + (
                'nothing is missing' + (' except what the next steps set (' + '; '.join(c.name for c in next_steps) + ')'
                                        if next_steps else '')
                if not gaps else f'{len(gaps)} missing lines above are real gaps: ' + '; '.join(names)))
            return 1 if gaps else 0
        return 0 if not blocked else 1
    except Exception as e:
        print(f'preflight broke: {type(e).__name__}: {e}')
        return 4


if __name__ == '__main__':
    sys.exit(main())
