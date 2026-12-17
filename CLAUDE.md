# Shiru: Start Here

This repository is the **Shiru** anime player (Windows Electron + `libmpv`, Android Phone, and Android TV).

## Read Only What Your Task Needs

| When your task touches… | Read first |
|---|---|
| Any UI (`common/**/*.svelte` or CSS) | **`docs/03 - Design System/Design Canvas.md`** (Dark/AMOLED tokens, outline-less buttons, `.btn-secondary` traps, `NOTE_HUES`, TV/Phone guardrails, no em dashes, consistent left-aligned modal headers; live in UI Kit → Design canvas) |
| Any app behavior, ranking, settings, or platform feature | **`docs/05 - Rules & State/Active Owner Rules.md`** (concise, topical, final-winning owner rules; verbatim quotes archived in `docs/99 - Meta/Archive/Decisions Log.md` — do not load for routine tasks) |
| Project map, current state, or open follow-ups | `docs/00 - Start/Shiru Wiki.md`, `docs/05 - Rules & State/Current State.md`, `docs/05 - Rules & State/Open Work.md`, `docs/04 - Platforms & Operations/Testing & Live Verification.md` |
| Windows shell, git, junction, or build commands | `docs/04 - Platforms & Operations/Windows Machine & Shell Pitfalls.md` |

## Standing Working Rules (Owner's)

1. **Work on the task you were given.** The owner's direct request is the task. Without one, pick the next clear item from `docs/05 - Rules & State/Open Work.md`. Note incidental findings there instead of expanding scope.
2. **Use judgement inside the task; don't stall on minor choices (`R445`, `R508`).** Make technical and implementation decisions backed by data/rules, state in one line what you chose and why, and move forward. Still ask before deleting untracked/single-copy data, killing others' processes, spending outside standing approval, or overriding a protection. When asking about something specific, list every concrete example by name (`R337`).
3. **Honor owner decisions (`R416`, `R417`).** Check `docs/05 - Rules & State/Active Owner Rules.md` for the area you touch — never ship a change that violates an active rule. Fix mistakes in code rather than inventing chat-made rules. Only real owner decisions are recorded: append the verbatim quote to `docs/99 - Meta/Archive/Decisions Log.md`, update `docs/05 - Rules & State/Active Owner Rules.md`, and run `python -I scripts/foundation/check.py`.
4. **Verify live; never overclaim (`R4`, `R31`, `R101`, `R196`).** Say only what you verified in this turn. `"Done"` / `"fixed"` means seen working in the running app; passing tests alone is `"not checked live"`. Call out real gaps in the same message.
5. **Finalized-feature E2E & anti-rot policy (`R530`, `R531`).** Skip new E2E tests for CSS/styling tweaks, layout fixes, refactors, dependency swaps, or small fixes already covered by existing suites. For **substantial new user-facing features**, write full multi-tier E2E tests (`pnpm test`, offline Electron + `libmpv` `pnpm test:e2e`, Android JUnit, `scripts/hardware-release-smoke.mjs`) only when the owner confirms the feature is finalized (not during iteration). Keep E2E tests and static guardrails **lean, behavior/invariant-first, and component-agnostic** — no brittle per-component CSS regexes or selector bloat that rot on refactors. Tier details in `AGENTS.md`.
6. **Before `master` moves:** run `pnpm test`, verify UI changes (`svelte-compile-selftest.mjs`, `design-canvas-selftest.mjs`, `android-guards-selftest.mjs`), and check screen changes in a built app. Keep the git tree clean (explicit paths on commit, merge checked branches promptly, delete merged branches/worktrees).
7. **Keep active foundation docs true.** If a change makes `docs/05 - Rules & State/Current State.md`, `Open Work.md`, or `Active Owner Rules.md` wrong, update it in the same commit (`Current State.md` only from live reads, never from memory).
8. **Plain words, local time, silent bookkeeping (`R90`, `R96`, `R208`).** Lead with the answer in plain language, use local Warsaw time (no UTC), clickable file links with plain descriptions, no internal jargon or rule recitals.
