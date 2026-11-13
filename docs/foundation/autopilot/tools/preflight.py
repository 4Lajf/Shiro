"""Say, for each thing the unattended run needs, whether this PC has it; then which kinds of work can run.

usage:
  python preflight.py [--config <file>] [--list <weekend-list.json>] [--manifest <MANIFEST.json>] [--quick]

  --manifest  also check every file a bundle placed on this PC against the bundle's list of sizes and checksums
  --quick     leave out the slow parts (the foundation's own check)

Exit 0: everything the work list's green items need is here (with no work list: everything for app and server work).
Exit 1: something they need is missing (each missing thing has its own line). 3 bad usage, 4 the tool itself broke.
It reads no key: for a key it only looks whether the file is there and not empty. Each file of the bundle list's keys group
(the key files, the server's two hidden test sets, the look's episode) gets a line, present or missing, by size only; a
missing hidden test set gives "Matcher versions ...: cannot run: the hidden test set is missing". That line does not
change the exit code.
"""
from __future__ import annotations

import argparse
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

ATTACK_TOOLS = ['name-attack', 'store-attack', 'bringin-attack', 'bringin-types', 'round3']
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


def old_root_ok(paths: dict) -> bool:
    """Whether D:/Projekty leads to the folder that holds the repos (the old tools name it directly)."""
    try:
        return Path(OLD_ROOT, 'Shiru').exists() and os.path.samefile(Path(OLD_ROOT, 'Shiru'), paths['app'])
    except OSError:
        return False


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
    mapped = old_root_ok(paths)
    env_ok = bool(os.environ.get('SHIRU_GUARDS_INDEX_CHECKOUT'))
    out.append(Check('guards server path', mapped or env_ok, 'One guard reads the server repo at D:/Projekty: ' + (
        'it finds it' if (mapped or env_ok) else
        'it will not find it (map D:/Projekty with setup_pc.py --map-drive, or set SHIRU_GUARDS_INDEX_CHECKOUT to the server repo)'),
        {'app'}))
    tools = Path(paths['app']) / '.local' / 'untrusted-security-audit-2026-11-11' / 'tools'
    have = [t for t in ATTACK_TOOLS if (tools / f'secaudit-{t}.mjs').is_file()]
    out.append(Check('attack tools', len(have) == len(ATTACK_TOOLS),
                     f'The five attack tools: {len(have)} of 5 present' + ('' if len(have) == 5 else f' (looked in {mb.posix(tools)})'),
                     {'app'}))
    return out


def rented_checks(paths: dict) -> list:
    out = []
    server = Path(paths['server'])
    ari_home = Path(os.environ.get('ARI_HOME') or (OLD_ROOT + '/anime-release-index'))
    secrets = Path(os.environ.get('ARI_SECRETS_DIR') or (ari_home / '.local' / 'daytona'))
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
        out.append(Check('rented key', False, f'A rented-machine key file: missing (looked in {where}; the tool looks there '
                         'because of D:/Projekty or ARI_HOME)', {'server'}))
    else:
        out.append(Check('rented key', True, f'A rented-machine key file: present ({len(usable)} files in {where})', {'server'}))
    budget = server / 'data' / 'harness' / 'local' / 'daytona' / 'pool' / 'budget.json'
    out.append(Check('spend caps', budget.is_file(), 'The rented machines\' spending caps (budget.json): ' + (
        'present' if budget.is_file() else 'missing (without it no spending cap holds)'), {'server'}))
    if not old_root_ok(paths) and not os.environ.get('ARI_HOME'):
        out.append(Check('ARI_HOME', False, 'The rented-machine tool looks for the server repo at D:/Projekty/anime-release-index: '
                         'not found there (map D:/Projekty with setup_pc.py --map-drive, or set ARI_HOME to the server repo)',
                         {'server'}))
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
    out.append(Check('old root', old_root_ok(paths), 'D:/Projekty leads to your repos: ' + (
        'yes' if old_root_ok(paths) else 'no (older tools and notes that name D:/Projekty will not find them)'),
        set(), warn=True))
    return out


AUTOPILOT_REL = ('docs', 'foundation', 'autopilot')
GUARD_SCRIPT_REL = AUTOPILOT_REL + ('tools', 'hooks', 'pre_delete_guard.py')
TASK_NAMES = ('Shiru autopilot restart', 'Shiru autopilot watcher', 'Shiru autopilot orders')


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
                                      'orders, state/orders-open.md; never writes into a chat'}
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
    out = [Check('manifest', not bad, f'Files placed from the bundle: {good} match, {len(bad)} do not'
                 + (f', {not_placed} not placed as files (by design)' if not_placed else ''), {'read'})]
    out += [Check('manifest file', False, '  ' + line, {'read'}) for line in bad]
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
    ap.add_argument('--list', default=str(mb.AUTOPILOT / 'weekend-list.json'), help='the work list (default: ../weekend-list.json)')
    ap.add_argument('--manifest', action='append',
                    help='a bundle\'s MANIFEST.json: check the placed files against it (may be given twice: the first zip '
                         'and the data zip)')
    ap.add_argument('--quick', action='store_true', help='leave out the foundation\'s own check')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    try:
        try:
            cfg = mb.load_config(a.config)
            paths = mb.resolve_paths(cfg)
        except mb.Usage as e:
            print(str(e))
            return 3
        checks = []
        checks += tool_checks(paths)
        checks += repo_checks(paths, a.quick)
        checks += guards_checks(paths)
        checks += rented_checks(paths)
        checks += home_checks(paths)
        checks += delete_guard_checks(paths)
        checks += exact_check_lines(paths)
        checks += kit_checks(paths, cfg)
        checks += task_checks()
        checks += carried_checks(paths)
        for m in a.manifest or []:
            checks += manifest_checks(Path(m), paths, mb.AUTOPILOT / 'state' / 'setup-record.json')
        for c in checks:
            mark = 'ok     ' if c.ok else ('note   ' if c.warn else 'MISSING')
            print(f'{mark} {c.line}')
        print('note    The model: set it to Opus 5.5 (claude-opus-5-5) before the coordinator starts, and for every chat and '
              'helper it starts ("Opus 5.5 runs the weekend", R387). No tool can read which model a chat runs on.')
        stop = mb.AUTOPILOT / 'state' / 'STOP'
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
        print('Matcher versions (the server\'s full check of one): ' + (
            'can run' if not matcher_miss and srv_miss == [] else
            'cannot run: the hidden test set is missing' if matcher_miss else
            'cannot run: the server changes above cannot run'))
        read_miss = missing_for('read')
        print('Read-only items: ' + ('can run' if not read_miss else 'cannot run, missing: ' + '; '.join(c.name for c in read_miss)))
        print('Deploys: no tool deploys. The Coolify sign-in cannot be checked by any tool; only you hold it.')
        need, why = needed_kinds(Path(a.list))
        blocked = [k for k in sorted(need) if missing_for(k)]
        print(f'Verdict ({why}): ' + ('everything needed is here' if not blocked else
              'not ready, missing for ' + ', '.join({'app': 'app items', 'server': 'server items', 'read': 'read-only items'}[k]
                                                   for k in blocked)))
        return 0 if not blocked else 1
    except Exception as e:
        print(f'preflight broke: {type(e).__name__}: {e}')
        return 4


if __name__ == '__main__':
    sys.exit(main())
