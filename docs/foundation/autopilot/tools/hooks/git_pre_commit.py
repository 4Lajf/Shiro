#!/usr/bin/env python
"""The app repo's git pre-commit hook for the foundation pages (the owner's "yes" of 13 Nov 2026, R380).

usage:
  python git_pre_commit.py install --repo <app repo>   writes .git/hooks/pre-commit (an earlier hook there is kept as
                                                       pre-commit.before-autopilot and runs first)
  python git_pre_commit.py remove --repo <app repo>    takes it out and puts the earlier hook back
  python git_pre_commit.py installed --repo <repo>     exit 0 when this hook is the repo's pre-commit hook, else 1
  python git_pre_commit.py run [--repo <repo>]       what the hook runs: when a .md under docs/foundation/ is staged,
                                                       the time check and the state check on the staged lines

The commit is refused (exit 1) when a staged line of a foundation page states a past moment later than the clock
(timecheck.py), or adds a state to 03-state.md with no source, no time of reading and no "reported, not checked"
(statecheck.py). Each problem is one plain line. A commit that stages no foundation page is not looked at. When the
check itself breaks it says so in one line and lets the commit through.
"""
import os
import subprocess
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
MARK = '# autopilot pre-commit hook, written by git_pre_commit.py install'
BACKUP = 'pre-commit.before-autopilot'
FOUNDATION = 'docs/foundation/'


def fwd(p):
    return str(p).replace('\\', '/')


def hooks_dir(repo):
    r = subprocess.run(['git', '-C', str(repo), 'rev-parse', '--git-path', 'hooks'], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError('not a git repo: %s' % repo)
    p = Path(r.stdout.strip())
    return p if p.is_absolute() else Path(repo) / p


def hook_text():
    return '\n'.join([
        '#!/bin/sh',
        MARK,
        '# It refuses a commit that writes a past time later than the clock into a foundation page, or a state line',
        '# with no source. Remove it with: python git_pre_commit.py remove --repo <repo>',
        'HERE=$(dirname "$0")',
        'if [ -f "$HERE/%s" ]; then' % BACKUP,
        '  "$HERE/%s" "$@" || exit $?' % BACKUP,
        'fi',
        'SCRIPT="%s"' % fwd(Path(__file__).resolve()),
        'if [ ! -f "$SCRIPT" ]; then',
        '  echo "the foundation pre-commit check is not there ($SCRIPT); the commit goes through unchecked"',
        '  exit 0',
        'fi',
        'PY="%s"' % fwd(sys.executable),
        '[ -x "$PY" ] || PY=python',
        '"$PY" -I "$SCRIPT" run --repo "$(git rev-parse --show-toplevel)"',
        '',
    ])


def install(repo):
    d = hooks_dir(repo)
    d.mkdir(parents=True, exist_ok=True)
    hook, backup = d / 'pre-commit', d / BACKUP
    if hook.exists() and MARK not in hook.read_text(encoding='utf-8', errors='replace'):
        if backup.exists():
            print('both a pre-commit hook and %s exist; move one away by hand first' % BACKUP)
            return 1
        os.replace(hook, backup)
        print('kept the earlier pre-commit hook as %s; it runs first' % BACKUP)
    with open(hook, 'w', encoding='utf-8', newline='\n') as f:
        f.write(hook_text())
    os.chmod(hook, 0o755)
    print('pre-commit hook installed in %s' % fwd(d))
    return 0


def remove(repo):
    d = hooks_dir(repo)
    hook, backup = d / 'pre-commit', d / BACKUP
    if hook.exists() and MARK not in hook.read_text(encoding='utf-8', errors='replace'):
        print('the pre-commit hook there is not the autopilot\'s; left alone')
        return 1
    if hook.exists():
        hook.unlink()
    if backup.exists():
        os.replace(backup, hook)
        print('autopilot pre-commit hook removed; the earlier one is back')
    else:
        print('autopilot pre-commit hook removed')
    return 0


def installed(repo):
    """True when the repo's pre-commit hook is this one."""
    try:
        hook = hooks_dir(repo) / 'pre-commit'
        return hook.is_file() and MARK in hook.read_text(encoding='utf-8', errors='replace')
    except (RuntimeError, OSError):
        return False


def run(repo):
    try:
        sys.path.insert(0, str(TOOLS))
        import timecheck
        import statecheck
        r = subprocess.run(['git', '-C', str(repo), 'diff', '--cached', '--name-only', '--diff-filter=ACMR', '--',
                            FOUNDATION], capture_output=True, text=True, encoding='utf-8', errors='replace')
        pages = [n for n in r.stdout.splitlines() if n.endswith('.md')]
        if not pages:
            return 0
        problems = timecheck.check(timecheck.collect([], staged=True, repo=repo))
        problems = ['time check: ' + p for p in problems]
        if statecheck.STATE_PAGE in pages:
            sp, _, _ = statecheck.run(staged=True, repo=repo, parked=False)
            problems += ['state check: ' + p for p in sp]
        for p in problems:
            print(p)
        if problems:
            print('Commit refused: %d line(s) above. Read the clock (`date`) and write the time it shows; give each '
                  'state its source, the time you read it, or "reported by <who>, not checked".' % len(problems))
            return 1
        return 0
    except Exception as e:  # noqa: BLE001 - a broken check lets the commit through and says so
        print('the foundation pre-commit check broke (%s: %s); the commit goes through unchecked' % (type(e).__name__, e))
        return 0


def main(argv=None):
    argv = list(sys.argv[1:] if argv is None else argv)
    if not argv or argv[0] not in ('install', 'remove', 'run', 'installed'):
        print(__doc__.strip().split('\n\n')[1] if '\n\n' in __doc__ else __doc__)
        return 3
    repo = None
    if '--repo' in argv:
        i = argv.index('--repo')
        repo = argv[i + 1] if i + 1 < len(argv) else None
    if argv[0] == 'run':
        return run(repo or os.getcwd())
    if argv[0] == 'installed':
        yes = installed(repo or os.getcwd())
        print('installed' if yes else 'not installed')
        return 0 if yes else 1
    if not repo:
        print('give --repo <path>')
        return 3
    try:
        return install(repo) if argv[0] == 'install' else remove(repo)
    except (RuntimeError, OSError) as e:
        print(str(e))
        return 1


if __name__ == '__main__':
    sys.exit(main())
