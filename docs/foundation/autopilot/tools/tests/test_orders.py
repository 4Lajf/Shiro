"""Tests for orders.py: the owner's orders kept outside the chats. Every test works on made-up record files in a
temporary folder (AUTOPILOT_RECORDS), its own autopilot folder (AUTOPILOT_DIR) and its own app repo with a decisions
page and an open-work list (AUTOPILOT_APP_REPO); never on real records."""
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
TOOL = TOOLS / 'orders.py'
sys.path.insert(0, str(TOOLS))
import orders  # noqa: E402

PROJ = 'X--Repo-App'
CHAT = '11111111-aaaa-4bbb-8ccc-000000000001'
FORK = '00000000-aaaa-4bbb-8ccc-000000000002'   # sorts before CHAT: its copies are read first
NOW = '2026-11-13T20:00:00+01:00'

DECISIONS = """# decisions

- **Old rule.** — "keep the obscure shows because they are the point of the whole app" (2026-11-01) · R10 · STATE: done
- **New rule.** — "upload the old archive to our file storage and then delete it from this pc" (2026-11-13) · R380
- **Short.** — "check the seven words only here now" (2026-11-13) · R381 · STATE: x
"""
OPEN_WORK = """# open work

- **9.47 Fix the thing** something
- **3.11 Another**
"""


def compact(record):
    """One record line as Claude Code writes it (no spaces after separators)."""
    return json.dumps(record, separators=(',', ':'))


def ts(hhmmss, day='2026-11-13'):
    return '%sT%sZ' % (day, hhmmss)


def user(uuid, at, text, session=CHAT, origin='human', **extra):
    e = {'parentUuid': None, 'isSidechain': False, 'promptId': 'p', 'type': 'user',
         'message': {'role': 'user', 'content': text}, 'uuid': uuid, 'timestamp': at, 'sessionId': session}
    if origin:
        e['origin'] = {'kind': origin}
    e.update(extra)
    return e


def queue(at, content, session=CHAT, op='enqueue'):
    return {'type': 'queue-operation', 'operation': op, 'timestamp': at, 'sessionId': session, 'content': content}


def attachment(uuid, at, prompt, session=CHAT, origin='human'):
    return {'parentUuid': None, 'isSidechain': False, 'attachment': {'type': 'queued_command', 'prompt': prompt,
            'origin': {'kind': origin}}, 'type': 'attachment', 'uuid': uuid, 'timestamp': at, 'sessionId': session}


def tool_result(uuid, at, size, session=CHAT):
    return {'parentUuid': None, 'isSidechain': False, 'promptId': 'p', 'type': 'user',
            'message': {'role': 'user', 'content': [{'tool_use_id': 'toolu_1', 'type': 'tool_result',
                                                      'content': 'x' * size}]},
            'uuid': uuid, 'timestamp': at, 'sessionId': session}


def title(text, session=CHAT):
    return {'type': 'custom-title', 'customTitle': text, 'sessionId': session}


class OrdersTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        base = Path(self.tmp.name)
        self.adir = base / 'autopilot'
        self.adir.mkdir()
        self.app = base / 'app'
        (self.app / 'docs' / 'foundation').mkdir(parents=True)
        (self.app / 'docs' / 'foundation' / '02-decisions.md').write_text(DECISIONS, encoding='utf-8')
        (self.app / 'docs' / 'foundation' / '04-open-work.md').write_text(OPEN_WORK, encoding='utf-8')
        self.records = base / 'projects'
        self.proj = self.records / PROJ
        self.proj.mkdir(parents=True)
        self.env = dict(os.environ, AUTOPILOT_DIR=str(self.adir), AUTOPILOT_APP_REPO=str(self.app),
                        AUTOPILOT_RECORDS=str(self.records), AUTOPILOT_SERVER_REPO=str(base / 'no-server'),
                        AUTOPILOT_NOW=NOW)

    def tearDown(self):
        self.tmp.cleanup()

    def run_tool(self, *args, now=None):
        env = dict(self.env, AUTOPILOT_NOW=now or NOW)
        r = subprocess.run([sys.executable, str(TOOL)] + list(args), capture_output=True, text=True,
                           encoding='utf-8', errors='replace', env=env, timeout=120)
        return r.returncode, r.stdout + r.stderr

    def scan(self, *extra, now=None):
        code, out = self.run_tool('scan', '--projects', PROJ, *extra, now=now)
        self.assertEqual(code, 0, out)
        return out

    def write(self, records, session=CHAT, folder=None, mode='w'):
        p = (folder or self.proj) / (session + '.jsonl')
        p.parent.mkdir(parents=True, exist_ok=True)
        with io.open(str(p), mode, encoding='utf-8', newline='\n') as f:
            for r in records:
                f.write((r if isinstance(r, str) else compact(r)) + '\n')
        return p

    def entries(self):
        p = self.adir / 'state' / 'orders.jsonl'
        if not p.exists():
            return []
        return [json.loads(l) for l in p.read_text(encoding='utf-8').splitlines() if l.strip()]

    # ---- reading ----

    def test_a_queued_message_and_its_later_copy_count_once_at_the_typed_time(self):
        self.write([title('Coordinator'),
                    queue(ts('10:00:00'), 'please fix the poster sizes'),
                    queue(ts('10:00:00'), None, op='dequeue'),
                    user('u1', ts('10:07:30'), 'please fix the poster sizes')])
        self.scan()
        e = self.entries()
        self.assertEqual(len(e), 1, e)
        self.assertEqual(e[0]['words'], 'please fix the poster sizes')
        self.assertEqual(e[0]['at'][11:16], '11:00')          # typed at 10:00 UTC, shown in local time
        self.assertEqual(e[0]['kind'], 'order')
        self.assertTrue(e[0]['chat'].endswith(CHAT + '.jsonl'))

    def test_queued_messages_merged_into_one_delivery_count_once(self):
        self.write([queue(ts('10:00:00'), 'first thing'), queue(ts('10:01:00'), 'second thing'),
                    user('u1', ts('10:05:00'), 'first thing\n\nsecond thing')])
        self.scan()
        self.assertEqual(len(self.entries()), 1)

    def test_a_queued_message_mid_turn_counts_once(self):
        self.write([queue(ts('10:00:00'), 'stop the server check'),
                    attachment('a1', ts('10:00:01'), [{'type': 'text', 'text': 'stop the server check'}])])
        self.scan()
        e = self.entries()
        self.assertEqual([x['words'] for x in e], ['stop the server check'])
        self.assertEqual(e[0]['source'], 'queued')

    def test_a_queued_message_never_delivered_counts_after_an_hour(self):
        self.write([queue(ts('17:30:00'), 'add the old archive too')])
        self.scan(now='2026-11-13T18:40:00+01:00')
        self.assertEqual(self.entries(), [])                  # 10 minutes old: may still be delivered
        self.scan(now='2026-11-13T20:00:00+01:00')
        e = self.entries()
        self.assertEqual([x['words'] for x in e], ['add the old archive too'])
        self.assertEqual(e[0]['source'], 'queued, never delivered')

    def test_a_queued_text_that_a_record_shows_is_not_his_is_dropped(self):
        self.write([queue(ts('10:00:00'), 'Coordinator watchdog: quietly check the chats'),
                    user('m1', ts('10:00:01'), 'Coordinator watchdog: quietly check the chats', origin=None, isMeta=True)])
        self.scan(now='2026-11-13T23:00:00+01:00')
        self.assertEqual(self.entries(), [])

    def test_a_reply_message_with_19_blocks_gives_19_orders_with_their_quotes(self):
        parts = []
        for n in range(1, 20):
            parts.append('<!-- reply %d -->\n> The coordinator said point %d.\n> Second quoted line %d.\n\nmy answer %d' % (n, n, n, n))
        text = '<system-reminder>\nLinked sessions now.\n</system-reminder>\n\n' + '\n\n'.join(parts)
        self.write([user('u1', ts('11:38:00'), text)])
        self.scan()
        e = self.entries()
        self.assertEqual(len(e), 19)
        self.assertEqual(len({x['msg'] for x in e}), 1)
        self.assertEqual([x['block'] for x in e], list(range(1, 20)))
        self.assertEqual(e[6]['quote'], 'The coordinator said point 7.\nSecond quoted line 7.')
        self.assertEqual(e[6]['words'], 'my answer 7')
        code, out = self.run_tool('stats', '--day', '2026-11-13')
        self.assertIn('1. messages he typed: 1 (19 orders', out)

    def test_unnumbered_reply_blocks_and_a_preamble(self):
        text = 'two things first\n\n<!-- reply 6 -->\n> point six\n\nyes good\n\n<!-- reply -->\n> point seven\n\nwhat is left?'
        blocks = orders.split_blocks(text)
        self.assertEqual(blocks, [(0, '', 'two things first'), (6, 'point six', 'yes good'),
                                  (7, 'point seven', 'what is left?')])

    def test_text_that_is_not_his_is_dropped(self):
        self.write([
            user('s1', ts('09:00:00'), 'This session is being continued from a previous conversation that ran out of context.',
                 origin=None, isCompactSummary=True),
            user('s2', ts('09:01:00'), 'This session is being continued from a previous conversation.', origin=None),
            user('n1', ts('09:02:00'), '<task-notification>\n<status>completed</status>\n</task-notification>', origin='task-notification'),
            user('n2', ts('09:03:00'), '<task-notification>\n<status>completed</status>\n</task-notification>', origin=None),
            user('c1', ts('09:04:00'), '<cross-session-message from="local_1">do this now</cross-session-message>', origin='peer'),
            user('c2', ts('09:05:00'), '<cross-session-message from="local_1">do this now</cross-session-message>', origin=None),
            user('r1', ts('09:06:00'), '<system-reminder>\nonly a reminder\n</system-reminder>', origin=None),
            user('r2', ts('09:07:00'), '[SYSTEM NOTIFICATION] the job ended', origin=None),
            user('h1', ts('09:08:00'), 'Stop hook feedback:\nplease add the check', origin=None),
            user('k1', ts('09:09:00'), '<command-name>/compact</command-name>', origin=None),
            user('k2', ts('09:10:00'), '<local-command-stdout>done</local-command-stdout>', origin=None),
            user('k3', ts('09:11:00'), '/goal clear'),
            user('b1', ts('09:12:00'), 'Ignore any other conversation or user messages; do only this task.', origin=None),
            user('mm', ts('09:13:00'), 'meta words', origin=None, isMeta=True),
            user('sc', ts('09:14:00'), 'a helper line', isSidechain=True),
            tool_result('t1', ts('09:15:00'), 50),
            user('ok', ts('09:16:00'), '<system-reminder>\nLinked sessions now.\n</system-reminder>\n\n\nwhat about the audits?'),
        ])
        self.write([user('sub1', ts('09:20:00'), 'make the helper do it')],
                   session='agent-a1', folder=self.proj / CHAT / 'subagents')
        self.scan()
        self.assertEqual([x['words'] for x in self.entries()], ['what about the audits?'])

    def test_a_question_form_answer_is_his(self):
        rec = user('q1', ts('09:00:00'), [{'type': 'tool_result', 'content': 'Your questions have been answered: ...',
                                           'tool_use_id': 't'}], origin=None)
        rec['toolUseResult'] = {'questions': [], 'answers': {'Which preset?': 'Collapse to one'}}
        self.write([rec])
        self.scan()
        e = self.entries()
        self.assertEqual([(x['quote'], x['words'], x['source']) for x in e], [('Which preset?', 'Collapse to one', 'answer form')])

    def test_copies_in_a_fork_belong_to_their_own_chat_and_count_once(self):
        rec = user('u1', ts('09:00:00'), 'make the page for my choices', session=CHAT)
        self.write([title('Coordinator'), rec])
        self.write([title('Coordinator', session=CHAT), rec, user('u2', ts('09:30:00'), 'and add a button', session=FORK)],
                   session=FORK)
        self.scan()
        e = self.entries()
        self.assertEqual(len(e), 2, e)
        home = {x['words']: x['chat'].split('/')[-1] for x in e}
        self.assertEqual(home['make the page for my choices'], CHAT + '.jsonl')
        self.assertEqual(home['and add a button'], FORK + '.jsonl')

    def test_a_message_redelivered_into_a_continuation_counts_once_at_the_first_time(self):
        text = 'okay so what about the entire guard rails thing and the zip archive'
        self.write([user('u1', ts('17:32:28'), text)])
        self.write([user('u9', ts('17:35:15'), text, session=FORK)], session=FORK)
        self.scan()
        e = self.entries()
        self.assertEqual(len(e), 1)
        self.assertEqual(e[0]['at'][11:19], '18:32:28')

    def test_the_same_short_words_typed_again_later_are_two_orders(self):
        self.write([user('u1', ts('09:00:00'), 'focus solely on making tree clean now'),
                    user('u2', ts('09:09:00'), 'focus solely on making tree clean now')])
        self.scan()
        self.assertEqual(len(self.entries()), 2)

    def test_a_big_file_is_read_incrementally(self):
        big = 'x' * 400000
        recs = []
        for i in range(250):                                  # about 100 MB of tool results, as in the biggest chat
            recs.append(tool_result('t%d' % i, ts('08:%02d:%02d' % (i // 60, i % 60)), len(big)))
            if i % 50 == 0:
                recs.append(user('m%d' % i, ts('08:%02d:%02d' % (i // 60, i % 60)), 'check item %d now' % i))
        p = self.write(recs)
        self.assertGreater(p.stat().st_size, 99 * 10 ** 6)
        out = self.scan()
        self.assertEqual(len(self.entries()), 5, out)
        out = self.scan()
        self.assertIn('(0.0 MB new)', out)
        self.assertEqual(len(self.entries()), 5)
        # a line still being written is left for the next scan
        with io.open(str(p), 'a', encoding='utf-8', newline='\n') as f:
            f.write(compact(user('n1', ts('09:00:00'), 'add the new line'))[:-5])
        self.scan()
        self.assertEqual(len(self.entries()), 5)
        with io.open(str(p), 'a', encoding='utf-8', newline='\n') as f:
            f.write(compact(user('n1', ts('09:00:00'), 'add the new line'))[-5:] + '\n')
        out = self.scan()
        self.assertIn('(0.0 MB new)', out)
        self.assertEqual([x['words'] for x in self.entries()][-1], 'add the new line')
        self.assertEqual(len(self.entries()), 6)

    def test_since_drops_older_messages(self):
        self.write([user('u1', ts('08:00:00', '2026-11-12'), 'make the old thing'),
                    user('u2', ts('08:00:00'), 'make the new thing')])
        self.scan('--since', '2026-11-13T00:00')
        self.assertEqual([x['words'] for x in self.entries()], ['make the new thing'])

    # ---- kinds and masking ----

    def test_kinds_by_fixed_rules(self):
        k = orders.kind_of
        self.assertEqual(k('so did this audit even started?'), 'question')
        self.assertEqual(k('why is this a narrower find'), 'question')
        self.assertEqual(k('is that added to global registry'), 'question')
        self.assertEqual(k('do you have it'), 'question')
        self.assertEqual(k('do that'), 'order')
        self.assertEqual(k('yes do that'), 'order')
        self.assertEqual(k('upload it to our file storage'), 'order')
        self.assertEqual(k('ok, remove the hook'), 'order')
        self.assertEqual(k('yes', quote='Should I start?'), 'answer')
        self.assertEqual(k('keep', quote='Keep or drop?'), 'answer')
        self.assertEqual(k('skip'), 'answer')
        self.assertEqual(k('anilist than mal'), 'remark')
        self.assertEqual(k(''), 'remark')

    def test_keys_and_tokens_are_masked_when_shown(self):
        m = orders.mask
        self.assertNotIn('abcdef0123456789abcdef', m('the key is abcdef0123456789abcdef0123'))
        self.assertNotIn('eyJhbGciOiJIUzI1NiJ9abc', m('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9abc.def'))
        self.assertNotIn('ghp_aaaaaaaaaaaaaaaaaaaaaaaa1', m('use ghp_aaaaaaaaaaaaaaaaaaaaaaaa1 for it'))
        self.assertEqual(m('the key point is simple'), 'the key point is simple')
        self.assertEqual(m('chat 8c0d3860-a6db-4504-bfc9-16f26381ba50'), 'chat 8c0d3860-a6db-4504-bfc9-16f26381ba50')

    def test_open_lists_oldest_first_and_masks_tokens(self):
        self.write([user('u2', ts('16:00:00'), 'fix the list'),
                    user('u1', ts('15:00:00'), 'set the token to sk-abcdefghijklmnopqrstuvwx123 please'),
                    user('u3', ts('18:55:00'), 'add the button')])
        self.scan()
        code, out = self.run_tool('open')
        self.assertEqual(code, 1, out)
        lines = [l for l in out.splitlines() if l.startswith('O')]
        self.assertEqual(len(lines), 2, out)                  # the 18:55 one is 5 minutes old
        self.assertIn('16:00', lines[0])                      # 15:00 UTC is 16:00 here
        self.assertIn('fix the list', lines[1])
        self.assertNotIn('abcdefghijklmnopqrstuvwx', out)
        self.assertIn('1 younger', out)
        raw = self.entries()
        self.assertIn('sk-abcdefghijklmnopqrstuvwx123', ' '.join(x['words'] for x in raw))   # stored exactly

    # ---- closing ----

    def one(self, words='fix the poster sizes', at='09:00:00'):
        self.write([user('u1', ts(at), words)])
        self.scan()
        return self.entries()[0]['id']

    def test_done_needs_a_proof(self):
        eid = self.one()
        for how in ('ok', 'done it', 'see docs/foundation/missing.md', 'rule R999', 'commit abc1234f'):
            code, out = self.run_tool('done', eid, '--how', how)
            self.assertEqual(code, 1, (how, out))
            self.assertIn('refused', out)
        code, out = self.run_tool('done', eid, '--how', 'written into docs/foundation/02-decisions.md')
        self.assertEqual(code, 0, out)
        e = self.entries()[0]
        self.assertEqual((e['state'], e['closed_by']), ('done', 'done'))
        code, out = self.run_tool('done', eid, '--how', 'answered at 14:05')
        self.assertEqual(code, 1, out)                        # already closed

    def test_done_by_a_time_a_rule_or_a_commit(self):
        self.write([user('u1', ts('09:00:00'), 'fix a'), user('u2', ts('09:10:00'), 'fix b'),
                    user('u3', ts('09:20:00'), 'fix c')])
        self.scan()
        ids = [e['id'] for e in self.entries()]
        self.assertEqual(self.run_tool('done', ids[0], '--how', 'answered in the chat at 14:05')[0], 0)
        self.assertEqual(self.run_tool('done', ids[1], '--how', 'R380 written')[0], 0)
        g = ['git', '-C', str(self.app), '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false']
        subprocess.run(['git', 'init', '-q', str(self.app)], check=True)
        subprocess.run(g + ['add', '-A'], check=True)
        subprocess.run(g + ['commit', '-q', '-m', 'x'], check=True)
        sha = subprocess.run(['git', '-C', str(self.app), 'rev-parse', 'HEAD'], capture_output=True,
                             text=True).stdout.strip()
        code, out = self.run_tool('done', ids[2], '--how', 'fixed in %s' % sha)
        self.assertEqual(code, 0, out)

    def test_placed_needs_a_place_that_exists(self):
        self.write([user('u%d' % i, ts('09:%02d:00' % i), 'fix thing %d' % i) for i in range(5)])
        (self.adir / 'weekend-list.json').write_text(json.dumps({'items': [{'id': 'app-dates'}]}), encoding='utf-8')
        (self.adir / 'ledger.jsonl').write_text(json.dumps({'id': 'L0007'}) + '\n', encoding='utf-8')
        self.scan()
        ids = [e['id'] for e in self.entries()]
        for ref in ('R999', '9.99', 'L0008', 'not-an-item', ''):
            code, out = self.run_tool('placed', ids[0], '--ref', ref)
            self.assertEqual(code, 1, (ref, out))
        self.assertIn('no rule R999', self.run_tool('placed', ids[0], '--ref', 'R999')[1])
        for eid, ref in zip(ids, ('R380', 'R10', '9.47', 'app-dates', 'L0007')):
            code, out = self.run_tool('placed', eid, '--ref', ref)
            self.assertEqual(code, 0, (ref, out))
        self.assertEqual({e['state'] for e in self.entries()}, {'placed'})

    def test_auto_closed_when_a_later_foundation_line_quotes_8_words(self):
        self.write([user('u1', ts('09:00:00'), 'uhhh dont care, upload the old archive to our file storage and then delete it from this pc'),
                    user('u2', ts('09:05:00'), 'please check the seven words only here now'),
                    user('u3', ts('09:10:00'), 'remember keep the obscure shows because they are the point of the whole app')])
        self.scan()
        e = {x['words'][:12]: x for x in self.entries()}
        self.assertEqual(e['uhhh dont ca']['state'], 'auto')
        self.assertIn('02-decisions.md line 4', e['uhhh dont ca']['how'])
        self.assertEqual(e['remember kee']['state'], 'open')   # the line that quotes it is older (1 Nov)
        self.assertEqual(e['please check']['state'], 'open')   # "check the seven words only here now" is 7 words

    def test_8_words_in_a_row_exactly(self):
        grams = {tuple('a b c d e f g h'.split()): [('02-decisions.md', 3, ('date', '2026-11-13'))]}
        at = orders.parse_time('2026-11-13T10:00:00+01:00')
        self.assertTrue(orders.quoted_by(grams, 'x a b c d e f g h y', at))
        self.assertFalse(orders.quoted_by(grams, 'a b c d e f g', at))
        self.assertFalse(orders.quoted_by(grams, 'a b c d x e f g h', at))
        old = orders.parse_time('2026-11-14T10:00:00+01:00')
        self.assertFalse(orders.quoted_by(grams, 'a b c d e f g h', old))

    def test_answers_and_remarks_close_by_themselves_after_a_day_orders_never(self):
        self.write([user('u1', ts('09:00:00', '2026-11-11'), 'yes', ),
                    user('u2', ts('09:01:00', '2026-11-11'), 'anilist than mal'),
                    user('u3', ts('09:02:00', '2026-11-11'), 'fix the poster sizes'),
                    user('u4', ts('09:03:00', '2026-11-11'), 'why is it slow?')])
        self.scan('--since', '2026-11-10T00:00')
        state = {x['words']: (x['state'], x.get('closed_by')) for x in self.entries()}
        self.assertEqual(state['yes'], ('auto', 'age'))
        self.assertEqual(state['anilist than mal'], ('auto', 'age'))
        self.assertEqual(state['fix the poster sizes'], ('open', None))
        self.assertEqual(state['why is it slow?'], ('open', None))
        code, out = self.run_tool('open')
        self.assertIn('2 answers and remarks closed by themselves', out)

    def test_page_and_stats(self):
        self.write([title('Coordinator: index'),
                    user('u1', ts('09:00:00'), '<!-- reply 1 -->\n> Shall I start?\n\nyes do that\n\n<!-- reply 2 -->\n> And the rest?\n\nwhy not now?'),
                    user('u2', ts('10:00:00'), 'keep the obscure shows because they are the point of the whole app, right?')])
        self.scan()
        code, out = self.run_tool('page')
        self.assertEqual(code, 0, out)
        page = (self.adir / 'state' / 'orders-open.md').read_text(encoding='utf-8')
        self.assertIn('Messages he typed: 2 (3 orders', page)
        self.assertIn('"Coordinator: index"', page)
        self.assertIn('> Shall I start?', page)
        self.assertIn('orders.py done O00001 --how', page)
        ids = [e['id'] for e in self.entries()]
        self.run_tool('done', ids[0], '--how', 'started at 10:05')
        code, out = self.run_tool('stats', '--day', '2026-11-13')
        self.assertEqual(code, 0, out)
        self.assertIn('1. messages he typed: 2 (3 orders', out)
        self.assertIn('2. orders open longer than 15 min at some time that day: 3 questions and orders', out)
        self.assertIn('3. questions he asked that an older line of the decisions page already answers (8 of his words in a row): 1', out)
        self.assertIn('4. closed that day: done 1, placed 0', out)
        self.assertIn('not counted here', out)

    def test_nothing_is_written_outside_the_state_folder(self):
        p = self.write([user('u1', ts('09:00:00'), 'fix the poster sizes')])
        before = p.read_bytes()
        self.scan()
        self.run_tool('page')
        self.assertEqual(p.read_bytes(), before)
        made = sorted(x.name for x in self.adir.rglob('*') if x.is_file())
        self.assertEqual(made, ['orders-open.md', 'orders-scan.json', 'orders.jsonl'])


if __name__ == '__main__':
    unittest.main()
