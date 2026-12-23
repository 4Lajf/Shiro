---
title: "Daytona & Foundation Tooling"
chapter: "04 - Platforms & Operations"
status: active
updated: "2026-12-19"
---

> [[Shiru Wiki]] › **Platforms & Operations** › Daytona & Foundation Tooling

# Daytona & Foundation Integrity Tooling

All active Python verification helpers and the Daytona remote test runner live outside `docs/` under `scripts/foundation/` so the Obsidian vault stays pure documentation with zero `.pyc` or local runtime clutter.

## Active Tools (`scripts/foundation/`)

| Path | Purpose |
| --- | --- |
| `scripts/foundation/check.py` | CI doc/rule integrity gate (`.github/workflows/ci.yml`, `.github/workflows/main.yml`): verifies unique `R`-IDs in [[Decisions Log]], 100% `R`-ID traceability across all active `.md` files, per-file byte & single-line-length bloat caps across active docs, valid backticked repo paths & Obsidian wikilinks, and runs `timecheck.py` + `statecheck.py`. |
| `scripts/foundation/autopilot/tools/boxq.py` | Daytona headless test & E2E job runner (`apptest`, `guards`, `appe2e`, `image` for `ari-app-e2e-node22`) using `scripts/foundation/autopilot/pool.env`, `scripts/foundation/autopilot/config.json`, and `scripts/foundation/autopilot/apptest-windows-only.json`. |
| `scripts/foundation/autopilot/tools/timecheck.py` | Checks added lines in `docs/05 - Rules & State/**/*.md` so written past timestamps are never ahead of the local Warsaw clock. |
| `scripts/foundation/autopilot/tools/statecheck.py` | Checks added bullets in [[Current State]] (and `.local/*/parked/*.md`) to ensure every state claim cites where/when it was read. |
| `scripts/foundation/autopilot/tools/clock.py`, `scripts/foundation/autopilot/tools/hb.py`, `scripts/foundation/autopilot/tools/stopflag.py` | Shared clock, heartbeat, and stop-flag helpers used by `boxq.py` and `timecheck.py`. |

## Running Foundation Checks & Unit Tests

```bash
# Integrity gate (provenance, active rule/doc budgets, paths/wikilinks, timecheck, statecheck)
python -I scripts/foundation/check.py

# Python unit suite (boxq, timecheck, statecheck, check)
python -B -m unittest discover -s scripts/foundation/autopilot/tools/tests
```

Local runtime state (`scripts/foundation/autopilot/state/`) and optional machine-local overrides (`config.local.json` inside `scripts/foundation/autopilot/`) are gitignored.

## Recording a New Standing Product Rule

Only a real standing product/workflow invariant that must be constantly upheld is recorded (never one-off completed specs or chat mistakes):
1. Append one verbatim line (`- **Rule** — "owner words" (YYYY-MM-DD) · R<next-archive> · STATE: ...`) to [[Decisions Log]].
2. Add the next sequential `- **R<next> — ...**` rule to [[Active Owner Rules]].
3. Run `python -I scripts/foundation/check.py` and confirm sequential `R1`-`R<N>` rules, `0` untraced IDs, `0` broken links/paths, and budget compliance.

---

| ← [[Design Canvas]] | [[Shiru Wiki\|Wiki Index]] | [[Testing & Live Verification]] → |
| :--- | :---: | ---: |
