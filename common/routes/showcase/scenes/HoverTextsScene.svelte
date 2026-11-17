<script>
  // Every hover text of the app (R339), as its code writes it (texts.generated.js, made by collectTexts.mjs). Each one with
  // its words is on a chip that opens it the app's way (hoverTip.js: pointer, click, press or Enter, R145).
  import SceneShell from '../SceneShell.svelte'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { HOVER_TEXTS } from '../texts.generated.js'

  export let state = 'words'
  const STATES = [
    { id: 'words', label: `With words (${HOVER_TEXTS.filter((h) => h.text).length})` },
    { id: 'made', label: `Made at run time (${HOVER_TEXTS.filter((h) => !h.text).length})` }
  ]
  $: rows = HOVER_TEXTS.filter((h) => (state === 'words' ? !!h.text : !h.text))
</script>

<SceneShell title='Hover texts' hint='Every hover text in the app, with the file it is written in, as of the last run of collectTexts.mjs.' states={STATES} {state} onState={(id) => { state = id }}>
  <div class='h-full overflow-y-auto px-15 pb-20'>
    {#each rows as h, i (h.file + ':' + i)}
      <div class='kit-row d-flex align-items-start'>
        {#if h.text}
          <button type='button' class='btn btn-sm bg-dark-light shadow-none border-0 mr-10 flex-shrink-0' use:hoverTip={h.text}>Open</button>
        {/if}
        <div class='min-w-0'>
          <div>{h.text ?? `From ${h.madeBy}`}</div>
          <div class='where'>{h.kind} · {h.file}</div>
        </div>
      </div>
    {/each}
  </div>
</SceneShell>

<style>
  .kit-row { padding: 0.7rem 0; border-top: 0.1rem solid hsla(0, 0%, 100%, 0.06); font-size: 1.3rem; }
  .where { font-family: monospace; font-size: 1.1rem; color: hsla(0, 0%, 100%, 0.45); }
  .min-w-0 { min-width: 0; }
</style>
