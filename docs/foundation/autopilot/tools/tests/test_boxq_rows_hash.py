"""rows_hash: a replay's and a comparison's result.json carry, at their top level, the sha256 of the sorted changed-rows
list the chat reads (a replay: every answer in both arms whose delivered rows differ, as changed_detail.py lists them;
a comparison: every row whose cause is not "same"); the train carries a reading over only when it is equal. The result
files here are small made-up ones in the tools' own line shapes (ab_diff.py's and pipeline-parity-run.mjs's fields)."""
import gzip
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from boxq_fake import FIX, Base, boxq  # noqa: E402
from trainfix import TOOLS  # noqa: E402

sys.path.insert(0, str(TOOLS))
import train  # noqa: E402


def answer(aid, ep, *btihs):
    return {'anilistId': aid, 'episode': ep, 'rows': [{'btih': b, 'file': 'f-%s.mkv' % b} for b in btihs],
            'answer': {'reason': 'ok'}}


def write_res(folder, lines, n=0):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    with gzip.open(str(folder / ('res-%d.jsonl.gz' % n)), 'wt', encoding='utf-8') as f:
        for j in lines:
            f.write(json.dumps(j) + '\n')


CTL = [answer(1, 1, 'a'), answer(1, 2, 'b'), answer(2, 1), answer(3, 1, 'c')]
ARM = [answer(1, 1, 'a'), answer(1, 2, 'B'), answer(2, 1, 'g'), answer(3, 1, 'c')]


class Replay(Base):
    def run_replay(self, ctl, arm, again='0'):
        jid = self.submit('replay', ctl='11382a6a', pairs='p.txt', frozen='fz', again=again)
        self.tick()
        out = Path(self.last()['env']['AB_OUT'])
        name = boxq.job_tag(jid)
        for side, rows, src in (('ctl', ctl, 'after1113-later-ctl'), ('arm', arm, 'after1113-later-arm')):
            d = out / ('%s-%s' % (name, side))
            d.mkdir(parents=True, exist_ok=True)
            (d / 'run.json').write_bytes((FIX / 'replay-ready' / src / 'run.json').read_bytes())
            for f in d.glob('res-*.jsonl.gz'):
                f.unlink()
            write_res(d, rows[:2], 0)
            write_res(d, rows[2:], 1)
        self.finish_last(0)
        self.tick()
        return self.result(jid)

    def test_the_hash_is_at_the_top_of_result_json_and_names_the_changed_rows(self):
        r = self.run_replay(CTL, ARM)
        self.assertEqual(r['class'], 'ready')
        self.assertEqual(r['changed_rows'], 2, '1/2 changed pick and 2/1 a gain; 1/1 and 3/1 the same')
        self.assertRegex(r['rows_hash'], r'^[0-9a-f]{64}$')
        again = self.run_replay(list(reversed(CTL)), ARM, again='1')
        self.assertEqual(again['rows_hash'], r['rows_hash'], 'the same rows changed the same way, in any order')
        other = self.run_replay(CTL, ARM[:3] + [answer(3, 1, 'd')], again='2')
        self.assertNotEqual(other['rows_hash'], r['rows_hash'], 'one more changed row: another hash')
        self.assertEqual(other['changed_rows'], 3)

    def test_the_train_carries_a_reading_over_only_on_an_equal_hash(self):
        r = self.run_replay(CTL, ARM)
        place = {'item': 'M1', 'commit': 'c' * 40, 'jobs': {'replay': r['id']}, 'read_before': {'replay': r['rows_hash']}}
        self.assertTrue(train.reading_ok(self.adir, place, 'replay', r))
        md = (self.adir / 'state' / 'proofs' / 'M1.md').read_text(encoding='utf-8')
        self.assertIn('carried over', md)
        self.assertIn(r['rows_hash'][:16], md)
        place2 = {'item': 'M2', 'commit': 'd' * 40, 'jobs': {'replay': r['id']}, 'read_before': {'replay': 'f' * 64}}
        self.assertFalse(train.reading_ok(self.adir, place2, 'replay', r))


class Parity(Base):
    def test_a_comparisons_hash_covers_the_rows_that_are_not_the_same(self):
        rows = [{'id': '1:1', 'cause': 'same', 'ours': 'h1'}, {'id': '2:1', 'cause': 'c?:same-candidates-different-pick',
                                                                'ours': 'h9'}, {'id': '3:4', 'cause': 'a:no-file-list', 'ours': None}]
        hashes = []
        for n, these in enumerate((rows, list(reversed(rows)), rows[:2])):
            jid = self.submit('parity', pack='pk', frozen='fz', again=str(n))
            self.tick()
            out = self.running(jid)['attempt']['out']
            self.finish_last(0, 'parity/run-np27-next1113-638ff2c')
            write_res(out, these)
            self.tick()
            r = self.result(jid)
            self.assertEqual(r['class'], 'ready')
            hashes.append((r['rows_hash'], r['changed_rows']))
        self.assertEqual(hashes[0], hashes[1])
        self.assertEqual(hashes[0][1], 2)
        self.assertNotEqual(hashes[0][0], hashes[2][0])

    def test_no_result_file_no_hash(self):
        self.assertEqual(boxq.parity_rows_hash(self.adir), (None, None))


if __name__ == '__main__':
    unittest.main()
