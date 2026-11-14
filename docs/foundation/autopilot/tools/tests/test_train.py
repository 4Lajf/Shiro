"""Tests for train.py: joins, the scripted resolvers, checks on the exact commit, landing only through the log,
failures and dependents, the not-ready head, readings tied to commit and job ids, recovery of an unfinished landing,
the breaker on a foreign tip, parking after 3 conflicts, the matcher depth. Throwaway repos and a fake job queue
(trainfix.py); never a real repo, queue or rented machine."""
import json
import subprocess
import sys
import time
import unittest
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from trainfix import TrainCase, manifest, TOOLS  # noqa: E402

sys.path.insert(0, str(TOOLS))
import train  # noqa: E402


def man_files(text):
    return json.loads(text)['files']


class JoinAndLand(TrainCase):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2'), self.item('S3', after=['S1']), self.item('S4')])

    def test_join_needs_the_starter_the_gate_and_the_review(self):
        self.start('S1', 'server-1')
        start = self.git(self.server, 'rev-parse', 'weekend')
        tip = self.build_item(self.server, 'S1', {'src/b.js': 'b\n'})
        code, out = self.join('S1', 'server-2', expect=1)
        self.assertIn('started by server-1', out)
        code, out = self.join('S1', 'server-1', expect=1)
        self.assertIn('no review', out)
        self.review(self.server, 'S1', start, tip, reviewer='server-1')
        code, out = self.join('S1', 'server-1', expect=1)
        self.assertIn('worked on the item', out)
        self.review(self.server, 'S1', start, tip)
        code, out = self.join('S1', 'server-1')
        self.assertIn('joined the server train', out)
        self.assertEqual(self.list_items()['S1']['state'], 'in_train')
        self.assertEqual(self.git(self.server, 'rev-parse', 'refs/train/S1'), tip)
        self.assertEqual(self.git(self.server, 'branch', '--list', 'claude/S1'), '')   # the branch is deleted at join
        # the chat may start its next item while S1 rides the train
        self.start('S2', 'server-1')

    def test_gate_refuses_an_untagged_commit_at_join(self):
        self.start('S1', 'server-1')
        start = self.git(self.server, 'rev-parse', 'weekend')
        tip = self.build_item(self.server, 'S1', {'src/b.js': 'b\n'}, msg='no tag')
        self.review(self.server, 'S1', start, tip)
        code, out = self.join('S1', 'server-1', expect=1)
        self.assertIn('gate.py check refuses', out)

    def test_tick_checks_the_exact_commit_and_lands_through_the_log(self):
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        place = self.state()['places'][0]['commit']
        out = self.tick()
        self.assertIn('landed', out)
        subs = [json.loads(l) for l in (self.adir / 'fake-boxq-submits.jsonl').read_text().splitlines()]
        self.assertEqual(sorted(s['--kind'] for s in subs), ['compose', 'content', 'suite'])
        self.assertTrue(all(s['--commit'] == place for s in subs))          # on the place's exact commit
        self.assertEqual(self.remote_weekend(self.server_bare), place)
        self.assertEqual(self.git(self.server, 'rev-parse', 'weekend'), place)
        kinds = [l['kind'] for l in self.log()]
        self.assertEqual(kinds, ['landing', 'pushed', 'done'])                # the landing line comes before the push
        self.assertEqual(self.log()[0]['old'], self.server_base)
        it = self.list_items()['S1']
        self.assertEqual(it['state'], 'done')
        self.assertEqual(it['proof']['range_base'], self.server_base)
        proof = (self.adir / 'state' / 'proofs' / 'S1.log').read_text(encoding='utf-8')
        self.assertIn('GATE_EXIT=0', proof)
        self.assertIn('JOB suite %s on %s' % (next(s['job'] for s in subs if s['--kind'] == 'suite'), place[:12]), proof)
        self.assertEqual(self.git(self.server, 'for-each-ref', 'refs/train/'), '')   # deleted once landed
        self.assertEqual(self.worklist('check')[0], 0)

    def test_nothing_lands_under_a_stop_or_with_an_old_watcher_round(self):
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.set_stop()
        out = self.tick()
        self.assertIn('nothing is submitted', out)
        self.assertFalse((self.adir / 'fake-boxq-submits.jsonl').exists())
        self.clear_stop()
        (self.adir / 'state' / 'watch.log').write_text(json.dumps({'at': '2026-11-01T10:00:00+00:00'}) + '\n',
                                                       encoding='utf-8')
        out = self.tick()
        self.assertIn('does not land', out)
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)
        self.watcher_round()
        self.assertIn('landed', self.tick())

    def test_base_gives_the_after_items_place(self):
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.plan(suite='pending')
        self.tick()
        code, out = self.train('base', 'S3')
        self.assertEqual(out.strip().splitlines()[-1], self.state()['places'][0]['commit'])
        code, out = self.train('base', 'S2')
        self.assertEqual(out.strip().splitlines()[-1], self.server_base)

    def test_a_workers_own_push_is_refused_and_a_no_verify_push_is_caught(self):
        self.start('S1', 'server-1')
        tip = self.build_item(self.server, 'S1', {'src/b.js': 'b\n'})
        r = subprocess.run(['git', '-C', str(self.server), 'push', 'origin', 'claude/S1:weekend'], capture_output=True,
                           text=True, env=self.env)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('only the train lands', r.stdout + r.stderr)
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)
        r = subprocess.run(['git', '-C', str(self.server), 'push', '--no-verify', 'origin', 'claude/S1:weekend'],
                           capture_output=True, text=True, env=self.env)
        self.assertEqual(r.returncode, 0, r.stderr)
        import os
        old = dict(os.environ)
        os.environ.update(AUTOPILOT_DIR=str(self.adir), AUTOPILOT_SERVER_REPO=str(self.server))
        try:
            probs = train.landing_problems(self.adir, 'server', self.server_base, tip)
        finally:
            os.environ.clear()
            os.environ.update(old)
        self.assertTrue(any('went round the train' in p and 'on the remote' in p for p in probs), probs)

    def test_a_foreign_remote_tip_is_a_breaker_and_nothing_is_built_on_it(self):
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        other = self.build_item(self.server, 'X', {'src/x.js': 'x\n'}, msg='foreign [item:S4]')
        subprocess.run(['git', '-C', str(self.server), 'push', '-q', '--no-verify', 'origin', '%s:weekend' % other],
                       check=True, env=self.env)
        out = self.tick()
        self.assertIn('went round the train', out)
        self.assertEqual(self.stop()['cause'], 'train-foreign-tip')
        self.assertEqual(self.remote_weekend(self.server_bare), other)
        self.assertEqual(self.log(), [])

    def test_matcher_train_holds_at_most_three_places(self):
        items = [self.item('M%d' % n, owner='matcher', train_checks=['content']) for n in range(1, 5)]
        self.write_list(items)
        self.plan(content='pending')
        for n in range(1, 4):
            self.ready_item(self.server, 'M%d' % n, {'src/m%d.js' % n: 'm\n'}, 'matcher-%d' % n)
        self.start('M4', 'matcher-4')
        start = self.git(self.server, 'rev-parse', 'weekend')
        tip = self.build_item(self.server, 'M4', {'src/m4.js': 'm\n'})
        self.review(self.server, 'M4', start, tip)
        code, out = self.join('M4', 'matcher-4', expect=1)
        self.assertIn('matcher train is full', out)


class Resolvers(TrainCase):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2'),
                         self.item('A1', repo='app', owner='app', train_checks=[]),
                         self.item('A2', repo='app', owner='app', train_checks=[])])

    def shiru_change(self, name):
        d = self.server / 'src' / 'shiru'
        files = sorted(['a.js', name])
        texts = {'src/shiru/%s' % name: '%s\n' % name}
        # the item's MANIFEST lists its new file; the digest it made covers its own tree only
        tmp = Path(self.tmp.name) / ('copy-' + name)
        tmp.mkdir()
        (tmp / 'a.js').write_text('a\n', encoding='utf-8')
        (tmp / name).write_text('%s\n' % name, encoding='utf-8')
        texts['src/shiru/MANIFEST.json'] = manifest(files, directory=tmp)
        return texts

    def test_two_items_each_adding_a_shiru_file_join_without_going_back(self):
        self.plan(content='pending')
        self.ready_item(self.server, 'S1', self.shiru_change('b.js'), 'server-1')
        base = self.server_base
        code, out = self.ready_item(self.server, 'S2', self.shiru_change('c.js'), 'server-2', base=base)
        self.assertIn('joined', out)
        places = self.state()['places']
        second = places[1]['commit']
        text = self.git(self.server, 'show', '%s:src/shiru/MANIFEST.json' % second)
        self.assertEqual(man_files(text), ['a.js', 'b.js', 'c.js'])
        tree = Path(self.tmp.name) / 'check-tree'
        tree.mkdir()
        for f in ('a.js', 'b.js', 'c.js'):
            (tree / f).write_text(self.git(self.server, 'show', '%s:src/shiru/%s' % (second, f)) + '\n', encoding='utf-8')
        self.assertEqual(json.loads(text)['digest'], json.loads(manifest(['a.js', 'b.js', 'c.js'], directory=tree))['digest'])
        self.assertIn('[item:S2]', self.git(self.server, 'log', '-1', '--format=%B', second))   # tag kept
        self.assertEqual(self.git(self.server, 'rev-list', '--count', '%s..%s' % (places[0]['commit'], second)), '1')
        # the item's patch id is unchanged by the scripted resolution: no new review
        self.assertEqual(places[1]['patch'], places[1]['review_patch'])

    def test_app_test_lines_are_merged(self):
        pj = (self.app / 'package.json').read_text(encoding='utf-8')
        one = pj.replace('node a.mjs && node b.mjs', 'node a.mjs && node b.mjs && node c.mjs')
        two = pj.replace('node a.mjs && node b.mjs', 'node a.mjs && node b.mjs && node d.mjs')
        self.ready_item(self.app, 'A1', {'package.json': one, 'src/c.js': 'c\n'}, 'app-1')
        code, out = self.ready_item(self.app, 'A2', {'package.json': two, 'src/d.js': 'd\n'}, 'app-2', base=self.app_base)
        self.assertIn('joined', out)
        second = self.state('app')['places'][1]['commit']
        merged = json.loads(self.git(self.app, 'show', '%s:package.json' % second))
        self.assertEqual(merged['scripts']['test:seasonal'], 'node a.mjs && node b.mjs && node c.mjs && node d.mjs')
        self.assertEqual(merged['scripts']['dev'], 'x')

    def test_merge_manifest_by_its_shape(self):
        base = {'commit': 'c', 'files': ['a', 'b', 'c'], 'tests': [{'file': 't1', 'group': 'g'}],
                'skippedTests': [], 'packages': {'p': ['a'], 'q': ['b']}, 'unresolved': [], 'digest': 'd0'}
        ours = dict(base, files=['a', 'b', 'c', 'x'], tests=[{'file': 't1', 'group': 'g'}, {'file': 't2', 'args': ['--s']}],
                    packages={'p': ['a', 'x'], 'q': ['b']}, digest='d1')
        theirs = dict(base, files=['a', 'c', 'y'], tests=[{'file': 't1', 'group': 'g2'}, {'file': 't2', 'args': ['--o']}],
                      packages={'p': ['a'], 'r': ['y']}, digest='d2')
        m = train.merge_manifest(base, ours, theirs)
        self.assertEqual(m['files'], ['a', 'c', 'x', 'y'])                      # b removed by theirs stays removed
        self.assertEqual(m['tests'], [{'file': 't1', 'group': 'g2'}, {'file': 't2', 'args': ['--s']},
                                      {'file': 't2', 'args': ['--o']}])          # keyed by file + args
        self.assertEqual(m['packages'], {'p': ['a', 'x'], 'r': ['y']})          # q removed by theirs
        with self.assertRaises(train.Conflict):
            train.merge_manifest(base, ours, dict(theirs, commit='other'))
        with self.assertRaises(train.Conflict):
            train.merge_manifest(base, dict(ours, tests=[{'file': 't1', 'group': 'g3'}]), theirs)

    def test_package_json_outside_the_test_lines_is_not_merged(self):
        b = '{\n "scripts": {\n  "test:a": "x",\n  "dev": "1"\n }\n}\n'
        o = '{\n "scripts": {\n  "test:a": "x && y",\n  "dev": "2"\n }\n}\n'
        t = '{\n "scripts": {\n  "test:a": "x && z",\n  "dev": "3"\n }\n}\n'
        with self.assertRaises(train.Conflict):
            train.merge_package_json(b, o, t)
        t2 = t.replace('"3"', '"1"')
        self.assertEqual(json.loads(train.merge_package_json(b, o, t2))['scripts']['test:a'], 'x && y && z')


class FailuresAndReadings(TrainCase):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2', after=['S1']), self.item('S3'),
                         self.item('R1', train_checks=['content', 'replay']), self.item('R2', train_checks=['content', 'replay'])])

    def test_a_failed_place_leaves_with_its_dependents_and_the_rest_is_rebuilt(self):
        self.plan(**{'S1:suite': 'failed', 'suite': 'pending'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        s1 = self.state()['places'][0]['commit']
        self.ready_item(self.server, 'S2', {'src/c.js': 'c\n'}, 'server-2', base=s1)
        self.ready_item(self.server, 'S3', {'src/d.js': 'd\n'}, 'server-3', base=self.server_base)
        old_s3 = self.state()['places'][2]['commit']
        out = self.tick()
        self.assertIn('item S1 left the train', out)
        items = self.list_items()
        self.assertEqual(items['S1']['attempts'], 1)                  # its own red: its try
        self.assertEqual(items['S2']['attempts'], 0)                  # built on it: back to its chat, not a try
        self.assertIn(items['S2']['state'], ('doing', 'todo'))
        places = self.state()['places']
        self.assertEqual([p['item'] for p in places], ['S3'])
        self.assertNotEqual(places[0]['commit'], old_s3)
        self.assertEqual(places[0]['parent'], self.server_base)       # rebuilt onto the landed tip
        inbox = (self.adir / 'state' / 'chats' / 'server-2.inbox').read_text(encoding='utf-8')
        self.assertIn('not a try', inbox)
        self.assertIn('refs/train/S2', inbox)

    def test_a_rebuild_cancels_the_old_commits_jobs_and_checks_the_new_one(self):
        # paid run 6 (14 Nov): place 2 was rebuilt onto a new base and its first checks kept running on the old commit
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        self.ready_item(self.server, 'S3', {'src/d.js': 'd\n'}, 'server-3', base=self.server_base)
        self.tick()                                                 # S3 joins behind S1; its suite is submitted
        old = self.state()['places'][1]
        old_job = old['jobs']['suite']
        self.finish_job(self.state()['places'][0]['jobs']['suite'], 'failed')
        out = self.tick()                                             # S1 leaves; S3 is rebuilt onto the landed tip
        new = self.state()['places'][0]
        self.assertEqual(new['item'], 'S3')
        self.assertNotEqual(new['commit'], old['commit'])
        cancels = [json.loads(l) for l in (self.adir / 'fake-boxq-cancels.jsonl').read_text(encoding='utf-8').splitlines()]
        self.assertEqual([c['job'] for c in cancels], [old_job], 'exactly the old commit\'s unfinished job')
        self.assertIn(old['commit'][:12], cancels[0]['why'])
        self.assertIn('job %s on the old commit %s is cancelled' % (old_job, old['commit'][:12]), out)
        subs = [json.loads(l) for l in (self.adir / 'fake-boxq-submits.jsonl').read_text().splitlines()]
        self.assertEqual([s['--commit'] for s in subs if s['--item'] == 'S3' and s['--kind'] == 'suite'],
                         [old['commit'], new['commit']])
        self.assertNotEqual(new['jobs']['suite'], old_job)

    def test_a_rebuild_leaves_finished_jobs_alone(self):
        self.plan(**{'S1:suite': 'pending', 'S3:suite': 'passed'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        self.ready_item(self.server, 'S3', {'src/d.js': 'd\n'}, 'server-3', base=self.server_base)
        self.tick()
        self.finish_job(self.state()['places'][0]['jobs']['suite'], 'failed')
        self.tick()
        self.assertFalse((self.adir / 'fake-boxq-cancels.jsonl').exists(), 'a job with a result is not cancelled')

    def test_a_place_that_leaves_cancels_its_unfinished_jobs(self):
        # 14 Nov: a rebuild cancelled the old commit's jobs, a place leaving the train did not
        self.plan(**{'S1:suite': 'failed', 'S1:compose': 'pending'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()                                                   # submits; the suite fails, compose runs on
        p = self.state()['places'][0]
        compose = p['jobs']['compose']
        self.tick()                                                   # S1 leaves (its try)
        self.assertEqual(self.state()['places'], [])
        cancels = [json.loads(l) for l in (self.adir / 'fake-boxq-cancels.jsonl').read_text(encoding='utf-8').splitlines()]
        self.assertEqual([c['job'] for c in cancels], [compose], 'only the job with no result')
        self.assertIn('left the train', cancels[0]['why'])
        inbox = (self.adir / 'state' / 'chats' / 'coordinator.inbox').read_text(encoding='utf-8')
        self.assertIn('compose job %s on %s is cancelled' % (compose, p['commit'][:12]), inbox)

    def test_a_stuck_job_runs_again_twice_then_tells_the_coordinator_once_and_the_place_waits(self):
        # 14 Nov: a job ended stuck, held or refused left its place waiting with nothing asked of anyone; and the
        # queue keeps a finished job under its id, so only --arg again=N runs it again (council r1 seat 1 #13)
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        jobs = [self.state()['places'][0]['jobs']['suite']]
        for n in (1, 2):
            self.finish_job(jobs[-1], 'stuck')
            out = self.tick()
            jobs.append(self.state()['places'][0]['jobs']['suite'])
            self.assertIn('a new run is submitted as %s (--arg again=%d' % (jobs[-1], n), out)
            self.assertNotIn(jobs[-1], jobs[:-1], 'a new job id, not the finished one')
        self.finish_job(jobs[-1], 'stuck')
        out = self.tick()
        self.assertIn('its suite job %s ended stuck; the coordinator is told' % jobs[-1], out)
        self.tick()
        inbox = (self.adir / 'state' / 'chats' / 'coordinator.inbox').read_text(encoding='utf-8')
        self.assertEqual(inbox.count('suite job %s' % jobs[-1]), 1, 'told once, not every round')
        self.assertIn('`train.py resubmit S1 suite`', inbox)
        self.assertNotIn('set the place\'s job', inbox, 'the text names a command that exists')
        subs = [json.loads(l) for l in (self.adir / 'fake-boxq-submits.jsonl').read_text().splitlines()]
        self.assertEqual([s['args'].get('again') for s in subs if s['--kind'] == 'suite'], [None, '1', '2'])
        self.assertEqual([p['item'] for p in self.state()['places']], ['S1'], 'the place waits; nothing is its try')
        self.assertEqual(self.log(), [])
        self.assertFalse((self.adir / 'fake-boxq-cancels.jsonl').exists())
        # the coordinator's new run: the place's job is the new one, and it lands once that passes
        code, out = self.train('resubmit', 'S1', 'suite')
        self.assertEqual(code, 0, out)
        new = self.state()['places'][0]['jobs']['suite']
        self.assertNotIn(new, jobs)
        self.finish_job(new, 'passed')
        self.assertIn('landed', self.tick())

    def test_a_job_that_ended_cancelled_is_submitted_again(self):
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        p = self.state()['places'][0]
        self.finish_job(p['jobs']['suite'], 'infra')
        self.tick()
        q = self.state()['places'][0]
        self.assertNotEqual(q['jobs']['suite'], p['jobs']['suite'])
        subs = [json.loads(l) for l in (self.adir / 'fake-boxq-submits.jsonl').read_text().splitlines()]
        self.assertEqual([s['--commit'] for s in subs if s['--kind'] == 'suite'], [p['commit'], p['commit']])

    def test_a_head_owing_its_first_reading_is_asked_and_waited_for(self):
        self.plan(replay='ready')
        self.ready_item(self.server, 'R1', {'src/r.js': 'r\n'}, 'server-1')
        self.tick()                                                   # submits; the replay is "ready": reading owed
        out = self.tick()
        self.assertNotIn('ejected', out)
        self.assertIn('waits at the head for its first reading', out)
        p = self.state()['places'][0]
        inbox = (self.adir / 'state' / 'chats' / 'server-1.inbox').read_text(encoding='utf-8')
        self.assertIn(p['jobs']['replay'], inbox)
        (self.adir / 'state' / 'proofs').mkdir(parents=True, exist_ok=True)
        (self.adir / 'state' / 'proofs' / 'R1.md').write_text('commit: %s\nreplay: %s\nverdict: accept\n'
                                                              % (p['commit'], p['jobs']['replay']), encoding='utf-8')
        self.assertIn('landed', self.tick())
        self.assertEqual(self.list_items()['R1']['state'], 'done')

    def test_a_head_waiting_over_two_hours_for_its_reading_leaves_stop_time_not_counted(self):
        from datetime import timedelta
        self.plan(replay='ready')
        self.ready_item(self.server, 'R1', {'src/r.js': 'r\n'}, 'server-1')
        t0 = datetime.now().astimezone()
        at = lambda m: dict(self.env, AUTOPILOT_NOW=(t0 + timedelta(minutes=m)).isoformat(timespec='seconds'))

        def tick(m):
            code, out = self.train('tick', '--repo', 'server', env=at(m))
            self.assertEqual(code, 0, out)
            return out
        tick(0)
        self.assertIn('waits at the head', tick(1))                   # the wait starts here
        stop = TOOLS / 'stopflag.py'
        self.assertEqual(self.tool(stop, 'set', '--cause', 'ledger', '--text', 'a test stop', env=at(10))[0], 0)
        self.assertEqual(self.tool(stop, 'clear', '--by', 'coordinator', '--why', 'test', env=at(70))[0], 0)
        self.assertNotIn('ejected', tick(100))                        # 99 min, 60 of them stopped: 39 min waited
        self.assertNotIn('ejected', tick(150))                        # 89 min waited
        out = tick(185)                                               # 124 min waited
        self.assertIn('ejected', out)
        self.assertIn('waited 124 min', out)
        it = self.list_items()['R1']
        self.assertEqual((it['state'], it['attempts']), ('doing', 0), 'not a try')
        self.assertEqual(self.state()['places'], [])

    def test_a_reading_names_the_commit_and_the_job_and_carries_over_by_hash(self):
        self.plan(**{'replay': 'ready', 'R1:replay:hash': 'h-same', 'R2:replay:hash': 'h-same',
                     'S1:suite': 'pending'})
        self.ready_item(self.server, 'S1', {'src/s.js': 's\n'}, 'server-1')
        self.ready_item(self.server, 'R1', {'src/r.js': 'r\n'}, 'server-2', base=self.server_base)
        out = self.tick()
        p = self.state()['places'][1]
        job = p['jobs']['replay']
        (self.adir / 'state' / 'proofs').mkdir(parents=True, exist_ok=True)
        (self.adir / 'state' / 'proofs' / 'R1.md').write_text('commit: %s\nreplay: %s\nread by name; 0 lost\nverdict: accept\n'
                                                              % (p['commit'], job), encoding='utf-8')
        self.tick()
        self.assertEqual(self.state()['places'][1]['reading']['jobs']['replay'], job)
        # S1 fails: R1 is rebuilt onto the tip, its replay runs again with the same changed-rows hash
        self.finish_job(self.state()['places'][0]['jobs']['suite'], 'failed')
        out = self.tick()
        md = (self.adir / 'state' / 'proofs' / 'R1.md').read_text(encoding='utf-8')
        self.assertIn('carried over', md)
        self.assertIn('landed', out)
        self.assertEqual(self.list_items()['R1']['state'], 'done')

    def test_a_reading_with_a_different_hash_is_owed_again(self):
        self.plan(**{'replay': 'ready', 'R1:replay:hash': 'h-1', 'S1:suite': 'pending'})
        self.ready_item(self.server, 'S1', {'src/s.js': 's\n'}, 'server-1')
        self.ready_item(self.server, 'R1', {'src/r.js': 'r\n'}, 'server-2', base=self.server_base)
        self.tick()
        p = self.state()['places'][1]
        (self.adir / 'state' / 'proofs').mkdir(parents=True, exist_ok=True)
        (self.adir / 'state' / 'proofs' / 'R1.md').write_text('commit: %s\nreplay: %s\nverdict: accept\n'
                                                              % (p['commit'], p['jobs']['replay']), encoding='utf-8')
        self.tick()
        self.plan(**{'replay': 'ready', 'R1:replay:hash': 'h-2'})
        self.finish_job(self.state()['places'][0]['jobs']['suite'], 'failed')
        self.tick()
        out = self.tick()
        self.assertIn('ejected', out)
        self.assertIn('owed after a rebuild', out)              # its reading was read before and no longer carries over
        self.assertEqual(self.list_items()['R1']['attempts'], 0)


class Recovery(TrainCase):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2')])

    def test_a_logged_landing_whose_push_was_never_made_is_pushed_again(self):
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        p = self.state()['places'][0]
        with open(self.adir / 'state' / 'train' / 'server.landings.jsonl', 'w', encoding='utf-8') as f:
            f.write(json.dumps({'kind': 'landing', 'id': 'old-1', 'at': '2026-11-14T09:00:00+00:00', 'item': 'S1',
                                'new': p['commit'], 'old': self.server_base, 'pid': 999999, 'pid_start': 'x'}) + '\n')
        self.finish_job(p['jobs']['suite'])
        out = self.tick()
        kinds = [(l['kind'], l['id']) for l in self.log()]
        self.assertEqual(kinds[0], ('landing', 'old-1'))
        self.assertIn(('abandoned', 'old-1'), kinds)
        self.assertEqual(self.remote_weekend(self.server_bare), p['commit'])
        self.assertEqual(self.list_items()['S1']['state'], 'done')
        self.assertTrue(any(l.get('redo_of') == 'old-1' for l in self.log()))

    def test_a_logged_landing_no_longer_ready_is_given_up(self):
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        p = self.state()['places'][0]
        with open(self.adir / 'state' / 'train' / 'server.landings.jsonl', 'w', encoding='utf-8') as f:
            f.write(json.dumps({'kind': 'landing', 'id': 'old-1', 'at': '2026-11-14T09:00:00+00:00', 'item': 'S1',
                                'new': p['commit'], 'old': self.server_base, 'pid': 999999, 'pid_start': 'x'}) + '\n')
        self.tick()
        self.assertEqual([l['kind'] for l in self.log()], ['landing', 'abandoned'])
        self.assertEqual(self.remote_weekend(self.server_bare), self.server_base)

    def test_a_push_made_whose_done_is_owed_is_finished_after_the_stop_lifts(self):
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        self.tick()
        p = self.state()['places'][0]
        wt = self.adir / 'state' / 'train' / 'wt-server'
        subprocess.run(['git', '-C', str(wt), 'push', '-q', '--no-verify', 'origin', '%s:refs/heads/weekend' % p['commit']],
                       check=True, env=self.env)
        with open(self.adir / 'state' / 'train' / 'server.landings.jsonl', 'w', encoding='utf-8') as f:
            f.write(json.dumps({'kind': 'landing', 'id': 'l-1', 'at': '2026-11-14T09:00:00+00:00', 'item': 'S1',
                                'new': p['commit'], 'old': self.server_base, 'pid': 999999, 'pid_start': 'x'}) + '\n')
            f.write(json.dumps({'kind': 'pushed', 'id': 'l-1', 'at': '2026-11-14T09:00:01+00:00'}) + '\n')
        self.finish_job(p['jobs']['suite'])
        self.set_stop()
        self.tick()
        self.assertEqual(self.list_items()['S1']['state'], 'in_train')       # nothing under a stop
        self.clear_stop()
        self.tick()
        self.assertEqual(self.git(self.server, 'rev-parse', 'weekend'), p['commit'])
        self.assertEqual(self.list_items()['S1']['state'], 'done')
        self.assertEqual([l['kind'] for l in self.log()], ['landing', 'pushed', 'done'])


class Conflicts(TrainCase):
    def setUp(self):
        super().setUp()
        self.write_list([self.item('S1'), self.item('S2'), self.item('S3')])

    def test_three_conflicts_with_no_landing_between_park_the_item(self):
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/same.js': 'one\n'}, 'server-1')
        self.start('S2', 'server-2')
        tip = self.build_item(self.server, 'S2', {'src/same.js': 'two\n'}, base=self.server_base)
        self.review(self.server, 'S2', self.server_base, tip)
        for n in (1, 2):
            code, out = self.join('S2', 'server-2', expect=1)
            self.assertIn('conflict %d of 3' % n, out)
            self.assertEqual(self.list_items()['S2']['state'], 'doing')
        code, out = self.join('S2', 'server-2', expect=1)
        self.assertIn('parked', out)
        self.assertEqual(self.list_items()['S2']['state'], 'parked')

    def test_a_landing_between_conflicts_starts_the_count_again(self):
        self.plan(suite='pending')
        self.ready_item(self.server, 'S1', {'src/same.js': 'one\n'}, 'server-1')
        self.start('S2', 'server-2')
        tip = self.build_item(self.server, 'S2', {'src/same.js': 'two\n'}, base=self.server_base)
        self.review(self.server, 'S2', self.server_base, tip)
        self.join('S2', 'server-2', expect=1)
        self.join('S2', 'server-2', expect=1)
        self.plan(suite='passed')
        self.assertIn('landed', self.tick())
        code, out = self.join('S2', 'server-2', expect=1)
        self.assertIn('conflict 1 of 3', out)


class LandingLog(unittest.TestCase):
    def test_the_chain_and_the_tips(self):
        import os
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            adir = Path(d)
            (adir / 'state' / 'train').mkdir(parents=True)
            (adir / 'weekend-list.json').write_text(json.dumps({'base': {'server': 'a' * 40}, 'items': []}), encoding='utf-8')
            old = dict(os.environ)
            os.environ.update(AUTOPILOT_DIR=d, AUTOPILOT_SERVER_REPO=d)
            try:
                log = adir / 'state' / 'train' / 'server.landings.jsonl'
                lines = [{'kind': 'landing', 'id': '1', 'new': 'b' * 40, 'old': 'a' * 40, 'at': '2026-11-14T09:00:00+00:00'},
                         {'kind': 'pushed', 'id': '1'},
                         {'kind': 'landing', 'id': '2', 'new': 'c' * 40, 'old': 'b' * 40, 'at': '2026-11-14T09:01:00+00:00'},
                         {'kind': 'pushed', 'id': '2'}]
                log.write_text(''.join(json.dumps(l) + '\n' for l in lines), encoding='utf-8')
                self.assertEqual(train.landing_problems(adir, 'server', 'c' * 40, 'c' * 40), [])
                self.assertTrue(train.landing_problems(adir, 'server', 'b' * 40, 'c' * 40))
                lines.append({'kind': 'landing', 'id': '3', 'new': 'e' * 40, 'old': 'd' * 40, 'at': train.iso()})
                log.write_text(''.join(json.dumps(l) + '\n' for l in lines), encoding='utf-8')
                probs = train.landing_problems(adir, 'server', 'c' * 40, 'c' * 40)
                self.assertTrue(any('log is broken' in p for p in probs), probs)
                lines[-1]['old'] = 'c' * 40                  # a landing being pushed now: the old tip is still fine
                log.write_text(''.join(json.dumps(l) + '\n' for l in lines), encoding='utf-8')
                self.assertEqual(train.landing_problems(adir, 'server', 'c' * 40, 'c' * 40), [])
                lines.append({'kind': 'abandoned', 'id': '3'})
                log.write_text(''.join(json.dumps(l) + '\n' for l in lines), encoding='utf-8')
                self.assertEqual(train.landing_problems(adir, 'server', 'c' * 40, 'c' * 40), [])
                self.assertTrue(train.landing_problems(adir, 'server', 'c' * 40, 'e' * 40))
            finally:
                os.environ.clear()
                os.environ.update(old)


if __name__ == '__main__':
    unittest.main()
