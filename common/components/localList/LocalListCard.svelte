<script>
  // Settings, beside the list settings: the list kept on this PC while signed out, its count and its delete with a confirm (R344:
  // "make possible to delete it in the settings"; words: modules/localList/words.js). Shown only while a list is kept on this PC.
  import { click } from '@/modules/lib/click.js'
  import { localList } from '@/modules/localList/index.js'
  import { countLine, CARD_TITLE, CARD_TEXT, CARD_DELETE, CONFIRM_TEXT, CONFIRM_GO, CONFIRM_STOP } from '@/modules/localList/words.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'

  let entries = localList.entries()
  let confirming = false

  function remove () {
    localList.clear()
    entries = localList.entries()
    confirming = false
  }
</script>

{#if entries.length}
  <SettingCard title={CARD_TITLE} description={CARD_TEXT}>
    <div class='d-inline-flex flex-column align-items-stretch'>
      <div class='text-muted mb-5 text-md-right'>{countLine(entries)}</div>
      {#if confirming}
        <div class='pre-wrap mb-5' role='alert'>{CONFIRM_TEXT}</div>
        <div class='d-flex'>
          <button type='button' class='btn btn-danger flex-grow-1 mr-5' use:click={remove}>{CONFIRM_GO}</button>
          <button type='button' class='btn btn-secondary flex-grow-1' use:click={() => { confirming = false }}>{CONFIRM_STOP}</button>
        </div>
      {:else}
        <button type='button' class='btn btn-danger d-flex align-items-center justify-content-center' use:click={() => { confirming = true }}><span class='text-truncate'>{CARD_DELETE}</span></button>
      {/if}
    </div>
  </SettingCard>
{/if}
