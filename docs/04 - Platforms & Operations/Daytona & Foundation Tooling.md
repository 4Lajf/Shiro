---
title: "Daytona & Foundation Tooling"
chapter: "04 - Platforms & Operations"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Platforms & Operations** › Daytona & Foundation Tooling

# Daytona & Foundation Integrity Tooling

All active Python verification helpers and the Daytona remote test runner live outside `docs/` under `scripts/foundation/` so this Obsidian vault stays pure documentation with zero `.pyc` or local runtime state clutter.

## Active Tools (`scripts/foundation/`)

| Path | Purpose |
| --- | --- |
| `scripts/foundation/check.py` | CI integrity gate (`.github/workflows/ci.yml`, `.github/workflows/main.yml`): verifies unique `R`-IDs in [[Decisions Log]], checks [[Active Owner Rules]] stays within `<= 30,000` bytes / `<= 350` lines with 100% `R`-ID traceability, and runs `timecheck.py` + `statecheck.py`. |
| `scripts/foundation/autopilot/tools/boxq.py` | Daytona headless test & E2E job runner (`apptest`, `guards`, `appe2e`, `image` for `ari-app-e2e-node22`) using `scripts/foundation/autopilot/pool.env`, `scripts/foundation/autopilot/config.json`, and `scripts/foundation/autopilot/apptest-windows-only.json`. |
| `scripts/foundation/autopilot/tools/timecheck.py` | Checks added lines in `docs/05 - Rules & State/` so written past timestamps are never ahead of the local Warsaw clock. |
| `scripts/foundation/autopilot/tools/statecheck.py` | Checks added bullets in [[Current State]] (and `.local/*/parked/*.md`) to ensure every state claim cites where/when it was read. |
| `scripts/foundation/autopilot/tools/clock.py`, `scripts/foundation/autopilot/tools/hb.py`, `scripts/foundation/autopilot/tools/stopflag.py` | Shared clock, heartbeat, and stop-flag helpers used by `boxq.py` and `timecheck.py`. |

## Running Foundation Checks & Unit Tests

```bash
# Integrity gate (provenance, Active Owner Rules budget & traceability, timecheck, statecheck)
python -I scripts/foundation/check.py

# Python unit suite (31 tests across boxq app jobs, timecheck, and statecheck)
python -B -m unittest scripts/foundation/autopilot/tools/tests/test_boxq_app.py scripts/foundation/autopilot/tools/tests/test_timecheck.py scripts/foundation/autopilot/tools/tests/test_statecheck.py
```

Local runtime state (`scripts/foundation/autopilot/state/`) and optional machine-local overrides (`config.local.json` inside `scripts/foundation/autopilot/`) are gitignored.

## Recording a New Owner Decision (`R417`)

Only a real standing decision by the owner about the app or workflow is recorded (a passing remark or a chat's own mistake is not a rule, `R416`):
1. Append one verbatim line (`- **Rule** — "owner words" (YYYY-MM-DD) · R<next> · STATE: ...`) to [[Decisions Log]].
2. Add or update the corresponding concise entry in [[Active Owner Rules]] referencing `(R<next>)`.
3. Run `python -I scripts/foundation/check.py` and confirm `0` untraced IDs and budget compliance.

---

| ← [[Design Canvas]] | [[Shiru Wiki\|Wiki Index]] | [[Testing & Live Verification]] → |
| :--- | :---: | ---: |
