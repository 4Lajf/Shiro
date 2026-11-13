#!/usr/bin/env python
"""Starting the coordinator again after a usage stop (guardrail G10, the owner's
choice 4: "a small program may open the coordinator again after a usage stop,
at most 3 times"). Meant to be run by the PC's scheduler every 15 minutes.

  restart.py check     decide and say; changes nothing
  restart.py run       decide and act
  restart.py status    the restarts of this weekend, the heartbeat, the stop flag

It starts the coordinator again only when ALL of these hold:
  - the stop flag (state/STOP) is not set, and the owner's STOP file is not on
    the control branch (read from the copy git already has; this tool never
    fetches);
  - the coordinator's heartbeat (state/heartbeat.json) is older than
    restart_after_silent_min (default 300: a usage stop lasts 3.5 to 4.5 hours,
    and a restart into a stop that is still on fails);
  - no restart in the last restart_gap_min (default 60);
  - fewer than 3 restarts are recorded for this weekend (the weekend is the
    list's starting commits);
  - open work remains on the list (an item to do or being done, green or read,
    with fewer than 2 failed tries).
Then it writes a ledger entry (a note, marked as read from the heartbeat file,
placed as done with this restart as its proof), records the restart in
state/restarts.jsonl, and starts the config's restart_command (a list of
arguments, run in restart_cwd, default the app repo) detached, with its output
in state/restart-<n>.log. It never talks to a chat and never reads a chat's
reply.
It sets the stop flag, with the cause in plain words, when the coordinator is
silent again after the third restart, when a restart was followed by silence
(no heartbeat within restart_grace_min, default 30, after it), or when the
command cannot be started.
With no restart_command in the config, run only records "would restart" and
exits 3.

Opt-in (off when absent): "restart_through_silence_stop": true lets a stop
flag whose cause is exactly "heartbeat" (the watcher's stop for the
coordinator's silence, which is the usage stop itself) not block a restart; the
flag stays set and the coordinator that starts must lift it.

Exit codes: run: 0 restarted, 1 nothing to do, 2 the work is stopped (or this
run stopped it), 3 no restart_command (recorded "would restart") or bad usage,
4 the tool itself broke. check: 0 would restart, 1 would not, 2 stopped or
would stop. status: 0.
Environment: AUTOPILOT_DIR (the autopilot folder), AUTOPILOT_NOW (an ISO time
for the clock), AUTOPILOT_APP_REPO (the app repo).
"""
import argparse
import io
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402  (the kit's one clock: AUTOPILOT_NOW when set)

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import stopflag  # noqa: E402

MAX_RESTARTS = 3
DEFAULTS = {'restart_after_silent_min': 300, 'restart_gap_min': 60, 'restart_grace_min': 30}


# ---- small helpers (repeated in each tool on purpose: no shared module) ----

def autopilot_dir():
    return Path(os.environ.get('AUTOPILOT_DIR') or TOOLS.parent)


def state_dir():
    d = autopilot_dir() / 'state'
    d.mkdir(parents=True, exist_ok=True)
    return d


def config():
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        p = autopilot_dir() / name
        if p.exists():
            try:
                part = json.loads(p.read_text(encoding='utf-8'))
                if isinstance(part, dict):
                    cfg.update({k: v for k, v in part.items() if v not in (None, '')})
            except ValueError:
                pass
    return cfg


def now():
    return clock.now()


def iso(t):
    return t.isoformat(timespec='seconds')


def parse_time(text):
    try:
        t = datetime.fromisoformat(str(text).replace('Z', '+00:00'))
        return t if t.tzinfo else t.astimezone()
    except (TypeError, ValueError):
        return None


def hhmm(t):
    return t.astimezone().strftime('%d %b %H:%M')


def mins(delta):
    return int(delta.total_seconds() // 60)


def read_json(path, default):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except (FileNotFoundError, ValueError):
        return default


def app_repo(cfg):
    return os.environ.get('AUTOPILOT_APP_REPO') or cfg.get('app_repo') or str(TOOLS.parents[3])


def minutes(cfg, key):
    try:
        v = float(cfg.get(key, DEFAULTS[key]))
        return v if v > 0 else float(DEFAULTS[key])
    except (TypeError, ValueError):
        return float(DEFAULTS[key])


# ---- what the files say ----

def weekend_key(wl):
    base = (wl or {}).get('base') or {}
    return 'app %s, server %s' % (base.get('app') or '-', base.get('server') or '-')


def open_items(wl):
    out = []
    for it in (wl or {}).get('items', []):
        if (it.get('state') or 'todo') in ('todo', 'doing') and it.get('colour') in ('green', 'read') \
                and int(it.get('attempts') or 0) < 2:
            out.append(str(it.get('id')))
    return out


def history():
    p = state_dir() / 'restarts.jsonl'
    out = []
    if p.exists():
        for line in p.read_text(encoding='utf-8').splitlines():
            try:
                e = json.loads(line)
                if isinstance(e, dict):
                    out.append(e)
            except ValueError:
                pass
    return out


def record(entry):
    p = state_dir() / 'restarts.jsonl'
    with stopflag.Lock(p):
        with open(p, 'a', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(entry, ensure_ascii=False) + '\n')


def owner_stop(cfg):
    """True when the owner's STOP file is on the control branch git already has (no fetch)."""
    remote = cfg.get('remote', 'origin')
    try:
        r = subprocess.run(['git', '-C', app_repo(cfg), 'cat-file', '-e', 'refs/remotes/%s/control:STOP' % remote],
                           capture_output=True, timeout=30)
        return r.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def decide(t):
    """{'do': 'restart'|'none'|'blocked'|'stop', 'why': plain line, ...}"""
    cfg = config()
    flag = stopflag.read_flag()
    through = cfg.get('restart_through_silence_stop') is True
    if flag is not None and not (through and flag.get('cause') == 'heartbeat'):
        return {'do': 'blocked', 'why': 'no restart: the work is stopped (%s: %s)' % (flag.get('cause'), flag.get('text'))}
    if owner_stop(cfg):
        return {'do': 'blocked', 'why': 'no restart: the owner put a STOP file on the control branch'}
    beat = parse_time((read_json(state_dir() / 'heartbeat.json', {}).get('coordinator') or {}).get('at'))
    if beat is None:
        return {'do': 'none', 'why': 'no restart: the coordinator has never written its heartbeat, so nothing was running'}
    silent = t - beat
    if silent <= timedelta(minutes=minutes(cfg, 'restart_after_silent_min')):
        return {'do': 'none', 'why': 'no restart: the coordinator beat %d min ago (a restart comes after %d min of silence)'
                % (mins(silent), minutes(cfg, 'restart_after_silent_min'))}
    wl = read_json(autopilot_dir() / 'weekend-list.json', None)
    left = open_items(wl)
    if not left:
        return {'do': 'none', 'why': 'no restart: no open work is left on the list, so the weekend is finished'}
    key = weekend_key(wl)
    done = [e for e in history() if e.get('action') == 'restart' and e.get('weekend') == key]
    last = parse_time(done[-1].get('at')) if done else None
    base = {'silent_min': mins(silent), 'beat': beat, 'key': key, 'n': len(done) + 1, 'left': left}
    if last is not None and beat <= last:
        since = t - last
        if since >= timedelta(minutes=minutes(cfg, 'restart_grace_min')):
            return dict(base, do='stop', cause='restart-silent',
                        why='the coordinator was opened again at %s and has written no heartbeat in the %d min since; '
                            'the usage stop may still be on, or the start failed (see state/restart-%d.log)'
                            % (hhmm(last), mins(since), len(done)))
        return dict(base, do='none', why='no restart: the coordinator was opened again %d min ago; waiting for its heartbeat'
                    % mins(since))
    if last is not None and t - last < timedelta(minutes=minutes(cfg, 'restart_gap_min')):
        return dict(base, do='none', why='no restart: the last one was %d min ago (at least %d min apart)'
                    % (mins(t - last), minutes(cfg, 'restart_gap_min')))
    if len(done) >= MAX_RESTARTS:
        return dict(base, do='stop', cause='restarts-used',
                    why='the coordinator went silent again after the third restart (at %s); the owner allowed 3, so the '
                        'work stops here' % hhmm(last))
    return dict(base, do='restart', why='restart %d of %d: the coordinator has been silent for %d min and %d item(s) are open'
                % (len(done) + 1, MAX_RESTARTS, mins(silent), len(left)))


# ---- acting ----

def ledger_note(d):
    tool = TOOLS / 'ledger.py'
    env = dict(os.environ, AUTOPILOT_DIR=str(autopilot_dir()))
    text = ('The coordinator had been silent for %d min (its last heartbeat %s); restart.py opened it again '
            '(restart %d of %d).' % (d['silent_min'], hhmm(d['beat']), d['n'], MAX_RESTARTS))
    r = subprocess.run([sys.executable, str(tool), 'add', '--who', 'restart', '--kind', 'note', '--text', text,
                        '--source', 'restart.py run', '--read-from', str(state_dir() / 'heartbeat.json')],
                       capture_output=True, text=True, encoding='utf-8', errors='replace',
                       env=env, timeout=120)
    eid = r.stdout.strip().splitlines()[0] if r.returncode == 0 and r.stdout.strip() else ''
    if not eid:
        return None, (r.stdout + r.stderr).strip().splitlines()[:1]
    return eid, None


def ledger_close(eid):
    """Marks the restart's entry done, its proof the restart record (which now exists)."""
    r = subprocess.run([sys.executable, str(TOOLS / 'ledger.py'), 'set', eid, '--state', 'done', '--ref',
                        str(state_dir() / 'restarts.jsonl')], capture_output=True, text=True,
                       encoding='utf-8', errors='replace', env=dict(os.environ, AUTOPILOT_DIR=str(autopilot_dir())),
                       timeout=120)
    return r.returncode == 0, (r.stdout + r.stderr).strip()


def start_detached(cmd, cwd, log_path):
    log = open(log_path, 'ab')
    try:
        kw = {'cwd': cwd, 'stdin': subprocess.DEVNULL, 'stdout': log, 'stderr': subprocess.STDOUT, 'close_fds': True}
        if os.name == 'nt':
            kw['creationflags'] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        else:
            kw['start_new_session'] = True
        p = subprocess.Popen(cmd, **kw)
        return p.pid
    finally:
        log.close()


def stop_now(cause, text):
    stopflag.set_flag(cause, text, by='restart')
    record({'at': iso(now()), 'action': 'stop', 'cause': cause, 'text': text})


def cmd_check(a):
    d = decide(now())
    if d['do'] == 'restart':
        print('would restart now: ' + d['why'])
        return 0
    if d['do'] == 'stop':
        print('would stop the work: ' + d['why'])
        return 2
    print(d['why'])
    return 2 if d['do'] == 'blocked' else 1


def cmd_run(a):
    t = now()
    d = decide(t)
    if d['do'] == 'blocked':
        print(d['why'])
        return 2
    if d['do'] == 'none':
        print(d['why'])
        return 1
    if d['do'] == 'stop':
        stop_now(d['cause'], d['why'])
        print('stopped the work: ' + d['why'])
        return 2
    cfg = config()
    cmd = cfg.get('restart_command')
    if not (isinstance(cmd, list) and cmd and all(isinstance(x, str) and x for x in cmd)):
        record({'at': iso(t), 'action': 'would-restart', 'weekend': d['key'], 'n': d['n'], 'why': d['why']})
        print('would restart now (%s), but no restart_command is configured; recorded, nothing started' % d['why'])
        return 3
    eid, err = ledger_note(d)
    if eid is None:
        print('no restart: the ledger entry could not be written (%s); nothing was started' % ('; '.join(err) or 'no reason given'))
        return 4
    cwd = cfg.get('restart_cwd') or app_repo(cfg)
    log_path = state_dir() / ('restart-%d.log' % d['n'])
    try:
        pid = start_detached(cmd, cwd, log_path)
    except (OSError, ValueError) as e:
        record({'at': iso(t), 'action': 'restart-failed', 'weekend': d['key'], 'n': d['n'], 'error': type(e).__name__})
        text = 'the restart command could not be started (%s: %s)' % (type(e).__name__, e)
        stop_now('restart-failed', text)
        print('stopped the work: ' + text)
        return 2
    record({'at': iso(t), 'action': 'restart', 'weekend': d['key'], 'n': d['n'], 'pid': pid, 'ledger': eid,
            'log': log_path.as_posix(), 'program': Path(cmd[0]).name, 'silent_min': d['silent_min']})
    closed, why = ledger_close(eid)
    print('restarted the coordinator: %s; ledger %s%s; its output goes to %s' % (
        d['why'], eid, '' if closed else ' (still open: %s)' % why[:120], log_path.as_posix()))
    return 0


def cmd_status(a):
    t = now()
    cfg = config()
    flag = stopflag.read_flag()
    print('stop flag: ' + ('set (%s: %s)' % (flag.get('cause'), flag.get('text')) if flag else 'not set'))
    beat = parse_time((read_json(state_dir() / 'heartbeat.json', {}).get('coordinator') or {}).get('at'))
    print('coordinator heartbeat: ' + ('%d min ago (%s)' % (mins(t - beat), hhmm(beat)) if beat else 'never written'))
    wl = read_json(autopilot_dir() / 'weekend-list.json', None)
    key = weekend_key(wl)
    hist = [e for e in history() if e.get('weekend') == key]
    done = [e for e in hist if e.get('action') == 'restart']
    print('restarts this weekend: %d of %d%s' % (len(done), MAX_RESTARTS,
                                                 ('; the last at %s' % hhmm(parse_time(done[-1]['at']))) if done and parse_time(done[-1].get('at')) else ''))
    would = [e for e in hist if e.get('action') == 'would-restart']
    if would:
        print('times it would have restarted but had no command: %d' % len(would))
    cmd = cfg.get('restart_command')
    print('restart command: ' + ('set (starts %s)' % Path(cmd[0]).name if isinstance(cmd, list) and cmd else 'not set'))
    print('open items on the list: %d' % len(open_items(wl)))
    return 0


def main(argv=None):
    stopflag.utf8_output()
    ap = argparse.ArgumentParser(prog='restart.py', description='Starts the coordinator again after a usage stop, at most 3 times a weekend.')
    sub = ap.add_subparsers(dest='cmd')
    sub.add_parser('check', help='decide and say; changes nothing')
    sub.add_parser('run', help='decide and act')
    sub.add_parser('status', help='restarts of this weekend, heartbeat, stop flag')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    try:
        return {'check': cmd_check, 'run': cmd_run, 'status': cmd_status}[a.cmd](a)
    except Exception as e:  # noqa: BLE001 - one plain line, then exit 4
        print('the restart tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
