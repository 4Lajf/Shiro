---
title: "Design Canvas"
chapter: "03 - Design System"
status: active
updated: "2026-12-17"
---

> [[Shiru Wiki]] › **Design System** › Design Canvas

# Shiru Shared Design Canvas

**Read this before creating or editing any Svelte component, modal, menu, overlay, or stylesheet in `common/`.**

This is the single visual reference for Shiru across Desktop, Android Phone (`:root.phone`), and Android TV (`:root.tv`), in both **Dark** and **AMOLED** (`:root[data-theme='default-amoled']`) themes.
A live interactive version rendered with Shiru's own CSS tokens lives in the built-in **UI Kit → Design canvas** (`common/routes/showcase/scenes/DesignCanvasScene.svelte`).
Token sync and discovery links are checked automatically by `scripts/design-canvas-selftest.mjs` (`pnpm test:modules-4`).

---

## 1. Non-Negotiable Visual Rules

1. **No default blue (`btn-primary`, `badge-primary`, `bg-primary`, `text-primary`, `--primary-color`) & prefer `.ui-btn*` primitives.**
   - `common/base.css` replaced Quartermoon and `common/styles/` (`tokens.css`, `themes.css`, `primitives.css`, `platforms.css`) is the single source of truth. `--primary-color` maps to bright blue, and `.btn-primary` / `.badge-primary` / `.bg-primary` / `.text-primary` are forbidden everywhere in new code (`.badge-*` / `.bg-primary*` / `.text-primary` are forbidden everywhere).
   - **Critical trap:** `common/css.css` overrides legacy `.btn-secondary` to **SOLID WHITE** (`var(--white-color)` background), while `.ui-quiet-scope` in `common/styles/primitives.css` (applied on `SettingsPage.svelte` and `SettingsScene.svelte`) styles `.ui-btn-primary`, `.ui-btn-quiet`, `.ui-btn-danger`, and legacy `.btn.btn-primary / .btn-secondary / .btn-danger` as quiet `0.07` fills (`var(--surface-subtle)`).
   - Outside `.ui-quiet-scope`, using legacy `.btn-secondary` for a Cancel/Close button produces a blinding solid-white button. Always use `.ui-btn.ui-btn-primary` for primary CTAs and `.ui-btn.ui-btn-quiet` for Cancel/Close/secondary actions.
2. **Outline-less buttons and chips.**
   - Buttons, icon buttons, tabs, segmented options, filter chips, and note badges do **not** have `border` or `box-shadow: inset 0 0 0 1px ...` outlines (`border: 0`).
   - Only text inputs / selects / modal frames / structural dividers may use subtle translucent hairlines (`hsla(var(--white-color-hsl), 0.08–0.14)`).
3. **Sharp editorial media (`--media-radius: 0px`) vs rounded UI controls (`0.4rem`), never pill buttons (`999px` / `2rem`).**
   - Media & artwork surfaces (anime posters, cover art, episode list rows, and episode thumbnails) use sharp `var(--media-radius, 0px)` corners so artwork looks crisp across Desktop, Phone, and TV.
   - Interactive UI controls (buttons, action bars, chips, tags, inputs, menus, and tabs) use `var(--base-border-radius, 0.4rem)` (or `0.5rem` in larger modal footers) so clickable chrome stays distinct from artwork.
   - Reserve `999px` / `50%` strictly for progress tracks/fills, toggle switch tracks, small status dots, avatars, drag handles, and physical circular remote D-pad keys.
4. **Plain highlights only (Owner rules R6, R54, R299 — see [[Active Owner Rules]]).**
   - Selected, active, or hovered controls get a **plain lighter fill** (`var(--gray-color-light)` or `hsla(var(--white-color-hsl), 0.13)`), never a coloured edge bar, underline, ring, or glow.
   - Leave the original author's 4 existing glows alone (R299); never add new glows or underlines on links/buttons.
   - No focus outline on mouse click (R54; handled globally via `:focus-visible` in `common/styles/platforms.css` and `common/css.css` — never add custom `:focus` outlines on desktop without `:focus-visible`).
5. **Always use theme tokens — never hardcode dark hex/rgb surfaces.**
   - Hardcoding `#12151c`, `#181b22`, or `rgba(20, 23, 30, 0.96)` breaks AMOLED mode (`:root[data-theme='default-amoled']` sets `--dark-color` to true `0%` black). Always layer with `--dark-color`, `--dark-color-light`, `--dark-color-very-light`, and `--gray-color-light`.
6. **No em dashes in user-facing app copy (`R532`).**
   - Never use em dashes (`—` / `&mdash;`) anywhere in user-facing UI text, headings, labels, subtitles, tooltips, toasts, dialogs, or exports. Use plain punctuation (periods, commas, colons, parentheses, `·`, or hyphens) and plain viewer language instead.
7. **Consistent left-aligned modal & card headers — no stacked singular hero icons (`R532`).**
   - Modals, dialogs, and empty-state cards match `DialogShell.svelte`, `ConfirmDialog.svelte`, `AnimeNoteModal.svelte`, and `WatchPlanModal.svelte`: left-aligned title, concise copy underneath, and clean buttons.
   - Never place a large standalone boxed icon centered on top of a modal/card heading with centered text stacked underneath. If a modal header uses an icon at all, keep it small (`1.7rem`–`1.8rem`) inline beside the title on the left.

---

## 2. Core Design Tokens

Source of truth: `common/styles/tokens.css` (primitives + semantic tokens + `[data-theme-preview]` derived closure), `common/styles/themes.css` (Dark / AMOLED / Phone / TV / Gamepad / reduced-motion overrides), `common/styles/primitives.css` (`.ui-*` shared primitives), `common/styles/platforms.css` (Desktop / TV / Gamepad / Phone interaction & focus ladder), and `common/base.css` (reset, layout shell, utility scale).

### Surfaces (Dark vs AMOLED)

| Token | Role | Dark (`common/styles/themes.css`) | AMOLED (`common/styles/themes.css`) |
| --- | --- | --- | --- |
| `var(--dark-color)` | Page canvas, recessed inputs, wells | `hsl(220, 10%, 10%)` (phone: `hsl(220, 12%, 7%)`) | `hsl(220, 5%, 0%)` (true black) |
| `var(--dark-color-dim)` | Sidebar / subtle rail surface | `hsl(220, 10%, 8%)` (phone: `hsl(220, 12%, 5%)`) | `hsl(220, 5%, 3%)` |
| `var(--dark-color-light)` | Cards, modals, sheets, setting cards, banners | `hsl(220, 10%, 14%)` (phone: `hsl(220, 10%, 11%)`) | `hsl(220, 5%, 5%)` |
| `var(--dark-color-very-light)` | Secondary/quiet buttons, elevated controls, inactive chips | `hsl(220, 10%, 16%)` (phone: `hsl(220, 10%, 16%)`) | `hsl(220, 5%, 8%)` (phone: `11%`) |
| `var(--gray-color-light)` | Active tabs, selected toggles, hover fill for quiet buttons | `hsl(216, 10%, 28%)` | `hsl(216, 10%, 28%)` |
| `var(--tip-bg)` | Dropdowns, context menus, hover tooltips | `var(--dm-dropdown-menu-bg-color)` | follows theme |
| `var(--tip-border)` | Subtle overlay / dropdown frame border | `1px solid var(--dm-dropdown-divider-bg-color)` | follows theme |
| `var(--tip-shadow)` | Elevated popover / menu shadow | `0 0.5rem 1rem ..., 0 1rem 3.5rem ...` | follows theme |
| `var(--surface-canvas)` / `var(--surface-rail)` / `var(--surface-card)` / `var(--surface-control)` | Semantic aliases for `--dark-color`, `--dark-color-dim`, `--dark-color-light`, `--dark-color-very-light` | follows theme | follows theme |
| `var(--surface-subtle)` / `var(--surface-subtle-hover)` / `var(--surface-hover)` / `var(--surface-scrim)` | Quiet `0.07` / `0.12` fills, `--gray-color-light` active/hover fill, `0.72` modal scrim | follows theme | follows theme |
| `var(--hairline-subtle)` / `var(--hairline-control)` / `var(--hairline-focus)` | Subtle `0.08` / `0.14` / `0.38` white hairlines for dividers, inputs, and input focus | follows theme | follows theme |

### Ink & Text

| Token | Role |
| --- | --- |
| `var(--ink-strong)` / `var(--white-color)` / `hsl(var(--white-color-hsl))` | Primary headings, active text, primary button fill, keyboard focus rings |
| `var(--ink-control)` (`hsla(var(--white-color-hsl), 0.9)`) | Quiet button labels, active chips, prominent interactive copy |
| `var(--ink-body)` / `var(--dm-base-text-color)` (`hsla(var(--white-color-hsl), 0.8)`) | Standard body copy |
| `var(--ink-muted)` / `var(--dm-muted-text-color)` (`hsla(var(--white-color-hsl), 0.6)`) | Secondary labels, captions, metadata |
| `var(--ink-placeholder)` (`hsla(var(--white-color-hsl), 0.42)`) | Input `::placeholder` and disabled controls only (never active body/caption text) |
| `var(--ink-on-light)` (`#0e1015`) | High-contrast dark ink on solid-white primary CTAs (Dark + AMOLED) |
| `var(--danger-ink)` | High-contrast destructive text (`hsl(352, 90%, 76%)`) |

### Geometry, Spacing & Controls

| Token | Default | Usage |
| --- | --- | --- |
| `var(--media-radius)` | `0px` | Sharp corners for posters, cover art, episode rows, and episode thumbnails |
| `var(--base-border-radius, 0.4rem)` | `0.4rem` | Standard radius for buttons, chips, inputs, UI cards, badges |
| `0.6rem` – `0.75rem` | — | Modal / dialog / floating panel containers |
| `var(--ctx-menu-radius)` / `var(--ctx-menu-item-radius)` | `0.8rem` / `0.5rem` | Context menus and menu items |
| `var(--button-height)` | `3.2rem` Desktop (`4.2rem` coarse-pointer / TV with `font-size: 0.64vw` / `36px` Phone) | Standard control height |
| `var(--input-height)` | `3.2rem` Desktop (`4.2rem` coarse-pointer / TV with `font-size: 0.64vw` / `36px` Phone) | Standard input height |
| `var(--titlebar-clearance)` | `calc(var(--titlebar-height) + 1rem)` | Top clearance for page toolbars (`.pt-28px`) |
| `font-variant-numeric: tabular-nums` | — | All counters, clocks, episode numbers, countdowns, sizes |

### Semantic Status & Control Accents

| Token | Value | Use for |
| --- | --- | --- |
| `var(--accent-color)` | `#e5204c` (AMOLED: `#DA0101`) | Brand accent / active icon indicator only — never full-bleed buttons |
| `var(--tertiary-color)` | `hsl(217, 77%, 54%)` | Checkboxes, toggle switches (`accent-color`) |
| `var(--current-color)` | `#3DB4F2` | Watching status, watched chip, remote/active indicators |
| `var(--completed-color)` / `var(--success-ink)` | `hsl(110, 60%, 58%)` | Completed status, Ready/Connected/Offline-saved text & icons |
| `var(--success-fill)` / `var(--success-fill-hover)` | `hsl(110, 60%, 27%)` / `22%` | High-contrast solid green badge/button fill with white ink (AA) |
| `var(--planning-color)` | `#F79A63` | Planning status |
| `var(--paused-color)` | `#FA7A7A` | Paused status |
| `var(--dropped-color)` | `#E85D75` | Dropped status |
| `var(--warning-color)` | `hsl(48, 80%, 46%)` | Warnings, delays, star ratings, local-disk indicators |
| `var(--notify-color)` | `#Af68FA` | Notification accents |
| `var(--danger-fill)` / `var(--danger-fill-soft)` / `var(--danger-surface)` / `var(--danger-surface-strong)` + `var(--danger-ink)` | Crimson fills + soft rose ink | Destructive actions (solid fill for final confirm, `0.16` tint for quiet delete, dark crimson surfaces for alerts) |

### Anime Note Palette (`NOTE_HUES` in `common/modules/animeNotesCore.js`)

Custom note chips and filter buttons use **6 calm, muted dark-UI hues** (no neon Tailwind 400s, and **no outlines**):

| Name | Hex | Tone |
| --- | --- | --- |
| `violet` | `#9d8be0` | Muted lavender-violet |
| `rose` | `#d67a90` | Soft rose-coral |
| `sky` | `#5ea9d6` | Calm slate-sky |
| `amber` | `#d99a6c` | Warm muted amber-peach |
| `sage` | `#7ab38a` | Muted sage green |
| `slate` | `#919eb0` | Neutral cool slate |

---

## 3. Shared Component Primitives (`common/styles/primitives.css`)

Always prefer Shiru's shared `.ui-*` primitives over copy-pasting button/tab/chip/input CSS in component `<style>` blocks:
- **Buttons:** `.ui-btn` + `.ui-btn-primary` (solid white CTA), `.ui-btn-quiet` (secondary/cancel), `.ui-btn-ghost`, `.ui-btn-danger` (solid confirm), `.ui-btn-danger-quiet` (soft remove), sizes `.ui-btn-sm`, `.ui-btn-lg`, `.ui-btn-icon`, and `.ui-btn-stack` (vertical stacked icon+label). Customize per-surface geometry via `--ui-btn-{height,px,min-width,gap,font-size,font-weight,radius}` — never override variant colors/hover/disabled in component `<style>`. Wrap icon+text labels in `<span>...</span>`, put `.position-absolute` on any positioned child, use Svelte `{#if}` (not `d-none`) for conditional children, and never combine `gap-*` or `.text-dark` utilities with `.ui-btn`.
- **Tabs & segmented controls (`R6`):** `.ui-tab`, `.ui-seg`, `.ui-seg-btn` (plain fills, Tier 2 flat TV/Gamepad focus).
- **Chips:** `.ui-chip`, `.ui-chip.ui-chip-tinted` (`--chip-hue`), `.ui-note-chip` (`--note-hue`, defaults to `var(--note-hue-default)`).
- **Inputs & dialogs:** `.ui-input`, `.ui-textarea`, `.ui-modal-layer`, `.ui-scrim`, `.ui-dialog`, `.ui-dialog-head`, `.ui-dialog-foot`, and `.ui-quiet-scope` (Settings).
- **Focus-tier authoring rules (`common/styles/platforms.css`):**
  1. New fill-only row `<button>`s must wear `data-focus-tier="row"` so Tier 1a never paints dark ink onto `0.20` row fills.
  2. Any `<button>` (including `.ui-btn`) with a direct colored text `<span class="badge">` child must wear `data-focus-tier="pill"` or `"flat"` (or wrap the badge inside a child container).
  3. Never tag legacy `.btn` elements with `data-focus-tier="pill"|"flat"|"cta"` (or non-square `.btn`/`.btn-secondary`/`.btn-primary` with `data-focus-tier="danger"`).

### Buttons (Always Outline-less: `border: 0`)

#### Primary CTA (Outside `.ui-quiet-scope`)
Use `.ui-btn.ui-btn-primary`, customizing per-surface geometry only via `--ui-btn-*` CSS hooks:
```html
<button type='button' class='ui-btn ui-btn-primary'>
  <span>Save changes</span>
</button>
```
```css
/* Optional per-surface geometry hook (never override variant colors/hover/disabled) */
.my-cta {
  --ui-btn-height: 3.8rem;
  --ui-btn-px: 1.8rem;
  --ui-btn-min-width: 8.8rem;
  --ui-btn-font-size: 1.4rem;
}
```

#### Secondary / Quiet Button & Icon Close Button
Never use `.btn-secondary` for Cancel/Close/Secondary outside `.ui-quiet-scope` (`common/css.css` styles it solid white!). Use `.ui-btn.ui-btn-quiet` / `.ui-btn.ui-btn-ghost` / `.ui-btn.ui-btn-icon`:
```html
<button type='button' class='ui-btn ui-btn-quiet'>Cancel</button>
<button type='button' class='ui-btn ui-btn-ghost ui-btn-icon' aria-label='Close'>
  <X size='1.6rem' />
</button>
```

#### Destructive / Danger Button
```html
<!-- Quiet destructive (e.g. Clear / Delete in an editor footer) -->
<button type='button' class='ui-btn ui-btn-danger-quiet'>
  <Trash2 size='1.35rem' />
  <span>Delete</span>
</button>

<!-- Solid destructive confirm (e.g. ConfirmDialog / DeleteFilesDialog) -->
<button type='button' class='ui-btn ui-btn-danger'>
  <span>Delete files</span>
</button>
```

#### Tabs, Toggles & Segmented Controls (Plain Fill — R6)
```html
<!-- Standalone tab -->
<button type='button' class='ui-tab' class:active={tab === 'overview'}>Overview</button>

<!-- Segmented control -->
<div class='ui-seg' role='tablist'>
  <button type='button' class='ui-seg-btn' class:active={mode === 'all'} aria-selected={mode === 'all'}>All</button>
  <button type='button' class='ui-seg-btn' class:active={mode === 'local'} aria-selected={mode === 'local'}>On PC</button>
</div>
```

#### Tinted Status & Note Chips (Borderless + WebView < 111 Fallback Built In)
```html
<!-- Anime note chip (uses NOTE_HUES via --note-hue; falls back to var(--note-hue-default)) -->
<button type='button' class='ui-note-chip' class:on={selected} style='--note-hue: var(--note-hue-sky);'>
  <span>Rewatch</span>
</button>

<!-- Generic tinted status chip -->
<span class='ui-chip ui-chip-tinted' style='--chip-hue: var(--completed-color);'>Ready</span>
```

#### Inside `.ui-quiet-scope` (`SettingsPage.svelte` & `SettingsScene.svelte`)
- `.ui-quiet-scope` in `common/styles/primitives.css` automatically styles `.ui-btn-primary`, `.ui-btn-quiet`, `.ui-btn-danger`, and legacy `.btn.btn-primary / .btn-secondary / .btn-danger` as borderless quiet fills (`var(--surface-subtle)`, `0.07` white) and keeps TV/Gamepad rest & focus quiet via `@tier-quiet` in `common/styles/platforms.css`.
- **Still forbidden inside Settings:** `.badge-primary`, `.text-primary`, `.bg-primary`, and custom bordered/blue buttons. Use `<SettingCard>` (borderless `bg-dark-light rounded`), `<ChoiceChips>`, and `<SelectMenu>`.
- If a component renders **both** inside `SettingsPage` (`.ui-quiet-scope`) and in a standalone modal (e.g. `PerShowOverridesPanel.svelte`), use `.ui-btn.ui-btn-primary` — it renders quiet inside `.ui-quiet-scope` and solid-white CTA in standalone modals automatically.

---

## 4. Platform Rules: Android TV (`:root.tv`) & Phone (`:root.phone`)

### Android TV (`:root.tv`)
- Primary CTAs rest translucent (`var(--tv-primary-rest-bg)`, white ink) and invert to solid white (`#ffffff`, `var(--tv-ink-focus)`, `var(--tv-shadow-pill)`, `scale(var(--tv-scale-cta, 1.065))`) on `:focus`.
- Quiet buttons/rows invert to `var(--tv-surface-focus)` + `var(--tv-ink-focus)` on `:focus` (never hardcode their underlying hex values in `.svelte` files).
- Destructive buttons invert to `var(--tv-danger-focus)` (4.78:1 AA crimson) + `#ffffff` on `:focus`.
- **Prefer shared primitives (`common/styles/primitives.css`) and focus utilities (`common/styles/platforms.css`)** instead of copy-pasting `:global(:root.tv) ...:focus` / plain-hover blocks in new components:
  - `.tv-focus-pill` — solid inverted white focus surface + `--tv-shadow-pill` + SVG color inversion.
  - `.tv-focus-flat` — same inverted white surface with `box-shadow: none` (for tabs, drawers, popovers, and dense lists).
  - `.tv-focus-cta` — translucent `--tv-primary-rest-bg` at rest, solid `#ffffff` + `--tv-shadow-pill` on `:focus`.
  - `.tv-focus-danger` — red `var(--tv-danger-focus)` + white ink/SVG on `:focus` (combine with `.tv-focus-flat` to drop shadow).
  - `.tv-focus-input` — recessed translucent focus fill (`var(--tv-input-focus-bg)`) for text fields.
  - `.hover-fill` / `.hover-fill-soft` — desktop/pointer plain hover + `:focus-visible` fills (`var(--gray-color-light)` / `hsla(var(--white-color-hsl), 0.08)`), automatically suppressed on `:root.tv`.
  - For right-click / `⋮` context menus, reuse `common/modules/lib/contextMenu.js` (`portal`, `clampMenuPosition`, `openedByKeys`, `createMenuFocusKeeper`, `menuCloseDelayMs`) and the shared `.card-menu` / `.card-menu-item` / `.menu-panel` / `.menu-layer` chrome in `common/styles/primitives.css` (with TV/Phone overrides in `common/styles/platforms.css`).
- **WebView 80–110 safety** (enforced by `scripts/design-canvas-selftest.mjs` & `scripts/android-guards-selftest.mjs`):
  - Never put `:focus-visible` inside a `:root.tv` selector list (use `:focus`), and never mix `:focus-visible` with `:focus`/`:active`/base selectors in the same comma-separated list (WebView 80–85 drops the whole rule).
  - Never use unguarded `:has()` outside `@supports selector(:has(*))` or `@supports not selector(:has(*))` (WebView 80–104), and never use `:is()` or `:where()` outside Desktop-only/progressive-fallback guards (WebView 80–87).
  - Never use CSS Selectors Level 4 `:not(a, b)` comma lists in TV/Android rules — chain `:not(a):not(b)`.
  - Avoid `inset: 0` shorthand and standalone `translate:` / `rotate:` / `scale:` properties in Android/TV rules — use explicit `top/right/bottom/left` and `transform:`.
  - Provide a plain `vh` fallback before `dvh`/`svh`/`lvh` and a color fallback before `color-mix()`.
  - Disable `backdrop-filter` over video surfaces on `:root.tv`.
  - Utility traps: `base.css` only defines spacing multiples of `5` up to `20` (`p-0..20`, `m-0..20`), width steps of `25/50` (`w-25..w-600`, `mw-full`), and `.font-size-10..24` — never invent undefined utilities like `px-8`, `py-40`, `mw-260`, or rely on legacy `py-6px` in `common/css.css` (which sets horizontal padding).

### Android Phone (`:root.phone`)
- Use `--phone-surface-1` (`var(--dark-color-light)`), `--phone-surface-2` (`var(--dark-color-very-light)`), `--phone-gutter` (`14px`), and touch targets `>= var(--phone-touch-min, 36px)`.
- Always respect safe areas (`--safe-area-top`, `--safe-area-bottom`, `--safe-area-navigation-bottom`, `--safe-area-gesture-bottom`).

---

## 5. Reference Components to Copy From

When building a new UI surface, match these canonical files directly:

| Pattern | Canonical Reference |
| --- | --- |
| Modal / sheet with form + notes | `common/routes/seasonal/components/WatchPlanModal.svelte`, `common/components/AnimeNoteModal.svelte` |
| Inline editor / segmented controls / note chips | `common/components/Scoring.svelte` |
| Confirmation dialog | `common/components/ConfirmDialog.svelte`, `common/routes/library/components/DeleteFilesDialog.svelte` |
| Context menu | `common/components/ShowContextMenu.svelte` (uses `.card-menu` / `.card-menu-item` from `common/styles/primitives.css`) |
| Settings card & choice chips | `common/routes/settings/components/SettingCard.svelte`, `common/routes/settings/components/ChoiceChips.svelte` |
| Custom selects / steppers / date & time pickers | `common/components/SelectMenu.svelte`, `NumberStepper.svelte`, `CalendarPicker.svelte`, `TimePicker.svelte` |
| Status & note filter bars | `common/components/NoteFilterChips.svelte`, `common/routes/seasonal/components/CalendarEntry.svelte` |
| Live interactive showcase | `common/routes/showcase/scenes/DesignCanvasScene.svelte` |

---

## 6. Quick Pre-Finish Audit (Run Before Finishing Any UI Edit)

In PowerShell from the repo root:
```powershell
# 1. Check for accidental default-blue classes
Get-ChildItem -Path common -Recurse -Include *.svelte | Select-String -Pattern '(^|[\s''"])(btn-primary|badge-primary|bg-primary|border-primary)([\s''"]|$)'

# 2. Check for pill-shaped interactive controls (999px/2rem should only be progress tracks, dots, handles, switches)
Get-ChildItem -Path common -Recurse -Include *.svelte | Select-String -Pattern 'border-radius:\s*(999px|2rem)|rounded-pill'

# 3. Verify Svelte compilation, design canvas sync, and Android/TV guards
node --experimental-default-type=module scripts/svelte-compile-selftest.mjs
node --experimental-default-type=module scripts/design-canvas-selftest.mjs
node --experimental-default-type=module scripts/android-guards-selftest.mjs
```

---

| ← [[Release Ranking & Playback]] | [[Shiru Wiki\|Wiki Index]] | [[Daytona & Foundation Tooling]] → |
| :--- | :---: | ---: |
