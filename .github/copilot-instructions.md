# Shiru Repository Instructions

- Read `CLAUDE.md` for standing working rules, `AGENTS.md` for the UI/testing checklist, `docs/00 - Start/Shiru Wiki.md` for the wiki hub, and the relevant section(s) of `docs/05 - Rules & State/Active Owner Rules.md` for owner decisions (do not load the archived log `docs/99 - Meta/Archive/Decisions Log.md` for routine tasks).
- **Before creating or editing any UI (`common/**/*.svelte` or CSS):** read `docs/03 - Design System/Design Canvas.md` (live preview in UI Kit → Design canvas at `common/routes/showcase/scenes/DesignCanvasScene.svelte`).
- Key UI guardrails: never use `btn-primary` / `badge-primary` / `bg-primary` / `text-primary` / `--primary-color` anywhere (use `.ui-btn.ui-btn-primary`, `.ui-btn-quiet`, `.ui-btn-danger*`, `.ui-btn-icon` from `common/styles/primitives.css`), keep buttons and chips borderless (`border: 0`) and rounded-rectangle (`var(--base-border-radius)`), use Dark/AMOLED CSS variables, never use em dashes (`—` / `&mdash;`) in user-facing copy, and keep modal/card headers left-aligned (`R532`).
- Follow the finalized-feature E2E and lean, component-agnostic guardrail policy (`R530`, `R531`) in `CLAUDE.md` and `AGENTS.md`.
