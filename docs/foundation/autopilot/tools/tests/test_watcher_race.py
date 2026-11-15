"""The watcher's landing check against a landing under way (council on the build, round 4, seat 1): the check holds the
repo's train lock around the local tip read, the fetch and the landing log, so a train tick cannot land in between and
a normal landing is never taken for a push round the train. A real foreign push (no landing line) still trips it, and
a lock the check cannot take in time is "could not run", never a stop. Throwaway repos and the fake queue only."""
import json
import os
import subprocess
import sys
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_train_stalls import Base  # noqa: E402
from trainfix import TOOLS  # noqa: E402

sys.path.insert(0, str(TOOLS))
import train  # noqa: E402
import watcher  # noqa: E402


class LandingCheckHoldsTheTrainLock(Base):
    def ctx(self):
        return {'repos': {'server': Path(self.server)}}

    def lock_file(self):
        return self.adir / 'state' / 'train' / 'server.lock'

    def test_a_landing_tried_inside_the_watchers_fetch_waits_and_is_no_breaker(self):
        self.write_list([self.item('S1')])
        self.plan(**{'S1:suite': 'pending'})
        self.ready_item(self.server, 'S1', {'src/b.js': 'b\n'}, 'server-1')
        t0 = datetime.now().astimezone()
        self.tick_at(t0, 0, watcher=True)          # joins, submits; the fake queue runs the suite
        self.finish_job(self.state()['places'][0]['jobs']['suite'], 'passed')
        before = self.git(self.server, 'rev-parse', 'refs/heads/weekend')
        real_git = watcher.git
        during = {}

        def git_during_fetch(repo, *args, **kw):
            if args[:1] == ('fetch',) and Path(repo) == Path(self.server) and not during:
                # the train's tick would land S1 while the watcher's fetch is under way
                during['out'] = self.tick_at(t0, 1, watcher=True)
                during['held'] = self.lock_file().exists()
            return real_git(repo, *args, **kw)

        with mock.patch.dict(os.environ, self.env), mock.patch.object(watcher, 'git', git_during_fetch):
            ok, line = watcher.check_landings(self.ctx())
        self.assertTrue(ok, line)                  # no "landings" breaker on a normal landing
        self.assertTrue(during.get('held'), 'the watcher held the train lock during its fetch')
        self.assertIn('holds the server train', during['out'])
        self.assertEqual(self.git(self.server, 'rev-parse', 'refs/heads/weekend'), before)
        self.assertFalse(self.lock_file().exists(), 'the lock is released after the check')
        # the next train round lands S1, and the watcher's next round agrees with it
        self.tick_at(t0, 2, watcher=True)
        self.assertNotEqual(self.git(self.server, 'rev-parse', 'refs/heads/weekend'), before)
        with mock.patch.dict(os.environ, self.env):
            ok, line = watcher.check_landings(self.ctx())
        self.assertTrue(ok, line)

    def test_a_foreign_push_with_no_landing_line_still_trips_it(self):
        self.write_list([self.item('S1')])
        other = self.build_item(self.server, 'X', {'src/x.js': 'x\n'}, msg='foreign [item:S4]')
        subprocess.run(['git', '-C', str(self.server), 'push', '-q', '--no-verify', 'origin', '%s:weekend' % other],
                       check=True, env=self.env)
        with mock.patch.dict(os.environ, self.env):
            ok, line = watcher.check_landings(self.ctx())
        self.assertFalse(ok, line)
        self.assertIn('went round the train', line)
        self.assertIn('on the remote', line)
        self.assertFalse(self.lock_file().exists(), 'the lock is released after the check')

    def test_a_lock_not_taken_in_time_is_could_not_run_and_no_stop(self):
        self.write_list([self.item('S1')])
        holder = train.me()                         # a live holder: this process (a landing that takes long)
        self.lock_file().parent.mkdir(parents=True, exist_ok=True)
        self.lock_file().write_text(json.dumps(dict(holder, at='now')), encoding='utf-8')
        with mock.patch.dict(os.environ, self.env), mock.patch.object(watcher, 'LANDING_LOCK_WAIT_S', 1):
            ok, line = watcher.check_landings(self.ctx())
        self.assertIsNone(ok, line)
        self.assertIn('could not check the landings', line)
        self.assertTrue(self.lock_file().exists(), 'the train\'s lock is left to its holder')
        self.assertFalse((self.adir / 'state' / 'STOP').exists())


if __name__ == '__main__':
    unittest.main()
