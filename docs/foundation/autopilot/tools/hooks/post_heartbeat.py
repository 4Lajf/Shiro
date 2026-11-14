#!/usr/bin/env python
"""Claude Code PostToolUse hook of the weekend's worker and reviewer chats: the chat's heartbeat.

After every tool call of a chat started by chats.py (which gives it this hook through `--settings` and sets
AUTOPILOT_CHAT=<its name>), it writes the time, and nothing else, to state/chats/<name>.heartbeat in the autopilot
folder (AUTOPILOT_DIR, else the folder above tools/). It prints nothing, never blocks, never reads or answers the
chat's reply, and exits 0 even when it breaks (rule 5.14 / R197: no hook re-prompts a chat or adds lines to replies).
Without AUTOPILOT_CHAT (any other session) it does nothing.
"""
import os
import re
import sys
from pathlib import Path


def main():
    try:
        try:
            sys.stdin.buffer.read()  # the hook's JSON; not used
        except Exception:  # noqa: BLE001
            pass
        name = (os.environ.get('AUTOPILOT_CHAT') or '').strip()
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,60}', name):
            return 0
        tools = Path(__file__).resolve().parents[1]
        sys.path.insert(0, str(tools))
        import clock
        adir = Path(os.environ.get('AUTOPILOT_DIR') or tools.parent)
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
