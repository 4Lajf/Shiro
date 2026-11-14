"""The live part of preflight.py: what a file check cannot prove. preflight.py runs these unless --offline is given; with
--offline each is a MISSING line ("not checked"), so a start is never judged ready without them.

1. Claude's sign-in: one real `claude -p` answer (the word "ready") from the weekend's model. Every chat needs it.
2. Rented-machine credit: for each account of config "rented_accounts" (default a5, a6; key files from pool.env's
   SHIRU_POOL_KEYFILES) the server repo's rented-machine Python runs credit_probe.py, which starts one 1-core throwaway
   machine and deletes it at once (the provider shows no credit to a key; an account out of credit still answers reads).
   No account with credit: MISSING for server work. Some without: a note line naming each.
3. Free room: the system drive against disk_min_gb_system (15 GB) and the drive of the repos against disk_min_gb_data
   (40 GB), the watcher's own floors (watcher.py check 11): under either the watcher stops all work.
4. One real background chat writes its heartbeat: `chats.py start preflight --prompt ...` starts it (its settings file
   carries the heartbeat hook), this waits up to 5 minutes for state/chats/<name>.heartbeat to be written after the start,
   then `chats.py stop <name>`. Without a heartbeat the watcher takes every worker chat for silent and stops it.
5. Each repo's weekend line on GitHub (git ls-remote, read-only) stands at the list's starting commit, or at a landing
   the train logged: not there or elsewhere is MISSING (after the set-up a next step: pushed after set-base);
   unreachable is a note.
Keys are never read here: credit_probe.py reads them inside the rented-machine Python and prints none.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

MODEL = 'claude-opus-5-5'                 # R387: "Opus 5.5 runs the weekend"
SIGNIN_PROMPT = 'Reply with exactly one word: ready'
DEFAULT_ACCOUNTS = ('a5', 'a6')
DISK_FLOORS = {'disk_min_gb_system': 15, 'disk_min_gb_data': 40}   # watcher.py LIMITS
HEARTBEAT_WAIT_S = 300
CHAT_PROMPT = ('Ignore any other conversation or user messages; do only this task. This is the readiness check of the '
               'weekend kit. Run the shell command `echo preflight-heartbeat` once with your shell tool, reply "done" '
               'and stop. Change no file.')
ALL_KINDS = {'app', 'server', 'read'}


def run_full(cmd, timeout=60, cwd=None, env=None):
    """(exit code, the whole output) or (None, why it could not start)."""
    try:
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, cwd=cwd, env=env,
                           encoding='utf-8', errors='replace', stdin=subprocess.DEVNULL)
    except FileNotFoundError:
        return None, 'not installed'
    except subprocess.TimeoutExpired:
        return None, f'did not answer within {timeout} s'
    except OSError as e:
        return None, str(e)
    return r.returncode, (r.stdout or '') + (r.stderr or '')


def claude_cmd():
    """AUTOPILOT_CLAUDE (a JSON list or one path, as chats.py reads it), else claude on the PATH, else ~/.local/bin."""
    raw = os.environ.get('AUTOPILOT_CLAUDE')
    if raw:
        try:
            v = json.loads(raw)
            if isinstance(v, list) and v and all(isinstance(x, str) for x in v):
                return v
        except ValueError:
            pass
        return [raw]
    found = shutil.which('claude') or shutil.which('claude.exe')
    local = Path.home() / '.local' / 'bin' / ('claude.exe' if os.name == 'nt' else 'claude')
    return [found or (str(local) if local.is_file() else 'claude')]


def first_line(text):
    return next((l.strip() for l in (text or '').splitlines() if l.strip()), '')


def signin_check(Check, runner=None):
    code, out = (runner or run_full)(claude_cmd() + ['-p', SIGNIN_PROMPT, '--model', MODEL], timeout=180)
    ok = code == 0 and 'ready' in (out or '').lower()
    line = 'Claude\'s sign-in (one real "claude -p" answer from %s): ' % MODEL + (
        'answered' if ok else 'NO answer (%s). Sign in with "claude" in a terminal (/login), then run this again'
        % (f'exit {code}: {first_line(out)[:160]}' if code is not None else out))
    return Check('claude sign-in', ok, line, set(ALL_KINDS))


def pool_keyfiles(ap_dir: Path) -> dict:
    """{account: key file name} from pool.env's SHIRU_POOL_KEYFILES (a5:key-5,a6:key-6), or {}."""
    try:
        text = (Path(ap_dir) / 'pool.env').read_text(encoding='utf-8')
    except OSError:
        return {}
    m = re.search(r'(?m)^\s*SHIRU_POOL_KEYFILES\s*=\s*(\S+)', text)
    out = {}
    for part in (m.group(1).split(',') if m else []):
        a, _, f = part.partition(':')
        if a and f:
            out[a.strip()] = f.strip()
    return out


def credit_checks(Check, paths, cfg, ap_dir, py: Path, secrets: Path, runner=None) -> list:
    accounts = [str(a) for a in (cfg.get('rented_accounts') or DEFAULT_ACCOUNTS)]
    files = pool_keyfiles(ap_dir)
    probe = Path(__file__).resolve().parent / 'credit_probe.py'
    if not Path(py).is_file():
        return [Check('rented credit', False, 'Rented-machine credit: not checked (the rented-machine tool\'s Python is '
                      'missing; setup_pc.py makes it)', {'server'})]
    specs = [f'{a}:{files.get(a) or "key-" + a.lstrip("a")}' for a in accounts]
    code, out = (runner or run_full)([str(py), str(probe), '--secrets', str(secrets), *specs], timeout=240 * len(specs))
    said = {}
    for l in (out or '').splitlines():
        parts = l.strip().split(' ', 1)
        if len(parts) == 2 and parts[0] in accounts:
            said.setdefault(parts[0], []).append(parts[1])
    good, bad, left = [], [], []
    for a in accounts:
        lines = said.get(a) or []
        if any(x.startswith('ok') for x in lines):
            good.append(a)
        else:
            bad.append(f'{a} ' + ('has no key file' if 'nokey' in lines else
                                  (lines[0] if lines else f'gave no answer (exit {code}: {first_line(out)[:120]})')))
        left += [f'{a} {x}' for x in lines if x.startswith('undeleted')]
    out_lines = []
    if good:
        out_lines.append(Check('rented credit', True, 'Rented-machine credit: a throwaway machine started and was deleted '
                               f'on {", ".join(good)}', {'server'}))
    else:
        out_lines.append(Check('rented credit', False, 'Rented-machine credit: NO account started a machine ('
                               + '; '.join(bad) + '). Every rented job and the matcher\'s full check would wait; the owner '
                               'adds credit or a new account', {'server'}))
    if good and bad:
        out_lines.append(Check('rented credit some', False, 'Rented-machine credit: ' + '; '.join(bad) +
                               ' (work goes to the other account)', set(), warn=True))
    for x in left:
        out_lines.append(Check('rented credit leftover', False, f'Rented-machine credit: the throwaway machine of {x} was '
                               'not deleted (label job=preflight-credit; it stops itself after 5 minutes)', set(), warn=True))
    return out_lines


def free_gb(path) -> float:
    p = Path(path)
    while not p.exists() and p.parent != p:
        p = p.parent
    return shutil.disk_usage(str(p)).free / 1e9


def disk_checks(Check, paths, cfg, measure=None) -> list:
    measure = measure or free_gb
    system = os.environ.get('SystemDrive', '')
    system = (system + os.sep) if system else os.path.abspath(os.sep)
    data = os.path.splitdrive(os.path.abspath(paths['app']))[0] + os.sep if os.name == 'nt' else str(Path(paths['app']))
    out = []
    for key, where, what in (('disk_min_gb_system', system, 'the system drive'),
                             ('disk_min_gb_data', data, 'the drive of the repos')):
        floor = float(cfg.get(key) or DISK_FLOORS[key])
        try:
            free = measure(where)
        except OSError as e:
            out.append(Check(key, False, f'Free room on {what} ({where}): could not be read ({type(e).__name__})',
                             set(ALL_KINDS)))
            continue
        ok = free >= floor
        out.append(Check(key, ok, f'Free room on {what} ({where}): {free:.0f} GB ' + (
            f'(the watcher stops the work under {floor:.0f} GB)' if ok else
            f'is under {floor:.0f} GB ({key}): the watcher would stop all work at its first round; free room first'),
            set(ALL_KINDS)))
    return out


def heartbeat_check(Check, paths, ap_dir, runner=None, wait_s=HEARTBEAT_WAIT_S, poll_s=5.0, sleep=time.sleep,
                    clock=time.time) -> Check:
    tool = Path(ap_dir) / 'tools' / 'chats.py'
    if not tool.is_file():
        tool = Path(__file__).resolve().parent / 'chats.py'
    env = dict(os.environ, AUTOPILOT_DIR=str(ap_dir))
    run = runner or run_full
    t0 = clock()
    code, out = run([sys.executable, str(tool), 'start', 'preflight', '--prompt', CHAT_PROMPT], timeout=240,
                    cwd=str(paths['app']), env=env)
    m = re.search(r'(?m)^started (\S+)', out or '')
    if code != 0 or not m:
        return Check('chat heartbeat', False, 'A real background chat writes its heartbeat: NOT checked, chats.py start '
                     f'failed (exit {code}: {first_line(out)[:160]})', set(ALL_KINDS))
    name = m.group(1)
    hb = Path(ap_dir) / 'state' / 'chats' / f'{name}.heartbeat'
    seen = None
    while clock() - t0 < wait_s:
        try:
            if hb.is_file() and hb.stat().st_mtime >= t0 - 1:
                seen = clock() - t0
                break
        except OSError:
            pass
        sleep(poll_s)
    scode, sout = run([sys.executable, str(tool), 'stop', name], timeout=180, cwd=str(paths['app']), env=env)
    stopped = '' if scode == 0 else f'; it could not be confirmed stopped ({first_line(sout)[:120]}): chats.py stop {name}'
    if seen is None:
        return Check('chat heartbeat', False, f'A real background chat writes its heartbeat: NO ({name} wrote no '
                     f'{hb.name} within {wait_s // 60:.0f} min{stopped}). The watcher would stop every worker chat as '
                     'silent', set(ALL_KINDS))
    return Check('chat heartbeat', True, f'A real background chat writes its heartbeat: yes ({name}, after {seen:.0f} s'
                 f'{stopped or "; stopped"})', set(ALL_KINDS))


def weekend_line_checks(Check, paths, cfg, ap_dir, runner=None) -> list:
    """For each repo: the weekend line on GitHub (git ls-remote, read-only) stands at the list's starting commit, or at a
    commit the train's landing log names (once work has landed). Not there, or elsewhere, is MISSING: the train's first
    landing finds no remote tip and stops the work (council round 2, seat 1 #3). Unreachable is a note."""
    run = runner or run_full
    out = []
    remote = cfg.get('remote') or 'origin'
    weekend = cfg.get('weekend_branch') or 'weekend'
    try:
        base = json.loads((Path(ap_dir) / 'weekend-list.json').read_text(encoding='utf-8')).get('base') or {}
    except (OSError, ValueError, AttributeError):
        base = {}
    for key, kinds in (('app', {'app', 'read'}), ('server', {'server'})):
        name = f'weekend line {key}'
        label = f'The {key} repo\'s {weekend} line on GitHub'
        start = str(base.get(key) or '').strip()
        if not start or not paths.get(key):
            out.append(Check(name, False, f'{label}: not checked (the list names no starting commit for it yet)', kinds))
            continue
        repo = str(paths[key])
        code, full = run(['git', '-C', repo, 'rev-parse', '--verify', '--quiet', start + '^{commit}'])
        full = first_line(full) if code == 0 and first_line(full) else start
        code, said = run(['git', '-C', repo, 'ls-remote', '--exit-code', remote, 'refs/heads/' + weekend], timeout=60)
        first = first_line(said)
        if code == 2:
            out.append(Check(name, False, f'{label}: not there (push it after set-base: git -C "{Path(repo).as_posix()}" '
                             f'push {remote} {weekend}; the push guard takes this first push only at the starting commit)',
                             kinds))
            continue
        if code != 0 or not first:
            out.append(Check(name, False, f'{label}: could not be read ({first[:120] or "no answer"}); not checked', kinds,
                             warn=True))
            continue
        tip = first.split()[0]
        landed = set()
        log = Path(ap_dir) / 'state' / 'train' / f'{key}.landings.jsonl'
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


def rented_places(pf, paths):
    """(the rented-machine Python, the key folder) exactly as preflight.rented_checks finds them."""
    senv = pf.settings_env(paths['home'])
    found, _how, _wrong = pf.server_var('ARI_HOME', paths, senv)
    ari = found or Path(senv.get('ARI_HOME') or os.environ.get('ARI_HOME') or (pf.OLD_ROOT + '/anime-release-index'))
    secrets = Path(senv.get('ARI_SECRETS_DIR') or os.environ.get('ARI_SECRETS_DIR') or (ari / '.local' / 'daytona'))
    py = Path(paths['server']) / '.local' / 'daytona' / 'venv' / ('Scripts/python.exe' if os.name == 'nt' else 'bin/python')
    return py, secrets


def preflight_lines(pf, paths, cfg, ap_dir, offline=False) -> list:
    py, secrets = rented_places(pf, paths)
    return live_checks(pf.Check, paths, cfg, ap_dir, py, secrets, offline)


def live_checks(Check, paths, cfg, ap_dir, py, secrets, offline=False) -> list:
    if offline:
        return [Check(n, False, f'{label}: not checked (--offline)', kinds) for n, label, kinds in (
            ('claude sign-in', 'Claude\'s sign-in (one real "claude -p" answer)', set(ALL_KINDS)),
            ('rented credit', 'Rented-machine credit', {'server'}),
            ('chat heartbeat', 'A real background chat writes its heartbeat', set(ALL_KINDS)),
            ('weekend line app', 'The app repo\'s weekend line on GitHub', {'app', 'read'}),
            ('weekend line server', 'The server repo\'s weekend line on GitHub', {'server'}))] \
            + disk_checks(Check, paths, cfg)
    out = [signin_check(Check)]
    out += credit_checks(Check, paths, cfg, ap_dir, py, secrets)
    out += disk_checks(Check, paths, cfg)
    out += weekend_line_checks(Check, paths, cfg, ap_dir)
    if out[0].ok:
        out.append(heartbeat_check(Check, paths, ap_dir))
    else:
        out.append(Check('chat heartbeat', False, 'A real background chat writes its heartbeat: not checked (no Claude '
                         'sign-in)', set(ALL_KINDS)))
    return out
