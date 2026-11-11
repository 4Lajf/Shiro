<script>
  /**
   * One error line of the empty-state card (ErrorCard.svelte, upstream's) in plain words, the raw text kept behind a "Details" fold
   * for anyone reporting a problem (coordinator 2026-11-11: plain words for viewers, smallest seams in upstream files).
   * Only for a library's or a source's raw text. A message the app itself wrote is handed to the card as a list of its sentences
   * (plainWords.js `ownLines`), which the card shows as written and never sends here.
   */
  import { plainShownError, isOwnShownLine } from '@/modules/plainWords.js'

  /** @type {unknown} */
  export let message = ''

  $: raw = String(message ?? '').trim()
  $: plain = plainShownError(raw)
</script>

<div>{plain}</div>
{#if raw && raw !== plain && !isOwnShownLine(raw)}
  <details class='error-details font-size-14 mt-5'>
    <summary class='pointer'>Details</summary>
    <div class='text-break'>{raw}</div>
  </details>
{/if}

<style>
  .error-details {
    opacity: 0.7;
  }
  .error-details summary {
    list-style-position: inside;
  }
</style>
