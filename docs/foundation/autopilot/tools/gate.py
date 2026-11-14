"""The gate: every commit on the weekend branch must belong to a green item of the list and stay inside it.

Usage:
  gate.py check --repo <path> --base <ref> --head <ref> [--repo-name app|server] [--list <file>]
                [--red-lines <file>]
  gate.py install-hook --repo <path> [--repo-name app|server]
  gate.py remove-hook --repo <path>
  gate.py pre-push --repo <path> --repo-name app|server [--remote <name>]   (called by the hook; refs on stdin)

What `check` refuses, one line per problem (commit, file, the rule in plain words):
  - a commit whose message has no "[item:<id>]" tag, or names an item that is missing, not green, or not of this
    repo (an item's repo is app, server, both or none);
  - a changed file outside the item's `paths`;
  - a changed file that matches a red line (red-lines.json) and not the item's `may_touch_red`;
  - a change to docs/foundation/02-decisions.md that is more than a STATE part (decisions_lock.py compare).
Two kinds of commit that are not a green item's:
  - a read-only item (colour "read") may land the page it writes: its tag is accepted when every path the item
    names is under docs/ and every changed file matches them (red lines still apply); code stays refused;
  - the hourly state commit carries "[autopilot-state]" and no item tag, in the app repo only, and may change
    nothing but docs/foundation/autopilot/weekend-list.json, weekend-list.md, ledger.jsonl,
    docs/foundation/04-open-work.md and docs/foundation/03-state.md. Any other file in it is refused.
A red line applies to the repo it names ("repo": "app", "server" or "both"; both when absent).
A merge commit is checked like any other commit, on its own first-parent diff. Paths are repo-relative with
forward slashes; in a pattern `*` is any run of characters inside one folder, `?` one such character, `**` any
number of folders, and a pattern ending in "/" means everything under that folder.

red-lines.json (the coordinator fills it; see red-lines.example.json):
  {"lines": [{"id": "defaults", "rule": "<the rule in plain words>", "paths": ["<glob>", ...]}, ...]}
  `id` a short name, `rule` the sentence printed when a commit crosses the line, `paths` the protected globs.
  A missing or unreadable red-lines file is itself a failure: the red lines would go unchecked.

On the weekend line itself (--head is the weekend branch, and every push to it) a change to
docs/foundation/03-state.md or docs/foundation/04-open-work.md is refused: those two pages go on the line
`weekend-state` (the main checkout's line, PLAN-v10 section 0, kit README line 126), never on `weekend`.

Only the train lands on the weekend line (PLAN-v10 section 0): the hook accepts a push to the weekend branch only
when the newest line of the train's landing log (state/train/<repo>.landings.jsonl) names exactly this new commit
and the remote's old value, was written by a live train.py holding the train lock, and the push comes from the
train's worktree (state/train/wt-<repo>); any other push to it (a worker's own) is refused. One push the train
does not make is accepted: creating the weekend branch on a remote that has none, at exactly the list's starting
commit for that repo, while the train's landing log for the repo is empty (the owner's first push after set-base,
the set-up's next step). config
"only_train_lands": false switches this off, and the watcher's landing check with it (practice runs only: bench
level 3, built before the train). A hook skipped with --no-verify is caught by the
watcher (a weekend tip outside the landing log is a breaker).

The pre-push hook refuses every push while the stop flag (state/STOP) is set.
The pre-push hook (install-hook) refuses any push to master or main while config.json says "freeze_main": true
(the default when there is no config), and runs `check` for a push to the weekend branch
(config "weekend_branch", default "weekend") over the range from the list's base for that repo. A hook that was
there before is kept as pre-push.before-autopilot and runs first; remove-hook puts it back.

Exit codes: 0 fine, 1 the check failed (or the push is refused), 3 bad usage, 4 the tool itself broke.
Environment: AUTOPILOT_DIR overrides the autopilot folder.
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))
import pathmatch  # noqa: E402

REPO_ROOT = TOOLS.parents[3]
DECISIONS = 'docs/foundation/02-decisions.md'
TAG = re.compile(r'\[item:([A-Za-z0-9._-]+)\]')
ZERO = '0' * 40
MARK = '# autopilot pre-push hook, written by gate.py install-hook'
BACKUP = 'pre-push.before-autopilot'


def autopilot_dir():
    return Path(os.environ.get('AUTOPILOT_DIR') or TOOLS.parent)


def config():
    cfg = {}
    for name in ('config.json', 'config.local.json'):
        p = autopilot_dir() / name
        if p.exists():
            try:
                cfg.update(json.loads(p.read_text(encoding='utf-8')))
            except ValueError:
                pass
    return cfg


def git(repo, *args, check=True, text=True):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True)
    if check and r.returncode != 0:
        raise GitError(r.stderr.decode('utf-8', 'replace').strip().splitlines()[-1:] or ['git failed'])
    return r.stdout.decode('utf-8', 'replace') if text else r.stdout


class GitError(Exception):
    pass


def glob_regex(pattern):
    """The compiled pattern; one meaning for the whole kit (pathmatch.py)."""
    return pathmatch.regex(pattern)


def matches(path, patterns):
    return pathmatch.matches(path, patterns)


def same_path(a, b):
    try:
        return os.path.normcase(str(Path(a).resolve())) == os.path.normcase(str(Path(b).resolve()))
    except OSError:
        return False


def repo_name_for(repo, given=None):
    if given:
        return given
    cfg = config()
    if cfg.get('app_repo') and same_path(repo, cfg['app_repo']):
        return 'app'
    if cfg.get('server_repo') and same_path(repo, cfg['server_repo']):
        return 'server'
    if same_path(repo, REPO_ROOT):
        return 'app'
    return None


def load_json(path, what):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8')), None
    except FileNotFoundError:
        return None, 'the %s file is missing (%s)' % (what, Path(path).as_posix())
    except ValueError:
        return None, 'the %s file cannot be read as JSON (%s)' % (what, Path(path).as_posix())


def changed_files(repo, sha):
    parents = git(repo, 'rev-list', '--parents', '-n', '1', sha).split()[1:]
    if parents:
        out = git(repo, 'diff', '--name-only', '--no-renames', parents[0], sha)
    else:
        out = git(repo, 'diff-tree', '--root', '--no-commit-id', '-r', '--name-only', '--no-renames', sha)
    return [f for f in out.splitlines() if f], (parents[0] if parents else None)


def decisions_problems(repo, sha, parent):
    """Lines saying how this commit changed the rules' words, via decisions_lock.py compare."""
    lock_tool = TOOLS / 'decisions_lock.py'
    if not lock_tool.exists():
        return ['the decisions page changed and decisions_lock.py is missing, so the change cannot be checked']
    with tempfile.TemporaryDirectory() as d:
        old, new = Path(d) / 'old.md', Path(d) / 'new.md'
        old.write_bytes(git(repo, 'show', '%s:%s' % (parent, DECISIONS), check=False, text=False) if parent else b'')
        new.write_bytes(git(repo, 'show', '%s:%s' % (sha, DECISIONS), check=False, text=False))
        r = subprocess.run([sys.executable, str(lock_tool), 'compare', '--old', str(old), '--new', str(new)],
                           capture_output=True)
        lines = r.stdout.decode('utf-8', 'replace').splitlines()
        if r.returncode == 0:
            return []
        if r.returncode == 1:
            return lines or ['the decisions page changed beyond its STATE parts']
        return ['the decisions page changed and its check broke (exit %d)' % r.returncode]


STATE_TAG = '[autopilot-state]'
# The only files a state commit may touch (the hourly commit of the ledger, the list and the open-work page).
STATE_FILES = (
    'docs/foundation/autopilot/weekend-list.json',
    'docs/foundation/autopilot/weekend-list.md',
    'docs/foundation/autopilot/ledger.jsonl',
    'docs/foundation/04-open-work.md',
    'docs/foundation/03-state.md',
)


def state_commit_problems(label, files, tags, repo_name):
    out = []
    if repo_name != 'app':
        out.append('%s is a state commit (%s) in the %s repo; state commits belong to the app repo only'
                   % (label, STATE_TAG, repo_name))
    if tags:
        out.append('%s is a state commit and also names an item; a state commit names no item' % label)
    for f in files:
        if f not in STATE_FILES:
            out.append('%s is a state commit but changes %s; a state commit may change only the ledger, the weekend '
                       'list and its readable copy, the open-work list and the state page' % (label, f))
    if not files:
        out.append('%s is a state commit that changes nothing' % label)
    return out


def read_item_paths_ok(item):
    """A read-only item may name paths only under docs/ (the page it writes)."""
    paths = item.get('paths') or []
    return bool(paths) and all(str(p).replace('\\', '/').lstrip('./').startswith('docs/') and '..' not in str(p)
                               for p in paths)


WEEKEND_STATE_ONLY = ('docs/foundation/03-state.md', 'docs/foundation/04-open-work.md')


def check_range(repo, base, head, repo_name, list_file, red_file, on_weekend=False):
    """Returns (problems, commits_checked). on_weekend: the range is the weekend line itself, where the state page
    and the open-work list never go (they go on weekend-state)."""
    problems = []
    wl, err = load_json(list_file, 'weekend list')
    if err:
        return [err], 0
    red, err = load_json(red_file, 'red lines')
    if err:
        problems.append(err + '; every red line goes unchecked')
        red = {'lines': []}
    items = {str(i.get('id')): i for i in wl.get('items', [])}
    # A red line names the repo it applies to (app, server or both; both when it does not say).
    red_lines = [l for l in red.get('lines', []) if (l.get('repo') or 'both') in (repo_name, 'both')]
    shas = git(repo, 'rev-list', '--reverse', '%s..%s' % (base, head)).split()
    for sha in shas:
        short = sha[:9]
        subject = git(repo, 'log', '-1', '--format=%s', sha).strip()
        message = git(repo, 'log', '-1', '--format=%B', sha)
        files, parent = changed_files(repo, sha)
        label = 'commit %s ("%s")' % (short, subject[:60])
        tags = TAG.findall(message)
        good = []
        if on_weekend and repo_name == 'app':
            for f in files:
                if f in WEEKEND_STATE_ONLY:
                    problems.append('%s changes %s on the weekend line; that page goes on the line weekend-state'
                                    % (label, f))
        if STATE_TAG in message:
            problems.extend(state_commit_problems(label, files, tags, repo_name))
            continue
        if not tags:
            problems.append('%s names no item: every commit on the weekend branch must carry [item:<id>] of a '
                            'green item' % label)
        for tid in tags:
            item = items.get(tid)
            if item is None:
                problems.append('%s names item %s, which is not on the weekend list' % (label, tid))
            elif item.get('colour') == 'read' and item.get('repo') in (repo_name, 'both') \
                    and read_item_paths_ok(item) and all(matches(f, item.get('paths')) for f in files):
                good.append(item)  # a read item lands its page under docs/, nothing else
            elif item.get('colour') == 'read' and not read_item_paths_ok(item):
                problems.append('%s names item %s, which is read, not green: a read-only item may land only pages '
                                'under docs/, and its paths name more than that' % (label, tid))
            elif item.get('colour') == 'read':
                problems.append('%s names item %s, which is read, not green: a read-only item may land only the '
                                'pages its paths name under docs/, in its own repo' % (label, tid))
            elif item.get('colour') != 'green':
                problems.append('%s names item %s, which is %s, not green: only green items may change code'
                                % (label, tid, item.get('colour') or 'without a colour'))
            elif item.get('repo') not in (repo_name, 'both'):
                problems.append('%s names item %s, which belongs to the %s repo, not this one (%s)'
                                % (label, tid, item.get('repo') or 'no', repo_name))
            else:
                good.append(item)
        if good:
            paths = [g for it in good for g in it.get('paths', [])]
            red_ok = [g for it in good for g in it.get('may_touch_red', [])]
            names = ', '.join(str(it.get('id')) for it in good)
            for f in files:
                if not matches(f, paths):
                    problems.append('%s changes %s, outside the folders item %s may touch' % (label, f, names))
                for line in red_lines:
                    if matches(f, line.get('paths')) and not matches(f, red_ok):
                        problems.append('%s changes %s, behind the red line "%s": %s' % (
                            label, f, line.get('id', '?'), line.get('rule', 'a protected file')))
        else:
            # No usable item: still name every red-line file, so the stop says what was crossed.
            for f in files:
                for line in red_lines:
                    if matches(f, line.get('paths')):
                        problems.append('%s changes %s, behind the red line "%s": %s' % (
                            label, f, line.get('id', '?'), line.get('rule', 'a protected file')))
        if DECISIONS in files:
            for line in decisions_problems(repo, sha, parent):
                problems.append('%s: %s' % (label, line))
    return problems, len(shas)


def cmd_check(a):
    repo_name = repo_name_for(a.repo, a.repo_name)
    if not repo_name:
        print('cannot tell whether %s is the app or the server repo; give --repo-name' % a.repo)
        return 3
    list_file = a.list or autopilot_dir() / 'weekend-list.json'
    red_file = a.red_lines or autopilot_dir() / 'red-lines.json'
    weekend = config().get('weekend_branch', 'weekend')
    on_weekend = a.head in (weekend, 'refs/heads/' + weekend)
    try:
        problems, n = check_range(a.repo, a.base, a.head, repo_name, list_file, red_file, on_weekend=on_weekend)
    except GitError as e:
        print('git could not read the range %s..%s: %s' % (a.base, a.head, e.args[0][0] if e.args[0] else ''))
        return 1
    for p in problems:
        print(p)
    if problems:
        return 1
    print('all %d commits from %s to %s keep to the list' % (n, a.base, a.head))
    return 0


def hooks_dir(repo):
    d = git(repo, 'rev-parse', '--git-path', 'hooks').strip()
    p = Path(d)
    return p if p.is_absolute() else Path(repo) / p


def fwd(p):
    return str(p).replace('\\', '/')


def hook_text(repo, repo_name):
    return '\n'.join([
        '#!/bin/sh',
        MARK,
        '# It refuses a push to master or main while the autopilot freezes them, and checks the weekend branch.',
        '# Remove it with: python gate.py remove-hook --repo <repo>',
        'REFS=$(cat)',
        'HERE=$(dirname "$0")',
        'if [ -f "$HERE/%s" ]; then' % BACKUP,
        '  printf "%%s\\n" "$REFS" | "$HERE/%s" "$@" || exit $?' % BACKUP,
        'fi',
        ': "${AUTOPILOT_DIR:=%s}"' % fwd(autopilot_dir()),
        'export AUTOPILOT_DIR',
        'PY="%s"' % fwd(sys.executable),
        '[ -x "$PY" ] || PY=python',
        'printf "%%s\\n" "$REFS" | "$PY" "%s" pre-push --repo "%s" --repo-name %s --remote "$1"' % (
            fwd(Path(__file__).resolve()), fwd(Path(repo).resolve()), repo_name),
        '',
    ])


def cmd_install(a):
    repo_name = repo_name_for(a.repo, a.repo_name)
    if not repo_name:
        print('cannot tell whether %s is the app or the server repo; give --repo-name' % a.repo)
        return 3
    d = hooks_dir(a.repo)
    d.mkdir(parents=True, exist_ok=True)
    hook, backup = d / 'pre-push', d / BACKUP
    if hook.exists() and MARK not in hook.read_text(encoding='utf-8', errors='replace'):
        if backup.exists():
            print('both a pre-push hook and %s exist; move one away by hand first' % BACKUP)
            return 1
        os.replace(hook, backup)
        print('kept the earlier pre-push hook as %s; it runs first' % BACKUP)
    with open(hook, 'w', encoding='utf-8', newline='\n') as f:
        f.write(hook_text(a.repo, repo_name))
    os.chmod(hook, 0o755)
    print('pre-push hook installed in %s' % fwd(d))
    return 0


def cmd_remove(a):
    d = hooks_dir(a.repo)
    hook, backup = d / 'pre-push', d / BACKUP
    if hook.exists() and MARK not in hook.read_text(encoding='utf-8', errors='replace'):
        print('the pre-push hook there is not the autopilot\'s; left alone')
        return 1
    if hook.exists():
        hook.unlink()
    if backup.exists():
        os.replace(backup, hook)
        print('autopilot hook removed; the earlier pre-push hook is back')
    else:
        print('autopilot hook removed')
    return 0


def creating_weekend(repo, repo_name, base, local_sha, remote_sha):
    """True for the one push the train does not make: the weekend line created on a remote that has none, at exactly
    the list's starting commit, while the train's landing log for this repo has no line at all (council round 2,
    seat 1 #3: the set-up installs this hook, then asks the owner to push the line)."""
    if remote_sha != ZERO or not base:
        return False
    try:
        start = git(repo, 'rev-parse', '--verify', '--quiet', '%s^{commit}' % base).strip()
    except GitError:
        return False
    if not start or start != local_sha:
        return False
    log = autopilot_dir() / 'state' / 'train' / ('%s.landings.jsonl' % repo_name)
    try:
        return not log.exists() or not log.read_text(encoding='utf-8', errors='replace').strip()
    except OSError:
        return False


def cmd_pre_push(a):
    cfg = config()
    freeze = cfg.get('freeze_main', True)
    weekend = cfg.get('weekend_branch', 'weekend')
    lines = [l.split() for l in sys.stdin.read().splitlines() if l.strip()]
    stop = autopilot_dir() / 'state' / 'STOP'
    if stop.exists():
        try:
            flag = json.loads(stop.read_text(encoding='utf-8'))
            why = '%s: %s' % (flag.get('cause', '?'), flag.get('text', ''))
        except (OSError, ValueError, AttributeError):
            why = 'the stop file cannot be read'
        print('Push refused: the work is stopped (%s). Nothing is pushed until the stop is lifted.' % why[:200])
        return 1
    for parts in lines:
        if len(parts) != 4:
            continue
        local_ref, local_sha, remote_ref, remote_sha = parts
        branch = remote_ref[len('refs/heads/'):] if remote_ref.startswith('refs/heads/') else remote_ref
        if branch in ('master', 'main') and freeze:
            print('Push refused: %s is frozen while the autopilot runs; push to the %s branch instead.'
                  % (branch, weekend))
            return 1
    for local_ref, local_sha, remote_ref, remote_sha in (p for p in lines if len(p) == 4):
        if remote_ref != 'refs/heads/' + weekend or local_sha == ZERO:
            continue
        wl, err = load_json(autopilot_dir() / 'weekend-list.json', 'weekend list')
        base = ((wl or {}).get('base') or {}).get(a.repo_name)
        if not base and remote_sha != ZERO:
            base = remote_sha
        if not base:
            print('Push refused: the weekend list names no base commit for the %s repo, so the push cannot be '
                  'checked.' % a.repo_name)
            return 1
        list_file = autopilot_dir() / 'weekend-list.json'
        red_file = autopilot_dir() / 'red-lines.json'
        try:
            problems, _ = check_range(a.repo, base, local_sha, a.repo_name, list_file, red_file, on_weekend=True)
        except GitError as e:
            problems = ['git could not read the commits to push: %s' % (e.args[0][0] if e.args[0] else '')]
        if cfg.get('only_train_lands', True) is not False and creating_weekend(a.repo, a.repo_name, base, local_sha,
                                                                                 remote_sha):
            continue    # the owner's first push of the line, cut at the list's base (the set-up's next step)
        if cfg.get('only_train_lands', True) is not False:
            try:
                import train
                ok, why = train.landing_allows_push(autopilot_dir(), a.repo_name, local_sha, remote_sha, os.getcwd())
            except Exception as e:  # noqa: BLE001 - a check that cannot run never lets a push through
                ok, why = False, "the train's landing log could not be checked (%s)" % type(e).__name__
            if not ok:
                print('Push refused: only the train lands on the %s branch (%s).' % (weekend, why))
                return 1
        if problems:
            print('Push refused: %d problem(s) on the %s branch.' % (len(problems), weekend))
            for p in problems:
                print(p)
            return 1
    return 0


def utf8_output():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except (AttributeError, ValueError):
            pass


def main(argv=None):
    utf8_output()
    ap = argparse.ArgumentParser(prog='gate.py', description='Keeps the weekend branch inside the weekend list.')
    sub = ap.add_subparsers(dest='cmd')
    c = sub.add_parser('check', help='check every commit in base..head')
    c.add_argument('--repo', required=True)
    c.add_argument('--base', required=True)
    c.add_argument('--head', required=True)
    c.add_argument('--repo-name', choices=['app', 'server'])
    c.add_argument('--list', help='weekend-list.json (default: in the autopilot folder)')
    c.add_argument('--red-lines', help='red-lines.json (default: in the autopilot folder)')
    i = sub.add_parser('install-hook', help='write the pre-push hook')
    i.add_argument('--repo', required=True)
    i.add_argument('--repo-name', choices=['app', 'server'])
    r = sub.add_parser('remove-hook', help='take the pre-push hook out and put back the earlier one')
    r.add_argument('--repo', required=True)
    p = sub.add_parser('pre-push', help='used by the hook; reads the pushed refs on stdin')
    p.add_argument('--repo', required=True)
    p.add_argument('--repo-name', required=True, choices=['app', 'server'])
    p.add_argument('--remote', default='')
    try:
        a = ap.parse_args(argv)
    except SystemExit as e:
        return 0 if e.code == 0 else 3
    if not a.cmd:
        ap.print_help()
        return 3
    try:
        return {'check': cmd_check, 'install-hook': cmd_install, 'remove-hook': cmd_remove,
                'pre-push': cmd_pre_push}[a.cmd](a)
    except GitError as e:
        print('git failed: %s' % (e.args[0][0] if e.args and e.args[0] else 'no message'))
        return 4
    except Exception as e:  # noqa: BLE001
        print('the gate broke: %s' % type(e).__name__)
        return 4


if __name__ == '__main__':
    sys.exit(main())
