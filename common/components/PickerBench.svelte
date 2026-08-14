<!--
  Debug-only control bar for the release-picker bench.

  Sits above the torrent modal so a case can be switched without closing it — the whole
  point is to flick through twenty windows in a row and see which pick changes. Renders
  nothing unless the setting is on.
-->
<script>
  import { BENCH_CASES, bench, benchCategories, showCase, stepCase, closeBench } from '@/modules/debug/pickerBench.js'
  import { settings } from '@/modules/settings.js'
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
  <div class='picker-bench d-flex flex-column bg-very-dark px-15 py-10'>
    <div class='d-flex align-items-center' style='gap: 10px'>
      <span class='bench-tag px-8 py-2 rounded'>BENCH</span>
      <span class='text-white-50 font-size-12' style='font-variant-numeric: tabular-nums'>
        {String($bench.index + 1).padStart(2, '0')} / {BENCH_CASES.length}
      </span>

      <select class='form-control bg-dark mw-160 w-160 text-truncate font-size-12' bind:value={filter}>
        {#each categories as c}<option value={c}>{c}</option>{/each}
      </select>

      <button class='btn btn-square bg-dark' title='Previous (Alt+←)' on:click={() => step(-1)}>◀</button>
      <button class='btn btn-square bg-dark' title='Next (Alt+→)' on:click={() => step(1)}>▶</button>

      <select
        class='form-control bg-dark flex-grow-1 text-truncate font-size-12'
        value={$bench.index}
        on:change={(e) => showCase(Number(e.currentTarget.value))}>
        {#each visible as c}
          <option value={c.i}>{String(c.i + 1).padStart(2, '0')} · {c.category} · {c.label}</option>
        {/each}
      </select>

      {#if $bench.loading}<span class='text-white-50 font-size-12'>loading…</span>{/if}
      <button class='btn btn-square bg-dark' title='Close bench' on:click={closeBench}>✕</button>
    </div>

    {#if current}
      <div class='d-flex font-size-12 mt-8' style='gap: 8px'>
        <span class='text-white-50 flex-shrink-0'>AniList {current.id} — expect:</span>
        <span class='text-white-70'>{current.expect}</span>
      </div>
    {/if}
    {#if $bench.error}
      <div class='font-size-12 mt-4 bench-error'>{$bench.error}</div>
    {/if}
  </div>
{/if}

<style>
  .picker-bench {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    /* Above the torrent modal (z 100) so a case can be switched with the modal still up. */
    z-index: 120;
    border-top: 2px solid var(--accent-color, #e5204c);
    box-shadow: 0 -8px 24px rgb(0 0 0 / 45%);
  }
  .bench-tag {
    background: var(--accent-color, #e5204c);
    color: #fff;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    flex-shrink: 0;
  }
  .bench-error {
    color: #ff8a8a;
  }
  .btn-square {
    width: 32px;
    min-width: 32px;
    height: 32px;
    line-height: 1;
    padding: 0;
    flex-shrink: 0;
  }
  .text-white-70 {
    color: rgb(255 255 255 / 70%);
  }
</style>
