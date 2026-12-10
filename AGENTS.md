# Shiru Agent Instructions

Follow `CLAUDE.md` for standing working rules, `docs/foundation/active-rules.md` for concise topical owner decisions (verbatim `R1`–`R530` quotes live in `docs/foundation/archive/02-decisions-log.md`), and `docs/foundation/README.md` for the full doc map.

## UI & Design System (Mandatory Before Any Frontend Edit)

Before creating or modifying any `.svelte` component, modal, menu, overlay, or stylesheet under `common/`, read **`docs/design-canvas.md`** (and check the live interactive preview in **UI Kit → Design canvas** at `common/routes/showcase/scenes/DesignCanvasScene.svelte`).

Key rules at a glance (full token tables, recipes, and audit commands in `docs/design-canvas.md`):
- **No default Quartermoon blue:** never use `btn-primary`, `badge-primary`, `bg-primary`, `text-primary`, or `--primary-color` outside `SettingsPage.svelte` (and never `.badge-primary` / `.text-primary` anywhere). Remember Quartermoon's `.btn-secondary` is **solid white** in Shiru — use it for primary CTAs (`btn btn-secondary text-dark font-weight-bold border-0`), never for Cancel/Close buttons.
- **Outline-less buttons & chips:** buttons, tabs, segmented controls, and note/status chips have `border: 0` (no `1px` or `inset` borders).
- **Rounded rectangles, not pills:** use `var(--base-border-radius, 0.4rem)` for interactive buttons/chips/bars; reserve `999px` / `50%` for progress bars, switches, status dots, avatars, and drag handles.
- **Plain highlights & real theme tokens:** selected/hovered states get a plain lighter fill (`var(--gray-color-light)`), never coloured bars, underlines, or new glows (R6, R299). Always use `--dark-color*` tokens so Dark and AMOLED both work, and match `NOTE_HUES` in `common/modules/animeNotesCore.js` for note chips.
- **Verify UI changes:** run `node --experimental-default-type=module scripts/svelte-compile-selftest.mjs`, `node --experimental-default-type=module scripts/design-canvas-selftest.mjs`, and `node --experimental-default-type=module scripts/android-guards-selftest.mjs`.

## Testing & Finalized-Feature E2E Coverage (Mandatory — R530)

- **Write full E2E tests only when the owner says the feature is finalized — not before.** While a feature is still being iterated on or reshaped, do not churn full E2E suites prematurely.
- **Ask if the owner didn't say:** Whenever a feature looks finished or the owner is moving on without saying whether it is finalized, explicitly ask them before wrapping up if the feature is finalized so you can write its E2E tests (do not let it slip through forgotten).
- **When the owner confirms a feature is finalized, write tests covering every surface it touches:**
  1. **Fast Node & guard tier (`pnpm test`):** unit/module selftests, `scripts/app-e2e-selftest.mjs` (offline logic E2E), plus `scripts/svelte-compile-selftest.mjs`, `scripts/design-canvas-selftest.mjs`, and `scripts/android-guards-selftest.mjs` for any UI/Android surface.
  2. **Real offline Electron + `libmpv` E2E tier (`pnpm test:e2e`):** add deterministic offline checks in `scripts/e2e-app-electron.mjs` (desktop GUI, Phone `406×904` & TV `960×540` viewports, design-token checks, persistence, remote host) and/or `scripts/e2e-sync-electron.mjs` (Syncplay, Watch Together, `libmpv` playback) so Daytona (`ari-app-e2e-node22`) and CI catch future regressions on minor changes.
  3. **Android native tier (when `capacitor/android/` is touched):** add or update JUnit coverage verified by `./gradlew :app:testDebugUnitTest`.
  4. **Major-release hardware smoke (`pnpm test:hardware`):** update `scripts/hardware-release-smoke.mjs` when a finalized feature adds a new top-level route or physical Phone/TV smoke check.
