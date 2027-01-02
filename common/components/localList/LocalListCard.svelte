<script>
  // Settings, beside the list settings: the list kept on this PC while signed out, its count and its delete with a confirm (R344:
  // "make possible to delete it in the settings"; words: modules/localList/words.js). Shown only while a list is kept on this PC.
  // Signed in to AniList or MyAnimeList, its button sends the kept list to that account (R344: "It can be sent to AniList or
  // MyAnimeList"; item p5-5-80-local-list-export, modules/localList/send.js); the list on this PC is left as it was.
  import { onDestroy } from 'svelte'
  import { click } from '@/modules/lib/click.js'
  import { localList, keepImported } from '@/modules/localList/index.js'
  import { importItems } from '@/modules/localList/importList.js'
  import { aniListMediaByMalId } from '@/modules/providers/malAniListIds.js'
  import { countLine, CARD_TITLE, CARD_TEXT, CARD_DELETE, CONFIRM_TEXT, CONFIRM_GO, CONFIRM_STOP, EXPORT_XML, EXPORT_JSON, IMPORT_LIST, IMPORTING_LIST, importingLine, CARD_EMPTY } from '@/modules/localList/words.js'
  import { sendList, accountEntries, SEND_WORDS } from '@/modules/localList/send.js'
  import { exportLocalListToMalXml, parseMalXmlImport, exportLocalListToJson, parseLocalListJson } from '@/modules/localList/exportImport.js'
  import Helper from '@/modules/providers/helper.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { malClient } from '@/modules/providers/myanimelist/myanimelist.js'
  import { cache, mediaCache } from '@/modules/cache.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
  import { lookUpShow, importMessage } from '@/components/localList/lookUpShow.js'
  import { exportFileName } from '@/modules/util.js'
  import { exportFile } from '@/modules/exportFile.js'
  import { toast } from 'svelte-sonner'
  import { SUPPORTS } from '@/modules/support.js'
  import Debug from 'debug'
  const debug = Debug('ui:local-list')

  const cardTitle = SUPPORTS.isTV ? 'List on this TV' : SUPPORTS.isAndroid ? 'List on this device' : CARD_TITLE
  const cardDelete = SUPPORTS.isTV ? 'Delete list on this TV' : SUPPORTS.isAndroid ? 'Delete list on this device' : CARD_DELETE
  const confirmText = SUPPORTS.isTV ? "Delete the list kept on this TV? This can't be undone." : SUPPORTS.isAndroid ? "Delete the list kept on this device? This can't be undone." : CONFIRM_TEXT

  let entries = localList.entries()
  const unsubLocalList = localList.onChange?.(() => {
    entries = localList.entries()
  })
  onDestroy(() => unsubLocalList?.())
  let confirming = false
  let sending = false
  let importing = false
  let importLine = IMPORTING_LIST
  let importFileInput = null
  /** The account signed in now, the one the list is sent to: none signed out. */
  const service = Helper.isAniAuth() ? 'AniList' : Helper.isMalAuth() ? 'MyAnimeList' : null

  /** @param {string} extension @param {string} mime @param {(entries: any[], media: Record<string, any>) => string} write */
  async function exportList (extension, mime, write) {
    const list = localList.entries()
    try {
      const text = write(list, mediaCache.value || {})
      const { isSaved, location } = await exportFile({ filename: exportFileName('shiro-local-list', extension), text, mime })
      if (!isSaved) return
      toast.success('List exported', { description: `${list.length} ${list.length === 1 ? 'show' : 'shows'} saved${location ? ` as ${location}` : ''}.` })
    } catch (err) {
      toast.error('List not exported', { description: 'The file could not be saved there. Try again and choose another place.', raw: err })
    }
  }
  const exportXml = () => exportList('xml', 'application/xml', exportLocalListToMalXml)
  const exportJson = () => exportList('json', 'application/json', exportLocalListToJson)

  async function handleImportFile (event) {
    const inputEl = event?.currentTarget || importFileInput
    const file = inputEl?.files?.[0]
    if (!file || importing) return
    importing = true
    importLine = IMPORTING_LIST
    try {
      const text = await file.text()
      const isXml = file.name.toLowerCase().endsWith('.xml') || text.trim().startsWith('<')
      const parsed = isXml ? parseMalXmlImport(text) : parseLocalListJson(text)
      if (!parsed.length) {
        toast.warning('No valid anime entries found in file')
        return
      }
      const cacheByMal = new Map(Object.values(mediaCache.value || {}).filter((media) => media?.idMal && media.id).map((media) => [Number(media.idMal), media]))
      const counts = await importItems(parsed, {
        held: ({ mediaId, idMal }) => mediaId ? mediaCache.value?.[mediaId] : cacheByMal.get(idMal),
        findByMal: (ids, misses) => aniListMediaByMalId(ids, { misses }),
        findOne: (idMal) => lookUpShow(() => anilistClient.searchIDSingle({ idMal })),
        load: async (ids) => {
          const res = await Promise.resolve(anilistClient.searchIDS({ page: 1, perPage: ids.length, id: ids, anyRating: true })).catch(() => null)
          return Array.isArray(res?.data?.Page?.media) && !res.fromFallback && !res.errors?.length
        },
        metaOf: (mediaId) => localList.get(mediaId)?.meta,
        keep: keepImported,
        onProgress: (done, total) => { importLine = importingLine(done, total) }
      })
      entries = localList.entries()
      const { kind, title, description } = importMessage(counts)
      toast[kind](title, { description, duration: kind === 'success' ? 6_000 : 12_000 })
    } catch (err) {
      toast.error('Could not import list file', { description: 'Select a valid MAL XML or Shiro JSON export.', raw: err })
    } finally {
      importing = false
      if (inputEl) inputEl.value = ''
    }
  }

  function remove () {
    confirming = false
    if (!localList.clear()) return
    if (!Helper.isAuthorized()) {
      mediaCache.update((cur) => {
        if (!cur || typeof cur !== 'object') return cur
        let changed = false
        let next = cur
        for (const [idStr, existing] of Object.entries(cur)) {
          if (existing?.mediaListEntry) {
            if (!changed) { next = { ...cur }; changed = true }
            next[idStr] = { ...existing, mediaListEntry: undefined }
          }
        }
        return next
      })
    }
    entries = localList.entries()
  }

  async function send () {
    if (sending || !service) return
    sending = true
    try {
      const lists = await (service === 'AniList' ? anilistClient.getUserLists({ sort: 'UPDATED_TIME_DESC' }, false, true) : malClient.getUserLists({ sort: 'list_updated_at' }, true)).catch(() => null)
      const { sent, failed } = await sendList({
        entries: localList.entries(),
        service,
        mediaOf: async (id) => mediaCache.value?.[id] || await cache.requestMedia(id),
        entryOf: accountEntries(lists, service),
        readEntry: (media) => Helper.accountEntry(media),
        save: (media, variables) => service === 'AniList' ? anilistClient.entry(variables) : malClient.malEntry(media, variables)
      })
      debug(`Sent the list on this PC to ${service}: ${sent.length} sent, ${failed.length} not sent (${failed.map((f) => f.mediaId).join(', ')})`)
      if (failed.length === 0 && sent.length > 0) {
        toast.success(`Sent ${sent.length} ${sent.length === 1 ? 'show' : 'shows'} to ${service}`)
      } else if (sent.length > 0) {
        toast.warning(`Sent ${sent.length} to ${service}, ${failed.length} could not be sent`, {
          description: 'Your local list was kept so nothing was lost.',
          duration: 7_000
        })
      } else if (failed.length > 0) {
        toast.error(`Could not send your list to ${service}`, {
          description: 'Check your connection and sign-in, then try again.'
        })
      }
    } finally {
      sending = false
    }
  }
</script>

<input type='file' accept='.xml,.json,application/xml,text/xml,application/json' class='d-none' bind:this={importFileInput} on:change={handleImportFile} />
<SettingCard title={cardTitle} description={CARD_TEXT}>
  <div class='d-inline-flex flex-column align-items-stretch' style='gap: 0.5rem;'>
    {#if entries.length}
      <div class='text-muted text-md-right local-list-count'>{countLine(entries)}</div>
      {#if confirming}
        <div class='pre-wrap' role='alert'>{confirmText}</div>
        <div class='d-flex'>
          <button type='button' class='ui-btn ui-btn-danger flex-grow-1 mr-5' use:click={remove}>{CONFIRM_GO}</button>
          <button type='button' class='ui-btn ui-btn-quiet flex-grow-1' use:click={() => { confirming = false }}>{CONFIRM_STOP}</button>
        </div>
      {:else}
        {#if service}
          <button type='button' class='ui-btn ui-btn-primary' disabled={sending} use:click={send}><span class='text-truncate'>{SEND_WORDS[service]}</span></button>
        {/if}
        {#if !SUPPORTS.isWebOS}<!-- it saves no files -->
          <div class='local-list-btn-row'>
            <button type='button' class='ui-btn ui-btn-quiet' use:click={exportXml}><span class='text-truncate'>{EXPORT_XML}</span></button>
            <button type='button' class='ui-btn ui-btn-quiet' use:click={exportJson}><span class='text-truncate'>{EXPORT_JSON}</span></button>
          </div>
        {/if}
        {#if !SUPPORTS.isTV}
          <button type='button' class='ui-btn ui-btn-quiet' disabled={importing} on:click={() => importFileInput?.click()}>
            <span class='text-truncate'>{importing ? importLine : IMPORT_LIST}</span>
          </button>
        {/if}
        <button type='button' class='ui-btn ui-btn-danger-quiet' use:click={() => { confirming = true }}><span class='text-truncate'>{cardDelete}</span></button>
      {/if}
    {:else}
      <div class='text-muted text-md-right'>{CARD_EMPTY}</div>
      {#if !SUPPORTS.isTV}
        <button type='button' class='ui-btn ui-btn-quiet' disabled={importing} on:click={() => importFileInput?.click()}>
          <span class='text-truncate'>{importing ? importLine : IMPORT_LIST}</span>
        </button>
      {/if}
    {/if}
  </div>
</SettingCard>

<style>
  .local-list-count {
    font-variant-numeric: tabular-nums;
  }
  .local-list-btn-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.5rem;
  }
</style>
