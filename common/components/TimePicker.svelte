<script>
  import { createEventDispatcher, tick } from 'svelte'
  import { Clock, ChevronDown } from 'lucide-svelte'
  import { popover } from '@/modules/lib/popover.js'
  import { popoverPop } from '@/modules/motion.js'

  /** A 24-hour time field (`HH:MM`) with Shiru's own popover picker, replacing the native OS `<input type="time">`. */
  export let value = '00:00'
  export let id = undefined
  export let label = 'Time'
  export let disabled = false
  let className = ''
  export { className as class }

  const dispatch = createEventDispatcher()
  const HOURS = Array.from({ length: 24 }, (_, i) => i)
  const MINUTES = Array.from({ length: 60 }, (_, i) => i)
  const pad = (n) => String(n).padStart(2, '0')

  function parse (str) {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(str || '').trim())
    if (!match) return { hour: 0, minute: 0 }
    const hour = Math.max(0, Math.min(23, Number(match[1]) || 0))
    const minute = Math.max(0, Math.min(59, Number(match[2]) || 0))
    return { hour, minute }
  }

  let open = false
  /** @type {HTMLButtonElement} */
  let main
  /** @type {HTMLElement} */
  let hourList
  /** @type {HTMLElement} */
  let minuteList

  $: parsed = parse(value)
  $: formatted = `${pad(parsed.hour)}:${pad(parsed.minute)}`

  async function openPicker () {
    if (disabled) return
    open = true
    await tick()
    hourList?.querySelector('.chosen')?.scrollIntoView({ block: 'center' })
    minuteList?.querySelector('.chosen')?.scrollIntoView({ block: 'center' })
    // The keyboard or a TV remote starts on the chosen hour, inside the picker, as the other menus do (look of 3 Dec).
    const hour = /** @type {HTMLElement | null} */ (hourList?.querySelector('.chosen'))
    hour?.focus({ preventScroll: true })
  }

  const isNavMode = () => typeof document !== 'undefined' && (
    document.documentElement.classList.contains('tv') ||
    document.documentElement.classList.contains('gamepad-nav')
  )

  function close ({ outside = false, byPointer = false } = {}) {
    if (!open) return
    open = false
    if (!outside && (!byPointer || isNavMode())) main?.focus({ preventScroll: true })
  }

  function setTime (hour, minute) {
    const next = `${pad(hour)}:${pad(minute)}`
    if (next !== value) {
      value = next
      dispatch('change', next)
    }
  }
</script>

<button
  bind:this={main}
  type='button'
  {id}
  {disabled}
  class='time-main tv-focus-pill not-reactive d-flex align-items-center {className}'
  class:pointer={!disabled}
  class:open
  aria-haspopup='dialog'
  aria-expanded={open}
  aria-label='{label}: {formatted}'
  on:click={(e) => (open ? close({ byPointer: e.detail !== 0 }) : openPicker())}
>
  <span class='time-icon d-flex flex-shrink-0' aria-hidden='true'><Clock size='1.5rem' /></span>
  <span class='time-value text-truncate'>{formatted}</span>
  <span class='time-chevron d-flex flex-shrink-0' aria-hidden='true'><ChevronDown size='1.5rem' /></span>
</button>
{#if open}
  <div class='time-panel' role='dialog' aria-label='{label}: choose a time' out:popoverPop|global={{ duration: 110, out: true }} use:popover={{ anchor: main, close }}>
    <div class='time-cols'>
      <div class='time-col'>
        <div class='time-head'>Hour</div>
        <div class='time-list' bind:this={hourList}>
          {#each HOURS as h (h)}
            <button
              type='button'
              class='time-opt tv-focus-flat not-reactive pointer'
              class:chosen={parsed.hour === h}
              aria-pressed={parsed.hour === h}
              on:click={() => setTime(h, parsed.minute)}
            >{pad(h)}</button>
          {/each}
        </div>
      </div>
      <div class='time-col'>
        <div class='time-head'>Min</div>
        <div class='time-list' bind:this={minuteList}>
          {#each MINUTES as m (m)}
            <button
              type='button'
              class='time-opt tv-focus-flat not-reactive pointer'
              class:chosen={parsed.minute === m}
              aria-pressed={parsed.minute === m}
              on:click={() => setTime(parsed.hour, m)}
            >{pad(m)}</button>
          {/each}
        </div>
      </div>
    </div>
  </div>
{/if}

<style>
  .time-main {
    gap: .7rem;
    width: 100%;
    min-width: 0;
    height: var(--input-height, 3.2rem);
    margin: 0;
    padding: 0 var(--input-horizontal-padding, .8rem);
    border: 0;
    border-radius: var(--input-border-radius, .4rem);
    /* A window may dress the field as its own fields (WatchPlanModal); every other caller keeps these defaults. */
    background-color: var(--time-field-bg, var(--dark-color));
    box-shadow: inset 0 0 0 1px var(--time-field-border, transparent);
    color: var(--dm-input-text-color, hsl(var(--white-color-hsl)));
    font-family: inherit;
    font-size: 1.4rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
    text-align: left;
    transition: box-shadow .15s ease;
  }
  @media (hover: hover) {
    .time-main:not(:disabled):hover {
      scale: 1;
      box-shadow: inset 0 0 0 1px var(--time-field-border-active, hsla(var(--white-color-hsl), 0.14));
    }
  }
  .time-main.open {
    box-shadow: inset 0 0 0 1px var(--time-field-border-active, hsla(var(--white-color-hsl), 0.28));
  }
  .time-main:disabled {
    opacity: 0.45;
    cursor: not-allowed;
    scale: 1;
  }
  :global(:root.tv) .time-main {
    transition: background-color 110ms ease, color 110ms ease;
  }
  :global(:root.tv) .time-main:focus .time-icon,
  :global(:root.tv) .time-main:focus .time-chevron,
  :global(:root.gamepad-nav) .time-main:focus .time-icon,
  :global(:root.gamepad-nav) .time-main:focus .time-chevron {
    color: var(--tv-ink-focus) !important;
  }
  .time-icon, .time-chevron {
    color: hsla(var(--white-color-hsl), 0.48);
    transition: color .15s ease, transform .15s ease;
  }
  @media (hover: hover) {
    .time-main:not(:disabled):hover .time-icon,
    .time-main:not(:disabled):hover .time-chevron {
      color: hsla(var(--white-color-hsl), 0.9);
    }
  }
  .time-main.open .time-icon,
  .time-main.open .time-chevron {
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .time-main.open .time-chevron {
    transform: rotate(180deg);
  }
  .time-value {
    flex: 1 1 0;
    min-width: 0;
  }

  .time-panel {
    position: fixed;
    top: 0;
    left: 0;
    z-index: 100002;
    padding: .8rem;
    border: var(--tip-border);
    border-color: hsla(var(--white-color-hsl), 0.1);
    border-radius: .75rem;
    background: var(--tip-bg);
    box-shadow: var(--tip-shadow);
    cursor: auto;
    user-select: none;
    transform-origin: top left;
    animation: time-in .14s cubic-bezier(.2, .8, .2, 1);
  }
  .time-panel:global([data-side='top']) {
    transform-origin: bottom left;
    animation-name: time-in-up;
  }
  :global(:root.tv) .time-panel {
    animation: none !important;
  }
  @keyframes time-in {
    from { opacity: 0; transform: translateY(-.4rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  @keyframes time-in-up {
    from { opacity: 0; transform: translateY(.4rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  .time-cols {
    display: grid;
    grid-template-columns: 6.4rem 6.4rem;
    gap: .6rem;
  }
  .time-col {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .time-head {
    padding: .2rem 0 .5rem;
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: .06em;
    text-transform: uppercase;
    text-align: center;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  .time-list {
    display: flex;
    flex-direction: column;
    gap: .2rem;
    height: 22rem;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-right: .2rem;
  }
  .time-opt {
    flex-shrink: 0;
    height: 3.1rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.82);
    font-family: inherit;
    font-size: 1.35rem;
    font-variant-numeric: tabular-nums;
    text-align: center;
    transition: background-color .1s ease, color .1s ease;
  }
  @media (hover: hover) {
    .time-opt:hover {
      scale: 1;
      background: hsla(var(--white-color-hsl), 0.1);
      color: hsl(var(--white-color-hsl));
    }
  }
  .time-opt.chosen {
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
    font-weight: 700;
  }
  @media (hover: hover) {
    .time-opt.chosen:hover {
      background: hsl(var(--white-color-hsl));
      color: hsl(var(--dark-color-hsl));
      font-weight: 700;
    }
  }
  /* On a touch screen each hour and minute is a full finger's height, so a thumb picks the one it means (review of 4 Dec). */
  @media (pointer: coarse) {
    .time-opt {
      height: var(--button-height);
    }
    /* The Hour and Min heads were 9 pixels on a phone (review of 4 Dec). */
    .time-head {
      font-size: 1.25rem;
    }
  }
  :global(:root.phone:not(.tv)) .time-main,
  :global(:root.phone:not(.tv)) .time-opt {
    min-height: var(--phone-touch-min, 36px);
  }
  /* The Hour and Min heads were 10 pixels on a TV (review of 4 Dec). */
  :global(:root.tv) .time-head {
    font-size: 1.3rem;
  }
  :global(:root.tv) .time-opt.chosen:focus,
  :global(:root.gamepad-nav) .time-opt.chosen:focus {
    background: var(--tv-surface-focus) !important;
  }
  @media (hover: none) and (pointer: none) {
    .time-head {
      font-size: 1.3rem;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .time-panel {
      animation: none;
    }
  }
</style>
