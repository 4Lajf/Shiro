<script>
  /**
   * The text of "Add this download?" (linkDownload.js `askLinkDownload`): the name the link gave, the download's fingerprint in
   * its short form, where the request came from. The whole fingerprint is the short form's hover text, and a click or Enter on
   * it copies the whole one. With "Show Error Details" on the whole fingerprint is written out (`fingerprint.shown`).
   */
  import { copyErrorDetails } from '@/modules/errorDetails.js'
  /** @type {string} */
  export let name = ''
  /** @type {{ short: string, full: string, shown: string }} */
  export let fingerprint
  /** The sentence after the fingerprint: where the request came from. @type {string} */
  export let ending = 'A link outside Shiru asked to add it.'

  function copy (event) {
    event.stopPropagation()
    copyErrorDetails(fingerprint.full)
  }
</script>

{#if name}{name}. {/if}Fingerprint <span
  class='link-fingerprint'
  role='button'
  tabindex='0'
  title={fingerprint.shown === fingerprint.full ? 'Copy' : fingerprint.full}
  on:click={copy}
  on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy(e) } }}
>{fingerprint.shown}</span>. {ending}

<style>
  .link-fingerprint {
    cursor: pointer;
    font-variant-numeric: tabular-nums;
    word-break: break-all;
  }
  .link-fingerprint:hover,
  .link-fingerprint:focus-visible {
    color: var(--white-color);
  }
</style>
