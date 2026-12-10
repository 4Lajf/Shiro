# Shiru Foundation: Start Here

This folder is the single place that defines Shiru's active owner rules, architecture, current state, and open work. On **2026-12-10**, the older ~1.33 MB Nov 2026 logs were split into crisp **Active Docs** (~45 KB total) and an immutable **Archive** so agents can follow every standing decision without blowing their context window.

**Reading order for any new chat:**
1. Read [`../../CLAUDE.md`](../../CLAUDE.md) (root working rules, ~2.5 KB).
2. Read [`../design-canvas.md`](../design-canvas.md) before touching any `.svelte` file or CSS.
3. Read the relevant section(s) of [`active-rules.md`](active-rules.md) (~14 KB total) for the area you touch.
4. Consult `03-state.md`, `04-open-work.md`, `handbook/`, or `../testing-status.md` only when your task needs them.

## Active Pages

| Page | Purpose |
|---|---|
| [`active-rules.md`](active-rules.md) | **Active owner rules** — concise, topical, final-winning Shiru rules, each tagged with its `R`-ID(s). |
| [`../design-canvas.md`](../design-canvas.md) | **Shared Design Canvas** — Dark/AMOLED tokens, outline-less button recipes, `NOTE_HUES`, TV/Phone guardrails (live in UI Kit → Design canvas). |
| [`01-what-the-app-is.md`](01-what-the-app-is.md) | Product promise and current local-first + opt-in extension architecture. |
| [`03-state.md`](03-state.md) | Current app build, verification, and platform state (verified from disk/git, never from memory). |
| [`04-open-work.md`](04-open-work.md) | Open Shiru app items and follow-ups awaiting selection or hardware checks. |
| [`../testing-status.md`](../testing-status.md) | Consolidated PC, Phone, MiTV, Daytona, and offline E2E verification matrix. |
| [`handbook/02-this-machine.md`](handbook/02-this-machine.md) | Windows / Git Bash / PowerShell 5.1 / Electron worktree pitfalls. |
| [`handbook/03-how-it-fits-together.md`](handbook/03-how-it-fits-together.md) | Repository map (Desktop, Android Phone/TV, workers, shared modules, tests). |
| [`handbook/claude-home/CLAUDE.md`](handbook/claude-home/CLAUDE.md) | Global `~/.claude/CLAUDE.md` template for Windows machines. |
| `check.py` | Integrity check (`python -I docs/foundation/check.py`, runs in CI): verifies `active-rules.md` size & `R`-ID traceability against `archive/02-decisions-log.md`, plus timestamp and state-source checks. |

## Historical Archive & Auxiliary Tooling (Do Not Load by Default)

- **[`archive/`](archive/02-decisions-log.md)** — Immutable provenance logs preserved for traceability without polluting active context:
  - [`archive/02-decisions-log.md`](archive/02-decisions-log.md) — Verbatim `R1`–`R530` owner quotes and historical server/weekend rulings (274 KB). [`02-decisions.md`](02-decisions.md) is a short signpost pointing here and to `active-rules.md`.
  - [`archive/owner-rules-checklist.md`](archive/owner-rules-checklist.md) — Frozen Nov 14 checklist table (`R1`–`R416`, 244 KB).
  - [`archive/08-completed.md`](archive/08-completed.md) — Completed work archive (340 KB).
  - [`archive/06-audits.md`](archive/06-audits.md), [`archive/07-answered-for-you.md`](archive/07-answered-for-you.md), [`archive/06-autopilot-design.md`](archive/06-autopilot-design.md), and [`archive/handbook-nov-2026/`](archive/handbook-nov-2026/01-working-rules.md) — Nov 2026 audit index, choice history, and superseded handbook pages.
- **[`autopilot/`](autopilot/README.md)** — Nov 14–15 weekend guardrail kit; kept in place because `autopilot/tools/boxq.py` (and `test_boxq_app.py` / `test_app_tests.py`) still drives headless Daytona E2E runs (`ari-app-e2e-node22`).

## Recording a New Owner Decision (`R417`)

Only a real standing decision by the owner about the app or workflow is recorded (a passing remark or a chat's own mistake is not a rule, `R416`):
1. Append one verbatim line (`- **Rule** — "owner words" (YYYY-MM-DD) · R<next> · STATE: ...`) to [`archive/02-decisions-log.md`](archive/02-decisions-log.md).
2. Add or update the corresponding concise entry in [`active-rules.md`](active-rules.md) referencing `(R<next>)`.
3. Run `python -I docs/foundation/check.py`.
