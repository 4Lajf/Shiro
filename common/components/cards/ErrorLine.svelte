<script>
  /**
   * One error line of the empty-state card (ErrorCard.svelte, upstream's) in plain words; the raw text shows under it only while
   * "Show error details" is on (ErrorDetails.svelte; owner 2026-11-11).
   * Only for a library's or a source's raw text. A message the app itself wrote is handed to the card as a list of its sentences
   * (plainWords.js `ownLines`), which the card shows as written and never sends here.
   */
  import { plainShownError } from '@/modules/plainWords.js'
  import ErrorDetails from '@/components/ErrorDetails.svelte'

  /** @type {unknown} */
  export let message = ''

  $: raw = String(message ?? '').trim()
  $: plain = plainShownError(raw)
</script>

<div>{plain}</div>
<!-- The raw text, only while "Show error details" is on (ErrorDetails.svelte); never a fold of its own. -->
<ErrorDetails {raw} line={plain} />
