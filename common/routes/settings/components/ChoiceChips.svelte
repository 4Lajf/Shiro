<script>
  /**
   * Choices that each switch on or off (several may be on), in place of checkbox stacks and "Add Status" lists.
   * on:change gets the new list in the order of `options`.
   * They sit in an even grid that fills the card's control column, as high as the fields and lists beside them, and each
   * keeps room for its tick, so choosing one moves nothing (they used to be pills of seven widths that wrapped raggedly and
   * grew by the tick).
   */
  import { createEventDispatcher } from 'svelte'
  import { Check } from 'lucide-svelte'

  /** @type {{ value: string, label: string }[]} */
  export let options = []
  /** @type {string[]} */
  export let values = []
  /** Accessible name for the group, usually the setting's title. */
  export let label = ''

  const dispatch = createEventDispatcher()

  /** @param {string} value */
  function toggle (value) {
    const on = new Set((values || []).filter(Boolean))
    if (on.has(value)) on.delete(value)
    else on.add(value)
    values = options.map((option) => option.value).filter((v) => on.has(v))
    dispatch('change', values)
  }
</script>

<div class='chips' role='group' aria-label={label}>
  {#each options as option (option.value)}
    {@const on = (values || []).includes(option.value)}
    <button type='button' class='chip tv-focus-pill' class:on aria-pressed={on} on:click={() => toggle(option.value)}>
      <span class='tick' class:shown={on}><Check size='1.4rem' strokeWidth='3' /></span>
      <span class='words'>{option.label}</span>
    </button>
  {/each}
</div>

<style>
  .chips {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12.5rem, 1fr));
    gap: 0.5rem;
    width: 100%;
  }
  .chip {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    min-width: 0;
    height: 3.2rem;
    padding: 0 2.1rem;
    border: 0;
    border-radius: 0.4rem;
    background-color: var(--dark-color);
    color: var(--dm-muted-text-color);
    font-size: 1.4rem;
    font-weight: 600;
    white-space: nowrap;
    cursor: pointer;
    transition: background-color 0.14s ease, color 0.14s ease, transform var(--phone-tap, 95ms) ease;
  }
  .tick {
    position: absolute;
    left: 0.65rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    opacity: 0;
    transform: scale(0.7);
    transition: opacity 0.14s ease, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
  }
  .tick.shown {
    opacity: 1;
    transform: scale(1);
  }
  .words {
    text-align: center;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* Under the pointer only the words get brighter: the app's buttons grow there, which would push a cell into its neighbours. */
  @media (hover: hover) and (pointer: fine) {
    .chip:hover {
      color: var(--white-color);
      scale: 1 !important;
    }
  }
  :global(:root.phone) .chip:active {
    background-color: hsla(var(--white-color-hsl), 0.16);
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .chip:focus-visible {
    outline: 2px solid var(--white-color);
    box-shadow: none !important;
  }
  .chip.on {
    background-color: hsla(var(--white-color-hsl), 0.12);
    color: var(--white-color);
  }
  /* Native Android TV Tier 2 choice chip focus: crisp solid white pill + subtle scale. */
  :global(:root.tv) .chip {
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1)), background-color var(--tv-color-dur, 110ms) ease, color var(--tv-color-dur, 110ms) ease;
  }
  :global(:root.tv) .chip:focus,
  :global(:root.gamepad-nav) .chip:focus {
    position: relative;
    z-index: 6;
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1)), background-color var(--tv-color-dur, 110ms) ease, color var(--tv-color-dur, 110ms) ease;
    transform: scale(var(--tv-scale-btn, 1.04));
  }
  /* A finger: each choice is as tall as the app's other touch buttons (28 pixels on a phone; look of 3 Dec). */
  @media (pointer: coarse) {
    .chip {
      height: var(--button-height, 4.2rem);
    }
  }
  :global(:root.phone:not(.tv)) .chip {
    min-height: var(--phone-touch-min, 36px);
    height: auto;
    padding-top: 6px;
    padding-bottom: 6px;
  }
</style>
