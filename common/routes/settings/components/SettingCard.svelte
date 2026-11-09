<script>
  export let title = ''
  export let description = ''
  /** When true, title/description stack above the controls (full-width forms). */
  export let stacked = false
</script>
<div class='bg-dark-light rounded px-20 py-10 d-flex mb-15 wm-1200 w-full {stacked ? "flex-column align-items-stretch" : "flex-column flex-md-row align-items-md-center justify-content-between"} {$$restProps.class || ""}'>
  <div class='{stacked ? "mb-10" : "mb-10 mb-md-0 min-w-0"}'>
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
  .setting-control {
    display: flex;
    justify-content: flex-end;
    align-items: center;
    width: 100%;
  }
  @media (min-width: 769px) {
    .setting-control {
      width: 28rem;
      margin-left: 3rem;
    }
  }
  /* Selects, inputs, input groups and button stacks fill the column; a switch keeps its own size at the right edge. */
  .setting-control > :global(*:not(.custom-switch)) {
    width: 100% !important;
    max-width: 100% !important;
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
</style>
