# Shiru Agent Instructions

Follow `CLAUDE.md` for standing working rules, `docs/05 - Rules & State/Active Owner Rules.md` for concise topical owner decisions (verbatim quotes archived in `docs/99 - Meta/Archive/Decisions Log.md`), and `docs/00 - Start/Shiru Wiki.md` for the Obsidian wiki hub and `.canvas` architecture maps.

## UI & Design System (Mandatory Before Any Frontend Edit)

Before creating or modifying any `.svelte` component, modal, menu, overlay, or stylesheet under `common/`, read **`docs/03 - Design System/Design Canvas.md`** (and check the live interactive preview in **UI Kit → Design canvas** at `common/routes/showcase/scenes/DesignCanvasScene.svelte`).

Key rules at a glance (full token tables, recipes, and audit commands in `docs/03 - Design System/Design Canvas.md`):
- **No default blue & use `.ui-btn*` primitives:** `common/base.css` replaced Quartermoon and `common/styles/` (`tokens.css`, `themes.css`, `primitives.css`, `platforms.css`) is the single source of truth. Never use `btn-primary`, `badge-primary`, `bg-primary`, `text-primary`, or `--primary-color` anywhere. Use **`.ui-btn.ui-btn-primary`** (solid white CTA, quiet `0.07` fill inside `.ui-quiet-scope` Settings), **`.ui-btn.ui-btn-quiet`** (Cancel/Close/secondary), **`.ui-btn.ui-btn-danger` / `.ui-btn-danger-quiet`**, and **`.ui-btn.ui-btn-icon`**; legacy `.btn-secondary` is solid white outside `.ui-quiet-scope`, so never use it for Cancel/Close buttons.
- **Outline-less rounded rectangles:** buttons, tabs, segmented controls, and note/status chips have `border: 0` and `var(--base-border-radius, 0.4rem)` (reserve `999px` / `50%` for progress bars, switches, status dots, avatars, and drag handles).
- **Plain highlights & theme tokens:** selected/hovered states get a plain lighter fill (`var(--gray-color-light)`), never coloured bars, underlines, or new glows (`R6`, `R299`). Use `--dark-color*` tokens so Dark and AMOLED both work, and match `NOTE_HUES` in `common/modules/animeNotesCore.js` for note chips.
- **No em dashes & consistent modal headers (`R532`):** never use em dashes (`—` / `&mdash;`) anywhere in user-facing UI text, labels, subtitles, tooltips, toasts, dialogs, or exports. Modals, dialogs, and empty-state cards use left-aligned headers (plain title or small inline icon beside the title), never a large standalone boxed icon centered above a heading.
- **Verify UI changes:** run `node --experimental-default-type=module scripts/svelte-compile-selftest.mjs`, `node --experimental-default-type=module scripts/design-canvas-selftest.mjs`, and `node --experimental-default-type=module scripts/android-guards-selftest.mjs`.

## Testing & Finalized-Feature E2E Tiers (`R530`, `R531`)

Follow the finalized-feature E2E and lean-guardrail policy in `CLAUDE.md` rule 5. When the owner confirms a substantial new user-facing feature is finalized, cover the surfaces it touches across these tiers:
1. **Fast Node & guard tier (`pnpm test`):** unit/module selftests, `scripts/app-e2e-selftest.mjs`, plus `svelte-compile-selftest.mjs`, `design-canvas-selftest.mjs`, and `android-guards-selftest.mjs`.
2. **Real offline Electron + `libmpv` E2E (`pnpm test:e2e`):** deterministic offline checks in `scripts/e2e-app-electron.mjs`, `scripts/e2e-sync-electron.mjs`, and/or `scripts/e2e-external-services-electron.mjs`.
3. **Android native tier (when `capacitor/android/` is touched):** JUnit coverage verified by `./gradlew :app:testDebugUnitTest`.
4. **Major-release hardware smoke (`pnpm test:hardware`):** update `scripts/hardware-release-smoke.mjs` when a finalized feature adds a new top-level route or physical Phone/TV smoke check.
