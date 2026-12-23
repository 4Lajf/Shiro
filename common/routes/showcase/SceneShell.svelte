<script>
  import { status } from '@/modules/networking.js'
  import { phoneLayout } from '@/modules/layout.js'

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
  {#if !$phoneLayout || states.length}
  <div class='scene-toolbar flex-shrink-0 d-flex align-items-center flex-wrap status-transition' class:pt-28px={!$phoneLayout && !$status.match(/offline/i)} class:pt-15={!$phoneLayout && $status.match(/offline/i)}>
    {#if !$phoneLayout}
      <div class='scene-head mr-auto min-w-0'>
        <div class='scene-title font-weight-bold'>{title}</div>
        {#if hint}
          <div class='scene-hint'>{hint}</div>
        {/if}
      </div>
    {/if}
    {#if states.length}
      <div class='ui-seg state-row' role='group' aria-label='Scene state'>
        {#each states as s (s.id)}
          <button
            type='button'
            class='ui-seg-btn state-chip'
            class:active={state === s.id}
            aria-pressed={state === s.id}
            on:click={() => onState(s.id)}
          >{s.label}</button>
        {/each}
      </div>
    {/if}
  </div>
  {/if}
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
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
    background: var(--dark-color);
  }
  .scene-head {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .scene-title {
    font-size: 1.75rem;
    color: hsl(var(--white-color-hsl));
    line-height: 1.2;
    letter-spacing: -0.01em;
  }
  .scene-hint {
    font-size: 1.22rem;
    line-height: 1.35;
    color: var(--ink-muted);
  }
  .state-row {
    flex-wrap: wrap;
    gap: 0.4rem;
    --ui-seg-height: 2.8rem;
  }
  .state-chip {
    padding: 0 0.95rem;
    font-size: 1.2rem;
  }
  .min-h-0 {
    min-height: 0;
  }
  .min-w-0 {
    min-width: 0;
  }
  :global(:root.phone:not(.tv)) .scene-toolbar {
    padding: 8px 12px;
    gap: 8px;
    border-bottom: 1px solid hsla(var(--white-color-hsl), 0.06);
  }
  :global(:root.phone:not(.tv)) .state-row {
    width: 100%;
    flex-wrap: nowrap !important;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    padding: 3px;
    gap: 4px;
    background: var(--dark-color-light);
    --ui-seg-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone:not(.tv)) .state-row::-webkit-scrollbar {
    display: none;
  }
  :global(:root.phone:not(.tv)) .state-chip {
    flex-shrink: 0;
    padding: 0 10px;
    font-size: 12.5px;
  }
  :global(:root.phone:not(.tv):not(.gamepad-nav)) .state-chip:focus {
    outline: none !important;
    box-shadow: none !important;
  }
</style>
