#!/usr/bin/env python
"""Claude Code PreToolUse hook: a helper gets a brief that is a file (the owner's "yes" of 13 Nov 2026, R380).

On 13 Nov at 18:32 an app restart lost seven helpers whose instructions existed only inside the chat. This hook
looks at the CALL that starts a helper (the Agent tool, its old name Task, and Workflow when its input carries
prompts), never at a reply. It allows when
  - the prompt names at least one existing file whose name contains "brief" (D:/..., /d/..., backslashes, ~/...,
    or a path relative to the app repo, the server repo or the chat's folder), or
  - the prompt is short (under 600 characters: a quick lookup), or
  - the helper is a plain lookup: Explore, web-fetch, claude-code-guide, statusline-setup.
Otherwise it refuses with one line saying to write the brief to a file first. When it breaks itself, it allows.
Installed from docs/foundation/autopilot/claude-home/settings.hooks.lookup-and-agent.json.
"""
import json
import sys

TOOLS = ('Agent', 'Task', 'Workflow')
SHORT = 600
LOOKUP_TYPES = {'explore', 'web-fetch', 'claude-code-guide', 'statusline-setup'}
REFUSAL = ('write this helper\'s instructions to a brief file first (e.g. `.local/briefs/<name>-brief.md`) and name '
           'the file in the prompt, so a restart can start it again')


def prompts_of(tool, ti):
    """The prompts of the call: Agent/Task carry one; Workflow may carry several anywhere under keys named prompt."""
    if tool in ('Agent', 'Task'):
        p = ti.get('prompt')
        return [p] if isinstance(p, str) else []
    out = []

    def walk(x, depth=0):
        if depth > 6:
            return
        if isinstance(x, dict):
            for k, v in x.items():
                if isinstance(v, str) and 'prompt' in str(k).lower():
                    out.append(v)
                else:
                    walk(v, depth + 1)
        elif isinstance(x, list):
            for v in x:
                walk(v, depth + 1)
    walk(ti)
    return out


def roots(cwd):
    import os
    from pathlib import Path
    tools = Path(__file__).resolve().parents[1]
    app = Path(os.environ.get('AUTOPILOT_APP_REPO') or tools.parents[3])
    server = os.environ.get('AUTOPILOT_SERVER_REPO')
    if not server:
        try:
            server = json.loads((tools.parent / 'config.local.json').read_text(encoding='utf-8')).get('server_repo')
        except (OSError, ValueError):
            server = None
    out = [app, Path(server) if server else app.parent / 'anime-release-index']
    if cwd:
        out.insert(0, Path(cwd))
    return out


def candidates(text):
    """The path-like words of a prompt whose last part contains "brief"."""
    import re
    out = []
    for m in re.finditer(r'[^\s"\'`<>|()\[\]{}*,;]*brief[^\s"\'`<>|()\[\]{}*,;]*', text, re.I):
        w = m.group(0).rstrip('.:!?')
        if w:
            out.append(w)
    return out


def exists_brief(word, bases):
    import os
    import re
    from pathlib import Path
    w = word.replace('\\', '/')
    if 'brief' not in w.rsplit('/', 1)[-1].lower():
        return False
    m = re.match(r'^/([a-zA-Z])/(.*)$', w)
    if m:
        w = m.group(1).upper() + ':/' + m.group(2)
    if w.startswith('~'):
        w = os.path.expanduser(w)
    p = Path(w)
    tries = [p] if p.is_absolute() else [b / p for b in bases]
    for t in tries:
        try:
            if t.is_file():
                return True
        except OSError:
            continue
    return False


def decide(tool, ti, cwd=None):
    """(True, '') to allow, or (False, the one line why)."""
    if tool not in TOOLS or not isinstance(ti, dict):
        return True, ''
    if tool in ('Agent', 'Task') and str(ti.get('subagent_type') or '').strip().lower() in LOOKUP_TYPES:
        return True, ''
    prompts = prompts_of(tool, ti)
    if not prompts:
        return True, ''
    bases = None
    for p in prompts:
        if len(p) < SHORT:
            continue
        bases = bases or roots(cwd)
        if not any(exists_brief(w, bases) for w in candidates(p)):
            return False, REFUSAL
    return True, ''


def main():
    try:
        raw = sys.stdin.buffer.read().decode('utf-8', 'replace')
        data = json.loads(raw)
        tool = str(data.get('tool_name') or '')
        if tool not in TOOLS:
            return 0
        cwd = data.get('cwd') if isinstance(data.get('cwd'), str) and data.get('cwd') else None
        ok, reason = decide(tool, data.get('tool_input') or {}, cwd)
        if ok:
            return 0
        out = {'hookSpecificOutput': {'hookEventName': 'PreToolUse', 'permissionDecision': 'deny',
                                      'permissionDecisionReason': 'Brief first: ' + reason}}
        sys.stdout.write(json.dumps(out) + '\n')   # ASCII only: the console's code page cannot break it
        sys.stdout.flush()
        return 0
    except Exception:  # noqa: BLE001 - a broken guard allows rather than blocking every helper
        return 0


if __name__ == '__main__':
    try:
        code = main()
    except BaseException:  # noqa: BLE001
        code = 0
    sys.exit(code)
