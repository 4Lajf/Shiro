<script>
  export let title = ''
  export let description = ''
  /** When true, title/description stack above the controls (full-width forms). */
  export let stacked = false
</script>
<div class='setting-card bg-dark-light rounded px-20 py-10 d-flex mb-15 wm-1200 w-full {stacked ? "stacked" : ""} {$$restProps.class || ""}'>
  <div class='setting-copy'>
    <div class='font-size-16 font-weight-semi-bold'>
      {title}
    </div>
    <div class='text-muted pre-wrap'>
      {description}
    </div>
  </div>
  {#if stacked}
    <slot />
  {:else}
    <!-- Every card's control sits in one column of the same width, and fills it (owner 2026-11-09: no uneven inputs). -->
    <div class='setting-control flex-shrink-0'>
      <slot />
    </div>
  {/if}
</div>

<style>
  .setting-card {
    flex-direction: column;
    align-items: stretch;
    justify-content: space-between;
    min-width: 0;
  }
  .setting-copy {
    min-width: 0;
    overflow-wrap: anywhere;
    margin-bottom: 1rem;
  }
  .setting-control {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    width: 100%;
    min-width: 0;
  }
  @container (min-width: 560px) {
    .setting-card:not(.stacked) {
      flex-direction: row;
      align-items: center;
    }
    .setting-card:not(.stacked) > .setting-copy {
      margin-bottom: 0;
    }
    .setting-control {
      width: 28rem;
      margin-left: 3rem;
    }
  }
  /* Selects, inputs, input groups and button stacks fill the column; a switch keeps its own size at the right edge. */
  .setting-control > :global(*:not(.custom-switch)) {
    width: 100% !important;
    max-width: 100% !important;
    min-width: 0;
  }
  .setting-control > :global(div > select.form-control:only-child),
  .setting-control > :global(div > input.form-control:only-child),
  .setting-control > :global(div > .menu-main.menu-control:only-child),
  .setting-control :global(.input-group) {
    width: 100% !important;
    max-width: 100% !important;
  }
  .setting-control :global(.btn:not(.btn-square):not(.input-group .btn)) {
    width: 100%;
  }
  /* Standalone action buttons in stacked cards share the exact same width as non-stacked card buttons
     (full card width on narrow/phone, 28rem column on wide desktop). */
  .setting-card.stacked > :global(div > .btn:not(.btn-square):not(.btn-link)),
  .setting-card.stacked > :global(div > .d-contents:not(.action-container) > .btn:not(.btn-square):not(.btn-link)) {
    width: 100%;
    max-width: 100%;
  }
  @container (min-width: 560px) {
    .setting-card.stacked > :global(div > .btn:not(.btn-square):not(.btn-link)),
    .setting-card.stacked > :global(div > .d-contents:not(.action-container) > .btn:not(.btn-square):not(.btn-link)) {
      width: 28rem;
    }
  }
  /* Native Android TV: clearly elevate the active setting row so switches/sliders/inputs read unmistakably from 10 feet. */
  :global(:root.tv) .setting-card {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    transition: background-color 120ms ease;
  }
  :global(:root.tv) .setting-card:focus-within {
    background-color: var(--tv-fill-row, rgba(255, 255, 255, 0.2)) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .setting-card:focus-within .setting-copy > .font-size-16 {
    color: var(--tv-lit-text, #ffffff) !important;
  }
  :global(:root.tv) .setting-card:focus-within .setting-copy > .text-muted {
    color: rgba(255, 255, 255, 0.8) !important;
  }

  /* Android Phone: Native inset surface-1 cards with inline right-aligned switches (saving ~40px vertical space per toggle). */
  :global(:root.phone) .setting-card {
    background: var(--phone-surface-1, hsl(220, 10%, 11%)) !important;
    border: 0 !important;
    border-radius: 14px !important;
    padding: 14px 16px !important;
    margin-bottom: 10px !important;
  }
  :global(:root.phone) .setting-card .setting-copy > .font-size-16 {
    font-size: 15px !important;
    line-height: 20px !important;
    font-weight: 600 !important;
    color: hsla(0, 0%, 100%, 0.94);
  }
  :global(:root.phone) .setting-card .setting-copy > .text-muted {
    font-size: 13px !important;
    line-height: 18px !important;
    margin-top: 3px;
    color: hsla(0, 0%, 100%, 0.58) !important;
  }
  :global(:root.phone) .setting-card:not(.stacked):has(> .setting-control > .custom-switch) {
    flex-direction: row !important;
    align-items: center !important;
    gap: 14px;
  }
  :global(:root.phone) .setting-card:not(.stacked):has(> .setting-control > .custom-switch) > .setting-copy {
    flex: 1 1 auto;
    margin-bottom: 0 !important;
  }
  :global(:root.phone) .setting-card:not(.stacked):has(> .setting-control > .custom-switch) > .setting-control {
    width: auto !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .setting-control :global(.custom-switch label) {
    font-size: 0 !important;
    padding-left: 44px !important;
    min-height: 28px;
  }
</style>
