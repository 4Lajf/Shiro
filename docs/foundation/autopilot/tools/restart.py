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
    and a restart into a stop that is still on fails) -- or, AT ONCE, the PC
    booted after the coordinator's last heartbeat, or the coordinator's
    session is gone from `claude agents --json` and its log (`claude logs`)
    shows no limit message (a crash, not a usage stop; PLAN-v10 section A).
    The session is known from `chats.py register --name coordinator --id <id>`
    or from the id the restart command printed into state/restart-<n>.log;
    without one only the boot is seen. The boot is read from this PC's clock
    (AUTOPILOT_BOOT_AT overrides; never compared with a set AUTOPILOT_NOW);
  - no restart in the last restart_gap_min (default 60);
  - fewer than 3 restarts are recorded for this weekend (the weekend is the
    list's starting commits);
  - open work remains on the list (an item to do or being done, green or read,
    with fewer than 2 failed tries).
Then it writes a ledger entry (a note, marked as read from the heartbeat file,
placed as done with this restart as its proof), records the restart in
state/restarts.jsonl, and starts the config's restart_command (a list of
arguments, run in restart_cwd, default the app repo) detached, with its output
in state/restart-<n>.log. The coordinator it starts is named: AUTOPILOT_CHAT=
<coordinator_name> (with AUTOPILOT_DIR and SHIRU_POOL_ENV) in the command's
environment and, for a `claude` command, in its settings file
state/chats/<name>.settings.json (added as --settings unless the command names
one), so every kit command the coordinator runs prints its inbox first
(coordinator_command). It never talks to a chat and never reads a chat's
reply.
It sets the stop flag, with the cause in plain words, when the coordinator is
silent again after the third restart, or when the command cannot be started.
The weekly limit (weekly_stop): when two restarts in a row each got no
heartbeat within restart_weekly_check_min (default 15), or the restarted
session's log shows the limit message (config limit_messages, default "usage
limit", "limit reached", "hit your limit", "weekly limit"), it records
weekly_stop (state/weekly_stop.json), runs `report.py build --out
state/report-weekly-stop.md`, sets the stop flag with cause weekly-limit, and
never restarts again this weekend. One silent restart alone is recorded
("silent") and the next restart may follow after restart_gap_min.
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
DEFAULTS = {'restart_after_silent_min': 300, 'restart_gap_min': 60, 'restart_grace_min': 30,
            'restart_weekly_check_min': 15}
LIMIT_MESSAGES = ('usage limit', 'limit reached', 'hit your limit', 'weekly limit')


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
        if (it.get('state') or 'todo') in ('todo', 'doing', 'in_train') and it.get('colour') in ('green', 'read') \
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


def weekly_path():
    return state_dir() / 'weekly_stop.json'


def boot_time():
    """When this PC booted, or None. AUTOPILOT_BOOT_AT overrides; under a set AUTOPILOT_NOW (a practice clock) the real
    boot is never compared. GetTickCount64 is read as an unsigned 64-bit number: ctypes' default (a signed 32-bit int)
    turns 24.9 to 49.7 days of uptime into a negative count, a boot in the future, a restart every hour (council round
    2, seat 1 #5). A boot later than now, or an uptime below zero, is unknown (None)."""
    if os.environ.get('AUTOPILOT_BOOT_AT'):
        return parse_time(os.environ['AUTOPILOT_BOOT_AT'])
    if os.environ.get('AUTOPILOT_NOW'):
        return None
    try:
        now = datetime.now().astimezone()
        if os.name == 'nt':
            import ctypes
            tick = ctypes.windll.kernel32.GetTickCount64
            tick.restype = ctypes.c_ulonglong
            tick.argtypes = []
            ms = tick()
            ms = ms if isinstance(ms, int) else int(ms)
            if ms < 0:
                return None
            boot = now - timedelta(milliseconds=ms)
        else:
            up = float(Path('/proc/uptime').read_text().split()[0])
            if up < 0:
                return None
            boot = now - timedelta(seconds=up)
        return None if boot > now else boot
    except Exception:  # noqa: BLE001
        return None


def coordinator_session(cfg, done):
    """(name, id) of the coordinator's session when known: chats.py's record, or the id the last restart printed."""
    name = cfg.get('coordinator_name') or 'coordinator'
    try:
        import chats
        e = chats.registry(autopilot_dir()).get(name) or {}
        sid = e.get('id') or ''
        if done:
            log = Path(done[-1].get('log') or '')
            if log.is_file():
                sid = chats.started_id(log.read_text(encoding='utf-8', errors='replace')) or sid
        return name, sid
    except Exception:  # noqa: BLE001
        return name, ''


def session_facts(cfg, done):
    """{'known': bool, 'gone': bool|None, 'limit': bool}: whether the coordinator's session still runs and whether its
    log shows the limit message. Nothing is asked of claude when no session is known."""
    name, sid = coordinator_session(cfg, done)
    if not sid:
        return {'known': False, 'gone': None, 'limit': False}
    try:
        import chats
        listing = chats.sessions()
        gone = None if listing is None else not chats.session_running(listing, name, sid)
        code, out, err = chats.run_claude(['logs', sid or name], timeout=60)
        text = (out + err).lower() if code == 0 else ''
        pats = cfg.get('limit_messages') if isinstance(cfg.get('limit_messages'), list) else LIMIT_MESSAGES
        return {'known': True, 'gone': gone, 'limit': any(str(x).lower() in text for x in pats)}
    except Exception:  # noqa: BLE001
        return {'known': False, 'gone': None, 'limit': False}


def decide(t, act=False):
    """{'do': 'restart'|'none'|'blocked'|'stop'|'weekly', 'why': plain line, ...}"""
    cfg = config()
    weekly = read_json(weekly_path(), None)
    if weekly:
        return {'do': 'blocked', 'why': 'no restart: the weekly limit was reached at %s; no restart this weekend'
                % weekly.get('at', '?')}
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
    wl = read_json(autopilot_dir() / 'weekend-list.json', None)
    key = weekend_key(wl)
    hist = [e for e in history() if e.get('weekend') == key]
    done = [e for e in hist if e.get('action') == 'restart']
    last = parse_time(done[-1].get('at')) if done else None
    silent_ns = {e.get('n') for e in hist if e.get('action') == 'silent'}
    if last is not None and beat <= last:
        # no heartbeat since the last restart: is it the weekly limit?
        since = t - last
        facts = session_facts(cfg, done)
        if facts['limit']:
            return {'do': 'weekly', 'why': 'the restarted coordinator\'s log shows the usage limit message: the weekly '
                    'limit is reached', 'key': key}
        if since < timedelta(minutes=minutes(cfg, 'restart_weekly_check_min')):
            return {'do': 'none', 'why': 'no restart: the coordinator was opened again %d min ago; waiting for its heartbeat'
                    % mins(since)}
        n = done[-1].get('n')
        if (n - 1) in silent_ns or (len(done) >= 2 and done[-2].get('n') in silent_ns):
            return {'do': 'weekly', 'why': 'two restarts in a row got no heartbeat within %d min each: the weekly limit '
                    'is reached' % minutes(cfg, 'restart_weekly_check_min'), 'key': key}
        if n not in silent_ns and act:
            record({'at': iso(t), 'action': 'silent', 'weekend': key, 'n': n})
    # a boot or a crash: restart at once (the 300-minute wait is only for a real usage stop)
    fast = None
    boot = boot_time()
    if boot is not None and boot > beat:
        fast = 'the PC booted at %s, after the coordinator\'s last heartbeat' % hhmm(boot)
    elif silent > timedelta(minutes=minutes(cfg, 'restart_weekly_check_min')) and (last is None or beat > last):
        facts = session_facts(cfg, done)
        if facts['known'] and facts['gone'] and not facts['limit']:
            fast = 'the coordinator\'s session is gone and its log shows no limit message (a crash)'
    if not fast and silent <= timedelta(minutes=minutes(cfg, 'restart_after_silent_min')):
        return {'do': 'none', 'why': 'no restart: the coordinator beat %d min ago (a restart comes after %d min of silence)'
                % (mins(silent), minutes(cfg, 'restart_after_silent_min'))}
    left = open_items(wl)
    if not left:
        return {'do': 'none', 'why': 'no restart: no open work is left on the list, so the weekend is finished'}
    base = {'silent_min': mins(silent), 'beat': beat, 'key': key, 'n': len(done) + 1, 'left': left, 'fast': fast}
    if last is not None and t - last < timedelta(minutes=minutes(cfg, 'restart_gap_min')):
        return dict(base, do='none', why='no restart: the last one was %d min ago (at least %d min apart)'
                    % (mins(t - last), minutes(cfg, 'restart_gap_min')))
    if len(done) >= MAX_RESTARTS:
        return dict(base, do='stop', cause='restarts-used',
                    why='the coordinator went silent again after the third restart (at %s); the owner allowed 3, so the '
                        'work stops here' % hhmm(last))
    return dict(base, do='restart', why='restart %d of %d: %s and %d item(s) are open'
                % (len(done) + 1, MAX_RESTARTS, fast or 'the coordinator has been silent for %d min' % mins(silent), len(left)))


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


def coordinator_command(cmd, cfg):
    """The restart command as it is started, and the environment it gets: the coordinator is named (AUTOPILOT_CHAT,
    with AUTOPILOT_DIR and SHIRU_POOL_ENV), so every kit command it runs prints its inbox first. A `claude` command is
    given the coordinator's settings file (state/chats/<name>.settings.json, written now by chats.py) unless it names
    one: a background chat is started by Claude Code's background service and gets its environment from that file,
    not from this process. The variables of a host program (the desktop app) are left out, as chats.py does."""
    import chats
    name = cfg.get('coordinator_name') or 'coordinator'
    adir = autopilot_dir()
    settings = chats.chat_settings(adir, name)
    cmd = list(cmd)
    if Path(cmd[0]).stem.lower() == 'claude' and '--settings' not in cmd:
        cmd = [cmd[0], '--settings', str(settings)] + cmd[1:]
    return cmd, chats.launch_env(adir, name)


def start_detached(cmd, cwd, log_path, env=None):
    log = open(log_path, 'ab')
    try:
        kw = {'cwd': cwd, 'stdin': subprocess.DEVNULL, 'stdout': log, 'stderr': subprocess.STDOUT, 'close_fds': True,
              'env': env}
        if os.name == 'nt':
            kw['creationflags'] = 0x00000008 | 0x00000200  # DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        else:
            kw['start_new_session'] = True
        p = subprocess.Popen(cmd, **kw)
        return p.pid
    finally:
        log.close()


def weekly_stop(d):
    """The weekly limit: weekly_stop recorded, the report built, the stop flag set; no restart again."""
    t = now()
    with open(weekly_path(), 'w', encoding='utf-8', newline='\n') as f:
        json.dump({'at': iso(t), 'why': d['why']}, f, ensure_ascii=False)
        f.write('\n')
    out = state_dir() / 'report-weekly-stop.md'
    try:
        r = subprocess.run([sys.executable, str(TOOLS / 'report.py'), 'build', '--out', str(out)], capture_output=True,
                           text=True, encoding='utf-8', errors='replace',
                           env=dict(os.environ, AUTOPILOT_DIR=str(autopilot_dir())), timeout=600)
        report = 'the report is in %s' % out.as_posix() if r.returncode == 0 else 'report.py failed (exit %d): %s' % (
            r.returncode, ((r.stdout + r.stderr).strip().splitlines() or [''])[-1][:160])
    except (OSError, subprocess.TimeoutExpired) as e:
        report = 'report.py could not run (%s)' % type(e).__name__
    record({'at': iso(t), 'action': 'weekly-stop', 'weekend': d.get('key'), 'why': d['why'], 'report': report})
    stopflag.set_flag('weekly-limit', '%s; %s' % (d['why'], report), by='restart')
    return report


def stop_now(cause, text):
    stopflag.set_flag(cause, text, by='restart')
    record({'at': iso(now()), 'action': 'stop', 'cause': cause, 'text': text})


def cmd_check(a):
    d = decide(now())
    if d['do'] == 'restart':
        print('would restart now: ' + d['why'])
        return 0
    if d['do'] in ('stop', 'weekly'):
        print('would stop the work: ' + d['why'])
        return 2
    print(d['why'])
    return 2 if d['do'] == 'blocked' else 1


def cmd_run(a):
    t = now()
    d = decide(t, act=True)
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
    if d['do'] == 'weekly':
        report = weekly_stop(d)
        print('stopped the work for the weekly limit: %s; %s' % (d['why'], report))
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
        cmd, env = coordinator_command(cmd, cfg)
        pid = start_detached(cmd, cwd, log_path, env)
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
