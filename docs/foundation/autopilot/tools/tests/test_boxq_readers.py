"""boxq's readers on saved real logs (fixtures/boxq/README.md names each one's source)."""
import json
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import FIX, boxq  # noqa: E402


def text(rel):
    return (FIX / rel).read_text(encoding='utf-8')


class SuiteReader(unittest.TestCase):
    def read(self, folder, kind='suite', rc=0, **ctx):
        log = (FIX / folder / 'suite.log').read_text(encoding='utf-8') if (FIX / folder / 'suite.log').exists() else ''
        ctx.setdefault('exceptions', [])
        return boxq.read_selftests(FIX / folder, rc, log, kind, ctx)

    def test_clean_run_passes(self):
        o = self.read('suite-pass-494f08b4')
        self.assertEqual(o['class'], 'passed', o['detail'])
        self.assertIn('155/158', o['detail'])

    def test_assert_count_change_and_red_server_tests_go_to_the_control_rerun(self):
        o = self.read('suite-fail-9bd5397d')
        self.assertIsNone(o['class'])
        self.assertEqual(o['next'], 'control')
        self.assertEqual(o['data']['failing_selftests'], ['common/modules/torrentEpisodes.selftest.mjs'])
        self.assertEqual(len(o['data']['failing_index']), 3)

    def test_an_exact_exception_excuses_only_its_count(self):
        exc = [{'test': 'common/modules/torrentEpisodes.selftest.mjs', 'pass': True, 'asserts': 117, 'piece': 'p4-4-4'}]
        o = self.read('suite-fail-9bd5397d', exceptions=exc)
        self.assertEqual(o['data']['failing_selftests'], [])
        self.assertEqual(o['data']['excused'][0][2], 'p4-4-4')
        self.assertEqual(o['next'], 'control', 'the 3 red server tests are not excused by it')
        o = self.read('suite-fail-9bd5397d', kind='selftests', exceptions=exc)
        self.assertEqual(o['class'], 'passed', o['detail'])

    def test_a_later_piece_changing_the_same_test_again_is_not_excused(self):
        exc = [{'test': 'common/modules/torrentEpisodes.selftest.mjs', 'pass': True, 'asserts': 120, 'piece': 'p4-4-4'}]
        o = self.read('suite-fail-9bd5397d', kind='selftests', exceptions=exc)
        self.assertEqual(o['data']['failing_selftests'], ['common/modules/torrentEpisodes.selftest.mjs'])

    def test_the_last_entry_for_a_test_is_the_one_in_force(self):
        exc = [{'test': 'common/modules/torrentEpisodes.selftest.mjs', 'pass': True, 'asserts': 117, 'piece': 'a'},
               {'test': 'common/modules/torrentEpisodes.selftest.mjs', 'pass': True, 'asserts': 119, 'piece': 'b'}]
        o = self.read('suite-fail-9bd5397d', kind='selftests', exceptions=exc)
        self.assertEqual(o['next'], 'control')

    def test_an_entry_turning_a_passing_test_into_a_failure_is_refused(self):
        exc = [{'test': 'scripts/replay-pacing-selftest.mjs', 'pass': False, 'asserts': 0, 'piece': 'p5-5-2'}]
        o = self.read('suite-fail-7c17b051', kind='selftests', exceptions=exc)
        self.assertEqual(o['next'], 'control')
        self.assertTrue(any('turns a test that passes' in r for r in o['data']['refused']), o['data']['refused'])

    def test_new_tests_only_a_passing_one_with_its_exact_count(self):
        frozen = {'scripts/x.mjs': {'pass': True}}
        results = {'results': [{'file': 'scripts/new.mjs', 'code': 0, 'asserts': 12},
                               {'file': 'scripts/newfail.mjs', 'code': 1, 'asserts': 3}]}
        diffs = [('scripts/new.mjs', 'not in the frozen file (new test: re-freeze)'),
                 ('scripts/newfail.mjs', 'not in the frozen file (new test: re-freeze)')]
        entries = [{'test': 'scripts/new.mjs', 'pass': True, 'asserts': 12, 'piece': 'p'},
                   {'test': 'scripts/newfail.mjs', 'pass': False, 'asserts': 3, 'piece': 'p'}]
        bad, ok, refused = boxq.excuse_diffs(diffs, results, frozen, entries)
        self.assertEqual([e[0] for e in ok], ['scripts/new.mjs'])
        self.assertEqual([k for k, _ in bad], ['scripts/newfail.mjs'])
        self.assertTrue(any('adds a failing test' in r for r in refused))
        bad, ok, _ = boxq.excuse_diffs(diffs[:1], results, frozen, [dict(entries[0], asserts=11)])
        self.assertEqual(len(bad), 1, 'a new test with another count than its entry is not excused')

    def test_pass_to_fail_is_never_excused(self):
        o = self.read('suite-fail-7c17b051', kind='selftests')
        self.assertEqual(o['data']['failing_selftests'], ['scripts/replay-pacing-selftest.mjs'])

    def test_red_server_tests_only(self):
        o = self.read('suite-fail-ac10af08')
        self.assertEqual(o['data']['failing_selftests'], [])
        self.assertIn('pipelineMemory before the singleton is built', o['data']['failing_index'])

    def test_skipped_frozen_check_fails(self):
        o = self.read('suite-skipped-db7e4c29')
        self.assertEqual(o['class'], 'failed')
        self.assertIn('skipped', o['detail'])

    def test_no_run_json_after_the_room_wait_is_a_wait(self):
        o = self.read('suite-headroom-1873ce8d', rc=3)
        self.assertEqual(o['next'], 'wait')
        self.assertIsNone(o['class'])

    def test_box_error_is_infra(self):
        with tempfile.TemporaryDirectory() as d:
            run = json.loads(text('suite-pass-494f08b4/run.json'))
            run['boxes']['0']['error'] = 'DaytonaBadGatewayError: Failed to create sandbox'
            (Path(d) / 'run.json').write_text(json.dumps(run), encoding='utf-8')
            o = boxq.read_selftests(d, 1, '', 'selftests', {'exceptions': []})
        self.assertEqual(o['class'], 'infra')

    def test_check_diffs_from_run_json_win_over_the_log(self):
        with tempfile.TemporaryDirectory() as d:
            for f in (FIX / 'suite-fail-9bd5397d').iterdir():
                shutil.copyfile(f, Path(d) / f.name)
            run = json.loads((Path(d) / 'run.json').read_text(encoding='utf-8'))
            run['check']['diffs'] = ['DIFF common/modules/torrentEpisodes.selftest.mjs - assert calls 123 frozen, 117 now ']
            (Path(d) / 'run.json').write_text(json.dumps(run), encoding='utf-8')
            o = boxq.read_selftests(d, 1, 'DIFF other.mjs - missing from the run', 'selftests', {'exceptions': []})
        self.assertEqual(o['data']['failing_selftests'], ['common/modules/torrentEpisodes.selftest.mjs'])

    def test_the_overlay_must_be_recorded_by_the_run(self):
        want = {'dest': 'config/shiru-commit.json', 'sha256': 'c' * 64}
        o = self.read('suite-pass-494f08b4', overlay=want)
        self.assertEqual(o['class'], 'infra')
        with tempfile.TemporaryDirectory() as d:
            for f in (FIX / 'suite-pass-494f08b4').iterdir():
                shutil.copyfile(f, Path(d) / f.name)
            run = json.loads((Path(d) / 'run.json').read_text(encoding='utf-8'))
            run['overlay'] = [want]
            (Path(d) / 'run.json').write_text(json.dumps(run), encoding='utf-8')
            o = boxq.read_selftests(d, 0, '', 'suite', {'exceptions': [], 'overlay': want})
        self.assertEqual(o['class'], 'passed', o['detail'])

    def test_control_rerun_reads_only_the_tests_it_reran(self):
        ctl = {'selftests': ['common/modules/torrentEpisodes.selftest.mjs'], 'index': []}
        o = self.read('suite-fail-9bd5397d', control=ctl)
        self.assertEqual(o['class'], 'failed')
        self.assertIn('control', o['detail'])
        o = self.read('suite-fail-ac10af08', control=ctl)
        self.assertEqual(o['class'], 'infra')
        self.assertIn('intermittent', o['detail'])

    def test_a_test_seen_intermittent_red_again_is_the_items_try(self):
        o = self.read('suite-fail-ac10af08', intermittent=['pipelineMemory before the singleton is built'])
        self.assertEqual(o['class'], 'failed')
        self.assertIn('intermittent', o['detail'])


class ComposeReader(unittest.TestCase):
    def read(self, folder, **ctx):
        return boxq.read_compose(FIX / folder, 0, '', ctx)

    def test_pass(self):
        self.assertEqual(self.read('compose-pass-494f08b4')['class'], 'passed')

    def test_one_fail(self):
        o = self.read('compose-fail-eac738c7')
        self.assertEqual(o['class'], 'failed')
        self.assertIn('names the server job', o['detail'])

    def test_unhealthy_index_without_done_line(self):
        o = self.read('compose-fail-2a44baa4')
        self.assertEqual(o['class'], 'failed')
        self.assertIn('15 check(s) failed', o['detail'])

    def test_provider_error_is_infra(self):
        o = self.read('compose-infra-3c1a80d3')
        self.assertEqual(o['class'], 'infra')
        self.assertIn('BadGateway', o['detail'])

    def test_overlay_line_needed(self):
        want = {'dest': 'config/shiru-commit.json', 'sha256': 'd' * 64}
        self.assertEqual(self.read('compose-pass-494f08b4', overlay=want)['class'], 'infra')
        with tempfile.TemporaryDirectory() as d:
            for f in (FIX / 'compose-pass-494f08b4').iterdir():
                shutil.copyfile(f, Path(d) / f.name)
            with open(Path(d) / 'report.txt', 'a', encoding='utf-8') as f:
                f.write('OVERLAY config/shiru-commit.json %s\n' % want['sha256'])
            self.assertEqual(boxq.read_compose(d, 0, '', {'overlay': want})['class'], 'passed')


class ContentReader(unittest.TestCase):
    def test_pass(self):
        self.assertEqual(boxq.read_content(0, text('content/pass-2978a0b7.out'))['class'], 'passed')

    def test_planted_path_fails(self):
        o = boxq.read_content(1, text('content/fail-planted-path.out'))
        self.assertEqual(o['class'], 'failed')
        self.assertIn('D:/Projekty/Shiru path', o['detail'])

    def test_a_skipped_test_fails(self):
        t = text('content/pass-2978a0b7.out').replace('# skipped 0', '# skipped 1')
        self.assertEqual(boxq.read_content(0, t)['class'], 'failed')


def write_res(folder, lines, n=0):
    """One result file (res-<n>.jsonl.gz) in the tools' line shape."""
    import gzip
    Path(folder).mkdir(parents=True, exist_ok=True)
    with gzip.open(str(Path(folder) / ('res-%d.jsonl.gz' % n)), 'wt', encoding='utf-8') as f:
        for j in lines:
            f.write(json.dumps(j) + '\n')


class ReplayReader(unittest.TestCase):
    def arms(self, ctl, arm):
        d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, str(d), True)
        for name, src in (('x-ctl', ctl), ('x-arm', arm)):
            (d / name).mkdir()
            shutil.copyfile(FIX / src / 'run.json', d / name / 'run.json')
        return d

    def test_ready(self):
        d = self.arms('replay-ready/after1113-later-ctl', 'replay-ready/after1113-later-arm')
        for arm in ('x-ctl', 'x-arm'):
            write_res(d / arm, [{'anilistId': 1, 'episode': 1, 'rows': [{'btih': 'a', 'file': 'f'}]}])
        o = boxq.read_replay(d, 'x', 0, 'main')
        self.assertEqual(o['class'], 'ready', o['detail'])
        self.assertEqual(o['data']['changed_rows'], 0)

    def test_ready_with_no_result_file_is_infra(self):
        # the saved real run.json files alone: every shard "0" but nothing to read
        o = boxq.read_replay(FIX / 'replay-ready', 'after1113-later', 0, 'main')
        self.assertEqual(o['class'], 'infra')
        self.assertIn('no result file', o['detail'])

    def test_no_machine_listed_is_infra(self):
        d = self.arms('replay-ready/after1113-later-ctl', 'replay-ready/after1113-later-arm')
        run = json.loads((d / 'x-arm' / 'run.json').read_text(encoding='utf-8'))
        run['boxes'] = []
        (d / 'x-arm' / 'run.json').write_text(json.dumps(run), encoding='utf-8')
        for arm in ('x-ctl', 'x-arm'):
            write_res(d / arm, [{'anilistId': 1, 'episode': 1, 'rows': []}])
        o = boxq.read_replay(d, 'x', 0, 'main')
        self.assertEqual(o['class'], 'infra')
        self.assertIn('lists no machine', o['detail'])

    def test_worker_gone_is_infra(self):
        d = self.arms('replay-ready/after1113-later-ctl', 'replay-run/airing1113-h2')
        o = boxq.read_replay(d, 'x', 1, 'main')
        self.assertEqual(o['class'], 'infra')
        self.assertIn('worker gone', o['detail'])

    def test_provider_error_and_suspension_are_infra(self):
        for src in ('replay-run/c1fix-arm', 'replay-run/kanipan-2ac9d757'):
            o = boxq.read_replay(self.arms('replay-run/c1fix-ctl', src), 'x', 1, 'main')
            self.assertEqual(o['class'], 'infra', src)
        o = boxq.read_replay(self.arms('replay-ready/after1113-later-ctl', 'replay-run/kanipan-2ac9d757'), 'x', 1, 'main')
        self.assertIn('suspended', o['detail'])

    def test_real_crash_reruns_once_then_fails(self):
        d = self.arms('replay-ready/after1113-later-ctl', 'replay-run/listtgt-onafix-failed-0548')
        o = boxq.read_replay(d, 'x', 1, 'main')
        self.assertEqual(o['next'], 'rerun')
        self.assertEqual(len(o['data']['crashed']), 12)
        o = boxq.read_replay(d, 'x', 1, 'rerun')
        self.assertEqual(o['class'], 'failed')
        self.assertIn('x-arm/log-0.txt', o['detail'])

    def test_exit_3_waits(self):
        self.assertEqual(boxq.read_replay(FIX / 'replay-ready', 'after1113-later', 3, 'main')['next'], 'wait')

    def test_missing_arm_is_infra(self):
        d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, str(d), True)
        self.assertEqual(boxq.read_replay(d, 'x', 1, 'main')['class'], 'infra')


class ParityReader(unittest.TestCase):
    def test_ready(self):
        d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, str(d), True)
        shutil.copyfile(FIX / 'parity' / 'run-np27-next1113-638ff2c' / 'run.json', d / 'run.json')
        write_res(d, [{'id': '1:1', 'cause': 'same', 'ours': 'h'}])
        o = boxq.read_parity(d, 0, 'main')
        self.assertEqual((o['class'], o['data']['changed_rows']), ('ready', 0))

    def test_ready_with_no_result_file_or_no_machine_is_infra(self):
        o = boxq.read_parity(FIX / 'parity' / 'run-np27-next1113-638ff2c', 0, 'main')
        self.assertEqual(o['class'], 'infra')
        self.assertIn('no result file', o['detail'])
        d = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, str(d), True)
        run = json.loads((FIX / 'parity' / 'run-np27-next1113-638ff2c' / 'run.json').read_text(encoding='utf-8'))
        run['boxes'] = []
        (d / 'run.json').write_text(json.dumps(run), encoding='utf-8')
        write_res(d, [{'id': '1:1', 'cause': 'same', 'ours': 'h'}])
        o = boxq.read_parity(d, 0, 'main')
        self.assertEqual(o['class'], 'infra')
        self.assertIn('lists no machine', o['detail'])

    def test_crash_reruns_its_pack_shards_then_fails(self):
        o = boxq.read_parity(FIX / 'parity' / 'run-dbg6918-b8ce7ce', 1, 'main')
        self.assertEqual(o['next'], 'rerun')
        self.assertEqual(o['data']['rerun_shards'], list(range(48)))
        self.assertEqual(boxq.read_parity(FIX / 'parity' / 'run-dbg6918-b8ce7ce', 1, 'rerun')['class'], 'failed')


class FullcheckReader(unittest.TestCase):
    """The server repo's real `server_job.sh status` outputs (fixtures/boxq/fullcheck/make-status.mjs)."""

    def st(self, name):
        return boxq.parse_status(text('fullcheck/status-%s.txt' % name))

    def newest(self, name):
        """(attempt id, its start time) of the newest attempt line in the output."""
        found = re.findall(r'^== attempt (\S+) start (\S+)$', text('fullcheck/status-%s.txt' % name), re.M)
        return found[-1]

    def test_status_parsed_in_its_order(self):
        st = self.st('pass')
        self.assertTrue(st['ok'])
        self.assertEqual(st['exit']['code'], 0)
        self.assertEqual(st['steps'], ['archive', 'post', 'sides'])
        self.assertIsNone(st['top'])
        self.assertIn('server-gate.sh --job gate-638ff2cf-1 ', self.st('running')['top'])
        none = self.st('early4')
        self.assertTrue(none['ok'])
        self.assertIsNone(none['exit'])
        self.assertEqual(none['steps'], [])

    def test_mapping(self):
        cases = {'pass': ('passed', None), 'fail': ('failed', None), 'code5': ('hold', None),
                 'code2-prev': ('hold', None), 'code1-step': ('infra', 'rerun'), 'early4': (None, 'wait'),
                 'early6': ('infra', 'rerun'), 'running-then-fail': ('failed', None), 'pass-no-archive': ('passed', None)}
        for name, (cls, nxt) in cases.items():
            st = self.st(name)
            att, at = self.newest(name)
            e = boxq.current_exit(st, att, at)
            self.assertIsNotNone(e, name)
            self.assertEqual(e['attempt'], att, name)
            got = boxq.map_fullcheck_exit(e, st)
            self.assertEqual((got[0], got[2]), (cls, nxt), name)
        self.assertIn('process group', boxq.map_fullcheck_exit(boxq.current_exit(self.st('early6'), *self.newest('early6')),
                                                               self.st('early6'))[1])

    def test_no_exit_record_while_running_or_gone(self):
        for name in ('running', 'gone'):
            att, at = self.newest(name)
            self.assertIsNone(boxq.current_exit(self.st(name), att, at), name)
        self.assertIsNone(self.st('gone')['top'])

    def test_early_exit_4_in_job_out_waits(self):
        st = self.st('early4')
        att, at = self.newest('early4')
        e = boxq.current_exit(st, None, at)
        self.assertEqual((e['code'], e['attempt']), (4, att))
        self.assertEqual(boxq.map_fullcheck_exit(e, st)[2], 'wait')

    def test_an_old_attempts_exit_record_is_not_this_ones(self):
        st = self.st('old-exit')
        att, at = self.newest('old-exit')
        self.assertEqual(boxq.attempt_marker(st, at), att)
        self.assertNotEqual(st['exit']['attempt'], att, 'exit.json is the earlier attempt\'s')
        e = boxq.current_exit(st, att, at)
        self.assertEqual((e['code'], e['attempt']), (4, att), 'this attempt\'s early exit, not the old code 1')

    def test_the_start_names_its_attempt(self):
        out = text('fullcheck/start-pass.out')
        self.assertEqual(boxq.START_ATTEMPT_RE.findall(out), [self.newest('pass')[0]])

    def test_recall_prev(self):
        self.assertEqual(boxq.recall_prev(json.loads(text('fullcheck/verdict-pass-prev0.json'))), [])
        owed = boxq.recall_prev(json.loads(text('fullcheck/verdict-pass-prev-lost.json')))
        self.assertEqual(len(owed), 2)
        self.assertIn('lost 3', owed[0])
        self.assertIn('pk has no lost count', owed[1])
        self.assertEqual(len(boxq.recall_prev({})), 2, 'a missing record never counts as 0 lost')

    def test_group_stop_checks_the_leaders_start_time_in_the_same_command(self):
        s = boxq.GROUP_STOP.format(job='gate-x-1')
        self.assertTrue(s.startswith('J=/data/jobs/gate-x-1'))
        self.assertIn('"$J/pgid"', s)
        stop = s.index('kill -TERM -- -"$pg"')
        self.assertLess(s.index('[ "$now" != "$st" ]'), stop)
        self.assertIn('cut -d\' \' -f20', s)


if __name__ == '__main__':
    unittest.main()
