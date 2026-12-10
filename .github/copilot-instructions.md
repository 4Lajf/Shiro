# Shiru Repository Instructions

- Read `CLAUDE.md` for working rules and check the relevant section(s) of `docs/foundation/active-rules.md` for owner decisions before making changes (do not load the 274 KB historical log `docs/foundation/archive/02-decisions-log.md` for routine tasks).
- **Before creating or editing any UI (`common/**/*.svelte` or CSS):** read `docs/design-canvas.md` (Shiru's shared design canvas, also rendered live in UI Kit → Design canvas at `common/routes/showcase/scenes/DesignCanvasScene.svelte`).
- Never introduce Quartermoon default blue (`btn-primary`, `badge-primary`, `bg-primary`, `text-primary`) outside `SettingsPage.svelte`, never add borders/outlines to buttons or note chips, never use `999px` pill shapes on buttons/chips, and always use Shiru's Dark/AMOLED CSS variables.
- **Finalized-feature E2E policy (R530):** Write full multi-tier E2E tests (`pnpm test`, `pnpm test:e2e`, Android JUnit, `scripts/hardware-release-smoke.mjs`) only when the owner confirms a feature is finalized — not during iteration; ask him if a feature looks finished and he hasn't said whether it is finalized (details in `AGENTS.md`).
