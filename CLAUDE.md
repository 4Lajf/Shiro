# Shiru: Start Here

This repository is the **Shiru** anime player (Windows Electron + `libmpv`, Android Phone, and Android TV).

## Read Only What Your Task Needs

| When your task touches… | Read first |
|---|---|
| Any UI (`common/**/*.svelte` or CSS) | **`docs/design-canvas.md`** (Dark/AMOLED tokens, outline-less buttons, Quartermoon traps, `NOTE_HUES`, TV/Phone guardrails; live in UI Kit → Design canvas) |
| Any app behavior, ranking, settings, or platform feature | **`docs/foundation/active-rules.md`** (concise, topical, final-winning owner rules, ~14 KB; verbatim `R1`–`R530` quotes live in `docs/foundation/archive/02-decisions-log.md`) |
| Project map, current state, or open follow-ups | `docs/foundation/README.md`, `docs/foundation/03-state.md`, `docs/foundation/04-open-work.md`, `docs/testing-status.md` |
| Windows shell, git, junction, or build commands | `docs/foundation/handbook/02-this-machine.md` |

## Standing Working Rules (Owner's)

1. **Work on the task you were given.** The owner's direct request is the task. Without one, pick the next clear item from `docs/foundation/04-open-work.md`. Note incidental findings there instead of expanding scope.
2. **Use judgement inside the task; don't stall on minor choices (`R445`, `R508`).** Make technical and implementation decisions backed by data/rules, state in one line what you chose and why, and move forward. Still ask before deleting untracked/single-copy data, killing others' processes, spending outside standing approval, or overriding a protection. When asking about something specific, list every concrete example by name (`R337`).
3. **Honor owner decisions (`R416`, `R417`).** Check `docs/foundation/active-rules.md` for the area you touch — never ship a change that violates an active rule. Fix mistakes in code rather than inventing chat-made rules. Only real owner decisions are recorded: append the verbatim quote to `docs/foundation/archive/02-decisions-log.md`, update `docs/foundation/active-rules.md`, and run `python -I docs/foundation/check.py`.
4. **Verify live; never overclaim (`R4`, `R31`, `R101`, `R196`).** Say only what you verified in this turn. `"Done"` / `"fixed"` means seen working in the running app; passing tests alone is `"not checked live"`. Call out real gaps in the same message.
5. **Finalized-feature E2E policy (`R530`, details in `AGENTS.md`).** Write full multi-tier E2E tests (`pnpm test`, offline Electron + `libmpv` `pnpm test:e2e`, Android JUnit, `scripts/hardware-release-smoke.mjs`) **only when the owner confirms a feature is finalized — not before**. If a feature looks finished and he hasn't said whether it is finalized, ask him explicitly so it isn't forgotten.
6. **Before `master` moves:** run `pnpm test`, verify UI changes (`svelte-compile-selftest.mjs`, `design-canvas-selftest.mjs`, `android-guards-selftest.mjs`), and check screen changes in a built app. Keep the git tree clean (explicit paths on commit, merge checked branches promptly, delete merged branches/worktrees).
7. **Keep active foundation docs true.** If a change makes `docs/foundation/03-state.md`, `04-open-work.md`, or `active-rules.md` wrong, update it in the same commit (`03-state.md` only from live reads, never from memory).
8. **Plain words, local time, silent bookkeeping (`R90`, `R96`, `R208`).** Lead with the answer in plain language, use local Warsaw time (no UTC), clickable file links with plain descriptions, no internal jargon or rule recitals.
