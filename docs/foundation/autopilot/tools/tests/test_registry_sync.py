"""Tests for registry_sync.py and for worklist.py's sectioned page. Each test works on made-up small files in its own
temporary folder, never on the real list or registry."""
import io
import json
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import registry_sync  # noqa: E402
import worklist  # noqa: E402


def item(iid, colour, registry, **kw):
    it = {'state': 'parked' if colour == 'never' else 'todo', 'attempts': 0, 'id': iid, 'title': 'Title of %s' % iid,
          'registry': registry, 'repo': 'none' if colour != 'green' else 'app', 'owner': 'owner' if colour == 'never' else 'app',
          'colour': colour, 'section': worklist.SECTION_OF_COLOUR[colour], 'paths': [], 'done_means': 'it works for %s' % iid}
    if colour == 'green':
        it['proof_marker'] = 'EXIT=0'
    it.update(kw)
    return it


def items():
    return [
        item('G1', 'green', ['1.1', '2.1']),
        item('G2', 'green', ['2.1']),
        item('N1', 'never', ['3.1'], questions=[{'id': 'A2', 'question': 'Which line for the seeders?'},
                                                {'id': 'p3-x', 'question': 'What should the row say?'}]),
        item('R1', 'read', ['4.1', '2.seen-x']),
    ]


SKIPPED = {'skipped': {'9.9': 'set-up before the weekend, not weekend work', '1.5': 'completed: see 08-completed.md'}}


def registry_text(g_items=2, swap=False):
    """A registry page in the agreed shape for the items above."""
    heads_a = ['### G1 · Title of G1', '', '- **1.1 First thing** — text. [was part 1a: questions waiting for you]',
               '  - a sub-line of 1.1', '', '- **2.1 Second thing** — text. [was part 2b: on the main line, not seen working]', '',
               '### G2 · Title of G2', '', '- (2.1: full text under G1 above; here only the part for this task: Title of G2)', '']
    if swap:
        heads_a = heads_a[7:] + heads_a[:7]
    return '\n'.join([
        '# 04. All open work, one list', '',
        '| Section | Tasks | Registry items |', '|---|---|---|',
        '| A. To build | %d | 2 |' % g_items,
        '| B. To build after your answer | 1 | 1 |',
        '| C. To read or measure | 1 | 1 |',
        '| D. Set-up before the weekend, not weekend work | - | 1 |', '',
        '## A. To build: %d tasks, 2 registry items' % g_items, ''] + heads_a + [
        '## B. To build after your answer: 1 tasks, 1 registry items', '',
        '### N1 · Title of N1', '', '- **3.1 Third thing** — text. [was part 3a: broken today]', '',
        '## C. To read or measure: 1 tasks, 1 registry items', '',
        '### R1 · Title of R1', '', '- **4.1 Fourth thing** — text. [was part 6a: measurement never made]', '',
        '- (2.seen-x: a reading of the old part 2, as it stood:)', '- **Read 13 Nov, a note.** text', '',
        '## D. Set-up before the weekend, not weekend work: 1 registry items', '',
        '- **9.9 Set-up thing** — text. [was part 9h: where work stopped on 13 Nov]', '',
        '## What stood around the items in the old parts', '', '**PART 2. On the main line**', '',
        '- **2.1, 3.8 (the restart):** a reading, not an item.', '',
        '## RECONCILIATION', '', '| A. The seven parking notes | 179 blocks | 149 |', ''])


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        self.adir = root / 'autopilot'
        self.adir.mkdir()
        self.reg = root / '04-open-work.md'
        self.write_list(items())
        (self.adir / 'weekend-list.skipped.json').write_text(json.dumps(SKIPPED), encoding='utf-8')
        self.reg.write_text(registry_text(), encoding='utf-8')
        self.render()

    def tearDown(self):
        self.tmp.cleanup()

    def write_list(self, its):
        (self.adir / 'weekend-list.json').write_text(json.dumps({'base': {}, 'items': its}, indent=1), encoding='utf-8')

    def render(self):
        with redirect_stdout(io.StringIO()):
            worklist.main(['--root', str(self.adir), 'render'])

    def check(self):
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = registry_sync.main(['check', '--root', str(self.adir), '--registry', str(self.reg)])
        return code, buf.getvalue()

    def edit_registry(self, old, new, count=1):
        text = self.reg.read_text(encoding='utf-8')
        self.assertIn(old, text)
        self.reg.write_text(text.replace(old, new, count), encoding='utf-8')

    def assertDiff(self, words):
        code, out = self.check()
        self.assertEqual(code, 1, out)
        self.assertIn(words, out)
        return out


class RegistrySyncTest(Base):
    def test_agreeing_files_pass(self):
        code, out = self.check()
        self.assertEqual(code, 0, out)
        self.assertIn('agree: 4 tasks (A to build 2, B to build after your answer 1, C to read or measure 1)', out)
        self.assertIn('5 registry items (A 2, B 1, C 1, D set-up 1, E found during the weekend 0)', out)

    def test_list_item_without_heading(self):
        self.write_list(items() + [item('R2', 'read', ['4.1'])])
        self.render()
        self.assertDiff('list item R2 has no heading in the registry')

    def test_heading_twice(self):
        self.edit_registry('### R1 · Title of R1\n', '### R1 · Title of R1\n\n### R1 · Title of R1\n')
        self.assertDiff('task R1 has 2 headings in the registry')

    def test_heading_of_unknown_task(self):
        self.edit_registry('### R1 · Title of R1\n', '### R1 · Title of R1\n\n### X9 · Not on the list\n')
        self.assertDiff('the registry has a heading for X9')

    def test_heading_in_wrong_section(self):
        self.edit_registry('## C. To read or measure: 1 tasks, 1 registry items\n\n### R1', '### R1')
        out = self.assertDiff('task R1 stands in section B of the registry; the list puts it in C')
        self.assertIn('the registry has no heading for section C', out)

    def test_order_differs(self):
        self.reg.write_text(registry_text(swap=True), encoding='utf-8')
        self.assertDiff("section A: the registry's order differs from the list's at place 1 (G2 in the registry, G1 in the list)")

    def test_named_number_neither_full_nor_pointer(self):
        self.edit_registry('- (2.1: full text under G1 above; here only the part for this task: Title of G2)\n', '')
        self.assertDiff('task G2 names 2.1, but its heading in the registry holds neither its text nor a pointer to it')

    def test_named_note_without_its_line(self):
        self.edit_registry('- (2.seen-x: a reading of the old part 2, as it stood:)\n', '')
        self.assertDiff('task R1 names 2.seen-x, but its heading')

    def test_pointer_only_and_full_text_nowhere(self):
        self.edit_registry('- **4.1 Fourth thing** — text. [was part 6a: measurement never made]', '- (4.1: full text under G1 above; here only x)')
        self.assertDiff('task R1 names 4.1, whose full text stands nowhere in the registry')

    def test_full_text_twice(self):
        self.edit_registry('- (2.1: full text under G1 above; here only the part for this task: Title of G2)',
                           '- **2.1 Second thing** — text. [was part 2b: on the main line, not seen working]')
        self.assertDiff('item 2.1 has its full text 2 times')

    def test_item_outside_sections(self):
        self.edit_registry('## RECONCILIATION\n', '## RECONCILIATION\n\n- **7.7 Lost item** — text.\n')
        self.assertDiff('item 7.7 stands outside the sections')

    def test_item_under_no_task(self):
        self.edit_registry('## B. To build after your answer: 1 tasks, 1 registry items\n\n',
                           '## B. To build after your answer: 1 tasks, 1 registry items\n\n- **7.7 Lost item** — text.\n\n')
        self.assertDiff('item 7.7 stands in section B under no task')

    def test_item_under_task_that_does_not_name_it(self):
        self.edit_registry('- **3.1 Third thing** — text. [was part 3a: broken today]\n',
                           '- **3.1 Third thing** — text. [was part 3a: broken today]\n\n- **7.7 Other** — text.\n')
        self.assertDiff('item 7.7 stands under task N1 (line')

    def test_setup_number_outside_section_d(self):
        self.edit_registry('- **9.9 Set-up thing** — text. [was part 9h: where work stopped on 13 Nov]\n', '')
        self.assertDiff('item 9.9 is set-up before the weekend (skipped file) but stands nowhere in section D')

    def test_other_number_in_section_d(self):
        self.edit_registry('- **9.9 Set-up thing**', '- **9.8 Set-up thing**')
        self.assertDiff('item 9.8 stands in section D but the skipped file does not hold it as set-up')

    def test_section_heading_count_wrong(self):
        self.edit_registry('## C. To read or measure: 1 tasks, 1 registry items', '## C. To read or measure: 2 tasks, 1 registry items')
        self.assertDiff("section C's heading says 2 tasks; the list has 1")

    def test_table_count_wrong(self):
        self.edit_registry('| B. To build after your answer | 1 | 1 |', '| B. To build after your answer | 1 | 3 |')
        self.assertDiff('the counts table says 3 registry items for section B; 1 stand in it')

    def test_page_not_rendered_again(self):
        md = self.adir / 'weekend-list.md'
        md.write_text(md.read_text(encoding='utf-8').replace('Title of R1', 'Old title'), encoding='utf-8')
        self.assertDiff('weekend-list.md is not what worklist.py render writes now')

    def test_page_missing(self):
        (self.adir / 'weekend-list.md').unlink()
        self.assertDiff('weekend-list.md does not exist')

    def test_page_head_count_wrong(self):
        md = self.adir / 'weekend-list.md'
        md.write_text(md.read_text(encoding='utf-8').replace('- To read or measure: 1.', '- To read or measure: 5.'), encoding='utf-8')
        self.assertDiff('weekend-list.md\'s head says 5 for "To read or measure"; the list has 1')

    def test_list_not_in_section_order(self):
        its = items()
        self.write_list([its[3]] + its[:3])
        self.render()
        self.assertDiff('the list is not in section order: item G1 (to build) stands after an item of a later section')

    def test_section_field_against_colour(self):
        its = items()
        its[3]['section'] = 'build'
        self.write_list(its)
        self.render()
        self.assertDiff('list item R1 says section "build" but its colour puts it in "read"')

    def test_found_during_the_weekend_section(self):
        e = ('## E. Found during the weekend, waiting for your pick: 1 registry items\n\n- **7.7 New find** — text.\n\n'
             '## What stood around')
        self.edit_registry('## What stood around', e)
        code, out = self.check()
        self.assertEqual(code, 0, out)
        self.assertIn('E found during the weekend 1', out)
        self.edit_registry('waiting for your pick: 1 registry items', 'waiting for your pick: 2 registry items')
        self.assertDiff("section E's heading says 2 registry items; 1 stand in it")

    def test_named_number_in_found_section(self):
        self.edit_registry('## What stood around', '## E. Found during the weekend, waiting for your pick: 1 registry items\n\n'
                           '- **3.1 Third again** — text.\n\n## What stood around')
        out = self.assertDiff('item 3.1 stands in section E (found during the weekend) but a task of the list names it')
        self.assertIn('item 3.1 has its full text 2 times', out)

    def test_unreadable_registry_is_exit_2(self):
        self.reg.unlink()
        code, out = self.check()
        self.assertEqual(code, 2, out)
        self.assertIn('cannot be read', out)


class SectionedPageTest(Base):
    def page(self):
        return (self.adir / 'weekend-list.md').read_text(encoding='utf-8')

    def test_head_counts_and_sections_in_order(self):
        md = self.page()
        self.assertIn('**4 tasks in three sections:**', md)
        self.assertIn('- To build: 2.', md)
        self.assertIn('- To build after your answer: 1.', md)
        self.assertIn('- To read or measure: 1.', md)
        a, b, c = md.index('## To build (2)'), md.index('## To build after your answer (1)'), md.index('## To read or measure (1)')
        self.assertLess(a, b)
        self.assertLess(b, c)
        self.assertLess(md.index('### G1 · Title of G1'), md.index('### G2 · Title of G2'))

    def test_entry_lines(self):
        md = self.page()
        self.assertIn('Repo: app. Area: app. Registry: 1.1, 2.1.', md)
        self.assertIn('Done means: it works for G1', md)
        self.assertIn('Repo: none. Area: yours. Registry: 3.1.', md)
        # a read item has no "Done means" line of its own in its entry
        r1 = md[md.index('### R1'):md.index('## Progress')]
        self.assertNotIn('Done means', r1)

    def test_parked_questions_with_choice_id_only_when_named(self):
        md = self.page()
        self.assertIn('- Choice A2 on the choices page: Which line for the seeders?', md)
        self.assertIn('- What should the row say?', md)
        self.assertNotIn('Choice p3-x', md)

    def test_long_question_is_cut_short(self):
        its = items()
        its[2]['questions'] = [{'id': 'C6', 'question': 'word ' * 80}]
        self.write_list(its)
        self.render()
        line = [l for l in self.page().split('\n') if l.startswith('- Choice C6')][0]
        self.assertTrue(line.endswith(' ...'), line)
        self.assertLess(len(line), 200)

    def test_same_list_same_page_and_no_time(self):
        first = self.page()
        self.render()
        self.assertEqual(first, self.page())
        self.assertNotIn(' at ', first.split('\n')[2])

    def test_state_change_writes_the_page_again(self):
        with redirect_stdout(io.StringIO()):
            code = worklist.main(['--root', str(self.adir), 'park', 'G2', '--why', 'blocked by a missing file'])
        self.assertEqual(code, 0)
        md = self.page()
        self.assertIn('State: parked: blocked by a missing file.', md)
        self.assertIn('## Parked during the work (1)', md)
        code, out = self.check()
        self.assertEqual(code, 0, out)

    def test_parked_by_design_not_in_progress_table(self):
        self.assertIn('## Parked during the work (0)', self.page())
        self.assertIn('3 to do, 0 being worked on, 0 done, 1 parked', self.page())

    def test_check_refuses_section_that_does_not_fit_colour(self):
        its = items()
        its[0]['section'] = 'read'
        self.write_list(its)
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = worklist.main(['--root', str(self.adir), 'check'])
        self.assertEqual(code, 1)
        self.assertIn('item G1 says section "read" but its colour "green" puts it in "build"', buf.getvalue())


if __name__ == '__main__':
    unittest.main()
