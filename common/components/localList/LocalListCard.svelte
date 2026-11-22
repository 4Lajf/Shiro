<script>
  // Settings, beside the list settings: the list kept on this PC while signed out, its count and its delete with a confirm (R344:
  // "make possible to delete it in the settings"; words: modules/localList/words.js). Shown only while a list is kept on this PC.
  // Signed in to AniList or MyAnimeList, its button sends the kept list to that account (R344: "It can be sent to AniList or
  // MyAnimeList"; item p5-5-80-local-list-export, modules/localList/send.js); the list on this PC is left as it was.
  import { click } from '@/modules/lib/click.js'
  import { localList } from '@/modules/localList/index.js'
  import { countLine, CARD_TITLE, CARD_TEXT, CARD_DELETE, CONFIRM_TEXT, CONFIRM_GO, CONFIRM_STOP } from '@/modules/localList/words.js'
  import { sendList, SEND_WORDS } from '@/modules/localList/send.js'
  import Helper from '@/modules/providers/helper.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { malClient } from '@/modules/providers/myanimelist/myanimelist.js'
  import { cache, mediaCache } from '@/modules/cache.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import Debug from 'debug'
  const debug = Debug('ui:local-list')

  let entries = localList.entries()
  let confirming = false
  let sending = false
  /** The account signed in now, the one the list is sent to: none signed out. */
  const service = Helper.isAniAuth() ? 'AniList' : Helper.isMalAuth() ? 'MyAnimeList' : null

  function remove () {
    localList.clear()
    entries = localList.entries()
    confirming = false
  }

  async function send () {
    if (sending || !service) return
    sending = true
    try {
      const { sent, failed } = await sendList({
        entries: localList.entries(),
        service,
        mediaOf: async (id) => mediaCache.value?.[id] || await cache.requestMedia(id),
        save: (media, variables) => service === 'AniList' ? anilistClient.entry(variables) : malClient.malEntry(media, variables)
      })
      debug(`Sent the list on this PC to ${service}: ${sent.length} sent, ${failed.length} not sent (${failed.map((f) => f.mediaId).join(', ')})`)
    } finally {
      sending = false
    }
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
        {#if service}
          <button type='button' class='btn btn-primary d-flex align-items-center justify-content-center mb-5' disabled={sending} use:click={send}><span class='text-truncate'>{SEND_WORDS[service]}</span></button>
        {/if}
        <button type='button' class='btn btn-danger d-flex align-items-center justify-content-center' use:click={() => { confirming = true }}><span class='text-truncate'>{CARD_DELETE}</span></button>
      {/if}
    </div>
  </SettingCard>
{/if}
