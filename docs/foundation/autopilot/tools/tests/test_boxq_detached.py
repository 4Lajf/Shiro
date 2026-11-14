"""The queue's runners outlive the queue's own process tree (the paid run of 14 Nov: runners died when the queue was
stopped with `taskkill /T`). A stand-in queue process starts a runner through boxq's real Outside.spawn; its tree is
then killed with `taskkill /PID <queue> /T /F`, and the runner must still run (for the next round to adopt). For
contrast, a child started the old way (directly, detached flags only) dies with the tree. Windows only; every process
started here is stopped by its own recorded number at the end."""
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

TOOLS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS))
import boxq  # noqa: E402

QUEUE = r'''
import os, subprocess, sys, time
sys.path.insert(0, sys.argv[1])
import boxq
out = sys.argv[2]
sleeper = [sys.executable, '-c', 'import time; time.sleep(90)']
if sys.argv[3] == 'boxq':
    r = boxq.Outside().spawn(sleeper, dict(os.environ), out + '.log')
    pid = r['pid']
else:   # the old way: a direct child with the detached flags
    pid = subprocess.Popen(sleeper, creationflags=0x00000008 | 0x00000200, stdin=subprocess.DEVNULL,
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).pid
open(out, 'w').write(str(pid))
time.sleep(90)
'''


@unittest.skipUnless(os.name == 'nt', 'Windows only (taskkill /T)')
class Detached(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.script = Path(self.tmp.name) / 'queue.py'
        self.script.write_text(QUEUE, encoding='utf-8')
        self.pids = []

    def tearDown(self):
        for pid in self.pids:
            if boxq.proc_start(pid) is not None:
                subprocess.run(['taskkill', '/PID', str(pid), '/T', '/F'], capture_output=True)
        time.sleep(0.5)
        self.tmp.cleanup()

    def queue_then_kill_its_tree(self, how):
        out = Path(self.tmp.name) / ('pid-' + how)
        q = subprocess.Popen([sys.executable, str(self.script), str(TOOLS), str(out), how])
        self.pids.append(q.pid)
        for _ in range(300):
            if out.exists() and out.read_text().strip():
                break
            time.sleep(0.1)
        runner = int(out.read_text().strip())
        self.pids.append(runner)
        self.assertIsNotNone(boxq.proc_start(runner), 'the runner started')
        subprocess.run(['taskkill', '/PID', str(q.pid), '/T', '/F'], capture_output=True)
        q.wait(timeout=30)
        time.sleep(1.0)
        return runner

    def test_a_runner_survives_the_queues_tree_being_killed(self):
        runner = self.queue_then_kill_its_tree('boxq')
        self.assertIsNotNone(boxq.proc_start(runner), 'the runner still runs after taskkill /T of the queue')

    def test_the_old_way_dies_with_the_tree(self):
        runner = self.queue_then_kill_its_tree('old')
        self.assertIsNone(boxq.proc_start(runner), 'a direct child is killed with the tree (why the launcher exists)')


if __name__ == '__main__':
    unittest.main()
