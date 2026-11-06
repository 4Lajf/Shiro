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
  <div class='scene-toolbar flex-shrink-0 d-flex align-items-center flex-wrap px-15 pb-10 status-transition' class:pt-28px={!$status.match(/offline/i)} class:pt-15={$status.match(/offline/i)}>
    <div class='mr-auto min-w-0'>
      <div class='font-weight-bold font-size-16'>{title}</div>
      {#if hint}
        <div class='text-muted font-size-12'>{hint}</div>
      {/if}
    </div>
    {#if states.length}
      <div class='state-row d-flex flex-wrap' role='group' aria-label='Scene state'>
        {#each states as s (s.id)}
          <button
            type='button'
            class='state-chip'
            class:active={state === s.id}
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
    gap: 0.8rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
    background: rgba(0, 0, 0, 0.2);
  }
  .state-row {
    gap: 0.45rem;
  }
  .state-chip {
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.04);
    color: inherit;
    border-radius: 999px;
    padding: 0.3rem 0.9rem;
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
  }
  .state-chip.active {
    background: rgba(61, 180, 242, 0.2);
    border-color: rgba(61, 180, 242, 0.45);
    color: var(--primary-color-light, #3db4f2);
  }
  .min-h-0 {
    min-height: 0;
  }
  .min-w-0 {
    min-width: 0;
  }
</style>
