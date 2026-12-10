"""check.py validates foundation provenance archive parity, active-rules.md traceability & bloat budget,
and time/state checks wherever AUTOPILOT_DIR points.
Runs on a copy of docs/foundation in a temp git repo (the time check reads git's changes).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests -p "test_*.py"
"""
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

    def test_clean_foundation_passes_with_empty_autopilot_dir(self):
        code, out = self.run_check()
        self.assertEqual(code, 0, out)
        self.assertIn('archive provenance:', out)
        self.assertIn('active-rules.md:', out)
        self.assertIn('0 untraced', out)

    def test_untraced_r_id_in_active_rules_fails(self):
        p = self.found / 'active-rules.md'
        p.write_text(p.read_text(encoding='utf-8') + '\n- Fake rule *(R99999)*\n', encoding='utf-8')
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn('UNTRACED R-IDs in active-rules.md', out)
        self.assertIn('R99999', out)

    def test_bloat_budget_exceeded_fails(self):
        p = self.found / 'active-rules.md'
        p.write_text(p.read_text(encoding='utf-8') + ('\n' + 'x' * 200) * 200, encoding='utf-8')
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn('BLOAT: active-rules.md', out)


if __name__ == '__main__':
    unittest.main()
