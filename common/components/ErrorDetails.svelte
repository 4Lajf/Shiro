<script>
  /**
   * The raw error under one of the app's own error lines, shown only while "Show error details" is on (Settings -> App ->
   * Troubleshooting; owner 2026-11-11), with a button that copies it. The one place a page shows a raw error: the app's own line
   * stays above it, said by whoever uses this.
   */
  import { settings } from '@/modules/settings.js'
  import { rawText, detailsToCopy } from '@/modules/errorDetailsCore.js'
  import { copyErrorDetails } from '@/modules/errorDetails.js'

  /** The raw error: an Error, a failed request's answer, text. @type {unknown} */
  export let raw = ''
  /** The app's own line above it, copied along with the raw text. @type {string} */
  export let line = ''

  $: text = rawText(raw)
  $: shown = $settings.showErrorDetails === true && !!text && text !== String(line || '').trim()
</script>

{#if shown}
  <div class='error-details d-flex align-items-start justify-content-center mt-5'>
    <span class='error-details-text text-break'>{text}</span>
    <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm error-details-copy flex-shrink-0 ml-10' on:click|stopPropagation={() => copyErrorDetails(detailsToCopy('', line, text))}>Copy</button>
  </div>
{/if}

<style>
  .error-details {
    font-size: 1.3rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.55);
    text-align: left;
  }
  .error-details-text {
    max-width: 80rem;
    white-space: pre-wrap;
    user-select: text;
  }
  .error-details-copy {
    --ui-btn-height: 2.4rem;
    --ui-btn-px: 0.8rem;
    --ui-btn-font-size: 1.2rem;
  }
</style>
