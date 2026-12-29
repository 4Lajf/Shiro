<script>
  /**
   * The text of "Add this download?" (linkDownload.js `askLinkDownload`): the name the link gave, the download's fingerprint in
   * its short form, where the request came from. The whole fingerprint is the short form's hover text, and a click or Enter on
   * it copies the whole one. With "Show Error Details" on the whole fingerprint is written out (`fingerprint.shown`).
   */
  import { copyErrorDetails } from '@/modules/errorDetails.js'
  import { DOWNLOAD_CODE } from '@/modules/lobbyHostWords.js'
  /** @type {string} */
  export let name = ''
  /** @type {{ short: string, full: string, shown: string }} */
  export let fingerprint
  /** The sentence after the code: where the request came from. @type {string} */
  export let ending = 'A link outside Shiro asked to add it.'
  /** A first sentence of the question's own, in place of the name (the lobby's "Alice is playing …."). @type {string} */
  export let lead = ''
  /** False leaves the code out (the lobby's question, unless "Show Error Details" is on). */
  export let showCode = true

  function copy (event) {
    event.stopPropagation()
    copyErrorDetails(fingerprint.full)
  }
</script>

{#if lead}{lead} {:else if name}{name}. {/if}{#if showCode}{DOWNLOAD_CODE} <span
  class='link-fingerprint not-reactive'
  role='button'
  tabindex='0'
  title={fingerprint.shown === fingerprint.full ? 'Copy' : fingerprint.full}
  on:click={copy}
  on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); copy(e) } }}
>{fingerprint.shown}</span>. {/if}{ending}

<style>
  .link-fingerprint {
    cursor: pointer;
    font-variant-numeric: tabular-nums;
    word-break: break-all;
    padding: 0 0.15rem;
    border-radius: 0.25rem;
  }
  @media (hover: hover) {
    :global(:root:not(.tv):not(.gamepad-nav)) .link-fingerprint:hover {
      color: var(--white-color);
    }
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .link-fingerprint:focus-visible {
    color: var(--ink-strong);
    background: var(--surface-subtle-hover);
    box-shadow: 0 0 0 2px var(--hairline-focus) !important;
    outline: none !important;
  }
  :global(:root.tv) .link-fingerprint:focus,
  :global(:root.gamepad-nav) .link-fingerprint:focus {
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
    outline: none !important;
  }
</style>
