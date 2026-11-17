<script>
  // Every pop-up message of the app (R339), as its code writes it (texts.generated.js, made by collectTexts.mjs): each one
  // shown by the app's own pop-up when its button is pressed. Words made at run time show their `${...}` parts.
  import { toast } from 'svelte-sonner'
  import SceneShell from '../SceneShell.svelte'
  import { POPUPS } from '../texts.generated.js'

  export let state = 'all'
  const KINDS = ['error', 'warning', 'success', 'message', 'info']
  const STATES = [{ id: 'all', label: `All (${POPUPS.length})` }, ...KINDS.filter((k) => POPUPS.some((p) => p.kind === k)).map((k) => ({ id: k, label: `${k} (${POPUPS.filter((p) => p.kind === k).length})` }))]
  $: rows = state === 'all' ? POPUPS : POPUPS.filter((p) => p.kind === state)
  /** @param {typeof POPUPS[number]} p */
  const show = (p) => toast[p.kind](p.title ?? `(made at run time: ${p.file})`, p.description ? { description: p.description } : {})
</script>

<SceneShell title='Pop-up messages' hint='Every toast call in the app, with the file it is written in, as of the last run of collectTexts.mjs. Show opens it as the app does.' states={STATES} {state} onState={(id) => { state = id }}>
  <div class='h-full overflow-y-auto px-15 pb-20'>
    {#each rows as p, i (p.file + ':' + i)}
      <div class='kit-row d-flex align-items-start'>
        <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0 mr-10 flex-shrink-0' on:click={() => show(p)}>Show</button>
        <span class='kind kind-{p.kind} mr-10 flex-shrink-0'>{p.kind}</span>
        <div class='min-w-0'>
          <div class='font-weight-semi-bold'>{p.title ?? 'Words made at run time'}</div>
          {#if p.description}<div class='text-muted'>{p.description}</div>{/if}
          <div class='where'>{p.file}</div>
        </div>
      </div>
    {/each}
  </div>
</SceneShell>

<style>
  .kit-row { padding: 0.7rem 0; border-top: 0.1rem solid hsla(0, 0%, 100%, 0.06); font-size: 1.3rem; }
  .kind { font-size: 1.1rem; width: 6rem; text-transform: uppercase; opacity: 0.7; }
  .where { font-family: monospace; font-size: 1.1rem; color: hsla(0, 0%, 100%, 0.45); }
  .min-w-0 { min-width: 0; }
</style>
