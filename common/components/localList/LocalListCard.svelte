<script>
  // Settings, beside the list settings: the list kept on this PC while signed out, its count and its delete with a confirm (R344:
  // "make possible to delete it in the settings"; words: modules/localList/words.js). Shown only while a list is kept on this PC.
  // Signed in to AniList or MyAnimeList, its button sends the kept list to that account (R344: "It can be sent to AniList or
  // MyAnimeList"; item p5-5-80-local-list-export, modules/localList/send.js); the list on this PC is left as it was.
  import { onDestroy } from 'svelte'
  import { click } from '@/modules/lib/click.js'
  import { localList } from '@/modules/localList/index.js'
  import { countLine, CARD_TITLE, CARD_TEXT, CARD_DELETE, CONFIRM_TEXT, CONFIRM_GO, CONFIRM_STOP, EXPORT_XML, EXPORT_JSON, IMPORT_LIST, IMPORTING_LIST, CARD_EMPTY } from '@/modules/localList/words.js'
  import { sendList, SEND_WORDS } from '@/modules/localList/send.js'
  import { exportLocalListToMalXml, parseMalXmlImport, exportLocalListToJson, parseLocalListJson } from '@/modules/localList/exportImport.js'
  import Helper from '@/modules/providers/helper.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { malClient } from '@/modules/providers/myanimelist/myanimelist.js'
  import { cache, mediaCache } from '@/modules/cache.js'
  import SettingCard from '@/routes/settings/components/SettingCard.svelte'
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
  let importFileInput = null
  /** The account signed in now, the one the list is sent to: none signed out. */
  const service = Helper.isAniAuth() ? 'AniList' : Helper.isMalAuth() ? 'MyAnimeList' : null

  async function downloadTextFile (filename, text, mime) {
    if (SUPPORTS.isAndroid) {
      const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem')
      try {
        await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Documents, encoding: Encoding.UTF8 })
        return { location: `Documents/${filename}` }
      } catch {
        await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Data, encoding: Encoding.UTF8 })
        return { location: filename }
      }
    }
    const blob = new Blob([text], { type: mime })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = filename
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 4_000)
    return { location: filename }
  }

  async function exportXml () {
    const xml = exportLocalListToMalXml(localList.entries(), mediaCache.value || {})
    try {
      const res = await downloadTextFile(`shiro-local-list-${new Date().toISOString().slice(0, 10)}.xml`, xml, 'application/xml')
      toast.success('Exported MAL XML', { description: `${entries.length} list entries saved (${res.location}).` })
    } catch (err) {
      toast.error('Export failed', { description: 'Could not save file on this device.', raw: err })
    }
  }

  async function exportJson () {
    const json = exportLocalListToJson(localList.entries(), mediaCache.value || {})
    try {
      const res = await downloadTextFile(`shiro-local-list-${new Date().toISOString().slice(0, 10)}.json`, json, 'application/json')
      toast.success('Exported Local List JSON', { description: `${entries.length} list entries saved (${res.location}).` })
    } catch (err) {
      toast.error('Export failed', { description: 'Could not save file on this device.', raw: err })
    }
  }

  async function handleImportFile (event) {
    const file = event?.currentTarget?.files?.[0]
    if (!file || importing) return
    importing = true
    try {
      const text = await file.text()
      const isXml = file.name.toLowerCase().endsWith('.xml') || text.trim().startsWith('<')
      const parsed = isXml ? parseMalXmlImport(text) : parseLocalListJson(text)
      if (!parsed.length) {
        toast.warning('No valid anime entries found in file')
        return
      }
      const cacheByMal = new Map()
      for (const m of Object.values(mediaCache.value || {})) {
        if (m?.idMal && m?.id) cacheByMal.set(Number(m.idMal), Number(m.id))
      }
      let imported = 0
      let skipped = 0
      for (const item of parsed) {
        let mediaId = item.mediaId
        if (!mediaId && item.idMal) {
          mediaId = cacheByMal.get(item.idMal) || null
          if (!mediaId) {
            try {
              const res = await anilistClient.searchIDSingle({ idMal: item.idMal })
              if (res?.data?.Media?.id) {
                mediaId = Number(res.data.Media.id)
                cacheByMal.set(item.idMal, mediaId)
              }
            } catch {}
          }
        }
        if (!mediaId) {
          skipped += 1
          continue
        }
        localList.entry({
          id: mediaId,
          idMal: item.idMal || undefined,
          status: item.status,
          episode: item.progress,
          score: item.score > 10 ? item.score : item.score * 10,
          repeat: item.repeat || 0,
          ...(item.startedAt ? { startedAt: item.startedAt } : {}),
          ...(item.completedAt ? { completedAt: item.completedAt } : {})
        })
        imported += 1
      }
      entries = localList.entries()
      toast.success(`Imported ${imported} anime into Local List`, {
        description: skipped ? `${skipped} could not be matched to AniList IDs.` : undefined,
        duration: 6_000
      })
    } catch (err) {
      toast.error('Could not import list file', { description: 'Select a valid MAL XML or Shiro JSON export.', raw: err })
    } finally {
      importing = false
      if (event?.currentTarget) event.currentTarget.value = ''
    }
  }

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
        <div class='local-list-btn-row'>
          <button type='button' class='ui-btn ui-btn-quiet' use:click={exportXml}><span class='text-truncate'>{EXPORT_XML}</span></button>
          <button type='button' class='ui-btn ui-btn-quiet' use:click={exportJson}><span class='text-truncate'>{EXPORT_JSON}</span></button>
        </div>
        {#if !SUPPORTS.isTV}
          <button type='button' class='ui-btn ui-btn-quiet' disabled={importing} on:click={() => importFileInput?.click()}>
            <span class='text-truncate'>{importing ? IMPORTING_LIST : IMPORT_LIST}</span>
          </button>
        {/if}
        <button type='button' class='ui-btn ui-btn-danger-quiet' use:click={() => { confirming = true }}><span class='text-truncate'>{cardDelete}</span></button>
      {/if}
    {:else}
      <div class='text-muted text-md-right'>{CARD_EMPTY}</div>
      {#if !SUPPORTS.isTV}
        <button type='button' class='ui-btn ui-btn-quiet' disabled={importing} on:click={() => importFileInput?.click()}>
          <span class='text-truncate'>{importing ? IMPORTING_LIST : IMPORT_LIST}</span>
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
