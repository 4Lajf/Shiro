<script>
  /**
   * Pills that each switch one choice on or off (several may be on), in place of checkbox stacks and "Add Status" lists.
   * on:change gets the new list in the order of `options`.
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
    <button type='button' class='chip' class:on aria-pressed={on} on:click={() => toggle(option.value)}>
      {#if on}<Check size='1.4rem' strokeWidth='3' />{/if}
      <span>{option.label}</span>
    </button>
  {/each}
</div>

<style>
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    width: 100%;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    height: 2.8rem;
    padding: 0 1.1rem;
    border: 0;
    border-radius: 1.4rem;
    background-color: var(--dark-color);
    color: var(--dm-muted-text-color);
    font-size: 1.3rem;
    white-space: nowrap;
    cursor: pointer;
  }
  .chip:hover {
    color: var(--white-color);
  }
  .chip:focus-visible {
    outline: 1px solid hsla(var(--white-color-hsl), 0.4);
  }
  .chip.on {
    background-color: hsla(var(--white-color-hsl), 0.12);
    color: var(--white-color);
  }
</style>
