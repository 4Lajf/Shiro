<script>
  import { barWidths } from '@/modules/library/episodeMath.js'

  export let watched = 0
  export let onDisk = 0
  export let aired = 0
  export let total = 0

  $: widths = barWidths({ watched, onDisk, aired, total })
  $: airedPct = widths.aired * 100
  $: diskPct = widths.onDisk * 100
  $: watchedPct = widths.watched * 100
  $: overflowStartPct = Math.min(airedPct, diskPct)
  $: overflowWidthPct = widths.overflowDisk ? Math.max(0, diskPct - airedPct) : 0
  $: legend = `Watched ${watched} · On Disk ${onDisk}${widths.overflowDisk ? ' (ahead of aired)' : ''} · Aired ${aired} / ${total}`
</script>

<div class='episode-bar w-full' title={legend}>
  <div class='bar-track position-relative w-full overflow-hidden rounded'>
    <div class='bar-fill bar-aired position-absolute top-0 left-0 h-full' style='width: {airedPct}%'></div>
    <div class='bar-fill bar-disk position-absolute top-0 left-0 h-full' style='width: {overflowStartPct}%'></div>
    {#if overflowWidthPct > 0}
      <div class='bar-fill bar-disk-overflow position-absolute top-0 h-full' style='left: {overflowStartPct}%; width: {overflowWidthPct}%'></div>
    {/if}
    <div class='bar-fill bar-watched position-absolute top-0 left-0 h-full' style='width: {watchedPct}%'></div>
  </div>
  <div class='bar-counts d-flex align-items-center text-muted font-weight-medium'>
    <span class='count-watched'>{watched}</span>
    <span class='count-sep'>·</span>
    <span class='count-disk'>{onDisk}</span>
    <span class='count-sep'>·</span>
    <span class='count-aired'>{aired}</span>
    <span class='count-total'>/ {total}</span>
  </div>
</div>

<style>
  .bar-track {
    height: 0.6rem;
    background: rgba(255, 255, 255, 0.08);
  }
  .bar-fill {
    transition: width 0.2s ease;
  }
  .bar-aired {
    background: rgba(255, 255, 255, 0.16);
  }
  .bar-disk {
    background: color-mix(in srgb, #e6b422 78%, transparent);
  }
  .bar-disk-overflow {
    background: repeating-linear-gradient(
      45deg,
      color-mix(in srgb, var(--warning-color, #f0ad4e) 85%, transparent) 0,
      color-mix(in srgb, var(--warning-color, #f0ad4e) 85%, transparent) 0.3rem,
      color-mix(in srgb, var(--warning-color, #f0ad4e) 55%, transparent) 0.3rem,
      color-mix(in srgb, var(--warning-color, #f0ad4e) 55%, transparent) 0.6rem
    );
  }
  .bar-watched {
    background: color-mix(in srgb, var(--current-color, #3db4f2) 92%, white);
  }
  .bar-counts {
    margin-top: 0.3rem;
    font-size: 1.1rem;
    line-height: 1.2;
    gap: 0.3rem;
  }
  .count-sep {
    opacity: 0.55;
  }
  .count-total {
    margin-left: auto;
  }
</style>
