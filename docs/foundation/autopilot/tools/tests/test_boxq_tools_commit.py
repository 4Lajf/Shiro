"""The self-tests, the suite and the container test run their tools from a worktree of the pinned tools commit
(boxq_tools_commit) and get the commit under test as --commit: an old commit's own copy of the tool may lack today's
options (the paid run of 14 Nov 12:19: 28842cf1's run_selftests.py had no --overlay and refused, exit 2). A real git
server repo with an OLD commit (its tool has no --overlay) and a TOOLS commit (its tool takes it); the attempt really
runs (git and the tool's run for real; the machines and the provider are boxq_fake's)."""
import json
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import Base, Fake, MANIFEST_NEW, PIN, boxq  # noqa: E402

BASH = shutil.which('bash')
PY_WRAPPER = '#!/bin/bash\nexec "%s" "$@"\n'
OLD_TOOL = '''import argparse
ap = argparse.ArgumentParser(prog="run_selftests.py")
for a in ("--commit", "--out", "--boxes", "--max-spend", "--deadline-min", "--only"):
    ap.add_argument(a)
ap.add_argument("--index-tests", action="store_true")
a = ap.parse_args()
print("OLD TOOL ran on", a.commit)
'''
NEW_TOOL = OLD_TOOL.replace('ap.add_argument("--index-tests", action="store_true")',
                            'ap.add_argument("--index-tests", action="store_true")\nap.add_argument("--overlay", action="append")'
                            ).replace('print("OLD TOOL ran on", a.commit)',
                                      'print("NEW TOOL ran on", a.commit, "overlay", a.overlay[0].rsplit("=", 1)[1] if a.overlay else None)')


class RealGit(Fake):
    """git for real (the job worktrees are real worktrees); a started attempt runs its tool at once."""

    def git(self, repo, *args, timeout=300):
        self.calls.append(['git', str(repo)] + list(args))
        return boxq.Outside.run(self, ['git', '-C', str(repo)] + list(args), timeout=timeout)

    def spawn(self, argv, env, log):
        spec_path = argv[-1]
        spec = json.loads(Path(spec_path).read_text(encoding='utf-8'))
        spec['argv'] = [BASH] + spec['argv'][1:] if spec['argv'][0] == 'bash' else spec['argv']
        Path(spec_path).write_text(json.dumps(spec), encoding='utf-8')
        boxq.run_attempt(spec_path)
        self.spawned.append({'argv': argv, 'env': env, 'spec': spec, 'pid': 0})
        return {'pid': 0, 'start': 1.0}


@unittest.skipIf(BASH is None, 'needs bash')
class ToolsCommit(Base):
    def setUp(self):
        super().setUp()
        self.server = Path(boxq.server_repo())
        g = lambda *a: subprocess.run(['git', '-C', str(self.server), '-c', 'user.name=t', '-c', 'user.email=t@localhost',
                                       '-c', 'core.autocrlf=false'] + list(a), check=True, capture_output=True, text=True).stdout.strip()
        self.g = g
        g('init', '-q')
        files = {'tools/daytona/py': PY_WRAPPER % Path(sys.executable).as_posix(), 'tools/daytona/run_selftests.py': OLD_TOOL,
                 'config/shiru-commit.json': json.dumps(PIN), 'src/shiru/MANIFEST.json': json.dumps(MANIFEST_NEW)}
        for rel, text in files.items():
            p = self.server / rel
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_text(text, encoding='utf-8', newline='\n')
        g('add', '-A')
        g('commit', '-q', '-m', 'old')
        self.old = g('rev-parse', 'HEAD')
        (self.server / 'tools/daytona/run_selftests.py').write_text(NEW_TOOL, encoding='utf-8', newline='\n')
        g('commit', '-q', '-am', 'tools')
        self.tools = g('rev-parse', 'HEAD')
        self.fake = RealGit()
        self.q = boxq.Queue(self.fake, self.adir)

    def tearDown(self):
        subprocess.run(['git', '-C', str(self.server), 'worktree', 'prune'], capture_output=True)
        super().tearDown()

    def test_the_old_tool_itself_refuses_the_overlay(self):
        wt = Path(self.tmp.name) / 'oldwt'
        self.g('worktree', 'add', '-q', '--detach', str(wt), self.old)
        r = subprocess.run([BASH, 'tools/daytona/py', 'tools/daytona/run_selftests.py', '--commit', self.old, '--out', 'x',
                            '--overlay', 'a=b'], cwd=str(wt), capture_output=True, text=True)
        self.assertEqual(r.returncode, 2)
        self.assertIn('unrecognized arguments: --overlay', r.stderr)
        self.g('worktree', 'remove', '--force', str(wt))

    def test_the_suite_of_an_old_commit_runs_the_tools_commits_tool_on_it(self):
        jid, line = self.q.submit('suite', 'server', self.old, {'tools_commit': self.tools}, item='m1')
        self.assertIsNotNone(jid, line)
        self.q.tick()
        adds = [c for c in self.fake.calls if c[2:4] == ['worktree', 'add']]
        self.assertEqual(adds[-1][-1], self.tools, 'the job worktree is the tools commit, not the commit under test')
        rec = self.fake.spawned[-1]
        argv = rec['spec']['argv']
        self.assertEqual(argv[argv.index('--commit') + 1], self.old)
        self.assertIn('--overlay', argv, 'the commit\'s matcher code differs from its pin: the throwaway pin is laid over')
        rc = json.loads(Path(rec['spec']['rc_file']).read_text(encoding='utf-8'))['rc']
        log = Path(rec['spec']['log']).read_text(encoding='utf-8')
        self.assertEqual(rc, 0, log)
        self.assertIn('NEW TOOL ran on %s overlay config/shiru-commit.json' % self.old, log)

    def test_overlay_off_runs_without_the_throwaway_pin(self):
        on, _ = self.q.submit('suite', 'server', self.old, {'tools_commit': self.tools}, item='m1')
        off, _ = self.q.submit('suite', 'server', self.old, {'tools_commit': self.tools, 'overlay': 'off'}, item='m1')
        self.assertNotEqual(on, off, 'a run without the overlay is another job')
        self.q.tick()
        by = {Path(r['spec']['rc_file']).name.split('-')[0]: r for r in self.fake.spawned}
        self.assertIn('--overlay', by[on]['spec']['argv'])
        self.assertNotIn('--overlay', by[off]['spec']['argv'])
        self.assertIn('NEW TOOL ran on %s overlay None' % self.old, Path(by[off]['spec']['log']).read_text(encoding='utf-8'))
        self.assertFalse((self.q.p('overlay', off)).exists(), 'no throwaway pin is even made')
        for kind in ('compose', 'suite'):
            with self.assertRaises(boxq.Usage):
                self.q.submit(kind, 'server', self.old, {'tools_commit': self.tools, 'overlay': 'no'}, item='m1')
        job = boxq.read_json(self.q.p('running', off + '.json'))
        self.assertIsNone(job['attempt']['overlay'], 'the reader expects no overlay record for it')
        r = self.q.finish(job, 'running', 'failed', 'the version test fails without the pin')
        self.assertEqual(r['overlay'], 'off', 'its result says it ran without the throwaway pin')

    def test_compose_without_the_overlay(self):
        jid, _ = self.q.submit('compose', 'server', self.old, {'tools_commit': self.tools, 'overlay': 'off'}, item='m1')
        self.q.tick()
        argv = self.fake.spawned[-1]['spec']['argv']
        self.assertIn('tools/daytona/coolify_compose_test.py', argv)
        self.assertNotIn('--overlay', argv)
        self.assertEqual(argv[argv.index('--commit') + 1], self.old)

    def test_a_missing_tools_commit_is_named(self):
        with self.assertRaises(boxq.Usage) as e:
            self.q.submit('compose', 'server', self.old, {}, item='m1')
        self.assertIn('boxq_tools_commit', str(e.exception))


if __name__ == '__main__':
    unittest.main()
