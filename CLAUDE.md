# Shiru: Start Here

This repository is the **Shiru** anime player (Windows Electron + `libmpv`, Android Phone, and Android TV).

## Read Only What Your Task Needs

| When your task touches... | Read first |
| --- | --- |
| Any UI (`common/**/*.svelte` or CSS) | **`docs/03 - Design System/Design Canvas.md`** (live preview: `common/routes/showcase/scenes/DesignCanvasScene.svelte`) |
| Standing product & platform rules (`R1`-`R20`) | **`docs/05 - Rules & State/Active Owner Rules.md`** (single concise list of invariants that must stay true; never load `docs/99 - Meta/Archive/Decisions Log.md` for routine work) |
| Project map, live state, open work, verification matrix | `docs/00 - Start/Shiru Wiki.md`, `docs/05 - Rules & State/Current State.md`, `docs/05 - Rules & State/Open Work.md`, `docs/04 - Platforms & Operations/Testing & Live Verification.md` |
| Windows PowerShell 5.1, Git Bash, junctions, Electron dev | `docs/04 - Platforms & Operations/Windows Machine & Shell Pitfalls.md` |

## Standing Working Rules (Owner's)

1. **Work on the task you were given.** The owner's direct request is the task. Without one, pick the next clear item from `docs/05 - Rules & State/Open Work.md`. Note incidental findings there instead of expanding scope.
2. **Always check, never guess (`R21`).** Before diagnosing, restoring, or changing code, styling, or behavior, inspect the actual source files, git history, and computed/live state first — never guess from memory or assumptions.
3. **Use judgement inside the task; don't stall on minor choices.** Make technical choices backed by data/rules, state in one line what you chose and why, and move forward. Ask before deleting untracked/single-copy data, killing others' processes, spending money, or overriding a protection. When asking about specifics, list every concrete example by name.
4. **Honor standing product rules (`R1`-`R21`).** Check `docs/05 - Rules & State/Active Owner Rules.md` for the area you touch. Fix mistakes in code rather than inventing chat-made rules. Only real standing product decisions (invariants that must be constantly upheld, never one-off completed specs) belong in `Active Owner Rules.md`: append the verbatim quote to `docs/99 - Meta/Archive/Decisions Log.md`, add/update the next `R<n>` rule in `Active Owner Rules.md`, and run `python -I scripts/foundation/check.py`.
5. **Verify live on all affected real devices; never overclaim (`R20`).** Say only what you verified in this turn. `"Done"` / `"fixed"` means seen working in the running app; passing tests alone is `"not checked live"`. For UI or cross-device changes, render the actual changed state on PC, Physical Phone, and Physical TV on the first pass, inspect real screenshots from each device, and assert zero uncaught JS errors — checking boot/`pidof` alone does not count as physical-device verification. Call out real gaps in the same message.
6. **Finalized-feature E2E & anti-rot policy (`R20`).** Skip new E2E tests for styling tweaks, layout fixes, refactors, dependency swaps, or small fixes already covered by existing suites. Write full multi-tier E2E coverage (tiers in `AGENTS.md`) only when the owner confirms a **substantial new user-facing feature** is finalized. Keep tests and guardrails lean, behavior/invariant-first, and component-agnostic.
7. **Before `master` moves:** run `pnpm test`, `python -I scripts/foundation/check.py`, verify UI changes (`svelte-compile-selftest.mjs`, `design-canvas-selftest.mjs`, `android-guards-selftest.mjs`), and check screen changes in a built app. Keep git clean (explicit paths on commit, merge checked branches promptly, delete merged branches/worktrees).
8. **Keep active docs true.** If a change makes `Current State.md`, `Open Work.md`, or a rule doc wrong, update it in the same commit (`Current State.md` only from live reads, never from memory, and never log volatile per-commit SHAs or test counts that immediately drift).
9. **Plain words, local time, silent bookkeeping.** Lead with the answer in plain language, use local Warsaw time (no UTC), clickable file links with plain descriptions, no internal jargon or rule recitals.
