# Shiru Foundation & Daytona Runner Tools

This folder retains only the active Python helpers kept after retiring the Nov 2026 unattended-weekend kit (full historical weekend scripts and benchmarks remain in git history):

## Active Tools

| Path | Purpose |
|---|---|
| `tools/boxq.py` | Daytona headless test & E2E job runner (`apptest`, `guards`, `appe2e`, `image`) using `pool.env`, `config.json`, and `apptest-windows-only.json`. |
| `tools/timecheck.py` | Checks added lines in `docs/05 - Rules & State/*.md` so written past timestamps are never ahead of the local clock (invoked by `scripts/foundation/check.py`). |
| `tools/statecheck.py` | Checks added bullets in `docs/05 - Rules & State/Current State.md` to ensure every state claim cites where/when it was read (invoked by `scripts/foundation/check.py`). |
| `tools/clock.py`, `tools/hb.py`, `tools/stopflag.py` | Shared clock, heartbeat, and stop-flag helpers used by `boxq.py` and `timecheck.py`. |

## Running Tests

```bash
python -I scripts/foundation/check.py
python -B -m unittest scripts/foundation/autopilot/tools/tests/test_boxq_app.py scripts/foundation/autopilot/tools/tests/test_timecheck.py scripts/foundation/autopilot/tools/tests/test_statecheck.py
```

Local runtime state (`state/`) and machine overrides (`config.local.json`) are gitignored.
