<script>
  export let title = ''
  export let description = ''
  /** When true, title/description stack above the controls (full-width forms). */
  export let stacked = false
  /** Set false to hide an optional `below` slot without leaving empty vertical spacing. */
  export let showBelow = true
</script>
<div class='setting-card bg-dark-light rounded px-20 py-10 d-flex mb-15 wm-1200 w-full {stacked ? "stacked" : ""} {$$slots.below && showBelow && !stacked ? "has-below" : ""} {$$restProps.class || ""}'>
  {#if $$slots.below && showBelow && !stacked}
    <div class='setting-head'>
      <div class='setting-copy'>
        <div class='font-size-16 font-weight-semi-bold'>
          {title}
        </div>
        {#if description}
          <div class='text-muted pre-wrap'>
            {description}
          </div>
        {/if}
      </div>
      <div class='setting-control flex-shrink-0'>
        <slot />
      </div>
    </div>
    <div class='setting-below'>
      <slot name='below' />
    </div>
  {:else}
    <div class='setting-copy'>
      <div class='font-size-16 font-weight-semi-bold'>
        {title}
      </div>
      {#if description}
        <div class='text-muted pre-wrap'>
          {description}
        </div>
      {/if}
    </div>
    {#if stacked}
      <slot />
    {:else}
      <!-- Every card's control sits in one column of the same width, and fills it (owner 2026-11-09: no uneven inputs). -->
      <div class='setting-control flex-shrink-0'>
        <slot />
      </div>
    {/if}
  {/if}
</div>

<style>
  .setting-card {
    flex-direction: column;
    align-items: stretch;
    justify-content: space-between;
    min-width: 0;
  }
  .setting-head {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: space-between;
    min-width: 0;
    width: 100%;
  }
  .setting-below {
    margin-top: 1.1rem;
    min-width: 0;
    width: 100%;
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
  @supports not (container-type: inline-size) {
    @media (min-width: 700px) {
      .setting-card:not(.stacked):not(.has-below),
      .setting-head {
        flex-direction: row;
        align-items: center;
      }
      .setting-card:not(.stacked):not(.has-below) > .setting-copy,
      .setting-head > .setting-copy {
        margin-bottom: 0;
      }
      .setting-control {
        width: 28rem;
        margin-left: 3rem;
      }
    }
  }
  @container (min-width: 560px) {
    .setting-card:not(.stacked):not(.has-below),
    .setting-head {
      flex-direction: row;
      align-items: center;
    }
    .setting-card:not(.stacked):not(.has-below) > .setting-copy,
    .setting-head > .setting-copy {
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
  .setting-control > :global(.ui-btn:not(.ui-btn-icon)),
  .setting-control :global(.flex-column > .ui-btn:not(.ui-btn-icon)),
  .setting-control :global(div:not(.d-flex):not(.input-group) > .ui-btn:not(.ui-btn-icon)) {
    width: 100%;
  }
  /* Standalone action buttons in stacked cards share the exact same width as non-stacked card buttons
     (full card width on narrow/phone, 28rem column on wide desktop). */
  .setting-card.stacked > :global(div > .ui-btn:not(.ui-btn-icon):not(.ui-btn-ghost)),
  .setting-card.stacked > :global(div > .d-contents:not(.action-container) > .ui-btn:not(.ui-btn-icon):not(.ui-btn-ghost)) {
    width: 100%;
    max-width: 100%;
  }
  @supports not (container-type: inline-size) {
    @media (min-width: 700px) {
      .setting-card.stacked > :global(div > .ui-btn:not(.ui-btn-icon):not(.ui-btn-ghost)),
      .setting-card.stacked > :global(div > .d-contents:not(.action-container) > .ui-btn:not(.ui-btn-icon):not(.ui-btn-ghost)) {
        width: 28rem;
      }
    }
  }
  @container (min-width: 560px) {
    .setting-card.stacked > :global(div > .ui-btn:not(.ui-btn-icon):not(.ui-btn-ghost)),
    .setting-card.stacked > :global(div > .d-contents:not(.action-container) > .ui-btn:not(.ui-btn-icon):not(.ui-btn-ghost)) {
      width: 28rem;
    }
  }
  /* Native Android TV: clearly elevate the active setting row so switches/sliders/inputs read unmistakably from 10 feet. */
  :global(:root.tv) .setting-card {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    transition: background-color 120ms ease;
  }
  :global(:root.tv) .setting-card:focus-within,
  :global(:root.gamepad-nav) .setting-card:focus-within {
    background-color: var(--tv-fill-row) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .setting-card:focus-within .setting-copy > .font-size-16,
  :global(:root.gamepad-nav) .setting-card:focus-within .setting-copy > .font-size-16 {
    color: var(--tv-lit-text, hsl(var(--white-color-hsl))) !important;
  }
  :global(:root.tv) .setting-card:focus-within .setting-copy > .text-muted,
  :global(:root.gamepad-nav) .setting-card:focus-within .setting-copy > .text-muted {
    color: hsla(var(--white-color-hsl), 0.8) !important;
  }

  /* Android Phone: compact PC-styled cards with inline right-aligned switches (no dangling On/Off text). */
  :global(:root.phone) .setting-card {
    background: var(--dark-color-light) !important;
    border: 0 !important;
    border-radius: 0.4rem !important;
    padding: 11px 13px !important;
    margin-bottom: 8px !important;
  }
  :global(:root.phone) .setting-card .setting-copy > .font-size-16 {
    font-size: 14px !important;
    line-height: 19px !important;
    font-weight: 600 !important;
    color: hsla(var(--white-color-hsl), 0.94);
  }
  :global(:root.phone) .setting-card .setting-copy > .text-muted {
    font-size: 12px !important;
    line-height: 16.5px !important;
    margin-top: 2px;
    color: hsla(var(--white-color-hsl), 0.56) !important;
  }
  @supports selector(:has(*)) {
    :global(:root.phone) .setting-card:not(.stacked):has(> .setting-control > .custom-switch),
    :global(:root.phone) .setting-head:has(> .setting-control > .custom-switch) {
      flex-direction: row !important;
      align-items: center !important;
      gap: 12px;
    }
    :global(:root.phone) .setting-card:not(.stacked):has(> .setting-control > .custom-switch) > .setting-copy,
    :global(:root.phone) .setting-head:has(> .setting-control > .custom-switch) > .setting-copy {
      flex: 1 1 auto;
      margin-bottom: 0 !important;
    }
    :global(:root.phone) .setting-card:not(.stacked):has(> .setting-control > .custom-switch) > .setting-control,
    :global(:root.phone) .setting-head:has(> .setting-control > .custom-switch) > .setting-control {
      width: auto !important;
      flex-shrink: 0;
    }
    /* Only hide redundant "On"/"Off" text when :has() puts the switch inline (protects WebView 80-104 from bare unlabeled toggles). */
    :global(:root.phone) .setting-control > :global(.custom-switch > label) {
      font-size: 0 !important;
      padding-left: 36px !important;
      min-height: 36px !important;
      line-height: 36px !important;
    }
  }
  @media (max-width: 575px) {
    @supports selector(:has(*)) {
      .setting-card:not(.stacked):has(> .setting-control > .custom-switch),
      .setting-head:has(> .setting-control > .custom-switch) {
        flex-direction: row;
        align-items: center;
        gap: 12px;
      }
      .setting-card:not(.stacked):has(> .setting-control > .custom-switch) > .setting-copy,
      .setting-head:has(> .setting-control > .custom-switch) > .setting-copy {
        flex: 1 1 auto;
        margin-bottom: 0;
      }
      .setting-card:not(.stacked):has(> .setting-control > .custom-switch) > .setting-control,
      .setting-head:has(> .setting-control > .custom-switch) > .setting-control {
        width: auto;
        flex-shrink: 0;
      }
      .setting-control > :global(.custom-switch > label) {
        font-size: 0 !important;
        padding-left: 38px !important;
        min-height: 36px;
        line-height: 36px;
      }
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .setting-card {
      padding: 8px 12px !important;
      margin-bottom: 6px !important;
    }
    :global(:root.phone) .setting-card .setting-copy {
      margin-bottom: 6px;
    }
    :global(:root.phone) .setting-card .setting-copy > .font-size-16 {
      font-size: 13.5px !important;
      line-height: 18px !important;
    }
    :global(:root.phone) .setting-card .setting-copy > .text-muted {
      font-size: 11.5px !important;
      line-height: 15px !important;
      margin-top: 1px;
    }
    :global(:root.phone) .setting-below {
      margin-top: 8px;
    }
    @container (min-width: 440px) {
      :global(:root.phone) .setting-card:not(.stacked):not(.has-below),
      :global(:root.phone) .setting-head {
        flex-direction: row;
        align-items: center;
      }
      :global(:root.phone) .setting-card:not(.stacked):not(.has-below) > .setting-copy,
      :global(:root.phone) .setting-head > .setting-copy {
        margin-bottom: 0;
      }
      :global(:root.phone) .setting-control {
        width: 210px;
        margin-left: 16px;
      }
    }
  }
</style>
