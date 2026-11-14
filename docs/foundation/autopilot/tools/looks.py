#!/usr/bin/env python
"""The PC lock (PLAN-v10 sections 0 and B: rule 7.1 weakened, R328 changed): looks in a built app and Windows-only runs
take state/pc.lock, which names its holder, so two of them never run on the PC at once.

  looks.py take --who <chat> --why "..." [--wait-min 20]
      takes the lock. It first waits (at most --wait-min, default 20) for the job queue's running upload-heavy and
      `local` jobs (state/boxq/running/*.json of kind local, replay, parity, selftests, suite, compose) to finish;
      after that wait it takes the lock anyway and says how many still run. While the lock is held the job queue
      starts none of those (boxq reads this file). Refused while another live holder has it (exit 1).
  looks.py release --who <chat>
  looks.py run --who <chat> --why "..." [--wait-min 20] -- <command ...>
      takes the lock, runs the command, gives the lock back; the command's exit code is this tool's.
  looks.py status
  looks.py ask <item> <commit> [--who <chat>]
      asks the coordinator (its inbox) for the look of an item on that exact commit; the coordinator records it with
      `train.py record <item> --kind look --commit <commit> --log <file> --seen <picture>`.

The lock {chat, pid, pid_start, at, why} is free again when its holder process no longer runs (a lock taken by
`run`) or, for a lock taken by `take`, when the holder chat's heartbeat (state/chats/<chat>.heartbeat) is older than
45 minutes; never during a heartbeat stop (nobody is handed on during a usage stop).
Exit codes: 0 fine, 1 refused or the lock is held, 2 the stop flag is set (take/run), 3 bad usage, 4 broke.
Environment: AUTOPILOT_DIR, AUTOPILOT_NOW.
"""
import argparse
import json
import os
import subprocess
import sys
import time
from datetime import timedelta
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import chats  # noqa: E402
import train  # noqa: E402

HEAVY_KINDS = ('local', 'replay', 'parity', 'selftests', 'suite', 'compose')
WAIT_MIN = 20


def lock_path(adir):
    d = Path(adir) / 'state'
    d.mkdir(parents=True, exist_ok=True)
    return d / 'pc.lock'


def holder(adir):
    h = train.read_json(lock_path(adir), None)
    return h if isinstance(h, dict) else None


def holder_alive(adir, h):
    """Whether the recorded holder still holds: its process runs (a `run` lock), or its chat's heartbeat is fresh
    (a `take` lock); during a heartbeat stop a lock is never taken away."""
    if h is None:
        return False
    if chats.heartbeat_stop_only(adir):
        return True
    if h.get('mode') == 'run':
        return train.alive(h.get('pid'), h.get('pid_start'))
    at = train.parse_time(h.get('at'))
    beat = chats.heartbeat_at(adir, h.get('chat')) if h.get('chat') else None
    newest = max([t for t in (at, beat) if t is not None], default=None)
    return newest is not None and train.now() - newest <= timedelta(minutes=chats.HEARTBEAT_STALE_MIN)


def heavy_running(adir):
    d = Path(adir) / 'state' / 'boxq' / 'running'
    out = []
    if d.is_dir():
        for p in sorted(d.glob('*.json')):
            job = train.read_json(p, {}) or {}
            if str(job.get('kind')) in HEAVY_KINDS:
                out.append('%s (%s)' % (p.stem, job.get('kind')))
    return out


def take(adir, who, why, wait_min, mode, pid=None):
    """Takes the lock. Returns (ok, plain line)."""
    who = chats.safe_name(who)
    end = time.time() + max(0.0, wait_min) * 60
    want = lock_path(adir).with_name('pc.lock.want')   # while it waits the job queue starts no new heavy job
    try:
        while heavy_running(adir) and time.time() < end:
            want.write_text(train.iso() + ' ' + who + '\n', encoding='utf-8')
            time.sleep(min(15, max(0.5, end - time.time())))
        still = heavy_running(adir)
        p = lock_path(adir)
        with chats.Lock(p):
            h = holder(adir)
            if h is not None and h.get('chat') != who and holder_alive(adir, h):
                return False, 'the PC lock is held by %s since %s (%s)' % (h.get('chat'), h.get('at'), h.get('why'))
            pid = pid or os.getpid()
            train.write_json(p, {'chat': who, 'pid': pid, 'pid_start': train.proc_start(pid), 'at': train.iso(),
                                 'why': ' '.join(str(why).split()), 'mode': mode,
                                 'freed_from': h.get('chat') if h and h.get('chat') != who else None})
    finally:
        try:
            want.unlink()   # only once the lock is written (or refused)
        except OSError:
            pass
    note = ''
    if h is not None and h.get('chat') != who:
        note = '; the stale lock of %s was freed' % h.get('chat')
    if still:
        note += '; %d upload-heavy job(s) still run after the %d-min wait: %s' % (len(still), wait_min, ', '.join(still[:5]))
    return True, 'the PC lock is held by %s%s' % (who, note)


def release(adir, who):
    p = lock_path(adir)
    with chats.Lock(p):
        h = holder(adir)
        if h is None:
            return True, 'the PC lock was free'
        if h.get('chat') != who:
            return False, 'the PC lock is held by %s, not by %s' % (h.get('chat'), who)
        os.remove(str(p))
    return True, 'the PC lock is free'


def cmd_take(adir, a):
    flag = chats.stop_flag(adir)
    if flag:
        print('refused: the work is stopped (%s)' % flag.get('cause'))
        return 2
    ok, line = take(adir, a.who, a.why, a.wait_min, 'take')
    print(line if ok else 'refused: ' + line)
    return 0 if ok else 1


def cmd_release(adir, a):
    ok, line = release(adir, chats.safe_name(a.who))
    print(line if ok else 'refused: ' + line)
    return 0 if ok else 1


def cmd_run(adir, a):
    flag = chats.stop_flag(adir)
    if flag:
        print('refused: the work is stopped (%s)' % flag.get('cause'))
        return 2
    cmd = list(a.command or [])
    if cmd and cmd[0] == '--':
        cmd = cmd[1:]
    if not cmd:
        print('bad usage: give the command after --')
        return 3
    ok, line = take(adir, a.who, a.why, a.wait_min, 'run')
    if not ok:
        print('refused: ' + line)
        return 1
    print(line)
    try:
        r = subprocess.run(cmd)
        code = r.returncode
    except OSError as e:
        print('the command could not be started: %s' % e)
        code = 4
    finally:
        release(adir, chats.safe_name(a.who))
    return code


def cmd_status(adir, a):
    h = holder(adir)
    if h is None:
        print('the PC lock is free')
    else:
        print('the PC lock is held by %s since %s (%s)%s' % (h.get('chat'), h.get('at'), h.get('why'),
                                                         '' if holder_alive(adir, h) else '; its holder is gone, so the next take frees it'))
    heavy = heavy_running(adir)
    print('upload-heavy jobs running: %s' % (', '.join(heavy) if heavy else 'none'))
    return 0


def cmd_ask(adir, a):
    who = a.who or os.environ.get('AUTOPILOT_CHAT') or 'a chat'
    chats.inbox_add(adir, train.coordinator_name(adir), 'item %s asks for its look on commit %s; record it with '
                    '`train.py record %s --kind look --commit %s --log <file> --seen <picture>`' % (a.item, a.commit, a.item, a.commit),
                    who)
    print('asked the coordinator for the look of item %s on %s' % (a.item, a.commit[:12]))
    return 0


def main(argv=None):
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass
    ap = argparse.ArgumentParser(prog='looks.py', description='The PC lock for looks and Windows-only runs.')
    ap.add_argument('--root')
    sub = ap.add_subparsers(dest='cmd')
    s = sub.add_parser('take')
    s.add_argument('--who', required=True)
    s.add_argument('--why', required=True)
    s.add_argument('--wait-min', type=float, default=WAIT_MIN)
    s = sub.add_parser('release')
    s.add_argument('--who', required=True)
    s = sub.add_parser('run')
    s.add_argument('--who', required=True)
    s.add_argument('--why', required=True)
    s.add_argument('--wait-min', type=float, default=WAIT_MIN)
    s.add_argument('command', nargs=argparse.REMAINDER)
    sub.add_parser('status')
    s = sub.add_parser('ask')
    s.add_argument('item')
    s.add_argument('commit')
    s.add_argument('--who')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    adir = chats.autopilot_dir(a.root)
    chats.print_inbox(adir)
    try:
        return {'take': cmd_take, 'release': cmd_release, 'run': cmd_run, 'status': cmd_status, 'ask': cmd_ask}[a.cmd](adir, a)
    except ValueError as e:
        print('bad usage: %s' % e)
        return 3
    except Exception as e:  # noqa: BLE001
        print('the PC lock tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
