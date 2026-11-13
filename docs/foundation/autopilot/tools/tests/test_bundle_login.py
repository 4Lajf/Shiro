"""Tests for the server login in make_bundle.py (the owner's yes of 13 Nov, about 21:40) and the other files made at pack
time, on made-up .ssh files only (never the real ones; a made-up key's text must never be printed).
Run: python -m unittest discover -s docs/foundation/autopilot/tools/tests"""
import base64
import contextlib
import hashlib
import hmac
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

TOOLS = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS))
import make_bundle as mb  # noqa: E402

KEY_TEXT = 'MADE-UP-KEY-never-printed-0987654321'
NF = [{'page': 'app:x.md', 'find': 'x'}]
CONFIG = """Host other-box
    HostName 10.0.0.9
    User someone
    IdentityFile C:/Users/x/.ssh/id_ed25519_server

Host server-new 192.0.2.10
    HostName 192.0.2.10
    User root
    IdentityFile C:/Users/x/.ssh/id_ed25519_server
    IdentitiesOnly yes

Host unrelated 198.51.100.7
    HostName 198.51.100.7
    User root
    IdentityFile C:/Users/x/.ssh/id_ed25519_server
"""


def hashed(name: str, salt: bytes = b'0123456789abcdefghij') -> str:
    digest = hmac.new(salt, name.encode(), hashlib.sha1).digest()
    return '|1|%s|%s' % (base64.b64encode(salt).decode(), base64.b64encode(digest).decode())


def write(p: Path, text: str) -> Path:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding='utf-8', newline='\n')
    return p


def call(argv):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = mb.main(argv)
    return code, buf.getvalue()


class LoginPackingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        b = Path(self.tmp.name)
        self.app, self.server, self.guards = b / 'P' / 'Shiru', b / 'P' / 'anime-release-index', b / 'P' / 'shiru-guards'
        self.home, self.user = b / 'u' / '.claude', b / 'u'
        for d in (self.app, self.server, self.guards, self.home):
            d.mkdir(parents=True, exist_ok=True)
        ssh = self.user / '.ssh'
        write(ssh / 'id_ed25519_server', KEY_TEXT)
        write(ssh / 'id_ed25519_server.pub', 'ssh-ed25519 AAAAmadeup test')
        write(ssh / 'config', CONFIG)
        write(ssh / 'known_hosts', '\n'.join([
            '10.0.0.9 ssh-ed25519 AAAAother',
            '192.0.2.10 ssh-ed25519 AAAAserver1',
            '192.0.2.10 ssh-rsa AAAAserver2',
            hashed('server-new') + ' ecdsa-sha2-nistp256 AAAAserver3',
            '[192.0.2.10]:2222 ssh-ed25519 AAAAserver4',
            '198.51.100.7 ssh-ed25519 AAAAunrelated',
            hashed('10.0.0.9', b'abcdefghij0123456789') + ' ssh-rsa AAAAotherhashed',
            '']))
        write(self.home / 'open-items.md', '- [ ] line one\n- [ ] line two\n')
        self.include = b / 'include.json'
        self.spec = {'entries': [
            {'from': '{home}/open-items.md', 'to': 'repos-local/Shiru/.local/old-open-list/open-items-2026-11-13.md',
             'why': 'frozen', 'reference_only': True, 'needed_for': NF},
            {'from': '{home}/open-items.md', 'to': 'repos-local/Shiru/.local/old-open-list/README.md', 'generate': 'text',
             'text': 'Frozen history.\nNever a list to write to.\n', 'why': 'head', 'reference_only': True, 'needed_for': NF},
            {'from': '{user}/.ssh/id_ed25519_server', 'to': 'keys/ssh/id_ed25519_server', 'why': 'key', 'group': 'keys',
             'allow': ['key'], 'needed_for': NF},
            {'from': '{user}/.ssh/id_ed25519_server.pub', 'to': 'keys/ssh/id_ed25519_server.pub', 'why': 'pub',
             'group': 'keys', 'allow': ['key'], 'needed_for': NF},
            {'from': '{user}/.ssh/config', 'to': 'keys/ssh/config.server-new', 'generate': 'ssh_host_block',
             'host': 'server-new', 'why': 'block', 'group': 'keys', 'needed_for': NF},
            {'from': '{user}/.ssh/known_hosts', 'config': '{user}/.ssh/config', 'to': 'keys/ssh/known_hosts.server-new',
             'generate': 'known_hosts_for', 'host': 'server-new', 'why': 'hosts', 'group': 'keys', 'needed_for': NF},
        ]}
        self.include.write_text(json.dumps(self.spec), encoding='utf-8')

    def tearDown(self):
        self.tmp.cleanup()

    def args(self, *extra):
        return ['--include', str(self.include), '--app', str(self.app), '--server', str(self.server),
                '--guards', str(self.guards), '--home', str(self.home), '--user', str(self.user), *extra]

    def test_user_folder_is_a_root_of_the_list(self):
        paths = mb.resolve_paths({}, {'user': str(self.user)})
        self.assertEqual(mb.fill('{user}/.ssh/config', paths), mb.posix(self.user / '.ssh' / 'config'))
        self.assertEqual(mb.resolve_paths({})['user'], Path.home())

    def test_host_block_is_cut_out_alone_with_its_key_line_rewritten(self):
        block, names = mb.ssh_host_block(CONFIG, 'server-new')
        self.assertEqual(names, ['server-new', '192.0.2.10'])
        files, prob = mb.generate_entry(self.spec['entries'][4], mb.resolve_paths({}, {'user': str(self.user)}))
        self.assertIsNone(prob)
        text = files[0][0].read_text()
        self.assertTrue(text.startswith('Host server-new 192.0.2.10\n'))
        self.assertIn('    IdentityFile ~/.ssh/id_ed25519_server\n', text)
        self.assertIn('IdentitiesOnly yes', text)
        for other in ('other-box', '10.0.0.9', 'unrelated', '198.51.100.7', 'C:/Users'):
            self.assertNotIn(other, text)
        self.assertEqual(files[0][1], 'keys/ssh/config.server-new')

    def test_known_hosts_only_that_hosts_lines_hashed_too(self):
        files, prob = mb.generate_entry(self.spec['entries'][5], mb.resolve_paths({}, {'user': str(self.user)}))
        self.assertIsNone(prob)
        lines = files[0][0].read_text().splitlines()
        self.assertEqual([l.split()[-1] for l in lines], ['AAAAserver1', 'AAAAserver2', 'AAAAserver3', 'AAAAserver4'])

    def test_no_block_for_the_host_is_a_problem_and_nothing_is_written(self):
        self.spec['entries'][4]['host'] = 'not-there'
        self.include.write_text(json.dumps(self.spec), encoding='utf-8')
        z = Path(self.tmp.name) / 'b.zip'
        code, out = call(['--out', str(z), '--with-keys', *self.args()])
        self.assertEqual(code, 1, out)
        self.assertIn('has no "Host" block for not-there', out)
        self.assertFalse(z.exists())

    def test_an_unknown_kind_is_refused(self):
        self.spec['entries'][4]['generate'] = 'whole_config'
        self.include.write_text(json.dumps(self.spec), encoding='utf-8')
        code, out = call(['--dry-run', '--with-keys', *self.args()])
        self.assertEqual(code, 3, out)

    def test_login_packed_only_with_keys_at_its_exact_places_never_printed(self):
        z = Path(self.tmp.name) / 'nokeys.zip'
        code, out = call(['--out', str(z), *self.args()])
        self.assertEqual(code, 0, out)
        with zipfile.ZipFile(z) as zf:
            names = set(zf.namelist())
        self.assertFalse(any(n.startswith('keys/') for n in names))
        self.assertIn('repos-local/Shiru/.local/old-open-list/open-items-2026-11-13.md', names)
        self.assertIn('repos-local/Shiru/.local/old-open-list/README.md', names)

        z = Path(self.tmp.name) / 'keys.zip'
        code, out = call(['--out', str(z), '--with-keys', *self.args()])
        self.assertEqual(code, 0, out)
        self.assertNotIn(KEY_TEXT, out)
        for n in ('keys/ssh/id_ed25519_server', 'keys/ssh/id_ed25519_server.pub', 'keys/ssh/config.server-new',
                  'keys/ssh/known_hosts.server-new'):
            self.assertIn(n, out)          # listed by name and size
        with zipfile.ZipFile(z) as zf:
            names = set(zf.namelist())
            self.assertEqual(zf.read('keys/ssh/id_ed25519_server').decode(), KEY_TEXT)   # the bytes, unchanged
            self.assertNotIn('other-box', zf.read('keys/ssh/config.server-new').decode())
            man = json.loads(zf.read('MANIFEST.json'))
            head = zf.read('repos-local/Shiru/.local/old-open-list/README.md').decode()
        self.assertEqual(head.count('\n'), 2)
        self.assertIn('keys/ssh/known_hosts.server-new', names)
        self.assertEqual({f['path']: f['group'] for f in man['files'] if f['path'].startswith('keys/ssh/')},
                         {'keys/ssh/id_ed25519_server': 'keys', 'keys/ssh/id_ed25519_server.pub': 'keys',
                          'keys/ssh/config.server-new': 'keys', 'keys/ssh/known_hosts.server-new': 'keys'})

    def test_the_key_outside_the_keys_group_is_refused(self):
        self.spec['entries'][2]['group'] = 'base'
        self.include.write_text(json.dumps(self.spec), encoding='utf-8')
        code, out = call(['--dry-run', *self.args()])
        self.assertIn('looks like a key', out)
        self.assertNotIn(KEY_TEXT, out)


class RealListLoginTests(unittest.TestCase):
    """The real bundle-include.json: the four login entries at the places the set-up side reads, in the keys group only."""

    def test_the_four_login_entries(self):
        spec = json.loads(mb.INCLUDE_FILE.read_text(encoding='utf-8'))
        login = {e['to']: e for e in spec['entries'] if e['to'].startswith('keys/ssh/')}
        self.assertEqual(set(login), {'keys/ssh/id_ed25519_lycoris', 'keys/ssh/id_ed25519_lycoris.pub',
                                      'keys/ssh/config.lycoris-new', 'keys/ssh/known_hosts.lycoris-new'})
        for e in login.values():
            self.assertEqual(e['group'], 'keys', e['to'])
            self.assertTrue(e['from'].startswith('{user}/.ssh/'), e['to'])
        self.assertEqual(login['keys/ssh/config.lycoris-new']['generate'], 'ssh_host_block')
        self.assertEqual(login['keys/ssh/known_hosts.lycoris-new']['generate'], 'known_hosts_for')
        self.assertEqual({login[k].get('host') for k in ('keys/ssh/config.lycoris-new', 'keys/ssh/known_hosts.lycoris-new')},
                         {'lycoris-new'})
        frozen = [e for e in spec['entries'] if e['from'] == '{home}/open-items.md' and e.get('group', 'base') == 'base']
        self.assertTrue(frozen and all(e.get('reference_only') for e in frozen))


if __name__ == '__main__':
    unittest.main()
