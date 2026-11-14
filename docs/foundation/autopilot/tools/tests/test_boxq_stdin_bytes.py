"""The server script reaches ssh's stdin with plain \\n line ends (paid run 4: on Windows, text mode had turned each
into \\r\\n and the server's sh read `head -1\\r`)."""
import subprocess
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import boxq  # noqa: E402

ECHO = "import sys; sys.stdout.write(sys.stdin.buffer.read().hex())"


class StdinBytes(unittest.TestCase):
    def test_no_carriage_return_reaches_the_child(self):
        rc, out = boxq.Outside().run([sys.executable, '-c', ECHO], stdin_text='read pg st < "$J/pgid"\nhead -1\n')
        self.assertEqual(rc, 0)
        sent = bytes.fromhex(out.strip())
        self.assertNotIn(b'\r', sent)
        self.assertEqual(sent, b'read pg st < "$J/pgid"\nhead -1\n')

    def test_crlf_in_the_script_itself_is_made_plain(self):
        rc, out = boxq.Outside().run([sys.executable, '-c', ECHO], stdin_text='a\r\nb\r\n')
        self.assertEqual(bytes.fromhex(out.strip()), b'a\nb\n')

    def test_output_keeps_reading_as_text(self):
        rc, out = boxq.Outside().run([sys.executable, '-c', "print('x'); print('y')"])
        self.assertEqual(out, 'x\ny\n')

    def test_server_passes_the_script_on_stdin(self):
        seen = {}

        class O(boxq.Outside):
            def run(self, argv, cwd=None, env=None, timeout=600, stdin_text=None):
                seen['argv'], seen['stdin'] = argv, stdin_text
                return 0, ''
        O().server('echo hi\n')
        self.assertEqual(seen['argv'][0], 'ssh')
        self.assertEqual(seen['stdin'], 'echo hi\n')


if __name__ == '__main__':
    unittest.main()
