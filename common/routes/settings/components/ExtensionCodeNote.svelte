<script>
  /** The quiet line on an extension's card for what the app read in its code and does not ask about (extensionCodeNotes.js). */
  import { extensionCodeNotes } from '@/modules/extensions/extensionCodeNotes.js'
  import { BUILDS_NOTE } from '@/modules/extensions/extensionPins.js'
  /** The extension's key. @type {string} */
  export let key
</script>

{#if $extensionCodeNotes[key]?.builds}
  <div class='text-muted font-size-12 mb-5'>{BUILDS_NOTE}</div>
{/if}
