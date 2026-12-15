# Shiru Shared Design Canvas

**Read this before creating or editing any Svelte component, modal, menu, overlay, or stylesheet in `common/`.**

This is the single visual reference for Shiru across Desktop, Android Phone (`:root.phone`), and Android TV (`:root.tv`), in both **Dark** and **AMOLED** (`:root[data-theme='default-amoled']`) themes.
A live interactive version rendered with Shiru's own CSS tokens lives in the built-in **UI Kit → Design canvas** (`common/routes/showcase/scenes/DesignCanvasScene.svelte`).
Token sync and discovery links are checked automatically by `scripts/design-canvas-selftest.mjs` (`pnpm test:modules-4`).

---

## 1. Non-Negotiable Visual Rules

1. **No default blue (`btn-primary`, `badge-primary`, `bg-primary`, `text-primary`, `--primary-color`).**
   - `common/base.css` replaced Quartermoon, but the legacy utility-class traps remain: `--primary-color` maps to bright blue, and `.btn-primary` / `.badge-primary` / `.bg-primary` / `.text-primary` are forbidden outside `SettingsPage.svelte` (and `.badge-*` / `.bg-primary*` / `.text-primary` are forbidden everywhere).
   - **Critical trap:** `common/css.css` overrides `.btn-secondary` to **SOLID WHITE** (`var(--white-color)` background), while `SettingsPage.svelte` overrides `.btn.btn-primary / .btn-secondary / .btn-danger` to quiet dark fills *only* inside `.page`.
   - Outside `SettingsPage.svelte`, using `btn-secondary` for a Cancel/Close button produces a blinding solid-white button. Never assume Bootstrap semantics.
2. **Outline-less buttons and chips.**
   - Buttons, icon buttons, tabs, segmented options, filter chips, and note badges do **not** have `border` or `box-shadow: inset 0 0 0 1px ...` outlines (`border: 0`).
   - Only text inputs / selects / modal frames / structural dividers may use subtle translucent hairlines (`hsla(var(--white-color-hsl), 0.08–0.14)`).
3. **Rounded rectangles, never pill buttons (`999px` / `2rem`).**
   - Interactive buttons, action bars, chips, tags, and tabs use `var(--base-border-radius, 0.4rem)` (or `0.5rem` in larger modal footers).
   - Reserve `999px` / `50%` strictly for progress tracks/fills, toggle switch tracks, small status dots, avatars, drag handles, and physical circular remote D-pad keys.
4. **Plain highlights only (Owner rules R6, R54, R299).**
   - Selected, active, or hovered controls get a **plain lighter fill** (`var(--gray-color-light)` or `hsla(var(--white-color-hsl), 0.13)`), never a coloured edge bar, underline, ring, or glow.
   - Leave the original author's 4 existing glows alone (R299); never add new glows or underlines on links/buttons.
   - No focus outline on mouse click (R54; handled globally in `common/shiru.css` — never add custom `:focus` outlines on desktop without `:focus-visible`).
5. **Always use theme tokens — never hardcode dark hex/rgb surfaces.**
   - Hardcoding `#12151c`, `#181b22`, or `rgba(20, 23, 30, 0.96)` breaks AMOLED mode (`:root[data-theme='default-amoled']` sets `--dark-color` to true `0%` black). Always layer with `--dark-color`, `--dark-color-light`, `--dark-color-very-light`, and `--gray-color-light`.
6. **No em dashes in user-facing app copy (`R532`).**
   - Never use em dashes (`—` / `&mdash;`) anywhere in user-facing UI text, headings, labels, subtitles, tooltips, toasts, dialogs, or exports. Use plain punctuation (periods, commas, colons, parentheses, `·`, or hyphens) and plain viewer language instead.
7. **Consistent left-aligned modal & card headers — no stacked singular hero icons (`R532`).**
   - Modals, dialogs, and empty-state cards match `DialogShell.svelte`, `ConfirmDialog.svelte`, `AnimeNoteModal.svelte`, and `WatchPlanModal.svelte`: left-aligned title, concise copy underneath, and clean buttons.
   - Never place a large standalone boxed icon centered on top of a modal/card heading with centered text stacked underneath. If a modal header uses an icon at all, keep it small (`1.7rem`–`1.8rem`) inline beside the title on the left.

---

## 2. Core Design Tokens

Source of truth: `common/base.css` (Shiru's lean dark-mode-first base stylesheet replacing Quartermoon), `common/css.css`, `common/themes.css`, `common/shiru.css`.

### Surfaces (Dark vs AMOLED)

| Token | Role | Dark (`common/css.css`) | AMOLED (`common/themes.css`) |
|---|---|---|---|
| `var(--dark-color)` | Page canvas, recessed inputs, wells | `hsl(220, 10%, 10%)` | `hsl(220, 5%, 0%)` (true black) |
| `var(--dark-color-dim)` | Sidebar / subtle rail surface | `hsl(220, 10%, 8%)` | `hsl(220, 5%, 3%)` |
| `var(--dark-color-light)` | Cards, modals, sheets, setting cards, banners | `hsl(220, 10%, 14%)` | `hsl(220, 5%, 5%)` |
| `var(--dark-color-very-light)` | Secondary/quiet buttons, elevated controls, inactive chips | `hsl(220, 10%, 16%)` | `hsl(220, 5%, 8%)` (phone: `11%`) |
| `var(--gray-color-light)` | Active tabs, selected toggles, hover fill for quiet buttons | `hsl(216, 10%, 28%)` | `hsl(216, 10%, 28%)` |
| `var(--tip-bg)` | Dropdowns, context menus, hover tooltips | `var(--dm-dropdown-menu-bg-color)` | follows theme |
| `var(--tip-border)` | Subtle overlay / dropdown frame border | `1px solid var(--dm-dropdown-divider-bg-color)` | follows theme |
| `var(--tip-shadow)` | Elevated popover / menu shadow | `0 0.5rem 1rem ..., 0 1rem 3.5rem ...` | follows theme |

### Ink & Text

| Token | Role |
|---|---|
| `hsl(var(--white-color-hsl))` / `var(--white-color)` | Primary headings, active text, primary button fill, keyboard focus rings |
| `hsla(var(--white-color-hsl), 0.9)` / `var(--dm-base-text-color)` | Body copy, quiet button labels |
| `hsla(var(--white-color-hsl), 0.6–0.72)` / `var(--dm-muted-text-color)` | Secondary labels, captions, metadata |
| `hsl(var(--dark-color-hsl))` | Dark ink on solid-white primary CTAs |
| `var(--danger-ink)` | High-contrast destructive text (`hsl(352, 90%, 76%)`) |

### Geometry, Spacing & Controls

| Token | Default | Usage |
|---|---|---|
| `var(--base-border-radius, 0.4rem)` | `0.4rem` | Standard radius for buttons, chips, inputs, cards, badges |
| `0.6rem` – `0.75rem` | — | Modal / dialog / floating panel containers |
| `var(--ctx-menu-radius)` / `var(--ctx-menu-item-radius)` | `0.8rem` / `0.5rem` | Context menus and menu items |
| `var(--button-height)` | Desktop default / `4.2rem` TV / `36px` Phone | Standard control height |
| `var(--input-height)` | Desktop default / `4.2rem` TV / `36px` Phone | Standard input height |
| `var(--titlebar-clearance)` | `calc(var(--titlebar-height) + 1rem)` | Top clearance for page toolbars (`.pt-28px`) |
| `font-variant-numeric: tabular-nums` | — | All counters, clocks, episode numbers, countdowns, sizes |

### Semantic Status & Control Accents

| Token | Value | Use for |
|---|---|---|
| `var(--accent-color)` | `#e5204c` (AMOLED: `#DA0101`) | Brand accent / active icon indicator only — never full-bleed buttons |
| `var(--tertiary-color)` | `hsl(217, 77%, 54%)` | Checkboxes, toggle switches (`accent-color`) |
| `var(--current-color)` | `#3DB4F2` | Watching status, watched chip, remote/active indicators |
| `var(--completed-color)` | `hsl(110, 60%, 58%)` | Completed status, Ready/Connected/Offline-saved state |
| `var(--planning-color)` | `#F79A63` | Planning status |
| `var(--paused-color)` | `#FA7A7A` | Paused status |
| `var(--dropped-color)` | `#E85D75` | Dropped status |
| `var(--warning-color)` | `hsl(48, 80%, 46%)` | Warnings, delays, star ratings, local-disk indicators |
| `var(--notify-color)` | `#Af68FA` | Notification accents |
| `var(--danger-fill)` / `hsla(var(--danger-fill-hsl), 0.16)` + `var(--danger-ink)` | Crimson + soft rose ink | Destructive actions (solid fill for final confirm, `0.16` tint for quiet delete) |

### Anime Note Palette (`NOTE_HUES` in `common/modules/animeNotesCore.js`)

Custom note chips and filter buttons use **6 calm, muted dark-UI hues** (no neon Tailwind 400s, and **no outlines**):

| Name | Hex | Tone |
|---|---|---|
| `violet` | `#9d8be0` | Muted lavender-violet |
| `rose` | `#d67a90` | Soft rose-coral |
| `sky` | `#5ea9d6` | Calm slate-sky |
| `amber` | `#d99a6c` | Warm muted amber-peach |
| `sage` | `#7ab38a` | Muted sage green |
| `slate` | `#919eb0` | Neutral cool slate |

---

## 3. Copy-Paste Component Recipes

### Buttons (Always Outline-less: `border: 0`)

#### Primary CTA (Outside SettingsPage)
Use Shiru's solid-white primary CTA with dark ink:
```html
<button type='button' class='btn btn-secondary text-dark font-weight-bold border-0'>
  Save changes
</button>
```
Or scoped CSS (matching `Scoring.svelte`, `WatchPlanModal.svelte`, `AnimeNoteModal.svelte`):
```css
.my-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  height: 3.8rem;
  padding: 0 1.8rem;
  border: 0;
  border-radius: var(--base-border-radius, 0.4rem);
  font-size: 1.4rem;
  font-weight: 600;
  line-height: 1;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}
.my-btn.primary {
  background: hsl(var(--white-color-hsl));
  color: hsl(var(--dark-color-hsl));
}
.my-btn.primary:not(:disabled):hover,
.my-btn.primary:not(:disabled):focus-visible {
  background: hsla(var(--white-color-hsl), 0.86);
}
```

#### Secondary / Quiet Button & Icon Close Button
Never use `.btn-secondary` for Cancel/Close/Secondary outside SettingsPage (`common/css.css` styles it solid white!). Use dark elevated fill:
```html
<button type='button' class='btn bg-dark-very-light border-0 text-white'>Cancel</button>
<button type='button' class='btn bg-dark-very-light border-0 text-white btn-sm btn-square' aria-label='Close'>
  <X size='1.6rem' />
</button>
```
Or scoped CSS:
```css
.my-btn.quiet {
  background: hsla(var(--white-color-hsl), 0.07); /* or var(--dark-color-very-light) */
  color: hsla(var(--white-color-hsl), 0.9);
}
.my-btn.quiet:not(:disabled):hover,
.my-btn.quiet:not(:disabled):focus-visible {
  background: hsla(var(--white-color-hsl), 0.13); /* or var(--gray-color-light) */
  color: hsl(var(--white-color-hsl));
}
```

#### Destructive / Danger Button
```css
/* Quiet destructive (e.g. Remove in an editor footer) */
.my-btn.danger-quiet {
  background: hsla(var(--danger-fill-hsl), 0.16);
  color: var(--danger-ink);
}
.my-btn.danger-quiet:not(:disabled):hover {
  background: hsla(var(--danger-fill-hsl), 0.28);
}

/* Solid destructive confirm (e.g. ConfirmDialog / DeleteFilesDialog) */
.my-btn.danger {
  background: var(--danger-fill);
  color: hsl(var(--white-color-hsl));
}
.my-btn.danger:not(:disabled):hover {
  background: var(--danger-fill-hover);
}
```

#### Tabs, Toggles & Segmented Controls (Plain Fill — R6)
```css
.my-tab {
  border: 0;
  border-radius: var(--base-border-radius, 0.4rem);
  background: var(--dark-color-very-light); /* or transparent inside a recessed track */
  color: hsla(var(--white-color-hsl), 0.72);
}
.my-tab:hover,
.my-tab:focus-visible {
  background: var(--gray-color-light);
  color: hsl(var(--white-color-hsl));
}
.my-tab.active {
  background: var(--gray-color-light);
  color: hsl(var(--white-color-hsl));
}
```

#### Tinted Status & Note Chips (Borderless + WebView < 111 Fallback)
```css
.tinted-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.25rem 0.65rem;
  border: 0;
  border-radius: var(--base-border-radius, 0.4rem);
  background: hsla(var(--white-color-hsl), 0.12);
  color: hsla(var(--white-color-hsl), 0.9);
  font-weight: 600;
}
@supports (color: color-mix(in srgb, red, blue)) {
  .tinted-chip {
    background: color-mix(in srgb, var(--chip-hue) 16%, transparent);
    color: color-mix(in srgb, var(--chip-hue) 55%, hsl(var(--white-color-hsl)));
  }
  .tinted-chip:hover {
    background: color-mix(in srgb, var(--chip-hue) 26%, transparent);
  }
  .tinted-chip.on {
    background: color-mix(in srgb, var(--chip-hue) 38%, transparent);
    color: hsl(var(--white-color-hsl));
  }
}
```

#### Inside `SettingsPage.svelte`
- `.page :global(.btn.btn-primary / .btn-secondary / .btn-danger)` are automatically styled as borderless quiet fills (`hsla(var(--white-color-hsl), 0.07)`).
- **Still forbidden inside Settings:** `.badge-primary`, `.text-primary`, `.bg-primary`, and custom bordered/blue buttons. Use `<SettingCard>` (borderless `bg-dark-light rounded`), `<ChoiceChips>`, and `<SelectMenu>`.
- If a component renders **both** inside `SettingsPage` and in a standalone modal (e.g. `PerShowOverridesPanel.svelte`), use `btn btn-secondary text-dark font-weight-bold border-0` for its primary CTA — it renders quiet inside Settings and white-CTA in standalone modals.

---

## 4. Platform Rules: Android TV (`:root.tv`) & Phone (`:root.phone`)

### Android TV (`:root.tv`)
- Primary CTAs rest translucent (`var(--tv-primary-rest-bg, rgba(255, 255, 255, 0.2))`, white ink) and invert to solid white (`#ffffff`, `var(--tv-ink-focus, #0e1015)`, `var(--tv-shadow-pill)`, `scale(var(--tv-scale-cta, 1.065))`) on `:focus`.
- Quiet buttons/rows invert to `var(--tv-surface-focus, #f4f6fb)` + `var(--tv-ink-focus, #0e1015)` on `:focus`.
- Destructive buttons invert to `#e53953` + `#ffffff` on `:focus`.
- **Prefer shared utility classes in `common/css.css`** instead of copy-pasting `:global(:root.tv) ...:focus` / plain-hover blocks in new components:
  - `.tv-focus-pill` — solid inverted white focus surface + `--tv-shadow-pill` + SVG color inversion.
  - `.tv-focus-flat` — same inverted white surface with `box-shadow: none` (for tabs, drawers, popovers, and dense lists).
  - `.tv-focus-cta` — translucent `--tv-primary-rest-bg` at rest, solid `#ffffff` + `--tv-shadow-pill` on `:focus`.
  - `.tv-focus-danger` — red `#e53953` + white ink/SVG on `:focus` (combine with `.tv-focus-flat` to drop shadow).
  - `.tv-focus-input` — recessed translucent focus fill (`rgba(255, 255, 255, 0.28)`) for text fields.
  - `.hover-fill` / `.hover-fill-soft` — desktop/pointer plain hover + `:focus-visible` fills (`var(--gray-color-light)` / `hsla(white, 0.08)`), automatically suppressed on `:root.tv`.
  - For right-click / `⋮` context menus, reuse `common/modules/lib/contextMenu.js` (`portal`, `clampMenuPosition`, `openedByKeys`, `createMenuFocusKeeper`, `menuCloseDelayMs`) and the shared `.menu-layer` chrome in `common/css.css`.
- **WebView 80–106 safety** (enforced by `scripts/android-guards-selftest.mjs`):
  - Never put `:focus-visible` inside a `:root.tv` selector list (use `:focus`).
  - Never use CSS Selectors Level 4 `:not(a, b)` comma lists in TV/Android rules — chain `:not(a):not(b)`.
  - Avoid `inset: 0` shorthand in TV/Android rules — use explicit `top: 0; right: 0; bottom: 0; left: 0;`.
  - Disable `backdrop-filter` over video surfaces on `:root.tv`.

### Android Phone (`:root.phone`)
- Use `--phone-surface-1` (`var(--dark-color-light)`), `--phone-surface-2` (`var(--dark-color-very-light)`), `--phone-gutter` (`14px`), and touch targets `>= var(--phone-touch-min, 36px)`.
- Always respect safe areas (`--safe-area-top`, `--safe-area-bottom`, `--safe-area-navigation-bottom`, `--safe-area-gesture-bottom`).

---

## 5. Reference Components to Copy From

When building a new UI surface, match these canonical files directly:

| Pattern | Canonical Reference |
|---|---|
| Modal / sheet with form + notes | `common/routes/seasonal/components/WatchPlanModal.svelte`, `common/components/AnimeNoteModal.svelte` |
| Inline editor / segmented controls / note chips | `common/components/Scoring.svelte` |
| Confirmation dialog | `common/components/ConfirmDialog.svelte`, `common/routes/library/components/DeleteFilesDialog.svelte` |
| Context menu | `common/components/ShowContextMenu.svelte` (uses `.card-menu` / `.card-menu-item` from `common/shiru.css`) |
| Settings card & choice chips | `common/routes/settings/components/SettingCard.svelte`, `common/routes/settings/components/ChoiceChips.svelte` |
| Custom selects / steppers / date & time pickers | `common/components/SelectMenu.svelte`, `NumberStepper.svelte`, `CalendarPicker.svelte`, `TimePicker.svelte` |
| Status & note filter bars | `common/components/NoteFilterChips.svelte`, `common/routes/seasonal/components/CalendarEntry.svelte` |
| Live interactive showcase | `common/routes/showcase/scenes/DesignCanvasScene.svelte` |

---

## 6. Quick Pre-Finish Audit (Run Before Finishing Any UI Edit)

In PowerShell from the repo root:
```powershell
# 1. Check for accidental default-blue classes outside SettingsPage
Get-ChildItem -Path common -Recurse -Include *.svelte | Select-String -Pattern '(^|[\s''"])(btn-primary|badge-primary|bg-primary|border-primary)([\s''"]|$)' | Where-Object { $_.Path -notmatch '\\routes\\settings\\' }

# 2. Check for pill-shaped interactive controls (999px/2rem should only be progress tracks, dots, handles, switches)
Get-ChildItem -Path common -Recurse -Include *.svelte | Select-String -Pattern 'border-radius:\s*(999px|2rem)|rounded-pill'

# 3. Verify Svelte compilation, design canvas sync, and Android/TV guards
node --experimental-default-type=module scripts/svelte-compile-selftest.mjs
node --experimental-default-type=module scripts/design-canvas-selftest.mjs
node --experimental-default-type=module scripts/android-guards-selftest.mjs
```
