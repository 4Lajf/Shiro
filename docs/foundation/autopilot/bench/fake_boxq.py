"""The practice ground's job queue (the train's AUTOPILOT_BOXQ): answers `boxq.py submit` at once, the way the train
calls the real one (--kind --repo --commit --item [--control] [--prev] [--arg key=value ...]; the job id is the last
word printed), with a result.json in state/boxq/done/<id>/. Never a rented machine, never the server.

Like the real queue (boxq.py job_id), the id is a hash of the kind, the repo, the commit's tree and the job's settings
(--arg, a replay's control, a full check's previous place): the same job asked again prints the same id and runs
nothing new ("already done" / "already queued"); only --arg again=N makes a new job of the same content.
`cancel <id> --why TEXT` ends a job with no result as infra (cancelled), as the real queue does a queued one.

What each job's result says: <autopilot>/fake-boxq.json, keys "<item>:<kind>" or "<kind>" -> a class (default
"passed"; "pending" writes no result yet), and "<item>:<kind>:extra" -> more result fields (e.g. reading_owed)."""
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

a = sys.argv[1:]
adir = Path(os.environ['AUTOPILOT_DIR'])
done_root = adir / 'state' / 'boxq' / 'done'
pending_p = adir / 'fake-boxq-pending.json'
if a and a[0] == 'cancel' and len(a) > 1:
    job = a[1]
    why = dict(zip(a[2::2], a[3::2])).get('--why', '')
    d = done_root / job
    if (d / 'result.json').exists():
        print('job %s already has a result' % job)
        sys.exit(0)
    d.mkdir(parents=True, exist_ok=True)
    (d / 'result.json').write_text(json.dumps({'id': job, 'class': 'infra', 'detail': 'cancelled: ' + why,
                                               'cancelled': True}), encoding='utf-8')
    print('job %s cancelled before it started' % job)
    sys.exit(0)
if not a or a[0] != 'submit':
    print('practice job queue: only submit and cancel')
    sys.exit(3)
args, extra, i = {}, {}, 1
while i + 1 < len(a):
    if a[i] == '--arg':
        k, _, v = a[i + 1].partition('=')
        extra[k] = v
    else:
        args[a[i]] = a[i + 1]
    i += 2
plan_p = adir / 'fake-boxq.json'
plan = json.loads(plan_p.read_text(encoding='utf-8')) if plan_p.exists() else {}
kind, item, commit = args['--kind'], args['--item'], args['--commit']
repo = os.environ.get('AUTOPILOT_APP_REPO' if args.get('--repo') == 'app' else 'AUTOPILOT_SERVER_REPO') or '.'
r = subprocess.run(['git', '-C', repo, 'rev-parse', commit + '^{tree}'], capture_output=True, text=True)
tree = r.stdout.strip() if r.returncode == 0 and r.stdout.strip() else commit
settings = dict(extra)
if kind == 'replay' and args.get('--control'):
    settings.setdefault('ctl', args['--control'])
if kind == 'fullcheck' and args.get('--prev'):
    settings.setdefault('prev', args['--prev'])
blob = json.dumps([kind, args.get('--repo', 'server'), tree, sorted(settings.items())])
job = 'bq%s%s' % (kind[:3], hashlib.sha256(blob.encode('utf-8')).hexdigest()[:12])
pending = json.loads(pending_p.read_text(encoding='utf-8')) if pending_p.exists() else []
old = done_root / job / 'result.json'
reused = old.exists() or job in pending
with open(str(adir / 'fake-boxq-submits.jsonl'), 'a', encoding='utf-8') as f:
    f.write(json.dumps(dict(args, job=job, args=extra, reused=reused)) + '\n')
if old.exists():
    print('(already done: %s; --arg again=N for a new run) %s'
          % (json.loads(old.read_text(encoding='utf-8')).get('class'), job))
    sys.exit(0)
if job in pending:
    print('(already queued) %s' % job)
    sys.exit(0)
cls = plan.get('%s:%s' % (item, kind), plan.get(kind, 'passed'))
if cls == 'pending':
    pending_p.write_text(json.dumps(pending + [job]), encoding='utf-8')
else:
    d = done_root / job
    d.mkdir(parents=True, exist_ok=True)
    res = {'id': job, 'kind': kind, 'class': cls, 'detail': 'the practice queue', 'log': '', 'account': 'a6',
           'started': '', 'ended': '', 'spend_usd': 0, 'commit': commit, 'item': item}
    res.update(plan.get('%s:%s:extra' % (item, kind)) or {})
    (d / 'result.json').write_text(json.dumps(res), encoding='utf-8')
print('submitted job', job)
