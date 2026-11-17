"""check.py checks the repo's own weekend list and registry wherever a run has pointed AUTOPILOT_DIR (registry 10.9):
with AUTOPILOT_DIR set to an empty folder it still exits 0, and it exits 1 when the repo's own list and registry differ.
Runs on a copy of docs/foundation in a temp git repo (the time check reads git's changes).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests -p "test_*.py"
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

FOUNDATION = Path(__file__).resolve().parents[3]


def git(cwd, *args):
    subprocess.run(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false']
                   + list(args), cwd=str(cwd), check=True, capture_output=True)


class CheckPyKitFolder(unittest.TestCase):
    def setUp(self):
        self.d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, str(self.d), True)
        self.found = self.d / 'repo' / 'docs' / 'foundation'
        shutil.copytree(str(FOUNDATION), str(self.found),
                        ignore=shutil.ignore_patterns('__pycache__', 'state', 'config.local.json*', '*.lock.json'))
        git(self.d / 'repo', 'init', '-q')
        git(self.d / 'repo', 'add', '-A')
        git(self.d / 'repo', 'commit', '-q', '-m', 'copy')
        self.empty = self.d / 'empty'
        self.empty.mkdir()

    def run_check(self):
        env = dict(os.environ, AUTOPILOT_DIR=str(self.empty), PYTHONIOENCODING='utf-8')
        r = subprocess.run([sys.executable, '-I', str(self.found / 'check.py')], cwd=str(self.d / 'repo'), env=env,
                           capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=300)
        return r.returncode, r.stdout + r.stderr

    def test_an_empty_kit_folder_still_checks_the_repos_own_list(self):
        code, out = self.run_check()
        self.assertEqual(code, 0, out)
        self.assertIn('registry_sync: registry and weekend list agree', out)
        self.assertNotIn('does not exist', out)

    def test_the_repos_own_list_and_registry_differing_still_fails(self):
        p = self.found / 'autopilot' / 'weekend-list.json'
        data = json.loads(p.read_text(encoding='utf-8'))
        gone = data['items'].pop()
        p.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding='utf-8')
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn('registry_sync:', out)
        self.assertIn('difference(s) between the registry and the weekend list', out, 'item %s dropped' % gone.get('id'))


if __name__ == '__main__':
    unittest.main()
