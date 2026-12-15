<script>
  /**
   * Under a release's row: its link answered with a different file when it was clicked (linkMismatch.js; owner 2026-11-11). One
   * plain line; the detail shows under it only while "Show error details" is on.
   */
  import { linkMismatches, mismatchOf, mismatchDetail, LINK_MISMATCH_LINE } from '@/modules/seasonal/grab/linkMismatch.js'
  import ErrorDetails from '@/components/ErrorDetails.svelte'

  export let result

  $: hit = mismatchOf(result, $linkMismatches)
</script>

{#if hit}
  <div class='link-note position-relative z-1'>
    <div>{LINK_MISMATCH_LINE}</div>
    <ErrorDetails raw={mismatchDetail(hit)} line={LINK_MISMATCH_LINE} />
  </div>
{/if}

<style>
  .link-note {
    padding: 0.2rem 0 0.4rem;
    font-size: 1.3rem;
    color: hsla(var(--white-color-hsl), 0.6);
  }
</style>
