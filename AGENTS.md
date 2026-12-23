# Shiru Agent Instructions

Follow `CLAUDE.md` for standing working rules and task routing. Use `docs/05 - Rules & State/Active Owner Rules.md` for standing product decisions, and `docs/00 - Start/Shiru Wiki.md` for architecture maps. Do not load `docs/99 - Meta/Archive/Decisions Log.md` for routine work.

## UI & Design System (Mandatory Before Any Frontend Edit)

Before creating or modifying any `.svelte` component, modal, menu, overlay, or stylesheet under `common/`, read **`docs/03 - Design System/Design Canvas.md`** (live interactive preview: `common/routes/showcase/scenes/DesignCanvasScene.svelte`).

Verify every UI change with:
```bash
node --experimental-default-type=module scripts/svelte-compile-selftest.mjs
node --experimental-default-type=module scripts/design-canvas-selftest.mjs
node --experimental-default-type=module scripts/android-guards-selftest.mjs
```

## Finalized-Feature E2E Tiers (`R20`)

Follow the finalized-feature E2E and lean-guardrail policy in `CLAUDE.md` rule 6. Only when the owner confirms a substantial new user-facing feature is finalized, cover the surfaces it touches across these tiers:
1. **Fast Node & guard tier (`pnpm test`):** unit/module selftests, `scripts/app-e2e-selftest.mjs`, `svelte-compile-selftest.mjs`, `design-canvas-selftest.mjs`, and `android-guards-selftest.mjs`.
2. **Real offline Electron + `libmpv` E2E (`pnpm test:e2e`):** deterministic offline checks in `scripts/e2e-app-electron.mjs`, `scripts/e2e-sync-electron.mjs`, and/or `scripts/e2e-external-services-electron.mjs`.
3. **Android native tier (when `capacitor/android/` is touched):** JUnit coverage verified by `./gradlew :app:testDebugUnitTest`.
4. **Major-release hardware smoke (`pnpm test:hardware`):** update `scripts/hardware-release-smoke.mjs` when a finalized feature adds a new top-level route or physical Phone/TV smoke check.
