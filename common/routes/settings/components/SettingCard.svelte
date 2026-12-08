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
  .setting-control :global(.input-group) {
    width: 100% !important;
    max-width: 100% !important;
  }
  .setting-control :global(.btn:not(.btn-square):not(.input-group .btn)) {
    width: 100%;
  }

  /* Android Phone: Native inset surface-1 cards with inline right-aligned switches (saving ~40px vertical space per toggle). */
  :global(:root.phone) .setting-card {
    background: var(--dark-color-light) !important;
    border: 1px solid hsla(0, 0%, 100%, 0.06) !important;
    border-radius: 6px !important;
    padding: 12px 14px !important;
    margin-bottom: 8px !important;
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
