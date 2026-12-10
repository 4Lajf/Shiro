import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOL = Path(__file__).resolve().parents[1] / 'decisions_lock.py'
_FOUNDATION = Path(__file__).resolve().parents[3]
REAL_PAGE = _FOUNDATION / 'archive' / '02-decisions-log.md'
if not REAL_PAGE.exists():
    REAL_PAGE = _FOUNDATION / '02-decisions.md'


class DecisionsLockTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        d = Path(self.tmp.name)
        self.page = d / '02-decisions.md'
        self.lock = d / 'decisions.lock.json'
        shutil.copyfile(REAL_PAGE, self.page)
        self.env = dict(os.environ, AUTOPILOT_DIR=str(d))
        code, out = self.run_tool('snapshot')
        self.assertEqual(code, 0, out)
        self.assertRegex(out, r'recorded the words of \d+ rules')

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, cmd, *extra):
        args = [sys.executable, str(TOOL), cmd]
        if cmd in ('snapshot', 'check'):
            args += ['--decisions', str(self.page), '--lock', str(self.lock)]
        r = subprocess.run(args + list(extra), capture_output=True, env=self.env)
        return r.returncode, r.stdout.decode('utf-8', 'replace')

    def lines(self):
        return self.page.read_text(encoding='utf-8').split('\n')

    def save(self, lines):
        self.page.write_text('\n'.join(lines), encoding='utf-8', newline='\n')

    def rule_index(self, rid):
        pat = re.compile(r'· %s ·' % re.escape(rid))
        for i, l in enumerate(self.lines()):
            if pat.search(l) and ' · STATE:' in l:
                return i
        self.fail('rule %s not in the copy' % rid)

    def test_unchanged_passes(self):
        code, out = self.run_tool('check')
        self.assertEqual(code, 0, out)

    def test_state_change_passes(self):
        lines = self.lines()
        i = self.rule_index('R3')
        head, state = lines[i].split(' · STATE:', 1)
        lines[i] = head + ' · STATE: BROKEN (changed by the test)'
        self.save(lines)
        code, out = self.run_tool('check')
        self.assertEqual(code, 0, out)

    def test_changed_words_fail_and_name_the_rule(self):
        lines = self.lines()
        i = self.rule_index('R3')
        lines[i] = lines[i].replace('never searches by itself', 'may search by itself', 1)
        self.assertNotEqual(lines[i], self.lines()[i])
        self.save(lines)
        code, out = self.run_tool('check')
        self.assertEqual(code, 1)
        self.assertIn('rule R3 changed its words', out)
        self.assertEqual(len(out.strip().splitlines()), 1)

    def test_added_rule_fails(self):
        lines = self.lines()
        i = self.rule_index('R3')
        lines.insert(i + 1, '- **A new rule nobody made.** — "words" (2026-11-14) · R9999 · STATE: NOT BUILT')
        self.save(lines)
        code, out = self.run_tool('check')
        self.assertEqual(code, 1)
        self.assertIn('rule R9999 was added', out)

    def test_deleted_rule_fails(self):
        lines = self.lines()
        del lines[self.rule_index('R12')]
        self.save(lines)
        code, out = self.run_tool('check')
        self.assertEqual(code, 1)
        self.assertIn('rule R12 was removed', out)

    def test_moved_rule_passes(self):
        lines = self.lines()
        i = self.rule_index('R12')
        moved = lines.pop(i)
        lines.append(moved)
        self.save(lines)
        self.assertEqual(self.run_tool('check')[0], 0)

    def test_snapshot_does_not_overwrite_without_replace(self):
        self.assertEqual(self.run_tool('snapshot')[0], 1)
        self.assertEqual(self.run_tool('snapshot', '--replace')[0], 0)

    def test_missing_record_fails(self):
        self.lock.unlink()
        code, out = self.run_tool('check')
        self.assertEqual(code, 1)
        self.assertIn('no record', out)

    def test_compare(self):
        other = Path(self.tmp.name) / 'other.md'
        lines = self.lines()
        lines[self.rule_index('R1')] = lines[self.rule_index('R1')].replace('same', 'similar', 1)
        other.write_text('\n'.join(lines), encoding='utf-8')
        code, out = self.run_tool('compare', '--old', str(self.page), '--new', str(other))
        self.assertEqual(code, 1)
        self.assertIn('R1 changed', out)
        self.assertEqual(self.run_tool('compare', '--old', str(self.page), '--new', str(self.page))[0], 0)


if __name__ == '__main__':
    unittest.main()
