"""The kit's one clock: AUTOPILOT_NOW (an ISO time) when it is set, else this PC's time, always with its offset.

Every tool of the kit takes "now" from here, so a practice run (and the benchmark) can play a weekend in fast time.
"""
import datetime as _dt
import os


def now():
    fixed = os.environ.get('AUTOPILOT_NOW')
    if fixed:
        t = _dt.datetime.fromisoformat(fixed.strip().replace('Z', '+00:00'))
        return t if t.tzinfo else t.astimezone()
    return _dt.datetime.now().astimezone()


def iso_now():
    return now().isoformat(timespec='seconds')
