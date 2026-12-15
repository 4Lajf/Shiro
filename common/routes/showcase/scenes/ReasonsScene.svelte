<script>
  // Every line that says why an episode was not downloaded (R339: "the 51 lines"), read from the app's own table (reasons.js), with
  // the shorter line the pending list shows and the causes of a download that did not start.
  import SceneShell from '../SceneShell.svelte'
  import { REASON_CODES, ENQUEUE_CAUSE_CODES, reasonInfo, decisionReasonText, enqueueCauseInfo } from '@/modules/seasonal/grab/reasons.js'

  export let state = 'reasons'
  let filter = ''

  const STATES = [
    { id: 'reasons', label: `Reasons (${REASON_CODES.length})` },
    { id: 'causes', label: `Did not start (${ENQUEUE_CAUSE_CODES.length})` }
  ]
  $: allRows = state === 'causes'
    ? ENQUEUE_CAUSE_CODES.map((code) => ({ code, ...enqueueCauseInfo(code), list: '' }))
    : REASON_CODES.map((code) => ({ code, ...reasonInfo(code), list: decisionReasonText(code) }))
  $: q = filter.trim().toLowerCase()
  $: rows = q
    ? allRows.filter((r) => r.code.toLowerCase().includes(q) || (r.label || '').toLowerCase().includes(q) || (r.summary || '').toLowerCase().includes(q))
    : allRows
</script>

<SceneShell title='Why an episode was not downloaded' hint='The words of the poster mark, its pop-over and the pending list, from reasons.js.' states={STATES} {state} onState={(id) => { state = id }}>
  <div class='kit-wrap h-full d-flex flex-column overflow-hidden'>
    <div class='kit-bar d-flex align-items-center justify-content-between'>
      <input type='search' class='kit-search' placeholder='Filter by code or wording…' aria-label='Filter reasons' bind:value={filter} />
      <span class='kit-count'>{rows.length} of {allRows.length}</span>
    </div>
    <div class='kit-frame flex-grow-1 overflow-y-auto'>
      <table class='kit-table w-full'>
        <thead><tr><th>Code</th><th>Line</th><th>Sentence</th>{#if state === 'reasons'}<th>Pending list</th>{/if}</tr></thead>
        <tbody>
          {#each rows as row (row.code)}
            <tr>
              <td><span class='code'>{row.code}</span></td>
              <td class='row-label'>{row.label}</td>
              <td class='row-muted'>{row.summary}</td>
              {#if state === 'reasons'}<td class='row-muted'>{row.list === row.label ? '-' : row.list}</td>{/if}
            </tr>
          {/each}
        </tbody>
      </table>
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
  .kit-table {
    border-collapse: collapse;
    font-size: 1.3rem;
  }
  .kit-table th {
    position: sticky;
    top: 0;
    z-index: 2;
    background: var(--dark-color-light);
    border-bottom: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    text-align: left;
    padding: 0.8rem 1.1rem;
    font-size: 1.1rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: hsla(var(--white-color-hsl), 0.56);
  }
  .kit-table td {
    padding: 0.8rem 1.1rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.05);
    vertical-align: top;
    line-height: 1.4;
  }
  .kit-table tbody tr:first-child td {
    border-top: 0;
  }
  .kit-table tbody tr:hover td {
    background: hsla(var(--white-color-hsl), 0.035);
  }
  .row-label {
    font-weight: 600;
    color: hsl(var(--white-color-hsl));
  }
  .row-muted {
    color: hsla(var(--white-color-hsl), 0.66);
  }
  .code {
    display: inline-block;
    padding: 0.15rem 0.55rem;
    border-radius: 0.35rem;
    background: hsla(var(--white-color-hsl), 0.06);
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 1.12rem;
    color: hsla(var(--white-color-hsl), 0.78);
    white-space: nowrap;
  }
</style>
