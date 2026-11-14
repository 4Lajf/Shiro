"""The round-1 council's job-queue fixes (14 Nov): a comparison rerun read together with the first run's whole shards;
"ready" never read from nothing; a runner that keeps dying ends stuck; the one-instance lock by an exclusive create;
replay machines named by the tag the sweep finds (the server repo's own ab.sh and job_name()); the low data drive said
in status and once to the coordinator. Every outside call is the fake of boxq_fake.py unless a test says otherwise."""
import ast
import gzip
import json
import os
import re
import subprocess
import sys
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import FIX, SHA, Base, boxq  # noqa: E402

# The server repo beside the app checkout (a worktree's checkout sits deeper: look up its folders).
SERVER = Path(os.environ['BOXQ_TEST_SERVER_REPO']) if os.environ.get('BOXQ_TEST_SERVER_REPO') else next((d / 'anime-release-index' for d in Path(boxq.__file__).resolve().parents
               if (d / 'anime-release-index' / 'tools' / 'daytona').is_dir()), Path('anime-release-index'))


def write_res(folder, n, lines):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    with gzip.open(str(folder / ('res-%d.jsonl.gz' % n)), 'wt', encoding='utf-8') as f:
        for j in lines:
            f.write(json.dumps(j) + '\n')


def rows_of(shard):
    """Two comparison rows per pack shard: one the same, one not."""
    return [{'id': '%d:1' % shard, 'cause': 'same', 'ours': 'h%d' % shard},
            {'id': '%d:2' % shard, 'cause': 'c?:different-pick', 'ours': 'x%d' % shard}]


def box(slot, shards, rc='0'):
    return {'slot': slot, 'shards': shards, 'rc': {str(slot): rc}, 'billed_s': 10.0}


def parity_run(boxes, shards, missing=()):
    return {'complete': not missing, 'missing': list(missing), 'missingShards': [], 'shards': shards, 'boxes': boxes,
            'spend_usd': 0.1}


class ParityRerun(Base):
    """A comparison of 12 pack shards on 6 machines; machine 3 crashes (rc 1, no machine fault). Its 2 shards rerun on
    their own (--only-shards), the rerun numbering its machines from 0 again."""

    def lay_first(self, out):
        boxes = [box(s, [s, s + 6], '1' if s == 3 else '0') for s in range(6)]
        Path(out).mkdir(parents=True, exist_ok=True)
        (Path(out) / 'run.json').write_text(json.dumps(parity_run(boxes, 12, ['res-3.jsonl.gz'])), encoding='utf-8')
        for s in range(6):
            write_res(out, s, rows_of(s) + rows_of(s + 6) if s != 3 else rows_of(3)[:1])   # 3: cut short

    def lay_rerun(self, out, shards=(3, 9)):
        boxes = [box(i, [sh]) for i, sh in enumerate(shards)]
        Path(out).mkdir(parents=True, exist_ok=True)
        (Path(out) / 'run.json').write_text(json.dumps(parity_run(boxes, len(shards))), encoding='utf-8')
        for i, sh in enumerate(shards):
            write_res(out, i, rows_of(sh))

    def whole_hash(self):
        d = Path(self.tmp.name) / 'whole'
        for s in range(6):
            write_res(d, s, rows_of(s) + rows_of(s + 6))
        return boxq.parity_rows_hash(d)

    def test_one_crashed_box_of_6_is_read_with_the_first_runs_whole_shards(self):
        jid = self.submit('parity', pack='pk', frozen='fz')
        self.tick()
        self.lay_first(self.running(jid)['attempt']['out'])
        self.finish_last(1)
        self.tick()
        argv = self.last()['spec']['argv']
        self.assertEqual(argv[argv.index('--only-shards') + 1], '3,9')
        rerun_out = self.running(jid)['attempt']['out']
        self.lay_rerun(rerun_out)
        self.finish_last(0)
        self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'ready', r['detail'])
        self.assertEqual((r['rows_hash'], r['changed_rows']), self.whole_hash(),
                         'the hash covers all 12 shards, as one whole run would')
        self.assertEqual(r['changed_rows'], 12)
        merged = Path(r['out'])
        self.assertNotEqual(str(merged), rerun_out, 'the chat reads the joined folder, not the rerun\'s alone')
        self.assertEqual(len(list(merged.glob('res-*.jsonl.gz'))), 5 + 2)
        self.assertEqual(json.loads((merged / 'merged.json').read_text(encoding='utf-8'))['shards'], list(range(12)))

    def test_a_rerun_that_does_not_cover_the_crashed_shards_is_infra(self):
        jid = self.submit('parity', pack='pk', frozen='fz')
        self.tick()
        self.lay_first(self.running(jid)['attempt']['out'])
        self.finish_last(1)
        self.tick()
        self.lay_rerun(self.running(jid)['attempt']['out'], shards=(3,))     # shard 9 never ran again
        self.finish_last(0)
        self.tick()
        j = self.queued(jid) or self.running(jid)
        self.assertIsNone(self.result(jid))
        self.assertIn('shards 9 missing', j['history'][-1]['detail'])


class EmptyReady(Base):
    def test_a_comparison_with_every_shard_0_but_no_result_file_is_not_ready(self):
        jid = self.submit('parity', pack='pk', frozen='fz')
        self.tick()
        self.finish_last(0, 'parity/run-np27-next1113-638ff2c')      # the real run.json, no result file beside it
        self.tick()
        self.assertIsNone(self.result(jid))
        self.assertIn('no result file', (self.queued(jid) or self.running(jid))['history'][-1]['detail'])


class ReplayTag(Base):
    """ab.sh gives the rebuild tool --job-tag matcher-<name>-<arm>; job_name() keeps 24 characters of a tag."""

    def real_label(self, name, arm, commit):
        ab = (SERVER / 'tools' / 'daytona' / 'weekend' / 'ab.sh').read_text(encoding='utf-8')
        m = re.search(r'--job-tag "([^"]*)"', ab)
        tag = m.group(1).replace('$NAME', name).replace('$1', arm)
        src = (SERVER / 'tools' / 'daytona' / 'shiru_bench' / 'common.py').read_text(encoding='utf-8')
        fn = next(n for n in ast.parse(src).body if isinstance(n, ast.FunctionDef) and n.name == 'job_name')
        ns = {'time': time}
        exec(compile(ast.Module(body=[fn], type_ignores=[]), 'common.py', 'exec'), ns)
        return ns['job_name']('rebuild', commit, tag)

    def test_the_replays_machines_carry_the_tag_the_sweep_finds(self):
        if not (SERVER / 'tools' / 'daytona' / 'weekend' / 'ab.sh').exists():
            self.skipTest('the server repo is not beside this checkout')
        jid = self.submit('replay', ctl='11382a6a', pairs='p.txt', frozen='fz', deadline_min='60')
        self.tick()
        name = self.last()['spec']['argv'][2]
        acct = self.running(jid)['attempt']['account']
        labels = [self.real_label(name, arm, c) for arm, c in (('ctl', '11382a6a' * 5), ('arm', SHA))]
        self.fake.machines_by[acct] = [{'id': 'r%d' % i, 'cpu': 4, 'state': 'started',
                                        'labels': {'owner': 'ari-bench', 'job': lab}} for i, lab in enumerate(labels)]
        self.at('2026-11-14T10:16:00+00:00')                       # over its 75 min: stopped, swept by its labels
        self.tick()
        self.assertEqual(self.fake.deleted, [(acct, ['r0', 'r1'])], labels)


class RunnerDies(Base):
    def test_a_runner_that_dies_4_times_ends_stuck_and_is_swept(self):
        jid = self.submit()
        for i in range(boxq.RUNNER_LOST_MAX + 1):
            self.at('2026-11-14T09:%02d:00+00:00' % (5 * i))      # inside the suite's 40 min limit
            self.tick()
            acct = self.running(jid)['attempt']['account']
            self.fake.machines_by[acct] = [{'id': 'm%d' % i, 'cpu': 4, 'state': 'started',
                                            'labels': {'owner': 'ari-bench', 'job': 'ri-selftests-%s-x' % boxq.job_tag(jid)}}]
            self.fake.alive_pids.clear()                           # the runner dies without a result
            self.tick()
        r = self.result(jid)
        self.assertEqual(r['class'], 'stuck', r)
        self.assertIn('died without a result 4 times', r['detail'])
        self.assertEqual(len(self.fake.deleted), boxq.RUNNER_LOST_MAX + 1, 'every death swept its machines')
        self.assertEqual(sum(1 for t in self.fake.ledger if 'runner died' in t), 1)


class Lock(Base):
    def test_a_second_taker_is_refused_while_the_first_holds_even_in_one_process(self):
        self.fake.alive_pids.add(os.getpid())
        a, b = boxq.InstanceLock(self.q), boxq.InstanceLock(self.q)
        self.assertTrue(a.take())
        self.assertFalse(b.take(), 'two rounds of one process are still two rounds')
        a.drop()
        self.assertTrue(b.take())
        b.drop()
        self.assertFalse(self.q.p('boxq.lock').exists())

    def test_a_dead_holders_lock_is_taken_over(self):
        boxq.write_json(self.q.p('boxq.lock'), {'pid': 4242, 'start': 1.0, 'at': '2026-11-14T08:00:00+00:00'})
        lock = boxq.InstanceLock(self.q)
        self.assertTrue(lock.take())
        self.assertEqual(boxq.read_json(self.q.p('boxq.lock'))['token'], lock.token)
        self.assertEqual(list(self.q.p().glob('boxq.lock.dead-*')), [])

    def test_of_eight_rounds_started_at_once_exactly_one_holds_the_lock(self):
        script = Path(self.tmp.name) / 'taker.py'
        script.write_text(
            'import sys, time\nsys.path.insert(0, sys.argv[1])\nimport boxq\n'
            'q = boxq.Queue(adir=sys.argv[2])\nwhile time.time() < float(sys.argv[3]):\n    pass\n'
            'l = boxq.InstanceLock(q)\nok = l.take()\nprint("HELD" if ok else "REFUSED", flush=True)\n'
            'time.sleep(3)\nl.drop()\n', encoding='utf-8')
        go = time.time() + 4
        procs = [subprocess.Popen([sys.executable, str(script), str(Path(boxq.__file__).parent), str(self.adir), str(go)],
                                  stdout=subprocess.PIPE, text=True) for _ in range(8)]
        said = [p.communicate(timeout=60)[0].strip() for p in procs]
        self.assertEqual(sorted(said), ['HELD'] + ['REFUSED'] * 7, said)


class LowDisk(Base):
    def inbox(self):
        p = self.adir / 'state' / 'chats' / 'coordinator.inbox'
        return p.read_text(encoding='utf-8').splitlines() if p.exists() else []

    def test_under_60_gb_status_says_it_and_the_coordinator_is_told_once(self):
        self.fake.free = 41.0
        self.submit()
        self.tick()
        self.tick()
        self.assertEqual(self.fake.spawned, [])
        lines = boxq.status_lines(self.q.snapshot(), self.q)
        self.assertTrue(any('41.0 GB free' in l and 'under 60 GB' in l for l in lines), lines)
        told = self.inbox()
        self.assertEqual(len(told), 1, told)
        self.assertIn('41 GB free, under 60 GB', told[0])
        self.fake.free = 200.0
        self.tick()
        self.assertFalse(any('under 60 GB' in l for l in boxq.status_lines(self.q.snapshot(), self.q)))
        self.assertEqual(len(self.fake.spawned), 1)
        self.fake.free = 50.0
        self.tick()
        self.assertEqual(len(self.inbox()), 2, 'a new spell: told again')


if __name__ == '__main__':
    unittest.main()
