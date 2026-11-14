"""The MANIFEST resolver over real pairs of src/shiru commits from the server repo's history (judge 2, round 10).

For each pair of manifest-changing commits C1, C2 (C2 directly on top of C1), the train's own build replays C2 onto
C1's parent (as if C2 had been built without C1) and then back onto C1 (as if C1 had landed first), resolving the
manifest by script both times and re-making its digest with the real sync tool (`node scripts/shiru-sync.mjs
--digest-only`). After each run: every file the manifest lists is under src/shiru, its digest is the copy's real digest
(recomputed independently), and in the end the manifest's lists equal C2's own. Read only on the real repo: it works
on a shared clone in a temporary folder. Skipped when the server repo or node is not on this PC."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import train  # noqa: E402

PAIRS = 4


def find_server_repo():
    env = os.environ.get('AUTOPILOT_SERVER_REPO')
    if env and (Path(env) / 'src' / 'shiru' / 'MANIFEST.json').is_file():
        return Path(env)
    for up in TOOLS.parents:
        cand = up.parent / 'anime-release-index'
        if (cand / 'src' / 'shiru' / 'MANIFEST.json').is_file() and (cand / 'scripts' / 'shiru-sync.mjs').is_file():
            return cand
    return None


def git(repo, *args):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True, encoding='utf-8',
                       errors='replace', timeout=300)
    if r.returncode != 0:
        raise AssertionError('git %s: %s' % (' '.join(args), r.stderr[-300:]))
    return r.stdout


SERVER = find_server_repo()


@unittest.skipIf(SERVER is None or shutil.which('node') is None, 'the server repo or node is not on this PC')
class RealManifestPairs(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        t = Path(self.tmp.name)
        self.clone = t / 'srv'
        subprocess.run(['git', 'clone', '-q', '--shared', '--no-checkout', str(SERVER), str(self.clone)], check=True,
                       capture_output=True, timeout=600)
        git(self.clone, 'config', 'user.name', 'Test')
        git(self.clone, 'config', 'user.email', 'test@example.invalid')
        git(self.clone, 'config', 'core.autocrlf', 'false')
        self.adir = t / 'ap'
        (self.adir / 'state').mkdir(parents=True)
        (self.adir / 'config.json').write_text(json.dumps({'weekend_branch': 'weekend'}), encoding='utf-8')
        self._old = dict(os.environ)
        os.environ.update(AUTOPILOT_DIR=str(self.adir), AUTOPILOT_SERVER_REPO=str(self.clone))

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._old)
        wt = self.adir / 'state' / 'train' / 'wt-server'
        if wt.exists():
            subprocess.run(['git', '-C', str(self.clone), 'worktree', 'remove', '--force', str(wt)], capture_output=True)
        self.tmp.cleanup()

    def manifest(self, commit):
        return json.loads(git(self.clone, 'show', '%s:src/shiru/MANIFEST.json' % commit))

    def check_copy(self, commit):
        """Every listed file is in the commit's src/shiru, and the digest is the copy's real one."""
        wt = self.adir / 'state' / 'train' / 'wt-server'
        git(wt, 'checkout', '-q', '--detach', commit)
        m = json.loads((wt / 'src' / 'shiru' / 'MANIFEST.json').read_text(encoding='utf-8'))
        tracked = {l[len('src/shiru/'):] for l in git(wt, 'ls-files', 'src/shiru').splitlines()}
        missing = [f for f in m['files'] if f not in tracked]
        self.assertEqual(missing, [], 'the manifest lists files that are not under src/shiru')
        self.assertEqual(m['digest'], train.shiru_digest(wt / 'src' / 'shiru', m['files']),
                         'the digest is not the copy\'s real digest')
        return m, tracked

    def test_real_pairs(self):
        rows = [l.split() for l in git(SERVER, 'log', '--format=%H %P', '-60', '--', 'src/shiru/MANIFEST.json').splitlines()]
        pairs = []
        for (c2, *p2), (c1, *p1) in zip(rows, rows[1:]):
            if len(p2) == 1 and p2[0] == c1 and len(p1) == 1:
                pairs.append((c1, c2, p1[0]))
            if len(pairs) >= PAIRS:
                break
        self.assertTrue(pairs, 'no pair of manifest commits directly on top of each other in the last 60')
        done, skipped = [], []
        for c1, c2, before in pairs:
            alone, why = train.build(self.adir, 'server', before, [c2])
            if alone is None:
                skipped.append('%s: %s' % (c2[:8], why))
                continue
            m_alone, _ = self.check_copy(alone)
            back, why = train.build(self.adir, 'server', c1, [alone])
            if back is None:
                skipped.append('%s back: %s' % (c2[:8], why))
                continue
            m_back, tracked = self.check_copy(back)
            want = self.manifest(c2)
            for k in ('files', 'skippedTests', 'unresolved'):
                self.assertEqual(sorted(m_back[k]), sorted(want[k]), '%s: %s differ' % (c2[:8], k))
            self.assertEqual(sorted(json.dumps(t, sort_keys=True) for t in m_back['tests']),
                             sorted(json.dumps(t, sort_keys=True) for t in want['tests']))
            self.assertEqual({k: sorted(v) for k, v in m_back['packages'].items()},
                             {k: sorted(v) for k, v in want['packages'].items()})
            self.assertEqual(m_back['commit'], want['commit'])
            same_code = subprocess.run(['git', '-C', str(self.clone), 'diff', '--quiet', c2, back, '--', 'src/shiru',
                                        ':(exclude)src/shiru/MANIFEST.json']).returncode == 0
            if same_code:
                self.assertEqual(m_back['digest'], want['digest'], '%s: the re-made digest is not the commit\'s own' % c2[:8])
            extra = sorted(tracked - set(m_back['files']) - {'MANIFEST.json', 'SOURCE.md'})
            want_extra = sorted({l[len('src/shiru/'):] for l in git(self.clone, 'ls-tree', '-r', '--name-only', c2,
                                                                     'src/shiru').splitlines()}
                                - set(want['files']) - {'MANIFEST.json', 'SOURCE.md'})
            self.assertEqual(extra, want_extra, 'the files under src/shiru that the manifest does not list changed')
            done.append(c2[:8])
        print('real manifest pairs resolved: %s; not replayable (a code conflict, not the manifest): %s'
              % (', '.join(done) or 'none', '; '.join(skipped) or 'none'))
        self.assertTrue(done, 'no real pair could be replayed: %s' % '; '.join(skipped))


if __name__ == '__main__':
    unittest.main()
