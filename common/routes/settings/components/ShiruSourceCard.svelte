<script>
  // The built-in Shiru source's card at the top of Settings -> Extensions (ours; ExtensionTab.svelte is upstream's and shows it with
  // one line). Built into the app and on by default (owner 2026-11-02); off, the installed extensions supply the results alone.
  import { SHIRU_SOURCE_KEY, SHIRU_SOURCE_NAME, shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
  import { canEnableSource } from '@/modules/extensions/sourceConflict.js'
  import { toast } from 'svelte-sonner'
  export let settings

  /**
   * The built-in source has no worker: its switch is the setting alone. It never runs beside other extensions (owner 2026-11-03,
   * sourceConflict.js): switching it on while one is on is refused with the conflict.
   * @param {Event} event
   */
  function setShiruSource(event) {
    const input = /** @type {HTMLInputElement} */ (event.target)
    const conflict = input.checked ? canEnableSource(SHIRU_SOURCE_KEY, settings) : { ok: true }
    if (!conflict.ok) {
      input.checked = false
      toast.error(conflict.message, { duration: 5_000 })
      return
    }
    settings.extensionsNew = { ...settings.extensionsNew, [SHIRU_SOURCE_KEY]: { ...(settings.extensionsNew?.[SHIRU_SOURCE_KEY] || {}), enabled: input.checked } }
  }
</script>

<div class='card m-0 p-15 mb-10 bg-dark-light border position-relative' class:extension-disabled={!shiruSourceEnabled(settings)}>
  <div class='d-flex'>
    <img class='w-43 h-43' src='./icon_filled.png' alt={SHIRU_SOURCE_NAME}>
    <div class='ml-10 mb-5 mb-md-0 w-full'>
      <div class='d-flex'>
        <div class='font-size-18 font-weight-bold d-flex align-items-center text-break-word'>{SHIRU_SOURCE_NAME}</div>
        <div class='d-flex ml-auto pl-10 align-items-center gap-10 h-20'>
          <div class='custom-switch fit-content'>
            <input type='checkbox' id='extension-{SHIRU_SOURCE_KEY}' checked={shiruSourceEnabled(settings)} on:change={setShiruSource} />
            <label for='extension-{SHIRU_SOURCE_KEY}'><br/></label>
          </div>
        </div>
      </div>
      <div class='text-muted pre-wrap text-break-word'>Shiru's own search: it finds the downloads for each episode. Turn off to use only your other extensions.</div>
    </div>
  </div>
</div>

<style>
  /* As ExtensionTab.svelte's extension cards (its style is its own, so this card carries the rules): the icon's size, and the
     switched-off look. Without the size the icon drew at its file's own size and pushed the card's text aside (seen 2026-11-11). */
  .w-43 {
    width: 4.3rem;
  }
  .h-43 {
    height: 4.3rem;
  }
  .extension-disabled {
    opacity: .4;
  }
</style>
