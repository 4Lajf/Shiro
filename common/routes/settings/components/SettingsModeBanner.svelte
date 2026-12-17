<script>
  import { click } from '@/modules/lib/click.js'
  import { SlidersHorizontal, ChevronRight, ArrowLeft } from 'lucide-svelte'

  /** @type {'simple' | 'advanced'} */
  export let mode = 'simple'
  export let settings
  export let onOpenAdvanced = () => {}
  export let onOpenSimple = () => {}
  let className = ''
  export { className as class }
</script>

{#if mode === 'simple'}
  <div class='mode-banner bg-dark-light rounded px-20 py-15 mb-20 wm-1200 w-full {className}'>
    <div class='mode-banner-copy'>
      <div class='font-size-16 font-weight-semi-bold'>Looking for advanced settings?</div>
    </div>
    <div class='mode-banner-actions'>
      <button
        type='button'
        class='ui-btn ui-btn-primary mode-banner-btn'
        use:click={onOpenAdvanced}
      >
        <SlidersHorizontal size='1.6rem' />
        <span>Open advanced settings</span>
        <ChevronRight size='1.6rem' />
      </button>
    </div>
  </div>
{:else}
  <div class='mode-banner mode-banner-advanced bg-dark-light rounded px-20 py-15 mb-20 wm-1200 w-full'>
    <div class='mode-banner-copy'>
      <div class='font-size-16 font-weight-semi-bold'>Advanced settings</div>
    </div>
    <div class='mode-banner-actions mode-banner-actions-advanced'>
      <div class='custom-switch fit-content mode-default-switch'>
        <input
          type='checkbox'
          id='advanced-settings-default'
          bind:checked={settings.advancedSettingsDefault}
        />
        <label for='advanced-settings-default'>Make advanced settings view the default</label>
      </div>
      <button
        type='button'
        class='ui-btn ui-btn-quiet mode-banner-btn'
        use:click={onOpenSimple}
      >
        <ArrowLeft size='1.6rem' />
        <span>Back to standard settings</span>
      </button>
    </div>
  </div>
{/if}

<style>
  .mode-banner {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: space-between;
    gap: 1.2rem;
    min-width: 0;
  }
  .mode-banner-copy {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .mode-banner-actions {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.9rem;
    flex-shrink: 0;
  }
  .mode-banner-btn {
    --ui-btn-gap: 0.6rem;
    --ui-btn-px: 1.4rem;
  }
  .mode-default-switch {
    display: flex;
    align-items: center;
  }
  .mode-default-switch :global(label) {
    font-size: 1.35rem;
    line-height: 1.8rem;
    color: var(--dm-base-text-color);
    margin-bottom: 0;
  }

  @supports not (container-type: inline-size) {
    @media (min-width: 820px) {
      .mode-banner:not(.mode-banner-advanced) {
        flex-direction: row;
        align-items: center;
        gap: 2.4rem;
      }
      .mode-banner-actions:not(.mode-banner-actions-advanced) {
        flex-direction: row;
        align-items: center;
      }
      .mode-banner-actions-advanced {
        flex-direction: row;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 1.2rem;
      }
    }
    @media (min-width: 1080px) {
      .mode-banner-advanced {
        flex-direction: row;
        align-items: center;
        gap: 2.4rem;
      }
      .mode-banner-actions-advanced {
        justify-content: flex-end;
        gap: 1.6rem;
      }
    }
  }
  @container (min-width: 680px) {
    .mode-banner:not(.mode-banner-advanced) {
      flex-direction: row;
      align-items: center;
      gap: 2.4rem;
    }
    .mode-banner-actions:not(.mode-banner-actions-advanced) {
      flex-direction: row;
      align-items: center;
    }
    .mode-banner-actions-advanced {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 1.2rem;
    }
  }
  @container (min-width: 960px) {
    .mode-banner-advanced {
      flex-direction: row;
      align-items: center;
      gap: 2.4rem;
    }
    .mode-banner-actions-advanced {
      justify-content: flex-end;
      gap: 1.6rem;
    }
  }

  :global(:root.tv) .mode-banner {
    border-radius: var(--base-border-radius, 0.4rem) !important;
    transition: background-color 120ms ease;
  }
  :global(:root.tv) .mode-banner:focus-within,
  :global(:root.gamepad-nav) .mode-banner:focus-within {
    background-color: var(--tv-fill-row) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.phone) .mode-banner {
    padding: 12px 14px !important;
    margin-bottom: 12px !important;
    border-radius: 0.4rem !important;
  }
  :global(:root.phone) .mode-banner-copy > .font-size-16 {
    font-size: 14px !important;
    line-height: 19px !important;
    font-weight: 600 !important;
  }
  :global(:root.phone) .mode-banner-copy > .text-muted {
    font-size: 12px !important;
    line-height: 16.5px !important;
    margin-top: 2px;
  }
  :global(:root.phone) .mode-default-switch :global(label) {
    font-size: 13px !important;
    line-height: 20px !important;
    padding-left: 44px !important;
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .mode-banner {
      flex-direction: row !important;
      flex-wrap: wrap;
      align-items: center !important;
      justify-content: space-between;
      gap: 6px 12px !important;
      padding: 6px 10px !important;
      margin-bottom: 8px !important;
    }
    :global(:root.phone) .mode-banner-copy > .font-size-16 {
      font-size: 13px !important;
      line-height: 17px !important;
    }
    :global(:root.phone) .mode-banner-actions {
      flex-direction: row !important;
      flex-wrap: wrap;
      align-items: center !important;
      gap: 6px 10px !important;
    }
    :global(:root.phone) .mode-banner-btn {
      min-height: 36px !important;
      height: 36px !important;
      padding: 0 10px !important;
      font-size: 12.5px !important;
    }
    :global(:root.phone) .mode-default-switch :global(label) {
      font-size: 12.5px !important;
      line-height: 18px !important;
      padding-left: 42px !important;
    }
  }
</style>
