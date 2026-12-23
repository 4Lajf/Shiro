<script>
  // Every pop-up message of the app (R339), as its code writes it (texts.generated.js, made by collectTexts.mjs): each one
  // shown by the app's own pop-up when its button is pressed. Words made at run time show their `${...}` parts.
  import { toast } from 'svelte-sonner'
  import SceneShell from '../SceneShell.svelte'
  import { POPUPS } from '../texts.generated.js'

  export let state = 'all'
  let filter = ''
  const KINDS = ['error', 'warning', 'success', 'message', 'info']
  const STATES = [{ id: 'all', label: `All (${POPUPS.length})` }, ...KINDS.filter((k) => POPUPS.some((p) => p.kind === k)).map((k) => ({ id: k, label: `${k} (${POPUPS.filter((p) => p.kind === k).length})` }))]
  $: baseRows = state === 'all' ? POPUPS : POPUPS.filter((p) => p.kind === state)
  $: q = filter.trim().toLowerCase()
  $: rows = q
    ? baseRows.filter((p) => (p.title || '').toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q) || (p.file || '').toLowerCase().includes(q))
    : baseRows
  /** @param {typeof POPUPS[number]} p */
  const show = (p) => toast[p.kind](p.title ?? `(made at run time: ${p.file})`, p.description ? { description: p.description } : {})
</script>

<SceneShell title='Pop-up messages' hint='Every toast call in the app, with the file it is written in, as of the last run of collectTexts.mjs. Show opens it as the app does.' states={STATES} {state} onState={(id) => { state = id }}>
  <div class='kit-wrap h-full d-flex flex-column overflow-hidden'>
    <div class='kit-bar d-flex align-items-center justify-content-between'>
      <input type='search' class='ui-input kit-search' placeholder='Filter messages or files…' aria-label='Filter pop-up messages' bind:value={filter} />
      <span class='kit-count'>{rows.length} of {baseRows.length}</span>
    </div>
    <div class='kit-frame flex-grow-1 overflow-y-auto'>
      {#each rows as p, i (p.file + ':' + i)}
        <div class='kit-row d-flex align-items-start'>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm flex-shrink-0' on:click={() => show(p)}>Show</button>
          <span class='ui-chip kind kind-{p.kind} flex-shrink-0' class:ui-chip-tinted={p.kind !== 'message'}>{p.kind}</span>
          <div class='min-w-0 flex-grow-1'>
            <div class='row-title'>{p.title ?? 'Words made at run time'}</div>
            {#if p.description}<div class='row-desc'>{p.description}</div>{/if}
            <div class='where'>{p.file}</div>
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
    --ui-input-height: 3.2rem;
    font-size: 1.25rem;
  }
  .kit-count {
    font-size: 1.2rem;
    color: var(--ink-muted);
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
  @media (hover: hover) {
    .kit-row:hover {
      background: hsla(var(--white-color-hsl), 0.035);
    }
  }
  .kind {
    min-width: 6.4rem;
    height: 2.3rem;
    margin-top: 0.2rem;
    padding: 0 0.65rem;
    font-size: 1.05rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .kind-error {
    --chip-hue: var(--danger-fill);
  }
  .kind-warning {
    --chip-hue: var(--warning-color);
  }
  .kind-success {
    --chip-hue: var(--completed-color);
  }
  .kind-info {
    --chip-hue: var(--current-color);
  }
  .row-title {
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
    line-height: 1.35;
  }
  .row-desc {
    margin-top: 0.2rem;
    color: hsla(var(--white-color-hsl), 0.66);
    line-height: 1.4;
  }
  .where {
    margin-top: 0.3rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 1.1rem;
    color: var(--ink-muted);
  }
  .min-w-0 { min-width: 0; }
</style>
