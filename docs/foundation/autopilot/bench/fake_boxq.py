"""The practice ground's job queue (the train's AUTOPILOT_BOXQ): answers `boxq.py submit` at once, the way the train
calls the real one (--kind --repo --commit --item [--control] [--prev]; the job id is the last word printed), with a
result.json in state/boxq/done/<id>/. Never a rented machine, never the server.

What each job's result says: <autopilot>/fake-boxq.json, keys "<item>:<kind>" or "<kind>" -> a class (default
"passed"; "pending" writes no result yet), and "<item>:<kind>:extra" -> more result fields (e.g. reading_owed)."""
import json
import os
import sys
from pathlib import Path

a = sys.argv[1:]
if not a or a[0] != 'submit':
    print('practice job queue: only submit')
    sys.exit(3)
args = dict(zip(a[1::2], a[2::2]))
adir = Path(os.environ['AUTOPILOT_DIR'])
plan_p = adir / 'fake-boxq.json'
plan = json.loads(plan_p.read_text(encoding='utf-8')) if plan_p.exists() else {}
kind, item, commit = args['--kind'], args['--item'], args['--commit']
cnt_p = adir / 'fake-boxq.count'
n = int(cnt_p.read_text()) + 1 if cnt_p.exists() else 1
cnt_p.write_text(str(n))
job = 'bq%s%s%04d' % (kind[:3], commit[:6], n)
cls = plan.get('%s:%s' % (item, kind), plan.get(kind, 'passed'))
with open(str(adir / 'fake-boxq-submits.jsonl'), 'a', encoding='utf-8') as f:
    f.write(json.dumps(dict(args, job=job)) + '\n')
if cls != 'pending':
    d = adir / 'state' / 'boxq' / 'done' / job
    d.mkdir(parents=True, exist_ok=True)
    res = {'id': job, 'kind': kind, 'class': cls, 'detail': 'the practice queue', 'log': '', 'account': 'a6',
           'started': '', 'ended': '', 'spend_usd': 0, 'commit': commit, 'item': item}
    res.update(plan.get('%s:%s:extra' % (item, kind)) or {})
    (d / 'result.json').write_text(json.dumps(res), encoding='utf-8')
print('submitted job', job)
