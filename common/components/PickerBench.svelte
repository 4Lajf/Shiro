<!--
  Debug-only control bar for the release-picker bench.

  Sits above the torrent modal so a case can be switched without closing it — the whole
  point is to flick through twenty windows in a row and see which pick changes. Renders
  nothing unless the setting is on.
-->
<script>
  import { BENCH_CASES, bench, benchCategories, showCase, stepCase, closeBench } from '@/modules/debug/pickerBench.js'
  import { settings } from '@/modules/settings.js'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { ChevronLeft, ChevronRight, X } from 'lucide-svelte'
  import { onMount, onDestroy } from 'svelte'

  let filter = 'All'

  // Turning the setting off while the bench is up takes the modal down with the bar,
  // otherwise the picker is left open with no way to switch or close it.
  $: if (!$settings.debugPickerBench && $bench.open) closeBench()

  $: categories = ['All', ...benchCategories()]
  $: visible = BENCH_CASES.map((c, i) => ({ ...c, i })).filter((c) => filter === 'All' || c.category === filter)
  $: current = BENCH_CASES[$bench.index]

  /** Step within the current filter, so a category can be walked end to end. */
  function step (direction) {
    if (filter === 'All') return stepCase(direction)
    const order = visible.map((c) => c.i)
    if (!order.length) return
    const at = order.indexOf($bench.index)
    const next = at === -1
      ? (direction > 0 ? order[0] : order[order.length - 1])
      : order[((at + direction) % order.length + order.length) % order.length]
    return showCase(next)
  }

  function onKey (e) {
    if (!$bench.open || !e.altKey) return
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1) }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1) }
  }

  onMount(() => window.addEventListener('keydown', onKey, true))
  onDestroy(() => window.removeEventListener('keydown', onKey, true))
</script>

{#if $bench.open && $settings.debugPickerBench}
  <div class='picker-bench d-flex flex-column'>
    <div class='bench-row d-flex align-items-center'>
      <span class='bench-tag'>BENCH</span>
      <span class='bench-counter'>
        {String($bench.index + 1).padStart(2, '0')} / {BENCH_CASES.length}
      </span>

      <SelectMenu
        variant='control'
        class='bench-select bench-filter'
        label='Filter category'
        options={categories.map((c) => ({ value: c, label: c }))}
        bind:value={filter}
      />

      <div class='bench-steppers d-flex align-items-center'>
        <button type='button' class='bench-icon-btn' title='Previous (Alt+←)' aria-label='Previous case' on:click={() => step(-1)}>
          <ChevronLeft size='1.5rem' />
        </button>
        <button type='button' class='bench-icon-btn' title='Next (Alt+→)' aria-label='Next case' on:click={() => step(1)}>
          <ChevronRight size='1.5rem' />
        </button>
      </div>

      <SelectMenu
        variant='control'
        class='bench-select flex-grow-1'
        label='Bench case'
        options={visible.map((c) => ({ value: c.i, label: `${String(c.i + 1).padStart(2, '0')} · ${c.category} · ${c.label}` }))}
        value={$bench.index}
        on:change={(e) => showCase(Number(e.detail))}
      />

      {#if $bench.loading}<span class='bench-loading'>loading…</span>{/if}
      <button type='button' class='bench-icon-btn bench-close' title='Close bench' aria-label='Close bench' on:click={closeBench}>
        <X size='1.5rem' />
      </button>
    </div>

    {#if current}
      <div class='bench-expect d-flex align-items-baseline'>
        <span class='bench-expect-id flex-shrink-0'>AniList {current.id}</span>
        <span class='bench-expect-sep' aria-hidden='true'>·</span>
        <span class='bench-expect-text'>{current.expect}</span>
      </div>
    {/if}
    {#if $bench.error}
      <div class='bench-error'>{$bench.error}</div>
    {/if}
  </div>
{/if}

<style>
  .picker-bench {
    position: fixed;
    left: 1.4rem;
    right: 1.4rem;
    bottom: 1.2rem;
    /* Above the torrent modal (z 100) so a case can be switched with the modal still up. */
    z-index: 120;
    padding: 1rem 1.3rem;
    gap: 0.6rem;
    border-radius: 0.75rem;
    background: var(--dark-color-light, #202327);
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 1.2rem 3.4rem rgba(0, 0, 0, 0.58);
  }
  .bench-row {
    gap: 0.8rem;
  }
  .bench-tag {
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.65rem;
    border-radius: 0.4rem;
    background: rgba(255, 255, 255, 0.1);
    border: 0.1rem solid rgba(255, 255, 255, 0.14);
    color: #fff;
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: 0.07em;
    flex-shrink: 0;
  }
  .bench-counter {
    font-size: 1.2rem;
    font-weight: 600;
    color: rgba(232, 232, 234, 0.6);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .bench-row :global(.bench-select) {
    height: 3.1rem;
    padding: 0 1rem;
    border-radius: 0.5rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    background: var(--dark-color, #17191c);
    color: rgba(232, 232, 234, 0.92);
    font-size: 1.25rem;
    outline: none;
    min-width: 0;
    box-shadow: none;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }
  .bench-row :global(.bench-select:hover),
  .bench-row :global(.bench-select.open),
  .bench-row :global(.bench-select:focus-visible) {
    border-color: rgba(255, 255, 255, 0.2);
    color: #fff;
    box-shadow: none;
  }
  .bench-row :global(.bench-filter) {
    width: 15rem;
    flex-shrink: 0;
  }
  .bench-steppers {
    gap: 0.35rem;
    flex-shrink: 0;
  }
  .bench-icon-btn {
    width: 3.1rem;
    height: 3.1rem;
    padding: 0;
    border-radius: 0.5rem;
    border: 0.1rem solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.05);
    color: rgba(232, 232, 234, 0.84);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
  }
  .bench-icon-btn:hover {
    background: rgba(255, 255, 255, 0.12);
    border-color: rgba(255, 255, 255, 0.18);
    color: #fff;
  }
  .bench-icon-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .bench-loading {
    font-size: 1.2rem;
    color: rgba(232, 232, 234, 0.56);
    flex-shrink: 0;
  }
  .bench-expect {
    gap: 0.6rem;
    font-size: 1.2rem;
    line-height: 1.35;
  }
  .bench-expect-id {
    font-weight: 600;
    color: rgba(232, 232, 234, 0.56);
    font-variant-numeric: tabular-nums;
  }
  .bench-expect-sep {
    color: rgba(232, 232, 234, 0.25);
  }
  .bench-expect-text {
    color: rgba(232, 232, 234, 0.82);
  }
  .bench-error {
    font-size: 1.2rem;
    color: hsl(352, 90%, 76%);
  }
</style>
