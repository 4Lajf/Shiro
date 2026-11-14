#!/usr/bin/env python
"""Claude Code PostToolUse hook of the weekend's worker and reviewer chats: the chat's heartbeat.

After every tool call of a chat started by chats.py, it writes the time, and nothing else, to
state/chats/<name>.heartbeat in the autopilot folder. chats.py gives the chat this hook through its own settings file
(`--settings state/chats/<name>.settings.json`), whose command names the chat and the folder itself:
`post_heartbeat.py --chat <name> --dir <autopilot folder>`. A background chat is started by Claude Code's background
service, not by chats.py's process, so the environment chats.py had does not reach it (the paid run of 14 Nov: its
record keeps an empty environment); the arguments do. Without them it falls back to AUTOPILOT_CHAT and AUTOPILOT_DIR
(else the folder above tools/). It prints nothing, never blocks, never reads or answers the chat's reply, and exits 0
even when it breaks (rule 5.14 / R197: no hook re-prompts a chat or adds lines to replies). Without a chat name (any
other session) it does nothing.
"""
import os
import re
import sys
from pathlib import Path


def arg(name):
    a = sys.argv[1:]
    return a[a.index(name) + 1] if name in a and a.index(name) + 1 < len(a) else None


def main():
    try:
        try:
            sys.stdin.buffer.read()  # the hook's JSON; not used
        except Exception:  # noqa: BLE001
            pass
        name = (arg('--chat') or os.environ.get('AUTOPILOT_CHAT') or '').strip()
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,60}', name):
            return 0
        tools = Path(__file__).resolve().parents[1]
        sys.path.insert(0, str(tools))
        import clock
        adir = Path(arg('--dir') or os.environ.get('AUTOPILOT_DIR') or tools.parent)
        d = adir / 'state' / 'chats'
        d.mkdir(parents=True, exist_ok=True)
        p = d / ('%s.heartbeat' % name)
        tmp = str(p) + '.tmp%d' % os.getpid()
        with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
            f.write(clock.now().isoformat(timespec='seconds') + '\n')
        os.replace(tmp, str(p))
    except Exception:  # noqa: BLE001 - a broken heartbeat must not break the chat's tool call
        pass
    return 0


if __name__ == '__main__':
    sys.exit(main())
