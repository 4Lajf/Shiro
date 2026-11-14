"""Heartbeats and the inbox of a chat, and a wrapper that keeps the heartbeat going while a long command runs.

Usage:
  hb.py [--chat NAME] [--every 60] -- <command> [args...]   run the command; write the chat's heartbeat at the start
                                                            and every --every seconds while it runs; exit with its code
  hb.py beat [--chat NAME]                                  write the heartbeat once
  hb.py inbox [--chat NAME]                                 print the chat's waiting inbox lines (and mark them read)

The chat's name is --chat, else the environment's AUTOPILOT_CHAT (set when the coordinator starts the chat). The heartbeat
is state/chats/<name>.heartbeat (one line: the time, with its offset); it prints nothing. The inbox is
state/chats/<name>.inbox (one line per message, written by the kit's tools); every kit command a chat runs prints the
waiting lines first ("inbox: ..."), and printed lines move to <name>.inbox.read, so each is shown once.

Exit codes: the command's own code (wrapper); 0 fine, 3 bad usage, 4 the tool itself broke.
Other tools import this file: chat_name(), beat(), take_inbox(), print_inbox().
Environment: AUTOPILOT_DIR overrides the autopilot folder; AUTOPILOT_NOW overrides the clock (tests).
"""
import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import clock  # noqa: E402
import stopflag  # noqa: E402  (its Lock: holder's pid and start time, stale after 120 s)

NAME_RE = re.compile(r'^[A-Za-z0-9._-]{1,80}$')


def chats_dir(adir=None):
    d = Path(adir or stopflag.autopilot_dir()) / 'state' / 'chats'
    d.mkdir(parents=True, exist_ok=True)
    return d


def chat_name(explicit=None):
    """The chat's name: the one given, else AUTOPILOT_CHAT; None when neither names a valid one."""
    name = (explicit or os.environ.get('AUTOPILOT_CHAT') or '').strip()
    return name if NAME_RE.match(name) else None


def beat(name, adir=None):
    """Writes state/chats/<name>.heartbeat (the time only). Returns the path, or None without a name."""
    if not name:
        return None
    p = chats_dir(adir) / (name + '.heartbeat')
    tmp = p.with_name(p.name + '.tmp%d' % os.getpid())
    tmp.write_text(clock.iso_now() + '\n', encoding='utf-8', newline='\n')
    os.replace(str(tmp), str(p))
    return p


def take_inbox(name, adir=None):
    """The waiting inbox lines of the chat, oldest first; they move to <name>.inbox.read so each is shown once."""
    if not name:
        return []
    d = chats_dir(adir)
    box = d / (name + '.inbox')
    if not box.exists():
        return []
    with stopflag.Lock(box):
        try:
            text = box.read_text(encoding='utf-8')
        except OSError:
            return []
        lines = [line for line in text.splitlines() if line.strip()]
        if lines:
            with open(str(d / (name + '.inbox.read')), 'a', encoding='utf-8', newline='\n') as f:
                stamp = clock.iso_now()
                for line in lines:
                    f.write(json.dumps({'shown': stamp, 'line': line}, ensure_ascii=False) + '\n')
        box.write_text('', encoding='utf-8', newline='\n')
    return lines


def print_inbox(name, adir=None, out=None):
    out = out or sys.stdout
    lines = take_inbox(name, adir)
    for line in lines:
        out.write('inbox: %s\n' % line)
    if lines:
        out.flush()
    return lines


def run_with_beat(argv, name, every=60.0, adir=None):
    """Runs argv, writing the heartbeat at the start and every `every` seconds until it ends; returns its exit code."""
    beat(name, adir)
    try:
        proc = subprocess.Popen(argv)
    except OSError as e:
        print('the command could not be started: %s' % e)
        return 127
    while True:
        try:
            return proc.wait(timeout=every)
        except subprocess.TimeoutExpired:
            beat(name, adir)
        except KeyboardInterrupt:
            proc.terminate()
            return proc.wait()


def main(argv=None):
    stopflag.utf8_output()
    argv = list(sys.argv[1:] if argv is None else argv)
    command = []
    if '--' in argv:
        i = argv.index('--')
        argv, command = argv[:i], argv[i + 1:]
    ap = argparse.ArgumentParser(prog='hb.py', description='Heartbeat while a long command runs; the chat inbox.')
    ap.add_argument('action', nargs='?', choices=['beat', 'inbox'])
    ap.add_argument('--chat', help='the chat name (default: AUTOPILOT_CHAT)')
    ap.add_argument('--every', type=float, default=60.0, help='seconds between heartbeats (default 60)')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    name = chat_name(a.chat)
    try:
        if a.action == 'beat':
            if not name:
                print('no chat name: give --chat or set AUTOPILOT_CHAT')
                return 3
            beat(name)
            return 0
        if a.action == 'inbox':
            if not name:
                print('no chat name: give --chat or set AUTOPILOT_CHAT')
                return 3
            if not print_inbox(name):
                print('inbox: nothing waiting')
            return 0
        if not command:
            print('nothing to run: hb.py [--chat NAME] -- <command> [args...]')
            return 3
        if a.every <= 0:
            print('--every must be more than 0 seconds')
            return 3
        if name:
            print_inbox(name)
        else:
            print('note: no chat name (no --chat, no AUTOPILOT_CHAT): the command runs without a heartbeat')
        return run_with_beat(command, name, a.every)
    except Exception as e:  # noqa: BLE001 - one plain line, then exit 4
        print('the heartbeat tool broke: %s: %s' % (type(e).__name__, e))
        return 4


if __name__ == '__main__':
    sys.exit(main())
