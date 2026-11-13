#!/usr/bin/env python
"""Claude Code PreToolUse hook around the delete guard (guardrail G14).

Reads the hook's JSON from stdin ({"tool_name": "Bash"|"PowerShell",
"tool_input": {"command": "..."}, "cwd": "..."}), asks delete_guard.py, and
  - on REFUSE prints the JSON that denies the command, with the guard's one line
    as the reason, and exits 0;
  - on ALLOW, or for any other tool, prints nothing and exits 0;
  - when this wrapper itself breaks, prints nothing and exits 0: a broken guard
    must not block every command.
It never reads or answers a chat's reply. Installed by the set-up tool from
docs/foundation/autopilot/claude-home/settings.hooks.delete-guard.json.
"""
import json
import sys
from pathlib import Path

SHELLS = {'bash': 'bash', 'powershell': 'powershell'}


def main():
    try:
        sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
        import delete_guard
        raw = sys.stdin.buffer.read().decode('utf-8', 'replace')
        data = json.loads(raw)
        shell = SHELLS.get(str(data.get('tool_name') or '').strip().lower())
        if not shell:
            return 0
        command = (data.get('tool_input') or {}).get('command')
        if not isinstance(command, str) or not command.strip():
            return 0
        cwd = data.get('cwd') if isinstance(data.get('cwd'), str) and data.get('cwd') else None
        ok, reason = delete_guard.decide(command, shell, cwd)
        if ok:
            return 0
        out = {'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                      'permissionDecisionReason': 'Delete guard: ' + reason}}
        sys.stdout.write(json.dumps(out) + '\n')  # ASCII only: the console's code page cannot break it
        sys.stdout.flush()
        return 0
    except Exception:  # noqa: BLE001 - a broken wrapper allows rather than blocking every command
        return 0


if __name__ == '__main__':
    try:
        code = main()
    except BaseException:  # noqa: BLE001
        code = 0
    sys.exit(code)
