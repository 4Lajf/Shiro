<script context='module'>
  let count = 0
</script>

<script>
  import { createEventDispatcher, tick } from 'svelte'
  import { Check, ChevronDown } from 'lucide-svelte'
  import { popover } from '@/modules/lib/popover.js'
  import { popoverPop } from '@/modules/motion.js'

  /** One choice out of a few: a field that opens a menu of the app's own, the chosen one ticked.
   * `variant='field'` matches modal editor fields (Scoring.svelte, 4.2rem tall, inheriting `--field-*`).
   * `variant='control'` matches standard app form controls (3.2rem tall, inheriting caller utility classes like `bg-dark`, `bg-dark-light`, `w-160`). */
  /** @type {string | number} */
  export let value
  /** @type {{ value: string | number, label: string, empty?: boolean, group?: string, style?: string, disabled?: boolean, hidden?: boolean }[]} */
  export let options = []
  /** What the field reads while nothing is chosen (or when the chosen option is marked `empty`). */
  export let placeholder = 'Choose'
  export let id = undefined
  /** What is being chosen, for the names read out ("Status"). */
  export let label = 'Choice'
  /** The keyboard starts on this field when it appears. */
  export let autofocus = false
  export let disabled = false
  /** @type {'field' | 'control'} */
  export let variant = 'field'
  /** Optional tooltip text for the trigger button. */
  export let title = undefined
  let className = ''
  export { className as class }
  let styleAttr = ''
  export { styleAttr as style }

  const dispatch = createEventDispatcher()
  const uid = `menu-${++count}`
  let open = false
  /** The row the keyboard or the pointer is on (index into `visibleOptions`). */
  let active = 0
  /** @type {HTMLButtonElement} */
  let main
  /** @type {HTMLElement} */
  let list

  $: visibleOptions = options.filter((option) => !option.hidden)
  $: chosen = options.find((option) => option.value === value)
  $: isEmpty = !chosen || !!chosen.empty
  $: displayLabel = !chosen ? placeholder : (chosen.empty ? (placeholder || chosen.label) : chosen.label)

  function scrollActiveIntoView () {
    const el = list?.querySelector(`#${CSS.escape(`${uid}-${active}`)}`)
    el?.scrollIntoView({ block: 'nearest' })
  }

  async function openMenu () {
    if (disabled) return
    dispatch('open')
    const found = visibleOptions.findIndex((option) => option.value === value && !option.disabled)
    const fallback = visibleOptions.findIndex((option) => !option.disabled)
    active = found !== -1 ? found : Math.max(0, fallback)
    open = true
    await tick()
    list?.focus({ preventScroll: true })
    scrollActiveIntoView()
  }

  /** @param {{ outside?: boolean }} [how] closed by a press outside, the focus stays where that press put it */
  function close ({ outside = false } = {}) {
    if (!open) return
    open = false
    if (!outside) main?.focus({ preventScroll: true })
  }

  /** @param {{ value: string | number, label: string, disabled?: boolean }} option */
  function choose (option) {
    if (!option || option.disabled) return
    if (option.value !== value) {
      value = option.value
      dispatch('change', value)
    }
    close()
  }

  /** @param {number} from @param {1 | -1} step */
  function nextEnabled (from, step) {
    for (let i = from + step; i >= 0 && i < visibleOptions.length; i += step) {
      if (!visibleOptions[i].disabled) return i
    }
    return -1
  }

  /** @param {KeyboardEvent} event */
  function key (event) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const last = visibleOptions.length - 1
    let next = -1
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = nextEnabled(active, 1)
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = nextEnabled(active, -1)
    else if (event.key === 'Home' || event.key === 'PageUp') next = nextEnabled(-1, 1)
    else if (event.key === 'End' || event.key === 'PageDown') next = nextEnabled(last + 1, -1)
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      choose(visibleOptions[active])
      return
    } else if (event.key.length === 1) {
      // A letter goes to the next row that starts with it.
      const letter = event.key.toLowerCase()
      const order = visibleOptions.map((_, index) => (active + 1 + index) % visibleOptions.length)
      next = order.find((index) => !visibleOptions[index].disabled && visibleOptions[index].label.toLowerCase().startsWith(letter)) ?? -1
    }
    if (next === -1) return
    event.preventDefault()
    event.stopPropagation()
    active = next
    scrollActiveIntoView()
  }

  /** A press on a row leaves the keyboard where it is: on the menu. @param {MouseEvent} event */
  function keepFocus (event) {
    event.preventDefault()
  }

  /** @param {HTMLElement} node */
  function focusWhenShown (node) {
    // A frame later: the window this field is in may be moved to the top of the page as it opens, and a moved element loses the focus.
    if (autofocus) requestAnimationFrame(() => { if (document.contains(node)) node.focus({ preventScroll: true }) })
  }
</script>

<!-- A field the window focuses as it opens is that window's main control: a remote coming back into the window lands on it (review of 4 Dec). -->
<button
  bind:this={main}
  type='button'
  {id}
  {disabled}
  {title}
  style={styleAttr || undefined}
  class='menu-main not-reactive d-flex align-items-center {className}'
  class:pointer={!disabled}
  class:menu-control={variant === 'control'}
  class:open
  class:empty={isEmpty}
  aria-haspopup='listbox'
  aria-expanded={open}
  aria-label='{label}: {displayLabel}'
  on:click={() => (open ? close() : openMenu())}
  use:focusWhenShown
  data-dpad-entry={autofocus ? '' : undefined}
>
  <span class='menu-value text-truncate'>{displayLabel}</span>
  <span class='menu-chevron d-flex flex-shrink-0' aria-hidden='true'><ChevronDown size={variant === 'control' ? '1.5rem' : '1.7rem'} /></span>
</button>
{#if open}
  <div class='menu-panel' out:popoverPop|global={{ duration: 110, out: true }} use:popover={{ anchor: main, close, matchWidth: true }}>
    <div bind:this={list} class='menu-list not-reactive' role='listbox' tabindex='0' aria-label={label} aria-activedescendant='{uid}-{active}' on:keydown={key} on:mousedown={keepFocus}>
      {#each visibleOptions as option, index (`${option.group || ''}:${String(option.value)}:${index}`)}
        {#if option.group && option.group !== visibleOptions[index - 1]?.group}
          <div class='menu-group text-truncate' role='presentation'>{option.group}</div>
        {/if}
        <button
          type='button'
          tabindex='-1'
          id='{uid}-{index}'
          disabled={option.disabled}
          style={option.style || undefined}
          class='menu-item not-reactive d-flex align-items-center'
          class:pointer={!option.disabled}
          class:active={index === active}
          class:chosen={option.value === value}
          role='option'
          aria-selected={option.value === value}
          on:click={() => choose(option)}
          on:mouseenter={() => { if (!option.disabled) active = index }}
        >
          <span class='menu-text text-truncate'>{option.label}</span>
          <span class='menu-check d-flex flex-shrink-0' aria-hidden='true'>
            {#if option.value === value}<Check size='1.5rem' strokeWidth='2.75' />{/if}
          </span>
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .menu-main {
    gap: 1rem;
    width: 100%;
    min-width: 0;
    height: var(--field-height, 4.2rem);
    margin: 0;
    padding: 0 1.2rem 0 1.3rem;
    border: var(--base-border-width, 1px) solid var(--field-edge, hsla(var(--white-color-hsl), 0.1));
    border-radius: var(--field-radius, .5rem);
    background: var(--field-fill, hsla(var(--white-color-hsl), 0.05));
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.4rem;
    line-height: 1.4;
    text-align: left;
    transition: background-color .15s ease, border-color .15s ease, box-shadow .15s ease;
  }
  .menu-main.empty {
    color: hsla(var(--white-color-hsl), 0.38);
  }
  .menu-main:not(.menu-control):not(:disabled):hover {
    scale: 1;
    border-color: var(--field-edge-hover, hsla(var(--white-color-hsl), 0.18));
    background: var(--field-fill-hover, hsla(var(--white-color-hsl), 0.08));
  }
  .menu-main:not(.menu-control).open {
    border-color: var(--field-edge-focus, hsla(var(--white-color-hsl), 0.38));
    background: var(--field-fill-hover, hsla(var(--white-color-hsl), 0.08));
  }
  .menu-main:disabled {
    opacity: 0.45;
    cursor: not-allowed;
    scale: 1;
  }

  /* Standard app form-control variant (matches Quartermoon .form-control height, radius, typography and surface classes). */
  .menu-main.menu-control {
    gap: .6rem;
    height: var(--input-height, 3.2rem);
    padding: 0 var(--input-horizontal-padding, .8rem);
    border: 0;
    border-radius: var(--input-border-radius, .4rem);
    background-color: var(--dark-color);
    color: var(--dm-input-text-color, hsl(var(--white-color-hsl)));
  }
  .menu-main.menu-control.empty {
    color: var(--dm-input-placeholder-text-color, hsla(var(--white-color-hsl), 0.38));
  }
  .menu-main.menu-control:not(:disabled):hover {
    scale: 1;
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.14);
  }
  .menu-main.menu-control.open {
    box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.28);
  }

  .menu-value {
    flex: 1 1 0;
    min-width: 0;
  }
  .menu-chevron {
    color: hsla(var(--white-color-hsl), 0.48);
    transition: color .15s ease, rotate .15s ease;
  }
  .menu-main:not(:disabled):hover .menu-chevron, .menu-main.open .menu-chevron {
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .menu-main.open .menu-chevron {
    rotate: 180deg;
  }

  /* The menu: the app's menu panel, drawn at the top of the page and placed by the popover action, as wide as its field. */
  .menu-panel {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 100002;
    max-width: min(40rem, calc(100vw - 1.6rem));
    max-height: min(36rem, calc(100vh - 3.2rem));
    padding: .5rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    border: var(--tip-border);
    /* The panel's hairline a little lighter than a menu's, so its edge still shows on the pure-black theme. */
    border-color: hsla(var(--white-color-hsl), 0.1);
    border-radius: .75rem;
    background: var(--tip-bg);
    box-shadow: var(--tip-shadow);
    cursor: auto;
    user-select: none;
    transform-origin: top left;
    animation: menu-in .14s cubic-bezier(.2, .8, .2, 1);
  }
  :global(:root.phone) .menu-main:not(:disabled):active {
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
  }
  :global(:root.phone) .menu-main.bg-dark-very-light:not(:disabled):active {
    background: var(--gray-color-light) !important;
  }
  :global(:root.phone) .menu-panel {
    border: 0;
    border-radius: 0.4rem;
    background: var(--phone-surface-2, var(--dark-color-very-light));
    box-shadow: inset 0 0 0 1px var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)), 0 8px 24px rgba(0, 0, 0, 0.55);
    scrollbar-width: none;
  }
  :global(:root.phone) .menu-panel::-webkit-scrollbar {
    display: none;
  }
  .menu-panel:global([data-side='top']) {
    transform-origin: bottom left;
    animation-name: menu-in-up;
  }
  :global(:root.tv) .menu-panel {
    animation: none !important;
  }
  @keyframes menu-in {
    from { opacity: 0; transform: translateY(-.4rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  @keyframes menu-in-up {
    from { opacity: 0; transform: translateY(.4rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  .menu-list {
    outline: none;
  }
  .menu-list:focus-visible {
    box-shadow: none !important;
  }
  .menu-group {
    padding: .7rem 1.1rem .3rem;
    font-size: 1.1rem;
    font-weight: 700;
    letter-spacing: .05em;
    text-transform: uppercase;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .menu-group:first-child {
    padding-top: .35rem;
  }
  .menu-item {
    gap: 1.6rem;
    width: 100%;
    height: 3.6rem;
    margin: 0;
    padding: 0 1rem 0 1.1rem;
    border: 0;
    border-radius: .45rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.82);
    font-family: inherit;
    font-size: 1.4rem;
    line-height: 1.4;
    text-align: left;
  }
  .menu-item:hover {
    scale: 1;
  }
  .menu-item:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .menu-item.active {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  /* Native Android TV Tier 5 dropdown row focus: crisp solid white inverted row (replaces legacy 0.4rem blue ring). */
  :global(:root.tv) .menu-list:focus {
    outline: none !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .menu-main {
    transition: transform var(--tv-in, 170ms) var(--tv-ease, cubic-bezier(0.2, 0.8, 0.2, 1)), background-color 120ms ease, color 120ms ease;
  }
  :global(:root.tv) .menu-main:focus {
    outline: none !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    border-color: transparent !important;
    box-shadow: var(--tv-shadow-pill) !important;
    transform: scale(var(--tv-scale-btn, 1.05));
  }
  :global(:root.tv) .menu-main:focus :global(svg),
  :global(:root.tv) .menu-main:focus :global(span) {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  :global(:root.tv) .menu-item.active {
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: none !important;
    outline: none !important;
  }
  :global(:root.tv) .menu-item.active .menu-check {
    color: var(--tv-ink-focus, #0e1015) !important;
  }
  /* A touch screen: each row is as tall as the app's other touch buttons, big enough for a thumb (review of 4 Dec). */
  @media (pointer: coarse) {
    .menu-item {
      height: auto;
      min-height: var(--button-height);
    }
  }
  :global(:root.phone) .menu-group {
    font-size: 12px;
    line-height: 16px;
  }
  :global(:root.phone) .menu-item {
    height: auto;
    min-height: 44px;
    padding: 8px 12px;
    border-radius: 0.4rem;
    font-size: 14px;
    line-height: 20px;
  }
  :global(:root.phone) .menu-item:not(:disabled):active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .menu-item.chosen {
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
  }
  .menu-text {
    flex: 1 1 0;
    min-width: 0;
  }
  .menu-check {
    width: 1.5rem;
    color: hsl(var(--white-color-hsl));
  }

  @media (prefers-reduced-motion: reduce) {
    .menu-panel {
      animation: none;
    }
  }
</style>
