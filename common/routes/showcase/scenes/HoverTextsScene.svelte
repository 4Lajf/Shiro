<script>
  // Every hover text of the app (R339), as its code writes it (texts.generated.js, made by collectTexts.mjs). Each one with
  // its words is on a chip that opens it the app's way (hoverTip.js: pointer, click, press or Enter, R145).
  import SceneShell from '../SceneShell.svelte'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { HOVER_TEXTS } from '../texts.generated.js'

  export let state = 'words'
  let filter = ''
  const STATES = [
    { id: 'words', label: `With words (${HOVER_TEXTS.filter((h) => h.text).length})` },
    { id: 'made', label: `Made at run time (${HOVER_TEXTS.filter((h) => !h.text).length})` }
  ]
  $: baseRows = HOVER_TEXTS.filter((h) => (state === 'words' ? !!h.text : !h.text))
  $: q = filter.trim().toLowerCase()
  $: rows = q
    ? baseRows.filter((h) => (h.text || h.madeBy || '').toLowerCase().includes(q) || (h.file || '').toLowerCase().includes(q))
    : baseRows
</script>

<SceneShell title='Hover texts' hint='Every hover text in the app, with the file it is written in, as of the last run of collectTexts.mjs.' states={STATES} {state} onState={(id) => { state = id }}>
  <div class='kit-wrap h-full d-flex flex-column overflow-hidden'>
    <div class='kit-bar d-flex align-items-center justify-content-between'>
      <input type='search' class='kit-search' placeholder='Filter hover texts or files…' aria-label='Filter hover texts' bind:value={filter} />
      <span class='kit-count'>{rows.length} of {baseRows.length}</span>
    </div>
    <div class='kit-frame flex-grow-1 overflow-y-auto'>
      {#each rows as h, i (h.file + ':' + i)}
        <div class='kit-row d-flex align-items-start'>
          {#if h.text}
            <button type='button' class='kit-action-btn flex-shrink-0' use:hoverTip={h.text}>Open</button>
          {/if}
          <div class='min-w-0 flex-grow-1'>
            <div class='row-text'>{h.text ?? `From ${h.madeBy}`}</div>
            <div class='where'>{h.kind} · {h.file}</div>
          </div>
        </div>
      {/each}
    </div>
  </div>
</SceneShell>

<style>
  .kit-wrap {
    padding: 1.4rem 2rem 2rem;
    gap: 1rem;
  }
  .kit-bar {
    gap: 1rem;
    flex-shrink: 0;
  }
  .kit-search {
    width: min(32rem, 100%);
    height: 3.2rem;
    padding: 0 1.1rem;
    border-radius: 0.5rem;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.09);
    background: hsla(var(--white-color-hsl), 0.04);
    color: hsl(var(--white-color-hsl));
    font-size: 1.25rem;
    outline: none;
  }
  .kit-search:focus {
    background: hsla(var(--white-color-hsl), 0.07);
    border-color: hsla(var(--white-color-hsl), 0.2);
  }
  .kit-count {
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.5);
    font-variant-numeric: tabular-nums;
  }
  .kit-frame {
    min-height: 0;
    border-radius: 0.65rem;
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    background: hsla(var(--white-color-hsl), 0.02);
  }
  .kit-row {
    gap: 1rem;
    padding: 0.9rem 1.2rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
    font-size: 1.3rem;
    transition: background-color 0.12s ease;
  }
  .kit-row:first-child {
    border-top: 0;
  }
  .kit-row:hover {
    background: hsla(var(--white-color-hsl), 0.035);
  }
  .kit-action-btn {
    height: 2.7rem;
    padding: 0 1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.2rem;
    font-weight: 600;
    cursor: pointer;
    scale: 1 !important;
    transform: none !important;
    transition: background-color 0.12s ease, color 0.12s ease;
  }
  .kit-action-btn:hover {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .kit-action-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .row-text {
    color: hsla(var(--white-color-hsl), 0.9);
    line-height: 1.4;
  }
  .where {
    margin-top: 0.3rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 1.1rem;
    color: hsla(var(--white-color-hsl), 0.42);
  }
  .min-w-0 { min-width: 0; }
</style>
