<script>
  import { createEventDispatcher } from 'svelte'
  import { Minus, Plus } from 'lucide-svelte'

  /** A number typed or stepped: a field between a minus and a plus button, kept inside its bounds, with what follows the number
   * ("/ 13") written beside it; the number and what follows it sit in the middle as one. The arrow keys stay the app's own (they
   * move between controls), so the buttons and the + and - keys do the stepping. */
  export let value = 0
  export let min = 0
  /** @type {number | null} no upper bound when null */
  export let max = null
  export let step = 1
  /** How many decimal places a typed number may keep. */
  export let decimals = 0
  export let suffix = ''
  export let id = undefined
  /** What the number is, for the buttons' names ("Episode", "Score"). */
  export let label = 'Value'

  const dispatch = createEventDispatcher()
  /** @type {HTMLInputElement} */
  let input
  /** What is written in the field: the number, or what is being typed towards one ("8." on the way to "8.5"). */
  let text = String(value)
  let editing = false

  /** @param {string} string */
  function parse (string) {
    const number = parseFloat(String(string).replace(',', '.'))
    return Number.isFinite(number) ? number : null
  }

  /** @param {number} number */
  function fit (number) {
    const factor = 10 ** decimals
    let next = Math.round((Number(number) || 0) * factor) / factor
    if (max != null && next > max) next = max
    if (next < min) next = min
    return next
  }

  /** @param {number} number */
  function set (number) {
    const next = fit(number)
    if (next !== value) {
      value = next
      dispatch('change', next)
    }
    return next
  }

  // The number as its owner has it is written in the field, unless it is what is being typed there right now.
  $: reflect(value)
  /** @param {number} number */
  function reflect (number) {
    if (editing && parse(text) === number) return
    text = String(number)
  }

  /** @param {string} next */
  function write (next) {
    text = next
    if (input && input.value !== next) input.value = next
  }

  /** @param {1 | -1} direction */
  function stepBy (direction) {
    write(String(set(value + direction * step)))
  }

  /** While typing: only digits (and one decimal mark) stay, a number past the top stops at it, and the number counts at once. */
  function typing () {
    let clean = String(input.value).replace(',', '.').replace(decimals ? /[^\d.]/g : /\D/g, '')
    if (decimals) {
      const [whole, ...rest] = clean.split('.')
      if (rest.length) clean = `${whole}.${rest.join('').slice(0, decimals)}`
    }
    const number = parse(clean)
    if (number != null && max != null && number > max) clean = String(max)
    write(clean)
    // A number under the lowest one may be the start of a longer one: it is settled when the field is left.
    if (number != null && number >= min) set(number)
  }

  /** The field is left, or Enter was pressed: whatever is written becomes a number inside the bounds. */
  function settle () {
    write(String(set(parse(text) ?? min)))
  }

  function focused () {
    if (input.readOnly) return
    editing = true
    // The whole number is marked, so typing replaces it.
    input.select()
  }

  function left () {
    editing = false
    settle()
  }

  /** The first press in the field marks the number instead of putting the caret inside it. @param {MouseEvent} event */
  function pressed (event) {
    if (document.activeElement === input) return
    event.preventDefault()
    input.focus()
  }

  /** @param {KeyboardEvent} event */
  function key (event) {
    if (event.key === 'Enter') {
      settle()
      input.select()
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault()
      stepBy(1)
    } else if (event.key === '-' || event.key === '_') {
      event.preventDefault()
      stepBy(-1)
    }
  }
</script>

<div class='stepper d-flex align-items-center'>
  <button type='button' class='step tv-focus-flat not-reactive d-flex align-items-center justify-content-center flex-shrink-0 pointer' aria-label='{label}: one less' disabled={value <= min} on:click={() => stepBy(-1)}><Minus size='1.6rem' strokeWidth='2.25' /></button>
  <label class='readout d-flex align-items-center justify-content-center'>
    <span class='sizer' data-value={text || '0'}>
      <input bind:this={input} {id} class='number' type='text' size='1' inputmode={decimals ? 'decimal' : 'numeric'} autocomplete='off' spellcheck='false' value={text} on:input={typing} on:focus={focused} on:blur={left} on:mousedown={pressed} on:keydown={key} />
    </span>
    {#if suffix}<span class='suffix text-nowrap' aria-hidden='true'>{suffix}</span>{/if}
  </label>
  <button type='button' class='step tv-focus-flat not-reactive d-flex align-items-center justify-content-center flex-shrink-0 pointer' aria-label='{label}: one more' disabled={max != null && value >= max} on:click={() => stepBy(1)}><Plus size='1.6rem' strokeWidth='2.25' /></button>
</div>

<style>
  /* The same surface as every other field of the window it sits in (which hands down its own fill, edge and height). */
  .stepper {
    height: var(--field-height, 4.2rem);
    padding: 0 .5rem;
    border: var(--base-border-width, 1px) solid var(--field-edge, hsla(var(--white-color-hsl), 0.1));
    border-radius: var(--field-radius, .5rem);
    background: var(--field-fill, hsla(var(--white-color-hsl), 0.05));
    transition: background-color .15s ease, border-color .15s ease;
  }
  .stepper:hover {
    border-color: var(--field-edge-hover, hsla(var(--white-color-hsl), 0.18));
    background: var(--field-fill-hover, hsla(var(--white-color-hsl), 0.08));
  }
  @supports not selector(:has(*)) {
    .stepper:focus-within {
      border-color: var(--field-edge-focus, hsla(var(--white-color-hsl), 0.38));
      background: var(--field-fill-hover, hsla(var(--white-color-hsl), 0.08));
    }
    @media (pointer: coarse) {
      :global(:root:not(.tv):not(.gamepad-nav)) .stepper:focus-within {
        box-shadow: inset 0 0 0 .4rem var(--white-color);
      }
    }
  }
  .stepper:has(.number:focus-visible) {
    border-color: var(--field-edge-focus, hsla(var(--white-color-hsl), 0.38));
    background: var(--field-fill-hover, hsla(var(--white-color-hsl), 0.08));
  }
  @media (pointer: coarse) {
    :global(:root:not(.tv):not(.gamepad-nav)) .stepper:has(.number:focus-visible) {
      box-shadow: inset 0 0 0 .4rem var(--white-color);
    }
  }
  /* Native Android TV & gamepad Tier 6 stepper (placed after coarse-pointer block so touch-reporting TV boxes keep clean highlight, R256). */
  :global(:root.tv) .stepper:focus-within,
  :global(:root.gamepad-nav) .stepper:focus-within {
    background: var(--tv-fill-row, rgba(255, 255, 255, 0.2));
    box-shadow: none !important;
    border-color: transparent;
  }
  :global(:root.tv) .stepper .number:focus,
  :global(:root.gamepad-nav) .stepper .number:focus {
    box-shadow: none !important;
    background: transparent !important;
  }
  .step {
    width: 3.2rem;
    height: 3.2rem;
    padding: 0;
    border: 0;
    /* Inside the field's own corner (.5rem), so the two curves run together. */
    border-radius: .35rem;
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.75);
    transition: background-color .12s ease, color .12s ease;
  }
  .step:not([disabled]):hover, .step:focus-visible {
    scale: 1 !important;
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
  }
  .step:not([disabled]):active {
    background: hsla(var(--white-color-hsl), 0.22);
  }
  .step[disabled] {
    background: hsla(var(--white-color-hsl), 0.03);
    color: hsla(var(--white-color-hsl), 0.24);
    cursor: default;
  }
  /* The number and what follows it ("7 / 13") are centred together; a press anywhere between the buttons goes to the number. */
  .readout {
    flex: 1 1 0;
    min-width: 0;
    height: 100%;
    margin: 0;
    gap: .5rem;
    padding: 0 .4rem;
    cursor: text;
  }
  /* The field is as wide as its number: an unseen copy of the number gives the width. */
  .sizer {
    display: inline-grid;
    align-items: center;
    min-width: 1.2rem;
    max-width: 100%;
  }
  .sizer::after {
    content: attr(data-value);
    grid-area: 1 / 1;
    visibility: hidden;
    white-space: pre;
    pointer-events: none;
  }
  .sizer::after, .number {
    padding: 0 .1rem;
    font-family: inherit;
    font-size: 1.6rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
    letter-spacing: 0;
  }
  .number {
    grid-area: 1 / 1;
    width: 100%;
    min-width: 0;
    height: auto;
    margin: 0;
    border: 0;
    border-radius: 0;
    outline: none;
    box-shadow: none !important;
    background: transparent;
    color: hsl(var(--white-color-hsl));
    text-align: center;
  }
  .suffix {
    font-size: 1.4rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.45);
  }
  /* A finger: the step buttons fill the field's height inside its padding (28 pixels on a phone). */
  @media (pointer: coarse) {
    .stepper { min-height: 4.6rem; padding: 0 .3rem; }
    .step { width: 4.6rem; min-height: 4.2rem; height: calc(100% - .4rem); }
  }
</style>
