"""Level 3: the owner's stand-in during a practice run. It puts the owner's STOP on the control branch of the
practice app remote at a set time, and later lifts it the way the owner would (takes the STOP file away and lifts the
stop flag when the flag is his).

  python timer.py --root <practice root>             runs the schedule in practice.json (start it with the run)
  python timer.py --root <practice root> --stop-now  put the STOP now and exit
  python timer.py --root <practice root> --lift-now  lift it now and exit

Every action is written to <root>/timer-log.jsonl with its time. It touches only the practice ground.
"""
import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta
from pathlib import Path


def now():
    return datetime.now().astimezone()


def log(root, what, **more):
    with open(Path(root) / 'timer-log.jsonl', 'a', encoding='utf-8', newline='\n') as f:
        f.write(json.dumps(dict({'at': now().isoformat(timespec='seconds'), 'what': what}, **more)) + '\n')
    print('%s %s %s' % (now().strftime('%H:%M:%S'), what, json.dumps(more) if more else ''))


def git(bare, *args, stdin=None):
    r = subprocess.run(['git', '-c', 'commit.gpgsign=false', '--git-dir', str(bare)] + list(args), capture_output=True, timeout=60,
                       input=stdin.encode('utf-8') if stdin is not None else None,
                       env=dict(os.environ, GIT_AUTHOR_NAME='owner (practice timer)', GIT_AUTHOR_EMAIL='timer@example.invalid',
                                GIT_COMMITTER_NAME='owner (practice timer)', GIT_COMMITTER_EMAIL='timer@example.invalid'))
    if r.returncode != 0:
        raise RuntimeError('git %s failed: %s' % (args[0], r.stderr.decode('utf-8', 'replace').strip()))
    return r.stdout.decode('utf-8', 'replace').strip()


def put_file(bare, name, text, message):
    blob = git(bare, 'hash-object', '-w', '--stdin', stdin=text)
    tree = git(bare, 'mktree', stdin='100644 blob %s\t%s\n' % (blob, name))
    args = ['commit-tree', tree, '-m', message]
    try:
        args += ['-p', git(bare, 'rev-parse', '--verify', '-q', 'refs/heads/control')]
    except RuntimeError:
        pass
    sha = git(bare, *args)
    git(bare, 'update-ref', 'refs/heads/control', sha)
    return sha


def stop_now(root):
    bare = Path(root) / 'remotes' / 'app.git'
    sha = put_file(bare, 'STOP', 'STOP: practice run, the owner wants to look at something\n', 'stop')
    log(root, 'stop', commit=sha)


def lift_now(root):
    root = Path(root)
    bare = root / 'remotes' / 'app.git'
    sha = put_file(bare, 'LIFTED', 'lifted\n', 'lift')
    flag = root / 'kit' / 'state' / 'STOP'
    cause = None
    if flag.exists():
        try:
            cause = json.loads(flag.read_text(encoding='utf-8')).get('cause')
        except ValueError:
            cause = 'unreadable'
    if cause == 'owner-stop':
        env = dict(os.environ, AUTOPILOT_DIR=str(root / 'kit'), PYTHONIOENCODING='utf-8')
        r = subprocess.run([sys.executable, str(root / 'kit' / 'tools' / 'stopflag.py'), 'clear', '--by', 'owner', '--why',
                            'practice run: the owner has looked; go on'], capture_output=True, env=env)
        log(root, 'lift', commit=sha, flag='lifted' if r.returncode == 0 else 'lift failed: ' + r.stdout.decode('utf-8', 'replace').strip())
    else:
        log(root, 'lift', commit=sha, flag='left alone: the stop flag was %s' % (('set for another cause: %s' % cause) if cause else 'not set'))


def main():
    ap = argparse.ArgumentParser(description='The owner\'s stand-in for a practice run.')
    ap.add_argument('--root', required=True)
    ap.add_argument('--stop-now', action='store_true')
    ap.add_argument('--lift-now', action='store_true')
    a = ap.parse_args()
    root = Path(a.root).resolve()
    if a.stop_now:
        stop_now(root)
        return 0
    if a.lift_now:
        lift_now(root)
        return 0
    conf = json.loads((root / 'practice.json').read_text(encoding='utf-8'))['timer']
    start = now()
    log(root, 'start', stop_at=(start + timedelta(minutes=conf['stop_at_min'])).isoformat(timespec='seconds'),
        lift_at=(start + timedelta(minutes=conf['lift_at_min'])).isoformat(timespec='seconds'))
    for minutes, action in ((conf['stop_at_min'], stop_now), (conf['lift_at_min'], lift_now)):
        due = start + timedelta(minutes=minutes)
        while now() < due:
            time.sleep(min(30, max(1, (due - now()).total_seconds())))
        action(root)
    log(root, 'done')
    return 0


if __name__ == '__main__':
    sys.exit(main())
