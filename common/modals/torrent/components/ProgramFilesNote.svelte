<script>
  // A release's row says when it holds program files (5.21): the server's scan of its file list (`dangerousFiles`), counted and
  // named in words (programFilesWords.js), the names as its hover text. Nothing for a row the server did not scan or with none.
  import { programFilesNote } from '@/modules/seasonal/grab/programFilesWords.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { SUPPORTS } from '@/modules/support.js'

  /** @type {unknown} */
  export let files = null
  $: note = programFilesNote(files)
</script>

{#if note}
  <div class='text-light d-flex align-items-center text-nowrap'>&nbsp;•&nbsp;</div>
  <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
  <div class='text-warning d-flex align-items-center program-files' use:hoverTip={note.files} tabindex={SUPPORTS.isTV ? -1 : 0}>{note.line}</div>
{/if}
