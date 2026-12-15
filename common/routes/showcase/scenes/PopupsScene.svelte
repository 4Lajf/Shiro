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
      <input type='search' class='kit-search' placeholder='Filter messages or files…' aria-label='Filter pop-up messages' bind:value={filter} />
      <span class='kit-count'>{rows.length} of {baseRows.length}</span>
    </div>
    <div class='kit-frame flex-grow-1 overflow-y-auto'>
      {#each rows as p, i (p.file + ':' + i)}
        <div class='kit-row d-flex align-items-start'>
          <button type='button' class='kit-action-btn flex-shrink-0' on:click={() => show(p)}>Show</button>
          <span class='kind kind-{p.kind} flex-shrink-0'>{p.kind}</span>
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
  .kind {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 6.4rem;
    height: 2.3rem;
    margin-top: 0.2rem;
    padding: 0 0.65rem;
    border-radius: 0.4rem;
    font-size: 1.05rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .kind-error {
    background: hsla(var(--danger-fill-hsl), 0.22);
    color: var(--danger-ink);
  }
  .kind-warning {
    background: hsla(var(--warning-color-hsl), 0.2);
    color: var(--warning-color);
  }
  .kind-success {
    background: hsla(var(--completed-hsl), 0.2);
    color: var(--completed-color);
  }
  .kind-info {
    background: hsla(var(--white-color-hsl), 0.12);
    background: color-mix(in srgb, var(--current-color) 16%, transparent);
    color: var(--current-color);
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
    color: hsla(var(--white-color-hsl), 0.42);
  }
  .min-w-0 { min-width: 0; }
</style>
