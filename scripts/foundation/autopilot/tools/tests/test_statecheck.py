"""Tests for statecheck.py. The table holds real lines of docs/foundation/03-state.md as it stood on 13 Nov 2026 at
19:13 (commit cf96f43d8): 41 bullets, of which these four fail; every other passes as it is. The first version failed
6 of them; two loosenings (where it was read, in words; a time to the second) brought it to 4. Two more (a commit id
without backticks; a sub-bullet under a bullet with a source) were made for the parked notes of 13 Nov, where 7 of 56
bullets still fail. The git and parked-note parts run on temporary folders, never on the real repo or the kit's real
state folder."""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import statecheck as sc  # noqa: E402

PASS = [
    # a source in backticks
    '- **Installer:** `D:/Projekty/shiro-e45/electron/dist/win-Shiro-v6.8.0-beta.2-installer.exe`, 152,818,311 bytes',
    # a time of reading
    '- **Nothing has been judged by this version yet** (read 08:38: the server\'s own re-judge counters stand at 0 for it).',
    '- **Freezes on this version (read 13 Nov 05:00):** 9 freezes of 1.1 to 2.5 s in the 5.5 hours after the start.',
    '- **Third deploy of 13 Nov, live since 13:03:57** (main line at `e129c878`, checked on rented machines at 11:09)',
    # where it was read, in words
    '- **Installing it changes on the owner\'s own profile, once, at the first start** (read in the code, not seen on a '
    'profile): a seeding limit of "no limit" becomes 10.',
    # a time to the second, copied from a record
    '- **A hand-started run of everything due runs since 14:41:07** on the version live since 14:06 (12,568 episodes).',
    # reported, not checked
    '- The matcher chat says its branch is pushed (reported by the matcher chat, not checked).',
]
FAIL = [
    '- **Runs on:** Electron 45.2.3.',
    '- **Last night\'s nightly run failed** (07:07, exit code 1): one rented machine for 10,962 episodes, time limit hit '
    'at 7,896 judged, nothing merged.',
    '- **The re-judge of 2026-11-12** (8,023 episodes, $0.94): 3,677 answers changed, all stored.',
    '- 62 checkpoint references in the app repo made by other tools on 4 November.',
]


class TableTest(unittest.TestCase):
    def test_real_lines_that_pass(self):
        for line in PASS:
            with self.subTest(line=line[:50]):
                self.assertEqual(sc.check_lines('03-state.md', [(1, line)]), [])

    def test_real_lines_that_fail_and_why(self):
        for line in FAIL:
            with self.subTest(line=line[:50]):
                p = sc.check_lines('03-state.md', [(7, line)])
                self.assertEqual(len(p), 1)
                self.assertIn('03-state.md:7: this state names no source', p[0])

    def test_a_section_with_a_source_covers_its_bullets(self):
        page = ['## Both repos', '', 'Read 13 Nov 12:50 with `git branch -a` and `git worktree list` in both.',
                '- On 12 Nov, before the clean-up, the two repos had 170 and 208 branches.',
                '### Not seen working (known on 2026-11-13 at 10:05)',
                '- Anything on Android: nothing was run on a device.',
                '## Left on disk', '- 62 checkpoint references in the app repo.']
        added = list(enumerate(page, 1))
        p = sc.check_lines('x.md', added, page)
        self.assertEqual(len(p), 1, p)
        self.assertIn('x.md:8:', p[0])

    def test_a_sub_bullet_inherits_its_parent(self):
        page = ['## App', '- The branch tip is `claude/short-words-1113` (read 15:20):', '  - one commit ahead of the '
                'hand-over', '- No code was changed.', '  - nothing either']
        p = sc.check_lines('x.md', list(enumerate(page, 1)), page)
        self.assertEqual([l.split(':')[1] for l in p], ['4', '5'])

    def test_questions_and_plain_text_are_not_states(self):
        self.assertEqual(sc.check_lines('x.md', [(1, '- Whether to send the provider a question at all.'),
                                                 (2, '- Is the copy still needed?'), (3, 'A plain sentence.')]), [])


def git(repo, *args):
    r = subprocess.run(['git', '-C', str(repo)] + list(args), capture_output=True, text=True)
    if r.returncode != 0:
        raise AssertionError(r.stderr)
    return r.stdout


class FilesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.repo = root / 'app'
        self.adir = root / 'autopilot'
        (self.repo / 'docs' / '05 - Rules & State').mkdir(parents=True)
        git(self.repo, 'init', '-q')
        git(self.repo, 'config', 'user.email', 't@example.invalid')
        git(self.repo, 'config', 'user.name', 't')
        git(self.repo, 'config', 'core.autocrlf', 'false')
        self.page = self.repo / 'docs' / '05 - Rules & State' / 'Current State.md'
        self.page.write_text('# State\n\n## Server\n- Old line with no source.\n', encoding='utf-8')
        git(self.repo, 'add', '.')
        git(self.repo, 'commit', '-q', '-m', 'base')
        self.parked = self.repo / '.local' / 'audit-x' / 'parked'
        self.parked.mkdir(parents=True)
        (self.parked / 'app.md').write_text('# App\n- An old state with no source.\n', encoding='utf-8')
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.repo))

    def tearDown(self):
        self.tmp.cleanup()

    def tool(self, *args):
        r = subprocess.run([sys.executable, '-I', str(TOOLS / 'statecheck.py')] + list(args), capture_output=True,
                           text=True, encoding='utf-8', errors='replace', env=self.env, timeout=60)
        return r.returncode, r.stdout + r.stderr

    def test_page_only_added_lines(self):
        code, out = self.tool()
        self.assertEqual(code, 0, out)
        self.assertIn('first run: 1 parked note(s) recorded', out)
        with open(self.page, 'a', encoding='utf-8') as f:
            f.write('- New: the nightly run is fine.\n- New: live (read 18:40 on the status page).\n')
        code, out = self.tool()
        self.assertEqual(code, 1, out)
        self.assertIn('Current State.md:5:', out)
        self.assertNotIn('Current State.md:4:', out)
        self.assertNotIn('Current State.md:6:', out)

    def test_parked_note_added_line_fails_until_fixed(self):
        self.assertEqual(self.tool()[0], 0)                       # first run records the note as it is
        note = self.parked / 'app.md'
        note.write_text(note.read_text(encoding='utf-8') + '- The tip is one commit ahead.\n', encoding='utf-8')
        code, out = self.tool()
        self.assertEqual(code, 1, out)
        self.assertIn('parked/app.md:3:', out)
        self.assertEqual(self.tool()[0], 1)                       # still failing: not recorded
        note.write_text(note.read_text(encoding='utf-8').replace('ahead.', 'ahead (`git log -1`, read 18:41).'),
                        encoding='utf-8')
        self.assertEqual(self.tool()[0], 0)
        rec = json.loads((self.adir / 'state' / 'statecheck-parked.json').read_text(encoding='utf-8'))
        self.assertIn('.local/audit-x/parked/app.md', rec)

    def test_a_new_parked_note_is_read_whole(self):
        self.assertEqual(self.tool()[0], 0)
        (self.parked / 'new.md').write_text('# New\n- It is done.\n', encoding='utf-8')
        code, out = self.tool()
        self.assertEqual(code, 1, out)
        self.assertIn('parked/new.md:2:', out)


if __name__ == '__main__':
    unittest.main()
