<script>
  // Every line that says why an episode was not downloaded (R339: "the 51 lines"), read from the app's own table (reasons.js), with
  // the shorter line the pending list shows and the causes of a download that did not start.
  import SceneShell from '../SceneShell.svelte'
  import { REASON_CODES, ENQUEUE_CAUSE_CODES, reasonInfo, decisionReasonText, enqueueCauseInfo } from '@/modules/seasonal/grab/reasons.js'

  export let state = 'reasons'
  const STATES = [
    { id: 'reasons', label: `Reasons (${REASON_CODES.length})` },
    { id: 'causes', label: `Did not start (${ENQUEUE_CAUSE_CODES.length})` }
  ]
  $: rows = state === 'causes'
    ? ENQUEUE_CAUSE_CODES.map((code) => ({ code, ...enqueueCauseInfo(code), list: '' }))
    : REASON_CODES.map((code) => ({ code, ...reasonInfo(code), list: decisionReasonText(code) }))
</script>

<SceneShell title='Why an episode was not downloaded' hint='The words of the poster mark, its pop-over and the pending list, from reasons.js.' states={STATES} {state} onState={(id) => { state = id }}>
  <div class='h-full overflow-y-auto px-15 pb-20'>
    <table class='kit-table w-full'>
      <thead><tr><th>Code</th><th>Line</th><th>Sentence</th>{#if state === 'reasons'}<th>Pending list</th>{/if}</tr></thead>
      <tbody>
        {#each rows as row (row.code)}
          <tr>
            <td class='code'>{row.code}</td>
            <td class='font-weight-semi-bold'>{row.label}</td>
            <td class='text-muted'>{row.summary}</td>
            {#if state === 'reasons'}<td class='text-muted'>{row.list === row.label ? 'same' : row.list}</td>{/if}
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
</SceneShell>

<style>
  .kit-table { border-collapse: collapse; font-size: 1.3rem; }
  .kit-table th { position: sticky; top: 0; background: var(--dark-color-light); text-align: left; padding: 0.6rem 0.8rem; font-weight: 600; }
  .kit-table td { padding: 0.6rem 0.8rem; border-top: 0.1rem solid hsla(0, 0%, 100%, 0.06); vertical-align: top; }
  .code { font-family: monospace; font-size: 1.15rem; color: hsla(0, 0%, 100%, 0.6); white-space: nowrap; }
</style>
