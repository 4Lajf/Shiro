<script>
  /**
   * A Home row whose list could not be loaded says so in one plain line (coordinator's ruling 2026-11-12, on about a hundred
   * silent failures per failed row): the row's answer failed as a whole, so its cards have nothing to draw. The raw text shows
   * under the line only while "Show Error Details" is on (ErrorLine.svelte, as everywhere else).
   * A row whose answer came back with a message of its own is still the empty-state card's (ErrorCard.svelte).
   */
  import ErrorLine from '@/components/cards/ErrorLine.svelte'
  /** The row's first card: it fails exactly when the row's answer failed. @type {Promise<any>} */
  export let promise
</script>

{#await promise catch error}
  <div class='row-error d-flex align-items-center text-muted font-size-16 px-20 py-20'>
    <div>
      <ErrorLine message={Array.isArray(error?.message) ? error.message.join(' ') : (error?.message ?? error)} />
    </div>
  </div>
{/await}
