# Shiru Repository Instructions

- Read `CLAUDE.md` for standing working rules, `AGENTS.md` for the UI/testing checklist, and the relevant section(s) of `docs/foundation/active-rules.md` for owner decisions (do not load the historical log `docs/foundation/archive/02-decisions-log.md` for routine tasks).
- **Before creating or editing any UI (`common/**/*.svelte` or CSS):** read `docs/design-canvas.md` (live preview in UI Kit → Design canvas at `common/routes/showcase/scenes/DesignCanvasScene.svelte`).
- Key UI guardrails: never use `btn-primary` / `badge-primary` / `bg-primary` / `text-primary` / `--primary-color` outside `SettingsPage.svelte`, keep buttons and chips borderless (`border: 0`) and rounded-rectangle (`var(--base-border-radius)`), use Dark/AMOLED CSS variables, never use em dashes (`—` / `&mdash;`) in user-facing copy, and keep modal/card headers left-aligned (`R532`).
- Follow the finalized-feature E2E and lean, component-agnostic guardrail policy (`R530`, `R531`) in `CLAUDE.md` and `AGENTS.md`.
