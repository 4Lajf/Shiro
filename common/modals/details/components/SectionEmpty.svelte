<script>
  /**
   * Quiet, consistent empty-state frame for anime details sections (Synopsis, Trailers & Videos,
   * Openings & Endings, Following Activity, Characters & Staff, Relations, Recommendations).
   * Uses a recessed translucent well and subtle dashed hairline built on Shiro's Dark/AMOLED tokens
   * so empty slots stay calm and distinct from interactive content rows.
   */
  export let icon = null
  export let title = ''
  export let subtitle = ''
  export let compact = false
  export let fill = false
  export let busy = false
  /** The section could not be loaded: what its "Try again" button does. @type {(() => void) | null} */
  export let onRetry = null

  $: iconSize = fill ? '1.8rem' : (compact ? '1.45rem' : '1.55rem')
  $: iconStroke = fill ? 1.65 : 1.75
</script>

<div class='section-empty' class:compact class:fill aria-busy={busy || undefined}>
  <div class='empty-inner'>
    {#if icon}
      <span class='empty-icon d-inline-flex align-items-center justify-content-center flex-shrink-0' aria-hidden='true'>
        <svelte:component this={icon} size={iconSize} strokeWidth={iconStroke} />
      </span>
    {/if}
    <div class='empty-copy mw-0'>
      {#if title}
        <div class='empty-title'>{title}</div>
      {/if}
      {#if subtitle}
        <div class='empty-sub'>{subtitle}</div>
      {/if}
    </div>
    {#if onRetry}
      <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm flex-shrink-0' on:click={onRetry}>Try again</button>
    {/if}
  </div>
</div>

<style>
  .section-empty {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    min-width: 0;
    min-height: 5.4rem;
    padding: 1.25rem 1.6rem;
    border: var(--base-border-width, 1px) dashed hsla(var(--white-color-hsl), 0.09);
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--dark-color-light-hsl), 0.42);
    box-sizing: border-box;
  }
  .section-empty.compact {
    min-height: 4.4rem;
    padding: 0.9rem 1.25rem;
  }
  .section-empty.fill {
    height: 100%;
    min-height: 0;
    padding: 2rem 2.4rem;
  }
  .empty-inner {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.85rem;
    max-width: 100%;
    min-width: 0;
    text-align: left;
  }
  .section-empty.compact .empty-inner {
    gap: 0.75rem;
  }
  .section-empty.fill .empty-inner {
    gap: 0.95rem;
  }
  .empty-icon {
    color: hsla(var(--white-color-hsl), 0.36);
  }
  .empty-copy {
    flex: 0 1 auto;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .empty-title {
    font-size: 1.35rem;
    font-weight: 500;
    line-height: 1.35;
    color: hsla(var(--white-color-hsl), 0.56);
    text-wrap: balance;
  }
  .empty-sub {
    font-size: 1.2rem;
    font-weight: 400;
    line-height: 1.35;
    color: var(--ink-muted);
    text-wrap: pretty;
  }
  .section-empty.compact .empty-title {
    font-size: 1.3rem;
  }
  .section-empty.compact .empty-sub {
    font-size: 1.15rem;
  }
  .section-empty.fill .empty-title {
    font-size: 1.4rem;
    color: hsla(var(--white-color-hsl), 0.58);
  }
  .section-empty[aria-busy='true'] .empty-inner {
    animation: section-empty-pulse 1.6s ease-in-out infinite;
  }
  @keyframes section-empty-pulse {
    0%, 100% {
      opacity: 0.92;
    }
    50% {
      opacity: 0.45;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .section-empty[aria-busy='true'] .empty-inner {
      animation: none;
    }
  }
  :global(:root.tv) .empty-title {
    font-size: 1.5rem;
  }
  :global(:root.tv) .empty-sub {
    font-size: 1.35rem;
  }
  :global(:root.phone) .section-empty {
    min-height: 44px;
    padding: 10px 14px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .empty-inner {
    gap: 8px;
  }
  :global(:root.phone) .empty-title {
    font-size: 13px;
    line-height: 17px;
  }
  :global(:root.phone) .empty-sub {
    font-size: 11.5px;
    line-height: 15px;
  }
</style>
