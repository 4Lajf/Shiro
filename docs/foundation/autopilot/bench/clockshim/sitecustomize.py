"""The bench's clock: when AUTOPILOT_NOW is set, datetime.now() and datetime.today() in this Python process return
that time instead of the real one.

Why it exists: the kit's tools now all read AUTOPILOT_NOW through tools/clock.py; this shim was written when only
stopflag.py and watcher.py did, and stays as a second line for any code that reads the clock directly. The bench
puts this folder on PYTHONPATH for every tool it starts (and the watcher passes it on to the tools it starts), so all
of them share one simulated clock. Python loads a file named sitecustomize.py from PYTHONPATH by itself at start-up.

The time is read from the environment at each call, so a process that changes AUTOPILOT_NOW sees the new time.
File times (os.stat) and lock ages (time.time) stay real; the bench sets file times itself where a check reads them.
"""
import datetime as _dt
import os as _os

_Real = _dt.datetime


def _fixed():
    text = _os.environ.get('AUTOPILOT_NOW')
    if not text:
        return None
    t = _Real.fromisoformat(text.replace('Z', '+00:00'))
    if t.tzinfo is None:
        t = t.astimezone()
    return t


class _BenchClock(_Real):
    @classmethod
    def now(cls, tz=None):
        t = _fixed()
        if t is None:
            return _Real.now(tz)
        if tz is not None:
            return t.astimezone(tz)
        return t.astimezone().replace(tzinfo=None)

    @classmethod
    def today(cls):
        return cls.now()

    @classmethod
    def utcnow(cls):
        t = _fixed()
        if t is None:
            return _Real.now(_dt.timezone.utc).replace(tzinfo=None)
        return t.astimezone(_dt.timezone.utc).replace(tzinfo=None)


_dt.datetime = _BenchClock
