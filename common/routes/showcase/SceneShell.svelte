<script>
  import { status } from '@/modules/networking.js'

  /** @type {string} */
  export let title = ''
  /** @type {string} */
  export let hint = ''
  /** @type {{ id: string, label: string }[]} */
  export let states = []
  /** @type {string} */
  export let state = ''
  /** @type {(id: string) => void} */
  export let onState = () => {}
</script>

<div class='scene h-full w-full d-flex flex-column overflow-hidden'>
  <!-- Clears the window-control strip like the real pages' toolbars (LibraryPage, WeekSchedulePage): the state buttons ran under it. -->
  <div class='scene-toolbar flex-shrink-0 d-flex align-items-center flex-wrap status-transition' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <div class='scene-head mr-auto min-w-0'>
      <div class='scene-title font-weight-bold'>{title}</div>
      {#if hint}
        <div class='scene-hint'>{hint}</div>
      {/if}
    </div>
    {#if states.length}
      <div class='state-row d-flex flex-wrap' role='group' aria-label='Scene state'>
        {#each states as s (s.id)}
          <button
            type='button'
            class='state-chip'
            class:active={state === s.id}
            aria-pressed={state === s.id}
            on:click={() => onState(s.id)}
          >{s.label}</button>
        {/each}
      </div>
    {/if}
  </div>
  <div class='scene-body flex-grow-1 min-h-0 overflow-hidden position-relative'>
    <slot />
  </div>
</div>

<style>
  .scene-toolbar {
    gap: 1rem 1.4rem;
    padding-left: 2rem;
    padding-right: 2rem;
    padding-bottom: 1.2rem;
    border-bottom: 0.1rem solid rgba(255, 255, 255, 0.07);
    background: var(--dark-color, #17191c);
  }
  .scene-head {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .scene-title {
    font-size: 1.75rem;
    color: #fff;
    line-height: 1.2;
    letter-spacing: -0.01em;
  }
  .scene-hint {
    font-size: 1.22rem;
    line-height: 1.35;
    color: rgba(232, 232, 234, 0.52);
  }
  .state-row {
    gap: 0.4rem;
    padding: 0.25rem;
    border-radius: 0.6rem;
    background: rgba(255, 255, 255, 0.03);
    border: 0.1rem solid rgba(255, 255, 255, 0.06);
  }
  .state-chip {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 2.8rem;
    border: 0.1rem solid transparent;
    background: transparent;
    color: rgba(232, 232, 234, 0.72);
    border-radius: 0.45rem;
    padding: 0 0.95rem;
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease;
  }
  .state-chip:hover {
    background: rgba(255, 255, 255, 0.07);
    color: #fff;
  }
  .state-chip.active {
    background: rgba(255, 255, 255, 0.14);
    border-color: rgba(255, 255, 255, 0.16);
    color: #fff;
  }
  .state-chip:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .state-chip:focus-visible {
    outline: none;
    box-shadow: inset 0 0 0 0.15rem rgba(255, 255, 255, 0.35) !important;
  }
  .min-h-0 {
    min-height: 0;
  }
  .min-w-0 {
    min-width: 0;
  }
</style>
