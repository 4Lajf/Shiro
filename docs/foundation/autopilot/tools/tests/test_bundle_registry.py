"""Tests for the registry-data group, the data zip, the branch bundles and the things never packed (hidden test sets, key
files of data/cloud, video files), on small made-up folders (never real data).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests -p "test_*.py"
"""
import contextlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import make_bundle as mb  # noqa: E402
import setup_pc as sp  # noqa: E402
from test_bundle import KEY_TEXT, NF, Tree, call, write  # noqa: E402

CLOUD_KEYS = ('coolify.env', 'coolify-amenzb.env', 'ledger-token', 'pixeldrain-key')
HIDDEN_TEXT = 'HIDDEN-TEST-SET-never-packed-987654'


def real_spec():
    return json.loads(mb.INCLUDE_FILE.read_text(encoding='utf-8'))


class PatternTests(unittest.TestCase):
    def test_could_hold(self):
        self.assertTrue(mb.could_hold('tools', 'tools/**'))
        self.assertTrue(mb.could_hold('tools/x/y', 'tools/**'))
        self.assertFalse(mb.could_hold('other', 'tools/**'))
        self.assertFalse(mb.could_hold('x', '*.md'))
        self.assertTrue(mb.could_hold('x/y', '**/*.md'))
        self.assertTrue(mb.could_hold('run-np27-a', 'run-np27-*/**'))
        self.assertTrue(mb.could_hold('a/b', 'a/b/c.txt'))
        self.assertFalse(mb.could_hold('a/b/c', 'a/b/c.txt'))
        self.assertFalse(mb.could_hold('a/x', 'a/b/c.txt'))

    def test_new_key_and_hidden_names(self):
        for name in CLOUD_KEYS + ('Cookies', 'Cookies-journal', 'x.env'):
            self.assertTrue(mb.looks_like_key(name), name)
        for name in ('.env.example', 'keyboard.md', 'pack-1.jsonl.gz', 'monkey.json'):
            self.assertFalse(mb.looks_like_key(name), name)
        for d in ('holdout', 'holdout-2026-10-09', 'HOLDOUT_old'):
            self.assertTrue(mb.HIDDEN_TEST_RE.match(d), d)
        for d in ('holdouts-notes', 'held-replay', 'no-holdout'):
            self.assertFalse(mb.HIDDEN_TEST_RE.match(d), d)


class DataTree(Tree):
    """The made-up PC plus a made-up server data folder."""

    def __init__(self, base: Path):
        super().__init__(base)
        d = self.server / 'data'
        write(d / 'nyaa' / 'listing.jsonl', '{"n": 1}\n')
        write(d / 'nyaa' / 'old.bak-1', 'old')
        write(d / 'parity27' / 'pack-0.jsonl.gz', 'pack0')
        write(d / 'parity27' / 'pack-1.jsonl.gz', 'pack1')
        write(d / 'parity27' / 'run-old' / 'big.jsonl', 'old run that stays')
        write(d / 'parity27' / 'run-np27-new' / 'res.jsonl', 'new run')
        write(d / 'holdout' / 'cases.json', HIDDEN_TEXT)
        write(d / 'harness' / 'local' / 'holdout-2026-10-09' / 'holdout.json', HIDDEN_TEXT)
        write(d / 'harness' / 'local' / 'gate' / 'side.jsonl', 'side')
        write(d / 'rebuild' / 'x' / 'episode.mkv', size=2000)
        write(d / 'rebuild' / 'x' / 'frozen.tgz', 'frozen')
        cloud = d / 'cloud'
        for k in CLOUD_KEYS:
            write(cloud / k, KEY_TEXT)
        write(cloud / 'export' / 'a.json', '{"a": 1}')
        write(cloud / 'scrape.json', '{"s": 1}')
        write(cloud / 'vps-bundle' / '.env', KEY_TEXT)
        spec = json.loads(self.include.read_text(encoding='utf-8'))
        S = 'repos-local/anime-release-index/data'
        spec['entries'] += [
            {'from': '{server}/data/nyaa', 'to': f'{S}/nyaa', 'why': 'listing', 'group': 'server-data',
             'exclude': ['**/*.bak-*'], 'needed_for': NF},
            {'from': '{server}/data/nyaa', 'to': f'{S}/nyaa', 'why': 'listing again', 'group': 'registry-data',
             'exclude': ['**/*.bak-*'], 'needed_for': NF},
            {'from': '{server}/data/parity27', 'to': f'{S}/parity27', 'why': 'packs', 'group': 'registry-data',
             'include': ['pack-*.jsonl.gz', 'run-np27-*/**'], 'needed_for': NF},
            {'from': '{server}/data/holdout', 'to': f'{S}/holdout', 'why': 'must be refused', 'group': 'registry-data',
             'needed_for': NF},
            {'from': '{server}/data/harness/local', 'to': f'{S}/harness/local', 'why': 'gate', 'group': 'registry-data',
             'include': ['gate/**', 'holdout-2026-10-09/holdout.json'], 'needed_for': NF},
            {'from': '{server}/data/harness/local/holdout-2026-10-09/holdout.json',
             'to': f'{S}/harness/local/holdout-2026-10-09/holdout.json', 'why': 'must be refused',
             'group': 'registry-data', 'needed_for': NF},
            {'from': '{server}/data/rebuild', 'to': f'{S}/rebuild', 'why': 'frozen', 'group': 'registry-data',
             'needed_for': NF},
        ]
        # the real list's entry for data/cloud, as it is written in bundle-include.json
        spec['entries'] += [e for e in real_spec()['entries'] if e['from'] == '{server}/data/cloud'
                            and e.get('group') != 'keys']    # its keys entry is tried in CarriedTree
        self.include.write_text(json.dumps(spec), encoding='utf-8')


class RegistryDataTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.t = DataTree(self.base / 'src')

    def tearDown(self):
        self.tmp.cleanup()

    def names(self, z):
        with zipfile.ZipFile(z) as zf:
            return zf.namelist()

    def test_registry_data_only_with_its_switch(self):
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertNotIn('repos-local/anime-release-index/data/parity27 [', out.split('Parts left out')[0])
        self.assertIn('(registry-data', out)
        self.assertIn('(server-data', out)
        z = self.base / 'base.zip'
        code, out = call(mb.main, ['--out', str(z), *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertFalse(any('/data/' in n for n in self.names(z)))

    def test_registry_switch_brings_the_server_data_and_nothing_twice(self):
        z1, z2 = self.base / 'r.zip', self.base / 'rs.zip'
        code, out = call(mb.main, ['--out', str(z1), '--with-registry-data', *self.t.args()])
        self.assertEqual(code, 0, out)
        code, out = call(mb.main, ['--out', str(z2), '--with-registry-data', '--with-server-data', *self.t.args()])
        self.assertEqual(code, 0, out)
        n1, n2 = self.names(z1), self.names(z2)
        self.assertEqual(len(n1), len(set(n1)))
        self.assertEqual(sorted(n1), sorted(n2))
        nyaa = [n for n in n1 if n.startswith('repos-local/anime-release-index/data/nyaa/')]
        self.assertEqual(nyaa, ['repos-local/anime-release-index/data/nyaa/listing.jsonl'])   # the server-data entry, once
        with zipfile.ZipFile(z1) as zf:
            man = json.loads(zf.read('MANIFEST.json'))
        self.assertEqual(len([f for f in man['files'] if f['path'].endswith('nyaa/listing.jsonl')]), 1)
        self.assertIn('registry-data', man['groups'])
        self.assertIn('server-data', man['groups'])

    def test_only_the_named_part_of_a_folder(self):
        z = self.base / 'p.zip'
        code, out = call(mb.main, ['--out', str(z), '--with-registry-data', *self.t.args()])
        self.assertEqual(code, 0, out)
        par = sorted(n for n in self.names(z) if '/parity27/' in n)
        self.assertEqual(par, ['repos-local/anime-release-index/data/parity27/pack-0.jsonl.gz',
                               'repos-local/anime-release-index/data/parity27/pack-1.jsonl.gz',
                               'repos-local/anime-release-index/data/parity27/run-np27-new/res.jsonl'])
        with zipfile.ZipFile(z) as zf:
            self.assertEqual(zf.getinfo('repos-local/anime-release-index/data/parity27/pack-0.jsonl.gz').compress_type,
                             zipfile.ZIP_STORED)                      # already compressed: stored as it is

    def test_data_cloud_key_files_left_out_by_the_real_entry(self):
        z = self.base / 'c.zip'
        code, out = call(mb.main, ['--out', str(z), '--with-registry-data', *self.t.args()])
        self.assertEqual(code, 0, out)
        names = self.names(z)
        cloud = [n for n in names if '/data/cloud/' in n]
        self.assertIn('repos-local/anime-release-index/data/cloud/scrape.json', cloud)
        self.assertIn('repos-local/anime-release-index/data/cloud/export/a.json', cloud)
        for k in CLOUD_KEYS + ('.env',):
            self.assertFalse(any(n.rsplit('/', 1)[-1] == k for n in names), k)
        self.assertNotIn(KEY_TEXT, out)
        with zipfile.ZipFile(z) as zf:
            for n in names:
                self.assertNotIn(KEY_TEXT, zf.read(n).decode('utf-8', errors='replace'), n)

    def test_hidden_test_sets_and_videos_never_packed(self):
        z = self.base / 'h.zip'
        code, out = call(mb.main, ['--out', str(z), '--with-registry-data', *self.t.args()])
        self.assertEqual(code, 0, out)
        names = self.names(z)
        self.assertFalse(any('holdout' in n for n in names), names)
        self.assertFalse(any(n.endswith('.mkv') for n in names))
        self.assertIn('repos-local/anime-release-index/data/rebuild/x/frozen.tgz', names)
        self.assertIn('repos-local/anime-release-index/data/harness/local/gate/side.jsonl', names)
        self.assertIn('a hidden test set: never packed', out)
        self.assertIn('a video file', out)
        self.assertNotIn(HIDDEN_TEXT, out)
        with zipfile.ZipFile(z) as zf:
            for n in names:
                self.assertNotIn(HIDDEN_TEXT, zf.read(n).decode('utf-8', errors='replace'), n)

    def test_out_data_needs_a_data_switch(self):
        code, out = call(mb.main, ['--out', str(self.base / 'a.zip'), '--out-data', str(self.base / 'd.zip'),
                                   *self.t.args()])
        self.assertEqual(code, 3)
        self.assertFalse((self.base / 'a.zip').exists())

    def test_two_zips_and_setup_places_both(self):
        a, d = self.base / 'a.zip', self.base / 'd.zip'
        code, out = call(mb.main, ['--out', str(a), '--out-data', str(d), '--with-registry-data', '--with-keys',
                                   *self.t.args()])
        self.assertEqual(code, 0, out)
        na, nd = self.names(a), self.names(d)
        self.assertFalse(any('/data/' in n for n in na), na)
        self.assertTrue(any('/data/parity27/' in n for n in nd))
        self.assertFalse(any(n.startswith(('keys/', 'kit/', 'claude-home/')) for n in nd))
        self.assertIn('kit/setup_pc.py', na)
        with zipfile.ZipFile(a) as za, zipfile.ZipFile(d) as zd:
            ma, md = json.loads(za.read('MANIFEST.json')), json.loads(zd.read('MANIFEST.json'))
            self.assertEqual(ma['data_zip']['name'], 'd.zip')
            self.assertEqual(ma['data_zip']['files'], len(md['files']))
            self.assertEqual(md['part'], 'data')
            self.assertEqual(md['made_at'], ma['made_at'])
            self.assertFalse(set(f['path'] for f in ma['files']) & set(f['path'] for f in md['files']))
            root = self.base / 'dst'
            paths = mb.resolve_paths({}, {'app': str(root / 'Shiru'), 'server': str(root / 'anime-release-index'),
                                          'guards': str(root / 'shiru-guards'), 'home': str(self.base / 'newhome')})
            with contextlib.redirect_stdout(io.StringIO()):
                rec, problems = sp.unpack(za, ma, paths)
                rec2, problems2 = sp.unpack(zd, md, paths)
        self.assertEqual(problems + problems2, [])
        placed = Path(paths['server']) / 'data' / 'parity27' / 'pack-1.jsonl.gz'
        self.assertEqual(placed.read_text(encoding='utf-8'), 'pack1')
        self.assertFalse(list(Path(root).rglob('*.bundle-part')))
        code, out = call(sp.main, ['--check-only', '--zip', str(a), '--zip-data', str(d), '--root', str(self.base / 'x')])
        self.assertIn('files of recorded data from the data zip', out)
        code, out = call(sp.main, ['--check-only', '--zip', str(a), '--root', str(self.base / 'x')])
        self.assertIn('was not given', out)
        code, out = call(sp.main, ['--check-only', '--zip', str(a), '--zip-data', str(a), '--root', str(self.base / 'x')])
        self.assertEqual(code, 3)


class StreamPlaceTests(unittest.TestCase):
    def test_large_file_streamed_and_damage_found(self):
        with tempfile.TemporaryDirectory() as tmp:
            tmp = Path(tmp)
            z = tmp / 'z.zip'
            data = os.urandom(3 * 1048576)
            with zipfile.ZipFile(z, 'w') as zf:
                zf.writestr('repos-local/anime-release-index/data/big.bin', data)
            import hashlib
            sha = hashlib.sha256(data).hexdigest()
            dest = tmp / 'out' / 'big.bin'
            rec = {}
            with zipfile.ZipFile(z) as zf:
                self.assertEqual(sp.place_stream(zf, 'repos-local/anime-release-index/data/big.bin', sha, dest, 0, rec),
                                 'written')
                self.assertEqual(dest.read_bytes(), data)
                self.assertEqual(sp.place_stream(zf, 'repos-local/anime-release-index/data/big.bin', sha, dest, 0, rec),
                                 'same')
                self.assertIsNone(sp.place_stream(zf, 'repos-local/anime-release-index/data/big.bin', '0' * 64,
                                                  tmp / 'out' / 'other.bin', 0, rec))
            self.assertFalse((tmp / 'out' / 'other.bin').exists())
            self.assertFalse(list((tmp / 'out').glob('*.bundle-part')))


EPISODE = '[Look] Sousou no Frieren - 01 [720p].mkv'
S_ = 'repos-local/anime-release-index'


class CarriedTree(DataTree):
    """DataTree plus made-up copies of the four carried kinds, the real list's keys entries for them, the real
    code-reduction entry, and other entries that try to reach the same files with an "allow" of their own."""

    def __init__(self, base: Path):
        super().__init__(base)
        write(self.server / 'data' / 'harness' / 'local' / 'holdout-2026-10-09' / 'ids.txt', HIDDEN_TEXT)
        for k in ('amenzb.key', 'aninzb.key', 'nzbfinder.key'):
            write(self.server / '.local' / 'usenet' / k, KEY_TEXT)
        write(self.server / '.local' / 'usenet' / 'notes.md', 'not a key')
        write(self.server / '.local' / 'decodo' / 'credentials-dc.json', KEY_TEXT)
        write(self.server / 'data' / 'harness' / 'local' / 'decodo' / 'credentials.json', KEY_TEXT)
        write(self.app / '.local' / 'usenet' / 'amenzb.key', KEY_TEXT)
        write(self.app / '.local' / 'usenet' / 'amenzb-usage.json', '{"day": 1}')
        write(self.app / '.local' / 'usenet' / 'nzbfinder.key', KEY_TEXT)
        write(self.app / '.local' / 'decodo' / 'credentials.json', KEY_TEXT)
        write(self.app / '.local' / 'decodo' / 'credentials-dc.json', KEY_TEXT)
        write(self.app / '.local' / 'code-reduction' / 'e45-look' / 'look.mjs', '// look')
        write(self.app / '.local' / 'code-reduction' / 'e45-look' / EPISODE, size=3000)
        spec = json.loads(self.include.read_text(encoding='utf-8'))
        real = real_spec()['entries']
        spec['entries'] += [e for e in real if e.get('group') == 'keys' and e['from'] != '{server}/.local/daytona']
        spec['entries'] += [e for e in real if e['from'] == '{app}/.local/code-reduction']
        spec['entries'] += [      # other entries asking to lift a refusal: the packer ignores their "allow"
            {'from': '{server}/data/holdout', 'to': f'{S_}/data/holdout-copy', 'why': 'try', 'group': 'base',
             'allow': ['holdout'], 'needed_for': NF},
            {'from': '{server}/data/harness/local', 'to': f'{S_}/data/harness/local', 'why': 'try',
             'group': 'registry-data', 'include': ['holdout-2026-10-09/**'], 'allow': ['holdout'], 'needed_for': NF},
            {'from': '{app}/.local/code-reduction/e45-look', 'to': 'repos-local/Shiru/.local/e45-copy', 'why': 'try',
             'group': 'base', 'allow': ['video'], 'needed_for': NF},
            {'from': '{server}/data/cloud', 'to': f'{S_}/cloud-copy', 'why': 'try', 'group': 'server-data',
             'include': list(CLOUD_KEYS), 'allow': ['key', 'env'], 'needed_for': NF},
            {'from': '{server}/.local/usenet', 'to': f'{S_}/.local/usenet', 'why': 'try', 'group': 'history',
             'allow': ['key'], 'needed_for': NF},
            {'from': '{app}/.local/decodo/credentials.json', 'to': 'repos-local/Shiru/.local/decodo/credentials.json',
             'why': 'try', 'group': 'base', 'allow': ['key'], 'needed_for': NF},
        ]
        self.include.write_text(json.dumps(spec), encoding='utf-8')


def carried(name: str) -> bool:
    """A zip path of something only the keys group may carry."""
    last = name.rsplit('/', 1)[-1]
    return ('holdout' in name or last.endswith('.mkv') or last in CLOUD_KEYS or last.endswith('.key')
            or last.startswith('credentials'))


class CarriedTests(unittest.TestCase):
    ALL = ['--with-registry-data', '--with-server-data', '--with-history']

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.t = CarriedTree(self.base / 'src')

    def tearDown(self):
        self.tmp.cleanup()

    def names(self, z):
        with zipfile.ZipFile(z) as zf:
            return zf.namelist()

    def assert_nothing_shown(self, out):
        self.assertNotIn(KEY_TEXT, out)
        self.assertNotIn(HIDDEN_TEXT, out)
        for inside in ('cases.json', 'ids.txt'):     # no name found inside a hidden test set is listed
            self.assertNotIn(inside, out)

    def test_with_keys_they_travel_under_keys_and_only_there(self):
        z = self.base / 'k.zip'
        code, out = call(mb.main, ['--out', str(z), '--with-keys', *self.ALL, *self.t.args()])
        self.assertEqual(code, 0, out)
        names = self.names(z)
        for want in ('keys/anime-release-index/data/holdout/cases.json',
                     'keys/anime-release-index/data/harness/local/holdout-2026-10-09/holdout.json',
                     'keys/anime-release-index/data/harness/local/holdout-2026-10-09/ids.txt',
                     *(f'keys/anime-release-index/data/cloud/{k}' for k in CLOUD_KEYS),
                     'keys/anime-release-index/.local/usenet/amenzb.key',
                     'keys/anime-release-index/.local/decodo/credentials-dc.json',
                     'keys/anime-release-index/data/harness/local/decodo/credentials.json',
                     'keys/Shiru/.local/usenet/amenzb.key', 'keys/Shiru/.local/usenet/amenzb-usage.json',
                     'keys/Shiru/.local/decodo/credentials.json', 'keys/Shiru/.local/decodo/credentials-dc.json',
                     f'keys/Shiru/.local/code-reduction/e45-look/{EPISODE}'):
            self.assertIn(want, names)
        self.assertNotIn('keys/anime-release-index/.local/usenet/notes.md', names)       # the include holds
        self.assertNotIn('keys/Shiru/.local/usenet/nzbfinder.key', names)
        stray = [n for n in names if carried(n) and not n.startswith('keys/')]
        self.assertEqual(stray, [])                                  # the other entries' "allow" counted for nothing
        self.assertIn('repos-local/Shiru/.local/code-reduction/e45-look/look.mjs', names)
        self.assertIn('(its "allow" counts only in the keys group)', out)
        self.assertIn('a hidden test set: 2 files', out)
        self.assert_nothing_shown(out)
        with zipfile.ZipFile(z) as zf:
            man = json.loads(zf.read('MANIFEST.json'))
            by = {f['path']: f for f in man['files']}
            f = by['keys/anime-release-index/data/holdout/cases.json']
            self.assertEqual(f['size'], len(HIDDEN_TEXT))
            self.assertEqual(len(f['sha256']), 64)
            self.assertEqual(zf.getinfo(f'keys/Shiru/.local/code-reduction/e45-look/{EPISODE}').compress_type,
                             zipfile.ZIP_STORED)
            readme = zf.read('README-FIRST.txt').decode('utf-8')
        self.assertNotIn('by hand', readme)
        self.assertIn('hidden test sets', readme)

    def test_without_keys_none_of_them_is_packed(self):
        z = self.base / 'n.zip'
        code, out = call(mb.main, ['--out', str(z), *self.ALL, *self.t.args()])
        self.assertEqual(code, 0, out)
        names = self.names(z)
        self.assertEqual([n for n in names if carried(n) or n.startswith('keys/')], [])
        self.assertIn('a hidden test set: never packed', out)
        self.assertIn('a video file', out)
        self.assertIn('looks like a key', out)
        self.assert_nothing_shown(out)

    def test_dry_run_lists_paths_and_sizes_only(self):
        code, out = call(mb.main, ['--dry-run', '--with-keys', *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertIn(f'keys/anime-release-index/data/cloud/coolify.env  {len(KEY_TEXT)} bytes', out)
        self.assertIn(f'keys/Shiru/.local/code-reduction/e45-look/{EPISODE}  3000 bytes', out)
        self.assertIn('keys/anime-release-index/data/holdout/  (a hidden test set: 1 files, '
                      f'{len(HIDDEN_TEXT)} bytes; names not listed)', out)
        self.assert_nothing_shown(out)
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertIn('Keys: not packed', out)

    def test_data_zip_holds_none_of_them_and_setup_places_them(self):
        a, d = self.base / 'a.zip', self.base / 'd.zip'
        code, out = call(mb.main, ['--out', str(a), '--out-data', str(d), '--with-keys', '--with-registry-data',
                                   *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertIn('none into the data zip', out)
        na, nd = self.names(a), self.names(d)
        self.assertEqual([n for n in nd if carried(n) or n.startswith('keys/')], [])
        self.assertIn('keys/anime-release-index/data/holdout/cases.json', na)
        root = self.base / 'dst'
        paths = mb.resolve_paths({}, {'app': str(root / 'Shiru'), 'server': str(root / 'anime-release-index'),
                                      'guards': str(root / 'shiru-guards'), 'home': str(self.base / 'newhome')})
        buf = io.StringIO()
        with zipfile.ZipFile(a) as za, contextlib.redirect_stdout(buf):
            rec, problems = sp.unpack(za, json.loads(za.read('MANIFEST.json')), paths)
        out = buf.getvalue()
        self.assertEqual(problems, [])
        srv, app = Path(paths['server']), Path(paths['app'])
        for rel_src, placed in ((self.t.server / 'data' / 'holdout' / 'cases.json', srv / 'data' / 'holdout' / 'cases.json'),
                                (self.t.server / 'data' / 'cloud' / 'ledger-token', srv / 'data' / 'cloud' / 'ledger-token'),
                                (self.t.app / '.local' / 'decodo' / 'credentials.json',
                                 app / '.local' / 'decodo' / 'credentials.json'),
                                (self.t.app / '.local' / 'code-reduction' / 'e45-look' / EPISODE,
                                 app / '.local' / 'code-reduction' / 'e45-look' / EPISODE)):
            self.assertEqual(placed.read_bytes(), rel_src.read_bytes(), placed)
        self.assertIn('hidden test set placed: ' + mb.posix(srv / 'data' / 'holdout') + ' (1 files', out)
        self.assertIn('key file placed: ledger-token', out)
        self.assert_nothing_shown(out)

    def test_an_unknown_allow_is_refused(self):
        spec = json.loads(self.t.include.read_text(encoding='utf-8'))
        spec['entries'][-1]['allow'] = ['everything']
        self.t.include.write_text(json.dumps(spec), encoding='utf-8')
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertEqual(code, 3, out)
        self.assertIn('"allow"', out)


@unittest.skipUnless(shutil.which('git'), 'git is not installed')
class BranchBundleTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.t = Tree(self.base / 'src')
        repo = self.t.app
        g = lambda *a: subprocess.run(['git', '-C', str(repo), '-c', 'user.name=t', '-c', 'user.email=t@t',
                                       '-c', 'commit.gpgsign=false', *a], capture_output=True, text=True, check=True)
        self.g = g
        g('init', '-q', '-b', 'master')
        write(repo / 'a.txt', 'one')
        g('add', 'a.txt')
        g('commit', '-q', '-m', 'base')
        g('update-ref', 'refs/remotes/origin/master', 'HEAD')
        g('checkout', '-q', '-b', 'claude/only-here')
        write(repo / 'a.txt', 'two')
        g('commit', '-q', '-am', 'work only on this PC')
        g('checkout', '-q', '-b', 'claude/on-github', 'master')
        write(repo / 'b.txt', 'three')
        g('add', 'b.txt')
        g('commit', '-q', '-m', 'pushed work')
        g('update-ref', 'refs/remotes/origin/claude/on-github', 'HEAD')
        g('checkout', '-q', 'master')
        write(repo / '.local' / 'parked-work' / 'README.md', '# Parked work\n\nthe old table\n')
        spec = json.loads(self.t.include.read_text(encoding='utf-8'))
        spec['entries'].append({'from': '{app}/.local/parked-work', 'to': 'repos-local/Shiru/.local/parked-work',
                                'why': 'parked', 'needed_for': NF})
        spec['branch_bundles'] = [
            {'repo': 'app', 'branch': 'claude/only-here', 'file': 'weekend-only-here.bundle', 'why': 'only here',
             'needed_for': NF},
            {'repo': 'app', 'branch': 'claude/on-github', 'file': 'weekend-on-github.bundle', 'why': 'pushed',
             'needed_for': NF},
            {'repo': 'app', 'branch': 'claude/gone', 'file': 'weekend-gone.bundle', 'why': 'merged', 'needed_for': NF},
        ]
        self.t.include.write_text(json.dumps(spec), encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def test_dry_run_says_what_it_would_bundle_and_writes_nothing(self):
        code, out = call(mb.main, ['--dry-run', *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertIn('weekend-only-here.bundle (git bundle of claude/only-here', out)
        self.assertIn('no bundle for claude/on-github: already on GitHub', out)
        self.assertIn('no bundle for claude/gone', out)
        self.assertFalse(list(self.t.app.rglob('*.bundle')))

    def test_bundle_made_at_pack_time_with_a_readme_line(self):
        z = self.base / 'b.zip'
        code, out = call(mb.main, ['--out', str(z), *self.t.args()])
        self.assertEqual(code, 0, out)
        self.assertFalse(list(self.t.app.rglob('*.bundle')))          # nothing written into the repo
        with zipfile.ZipFile(z) as zf:
            names = zf.namelist()
            self.assertIn('repos-local/Shiru/.local/parked-work/weekend-only-here.bundle', names)
            self.assertNotIn('repos-local/Shiru/.local/parked-work/weekend-on-github.bundle', names)
            self.assertEqual(names.count('repos-local/Shiru/.local/parked-work/README.md'), 1)
            readme = zf.read('repos-local/Shiru/.local/parked-work/README.md').decode('utf-8')
            self.assertIn('the old table', readme)
            self.assertIn('weekend-only-here.bundle', readme)
            self.assertNotIn('weekend-on-github.bundle', readme)
            man = json.loads(zf.read('MANIFEST.json'))
            by = {b['branch']: b for b in man['branch_bundles']}
            self.assertTrue(by['claude/only-here']['packed_as'])
            self.assertIsNone(by['claude/on-github']['packed_as'])
            data = zf.read('repos-local/Shiru/.local/parked-work/weekend-only-here.bundle')
        b = self.base / 'x.bundle'
        b.write_bytes(data)
        clone = self.base / 'clone'
        subprocess.run(['git', 'clone', '-q', '-b', 'master', str(self.t.app), str(clone)], check=True, capture_output=True)
        r = subprocess.run(['git', '-C', str(clone), 'fetch', '-q', str(b),
                            'refs/heads/claude/only-here:refs/heads/claude/only-here'], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        tip = subprocess.run(['git', '-C', str(self.t.app), 'rev-parse', 'claude/only-here'], capture_output=True,
                             text=True).stdout.strip()
        got = subprocess.run(['git', '-C', str(clone), 'rev-parse', 'claude/only-here'], capture_output=True,
                             text=True).stdout.strip()
        self.assertEqual(got, tip)


class RealListTests(unittest.TestCase):
    """The real bundle-include.json: the registry-data entries."""

    def setUp(self):
        self.spec = real_spec()
        self.reg = [e for e in self.spec['entries'] if e.get('group') == 'registry-data']

    def test_registry_entries_land_where_they_come_from(self):
        self.assertGreater(len(self.reg), 20)
        for e in self.reg:
            src = e['from']
            if '/.claude/worktrees/' in src:
                self.assertTrue(e['to'].startswith('repos-local/anime-release-index/.local/parked-work/'), e)
                continue
            repo, _, rel = src.partition('}/')
            want = {'{app': 'repos-local/Shiru/', '{server': 'repos-local/anime-release-index/'}[repo] + rel
            self.assertEqual(e['to'], want, e)
            paths = mb.resolve_paths({}, {'app': 'C:/n/Shiru', 'server': 'C:/n/anime-release-index'})
            self.assertIsNotNone(mb.dest_for(e['to'] + '/x', paths), e)
            self.assertIn('measured_mb', e, src)

    def test_no_entry_names_a_hidden_test_set_or_a_key(self):
        for e in self.spec['entries']:
            text = json.dumps([e['from'], e.get('include') or []]).lower()
            # The page check of handbook 04 job (e) (once rule 13.1 of handbook 01) is a tool that only counts, never a hidden set: its name is not one.
            text = text.replace('"holdout-page-check.py"', '"page-check-tool"')
            if e.get('group') == 'keys':
                if e.get('generate'):                               # a file cut out at pack time (the login's host block
                    self.assertNotIn('allow', e, e['to'])           # and known-hosts lines) is no key: it lifts nothing
                    continue
                self.assertTrue(e.get('allow'), e['from'])          # every keys entry says which refusal it lifts
                if 'holdout' in text:
                    self.assertEqual(e['allow'], ['holdout'], e['from'])
                continue
            self.assertNotIn('allow', e, e['from'])                 # no other entry even asks
            self.assertNotIn('holdout', text, e['from'])
            for k in CLOUD_KEYS + ('.local/usenet', '.local/decodo', 'credentials', '.al-token'):
                self.assertNotIn(k, text, e['from'])
        cloud = [e for e in self.spec['entries'] if e['from'] == '{server}/data/cloud' and e.get('group') != 'keys']
        self.assertEqual(len(cloud), 1)
        for k in CLOUD_KEYS:
            self.assertIn(k, cloud[0]['exclude'])

    def test_the_four_carried_kinds_are_keys_entries(self):
        keys = {e['to']: e for e in self.spec['entries'] if e.get('group') == 'keys'}
        want = {
            'keys/anime-release-index/data/holdout': ['holdout'],
            'keys/anime-release-index/data/harness/local/holdout-2026-10-09': ['holdout'],
            'keys/anime-release-index/data/cloud': ['key'],
            'keys/anime-release-index/.local/usenet': ['key'],
            'keys/anime-release-index/.local/decodo/credentials-dc.json': ['key'],
            'keys/anime-release-index/data/harness/local/decodo/credentials.json': ['key'],
            'keys/Shiru/.local/decodo/credentials.json': ['key'],
            'keys/Shiru/.local/code-reduction/e45-look/[Look] Sousou no Frieren - 01 [720p].mkv': ['video'],
        }
        for to, allow in want.items():
            self.assertIn(to, keys)
            self.assertEqual(keys[to]['allow'], allow, to)
        self.assertEqual(sorted(keys['keys/anime-release-index/data/cloud']['include']), sorted(CLOUD_KEYS))
        paths = mb.resolve_paths({}, {'app': 'C:/n/Shiru', 'server': 'C:/n/anime-release-index'})
        for e in keys.values():                                     # each lands at the same place in its repo
            if e['from'].startswith('{user}/'):                     # the server login: under keys/ssh/, which the set-up
                self.assertTrue(e['to'].startswith('keys/ssh/'), e)  # side puts into the user's .ssh
                continue
            repo, _, rel = e['from'].partition('}/')
            root = {'{app': 'C:/n/Shiru', '{server': 'C:/n/anime-release-index'}[repo]
            self.assertEqual(mb.posix(mb.dest_for(e['to'], paths)), f'{root}/{rel}', e)
        text = json.dumps(self.spec['left_behind'])
        self.assertNotIn('by hand', text)

    def test_branch_bundles_name_existing_users(self):
        bb = self.spec.get('branch_bundles') or []
        self.assertEqual({b['branch'] for b in bb},
                         {'claude/short-words-1113', 'claude/server-answers-1113', 'claude/matcher-after-1113'})
        for b in bb:
            for ref in b['needed_for']:
                repo, _, rel = ref['page'].partition(':')
                self.assertEqual(repo, 'app')
                page = mb.APP_ROOT / rel
                self.assertTrue(page.is_file(), ref)
                self.assertIn(ref['find'], page.read_text(encoding='utf-8'), ref)


if __name__ == '__main__':
    unittest.main()
