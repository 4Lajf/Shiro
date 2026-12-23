"""Unit tests for scripts/foundation/check.py anti-rot gates (sequential R1..RN, bloat, lines, paths, wikilinks)."""
import sys
import tempfile
import unittest
from pathlib import Path

FOUNDATION_DIR = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(FOUNDATION_DIR))
import check as foundation_check  # noqa: E402


class FoundationCheckTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / 'docs' / '00 - Start').mkdir(parents=True)
        (self.root / 'docs' / '05 - Rules & State').mkdir(parents=True)
        (self.root / 'docs' / '99 - Meta' / 'Archive').mkdir(parents=True)
        (self.root / 'common').mkdir(parents=True)
        (self.root / 'common' / 'real.js').write_text('export const ok = 1\n', encoding='utf-8')
        (self.root / 'docs' / '00 - Start' / 'Shiru Wiki.md').write_text('# Shiru Wiki\n', encoding='utf-8')
        (self.root / 'CLAUDE.md').write_text('# Start\nSee `common/real.js` (`R1`).\n', encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def write_rules(self, text):
        (self.root / 'docs' / '05 - Rules & State' / 'Active Owner Rules.md').write_text(text, encoding='utf-8')

    def test_clean_repo_passes(self):
        self.write_rules(
            '> [[Shiru Wiki]]\n- **R1 — First rule:** stays true.\n- **R2 — Second rule:** also true.\n'
            '| [[Shiru Wiki\\|Wiki Index]] |\n'
        )
        errors, stats = foundation_check.check_active_docs(self.root)
        self.assertEqual(errors, [])
        self.assertEqual(stats['defined_rules'], 2)

    def test_catches_non_sequential_and_stale_r_ids(self):
        self.write_rules('- **R1 — One:** ok.\n- **R3 — Skipped R2:** bad.\n')
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertTrue(any('RULE NUMBERING' in e for e in errors), errors)

        self.write_rules('- **R1 — One:** ok.\n')
        (self.root / 'CLAUDE.md').write_text('# Start\nOld archive ref (`R528`).\n', encoding='utf-8')
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertTrue(any('UNKNOWN ACTIVE R-IDs' in e and 'R528' in e for e in errors), errors)

    def test_catches_missing_path_and_broken_wikilink(self):
        self.write_rules('- **R1 — Broken:** `common/does-not-exist.js` and [[Missing Page]]\n')
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertTrue(any('MISSING PATH' in e and 'common/does-not-exist.js' in e for e in errors), errors)
        self.assertTrue(any('BROKEN WIKILINK' in e and '[[Missing Page]]' in e for e in errors), errors)

    def test_catches_bloat_and_long_lines(self):
        long_prose = '- **R1 — Long:** ' + ('x' * foundation_check.MAX_PROSE_LINE_CHARS) + '\n'
        self.write_rules(long_prose)
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertTrue(any('LONG LINE' in e for e in errors), errors)

        huge = '- **R1 — One:** ok.\n' + ('- filler line\n' * 1000)
        self.write_rules(huge)
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertTrue(any('BLOAT' in e for e in errors), errors)

    def test_ignores_archive_folder(self):
        self.write_rules('- **R1 — One:** ok.\n')
        (self.root / 'docs' / '99 - Meta' / 'Archive' / 'Old.md').write_text(
            '- `common/deleted-long-ago.js` [[Gone]] (`R999`)\n' + ('x' * 50000),
            encoding='utf-8',
        )
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
