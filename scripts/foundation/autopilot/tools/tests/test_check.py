"""Unit tests for scripts/foundation/check.py (paths, wikilinks, canvases)."""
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
        (self.root / 'docs' / '00 - Start' / 'Shiro Wiki.md').write_text('# Shiro Wiki\n', encoding='utf-8')
        (self.root / 'CLAUDE.md').write_text('# Start\nSee `common/real.js` (`R1`).\n', encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def write_rules(self, text):
        (self.root / 'docs' / '05 - Rules & State' / 'Active Owner Rules.md').write_text(text, encoding='utf-8')

    def test_clean_repo_passes_whatever_the_wording(self):
        self.write_rules('> [[Shiro Wiki]] | [[Shiro Wiki\\|Wiki Index]]\n- **R7 — One:** `common/real.js` (`R528`)\n' + 'x' * 50_000)
        errors, count = foundation_check.check_active_docs(self.root)
        self.assertEqual(errors, [])
        self.assertEqual(count, 3)

    def test_catches_missing_path_and_broken_wikilink(self):
        self.write_rules('`common/does-not-exist.js`, `docs/00 - Start/Gone.md`, `docs/00 - Start/Shiro Wiki.md`, `scripts/tool.mjs --flag` and [[Missing Page]]\n')
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertEqual(len(errors), 3, errors)
        self.assertTrue(any('MISSING PATH' in e and 'common/does-not-exist.js' in e for e in errors), errors)
        self.assertTrue(any('MISSING PATH' in e and 'docs/00 - Start/Gone.md' in e for e in errors), errors)
        self.assertTrue(any('BROKEN WIKILINK' in e and '[[Missing Page]]' in e for e in errors), errors)

    def test_names_the_line_also_behind_a_block_of_code(self):
        self.write_rules('one\n```js\na\nb\n```\nsix\n`common/does-not-exist.js`\n')
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertEqual(len(errors), 1, errors)
        self.assertIn('Active Owner Rules.md:7 ->', errors[0])

    def test_catches_broken_canvas_file(self):
        (self.root / 'docs' / 'Map.canvas').write_text('{"nodes":[{"type":"file","file":"docs/Gone.md"},{"type":"text","text":"`R999`"}]}', encoding='utf-8')
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertEqual(errors, ['BROKEN CANVAS FILE NODE: docs/Map.canvas -> docs/Gone.md'])

    def test_ignores_archive_folder(self):
        (self.root / 'docs' / '99 - Meta' / 'Archive' / 'Old.md').write_text('- `common/deleted-long-ago.js` [[Gone]]\n', encoding='utf-8')
        errors, _ = foundation_check.check_active_docs(self.root)
        self.assertEqual(errors, [])


if __name__ == '__main__':
    unittest.main()
