<script context='module'>
  import { RANK_RESOLUTIONS } from '@/modules/seasonal/grab/rankPrefs.js'
  import { settings, isAuthorized } from '@/modules/settings.js'
  import { rememberEmptyWindow, waitPromiseFor } from '@/modules/seasonal/grab/waitingForRelease.js'
  import { emptyWindowLines } from '@/modules/seasonal/grab/waitingEpisodes.js'
  import { clickedRowPayload, bytesToBase64 } from '@/modules/seasonal/grab/clickedRow.js'
  import { noteLinkMismatch, mismatchDetail, LINK_MISMATCH_LINE } from '@/modules/seasonal/grab/linkMismatch.js'
  import { airsLine, humanDayTime } from '@/modules/humanDate.js'
  import ErrorDetails from '@/components/ErrorDetails.svelte'
  import WhenAvailableButton from '@/components/WhenAvailableButton.svelte'
  import { debounce, matchPhrase, fastPrettyBytes, equalsIgnoreCase } from '@/modules/util.js'
  import { plainUsenetError, ownLines, WORDS } from '@/modules/plainWords.js'
  import { add, stage, ensureTorrentEngineStarted, isDownloadLinkText, openPastedDownloadLink } from '@/modules/torrent.js'
  import { shiroSourceEnabled } from '@/modules/extensions/shiroSource.js'
  import { displayCardType, modalResolution, scrapeableHash, releasePageUrl, modalDeliveryRoute, readSeederChecks, saveSeederChecks, releaseHostLabel, rowMirrors } from '@/modules/seasonal/grab/modalView.js'
  import { loadRankedModal, rankedViewIsEmpty, withLocalRows, forgetLastUsedInPlace, applyStrictResolutionToView, RANK_LOOKING_LINE, rankQueueLine } from '@/modules/seasonal/grab/rankedModal.js'
  import { detectResolution } from '@/modules/seasonal/grab/releaseQuality.js'
  import { extensionModalView } from '@/modules/extensions/extensionResults.js'
  import { rankExtensionList, listSettingsKey } from '@/modules/extensions/extensionList.js'
  import { resultKey } from '@/modules/extensions/resultDedupe.js'
  import { playRelease, createCountdown, createDownloadCounts, createPresses, createReleaseFilter, namesOneEpisode, rowsNotListed, unairedEpisode, withoutWrongFirst } from '@/modals/torrent/releaseWindow.js'
  import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'
  import { rowDeliveryStage, handQueueTorrentDelivery } from '@/modules/torrentDelivery.js'
  import { rememberPlayedFile } from '@/modules/library/playedFiles.js' // R325: a played file is listed by its episodes
  import { usenetDownloadReady, nzbRowBlocked } from '@/modules/seasonal/grab/usenetReady.js'
  import { usenetAppSignIn } from '@/modules/seasonal/grab/usenetAppSignIn.js'
  import { nzbFetchAuth, servedNzbIdentity } from '@/modules/seasonal/grab/usenetIndexers.js'
  import { nzbDownloadUrl, handQueueNzbSelection, servedNzbSpan } from '@/modules/seasonal/grab/nzbDelivery.js'
  import { openUsenetJob, usenetJobOf, recordHandedOver } from '@/modules/seasonal/grab/usenetJobs.js'
  import { nzbJobOf } from '@/modules/seasonal/grab/nzbJobRetry.js'
  import { wrongHashesFor } from '@/modules/seasonal/grab/wrongMarks.js'
  import { groupQueuedWords } from '@/modules/seasonal/grab/groupEpisodes.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { cache, caches } from '@/modules/cache.js'
  import { status } from '@/modules/networking.js'
  import { TORRENT, COMMON } from '@/modules/bridge.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { chooseDownloadTarget } from '@/modules/remoteServer/downloadTarget.js'
  import { episodeZeroVersion, fileEpisode, firstEpisode, listEpisode } from '@/modules/anime/nextEpisode.js'
  import { anitomyscript, getMediaMaxEp, getKitsuMappings, getEpisodeMetadataForMedia, getAniMappings } from '@/modules/anime/anime.js'
  import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { getTorrentResults, getExtensionListResults } from '@/modules/extensions/handler.js'
  import { getId, getHash } from '@/modules/anime/animehash.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import DialogShell from '@/components/DialogShell.svelte'
  import Spinner from '@/components/Spinner.svelte'
  import { X, Search, Timer, Play, MonitorCog, ChevronUp, ChevronDown, RefreshCw, AlertTriangle, PinOff, ExternalLink, Lock, Server, Tv, MonitorSmartphone, Check, Pencil, Volume2 } from 'lucide-svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { portal } from '@/modules/lib/contextMenu.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { tabsRow, openingTab } from '@/modules/lib/tabsRow.js'
  import { POSSIBLY_INACCURATE_TITLE } from '@/modules/seasonal/grab/possiblyInaccurate.js'
  import Debug from 'debug'
  const debug = Debug('ui:torrents')

  /** How long a hand queue waits for the episode's served answer (the files it proved) before it reads the files by name. */
  const SERVED_ANSWER_WAIT_MS = 3000

  /** The rows whose download is being asked for. */
  const rowPresses = createPresses()
  /** The Usenet downloads at work. They go on when the window is closed, so it knows of them when it is opened again. */
  const usenetPresses = createPresses()

  /** @typedef {import('@/modules/providers/anilist/al.d.ts').Media} Media */
  /** @typedef {import('anitomyscript').AnitomyResult} AnitomyResult */
  /** @typedef {import('../../../../extensions').TorrentResult} Result */

  /** @param {Media} media */
  function isMovie (media) {
    if (!media) return false
    if (media.format === 'MOVIE') return true
    const titles = [...Object.values(media.title || {}), ...(media.synonyms || [])]
    if (titles.some(title => title?.toLowerCase().includes('movie') && !title?.toLowerCase().includes('short'))) return true // TODO: revisit this, it causes false positives since the term "movie" is used randomly on shorts that are clearly not movie length.
    // if (!getParentForSpecial(media)) return true // TODO: this is good for checking movies, but false positives with normal TV shows
    return media.duration > 80 && media.episodes === 1
  }

  /**
   * Whether a row's swarm may still deliver: an explicit count of zero is dead; an unmeasured count, an NZB or a local copy is not.
   * Read for the click's route (`modalDeliveryRoute`) and the torrent offered when an NZB cannot download; never to order the list.
   * @param {any} r
   */
  function swarmAlive (r) {
    if (r?.source?.managed || r?.kind === 'nzb') return true
    return r?.seeders == null || Number(r.seeders) > 0
  }

  /** The card type a row shows: the server's for a served row (`POST /rank`), else the row's own. @param {any} r */
  const cardTypeOf = (r) => (r?.served ? r.served.cardType : displayCardType(r))

  /**
   * Registers Escape and Android Back for an open DialogShell overlay inside ReleaseSearch.
   * @param {HTMLElement} node @param {() => void} onEscape
   */
  function dialogBack (node, onEscape) {
    const onKey = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); onEscape?.() } }
    window.addEventListener('keydown', onKey, true)
    const unregBack = registerBackOverlay(() => {
      onEscape?.()
      return true
    })
    return {
      destroy () {
        unregBack?.()
        window.removeEventListener('keydown', onKey, true)
      }
    }
  }

  const filterResults = createReleaseFilter((text, title) => matchPhrase(text, title, 0.4, false, true))

  /**
   * Clean error messages by removing extension path prefixes and getting the correct error line(s)
   * @param {string} errorMessage The error message to clean
   * @return {string} The clean error message
   */
  function cleanErrorMessage(errorMessage) {
    if (!errorMessage) return 'This source did not answer.'
    let cleaned = errorMessage.replace(/^Source\s+[a-z]+(?::\/\/|:)\S*\s+/i, '')
    const failedMatch = cleaned.match(/failed to load results:\s*(.+)/i)
    if (failedMatch) cleaned = failedMatch[1]
    return cleaned.replace(/\\n/g, ' ').trim() || 'This source did not answer.'
  }

  // Every resolution the setting can hold (rankPrefs.js), so the button always names what is applied. Until 2026-11-13 the list
  // had no 2160p: with the setting on 2160p the button read "Any" while 2160p was applied.
  const QUALITY_OPTIONS = RANK_RESOLUTIONS.map((value) => ({ value, label: value ? `${value}p` : 'Any' }))
</script>

<script>
  import TorrentCard from '@/modals/torrent/components/TorrentCard.svelte'
  import TorrentCardSk from '@/components/skeletons/TorrentCardSk.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { onDestroy, tick } from 'svelte'
  import { page, requestedSettingsTab, modal } from '@/modules/navigation.js'
  import { writable, readable } from 'simple-store-svelte'
  import { SEASONAL } from '@/modules/bridgeShiro.js'
  import { SUPPORTS } from '@/modules/support.js'
  import {
    remoteServerEnabled,
    remoteServerCanDownload,
    remoteServerLabel,
    remoteServerState,
    remoteServerActiveUrl,
    remoteEpisodesByMedia,
    playRemoteEpisode,
    refreshRemoteLibrary,
    sendDownloadToRemote
  } from '@/modules/remoteServer/client.js'
  import { buildRemoteDownloadPayload, findRemoteEpisodes } from '@/modules/remoteServer/protocol.js'
  import { onlineTvDevices, tvCastBrowseMode, tvCastTargetId, castReleaseToTv, getTargetTvName } from '@/modules/remoteServer/tvCast.js'
  import { localIndexStatus } from '@/modules/extensions/localIndex.js'
  import { ANIME_INDEX_EXTENSION_REPO, hasExtensionFromSource, noExtensionSearchState } from '@/modules/extensions/defaultSources.js'
  import { openExtensionPrompt } from '@/modules/extensions/extensionPrompt.js'
  import {
    MODAL_SOURCES_STORAGE_KEY,
    buildModalServerOptions,
    resolveSelectedSourceIds,
    toggleSourceId,
    formatSourceTriggerLabel,
    formatFetchingServers,
    remoteEpisodeToModalRow,
    localFileToModalRow,
    offlineEpisodeToModalRow,
    promoteDownloadedModalRows
  } from '@/modules/mediaSources.js'
  import { offlineEpisodes } from '@/modules/remoteServer/offlineCache.js'
  import { openLocalVideoInShiro } from '@/modules/syncplay/session.js'
  import { grabQueue } from '@/modules/seasonal/grab/client.js'
  import { privatelyAvailableFor, privatelyAvailableNote } from '@/modules/seasonal/grab/privateAvailability.js'
  import {
    rememberGroup,
    clearGroup,
    clearedGroupNotice,
    lastGroupFor,
    effectivePreferredGroup,
    groupAffinityVersion
  } from '@/modules/seasonal/grab/groupAffinity.js'
  import { libraryDiskMap, recordDownloadedFile } from '@/modules/library/diskMap.js'
  import { libraryAudioMap, audioTracksForEpisode, pendingAudioSelection } from '@/modules/library/sidecarAudio.js'
  import { releaseLineOf } from '@/modules/seasonal/grab/releaseLine.js'
  import { pickBestGroupRowForEpisode, collectGroupEpisodesFromList, groupPoolOf, isBatchRow } from '@/modules/seasonal/grab/groupEpisodes.js'
  import { confirmDownloadPlan, needsPackConfirm } from '@/modules/seasonal/grab/bulkConfirm.js'
  import { gatherDownloadContext } from '@/modules/seasonal/grab/bulkQueue.js'
  import { askedEpisode } from '@/modules/seasonal/grab/askedEpisode.js'
  import { cutText } from '@/modules/lib/cutText.js'

  /** @type {{ media: Media, episode?: number, autoplayBest?: boolean, choose?: boolean }} */
  export let search
  export let close
  /** The UI Kit's stand-in for the release index (its release window scene, R339); the app leaves it unset and uses the connected one. */
  export let indexClient = null

  /** Close the search and open Settings -> Advanced -> Seasonal, where Usenet is set up. */
  function openUsenetSettings () {
    requestedSettingsTab.set('Seasonal:advanced')
    close()
    page.navigateTo(page.SETTINGS)
  }

  /** Close the search and open Settings -> Extensions so the viewer can enable a release source. */
  function openExtensionsSettings () {
    requestedSettingsTab.set('Extensions')
    close()
    page.navigateTo(page.SETTINGS)
  }


  let containerEl
  let countdown = 5
  const autoplayCountdown = createCountdown({ seconds: 5, show: (left) => { countdown = left }, done: (row) => { autoplayArmed = false; play(row) } })
  const maxEpisode = 10_000
  const updateEpisode = debounce((value) => { if (search && search.episode !== value) search.episode = value }, 500)
  /**
   * The Quality menu's choice for this modal only; `null` follows AutoGrab's resolution
   * (Seasonal settings), which is what the list applies by default so the two never drift.
   * @type {string | null}
   */
  let resolutionOverride = null
  let resolutionPickedByHand = false
  $: wantRes = modalResolution($settings, resolutionOverride)
  $: strictResolutionActive = resolutionPickedByHand && Boolean(wantRes)
  // A value the list does not hold (an old or hand-written setting) is still named, never shown as "Any".
  $: qualityLabel = QUALITY_OPTIONS.find((o) => o.value === wantRes)?.label || (wantRes ? `${wantRes}p` : 'Any')
  $: qualityMenuItems = QUALITY_OPTIONS.map((o) => ({
    label: o.label,
    value: wantRes === o.value ? '✓' : undefined,
    valueCSS: 'text-white font-weight-bold',
    close: true,
    onSelect: () => chooseResolution(o.value)
  }))
  /** Honour an explicit Quality pick strictly (R7), even when it matches the configured default resolution. @param {string} value */
  function chooseResolution (value) {
    resolutionOverride = value
    resolutionPickedByHand = Boolean(value)
  }

  function savedRowResolution (row) {
    return detectResolution(String(row?.title || row?.served?.displayName || ''), row?.parseObject)
  }

  $: episodeSearch = search?.episode
  /**
   * Autoplay only arms at the start of a new search (opening the modal or switching episodes).
   * Turning Autoplay ON while already browsing results saves the preference for future searches
   * without immediately starting a countdown on the current list; turning it OFF cancels right away.
   */
  let autoplayArmed = false
  let lastAutoplayKey = null
  $: autoplaySearchKey = search ? `${search.media?.id ?? ''}:${search.episode ?? ''}:${search.autoplayBest ? 1 : search.choose ? 2 : 0}` : null
  $: if (autoplaySearchKey !== lastAutoplayKey) {
    lastAutoplayKey = autoplaySearchKey
    autoplayCountdown.reset()
    autoplayArmed = Boolean(search && !search.choose && (search.autoplayBest || settings.value?.rssAutoplay))
  }
  $: autoplayEnabled = autoplayArmed
  $: autoplayCounting = Boolean(autoplayArmed && $results?.resolved && best)
  $: autoplayOn = Boolean($settings.rssAutoplay || autoplayArmed)

  /**
   * @param {any} best the row the player starts on (the server's `autoplay` row; an installed extension's first row)
   * @param {boolean} ready
   * @param {boolean} enabled
   */
  function autoPlay (best, ready, enabled) {
    if (!search || !best || !ready || !enabled) return autoplayCountdown.pause()
    if (SUPPORTS.isWebOS && best?.kind !== 'remote' && best?.kind !== 'offline' && best?.kind !== 'localFile') return autoplayCountdown.pause()
    autoplayCountdown.towards(best)
  }

  function dubFinished() {
    const airingMedia = animeSchedule.dubAiring.value?.find(entry => entry.media?.media?.id === search.media.id)
    return !airingMedia || (airingMedia.episodeNumber === search.media.episodes && (new Date().getTime() >= new Date(airingMedia.episodeDate).getTime())) || ((search.media.mediaListEntry?.progress ?? 0) > airingMedia.episodeNumber)
  }

  const movie = isMovie(search.media)
  let batch = search.media.status === 'FINISHED' && (!settings.value.preferDubs || dubFinished()) && (!movie || getMediaMaxEp(search.media) > 1)

  const results = writable({})
  function addResults(newItems, source) {
    if (!newItems?.length) return ''
    results.update(r => ({ ...r, torrents: [...(r?.torrents ?? []), ...newItems.map(item => ({ ...item, source }))] }))
    return ''
  }

  $: errorCardOnly = search && false
  function hideErrors() {
    errorCardOnly = true
    return ''
  }

  /**
   * The viewer's own copies of this episode in the torrent client (Completed, Seeding, Staging, Now Playing), as card rows. Both
   * sources show them: the extensions' list lists them first, and the Shiro source's list puts them into the server's view
   * (rankedModal.js `withLocalRows`).
   * @param {{ media?: any, episode?: number }} request
   */
  async function localRowsFor (request) {
    const cachedHashes = []
    for (const resolvedHash of getHash(request?.media?.id, { episode: request?.episode, client: true, batchGuess: true }, false, true, true) ?? []) {
      if (resolvedHash) {
        const cachedFile = getId(resolvedHash, { fileHash: resolvedHash }, true)
        if (cachedFile) cachedHashes.push(cachedFile)
        else {
          const cachedTorrent = getId(resolvedHash, {}, true)
          if (cachedTorrent) cachedHashes.push(cachedTorrent)
        }
      }
    }
    return cachedRows(cachedHashes, request)
  }

  async function cachedRows(cachedHashes, search) {
    if (!cachedHashes?.length) return []
    const cachedTorrents = []
    const torrents = [...completedTorrents.value, ...seedingTorrents.value, ...stagingTorrents.value, loadedTorrent.value].filter(Boolean)
    for (const cached of cachedHashes) {
      const torrent = torrents.find(torrent => equalsIgnoreCase(torrent.infoHash, cached.hash))
      if (!torrent) continue
      const title = AnimeResolver.cleanFileName(torrent.name)
      let searchEpisode = search?.episode
      let isLocked = cached.locked ?? (cached.files?.length === 1 && (cached.files[0].locked || cached.files[0].parseObject?.locked)) ?? false
      if (!isLocked && Array.isArray(cached.files) && searchEpisode != null) {
        const normalizedEpisode = Number.isFinite(Number(searchEpisode)) ? Number(searchEpisode) : searchEpisode
        const matchingFile = cached.files.find(file => file.episode === normalizedEpisode)
        if (matchingFile) isLocked = matchingFile.locked ?? false
      }
      cachedTorrents.push({
        title,
        link: torrent.magnetURI,
        // Unknown stays unknown: a local torrent with no swarm count shows a dash, not 0 (owner: no made-up numbers).
        seeders: torrent.totalSeeders ?? null,
        leechers: torrent.totalLeechers ?? null,
        hash: torrent.infoHash,
        size: torrent.size,
        date: torrent.date,
        accuracy: isLocked ? 'high' : 'medium',
        parseObject: (await anitomyscript(title))?.[0],
        source: { managed: true, name: `On this device (${torrent.staging ? 'downloading' : torrent.seeding ? WORDS.sharing.toLowerCase() : torrent.current ? 'playing' : 'finished'})` }
      })
    }
    return cachedTorrents
  }

  async function queryExtensions (request, { allowedKeys = null } = {}) {
    $results = {}
    const cachedTorrents = await localRowsFor(request)
    if (cachedTorrents.length) results.update(result => ({ ...result, torrents: [...(result?.torrents ?? []), ...cachedTorrents] }))
    debug(`Querying extensions for torrent sources for ${search?.media?.id}`)
    let promises
    try {
      promises = await getTorrentResults({ ...request, batch, movie, resolution: '', allowedKeys })
    } catch (error) {
      if (search != null && search.media?.id === request?.media?.id && search.episode === request?.episode) {
        errors = Promise.resolve({ errors: [error] })
        results.update(r => ({...r, resolved: true}))
      }
    }
    if (search == null || search.media?.id !== request?.media?.id) return null
    debug(`Query promises from extensions have been accepted for ${search?.media?.id}`)
    return promises
  }

  async function getErrors(request, promises) {
    const queries = await promises
    if (!queries) return null
    const uniqueErrors = new Set()
    await (async () => {
      (await Promise.all(Array.from(queries, ([_, extension]) => extension.promise))).forEach((result) => {
        if (result.errors && result.errors.length > 0) result.errors.forEach((error) => uniqueErrors.add(error.message))
      })
    })()
    if (search == null || search.media?.id !== request?.media?.id || search.episode !== request?.episode) return null
    // Once: `errors` is worked out again on every change of the results, so writing them each time never ended and froze the window.
    if (!results.value?.resolved) results.update(r => ({ ...r, resolved: true }))
    debug(`All query promises have successfully been resolved for ${search?.media?.id}:E${search?.episode}`, JSON.stringify(Array.from(uniqueErrors)))
    const errorsArray = Array.from(uniqueErrors)
    if (errorsArray.some(msg => msg?.includes('sources configured') || msg?.includes('extension is required') || msg?.includes('Sources are inactive'))) return { errors: errorsArray.map((message) => ({ message })), errorCardOnly: true }
    const emptyResult = (msg) => /found no results|no matching releases|none were usable/i.test(String(msg || ''))
    if (errorsArray.some(emptyResult)) {
      const notAired = notAiredYet()
      if (notAired) return { errors: [{ message: [airsLine(notAired.what, notAired.at).line] }], errorCardOnly: true, notAired }
    }
    // Empty-source replies → readable ErrorCard, not striped extension error rows
    if (errorsArray.length && errorsArray.every(emptyResult)) {
      return { errors: [{ message: 'found no results' }], errorCardOnly: true }
    }
    return { errors: Array.from(uniqueErrors).map((message) => ({ message })) }
  }

  /**
   * For an episode that has not aired yet (online only): what airs ("Episode N"; null for a film) and when, else null. The
   * window words it as a countdown with the day in the hover text (humanDate.js `airsLine`; owner 2026-11-11).
   * @returns {{ what: string | null, at: number | null } | null}
   */
  function notAiredYet () {
    const media = search?.media
    if ($status === 'offline' || !media || (media.status === 'FINISHED' && media.episodes) || search.episode == null) return null
    return unairedEpisode(media, listEpisode(search.episode, media.id), { nameOf: (count) => fileEpisode(count, media.id), aired: getMediaMaxEp(media, true), isSeries: media.format !== 'MOVIE' || getMediaMaxEp(media, false) > 1 })
  }
  /** The unaired line shows its day in place of the countdown for a few seconds after a tap or Enter (no hover on touch / TV). */
  let airDayShown = false
  let airDayTimer = null
  function showAirDay () {
    airDayShown = true
    clearTimeout(airDayTimer)
    airDayTimer = setTimeout(() => { airDayShown = false }, 4_000)
  }
  /** The time now, moved on twice a minute while the window is open: the countdown of an unaired episode counts down. */
  const minute = readable(Date.now(), (set) => {
    const timer = setInterval(() => set(Date.now()), 30_000)
    return () => clearInterval(timer)
  })

  /**
   * The custom release-index source's list comes from the configured server (rankedModal.js): the releases, their facts and proofs are the
   * server's. Owner 2026-11-12: the app is to order and filter the episode's published list for this viewer's settings itself
   * (the modal's resolution, the group the show was last taken in, the release last selected); until that is in, a list for
   * other settings than the published one's is asked from the server. When the server cannot answer the modal says so in plain
   * words. Installed extensions run only while the Shiro source is off
   * (sourceConflict.js) and list their rows as they came (extensionResults.js).
   */
  const rankMode = shiroSourceEnabled()
  /** @type {Awaited<ReturnType<typeof loadRankedModal>> | null} the latest list the server gave (or why it gave none) */
  let ranked = null
  function resolvedEp (ep) {
    if (ep === '' || ep == null) return 1
    const n = Number(ep)
    return Number.isFinite(n) && n >= 0 ? n : 1
  }

  let rankRun = 0
  /** The server is still making this episode's list; the window says so while it waits to ask again (rankedModal.js). */
  let stillLooking = false
  /** While it looks: the episode's place in the server's queue, in words (R224), or null when the server named none. */
  let queueLine = null

  /**
   * The server is still making the list: the episode is asked for once (`POST /requests`, at most once per ten minutes per episode,
   * releaseIndexClient `prefetch`), and the place in the queue its answer names is shown under the looking line.
   * @param {number} run @param {{ media: any, episode?: number }} request
   */
  async function showQueuePlace (run, request) {
    const client = releaseIndexClient()
    if (!client?.queuePlace) return
    const target = { anilistId: request?.media?.id, nextEpisode: resolvedEp(request?.episode) }
    try { await client.prefetch(target); await client.asked?.(target) } catch {}
    if (run === rankRun && stillLooking) queueLine = rankQueueLine(client.queuePlace(target))
  }

  /** The releases the viewer marked as not this episode. @param {{ media: any, episode?: number }} request @returns {string[]} */
  const markedWrongFor = (request) => wrongHashesFor(request?.media?.id, resolvedEp(request?.episode)) || []

  /** The hash of the release last selected for this episode (or the show's batch), or '': never one marked as the wrong episode. @param {{ media: any, episode?: number }} request */
  function lastSelectedHash (request) {
    const byShow = cache.getEntry(caches.HISTORY, 'lastMagnet')?.[`${request?.media?.id}`]
    const wrong = markedWrongFor(request)
    const hit = [byShow?.[`${request?.episode}`], byShow?.batch].find((one) => one && !wrong.includes(String(one.hash || '').toLowerCase()))
    return String(hit?.hash || '')
  }

  /**
   * Ask the server for this episode's list. A newer request (another episode, resolution or a refresh) supersedes it.
   * @param {{ media: any, episode?: number }} request @param {string} resolution the modal's effective resolution
   * @param {{ fresh?: boolean }} [o] `fresh`: the viewer pressed Refresh: a list kept from a moment ago is not used
   */
  async function rankList (request, resolution, { fresh = false } = {}) {
    const run = ++rankRun
    stillLooking = false
    queueLine = null
    ranked = null
    results.set({})
    // The viewer's own copies, looked up while the server answers: shown as Shiro showed them, whatever the server says.
    const local = localRowsFor(request).catch((error) => { debug('local copies', error); return [] })
    const activeClient = indexClient || releaseIndexClient()
    let got
    if ($status === 'offline') got = { status: 'unreachable', message: 'You are offline. Connect to the internet to look for episodes.' }
    else if (!activeClient && !String(settings.value?.releaseIndexUrl || '').trim()) {
      const noExt = noExtensionSearchState({
        isLoggedIn: Boolean(isAuthorized()),
        hasDefaultInstalled: hasExtensionFromSource(cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}, ANIME_INDEX_EXTENSION_REPO),
        shiroSourceActive: false
      })
      got = { status: 'unreachable', noSourceConfigured: noExt.showActions, offerDefaultInstall: noExt.offerDefaultInstall, message: noExt.lines }
    } else {
      got = await loadRankedModal({
        client: activeClient,
        anilistId: request.media.id,
        episode: resolvedEp(request.episode),
        totalEpisodes: Number(request.media?.episodes) || null,
        titles: [request.media?.title?.english, request.media?.title?.romaji, request.media?.title?.userPreferred].filter(Boolean),
        resolution,
        strictResolution: resolutionPickedByHand && Boolean(resolution),
        seasonal: settings.value?.seasonal,
        app: settings.value,
        lastUsed: lastGroupFor(request.media.id),
        lastSelected: lastSelectedHash(request),
        excludeHashes: markedWrongFor(request),
        checks: readSeederChecks(),
        // The server is still making this episode's list: the window says so and the list is asked for again by itself.
        onLooking: () => {
          if (run !== rankRun) return
          if (!stillLooking) { stillLooking = true; showQueuePlace(run, request) }
        },
        stillWanted: () => run === rankRun && search != null,
        fresh
      })
      if (got.view) got = { ...got, view: withoutWrongFirst(got.view, markedWrongFor(request)) }
    }
    if (run === rankRun) { stillLooking = false; queueLine = null }
    const localRows = await local
    if (run !== rankRun || search == null) return
    const visibleLocalRows = (resolutionPickedByHand && Boolean(resolution))
      ? localRows.filter((row) => savedRowResolution(row) === String(resolution).replace(/p$/i, ''))
      : localRows
    debug(`list ${request.media.id}:${request.episode} ${got.status} from ${got.source || 'none'}, ${visibleLocalRows.length} local`)
    // A local copy of a listed release marks the server's row; an unlisted one leads Recommended; with no list, they are the list.
    ranked = visibleLocalRows.length ? { ...got, view: withLocalRows(got.status === 'ok' ? got.view : null, visibleLocalRows) } : got
    results.set({ resolved: true })
    openTabFor = run
  }

  /** The modal's empty state for the server's answer: the episode not aired yet, nothing found, or the outage in plain words. */
  function rankErrors (got) {
    if (!got) return Promise.resolve(null)
    if (got.view && !rankedViewIsEmpty(got.view)) return Promise.resolve(null)
    if (got.status === 'ok' || got.status === 'none') {
      if (strictResolutionActive && wantRes) {
        return Promise.resolve({
          errors: [{ message: [`No ${wantRes}p releases found for this episode. Pick Any in the Quality menu to see other resolutions.`] }],
          errorCardOnly: true
        })
      }
      const notAired = notAiredYet()
      if (notAired) return Promise.resolve({ errors: [{ message: [airsLine(notAired.what, notAired.at).line] }], errorCardOnly: true, notAired })
      // No release ever found (design accepted 2026-11-10 23:08): the episode is waited for (`emptyEnding`) and the card says so,
      // unless nothing is promised for it (a Completed or Dropped show is never waited for: `waitPromise`).
      return Promise.resolve({ errors: [{ message: emptyWindowLines('none', promised) }], errorCardOnly: true })
    }
    // The outage lines are the app's own (rankedModal.js RANK_OUTAGE_MESSAGES): shown as written.
    const msg = Array.isArray(got.message) ? got.message : ownLines(got.message)
    return Promise.resolve({ errors: [{ message: msg }], errorCardOnly: true, noSource: !!got.noSourceConfigured, offerDefaultInstall: !!got.offerDefaultInstall, raw: `search service: ${got.status}${got.retryAfterSeconds ? `, asked to wait ${got.retryAfterSeconds} s` : ''}${got.error ? `, ${got.error}` : ''}` })
  }

  /**
   * Nothing in the server's answer can be downloaded (design accepted 2026-11-10 23:08): 'none' when no release was ever found,
   * 'unshared' when copies exist but nobody shares any (only the Unseeded list has rows); null otherwise, and for an episode not
   * aired yet. Either way the episode is waited for and arrives by itself (waitingForRelease.js;
   * owner 2026-11-10: "you should always search for new episodes").
   * @param {any} got
   * @returns {'none' | 'unshared' | null}
   */
  function endingOf (got) {
    if (!got || !(got.status === 'ok' || got.status === 'none')) return null
    if (strictResolutionActive && wantRes) return null
    // A show that also streams officially is still waited for: most airing shows do, and their missing episodes are what arrives
    // by itself. Only its card for 'none' stays the official-streams one (rankErrors); 'unshared' shows the same line as any show.
    if (notAiredYet()) return null
    const view = got.view
    if (!view || rankedViewIsEmpty(view)) return 'none'
    const others = ['results', 'unmeasuredResults', 'usenetResults', 'privateResults', 'foreignResults', 'possibleResults']
    return view.deadResults?.length && !others.some((k) => view[k]?.length) ? 'unshared' : null
  }
  $: emptyEnding = internetSelected && $results?.resolved && !extCutShort ? endingOf(rankMode ? ranked : extRanked) : null
  // What the app will do for this episode, so the window says only that (waitingEpisodes.js `waitPromise`; audit 2026-11-11): it
  // arrives by itself only for a show on a list AutoGrab downloads for, with automatic downloads on; any other show gets a note in
  // the Inbox; a Completed or Dropped show is promised nothing and is not stored.
  // Read from the viewer's list (waitPromiseFor), for the show the window is open on; unknown until it is read, and then nothing is
  // promised or stored yet.
  /** @type {'arrives' | 'note' | 'look' | null | undefined} */
  let promised
  let promisedFor = null
  // Read again when the viewer asks for the show ("Download when available") or stops, wherever that click was: this window, the
  // show's page behind it, the show's menu. (Seen 2026-11-11: asked for on the page, the window's line still named the Inbox.)
  $: askedNow = !!$settings.seasonal?.perShow?.[search?.media?.id]?.whenAvailable
  $: promiseKey = search?.media?.id != null ? `${search.media.id}:${askedNow}` : null
  $: if (promiseKey !== promisedFor) {
    promisedFor = promiseKey
    promised = undefined
    const key = promisedFor
    const id = search?.media?.id
    if (id != null) waitPromiseFor(id).then((p) => { if (promisedFor === key) promised = p }, () => { if (promisedFor === key) promised = 'note' })
  }
  // Only for the episode the list on screen was asked for: on a change of episode the earlier one's empty list is still here.
  const listAskedFor = (s) => lastModalFetchKey.startsWith(`${s.media.id}:${s.episode}:`)
  $: if (emptyEnding && promised && search?.media?.id && search.episode != null && search.episode !== '' && listAskedFor(search)) rememberEmptyWindow({ anilistId: search.media.id, episode: Number(search.episode), title: anilistClient.title(search.media) || null })

  /** Structured-list extension state (extensions implementing optional `list(query)` for local `orderListFile` ranking). */
  let extListRun = 0
  let extListPayload = null
  let extRanked = null
  let extQueries = null
  /** Approximate search progress streamed by an extension (`{ progress: 0..1, stage, found, sourceName }`), or null when done/idle. */
  let extProgress = null
  /** True while partial streamed results are shown before the extension finishes every source. */
  let extStreaming = false
  /** The extension that stopped before its list was whole: what it had sent stays, and what the other way to ask finds comes after it. @type {{ key: string, result: any } | null} */
  let extCutShort = null
  let extLastResolution = null
  /**
   * Staged background stale-while-revalidate update for `RELEASING` shows:
   * held quietly until the user clicks Refresh so the visible list never jumps under their cursor.
   * @type {{ payload: any, built: any, run: number } | null}
   */
  let pendingSwrUpdate = null

  function clearPendingSwrUpdate () {
    pendingSwrUpdate = null
  }

  function swrViewFingerprint (view) {
    if (!view) return ''
    const buckets = [view.results, view.unmeasuredResults, view.usenetResults, view.rawResults]
    return buckets.map((rows) => {
      if (!Array.isArray(rows) || !rows.length) return ''
      return rows.map((r) => [
        r?.hash || r?.link || r?.title || '',
        r?.seeders ?? '',
        r?.leechers ?? '',
        r?.type || '',
        r?.size ?? ''
      ].join('|')).join(';')
    }).join('##')
  }

  function swrViewsDiffer (prevView, nextView) {
    return swrViewFingerprint(prevView) !== swrViewFingerprint(nextView)
  }

  function applyPendingSwrUpdate () {
    const staged = pendingSwrUpdate
    if (!staged?.payload) return
    pendingSwrUpdate = null
    const rebuilt = buildExtRanked(staged.payload, wantRes) || staged.built
    if (!rebuilt || rankedViewIsEmpty(rebuilt.view)) return
    extListPayload = staged.payload
    extRanked = rebuilt
    results.set({ resolved: true })
    const nextRecCount = (rebuilt.view?.results?.length || 0) + (rebuilt.view?.unmeasuredResults?.length || 0)
    if (tab === 'main' && nextRecCount === 0 && !rankedViewIsEmpty(rebuilt.view)) {
      openTabFor = staged.run
    }
  }

  function buildExtRanked (payload, resolution) {
    if (!payload?.list || !payload?.request?.media?.id) return null
    const mergedChecks = { ...readSeederChecks(), ...(payload.scrapedChecks || {}) }
    const got = rankExtensionList(payload.list, {
      anilistId: payload.request.media.id,
      episode: resolvedEp(payload.request.episode),
      totalEpisodes: Number(payload.request.media?.episodes) || null,
      titles: [payload.request.media?.title?.english, payload.request.media?.title?.romaji, payload.request.media?.title?.userPreferred].filter(Boolean),
      resolution,
      strictResolution: resolutionPickedByHand && Boolean(resolution),
      seasonal: settings.value?.seasonal,
      app: settings.value,
      lastUsed: lastGroupFor(payload.request.media.id),
      lastSelected: lastSelectedHash(payload.request),
      excludeHashes: markedWrongFor(payload.request),
      checks: mergedChecks
    })
    if (!got) return null
    got.view = withoutWrongFirst(got.view, markedWrongFor(payload.request))
    const settingsKey = listSettingsKey({ anilistId: payload.request.media.id, seasonal: settings.value?.seasonal, app: settings.value, resolution, strictResolution: resolutionPickedByHand && Boolean(resolution) })
    const visibleLocalRows = (resolutionPickedByHand && Boolean(resolution))
      ? (payload.localRows || []).filter((row) => savedRowResolution(row) === String(resolution).replace(/p$/i, ''))
      : (payload.localRows || [])
    return { ...got, settingsKey, ...(visibleLocalRows.length ? { view: withLocalRows(got.view, visibleLocalRows) } : {}) }
  }

  // Server / source selection inside the modal: lets the user pick which server(s) to use
  // (connected PC/NAS, release index, and/or individual extensions) and shows clearly which server is fetching.
  let storedModalSources = null
  try {
    const rawSources = localStorage.getItem(MODAL_SOURCES_STORAGE_KEY)
    if (rawSources) storedModalSources = JSON.parse(rawSources)
  } catch {}

  $: matchingRemoteEpisodes = ($remoteServerEnabled && search?.media?.id != null)
    ? findRemoteEpisodes($remoteEpisodesByMedia.get(search.media.id) || [], search.media.id, resolvedEp(search.episode))
    : []
  $: matchingRemoteEpisode = matchingRemoteEpisodes[0] || null

  $: matchingLocalAudioTracks = (!SUPPORTS.isTV && search?.media?.id != null)
    ? audioTracksForEpisode(search.media.id, resolvedEp(search.episode), $libraryAudioMap)
    : []

  /** Whether to auto-select a matching local external audio track when launching a release from this modal. */
  let autoSelectLocalAudio = true

  $: enabledExtList = (() => {
    if (rankMode) return []
    const extSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    const extSettings = $settings.extensionsNew || {}
    const li = $localIndexStatus
    return Object.entries(extSources)
      .filter(([key, src]) => (src?.type ?? 'torrent') === 'torrent' && (!src?.nsfw || $settings.adult !== 'none') && extSettings?.[key]?.enabled)
      .map(([key, src]) => ({
        key,
        name: src?.name || src?.id || key,
        enabled: true,
        isLocalIndex: Boolean(li?.running && (!li?.config?.extensionKey || li.config.extensionKey === key)),
        localIndexUrl: li?.running ? (li.localUrl || '') : ''
      }))
  })()

  $: serverOptions = buildModalServerOptions({
    remote: $remoteServerEnabled
      ? {
          enabled: true,
          label: $remoteServerLabel || 'PC',
          url: $remoteServerActiveUrl?.url || $settings.remoteServer?.url || '',
          hasEpisode: Boolean(matchingRemoteEpisode),
          status: $remoteServerState?.status || ''
        }
      : null,
    shiro: rankMode
      ? {
          enabled: true,
          url: $settings.releaseIndexUrl || '',
          label: indexClient ? 'Shiro Index' : ''
        }
      : null,
    extensions: enabledExtList
  })

  $: selectedSourceIds = resolveSelectedSourceIds(serverOptions, storedModalSources)
  $: remoteSourceSelected = selectedSourceIds.includes('remote')
  $: shiroSourceSelected = selectedSourceIds.includes('shiro')
  $: selectedExtKeys = serverOptions
    .filter((o) => o.kind === 'extension' && selectedSourceIds.includes(o.id))
    .map((o) => o.key)
  $: internetSelected = rankMode ? shiroSourceSelected : selectedExtKeys.length > 0
  $: internetSourceKey = rankMode ? (shiroSourceSelected ? 'shiro' : '') : selectedExtKeys.join('|')

  $: activeFetchingIds = $results?.resolved
    ? []
    : (rankMode
        ? (shiroSourceSelected ? ['shiro'] : [])
        : selectedExtKeys.map((k) => `ext:${k}`))
  $: fetchingBannerText = formatFetchingServers(serverOptions, activeFetchingIds)
  $: sourceTriggerLabel = formatSourceTriggerLabel(serverOptions, selectedSourceIds)
  $: activeSourceNames = serverOptions.filter((o) => selectedSourceIds.includes(o.id)).map((o) => o.label)
  $: sourceTriggerTip = activeFetchingIds.length
    ? fetchingBannerText
    : (activeSourceNames.length ? `Using: ${activeSourceNames.join(', ')}` : 'No sources configured')

  function saveSelectedSources (ids) {
    storedModalSources = ids
    try { localStorage.setItem(MODAL_SOURCES_STORAGE_KEY, JSON.stringify(ids)) } catch {}
  }

  function toggleModalServer (id) {
    const res = toggleSourceId(serverOptions, selectedSourceIds, id)
    if (res.blockedLast) {
      // Deselecting the sole active server resets back to all servers instead of trapping the user.
      if (serverOptions.length > 1) {
        selectAllModalServers()
        return
      }
      toast.message('Keep at least one server selected')
      return
    }
    saveSelectedSources(res.selectedIds)
  }

  function selectAllModalServers () {
    saveSelectedSources(serverOptions.map((o) => o.id))
  }

  $: allServersSelected = serverOptions.length > 1 && selectedSourceIds.length === serverOptions.length
  $: sourceMenuItems = [
    ...(serverOptions.length > 1
      ? [
          {
            label: `All sources (${serverOptions.length})`,
            labelCSS: allServersSelected ? 'font-weight-semi-bold text-white' : 'text-muted',
            value: allServersSelected ? '✓' : undefined,
            valueCSS: 'text-white font-weight-bold',
            close: true,
            onSelect: selectAllModalServers
          },
          { type: 'separator' }
        ]
      : []),
    ...serverOptions.map((opt) => {
      const on = selectedSourceIds.includes(opt.id)
      const fetching = activeFetchingIds.includes(opt.id)
      const rightVal = !on
        ? 'Off'
        : fetching
          ? 'Fetching…'
          : (opt.kind === 'remote' && opt.hasEpisode ? '✓ Saved' : '✓')
      return {
        label: opt.detail ? `${opt.label} · ${opt.detail}` : opt.label,
        labelCSS: on ? 'font-weight-semi-bold text-white' : 'text-muted',
        value: rightVal,
        valueCSS: !on ? 'text-muted' : (fetching ? 'text-warning font-weight-semi-bold' : 'text-white font-weight-bold'),
        close: false,
        onSelect: () => toggleModalServer(opt.id)
      }
    })
  ]

  $: remoteModalRows = (remoteSourceSelected && matchingRemoteEpisodes.length)
    ? matchingRemoteEpisodes.map((epItem) => remoteEpisodeToModalRow(epItem, {
        serverLabel: $remoteServerLabel || 'PC',
        serverUrl: $remoteServerActiveUrl?.url || $settings.remoteServer?.url || '',
        episode: resolvedEp(search?.episode),
        sidecarAudio: matchingLocalAudioTracks
      })).filter(Boolean)
    : []
  $: remoteModalRow = remoteModalRows[0] || null

  // Already-downloaded copies on this device (mobile offline cache + local library disk files), shown first with explicit device badges.
  $: matchingOfflineRow = (() => {
    if (SUPPORTS.isTV || search?.media?.id == null) return null
    const mediaId = Number(search.media.id)
    const ep = resolvedEp(search.episode)
    const hit = Object.values($offlineEpisodes || {}).find((item) => {
      if (!item || Number(item.anilistId) !== mediaId) return false
      if (Number(item.episode) === ep) return true
      const first = Number(item.span?.first)
      const last = Number(item.span?.last)
      return Number.isFinite(first) && Number.isFinite(last) && ep >= first && ep <= last
    })
    return hit ? offlineEpisodeToModalRow(hit, { episode: ep }) : null
  })()

  $: matchingLocalFileRows = (() => {
    if (SUPPORTS.isTV || search?.media?.id == null) return []
    const mediaId = Number(search.media.id)
    const ep = resolvedEp(search.episode)
    const out = []
    for (const [filePath, entry] of Object.entries($libraryDiskMap || {})) {
      if (!entry || Number(entry.mediaId) !== mediaId) continue
      const exact = Number(entry.episode) === ep
      const first = Number(entry.span?.first)
      const last = Number(entry.span?.last)
      const inSpan = Number.isFinite(first) && Number.isFinite(last) && ep >= first && ep <= last
      if (!exact && !inSpan) continue
      const row = localFileToModalRow(
        { ...entry, path: filePath },
        { deviceLabel: 'This device', episode: ep, sidecarAudio: matchingLocalAudioTracks }
      )
      if (row) out.push(row)
    }
    out.sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')))
    return out
  })()

  $: allSavedMediaRows = [
    ...(matchingOfflineRow ? [matchingOfflineRow] : []),
    ...matchingLocalFileRows,
    ...remoteModalRows
  ]
  // R7: when the viewer hand-picks a resolution in the Quality menu, show ONLY rows matching that resolution.
  $: savedMediaRows = strictResolutionActive
    ? allSavedMediaRows.filter((row) => savedRowResolution(row) === wantRes)
    : allSavedMediaRows

  async function loadExtensionSearch (request, { fresh = false, allowedKeys = null } = {}) {
    const run = ++extListRun
    const reqRes = wantRes
    extLastResolution = reqRes
    extRanked = null
    extListPayload = null
    extQueries = null
    extProgress = null
    extStreaming = false
    extCutShort = null
    clearPendingSwrUpdate()
    results.set({})
    let resolvedLocalRows = []
    let partialFrom = null
    let hadSwrStale = false
    const local = localRowsFor(request)
      .then((rows) => { resolvedLocalRows = rows || []; return resolvedLocalRows })
      .catch((error) => { debug('local copies', error); return [] })
    if (!enabledExtList.length) {
      const localRows = await local
      if (run !== extListRun || search == null) return
      results.set({ torrents: localRows, resolved: true })
      return
    }
    let listRes = null
    try {
      listRes = await getExtensionListResults({
        ...request,
        resolution: reqRes,
        fresh,
        allowedKeys,
        onProgress: (evt) => {
          if (run !== extListRun || search == null || hadSwrStale) return
          const prev = extProgress?.progress ?? 0
          const next = Number.isFinite(Number(evt?.progress)) ? Math.max(prev, Math.min(0.99, Number(evt.progress))) : prev
          extProgress = {
            progress: next,
            stage: evt?.stage || extProgress?.stage || 'Searching sources…',
            found: Number.isSafeInteger(evt?.found) ? evt.found : (extProgress?.found ?? null),
            sourceName: evt?.sourceName || extProgress?.sourceName || ''
          }
        },
        onPartial: (evt) => {
          if (run !== extListRun || search == null || !evt?.list) return
          const liveRes = wantRes
          const payload = { list: evt.list, scrapedChecks: {}, localRows: resolvedLocalRows, request, resolution: liveRes }
          const built = buildExtRanked(payload, liveRes)
          if (built && !rankedViewIsEmpty(built.view)) {
            if (evt.list._swrStale) {
              // Stale-while-revalidate: show cached index list immediately as resolved (no blocking
              // spinner or autoplay delay), then upgrade cleanly when the background rebuild finishes
              // if the fresh list is actually usable.
              extListPayload = payload
              extRanked = built
              extLastResolution = liveRes
              hadSwrStale = true
              extProgress = null
              extStreaming = false
              results.set({ resolved: true })
              openTabFor = run
            } else if (!hadSwrStale) {
              // Streaming live partial: never regress an already fuller list, and keep progress visible.
              const prevCount = extRanked?.view?.rawResults?.length || 0
              const nextCount = built.view?.rawResults?.length || 0
              if (nextCount >= prevCount) {
                extListPayload = payload
                extRanked = built
                extLastResolution = liveRes
                extStreaming = true
                partialFrom = { key: evt.sourceKey, name: evt.sourceName }
              }
            }
          }
        }
      })
    } catch (error) {
      debug('extension list query failed', error)
    }
    if (run !== extListRun || search == null) return
    const lastProgress = extProgress
    extProgress = null
    extStreaming = false
    if (listRes?.hasListSource && listRes.list) {
      const localRows = await local
      if (run !== extListRun || search == null) return
      const payload = { list: listRes.list, scrapedChecks: listRes.scrapedChecks || {}, localRows, request, resolution: wantRes }
      const built = buildExtRanked(payload, wantRes)
      if (built) {
        const prevRecCount = (extRanked?.view?.results?.length || 0) + (extRanked?.view?.unmeasuredResults?.length || 0)
        const nextRecCount = (built.view?.results?.length || 0) + (built.view?.unmeasuredResults?.length || 0)
        const nextEmpty = rankedViewIsEmpty(built.view)
        // Rely on the index: never let a degraded/empty background SWR refresh wipe out working index releases.
        const swrDegraded = hadSwrStale && !fresh && (nextEmpty || (prevRecCount > 0 && nextRecCount === 0))
        if (swrDegraded) {
          results.set({ resolved: true })
          return
        }
        if (hadSwrStale && !fresh) {
          // Non-disruptive background SWR: keep visible cards untouched and surface a subtle
          // inline Refresh bar only when the background rebuild actually differs from what is shown.
          if (!nextEmpty && swrViewsDiffer(extRanked?.view, built.view)) {
            pendingSwrUpdate = { payload, built, run }
          }
          results.set({ resolved: true })
          return
        }
        extListPayload = payload
        extRanked = built
        results.set({ resolved: true })
        openTabFor = run
        return
      }
    }
    // If we already showed a valid cached index list via SWR and the background rebuild returned nothing, keep it.
    if (hadSwrStale && extRanked && !rankedViewIsEmpty(extRanked.view)) {
      results.set({ resolved: true })
      return
    }
    // It broke off after it had shown some: those stay where they are (R8), and the progress line until the rest was asked.
    if (partialFrom && extRanked) {
      const { key, name } = partialFrom
      const said = listRes?.errors?.find((error) => error?.message?.includes(key)) || listRes?.errors?.at(-1)
      const icon = (cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {})[key]?.icon
      extCutShort = { key, result: { title: cleanErrorMessage(said?.message), source: { name, icon } } }
      extProgress = lastProgress
      openTabFor = run
    }
    extQueries = queryExtensions(request, { allowedKeys })
  }

  let lastModalFetchKey = ''
  function triggerModalFetch (req, sourceKey, resolution, strictRes = false) {
    if (!req) return
    const key = `${req.media?.id ?? ''}:${req.episode ?? ''}:${rankMode ? resolution : ''}:${rankMode && strictRes ? 1 : 0}:${sourceKey}`
    if (key === lastModalFetchKey) return
    lastModalFetchKey = key
    if (rankMode) {
      if (shiroSourceSelected) {
        rankList({ ...req }, resolution)
      } else {
        rankRun++
        ranked = null
        stillLooking = false
        queueLine = null
        results.set({ resolved: true })
      }
      return
    }
    if (selectedExtKeys.length > 0 || !remoteSourceSelected) {
      loadExtensionSearch({ ...req }, { allowedKeys: selectedExtKeys.length > 0 ? selectedExtKeys : null })
    } else {
      extListRun++
      extRanked = null
      extListPayload = null
      extQueries = null
      extProgress = null
      extStreaming = false
      extCutShort = null
      clearPendingSwrUpdate()
      results.set({ resolved: true })
    }
  }

  $: triggerModalFetch(search, internetSourceKey, wantRes, strictResolutionActive)
  $: openListKey = rankMode || !extListPayload
    ? ''
    : listSettingsKey({ anilistId: extListPayload.request.media.id, seasonal: $settings.seasonal, app: $settings, resolution: wantRes, strictResolution: strictResolutionActive })
  $: if (!rankMode && extListPayload) {
    // Re-rank / strictly filter locally when the resolution, the explicit strict lock or another setting the order follows changes (R4 + R7),
    // and only then: this runs at every write of the settings and every word from the index, and a list laid out again moves its rows (R8).
    if (extRanked) {
      if (extRanked.settingsKey !== openListKey) extRanked = buildExtRanked(extListPayload, wantRes)
    } else if (search && extLastResolution !== wantRes && $results?.resolved && selectedExtKeys.length > 0) {
      loadExtensionSearch({ ...search }, { allowedKeys: selectedExtKeys })
    }
  }
  $: queries = rankMode ? null : extQueries
  // (`promised` is read by rankErrors: the card is worked out again once it is known.)
  $: hasAnySearchSource = rankMode || enabledExtList.length > 0
  $: noExtEmptyState = noExtensionSearchState({
    isLoggedIn: Boolean(isAuthorized()),
    hasDefaultInstalled: hasExtensionFromSource(($settings.extensionsNew, cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}), ANIME_INDEX_EXTENSION_REPO),
    shiroSourceActive: rankMode
  })
  $: errors = !internetSelected
    ? (savedMediaRows.length
        ? Promise.resolve(null)
        : (remoteSourceSelected && hasAnySearchSource
            ? Promise.resolve({
                errors: [{ message: `Episode ${search?.episode ?? 1} isn't saved on ${$remoteServerLabel || 'your server'}. Turn on another source above to search.` }],
                errorCardOnly: true
              })
            : Promise.resolve({
                errors: [{ message: noExtEmptyState.lines }],
                errorCardOnly: true,
                noSource: noExtEmptyState.showActions,
                offerDefaultInstall: noExtEmptyState.offerDefaultInstall
              })))
    : (rankMode
        ? (promised, rankErrors(ranked))
        : (extRanked
            ? (extCutShort ? getErrors({ ...search }, queries).then(() => null) : (promised, rankErrors(extRanked)))
            : (strictResolutionActive && wantRes && $results?.resolved && !queryResults?.results?.length && !savedMediaRows.length
                ? Promise.resolve({
                    errors: [{ message: [`No ${wantRes}p releases found for this episode. Pick Any in the Quality menu to see other resolutions.`] }],
                    errorCardOnly: true,
                    strictFilterEmpty: true
                  })
                : getErrors({ ...search }, queries))))

  /**
   * A row never jumps to another section at the moment of an action (owner, 2026-11-01): the sections are the server's and only
   * a new request (another episode or resolution, Refresh, reopening the modal) replaces them. An action (Check seeders, Mirrors,
   * Reset group) writes onto the row in place; `rowsTouched` redraws the cards.
   */
  let rowsTouched = 0
  $: activeRanked = rankMode ? ranked : extRanked
  $: queryResults = (rowsTouched, activeRanked
    ? (activeRanked.view || null)
    : (rankMode ? null : withoutWrongFirst(applyStrictResolutionToView(extensionModalView($results?.torrents), wantRes, strictResolutionActive), markedWrongFor(search))))
  $: lookup = (savedMediaRows.length || queryResults?.results?.length)
    ? promoteDownloadedModalRows(queryResults?.results || [], savedMediaRows)
    : queryResults?.results
  /** What was found after an extension broke off: under the rows that were there, so that none of them moves. */
  $: addedRows = (rowsTouched, extCutShort)
    ? rowsNotListed(activeRanked?.view, applyStrictResolutionToView(extensionModalView($results?.torrents), wantRes, strictResolutionActive)?.results)
        .filter((r) => !((SUPPORTS.isAndroid || SUPPORTS.isWebOS) && r?.kind === 'nzb'))
    : []
  // Private-tracker copies AutoGrab recorded for this episode. Never offered for download; the row only says they exist.
  $: privateCopies = privatelyAvailableFor($grabQueue, search?.media?.id, search?.episode)
  $: privateNote = privatelyAvailableNote(privateCopies)
  $: resolutionView = queryResults?.resolution

  // Prefer already-downloaded local/server copies first, then the ranked autoplay pick.
  $: best = savedMediaRows[0] || (!internetSelected ? null : (queryResults?.autoplay || null))

  $: lookupUsenet = queryResults?.usenetResults
  $: lookupDead = queryResults?.deadResults
  $: lookupUnmeasured = queryResults?.unmeasuredResults
  $: lookupForeign = queryResults?.foreignResults
  $: lookupPossible = queryResults?.possibleResults
  $: lookupPrivate = queryResults?.privateResults
  /**
   * Enabled and configured, the same test AutoGrab uses to decide an NZB is downloadable at all. The section's fold state keys
   * on it too, so the setup steps stay visible exactly while they are still needed.
   */
  $: usenetConfigured = usenetDownloadReady($settings.seasonal?.usenet)
  /**
   * The list's tabs (owner 2026-11-02: "4 stacked headers just dont look good"): the ladder, each section beside it, and every
   * release in one dense listing ("Raw list", like a Nyaa listing). Only tabs with rows show; a tab that empties falls back
   * to the ladder. Sections change only with a new request, so a row acted on stays in its tab.
   */
  let tab = 'main'
  /** The tabs in the "More" menu: the ones their own row has no room for (tabsRow.js `tabsoverflow`). @type {string[]} */
  let hiddenTabs = []
  $: activeTab = sectionTabs.find((t) => t.id === tab) || sectionTabs[0] || null
  $: allTabsFolded = sectionTabs.length > 1 && sectionTabs.every((t) => hiddenTabs.includes(t.id))
  $: moreItems = sectionTabs.filter((t) => hiddenTabs.includes(t.id)).map((t) => ({
    label: `${t.label} ${t.count}`,
    labelCSS: t.id === tab ? 'font-weight-bold text-white' : '',
    close: true,
    onSelect: () => selectTab(t.id, null)
  }))
  // Every row once (the server's Raw list); its columns sort here, on the viewer's click.
  // R11 / R534: Usenet is PC-only, so strip any `nzb` rows from Raw list on Android and webOS TV too.
  $: baseRawResults = (SUPPORTS.isAndroid || SUPPORTS.isWebOS)
    ? (queryResults?.rawResults || []).filter((r) => r?.kind !== 'nzb' && r?.wideSection !== 'usenet')
    : (queryResults?.rawResults || [])
  $: rawRows = [...((savedMediaRows.length || baseRawResults.length)
    ? promoteDownloadedModalRows(baseRawResults, savedMediaRows)
    : baseRawResults), ...addedRows]
  $: sectionTabs = [
    { id: 'main', label: 'Recommended', rows: [...(lookup || []), ...(lookupUnmeasured || []), ...addedRows] },
    ...(!SUPPORTS.isAndroid && !SUPPORTS.isWebOS ? [{ id: 'usenet', label: 'Usenet', rows: lookupUsenet }] : []),
    // Shown only when the episode has some (owner 2026-11-03: "shown after usenet if such torrents exist").
    { id: 'private', label: 'Private trackers', rows: lookupPrivate },
    { id: 'foreign', label: 'Other language', rows: lookupForeign },
    { id: 'possible', label: POSSIBLY_INACCURATE_TITLE, rows: lookupPossible },
    { id: 'dead', label: WORDS.nobodySharing, rows: lookupDead },
    { id: 'raw', label: 'Raw list', rows: rawRows }
  ].map((t) => ({ ...t, count: filterResults(t.rows || [], searchText)?.length || 0 }))
    .filter((t) => t.id === 'main' || t.count)
  $: if (!sectionTabs.some((t) => t.id === tab)) tab = 'main'
  /** The list that has just arrived (its `rankRun`): while the viewer is on the first tab and it is empty, the window opens on the
      first tab that has rows (tabsRow.js `openingTab`). Once per list; a viewer who chose a tab stays on it. */
  let openTabFor = 0
  $: if (openTabFor && $results?.resolved) {
    openTabFor = 0
    if (tab === 'main') tab = openingTab(sectionTabs)
  }

  /** @param {string} id @param {Event} e */
  function selectTab (id, e) {
    tab = id
    // A tab starts at its top, under the toolbar the tabs sit in.
    const scroller = /** @type {HTMLElement | null} */ ((e?.currentTarget || e?.target)?.closest?.('.overflow-y-scroll'))
    if (scroller) scroller.scrollTop = 0
  }

  /**
   * Batch-check TorBox cache status for every public torrent in the current results so cached
   * releases show an "⚡ Instant" chip (one batched API call per search, cached 60s in the worker).
   */
  /** @type {Record<string, boolean>} */
  let torboxCachedMap = {}
  let torboxCheckedKey = ''
  $: torboxActive = $settings.torboxEnabled !== false && Boolean(String($settings.torboxApiKey || '').trim())
  $: if (torboxActive && $results?.resolved && rawRows?.length) {
    fillTorboxCached(`${search?.media?.id}:${search?.episode}:${rawRows.length}`)
  } else if (!torboxActive && Object.keys(torboxCachedMap).length) {
    torboxCachedMap = {}
    torboxCheckedKey = ''
  }
  /** @param {string} key */
  async function fillTorboxCached (key) {
    if (torboxCheckedKey === key) return
    if (SUPPORTS.isTV && !TORRENT.isPortReady?.()) return
    torboxCheckedKey = key
    const hashes = [...new Set(
      rawRows
        .filter((r) => r && r.kind !== 'nzb' && !r.privateTracker && !r.source?.remote && !r.source?.managed)
        .map(scrapeableHash)
        .filter(Boolean)
    )]
    if (!hashes.length) return
    try {
      const res = await TORRENT.torboxCheckCached(hashes)
      if (torboxCheckedKey !== key) return
      torboxCachedMap = res && typeof res === 'object' ? res : {}
    } catch {
      if (torboxCheckedKey === key) torboxCheckedKey = ''
    }
  }
  /** @param {any} row */
  function isTorboxCached (row) {
    if (!torboxActive || !row || row.kind === 'nzb' || row.privateTracker || row.source?.remote || row.source?.managed) return false
    const h = scrapeableHash(row)
    return Boolean(h && torboxCachedMap[h])
  }

  /**
   * Fill the Raw list's Completed column, each release once per episode (owner 2026-11-02: "get the data on downloads"): one ask of the Nyaa
   * tracker for every torrent row without a count. Its `downloaded` is the number Nyaa lists (29 of 30 hashes equal, measured
   * 2026-11-02); a hash it does not know stays a dash. Only `downloads` is written: seeders and sections never move from this.
   */
  const downloadCounts = createDownloadCounts({ hashOf: scrapeableHash })
  $: if ($results?.resolved && rawRows?.length) fillCompleted(`${search?.media?.id}:${search?.episode}`)
  /** @param {string} key */
  async function fillCompleted (key) {
    downloadCounts.fill(key, rawRows)
    if (SUPPORTS.isTV && !TORRENT.isPortReady?.()) return
    const hashes = downloadCounts.take(rawRows)
    if (!hashes.length) return
    try {
      const result = await TORRENT.scrape(`completed-${Date.now()}`, hashes)
      const count = (v) => (v != null && v !== '' && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null)
      /** @type {Record<string, number>} */
      const byHash = {}
      for (const row of result || []) {
        const h = String(row.hash || row.infoHash || '').toLowerCase()
        const downloads = count(row.downloaded)
        if (h && downloads != null) byHash[h] = downloads
      }
      downloadCounts.found(key, byHash)
      // On the rows there are by now: the list can have been laid out again meanwhile, or be another episode's.
      if (search && key === `${search.media?.id}:${search.episode}` && downloadCounts.fill(key, rawRows)) rawRows = rawRows
    } catch (e) {
      console.warn('[completed] scrape failed', e)
      // A failed ask is not the answer for this episode: the next time its list is drawn the tracker is asked again. It left
      // dashes until another episode was opened (owner 2026-11-11: "doing anything as final is scary").
      downloadCounts.failed(key, hashes)
    }
  }

  /** Widths in rem; the name takes what is left (owner 2026-11-02: "sortable and resizable and also provide much space for title"). */
  const RAW_COLUMNS = [
    // Wide enough for the longest site name, "Anime Tosho", which was cut off to "Anime T…" at 7.5 (seen 2026-11-13).
    { key: 'source', label: 'Site', width: 9.5 },
    { key: 'title', label: 'Name' },
    { key: 'size', label: 'Size', num: true, width: 8 },
    { key: 'date', label: 'Date', num: true, width: 14 },
    { key: 'seeders', label: 'Seeders', num: true, width: 8 },
    { key: 'downloads', label: 'Times downloaded', num: true, width: 13 }
  ]
  const RAW_WIDTHS_KEY = 'shiro.rawListColumns'
  /** @type {Record<string, number>} column widths the viewer dragged, remembered on this device */
  let rawWidths = {}
  try { rawWidths = JSON.parse(localStorage.getItem(RAW_WIDTHS_KEY) || '{}') || {} } catch { rawWidths = {} }
  /** @param {{ key: string, width?: number }} col */
  const rawWidth = (col) => rawWidths[col.key] ?? col.width
  $: rawCols = RAW_COLUMNS.map((col) => col.width == null ? `minmax(${rawWidths.title ?? 20}rem, 1fr)` : `${rawWidth(col)}rem`).join(' ')

  /**
   * Drag a header's right edge to resize its column. The name column's drag sets its least width; the rest of the row is its.
   * @param {PointerEvent} e @param {{ key: string, width?: number }} col
   */
  function startRawResize (e, col) {
    e.preventDefault()
    e.stopPropagation()
    const cell = /** @type {HTMLElement} */ (e.currentTarget).parentElement
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    const startX = e.clientX
    const startW = cell.getBoundingClientRect().width / rem
    const move = (/** @type {PointerEvent} */ ev) => {
      const w = Math.max(col.key === 'title' ? 12 : 4, Math.min(60, startW + (ev.clientX - startX) / rem))
      rawWidths = { ...rawWidths, [col.key]: Math.round(w * 10) / 10 }
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      try { localStorage.setItem(RAW_WIDTHS_KEY, JSON.stringify(rawWidths)) } catch {}
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }
  /**
   * The same with the arrow keys, half a rem a press.
   * @param {KeyboardEvent} e @param {{ key: string, width?: number }} col
   */
  function keyRawResize (e, col) {
    const step = e.key === 'ArrowRight' ? 0.5 : e.key === 'ArrowLeft' ? -0.5 : 0
    if (!step) return
    e.preventDefault()
    e.stopPropagation()
    const cell = /** @type {HTMLElement} */ (e.currentTarget).parentElement
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 10
    const w = Math.max(col.key === 'title' ? 12 : 4, Math.min(60, cell.getBoundingClientRect().width / rem + step))
    rawWidths = { ...rawWidths, [col.key]: Math.round(w * 10) / 10 }
    try { localStorage.setItem(RAW_WIDTHS_KEY, JSON.stringify(rawWidths)) } catch {}
  }
  /** Newest first, like a Nyaa listing; a header click sorts by that column, again flips it. */
  let rawSort = { key: 'date', desc: true }
  /** Rows that came later stand at the end until the viewer sorts the list. */
  let rawAddedSorted = false
  $: if (!extCutShort) rawAddedSorted = false
  /** @param {string} key */
  function sortRaw (key) {
    rawAddedSorted = true
    rawSort = rawSort.key === key ? { key, desc: !rawSort.desc } : { key, desc: key !== 'title' && key !== 'source' }
  }
  /** @param {any} r @param {string} key */
  function rawValue (r, key) {
    if (key === 'date') return new Date(r.date).getTime() || 0
    if (key === 'source') return releaseHostLabel(r).toLowerCase()
    if (key === 'title') return String(r.title || '').toLowerCase()
    const n = Number(r[key])
    return Number.isFinite(n) ? n : -1
  }
  // (Only while it is looked at: it is every release there is.)
  $: sortedRaw = tab !== 'raw' ? [] : filterResults(rawRows, searchText).slice().sort((a, b) => {
    const later = rawAddedSorted ? 0 : Number(addedRows.includes(a)) - Number(addedRows.includes(b))
    if (later) return later
    const x = rawValue(a, rawSort.key)
    const y = rawValue(b, rawSort.key)
    const order = x < y ? -1 : x > y ? 1 : 0
    return rawSort.desc ? -order : order
  })
  let scraping = false
  /** Hashes measured this session: hash -> seeders. */
  let scrapedSeeders = {}

  function scrapePool () {
    return [...(queryResults?.rawResults || []), ...addedRows]
  }

  /**
   * One row's seeder badge, clicked. Scrapes that torrent alone, measured or not, since a stale count is as worth refreshing as
   * a missing one.
   * @param {Result} row
   */
  async function scrapeRow (row) {
    const hash = scrapeableHash(row)
    if (!hash) {
      toast.message("The seeders of this one can't be counted.")
      return
    }
    await scrapeHashes([hash], scrapePool(), { clicked: true })
  }

  /** @param {string[]} hashes @param {Result[]} pool @param {{ clicked?: boolean }} [opts] `clicked`: the viewer's badge click (R457) */
  async function scrapeHashes (hashes, pool, { clicked = false } = {}) {
    if (scraping || !hashes.length) return
    scraping = true
    try {
      if (clicked && SUPPORTS.isTV && !TORRENT.isPortReady?.()) {
        await ensureTorrentEngineStarted()
        await TORRENT.whenPortReady?.(10_000).catch(() => {})
      }
      const result = await TORRENT.scrape(`scrape-${Date.now()}`, hashes)
      const next = { ...scrapedSeeders }
      /** @type {Record<string, number | null>} */
      const leechers = {}
      /** @type {Record<string, number | null>} the swarm's completed count, as the tracker states it */
      const downloads = {}
      const count = (v) => (v != null && v !== '' && Number.isSafeInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null)
      for (const row of result || []) {
        const h = String(row.hash || row.infoHash || '').toLowerCase()
        // A tracker that gave no count leaves the hash unmeasured (the dash, never 0; owner: no made-up numbers).
        if (h) next[h] = count(row.complete ?? row.seeders)
        if (h) leechers[h] = count(row.incomplete ?? row.leechers)
        if (h) downloads[h] = count(row.downloaded ?? row.downloads)
      }
      scrapedSeeders = next
      // Saved, stamped (owner: "save the new seeders"): the next search of this episode starts from the hand check.
      const checkedAt = Date.now()
      saveSeederChecks(Object.fromEntries(hashes.filter((h) => next[h] != null).map((h) => [h, next[h]])), checkedAt)
      // Write the measurement onto the rows themselves: the seeder badge and the click's route read `seeders`. The row stays in
      // its section until the next request (owner 2026-11-01: rows never jump mid-action).
      for (const row of pool) {
        const h = String(row.hash || row.infoHash || '').toLowerCase()
        if (h && next[h] != null) {
          row.seeders = next[h]
          if (downloads[h] != null) row.downloads = downloads[h]
          if (hashes.includes(h)) row.seedersCheckedAt = checkedAt
        }
      }
      rowsTouched++
    } catch (e) {
      console.warn('[scrape] failed', e)
    } finally {
      scraping = false
    }
  }

  $: autoPlay(best, $results?.resolved, autoplayEnabled)

  let searchText = ''

  $: searchFoldKey = `${search?.media?.id ?? ''}:${search?.episode ?? ''}`
  // A new episode opens on the ladder.
  $: {
    searchFoldKey
    tab = 'main'
  }

  function refreshSearch () {
    if (remoteSourceSelected && $remoteServerEnabled) {
      refreshRemoteLibrary({ quiet: true }).catch(() => {})
    }
    if (!internetSelected) return
    if (rankMode) rankList({ ...search }, wantRes, { fresh: true })
    else loadExtensionSearch({ ...search }, { fresh: true, allowedKeys: selectedExtKeys.length > 0 ? selectedExtKeys : null })
  }

  // What the list is currently pinning to the top, and why. Recomputed on every write to
  // the affinity store so the button disappears the moment the preference is cleared.
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(
    search?.media?.id,
    $settings.seasonal?.perShow?.[search?.media?.id]?.preferredGroup
  ))
  $: learnedGroup = ($groupAffinityVersion, lastGroupFor(search?.media?.id))

  /**
   * Drop the learned group so this list ranks on quality alone.
   *
   * Deliberately does not touch a group set in Fix the search: that one is configuration,
   * and this button exists to undo an accidental click, not to erase settings. When both
   * are present, clearing the learned one changes nothing visible — so say so instead of
   * leaving the user to wonder why the order did not move.
   *
   * The open list never moves (owner 2026-11-05: "never jump mid-action"; rows never jump wins over the 11-04 reset re-ranking
   * at once): its rows keep their places and only stop saying "Last used" (`forgetLastUsedInPlace`), as a seeder check writes
   * onto its row. The next request (reopening the modal, another episode or resolution, Refresh) goes out without the group,
   * and that list is ordered without it. An installed extension's cards read the group themselves (TorrentCard `groupPref`).
   */
  function resetGroupPreference () {
    const was = learnedGroup?.group
    const had = clearGroup(search?.media?.id)
    if (!had) return
    if (forgetLastUsedInPlace(activeRanked?.view)) rowsTouched++
    const pinned = $settings.seasonal?.perShow?.[search?.media?.id]?.preferredGroup
    // Short click feedback (owner 2026-11-02: "we want visual feedback for things user clicked").
    if (pinned) toast.message(`${pinned} stays first because you chose it in Fix the search`)
    else toast.success(clearedGroupNotice(was))
  }

  /** @param {import('../../../../extensions').TorrentResult} result */
  // A clicked release is checked before the engine gets it (clickedRow.js): its own .torrent, proven by its hash, or its magnet.
  let starting = false
  /** A release whose link did not lead to it, or could not be read (clickedRow.js). */
  const LINK_NOT_CHECKED = 'Its link could not be checked or leads to a different file.'
  /** Why the last clicked release was not started (clickedRow.js `error`), for "Show error details". */
  let startError = ''
  function rowNotStarted () {
    toast.error('This download was not started', { description: 'Its link leads to a different file. Choose another one.', raw: startError, duration: 8_000 })
  }
  /**
   * The clicked release's link answered with a different file and the right release was started another way (clickedRow.js): said
   * once here, and on the release's row while the window lists it again (LinkNote.svelte). Owner 2026-11-11: not silent.
   * @param {{ mismatch?: import('@/modules/seasonal/grab/linkMismatch.js').LinkMismatch }} payload
   */
  function linkAnsweredWrong (payload) {
    if (!payload?.mismatch) return
    noteLinkMismatch(payload.mismatch)
    toast.warning(LINK_MISMATCH_LINE, { raw: mismatchDetail(payload.mismatch), duration: 10_000 })
  }

  $: tvAvailable = !SUPPORTS.isTV && $onlineTvDevices.length > 0
  $: tvTargetName = ($onlineTvDevices, getTargetTvName($tvCastTargetId))

  async function castResultToTv (result) {
    cancelOneShotAutoplay()
    if (starting || !tvAvailable) return
    if (result?.kind === 'offline' || result?.kind === 'localFile') {
      const matchingRemote = savedMediaRows.find((r) => r?.kind === 'remote' && r?.remoteEpisode)
      if (matchingRemote) {
        return castResultToTv(matchingRemote)
      }
      toast.message('Saved only on this device', { description: 'Pick a PC episode or streamable release to play on TV.' })
      return
    }
    if (result?.kind === 'remote' && result?.remoteEpisode) {
      starting = true
      try {
        const res = await castReleaseToTv({ result, media: search?.media, episode: search?.episode })
        if (res?.ok) close()
      } finally {
        starting = false
      }
      return
    }
    if (result?.kind === 'nzb') {
      toast.message('Usenet releases download on PC', { description: 'Pick a streamable release or saved PC episode to play directly on TV.' })
      return
    }
    starting = true
    const asked = askedEpisode(() => search)
    try {
      const served = rowDeliveryStage(result.delivery, { mediaId: asked.mediaId, episode: asked.episode })
      const payload = await clickedRowPayload(result)
      if (!payload?.id) {
        startError = `${payload?.error || 'rejected'} (${result.hash || 'no hash'}, ${result.link || 'no link'})`
        return rowNotStarted()
      }
      linkAnsweredWrong(payload)
      const isBytes = payload.id instanceof Uint8Array
      const res = await castReleaseToTv({
        result,
        media: asked.media,
        episode: asked.episode,
        payloadId: isBytes ? '' : payload.id,
        payloadBase64: isBytes ? bytesToBase64(payload.id) : '',
        served
      })
      if (res?.ok && asked.stillShown()) close()
    } finally {
      starting = false
    }
  }

  async function play (result) {
    cancelOneShotAutoplay()
    if (starting) return
    if (matchingLocalAudioTracks.length && autoSelectLocalAudio && search?.media?.id != null) {
      pendingAudioSelection.set({
        mediaId: Number(search.media.id),
        episode: resolvedEp(search.episode),
        autoSelect: true
      })
    } else {
      pendingAudioSelection.set(null)
    }
    if (tvAvailable && $tvCastBrowseMode) {
      return castResultToTv(result)
    }
    if (result?.kind === 'offline' && result?.offlineEpisode) {
      starting = true
      try {
        const res = await playRemoteEpisode(result.offlineEpisode, { media: search?.media, episode: search?.episode, navigate: true })
        if (res?.ok) close()
        else if (!res?.cancelled) toast.error('Could not open saved episode', { description: res?.error || 'Offline copy unavailable' })
      } finally {
        starting = false
      }
      return
    }
    if (result?.kind === 'localFile' && result?.localFilePath) {
      starting = true
      try {
        const res = await openLocalVideoInShiro(result.localFilePath, { media: search?.media, episode: resolvedEp(search?.episode), navigate: true })
        if (res?.ok) close()
        else if (!res?.cancelled) toast.error('Could not open local file', { description: res?.error || 'File may have been moved or deleted.' })
      } finally {
        starting = false
      }
      return
    }
    if (result?.kind === 'remote' && result?.remoteEpisode) {
      starting = true
      try {
        const res = await playRemoteEpisode(result.remoteEpisode, { media: search?.media, episode: search?.episode, navigate: true })
        if (res?.ok) close()
        else if (!res?.cancelled) toast.error('Could not stream from server', { description: res?.error || 'Server unreachable' })
      } finally {
        starting = false
      }
      return
    }
    const blocked = nzbRowBlocked(result, $settings.seasonal?.usenet)
    if (blocked) {
      nzbRefused(blocked, result)
      return
    }
    if (result?.kind === 'nzb') {
      if (SUPPORTS.isAndroid || SUPPORTS.isWebOS) {
        toast.message('Usenet is only available on PC.')
        return
      }
      queueNzb(result)
      return
    }
    if (SUPPORTS.isWebOS) {
      if ($remoteServerCanDownload) return queue(result, 'torrent')
      toast.info('Direct playback is not supported on this TV', {
        description: 'Pair with Shiro on your PC in Settings > Client to stream or download episodes.'
      })
      return
    }
    // The row's proven file is the one played, when the server named exactly one.
    const served = rowDeliveryStage(result.delivery, { mediaId: search?.media?.id, episode: search?.episode })
    // `listed`: this row is the release list's own; `add` does not ask the server about it again.
    const asked = { media: search?.media, episode: search?.episode, listed: true, ...(served?.paths.length ? { servedFiles: served.paths } : {}), ...(served ? { delivery: served } : {}) }
    const clicked = askedEpisode(() => search)
    starting = true
    let refusedLink = false
    await playRelease({
      check: () => clickedRowPayload(result).finally(() => { starting = false }),
      refused: (payload) => {
        refusedLink = true
        startError = `${payload?.error || 'rejected'} (${result.hash || 'no hash'}, ${result.link || 'no link'})`
        rowNotStarted()
      },
      start: (payload) => {
        linkAnsweredWrong(payload)
        const bytes = payload.id instanceof Uint8Array
        rememberPlayedFile(result.hash, asked, result.delivery)
        return add(bytes ? bytesToBase64(payload.id) : payload.id, asked, result.hash, undefined, bytes)
      },
      handedOver: () => {},
      started: () => {
        rememberTaken(clicked, result)
      }
    })
    if (!refusedLink && clicked.stillShown()) close()
  }

  /** A release that was really started: the show's group and the episode's release, for the next list. @param {{ mediaId: any, episode: any }} clicked @param {any} result */
  function rememberTaken (clicked, result) {
    rememberGroup(clicked.mediaId, result?.parseObject?.release_group, clicked.episode, releaseLineOf(result))
    const existingMagnets = cache.getEntry(caches.HISTORY, 'lastMagnet') || {}
    cache.setEntry(caches.HISTORY, 'lastMagnet', { ...existingMagnets, [clicked.mediaId]: namesOneEpisode(result) ? { ...(existingMagnets[clicked.mediaId] || {}), [`${clicked.episode}`]: result } : { [`batch`]: result } })
  }

  /**
   * The route a click on a row downloads by: the delivery setting AutoGrab's tie-break reads (`modalDeliveryRoute`). Right-click
   * on a card picks either route explicitly (owner 2026-11-01).
   */
  $: routeOf = (/** @type {any} */ result) => modalDeliveryRoute(result, {
    usenetReady: usenetConfigured,
    prefer: $settings.seasonal?.usenet?.preferDelivery,
    alive: swarmAlive(result)
  })

  /**
   * @param {import('../../../../extensions').TorrentResult} result
   * @param {'torrent' | 'nzb'} [route] the card's right-click choice; a click takes the delivery setting's route
   */
  async function queue (result, route = routeOf(result)) {
    cancelOneShotAutoplay()
    if (starting) return
    const release = rowPresses.take(`${search?.media?.id}:${search?.episode}:${resultKey(result)}`)
    if (!release) return
    try { await queueRow(result, route) } finally { release() }
  }

  /** @param {any} result @param {'torrent' | 'nzb'} route */
  async function queueRow (result, route) {
    // The link check and the served answer take seconds: the download belongs to the episode clicked, whatever the window shows by then.
    const clicked = askedEpisode(() => search)
    if ((SUPPORTS.isAndroid || SUPPORTS.isWebOS) && (route === 'nzb' || result?.kind === 'nzb')) {
      toast.message('Usenet is only available on PC.')
      return
    }
    const target = await chooseDownloadTarget({
      title: 'Where should this download?',
      message: `Save this release on your phone or send it to ${$remoteServerLabel || 'your PC'}?`
    })
    if (!target || target === 'none') return
    if (target === 'remote') {
      if (result?.privateTracker) return
      let served = null
      starting = true
      try { served = await handQueueDelivery(result) } catch { served = null }
      let payloadId = result?.link || null
      let payloadBase64 = null
      const fetched = await clickedRowPayload(result).finally(() => { starting = false })
      if (!fetched?.id) {
        startError = `${fetched?.error || 'rejected'} (${result.hash || 'no hash'}, ${result.link || 'no link'})`
        return rowNotStarted()
      }
      linkAnsweredWrong(fetched)
      if (fetched.id instanceof Uint8Array) payloadBase64 = bytesToBase64(fetched.id)
      else if (typeof fetched.id === 'string') payloadId = fetched.id
      const remotePayload = buildRemoteDownloadPayload({
        media: clicked.media,
        episode: clicked.episode,
        result,
        payloadId,
        payloadBase64,
        route: 'torrent',
        served
      })
      const res = await sendDownloadToRemote(remotePayload)
      if (res.ok && clicked.stillShown()) close()
      return
    }
    if (route === 'nzb' && result?.kind !== 'nzb') {
      if (!usenetConfigured) {
        usenetNotSetUp()
        return
      }
      queueNzb(result)
      return
    }
    const blocked = nzbRowBlocked(result, $settings.seasonal?.usenet)
    if (blocked) {
      nzbRefused(blocked, result)
      return
    }
    if (result?.kind === 'nzb') {
      queueNzb(result)
      return
    }
    if (!result?.link) return
    const isWholePackDownload = !$settings.torrentStreamedDownload && (
      result.type === 'batch' ||
      Number(result.episodesCovered) > 1 ||
      !namesOneEpisode(result)
    )
    const packBytes = Number(result.size) || 0
    if (isWholePackDownload && packBytes > 0) {
      const ctx = await gatherDownloadContext()
      if (needsPackConfirm(packBytes, { freeBytes: ctx.diskSpace?.free, totalBytes: ctx.diskSpace?.total, queuedBytes: ctx.queuedBytes })) {
        const displayTitle = result.title || anilistClient.title(search?.media) || 'Full pack'
        const decision = await confirmDownloadPlan({
          mode: 'pack',
          title: 'Download full pack?',
          packName: displayTitle,
          packSizeBytes: packBytes,
          targets: [{
            anilistId: search?.media?.id || 0,
            nextEpisode: search?.episode ?? 1,
            displayTitle,
            exactBytes: packBytes
          }],
          ...ctx
        })
        if (!decision?.confirmed) return
      }
    }
    // The row's own delivery: the files the server proved, as AutoGrab's served take stages them; when a served row
    // carries no `delivery` of its own, resolve from `/rank`'s pick or the episode's served answer (mirroring
    // `handQueueSelectionWithMeta` for NZBs, item 11.26). With the window's show and episode, the engine writes the proof when done.
    let served
    starting = true
    try { served = await handQueueDelivery(result) } catch { served = null }
    const asked = { media: clicked.media, episode: clicked.episode }
    const payload = await clickedRowPayload(result).finally(() => { starting = false })
    if (!payload.id) { startError = `${payload.error || 'rejected'} (${result.hash || 'no hash'}, ${result.link || 'no link'})`; return rowNotStarted() }
    linkAnsweredWrong(payload)
    const stageRes = await stage(payload.id, asked, result.hash, undefined, served?.episodes, served?.opts)
    if (!stageRes?.queued) return
    rememberTaken(clicked, result)
    toast.success('Queued for download')
    // A picked release ends the search (owner 2026-11-02: "after clicking an episode the modal should close").
    if (clicked.stillShown()) close()
  }

  /** One toast for every NZB action without a Usenet setup. */
  function usenetNotSetUp () {
    toast.warning("Usenet isn't set up", { description: 'Settings → Seasonal → Usenet' })
  }

  /**
   * A Usenet release this app cannot download (owner 2026-11-06: it stays listed, its card says why): the download is refused with the
   * card's words, and nothing is fetched.
   * @param {{ reason: string, label: string }} blocked `nzbRowBlocked` @param {any} result
   */
  function nzbRefused (blocked, result) {
    if (blocked.reason === 'usenet_not_ready') return usenetNotSetUp()
    if (blocked.reason === 'usenet_key_missing') return toast.error('Add your ameNZB key', { description: 'This download needs your ameNZB key in Settings → Seasonal → Usenet.' })
    toast.error("This can't be downloaded over Usenet", { description: 'Try another source instead.' })
  }

  /** Why a direct download could not finish, in words a user can act on (the main process's FAILURE_TEXT, usenetFetch.js). */
  const DIRECT_FAILURE = {
    no_provider: 'No Usenet account is set up.',
    no_folder: 'Choose a download folder first: Settings → Client → Download location.',
    login_refused: 'Your Usenet server refused the login. Check the user name and password.',
    incomplete: 'Parts of this download are no longer on your Usenet server.',
    corrupt: 'Part of this download arrived damaged.',
    no_space: 'Not enough free space on the disk.',
    cannot_write: "The file couldn't be saved in the download folder.",
    connection: "The connection to your Usenet server dropped or couldn't be made.",
    account_full: 'Your Usenet account has no free connections. Close other apps that use it, or lower Connections in Settings → Seasonal → Usenet.',
    site_unreachable: "The Usenet site this download comes from didn't answer properly. Try again later, or choose another download.",
    post_gone: 'The Usenet site no longer has this download. Choose another one.',
    episode_unclear: 'This download holds several videos, and none of them could be told to be this episode. Choose another download.',
    day_limit: 'Daily limit reached for this Usenet site. Try again tomorrow or pick another source.',
    needs_extraction: 'This download is packed like a zip file, which Shiro cannot unpack.',
    bad_nzb: "This Usenet download couldn't be read.",
    key_refused: 'The Usenet site did not accept your key. Check it in Settings → Seasonal → Usenet.',
    unsafe_file: 'This download holds a kind of file Shiro does not download.'
  }
  /** The failures a download program (SABnzbd / NZBGet) gets past: it repairs damaged or missing parts and unpacks archives. */
  const CLIENT_HELPS = new Set(['needs_extraction', 'incomplete', 'corrupt', 'no_provider'])

  /**
   * The built-in download with a progress notice the viewer can cancel from. Resolves with the main process's result.
   * @param {object} opts `seasonal:downloadNzbDirect` options
   * @param {string} title
   * @param {ReturnType<typeof openUsenetJob>} job the episode's place among the Usenet downloads (usenetJobs.js)
   */
  async function directDownload (opts, title, job) {
    let cancelled = false
    // The notice's Cancel button closes the notice itself; later progress must not bring it back.
    const action = { label: 'Cancel', onClick: () => { cancelled = true; job.stop() } }
    const toastId = toast.loading('Downloading from Usenet', { duration: Infinity, description: title, action })
    const result = await job.run(opts, (p) => {
      if (cancelled) return
      const description = p.waiting ? `${title}. Waits for another Usenet download to finish.` : p.total ? `${fastPrettyBytes(p.received)} of ${fastPrettyBytes(p.total)} (${Math.floor((p.received / p.total) * 100)}%)` : title
      toast.loading('Downloading from Usenet', { id: toastId, duration: Infinity, description, action })
    })
    toast.dismiss(toastId)
    // "Downloaded" only for a file the main process finished and checked (every part's checksum, the declared size) and renamed.
    if (result?.ok) toast.success('Downloaded', { description: result.leftOut ? `${title}. Some of its separate subtitle, font or audio files couldn't be downloaded.` : title })
    else if (result?.reason === 'aborted') toast.message('Download cancelled', { description: title })
    else toast.error("Usenet download didn't finish", { description: DIRECT_FAILURE[result?.reason] || DIRECT_FAILURE.connection })
    return result
  }

  /**
   * Take a Usenet result. Tries the built-in downloader first (no extra software or download client) and falls back to
   * SABnzbd / NZBGet only for the cases it does not handle (missing parts, archives). If neither route is available the user is
   * told what to install, and the best remaining torrent is offered so the episode is still reachable.
   * @param {import('../../../../extensions').TorrentResult} result
   */
  async function queueNzb (result) {
    const asked = askedEpisode(() => search)
    const usenet = $settings.seasonal?.usenet || {}
    // An index-served post carries its identity only: the link the app builds for its site, keyed with the user's key at fetch
    // time; a served row's own `nzbUrl` / `link` is never used (nzbDelivery.js, as AutoGrab's enqueue).
    const nzbUrl = nzbDownloadUrl(result, usenet)
    if (!nzbUrl) {
      // Only ameNZB needs the viewer's own key (usenetIndexers.js USENET_INDEXERS); plain words, no "indexer" (owner 2026-11-06).
      if (servedNzbIdentity(result.nzb)) toast.error('Add your ameNZB key', { description: 'This download needs your ameNZB key in Settings → Seasonal → Usenet.' })
      else toast.error("This can't be downloaded over Usenet", { description: 'Try another source instead.' })
      return
    }
    // One the app started by itself counts too: an episode is downloaded once.
    if (usenetJobOf(asked.mediaId, asked.episode)) return toast.message('This episode is already downloading')
    const key = usenetKey(nzbUrl, asked.mediaId, asked.episode)
    const release = usenetPresses.take(key)
    if (!release) return toast.message('This one is already downloading')
    try { await takeNzb(result, { asked, usenet, nzbUrl, key }) } finally { release() }
  }

  /** A post can hold several episodes, and each of them is a download of its own. */
  const usenetKey = (nzbUrl, mediaId, episode) => `${mediaId}:${episode}:${nzbUrl}`

  /** @param {any} result @param {{ asked: ReturnType<typeof askedEpisode>, usenet: any, nzbUrl: string, key: string }} o */
  async function takeNzb (result, { asked, usenet, nzbUrl, key }) {
    // The files AutoGrab would take of this post for this episode, never the whole post when it holds several episodes.
    const { selection, proven, span } = await handQueueSelectionWithMeta(result, asked.episode, activeRanked?.view?.pick ?? null)

    const providerSet = !!(String(usenet.provider?.host || '').trim() && String(usenet.provider?.user || '').trim())
    let direct = { ok: false, reason: 'no_provider' }
    if (providerSet) {
      // The folder torrents download into (Settings → Client → Download Location), never a temporary one: with none chosen the
      // download does not start and the viewer is told where to choose it.
      const destDir = String($settings.torrentPathNew || '').trim()
      if (!destDir) toast.error("Usenet download didn't start", { description: DIRECT_FAILURE.no_folder })
      if (!destDir) direct = { ok: false, reason: 'no_folder' }
      else {
        const job = openUsenetJob({ anilistId: asked.mediaId, episode: asked.episode, title: result.title })
        try {
          direct = await directDownload({
            nzbUrl,
            ...nzbFetchAuth(nzbUrl, usenet),
            provider: usenet.provider,
            destDir,
            name: result.title,
            ...(selection ? { selection } : {})
          }, result.title, job)
        } finally { job.close() }
      }
      if (direct?.ok) {
        // On the Library's list at once, so Home and automatic downloads know the episode is here (library/diskMap.js).
        recordDownloadedFile({
          path: direct.path,
          mediaId: asked.mediaId,
          episode: asked.episode,
          size: direct.bytes,
          ...(proven ? { proven: true } : {}),
          ...(span ? { span } : {})
        })
        rememberGroup(asked.mediaId, result?.parseObject?.release_group, asked.episode, releaseLineOf(result))
        if (asked.stillShown()) close()
        return
      }
      // A cancel is the viewer's choice: nothing else is tried.
      if (direct?.reason === 'aborted') return
    }

    const programSet = !!(String(usenet.clientUrl || '').trim() && String(usenet.clientApiKey || '').trim() && usenet.enabled)
    const nzb = { nzbUrl, selection, title: result.title, key, post: result.nzb, media: asked.media, episode: asked.episode }
    // No built-in download was tried (no Usenet account): the download program is the route the viewer set up for this copy.
    if (!providerSet && programSet) {
      await sendToDownloadProgram(nzb)
      return
    }

    // The window is closed or on another episode by now: the notice said what went wrong, and this list is not that episode's.
    if (!asked.stillShown()) return

    // The built-in download failed, or nothing is set up. The failure stays on screen with what the viewer can do next, and nothing
    // else starts by itself: the viewer picked this Usenet copy, and a different release starting silently would download something
    // they did not ask for (coordinator decision #135). The torrent and the download program each start only on a click.
    directFailure = {
      reason: direct?.reason || 'no_provider',
      detail: direct?.detail || '',
      title: result.title,
      torrent: (lookup || []).find((r) => r.kind !== 'nzb' && swarmAlive(r)) || null,
      // A post in which the episode cannot be told is no more this episode when the program brings it.
      nzb: programSet && direct?.reason !== 'episode_unclear' ? nzb : null
    }
  }

  /** The failed copy, on the viewer's click. @param {{ nzbUrl: string, selection: any, title: string, key: string }} nzb */
  async function sendFailedNzb (nzb) {
    const release = usenetPresses.take(nzb.key)
    if (!release) return
    try { await sendToDownloadProgram(nzb) } finally { release() }
  }

  /**
   * Hand a Usenet copy to the viewer's download program (SABnzbd / NZBGet), which can repair and unpack.
   * @param {{ nzbUrl: string, selection: any, title: string, post?: any, media?: any, episode?: number }} nzb
   */
  async function sendToDownloadProgram (nzb) {
    const usenet = $settings.seasonal?.usenet || {}
    const { nzbUrl, selection, title } = nzb
    const asked = askedEpisode(() => search)
    try {
      const res = await SEASONAL.enqueueNzb({
        ...usenetAppSignIn(usenet),
        category: usenet.category,
        nzbUrl,
        ...nzbFetchAuth(nzbUrl, usenet),
        name: title,
        ...(selection ? { selection } : {})
      })
      if (res?.ok) {
        toast.success('Sent to your Usenet app')
        await noteHandedOver(nzb, res.id)
        if (asked.stillShown()) {
          directFailure = null
          close()
        }
        return
      }
      debug('Usenet hand-off refused', res?.error)
      // What the Usenet site did (it refused the key, it does not answer) is not the Usenet app's.
      toast.error("Download couldn't start", { description: DIRECT_FAILURE[res?.reason] || plainUsenetError(res?.error), raw: res?.error })
    } catch (e) {
      debug('Usenet hand-off failed', e)
      toast.error("Download couldn't start", { description: plainUsenetError(e?.message || String(e)), raw: e })
    }
  }

  /**
   * Automatic downloads hear of a post handed to the Usenet app by hand, and do not fetch its episode as well (usenetJobs.js). With
   * automatic downloads off nothing would ask that app how it ended, so nothing is noted.
   */
  async function noteHandedOver (nzb, jobId) {
    const seasonal = $settings.seasonal || {}
    if (!seasonal.autoGrab) return
    const post = servedNzbIdentity(nzb.post)
    try {
      await recordHandedOver({ media: nzb.media, episode: nzb.episode, title: nzb.title, job: nzbJobOf({ client: seasonal.usenet?.client, id: jobId, post: post ? `nzb:${post.indexer}:${post.id}` : '' }) })
    } catch (e) { debug('a post handed over by hand was not noted', e) }
  }

  /**
   * The server's proven delivery for a torrent row queued by hand (`rowDeliveryStage` / `handQueueTorrentDelivery`):
   * the row's own `delivery`, else this list's `/rank` pick, else the episode's served answer (waited at most a few seconds).
   * @param {any} result
   */
  async function handQueueDelivery (result) {
    const target = { mediaId: search?.media?.id, episode: search?.episode }
    const direct = rowDeliveryStage(result?.delivery, target)
    if (direct) return direct
    if (!activeRanked) return null
    const pick = activeRanked?.view?.pick ?? null
    const fromPick = rowDeliveryStage(handQueueTorrentDelivery({ result, pick, episode: search?.episode }), target)
    if (fromPick) return fromPick
    if (!rankMode) return null
    const client = indexClient || releaseIndexClient()
    const ep = Number(search?.episode)
    if (!client || !result?.hash || !search?.media?.id || !Number.isInteger(ep) || ep < 0) return null
    const indexTarget = { anilistId: search.media.id, nextEpisode: ep }
    await Promise.race([client.prefetch(indexTarget), new Promise((resolve) => setTimeout(resolve, SERVED_ANSWER_WAIT_MS))])
    return rowDeliveryStage(handQueueTorrentDelivery({ result, pick, answer: client.answer(indexTarget), episode: target.episode }), target)
  }

  /**
   * What of a post queued by hand downloads (nzbDelivery.js `handQueueNzbSelection`): the files the server proved
   * for it (this list's pick, else the episode's served answer, read for at most a few seconds), else the asked episode's files.
   * @param {any} result
   */
  async function handQueueSelectionWithMeta (result, episode = search?.episode, pick = activeRanked?.view?.pick ?? null) {
    const epSearch = episode === search?.episode ? search : { ...search, episode }
    const ask = { item: result, episode, search: epSearch, pick }
    let selection = handQueueNzbSelection(ask)
    let rawServedFiles = null
    const post = servedNzbIdentity(result?.nzb)
    const samePost = (nzb) => {
      const other = servedNzbIdentity(nzb)
      return !!post && !!other && other.indexer === post.indexer && other.id === post.id
    }
    if (selection && 'files' in selection) {
      rawServedFiles = pick?.nzbSelectedFiles || pick?.files || null
    } else {
      const client = indexClient || releaseIndexClient()
      if (client && post) {
        const target = { anilistId: search?.media?.id, nextEpisode: Number(episode) }
        await Promise.race([client.prefetch(target), new Promise((resolve) => setTimeout(resolve, SERVED_ANSWER_WAIT_MS))])
        const ans = client.answer(target)
        selection = handQueueNzbSelection({ ...ask, answer: ans })
        if (selection && 'files' in selection && ans?.delivered?.via === 'usenet' && samePost(ans.usenet?.delivered?.nzb)) {
          rawServedFiles = ans.usenet?.delivered?.nzbSelectedFiles || null
        }
      }
    }
    const proven = Boolean(selection && 'files' in selection)
    const span = proven && rawServedFiles ? servedNzbSpan(rawServedFiles, episode) : null
    return { selection, proven, span }
  }

  /** Set when a Usenet result could not be downloaded by any configured route. */
  let directFailure = null

  /** Release whose third-party mirrors are being shown, and its links. */
  let mirrorFor = null
  let mirrors = []

  let groupModalOpen = false
  let groupModalName = ''
  let groupModalLoading = false
  let groupModalQueueing = false
  let groupModalQueuedCount = 0
  let groupModalScanned = 0
  let groupModalTotal = 0
  let groupModalToken = 0
  /** @type {Array<{ episode: number, result: any }>} */
  let groupEpisodeItems = []
  /** @type {Set<number>} */
  let groupSelectedEps = new Set()
  /** @type {Set<number>} */
  let groupDeselectedEps = new Set()
  $: groupSelectedBytes = groupEpisodeItems.reduce((sum, item) => (
    groupSelectedEps.has(item.episode) ? sum + (Number(item.result?.size) || 0) : sum
  ), 0)

  /** The Usenet download of the group window that runs now (usenetJobs.js). @type {ReturnType<typeof openUsenetJob> | null} */
  let activeGroupNzb = null

  function closeGroupModal () {
    groupModalToken += 1
    activeGroupNzb?.stop()
    activeGroupNzb = null
    groupModalOpen = false
    groupModalLoading = false
    groupModalQueueing = false
  }

  function toggleGroupEpisode (ep) {
    const next = new Set(groupSelectedEps)
    const nextDeselected = new Set(groupDeselectedEps)
    if (next.has(ep)) {
      next.delete(ep)
      nextDeselected.add(ep)
    } else {
      next.add(ep)
      nextDeselected.delete(ep)
    }
    groupSelectedEps = next
    groupDeselectedEps = nextDeselected
  }

  function selectAllGroupEpisodes () {
    groupDeselectedEps = new Set()
    groupSelectedEps = new Set(groupEpisodeItems.map((i) => i.episode))
  }

  function clearGroupEpisodesSelection () {
    groupDeselectedEps = new Set(groupEpisodeItems.map((i) => i.episode))
    groupSelectedEps = new Set()
  }

  async function openGroupEpisodes (seedResult, groupName) {
    cancelOneShotAutoplay()
    const cleanGroup = String(groupName || '').trim()
    if (!cleanGroup || !search?.media) return
    const token = ++groupModalToken
    groupModalOpen = true
    groupModalName = cleanGroup
    groupModalLoading = true
    groupModalQueueing = false
    groupModalQueuedCount = 0
    groupDeselectedEps = new Set()

    const seedEp = resolvedEp(search?.episode)
    const byEp = new Map()
    if (seedResult && !isBatchRow(seedResult) && !seedResult.privateTracker && seedResult.private !== true && seedResult.wideSection !== 'private') {
      byEp.set(seedEp, { episode: seedEp, result: seedResult })
    }
    const syncList = () => {
      const sorted = [...byEp.values()].sort((a, b) => a.episode - b.episode)
      groupEpisodeItems = sorted
      groupSelectedEps = new Set(sorted.map((i) => i.episode).filter((ep) => !groupDeselectedEps.has(ep)))
    }
    syncList()

    const airedMax = Math.max(
      seedEp,
      fileEpisode(Math.max(Number(getMediaMaxEp(search.media, true)) || 0, search.media.status === 'FINISHED' ? (Number(search.media.episodes) || 0) : 0), search.media.id)
    )
    const cap = Math.min(Math.max(airedMax, seedEp), 100)
    const first = firstEpisode(search.media.id)
    const startEp = airedMax > 100 ? Math.max(first, seedEp - 24) : first
    const endEp = airedMax > 100 ? Math.min(airedMax, startEp + 99) : cap
    const targetEps = []
    for (let ep = startEp; ep <= endEp; ep += 1) targetEps.push(ep)
    const withUsenet = !SUPPORTS.isAndroid && !SUPPORTS.isWebOS
    const wrongOf = (ep) => wrongHashesFor(search?.media?.id, ep) || []
    groupModalTotal = targetEps.length
    groupModalScanned = 0

    try {
      const activeClient = indexClient || releaseIndexClient()
      if (shiroSourceEnabled() && activeClient && search.media.id) {
        const checks = readSeederChecks()
        const CONCURRENCY = 6
        for (let i = 0; i < targetEps.length; i += CONCURRENCY) {
          if (token !== groupModalToken) return
          const slice = targetEps.slice(i, i + CONCURRENCY)
          await Promise.all(slice.map(async (ep) => {
            if (token !== groupModalToken) return
            if (ep === seedEp && byEp.has(ep)) {
              groupModalScanned += 1
              return
            }
            try {
              const res = await loadRankedModal({
                client: activeClient,
                anilistId: search.media.id,
                episode: ep,
                totalEpisodes: Number(search.media?.episodes) || null,
                titles: [search.media?.title?.english, search.media?.title?.romaji, search.media?.title?.userPreferred].filter(Boolean),
                resolution: wantRes,
                strictResolution: strictResolutionActive,
                seasonal: $settings.seasonal,
                app: $settings,
                checks,
                maxAsks: 1,
                stillWanted: () => token === groupModalToken
              })
              if (token !== groupModalToken) return
              const view = res?.view || res
              const bestRow = pickBestGroupRowForEpisode(groupPoolOf(view, { withUsenet }), cleanGroup, { resolution: wantRes, strictResolution: strictResolutionActive, wrong: wrongOf(ep) })
              if (bestRow) byEp.set(ep, { episode: ep, result: bestRow })
            } catch {} finally {
              groupModalScanned += 1
            }
          }))
          if (token !== groupModalToken) return
          syncList()
        }
      } else {
        // Extension-only mode: normalize structured `list()` extensions per episode through `buildExtRanked`
        // (preserving adult/private/foreign/rejected filters, sequel episode mapping, and proven delivery),
        // and only fall back to flat title parsing for unstructured `getTorrentResults` extensions.
        const rawQueries = await getTorrentResults({
          media: search.media,
          batch: false,
          resolution: strictResolutionActive ? wantRes : '',
          allowedKeys: selectedExtKeys
        })
        if (token !== groupModalToken) return
        const flat = []
        if (rawQueries) {
          for (const [, ext] of rawQueries) {
            try {
              const resolved = await ext.promise
              const arr = Array.isArray(resolved) ? resolved : (resolved?.results || [])
              for (const item of arr) {
                if (!item || item.privateTracker || item.private === true) continue
                flat.push(item.type === 'batch' ? { ...item, batch: true } : item)
              }
            } catch {}
          }
        }
        const applyStructuredListForEp = (ep, listRes) => {
          if (!listRes?.list) return
          const built = buildExtRanked({
            list: listRes.list,
            scrapedChecks: listRes.scrapedChecks || {},
            localRows: [],
            request: { media: search.media, episode: ep },
            resolution: wantRes
          }, wantRes)
          const view = built?.view
          if (!view) return
          const bestRow = pickBestGroupRowForEpisode(groupPoolOf(view, { withUsenet }), cleanGroup, { resolution: wantRes, strictResolution: strictResolutionActive, wrong: wrongOf(ep) })
          if (bestRow) byEp.set(ep, { episode: ep, result: bestRow })
        }
        const seedListRes = await getExtensionListResults({
          media: search.media,
          episode: seedEp,
          resolution: strictResolutionActive ? wantRes : '',
          allowedKeys: selectedExtKeys
        }).catch(() => null)
        if (token !== groupModalToken) return
        if (seedListRes?.hasListSource && seedListRes?.list) {
          if (!byEp.has(seedEp)) applyStructuredListForEp(seedEp, seedListRes)
          groupModalScanned = byEp.has(seedEp) ? 1 : 0
          syncList()
          const restEps = targetEps.filter((ep) => ep !== seedEp)
          const LIST_CONCURRENCY = 6
          for (let i = 0; i < restEps.length; i += LIST_CONCURRENCY) {
            if (token !== groupModalToken) return
            const chunk = restEps.slice(i, i + LIST_CONCURRENCY)
            await Promise.all(chunk.map(async (ep) => {
              if (token !== groupModalToken) return
              try {
                const epListRes = await getExtensionListResults({
                  media: search.media,
                  episode: ep,
                  resolution: strictResolutionActive ? wantRes : '',
                  allowedKeys: selectedExtKeys
                }).catch(() => null)
                if (token !== groupModalToken || !epListRes?.list) return
                applyStructuredListForEp(ep, epListRes)
              } finally {
                groupModalScanned += 1
              }
            }))
            if (token !== groupModalToken) return
            syncList()
          }
        }
        if (flat.length) {
          const parsed = await anitomyscript(flat.map((r) => r.title || ''))
          if (token !== groupModalToken) return
          const enriched = flat.map((r, idx) => ({ ...r, parseObject: r.parseObject || parsed[idx] || {} }))
          const fixes = $settings.seasonal?.perShow?.[search.media.id]
          const shift = fixes?.episodeNumbering === 'offset' ? Number(fixes.episodeOffset) || 0 : 0
          const found = collectGroupEpisodesFromList(enriched, cleanGroup, { resolution: wantRes, strictResolution: strictResolutionActive, maxEpisode: Math.max(airedMax, 200), minEpisode: first, shift, wrongOf })
          for (const entry of found) {
            if (!byEp.has(entry.episode)) byEp.set(entry.episode, entry)
          }
        }
        groupModalScanned = groupModalTotal
        syncList()
      }
    } finally {
      if (token === groupModalToken) groupModalLoading = false
    }
  }

  async function downloadSelectedGroupEpisodes () {
    if (groupModalQueueing) return
    const chosen = groupEpisodeItems.filter((item) => groupSelectedEps.has(item.episode))
    if (!chosen.length) return
    groupModalQueueing = true
    groupModalQueuedCount = 0
    const runToken = groupModalToken
    const target = await chooseDownloadTarget({
      title: `Download ${chosen.length} episode${chosen.length === 1 ? '' : 's'} from ${groupModalName}`,
      message: `Save these episodes on your phone or send them to ${$remoteServerLabel || 'your PC'}?`
    })
    if (runToken !== groupModalToken) return
    if (!target || target === 'none') { groupModalQueueing = false; return }
    const asked = askedEpisode(() => search)
    const cleanGroup = groupModalName
    let queued = 0
    let abortedByUser = false
    /** The episodes that were not queued, and why, in plain words. @type {Array<{ episode: number, why: string }>} */
    const missed = []
    /** One more was taken. The group is the show's from the first that really was. @param {{ episode: number, result: any }} item */
    const took = (item) => {
      if (!queued) rememberGroup(asked.mediaId, cleanGroup, item.episode, releaseLineOf(item.result))
      queued += 1
      groupModalQueuedCount = queued
    }
    try {
      for (const item of chosen) {
        if (runToken !== groupModalToken || !groupModalOpen) { abortedByUser = true; break }
        const res = item.result
        const ep = item.episode
        const miss = (/** @type {string} */ why) => { missed.push({ episode: ep, why }) }
        if (!res) continue
        const served = rowDeliveryStage(res.delivery, { mediaId: asked.mediaId, episode: ep })
        if (target === 'remote') {
          if (res.kind === 'nzb') { miss('Usenet downloads can only be started on the PC.'); continue }
          if (res.privateTracker) { miss('Downloads from a private tracker cannot be sent to another device.'); continue }
          let payloadId = res.link || null
          let payloadBase64 = null
          const fetched = await clickedRowPayload(res).catch(() => null)
          if (runToken !== groupModalToken || !groupModalOpen) { abortedByUser = true; break }
          if (!fetched?.id) { miss(LINK_NOT_CHECKED); continue }
          linkAnsweredWrong(fetched)
          if (fetched.id instanceof Uint8Array) payloadBase64 = bytesToBase64(fetched.id)
          else if (typeof fetched.id === 'string') payloadId = fetched.id
          const remotePayload = buildRemoteDownloadPayload({
            media: asked.media,
            episode: ep,
            result: res,
            payloadId,
            payloadBase64,
            route: 'torrent',
            served
          })
          // (What was sent and what was not is said once, at the end.)
          const sent = await sendDownloadToRemote(remotePayload, { quiet: true })
          if (sent?.ok) took(item)
          else miss(sent?.error || 'It could not be sent.')
          continue
        }
        if (res.kind === 'nzb' || routeOf(res) === 'nzb') {
          if (SUPPORTS.isAndroid || SUPPORTS.isWebOS) { miss('Usenet is only available on PC.'); continue }
          const usenet = $settings.seasonal?.usenet || {}
          const blocked = usenetConfigured ? nzbRowBlocked(res, usenet) : { label: DIRECT_FAILURE.no_provider }
          if (blocked) { miss(blocked.label); continue }
          const nzbUrl = nzbDownloadUrl(res, usenet)
          if (!nzbUrl) { miss("This can't be downloaded over Usenet."); continue }
          const release = usenetPresses.take(usenetKey(nzbUrl, asked.mediaId, ep))
          if (!release || usenetJobOf(asked.mediaId, ep)) { // it is downloading already
            release?.()
            miss('It is already downloading.')
            continue
          }
          try {
            let why = DIRECT_FAILURE.no_provider
            const { selection, proven, span } = await handQueueSelectionWithMeta(res, ep, null)
            const providerSet = !!(String(usenet.provider?.host || '').trim() && String(usenet.provider?.user || '').trim())
            const programSet = !!(String(usenet.clientUrl || '').trim() && String(usenet.clientApiKey || '').trim() && usenet.enabled)
            let handedOk = false
            let isUnclear = false
            if (providerSet) {
              const destDir = String($settings.torrentPathNew || '').trim()
              if (destDir) {
                const job = openUsenetJob({ anilistId: asked.mediaId, episode: ep, title: res.title || cleanGroup })
                activeGroupNzb = job
                let cancelledThis = false
                const label = `Episode ${ep} (${queued + 1}/${chosen.length})`
                const toastId = toast.loading(`Downloading ${label} from Usenet`, {
                  duration: Infinity,
                  description: res.title || cleanGroup,
                  action: {
                    label: 'Cancel',
                    onClick: () => {
                      cancelledThis = true
                      abortedByUser = true
                      job.stop()
                    }
                  }
                })
                const onProgress = (p) => {
                  if (cancelledThis) return
                  const desc = p.waiting ? 'Waits for another Usenet download to finish' : p.total
                    ? `${fastPrettyBytes(p.received)} of ${fastPrettyBytes(p.total)} (${Math.floor((p.received / p.total) * 100)}%)`
                    : (res.title || cleanGroup)
                  toast.loading(`Downloading ${label} from Usenet`, { id: toastId, duration: Infinity, description: desc })
                }
                let direct = null
                try {
                  direct = await job.run({
                    nzbUrl,
                    ...nzbFetchAuth(nzbUrl, usenet),
                    provider: usenet.provider,
                    destDir,
                    name: res.title,
                    ...(selection ? { selection } : {})
                  }, onProgress)
                } finally {
                  job.close()
                  toast.dismiss(toastId)
                  if (activeGroupNzb === job) activeGroupNzb = null
                }
                why = DIRECT_FAILURE[direct?.reason] || DIRECT_FAILURE.connection
                isUnclear = direct?.reason === 'episode_unclear'
                // A file that finished is in the folder, so it goes on the Library's list also when the viewer stopped the rest meanwhile.
                if (direct?.ok) {
                  recordDownloadedFile({
                    path: direct.path,
                    mediaId: asked.mediaId,
                    episode: ep,
                    size: direct.bytes,
                    ...(proven ? { proven: true } : {}),
                    ...(span ? { span } : {})
                  })
                  handedOk = true
                }
                if (cancelledThis || direct?.reason === 'aborted' || runToken !== groupModalToken || !groupModalOpen) {
                  if (handedOk) took(item)
                  abortedByUser = true
                  break
                }
              } else why = DIRECT_FAILURE.no_folder
            }
            if (!handedOk && programSet && !isUnclear) {
              const sent = await SEASONAL.enqueueNzb({
                ...usenetAppSignIn(usenet),
                category: usenet.category,
                nzbUrl,
                ...nzbFetchAuth(nzbUrl, usenet),
                name: res.title,
                ...(selection ? { selection } : {})
              }).catch(() => null)
              handedOk = !!sent?.ok
              if (handedOk) await noteHandedOver({ post: res.nzb, media: asked.media, episode: ep, title: res.title }, sent.id)
              else why = DIRECT_FAILURE[sent?.reason] || plainUsenetError(sent?.error)
            }
            if (handedOk) took(item)
            else miss(why)
          } finally { release() }
          continue
        }
        if (!res.link) { miss('This download has no link.'); continue }
        const payload = await clickedRowPayload(res).catch(() => ({ id: null }))
        if (runToken !== groupModalToken || !groupModalOpen) { abortedByUser = true; break }
        if (!payload?.id) { miss(LINK_NOT_CHECKED); continue }
        linkAnsweredWrong(payload)
        const stagedRes = await stage(payload.id, { media: asked.media, episode: ep }, res.hash, undefined, served?.episodes, served?.opts)
        if (!stagedRes?.queued) { abortedByUser = true; break } // the viewer closed the question about the folder or mobile data
        took(item)
      }
      if (abortedByUser) {
        if (queued > 0) toast.message(`Stopped after ${queued} episode${queued === 1 ? '' : 's'} from ${cleanGroup}`)
        else toast.message('Download cancelled')
      } else {
        const words = groupQueuedWords({ queued, missed, group: cleanGroup })
        if (!missed.length) toast.success(words.title)
        else toast[queued ? 'warning' : 'error'](words.title, { description: words.description, duration: 15_000 })
        if (queued > 0) {
          closeGroupModal()
          if (asked.stillShown()) close()
        }
      }
    } finally {
      // Stopped and opened again, the window may be at the next one by now.
      if (runToken === groupModalToken) groupModalQueueing = false
    }
  }

  /**
   * The release's own direct-download mirrors. A row with none still offers its listing page.
   * @param {any} result
   */
  function openMirrors (result) {
    cancelOneShotAutoplay()
    mirrorFor = result
    mirrors = rowMirrors(result)
  }

  /**
   * Hand a third-party URL to the system browser.
   *
   * Never opened in-app. These are file hosts we do not control and cannot vouch for —
   * the user's browser has the ad-blocking, sandboxing and phishing protection that an
   * Electron window does not, and the warning above the list says so before they click.
   * @param {string} url
   */
  function openExternal (url) {
    if (SUPPORTS.isTV) return
    if (!/^https?:\/\//i.test(String(url || ''))) return
    COMMON.openURI(url)
    mirrorFor = null
  }
  $: { searchFoldKey; directFailure = null }

  // Never a TV, whatever its window's width: the remote's toolbar keeps the full Autoplay button.
  $: mobileToolbar = $phoneLayout && !SUPPORTS.isTV
  $: serverSlot = mobileToolbar && serverOptions.length > 1

  let moreSheetOpen = false
  let episodeMenuOpen = false
  let episodeCustomEditing = false
  let episodeTriggerEl = null
  let episodeInputEl = null
  let episodeMenuEl = null
  let episodeMenuStyle = ''
  let unregEpBack = null

  $: episodeDisabled = (!search?.episode && search?.episode !== 0) || movie
  $: episodeMaxChoice = Math.max(
    1,
    ($episodeZeroVersion, fileEpisode(Math.max(Number(getMediaMaxEp(search?.media)) || 0, Number(search?.media?.episodes) || 0), search?.media?.id)),
    Number(episodeSearch) || 1
  )
  $: episodeChoices = (() => {
    const first = episodeSearch === 0 ? 0 : ($episodeZeroVersion, firstEpisode(search?.media?.id))
    const cur = Math.max(first, Number(episodeSearch) || first)
    const max = Math.min(episodeMaxChoice, maxEpisode)
    if (max <= 250) {
      return Array.from({ length: max - first + 1 }, (_, i) => i + first)
    }
    const start = Math.max(first, cur - 100)
    const end = Math.min(max, start + 199)
    const list = []
    if (start > first) list.push(first)
    for (let ep = start; ep <= end; ep++) list.push(ep)
    if (end < max) list.push(max)
    return list
  })()

  function onEpisodeMenuWindowKeydown (e) {
    if (!episodeMenuOpen) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      closeEpisodeMenu()
      episodeTriggerEl?.focus?.()
    }
  }

  function closeEpisodeMenu () {
    if (!episodeMenuOpen) return
    episodeMenuOpen = false
    window.removeEventListener('keydown', onEpisodeMenuWindowKeydown, true)
    unregEpBack?.()
    unregEpBack = null
  }

  function positionEpisodeMenu () {
    if (!episodeMenuOpen || mobileToolbar || !episodeTriggerEl) return
    const rect = episodeTriggerEl.getBoundingClientRect()
    const pad = 10
    const menuW = 180
    const menuH = Math.min(340, window.innerHeight - pad * 2)
    const left = Math.min(Math.max(pad, rect.left), Math.max(pad, window.innerWidth - menuW - pad))
    const fitsBelow = rect.bottom + 6 + menuH <= window.innerHeight - pad
    const top = fitsBelow ? rect.bottom + 6 : Math.max(pad, rect.top - menuH - 6)
    episodeMenuStyle = `left: ${Math.round(left)}px; top: ${Math.round(top)}px;`
  }

  async function enterCustomEpisodeInput () {
    closeEpisodeMenu()
    if (SUPPORTS.isTV) return
    cancelOneShotAutoplay()
    episodeCustomEditing = true
    await tick()
    episodeInputEl?.focus?.()
    episodeInputEl?.select?.()
  }

  async function onEpisodeTriggerClick () {
    if (episodeDisabled) return
    cancelOneShotAutoplay()
    // Second click while the dropdown is open switches directly into custom numeric input (non-TV only, avoiding TV IME trap).
    if (episodeMenuOpen) {
      if (SUPPORTS.isTV) {
        closeEpisodeMenu()
        return
      }
      await enterCustomEpisodeInput()
      return
    }
    episodeMenuOpen = true
    if (!mobileToolbar) {
      window.addEventListener('keydown', onEpisodeMenuWindowKeydown, true)
      unregEpBack?.()
      unregEpBack = registerBackOverlay(() => {
        if (!episodeMenuOpen) return false
        closeEpisodeMenu()
        return true
      })
    }
    await tick()
    positionEpisodeMenu()
    const activeOpt = episodeMenuEl?.querySelector('.ep-opt.active') || episodeMenuEl?.querySelector('.ep-opt')
    activeOpt?.scrollIntoView({ block: 'center' })
    if (SUPPORTS.isTV || document.activeElement === episodeTriggerEl) {
      activeOpt?.focus?.({ preventScroll: true })
    }
  }

  function pickEpisode (ep) {
    closeEpisodeMenu()
    episodeCustomEditing = false
    const val = Math.max(0, Math.min(maxEpisode, Math.floor(Number(ep))))
    if (!Number.isFinite(val)) return
    episodeSearch = val
    if (search && search.episode !== val) search.episode = val
  }

  function episodeInput ({ target }) {
    if (String(target.value ?? '').trim() === '') return
    const episode = Math.floor(Number(target.value))
    const episodeValue = Math.max(0, episode > maxEpisode ? maxEpisode : episode)
    if (episodeSearch === episodeValue) {
      target.value = episodeValue
      episodeSearch = episodeValue
      updateEpisode(episodeValue)
    } else if (episode || episode === 0) {
      target.value = episodeValue
      episodeSearch = episodeValue
      updateEpisode(episodeValue)
    }
  }

  function episodeCommitCustom (target) {
    const raw = String(target?.value ?? '').trim()
    if (raw !== '') {
      const episode = Math.floor(Number(raw))
      if (Number.isFinite(episode)) {
        const val = Math.max(0, Math.min(maxEpisode, episode))
        episodeSearch = val
        if (search && search.episode !== val) search.episode = val
      }
    }
    episodeCustomEditing = false
  }

  function episodeBlur ({ target }) {
    if (String(target.value ?? '').trim() === '') {
      target.value = episodeSearch ?? ''
    }
    episodeCommitCustom(target)
  }

  function onEpisodeInputKeydown (e) {
    if (e.key === 'Enter') {
      e.preventDefault()
      episodeCommitCustom(e.currentTarget)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      episodeCustomEditing = false
    }
  }

  function cancelOneShotAutoplay () {
    if (!autoplayArmed) return
    autoplayArmed = false
    autoplayCountdown.pause()
  }

  function autoPlayToggle() {
    if (autoplayOn) {
      autoplayCountdown.pause()
      autoplayArmed = false
      $settings.rssAutoplay = false
    } else {
      // Enable for new searches only — never auto-launch the currently open results list.
      autoplayArmed = false
      $settings.rssAutoplay = true
    }
  }

  function onControlsPointerDown (e) {
    // Tapping empty space in the header blurs any focused input or button so users can easily deselect on touch.
    const active = document.activeElement
    if (!active || active === document.body) return
    const target = e.target
    if (target instanceof Element && target.closest('input, textarea, button, [role="button"], .nd-panel')) return
    if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.closest?.('.controls')) {
      active.blur?.()
    }
  }

  onDestroy(() => {
    autoplayCountdown.pause()
    clearTimeout(airDayTimer)
    clearPendingSwrUpdate()
    window.removeEventListener('keydown', onEpisodeMenuWindowKeydown, true)
    unregEpBack?.()
    unregEpBack = null
    $results = {}
    search = null
    best = null
    rankRun++
    extListRun++
    extListPayload = null
    extRanked = null
    extProgress = null
    extStreaming = false
    errorCardOnly = false
  })
</script>
<div bind:this={containerEl}>
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div class='controls w-full bg-dark-light position-sticky top-0 z-10 pt-md-wh-20 pb-5 px-30 mb-10' on:pointerdown={onControlsPointerDown}>
    <div class='d-flex align-items-center release-header-row'>
      <h3 class='mb-0 font-weight-bold text-white title mr-5 font-scale-40' use:cutText>{anilistClient.title(search?.media)}</h3>
      <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon mt-20 ml-auto flex-shrink-0 release-close-btn' aria-label='Close' use:click={close}><X size='1.7rem' strokeWidth='2.3'/></button>
      <div class='position-absolute top-0 left-0 w-full h-full z--1 pointer-events-none'>
        <div class='position-absolute w-full h-full overflow-hidden' >
          <!-- Widest artwork first (owner 2026-11-02: "the image in the background is low quality"). The header is ~1440 device px wide:
               AniList's banner is 1900 and TVDB fanart (via ani.zip) 1920, Kitsu's cover original 1400-3000 wide, while a trailer frame
               is 1280, an episode still 640 and the poster 460, each stretched across it. -->
          <SmartImage class='img-cover w-full h-full' images={[
            search.media.bannerImage,
            () => getAniMappings(search.media.id).then(mappings => mappings?.images?.find(image => image?.coverType === 'Fanart')?.url),
            () => getKitsuMappings(search.media.id).then(metadata =>
              [metadata?.included?.[0]?.attributes?.coverImage?.original,
              metadata?.included?.[0]?.attributes?.coverImage?.large]),
            ...(search.media.trailer?.id ? [
              `https://i.ytimg.com/vi/${search.media.trailer.id}/maxresdefault.jpg`,
              `https://i.ytimg.com/vi/${search.media.trailer.id}/hqdefault.jpg`] : []),
            () => getEpisodeMetadataForMedia(search.media).then(metadata => metadata?.[1]?.image),
            search.media.coverImage?.extraLarge && !/no_image|\/default\.jpg$/i.test(search.media.coverImage.extraLarge) ? search.media.coverImage.extraLarge : null]}
          />
        </div>
        <div class='position-absolute top-0 left-0 w-full h-full' style='background: var(--torrent-banner-gradient)' />
      </div>
    </div>
    <div class='input-group mt-20 h-40 long-input z-11 position-relative'>
      <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-muted h-full pl-10 pointer-events-none' />
      <input
        type='search'
        class='ui-input pl-40 pr-35 h-40 text-truncate release-filter-input'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder={SUPPORTS.isTV ? 'Filter releases…' : WORDS.filterOrPaste}
        bind:value={searchText}
        on:focus={cancelOneShotAutoplay}
        on:paste={(e) => {
          const pasted = e?.clipboardData?.getData?.('text/plain') || ''
          if (!isDownloadLinkText(pasted)) return
          e.preventDefault()
          searchText = ''
          openPastedDownloadLink(pasted)
        }} />
      {#if searchText}
        <button type='button' class='ui-btn ui-btn-ghost ui-btn-icon release-filter-clear position-absolute z-10' aria-label='Clear filter' use:click={() => { searchText = '' }}>
          <X size='1.5rem' strokeWidth='2.5' />
        </button>
      {/if}
    </div>
    <!-- A phone (max-width 575px) wraps the toolbar to two rows. Several servers: the server chooser takes the wide first slot that
         Autoplay has on a wider window, beside Episode and a compact Autoplay; the tabs share the second row with the right-hand
         controls. One server: Episode, Autoplay and the right-hand controls share the first row, and the tabs get the whole second. -->
    <div class='toolbar-row d-flex flex-nowrap align-items-center mt-10' class:server-slot={serverSlot} use:tabsRow on:tabsoverflow={(e) => { hiddenTabs = e.detail.hidden }}>
      <div class='toolbar-left d-flex align-items-center flex-shrink-0'>
        {#if serverSlot}
          <div class='d-flex align-items-center position-relative mr-5 source-picker-wrap source-picker-wide' use:hoverTip={sourceTriggerTip}>
            <NestedDropdown direction='bottom' panelHeightPadding={1.5} compact alignStart={true} items={sourceMenuItems}>
              <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-quiet w-full control text-left pointer position-relative source-picker-btn' aria-label='Choose servers: {sourceTriggerTip}'>
                <Server size='2.4rem' class='position-absolute z-10 text-muted pl-10 pointer-events-none' style='left: 0;' />
                <span class='source-picker-label' use:cutText>{sourceTriggerLabel}</span>
                <ChevronDown class='flex-shrink-0 text-muted' size='1.6rem' />
              </button>
            </NestedDropdown>
          </div>
        {/if}
        {#if !mobileToolbar}
          <div class='d-flex align-items-center mr-5 autoplay-wrap' use:hoverTip={autoplayCounting ? `Autoplay in ${countdown}s (click to cancel)` : $settings.rssAutoplay ? 'Autoplay: on for new searches' : 'Autoplay: off'}>
            <Timer size='2.4rem' class='position-absolute z-10 pl-10 pointer-events-none {autoplayOn ? `text-white` : `text-muted`}' />
            <button data-focus-tier='flat' type='button' data-dpad-entry class='ui-btn ui-btn-quiet w-full pointer control autoplay-btn' class:active={autoplayOn} aria-pressed={autoplayOn} use:click={() => autoPlayToggle()}>
            <span class='autoplay-btn-label'>
              {#if autoplayCounting}
                Autoplay in {countdown}
              {:else if autoplayOn}
                Autoplay: on
              {:else}
                Autoplay: off
              {/if}
            </span>
            </button>
          </div>
        {/if}
        <div class='d-flex align-items-center position-relative mr-5 episode-num-wrap'>
          {#if episodeCustomEditing && !episodeDisabled}
            <span class='ep-prefix position-absolute z-10 text-muted pointer-events-none' aria-hidden='true'>Ep</span>
            <input bind:this={episodeInputEl} type='number' aria-label='Episode' inputmode='numeric' pattern='[0-9]*' max={maxEpisode} class='ui-input pl-35 control ep-custom-input' placeholder='1' step='1' value={episodeSearch} on:focus={cancelOneShotAutoplay} on:input={episodeInput} on:blur={episodeBlur} on:keydown={onEpisodeInputKeydown} />
          {:else}
            <button
              bind:this={episodeTriggerEl}
              data-focus-tier='flat'
              type='button'
              class='ui-btn ui-btn-quiet control pointer ep-picker-btn'
              aria-label='Episode {episodeSearch ?? 1}'
              aria-haspopup='listbox'
              aria-expanded={episodeMenuOpen}
              disabled={episodeDisabled}
              on:click={onEpisodeTriggerClick}
            >
              <span class='ep-prefix-inline text-muted' aria-hidden='true'>Ep</span>
              <span class='ep-val'>{episodeSearch ?? 1}</span>
              {#if !episodeDisabled}
                <ChevronDown class='flex-shrink-0 text-muted ep-chev' size='1.4rem' />
              {/if}
            </button>
          {/if}
        </div>
        {#if mobileToolbar}
          <!-- Fixed width so toggling Auto on/off or counting down never shifts the toolbar row. -->
          <div class='d-flex align-items-center' use:hoverTip={autoplayCounting ? `Autoplay in ${countdown}s (tap to cancel)` : $settings.rssAutoplay ? 'Autoplay: on for new searches' : 'Autoplay: off'}>
            <button data-focus-tier='flat' type='button' data-dpad-entry class='ui-btn ui-btn-quiet control pointer autoplay-compact' class:active={autoplayOn} aria-pressed={autoplayOn} aria-label={autoplayCounting ? `Autoplay in ${countdown}s, tap to cancel` : $settings.rssAutoplay ? 'Autoplay: on for new searches' : 'Autoplay: off'} use:click={() => autoPlayToggle()}>
              {#if autoplayCounting}
                <X class='flex-shrink-0' size='1.35rem' strokeWidth='2.5' />
                <span class='autoplay-countdown'>{countdown}s</span>
              {:else}
                <Play class='flex-shrink-0 {!autoplayOn ? "text-muted" : ""}' size='1.35rem' />
                <span class='autoplay-countdown' class:text-muted={!autoplayOn}>Auto</span>
              {/if}
            </button>
          </div>
        {/if}
      </div>
      <!-- The section tabs share the controls' row (owner 2026-11-02: "the 3 levels of buttons 2 is fine but not 3"; 14 Nov, R8: the
           filter box is the first row, so the tabs never take a row of their own): the ones that don't fit go into "More" (tabsRow.js).
           A phone with one server is the exception above: its second row is the tabs'. -->
      {#if sectionTabs.length > 1}
        <div class='section-tabs d-flex flex-nowrap align-items-center' class:tab-folded={allTabsFolded} data-folded={allTabsFolded ? 'true' : undefined} role='tablist'>
          {#each sectionTabs as t (t.id)}
            <button data-focus-tier='flat' type='button' role='tab' data-tab={t.id} aria-selected={tab === t.id} class='ui-tab control pointer section-tab' class:active={tab === t.id} class:tab-overflowed={hiddenTabs.includes(t.id)} tabindex={hiddenTabs.includes(t.id) ? -1 : 0} aria-hidden={hiddenTabs.includes(t.id) || undefined} on:click={(e) => selectTab(t.id, e)}>
              <span>{t.label}</span><span class='tab-count'>{t.count}</span>
            </button>
          {/each}
          <!-- Always rendered so it can be measured; shown only while some tabs are in it. At narrow widths when even one tab + More
               would overflow, all tabs fold into this single dropdown showing the active tab name (11.34). -->
          <div class='tab-more' class:tab-overflowed={!moreItems.length}>
            {#if mobileToolbar}
              <button data-focus-tier='flat' type='button' class='ui-tab control pointer section-tab tab-more-btn' class:active={allTabsFolded} tabindex={moreItems.length ? 0 : -1} aria-haspopup='dialog' aria-expanded={moreSheetOpen} on:click={() => { if (moreItems.length) moreSheetOpen = true }}>
                <span class='tab-more-label' use:cutText>{allTabsFolded ? (activeTab?.label || 'More') : 'More'}</span>{#if allTabsFolded && activeTab}<span class='tab-count flex-shrink-0'>{activeTab.count}</span>{/if}<ChevronDown class='flex-shrink-0' size='1.6rem' />
              </button>
            {:else}
              <NestedDropdown direction={allTabsFolded ? 'bottom' : 'left'} panelHeightPadding={1.5} compact alignStart={true} items={moreItems}>
                <button data-focus-tier='flat' type='button' class='ui-tab control pointer section-tab tab-more-btn' class:active={allTabsFolded} tabindex={moreItems.length ? 0 : -1}>
                  <span class='tab-more-label' use:cutText>{allTabsFolded ? (activeTab?.label || 'More') : 'More'}</span>{#if allTabsFolded && activeTab}<span class='tab-count flex-shrink-0'>{activeTab.count}</span>{/if}<ChevronDown class='flex-shrink-0' size='1.6rem' />
                </button>
              </NestedDropdown>
            {/if}
          </div>
        </div>
      {/if}
      <div class='toolbar-right d-flex align-items-center flex-shrink-0 ml-auto'>
        <!-- Only offered once something has been learned: a reset for a preference that does not exist is noise. -->
        {#if learnedGroup}
          <div
            class='d-flex align-items-center mr-5'
            use:hoverTip={`Stop preferring ${groupPref?.group}`}
          >
            <button
              type='button'
              class='ui-btn ui-btn-quiet ui-btn-icon ml-auto flex-shrink-0'
              use:click={resetGroupPreference}
              aria-label={`Stop preferring ${groupPref?.group || 'this group'}`}
            >
              <PinOff size='1.65rem' />
            </button>
          </div>
        {/if}
        {#if tvAvailable}
          <div class='ui-seg dest-toggle mr-5' role='radiogroup' aria-label='Play on'>
            <button type='button' role='radio' aria-checked={!$tvCastBrowseMode} class='ui-seg-btn dest-seg' class:active={!$tvCastBrowseMode}
              use:hoverTip={'This device'} aria-label='This device' on:click={() => tvCastBrowseMode.set(false)}>
              <MonitorSmartphone size='1.6rem' /><span class='dest-label'>This device</span>
            </button>
            <button type='button' role='radio' aria-checked={$tvCastBrowseMode} class='ui-seg-btn dest-seg' class:active={$tvCastBrowseMode}
              use:hoverTip={`Play on ${tvTargetName || 'TV'}`} aria-label={tvTargetName || 'Shiro TV'} on:click={() => tvCastBrowseMode.set(true)}>
              <Tv size='1.6rem' /><span class='dest-label' use:cutText>{tvTargetName || 'Shiro TV'}</span>
            </button>
          </div>
        {/if}
        <div class='d-flex align-items-center mr-5' use:hoverTip={'Refresh results'}>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-icon ml-auto flex-shrink-0' aria-label='Refresh' use:click={refreshSearch} disabled={!$results?.resolved}>{#if !$results?.resolved}<Spinner size='1.8rem' />{:else}<RefreshCw size='1.65rem' />{/if}</button>
        </div>
        {#if serverOptions.length > 1 && !mobileToolbar}
          <div class='d-flex align-items-center position-relative mr-5 source-picker-wrap' use:hoverTip={sourceTriggerTip}>
            <NestedDropdown direction='left' panelHeightPadding={1.5} compact alignStart={true} items={sourceMenuItems}>
              <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-quiet w-full control text-left pointer position-relative source-picker-btn' aria-label='Choose servers: {sourceTriggerTip}'>
                <Server size='2.4rem' class='position-absolute z-10 text-muted pl-10 pointer-events-none' style='left: 0;' />
                <span class='source-picker-label' use:cutText>{sourceTriggerLabel}</span>
                <ChevronDown class='flex-shrink-0 text-muted' size='1.5rem' />
              </button>
            </NestedDropdown>
          </div>
        {/if}
        <div class='d-flex align-items-center position-relative' use:hoverTip={`Quality: ${qualityLabel}`}>
          <NestedDropdown direction={mobileToolbar ? 'bottom' : 'left'} panelHeightPadding={1.5} compact alignStart={true} items={qualityMenuItems}>
            <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-quiet w-full control text-start pointer position-relative quality-picker-btn' class:quality-picker-compact={mobileToolbar} aria-label='Quality: {qualityLabel}'>
              {#if !mobileToolbar}
                <MonitorCog size='2.4rem' class='position-absolute z-10 text-muted pl-10 pointer-events-none' style='left: 0;' />
              {/if}
              <span>{qualityLabel}</span>
              <ChevronDown class='flex-shrink-0 text-muted' size='1.5rem' />
            </button>
          </NestedDropdown>
        </div>
      </div>
    </div>
  </div>
  <div class='mt-15 mb-sm-15 px-30 release-body'>
    <!-- A Usenet row could not be downloaded by any route the user has set up. Names the
         missing piece and links straight to it, rather than saying "failed". -->
    {#if directFailure}
      <div class='timeout-notice d-flex flex-column flex-sm-row align-items-sm-center mb-15 px-15 py-10'>
        <div class='flex-grow-1 font-size-14 mb-10 mb-sm-0 mr-sm-15'>
          <div class='font-weight-bold mb-5 d-flex align-items-center'>
            <AlertTriangle size='1.5rem' class='mr-5 flex-shrink-0' />
            Usenet download didn't finish
          </div>
          <div class='text-muted'>
            {DIRECT_FAILURE[directFailure.reason] || "Shiro couldn't download this one itself."}
            {#if CLIENT_HELPS.has(directFailure.reason) && !directFailure.nzb}SABnzbd or NZBGet can finish it: set one up in Settings &rarr; Seasonal &rarr; Usenet.{/if}
          </div>
        </div>
        <!-- Each choice starts only on its click: nothing downloads in place of the picked copy by itself (decision #135). -->
        <div class='d-flex flex-wrap flex-shrink-0'>
          {#if directFailure.nzb}
            <button type='button' class='ui-btn ui-btn-primary ui-btn-sm mr-5 mb-5 mb-sm-0' use:click={() => sendFailedNzb(directFailure.nzb)}>Open it in your Usenet app</button>
          {:else if CLIENT_HELPS.has(directFailure.reason) && !SUPPORTS.isTV}
            <a
              class='ui-btn ui-btn-primary ui-btn-sm text-decoration-none mr-5 mb-5 mb-sm-0'
              href='https://sabnzbd.org/downloads'
              target='_blank'
              rel='noreferrer noopener'
            >Get SABnzbd</a>
          {/if}
          <!-- An Android TV offers no downloads (owner rule R528, review of 4 Dec). -->
          {#if directFailure.torrent && !SUPPORTS.isTV}
            <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm' use:click={() => queue(directFailure.torrent, 'torrent')}>Try another source instead</button>
          {/if}
        </div>
      </div>
    {/if}
    {#await errors then errorResult}
      {#if errorResult?.errorCardOnly && $results?.resolved && (errorResult?.strictFilterEmpty || !$results?.torrents?.length) && !savedMediaRows.length}
        <div class='mt-80'>
          {hideErrors()}
          {#if errorResult.notAired}
            <!-- Not aired yet: a countdown, the day in the hover text (owner 2026-11-11). The card's own look (ErrorCard.svelte). -->
            {@const airs = airsLine(errorResult.notAired.what, errorResult.notAired.at, { now: $minute })}
            <div class='p-20 d-flex flex-column align-items-center justify-content-center w-full not-aired-box'>
              {#if airs.date}
                <!-- The day is the hover text; with no hover (touch, a TV remote) a tap or Enter shows it in the line's place for a few seconds. -->
                <div class='font-size-22 text-center text-muted airs-line' title={airDayShown ? undefined : airs.date} role='button' tabindex='0' on:click={showAirDay} on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showAirDay() } }}>{airDayShown ? airs.date : airs.line}</div>
              {:else}
                <div class='font-size-22 text-center text-muted'>{airs.line}</div>
              {/if}
              {#if rankMode && search?.media?.id}
                <div class='text-center mt-15'>
                  <WhenAvailableButton media={search.media} episode={search.episode} aired={false} offer={promised === 'note' || promised === 'look'} on:change={() => { promisedFor = null }} />
                </div>
              {/if}
            </div>
          {:else}
            <ErrorCard promise={Promise.resolve(errorResult)} />
          {/if}
          <!-- `line`: the window's own line(s) above, so Copy takes them with the raw error (a report then says what the viewer read). -->
          <ErrorDetails raw={errorResult.raw} line={[errorResult.errors?.[0]?.message].flat().filter((l) => typeof l === 'string').join('\n')} />
          <!-- Nothing to download for this episode (nobody uploaded it): one click and it is downloaded when a
               release exists, for a show that is not downloaded for by itself (owner 2026-11-11). -->
          {#if rankMode && search?.media?.id && !errorResult.notAired && emptyEnding === 'none'}
            <div class='text-center when-available'>
              <WhenAvailableButton media={search.media} episode={search.episode} aired={true} offer={promised === 'note' || promised === 'look'} on:change={() => { promisedFor = null }} />
            </div>
          {:else if errorResult.noSource}
            <div class='d-flex justify-content-center align-items-center flex-wrap gap-10 when-available'>
              {#if errorResult.offerDefaultInstall}
                <button type='button' class='ui-btn ui-btn-primary' use:click={openExtensionPrompt}>Enable extension</button>
                <button type='button' class='ui-btn ui-btn-quiet' use:click={openExtensionsSettings}>Open Extensions</button>
              {:else}
                <button type='button' class='ui-btn ui-btn-primary' use:click={openExtensionsSettings}>Open Extensions</button>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    {/await}
    {#if $results?.torrents?.length && !$results?.resolved && !extCutShort && (!best || !Object.values(best)?.length)}
      <TorrentCardSk />
    {/if}
    {#if fetchingBannerText && !extProgress && !$results?.resolved}
      <!-- The extensions' progress card's own look, with only its first line. -->
      <div class='ext-progress-banner d-flex align-items-center mb-10 px-15 py-10 font-size-13 text-light' role='status' aria-live='polite'>
        <Spinner size='1.4rem' class='mr-10 flex-shrink-0' />
        <span class='text-truncate' use:cutText>{fetchingBannerText}</span>
      </div>
    {/if}
    {#if stillLooking && !$results?.resolved}
      <p class='section-note text-muted font-size-12 px-20 mb-10' role='status'>{RANK_LOOKING_LINE}{#if queueLine}<br />{queueLine}{/if}</p>
    {/if}
    {#if extProgress && !$results?.resolved}
      {@const pct = Math.max(5, Math.min(99, Math.round((extProgress.progress || 0) * 100)))}
      {@const shownCount = rawRows?.length || 0}
      {@const stageLabel = extProgress.sourceName
        ? (!String(extProgress.stage || '').toLowerCase().includes(String(extProgress.sourceName).toLowerCase())
            ? `${extProgress.sourceName} · ${extProgress.stage || 'Searching…'}`
            : extProgress.stage)
        : (fetchingBannerText || extProgress.stage || 'Searching…')}
      <div class='ext-progress-banner mb-10 px-15 py-10' role='progressbar' aria-valuemin='0' aria-valuemax='100' aria-valuenow={pct} aria-label={stageLabel}>
        <div class='d-flex align-items-center justify-content-between font-size-13 mb-5'>
          <span class='d-flex align-items-center text-light text-truncate mr-10'>
            <Spinner size='1.4rem' class='mr-10 flex-shrink-0' />
            <span class='text-truncate' use:cutText>{stageLabel}</span>
          </span>
          <span class='text-muted flex-shrink-0 ext-progress-meta'>
            {#if shownCount > 0}
              {shownCount} found so far ·
            {:else if extProgress.found > 0}
              {extProgress.found} checked ·
            {/if}
            ~{pct}%
          </span>
        </div>
        <div class='ext-progress-track'>
          <div class='ext-progress-fill' style='width: {pct}%' />
        </div>
      </div>
    {/if}
    {#if pendingSwrUpdate && $results?.resolved}
      <div class='swr-refresh-notice d-flex align-items-center mb-10 px-15 py-10 font-size-13' role='status' aria-live='polite'>
        <RefreshCw size='1.45rem' class='mr-10 flex-shrink-0 swr-refresh-icon' />
        <span class='flex-1'>Newer releases available</span>
        <button type='button' class='swr-refresh-apply ui-btn ui-btn-quiet ui-btn-sm ml-10 flex-shrink-0' use:click={applyPendingSwrUpdate}>
          Refresh
        </button>
        <button type='button' class='swr-refresh-dismiss ui-btn ui-btn-ghost ui-btn-icon ui-btn-sm ml-5 flex-shrink-0' aria-label='Dismiss notice' use:click={clearPendingSwrUpdate}>
          <X size='1.45rem' />
        </button>
      </div>
    {/if}
    {#if tab === 'main' && matchingLocalAudioTracks.length}
      {@const firstAudio = matchingLocalAudioTracks[0]}
      {@const audioSummary = firstAudio.label || firstAudio.name || 'External audio'}
      <div class='relax-note d-flex align-items-center mb-10 px-15 py-10 font-size-13' role='status'>
        <Volume2 size='1.6rem' class='mr-10 flex-shrink-0' />
        <span class='flex-1 text-truncate mr-10' use:cutText>
          Local audio track ready: {audioSummary}{matchingLocalAudioTracks.length > 1 ? ` (+${matchingLocalAudioTracks.length - 1} more)` : ''}. Attaches automatically on play.
        </span>
        <button
          type='button'
          class='ui-btn ui-btn-quiet ui-btn-sm flex-shrink-0'
          data-focus-tier='pill'
          aria-pressed={autoSelectLocalAudio}
          use:click={() => { autoSelectLocalAudio = !autoSelectLocalAudio }}
        >
          <span>{autoSelectLocalAudio ? 'Auto-select: On' : 'Auto-select: Off'}</span>
        </button>
      </div>
    {/if}
    {#if tab === 'main'}
    <!--
      Too few releases at the chosen resolution: every resolution is shown, ranked with the chosen one first, and the list says so
      rather than going blank.
    -->
    {#if resolutionView?.relaxed && $results?.resolved && lookup?.length}
      <div class='relax-note d-flex align-items-center mb-10 px-15 py-10 font-size-13'>
        <MonitorCog size='1.6rem' class='mr-10 flex-shrink-0' />
        <span class='rs-tabular'>
          {resolutionView.matched ? `Only ${resolutionView.matched}` : 'No'} download{resolutionView.matched === 1 ? '' : 's'} in {resolutionView.wanted}p, so every quality is shown.
        </span>
      </div>
    {/if}
    <!-- AutoGrab's own record of private copies; the index's private rows have their own tab, so the note gives way to it. -->
    {#if privateNote && $results?.resolved && !lookupPrivate?.length}
      <div class='relax-note d-flex align-items-center mb-10 px-15 py-10 font-size-13' use:hoverTip={privateCopies.length > 1 ? privateCopies.map((r) => r.name).filter(Boolean).join('\n') : undefined}>
        <Lock size='1.6rem' class='mr-10 flex-shrink-0' />
        <span class='text-truncate' title={privateCopies.length === 1 ? (privateCopies[0]?.name || undefined) : undefined} data-tip-overflow={privateCopies.length === 1 ? '' : undefined} use:cutText>
          {privateNote}{privateCopies[0]?.name ? `: ${privateCopies[0].name}` : ''}{privateCopies.length > 1 ? ` and ${privateCopies.length - 1} more` : ''}.
        </span>
      </div>
    {/if}
    {#if emptyEnding === 'unshared'}
      <div class='text-center text-muted font-size-16 py-20 px-20'>
        {#each emptyWindowLines('unshared', promised) as line}<div>{line}</div>{/each}
        {#if rankMode}<div class='mt-10'><WhenAvailableButton media={search.media} episode={search.episode} aired={true} offer={promised === 'note' || promised === 'look'} on:change={() => { promisedFor = null }} /></div>{/if}
      </div>
    {/if}
    <!--
      The ladder in its own order: recently selected, SeaDex, fansubs, the disc
      pair, rippers, then the comparator's order. The "Best Release" badge sits on the row
      autoplay would take, in its place, never as a separate first card.
    -->
    {#each filterResults(lookup, searchText) as result}
      <TorrentCard {result} torboxCached={isTorboxCached(result)} type={cardTypeOf(result)} countdown={result === best && autoplayEnabled && $results?.resolved ? countdown : -1} {play} {queue} castToTv={tvAvailable ? castResultToTv : null} castArmed={$tvCastBrowseMode} {tvTargetName} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
    {/each}
    {/if}
    {#if queries}
      {#await queries then queries}
        {#each queries as [key, extension] (key)}
          {@const extensionName = `${(extension.name).slice(0, 25)}${extension?.name?.length > 25 ? '...' : ''}`}
          {#await extension.promise}
    {#if tab === 'main' && !extCutShort}<TorrentCardSk name={extensionName} icon={extension.icon || 'none'} />{/if}
          {:then resolved}
            {#if !resolved?.errors?.length}
              {addResults(Array.isArray(resolved) ? resolved : (resolved?.results || []), { name: extensionName, icon: extension.icon })}
            {/if}
          {/await}
        {/each}
      {/await}
    {/if}
    {#if !$results?.resolved && tab === 'main' && !extStreaming && !extCutShort}
      {#each Array.from({ length: $results?.torrents?.length ? Math.max(15 - $results.torrents.length, 0) : 15 }) as _}
        <TorrentCardSk />
      {/each}
    {/if}
    <!-- Proven releases nobody could count follow the list with no header of their own (owner 2026-11-06: "This should not be
         hidden but instead just shown as seeders unknown"); each card says "Seeders unknown" until checked by hand. -->
    {#if tab === 'main' && lookupUnmeasured?.length && filterResults(lookupUnmeasured, searchText)?.length}
      {#each filterResults(lookupUnmeasured, searchText) as result}
        <div class='unmeasured-row'>
          <TorrentCard {result} torboxCached={isTorboxCached(result)} seedersUnknown={!result.seedersCheckedAt} {play} {queue} castToTv={tvAvailable ? castResultToTv : null} castArmed={$tvCastBrowseMode} {tvTargetName} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
          {#if result.seedersCheckedAt}
            <div class='d-flex align-items-center px-20 mb-10 font-size-12 text-muted rs-tabular'>
              <span>Checked {humanDayTime(result.seedersCheckedAt)}: {result.seeders ?? '–'} seeder{Number(result.seeders) === 1 ? '' : 's'}</span>
            </div>
          {/if}
        </div>
      {/each}
    {/if}
    {#if tab === 'main'}
      {#each filterResults(addedRows, searchText) as result}
        <TorrentCard {result} torboxCached={isTorboxCached(result)} type={cardTypeOf(result)} {play} {queue} castToTv={tvAvailable ? castResultToTv : null} castArmed={$tvCastBrowseMode} {tvTargetName} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
      {/each}
    {/if}
    {#if tab === 'usenet' && !SUPPORTS.isAndroid && !SUPPORTS.isWebOS}
      {#if !usenetConfigured}
        <!-- One line and the way to the settings (owner 2026-11-02: "route the user to settings"); the setup steps live there. -->
        <div class='section-note d-flex align-items-center text-muted font-size-12 px-20 mb-10'>
          <span class='mr-10'>Usenet is a separate download network. It isn't set up here.</span>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm flex-shrink-0' use:click={openUsenetSettings}>Set up Usenet</button>
        </div>
      {/if}
      <!-- Every Usenet release is listed (owner 2026-11-06); one this app cannot download is dimmed and its card says why. -->
      {#each filterResults(lookupUsenet, searchText) as result}
        {#if !nzbRowBlocked(result, $settings.seasonal?.usenet)}
          <TorrentCard {result} {play} {queue} castToTv={tvAvailable ? castResultToTv : null} castArmed={$tvCastBrowseMode} {tvTargetName} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
        {:else}
          <div class='unavailable'><TorrentCard {result} {play} {queue} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} /></div>
        {/if}
      {/each}
    {:else if tab === 'private'}
      <p class='section-note text-muted font-size-12 px-20 mb-10'>Only on private trackers. Shiro can't download these.</p>
      {#each filterResults(lookupPrivate, searchText) as result}
        <div class='unavailable'><TorrentCard {result} reason={{ badge: result.privateTracker, cls: 'chip-neutral' }} {play} {queue} openMirrors={null} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} /></div>
      {/each}
    {:else if tab === 'foreign'}
      {#if !queryResults?.results?.length}
        <p class='section-note text-muted font-size-12 px-20 mb-10'>Nothing in English was found.</p>
      {/if}
      {#each filterResults(lookupForeign, searchText) as result}
        <TorrentCard {result} torboxCached={isTorboxCached(result)} reason={result.languageLabel ? { badge: result.languageLabel } : null} {play} {queue} castToTv={tvAvailable ? castResultToTv : null} castArmed={$tvCastBrowseMode} {tvTargetName} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
      {/each}
    {:else if tab === 'possible'}
      <p class='section-note text-muted font-size-12 px-20 mb-10'>
        Releases whose names do not clearly state which episode they are. Automatic downloads skip them.
      </p>
      {#each filterResults(lookupPossible, searchText) as result}
        <!-- The row's reason is among its served labels (the server's possiblyInaccurate.js badge and words). -->
        <TorrentCard {result} torboxCached={isTorboxCached(result)} {play} {queue} castToTv={tvAvailable ? castResultToTv : null} castArmed={$tvCastBrowseMode} {tvTargetName} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
      {/each}
    {:else if tab === 'dead'}
      {#each filterResults(lookupDead, searchText) as result}
        <div class='unavailable'><TorrentCard {result} torboxCached={isTorboxCached(result)} {play} {queue} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} /></div>
      {/each}
    {:else if tab === 'raw'}
      <!-- Every release found for the episode, one line each (owner 2026-11-02: "sparse and fit as many releases on as small
           area as possible"). The row's click and right-click are the card's. -->
      <div class='raw-table' role='table' style='--raw-cols: {rawCols}'>
        <div class='raw-table-inner'>
          <div class='raw-head' role='row'>
            {#each RAW_COLUMNS as col (col.key)}
              <div class='raw-head-cell-wrap' role='columnheader' aria-sort={rawSort.key === col.key ? (rawSort.desc ? 'descending' : 'ascending') : 'none'}>
                <button data-focus-tier='flat' type='button' class='raw-head-cell' class:num={col.num} class:sorted={rawSort.key === col.key} on:click={() => sortRaw(col.key)}>
                  {col.label}{#if rawSort.key === col.key}<svelte:component this={rawSort.desc ? ChevronDown : ChevronUp} size='1.3rem' class='ml-5 flex-shrink-0' />{/if}
                </button>
                <button type='button' class='raw-resize' tabindex={SUPPORTS.isTV ? -1 : 0} aria-hidden={SUPPORTS.isTV ? 'true' : undefined} aria-label='Resize {col.label}' on:pointerdown={(e) => startRawResize(e, col)} on:keydown={(e) => keyRawResize(e, col)} on:click|stopPropagation />
              </div>
            {/each}
          </div>
          {#each sortedRaw as result}
            <TorrentCard {result} type='raw' {play} {queue} castToTv={tvAvailable ? castResultToTv : null} castArmed={$tvCastBrowseMode} {tvTargetName} {openMirrors} {openGroupEpisodes} {scrapeRow} usenetReady={usenetConfigured} defaultRoute={routeOf(result)} media={search.media} episode={search.episode} />
          {/each}
          {#if !$results?.resolved && !sortedRaw.length}
            {#each Array.from({ length: 12 }) as _}
              <TorrentCardSk type='raw' />
            {/each}
          {/if}
        </div>
      </div>
    {/if}
    {#if queries && !errorCardOnly}
      {#await queries then queries}
        {#each queries as [key, extension] (key)}
          {@const extensionName = `${(extension.name).slice(0, 25)}${extension?.name?.length > 25 ? '...' : ''}`}
          {#await extension.promise then resolved}
            {#if resolved?.errors?.length && key !== extCutShort?.key}
              <TorrentCard type='error' result={{ title: cleanErrorMessage(resolved.errors[0].message), source: { name: extensionName, icon: extension.icon } }} media={search.media} episode={search.episode} />
            {/if}
          {:catch error}
            <TorrentCard type='error' result={{ title: cleanErrorMessage(error?.message), source: { name: extensionName, icon: extension.icon } }} media={search.media} episode={search.episode} />
          {/await}
        {/each}
      {/await}
    {/if}
    {#if extCutShort}
      <TorrentCard type='error' result={extCutShort.result} media={search.media} episode={search.episode} />
    {/if}
  </div>
</div>

<!-- Third-party mirrors. Deliberately a blocking dialog rather than a row of links: the
     user is about to leave the app for a file host we do not control, and that should be
     a decision, not a stray click. -->
{#if mirrorFor}
  <DialogShell
    modalShow={true}
    zIndex={100010}
    maxWidth='46rem'
    ariaLabel='Direct download'
    scrimLabel='Close'
    onScrimClick={() => { mirrorFor = null }}
  >
    <div use:dialogBack={() => { mirrorFor = null }}>
      <div class='font-size-18 font-weight-semi-bold dialog-title mb-5'>Direct download</div>
      <div class='font-size-13 text-muted text-truncate mb-15' title={mirrorFor.title} data-tip-overflow use:cutText>{mirrorFor.title}</div>
      <div class='mirror-warn d-flex align-items-start mb-15 font-size-13'>
        <AlertTriangle size='1.55rem' class='mirror-warn-icon flex-shrink-0' />
        <div class='mw-0'>
          <div class='font-weight-semi-bold text-white'>Opens in your browser</div>
          <div class='text-muted mt-2'>Third-party sites. Watch for fake download buttons and installers.</div>
        </div>
      </div>
      {#if !mirrors.length}
        <div class='text-muted font-size-13 dialog-body'>No direct downloads found for this release.</div>
      {:else}
        <div class='mirror-list'>
          {#each mirrors as m}
            <button data-focus-tier='flat' type='button' class='mirror-item' use:click={() => openExternal(m.url)}>
              <div class='d-flex flex-column mw-0 flex-1'>
                <span class='font-weight-semi-bold text-white text-truncate' use:cutText>{m.label}</span>
                <span class='font-size-12 text-muted text-truncate' use:cutText>{m.url}</span>
              </div>
              <ExternalLink size='1.5rem' class='text-muted flex-shrink-0' />
            </button>
          {/each}
        </div>
      {/if}
      <div class='dialog-actions d-flex justify-content-end align-items-center flex-wrap mt-20 gap-10'>
        <button type='button' class='ui-btn ui-btn-quiet' use:click={() => { mirrorFor = null }}>Close</button>
        {#if releasePageUrl(mirrorFor)}
          <button type='button' class='ui-btn ui-btn-primary' use:click={() => openExternal(releasePageUrl(mirrorFor))}>
            <ExternalLink size='1.5rem' />
            <span>Open listing page</span>
          </button>
        {/if}
      </div>
    </div>
  </DialogShell>
{/if}

{#if groupModalOpen}
  <DialogShell
    modalShow={true}
    zIndex={100010}
    maxWidth='56rem'
    flexColumn={true}
    overflowHidden={true}
    ariaLabel='All episodes from {groupModalName}'
    scrimLabel='Close'
    onScrimClick={closeGroupModal}
  >
    <div class='d-flex flex-column mw-0 flex-1 overflow-hidden' use:dialogBack={closeGroupModal}>
      <div class='font-size-18 font-weight-semi-bold dialog-title mb-5'>All episodes from {groupModalName}</div>
      <div class='d-flex flex-wrap align-items-center justify-content-between mb-10 font-size-12 text-muted' style='gap: 0.6rem;'>
        <span class='rs-tabular'>
          {#if groupModalLoading}
            Scanning ({groupModalScanned} / {groupModalTotal}) · {groupEpisodeItems.length} found
          {:else}
            {groupEpisodeItems.length} episode{groupEpisodeItems.length === 1 ? '' : 's'} found · {groupSelectedEps.size} selected{#if groupSelectedBytes > 0} · ~{fastPrettyBytes(groupSelectedBytes)}{/if}
          {/if}
        </span>
        <div class='d-flex align-items-center' style='gap: 0.5rem;'>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm group-eps-chip-btn' disabled={groupModalQueueing || !groupEpisodeItems.length} on:click={selectAllGroupEpisodes}>Select all</button>
          <button type='button' class='ui-btn ui-btn-quiet ui-btn-sm group-eps-chip-btn' disabled={groupModalQueueing || !groupSelectedEps.size} on:click={clearGroupEpisodesSelection}>Clear</button>
        </div>
      </div>
      <div class='group-eps-list d-flex flex-column overflow-y-auto mb-15' style='gap: 0.4rem;'>
        {#each groupEpisodeItems as item (item.episode)}
          <div class='group-ep-row d-flex align-items-center justify-content-between px-10 py-10 mb-0 pointer'>
            <div class='custom-checkbox d-flex align-items-center mw-0 flex-grow-1'>
              <input
                type='checkbox'
                id='group-ep-{item.episode}'
                disabled={groupModalQueueing}
                checked={groupSelectedEps.has(item.episode)}
                on:change={() => toggleGroupEpisode(item.episode)}
              />
              <label for='group-ep-{item.episode}' class='d-flex align-items-center mw-0 mb-0 pointer flex-grow-1' style='gap: 0.65rem;'>
                <span class='ui-chip group-ep-badge rs-tabular flex-shrink-0'>Ep {item.episode}</span>
                <span class='font-size-13 text-white text-truncate' title={item.result?.title || ''} data-tip-overflow use:cutText>{item.result?.title || `Episode ${item.episode}`}</span>
              </label>
            </div>
            <div class='d-flex align-items-center flex-shrink-0 font-size-12 text-muted pl-10 rs-tabular' style='gap: 0.6rem;'>
              {#if item.result?.size}
                <span>{fastPrettyBytes(item.result.size)}</span>
              {/if}
              {#if item.result?.seeders != null}
                <span>{item.result.seeders} S</span>
              {/if}
            </div>
          </div>
        {/each}
      </div>
      <div class='dialog-actions d-flex justify-content-end align-items-center flex-wrap gap-10'>
        <button type='button' class='ui-btn ui-btn-quiet' on:click={closeGroupModal}>{groupModalQueueing ? 'Cancel' : 'Close'}</button>
        <button
          type='button'
          class='ui-btn ui-btn-primary rs-tabular'
          disabled={groupModalQueueing || !groupSelectedEps.size}
          on:click={downloadSelectedGroupEpisodes}
        >
          {#if groupModalQueueing}
            Queueing {groupModalQueuedCount} / {groupSelectedEps.size}...
          {:else}
            Download {groupSelectedEps.size} episode{groupSelectedEps.size === 1 ? '' : 's'}
          {/if}
        </button>
      </div>
    </div>
  </DialogShell>
{/if}

{#if mobileToolbar}
  <BottomSheet open={moreSheetOpen} title='Release sections' ariaLabel='Release sections' onClose={() => { moreSheetOpen = false }}>
    <div class='rs-sheet-list' role='menu'>
      {#each sectionTabs.filter((t) => hiddenTabs.includes(t.id)) as item (item.id)}
        {@const active = item.id === tab}
        <button
          type='button'
          role='menuitem'
          class='rs-sheet-row'
          class:active
          on:click={(e) => { moreSheetOpen = false; selectTab(item.id, e) }}
        >
          <span class='rs-sheet-label' use:cutText>{item.label}</span>
          <span class='rs-sheet-right'>
            <span class='rs-sheet-count'>{item.count}</span>
            {#if active}<Check size='16' strokeWidth={2.4} />{/if}
          </span>
        </button>
      {/each}
    </div>
  </BottomSheet>
  <BottomSheet open={episodeMenuOpen} title='Select episode' ariaLabel='Select episode' onClose={closeEpisodeMenu}>
    <div class='rs-sheet-list' role='listbox' aria-label='Episodes'>
      <button type='button' class='rs-sheet-row rs-sheet-custom' on:click={enterCustomEpisodeInput}>
        <span class='rs-sheet-label d-inline-flex align-items-center' style='gap: 8px;'>
          <Pencil size='15' strokeWidth={2.2} />
          <span>Custom episode number</span>
        </span>
      </button>
      {#each episodeChoices as ep (ep)}
        {@const active = Number(episodeSearch) === ep}
        <button
          type='button'
          role='option'
          aria-selected={active}
          class='rs-sheet-row ep-opt'
          class:active
          on:click={() => pickEpisode(ep)}
        >
          <span class='rs-sheet-label'>Episode {ep}</span>
          {#if active}<Check size='16' strokeWidth={2.4} />{/if}
        </button>
      {/each}
    </div>
  </BottomSheet>
{:else if episodeMenuOpen}
  <div class='ep-menu-layer' use:portal>
    <!-- svelte-ignore a11y-click-events-have-key-events a11y-no-static-element-interactions -->
    <div class='ep-menu-backdrop' on:click={closeEpisodeMenu}></div>
    <div class='ep-menu-panel' role='listbox' aria-label='Select episode' style={episodeMenuStyle} bind:this={episodeMenuEl}>
      {#if !SUPPORTS.isTV}
        <button type='button' class='ep-opt ep-opt-custom tv-focus-flat' on:click={enterCustomEpisodeInput}>
          <Pencil size='1.35rem' strokeWidth={2.2} />
          <span>Custom…</span>
        </button>
        <div class='ep-opt-sep'></div>
      {/if}
      {#each episodeChoices as ep (ep)}
        {@const active = Number(episodeSearch) === ep}
        <button
          type='button'
          role='option'
          aria-selected={active}
          class='ep-opt tv-focus-flat'
          class:active
          on:click={() => pickEpisode(ep)}
        >
          <span>Ep {ep}</span>
          {#if active}<Check size='1.4rem' strokeWidth={2.4} />{/if}
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  /* Under the card's lines (the card is a tall box with its text in the middle). */
  .when-available {
    margin-top: -15rem;
    position: relative;
  }

  .rs-tabular {
    font-variant-numeric: tabular-nums;
  }
  .group-eps-list {
    max-height: 52vh;
  }
  .group-eps-chip-btn {
    --ui-btn-height: 2.8rem;
    --ui-btn-px: 1rem;
    --ui-btn-font-size: 1.2rem;
  }
  .group-ep-badge {
    padding: 0.2rem 0.65rem;
    font-size: 1.2rem;
    background: var(--surface-card);
    color: var(--ink-strong);
  }
  .group-ep-row {
    background: var(--dark-color-very-light);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    transition: background-color 0.14s ease;
  }
  @media (hover: hover) {
    .group-ep-row:hover {
      background: var(--gray-color-light);
    }
  }
  /* Calm borderless caution block matching Design Canvas surfaces; amber icon only. */
  .mirror-warn {
    gap: 1rem;
    padding: 1.1rem 1.3rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.05);
    line-height: 1.4;
  }
  :global(.mirror-warn-icon) {
    color: var(--warning-color);
    margin-top: 0.15rem;
  }
  .mt-2 {
    margin-top: 0.2rem;
  }
  .mirror-list {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .mirror-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    width: 100%;
    padding: 1rem 1.2rem;
    text-align: left;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.06);
    color: inherit;
    cursor: pointer;
    min-width: 0;
    transition: background-color 0.14s ease;
  }
  @media (hover: hover) {
    .mirror-item:hover {
      background: var(--gray-color-light);
    }
  }
  .unavailable {
    opacity: 0.6;
  }

  .controls {
    isolation: isolate;
    user-select: none;
  }
  .controls input {
    user-select: text;
  }
  .release-filter-input {
    --ui-input-height: 4rem;
    padding-left: 4rem;
    padding-right: 3.4rem;
    background-color: var(--surface-control);
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .release-filter-input::-webkit-search-cancel-button {
    -webkit-appearance: none;
    appearance: none;
    display: none !important;
  }
  .pr-35 {
    padding-right: 3.4rem !important;
  }
  .release-filter-clear {
    right: 0.4rem;
    top: 50%;
    transform: translateY(-50%);
    --ui-btn-height: 2.8rem;
  }
  .ep-prefix {
    left: 1rem;
    font-size: 1.25rem;
    font-weight: 600;
    line-height: 1;
  }
  .pl-35 {
    padding-left: 3.3rem !important;
  }
  .toolbar-row .control {
    --ui-btn-height: var(--input-height, 3.2rem);
    --ui-tab-height: var(--input-height, 3.2rem);
  }
  .quality-picker-btn {
    --ui-btn-gap: 0.4rem;
    padding-left: 3.4rem;
    padding-right: 1.2rem;
    justify-content: flex-start;
  }
  .quality-picker-btn.quality-picker-compact {
    padding-left: 1rem;
    padding-right: 1rem;
  }
  .toolbar-row {
    row-gap: 0.5rem;
  }
  /* Between the left and right controls; the tabs with no room there go into More (tabsRow.js measures; since 14 Nov, R8, it no
     longer puts them on a row of their own, `own-row` below). Never scrolled or clipped: every tab stays visible (owner 2026-11-02, UI main 2026-11-05). */
  .section-tabs {
    position: relative;
    gap: 0.4rem;
    flex: 1 1 0;
    min-width: 0;
    margin: 0 1rem;
  }
  .tab-more {
    flex: 0 1 auto;
    min-width: 0;
    max-width: 100%;
  }
  .tab-more :global(.nd-trigger-wrap) {
    max-width: 100%;
    min-width: 0;
  }
  .tab-more-btn {
    max-width: 100%;
    min-width: 0;
    overflow: hidden;
  }
  .tab-more-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tab-folded .tab-more-btn {
    padding: 0 0.8rem;
    gap: 0.4rem;
  }
  @media (max-width: 480px) {
    .section-tabs {
      margin: 0 0.4rem;
    }
    .autoplay-btn {
      padding-left: 0.8rem !important;
      padding-right: 0.8rem !important;
    }
  }
  @container (max-width: 480px) {
    .section-tabs {
      margin: 0 0.4rem;
    }
    .autoplay-btn {
      padding-left: 0.8rem !important;
      padding-right: 0.8rem !important;
    }
  }
  .section-tabs:global(.own-row) {
    order: 3;
    flex: 1 1 100%;
    flex-wrap: wrap !important;
    margin: 0;
  }
  .section-tab {
    gap: 0.6rem;
    width: auto;
    flex-shrink: 0;
    padding: 0 1.4rem;
  }
  /* A plain lighter fill (owner 2026-11-02: no accent underlines, "prefer just plain highlights"); Autoplay while on too. */
  .autoplay-btn.active,
  .autoplay-compact.active {
    background: var(--surface-hover);
    color: var(--ink-strong);
  }
  /* In the "More" menu: out of the flow and unseen, but still measured (tabsRow.js reads every tab's width). */
  .section-tabs :global(.tab-overflowed) {
    position: absolute !important;
    visibility: hidden;
    pointer-events: none;
  }
  .tab-count {
    font-size: 1.15rem;
    opacity: 0.75;
    font-variant-numeric: tabular-nums;
  }

  /* Shared by the header here and each row (TorrentCard type='raw'): source, name, size, date, seeders, completed. */
  .raw-table {
    border: 1px solid hsla(var(--white-color-hsl), 0.08);
    border-radius: 0.4rem;
    overflow-x: auto;
    overflow-y: hidden;
    -webkit-overflow-scrolling: touch;
    font-size: 1.25rem;
  }
  .raw-table-inner {
    min-width: max-content;
  }
  .raw-head {
    display: grid;
    grid-template-columns: var(--raw-cols);
    background: hsla(var(--white-color-hsl), 0.06);
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .raw-head-cell-wrap {
    position: relative;
    min-width: 0;
  }
  /* The drag handle on each header's right edge. */
  .raw-resize {
    position: absolute;
    top: 0;
    right: -0.3rem;
    width: 0.6rem;
    height: 100%;
    padding: 0;
    border: 0;
    background: transparent;
    cursor: col-resize;
    z-index: 1;
  }
  @media (hover: hover) {
    .raw-resize:hover {
      background: hsla(var(--white-color-hsl), 0.2);
    }
  }
  .raw-head-cell {
    width: 100%;
    overflow: hidden;
    display: flex;
    align-items: center;
    padding: 0.45rem 0.8rem;
    border: none;
    background: transparent;
    color: var(--dm-muted-text-color);
    font-weight: 700;
    font-size: 1.2rem;
    text-align: left;
    cursor: pointer;
    white-space: nowrap;
  }
  .raw-head-cell.num {
    justify-content: flex-end;
  }
  .raw-head-cell.sorted {
    color: hsl(var(--white-color-hsl));
  }
  @media (hover: hover) {
    .raw-head-cell:hover {
      color: hsl(var(--white-color-hsl));
    }
  }
  /* Native Android TV Tier 2/4 focus on release toolbar buttons, section tabs, and raw table header sort controls. */
  :global(:root.tv) .section-tabs {
    padding-top: 0.35rem;
    padding-bottom: 0.35rem;
  }
  :global(:root.tv) .toolbar-row .ui-btn:focus,
  :global(:root.tv) .toolbar-row .ui-input:focus,
  :global(:root.tv) .section-tab:focus,
  :global(:root.gamepad-nav) .toolbar-row .ui-btn:focus,
  :global(:root.gamepad-nav) .toolbar-row .ui-input:focus,
  :global(:root.gamepad-nav) .section-tab:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .toolbar-row .ui-input:focus::placeholder,
  :global(:root.gamepad-nav) .toolbar-row .ui-input:focus::placeholder {
    color: var(--tv-ink-focus-faint) !important;
    opacity: 1 !important;
  }
  :global(:root.tv) .long-input:focus-within :global(svg),
  :global(:root.gamepad-nav) .long-input:focus-within :global(svg) {
    color: hsla(var(--white-color-hsl), 0.88) !important;
  }
  :global(:root.tv) .episode-num-wrap:focus-within .ep-prefix,
  :global(:root.gamepad-nav) .episode-num-wrap:focus-within .ep-prefix,
  :global(:root.tv) .autoplay-wrap:focus-within :global(svg),
  :global(:root.tv) .episode-num-wrap:focus-within :global(svg),
  :global(:root.tv) .toolbar-row .ui-btn:focus :global(svg),
  :global(:root.tv) .tab-more-btn:focus :global(svg),
  :global(:root.gamepad-nav) .autoplay-wrap:focus-within :global(svg),
  :global(:root.gamepad-nav) .episode-num-wrap:focus-within :global(svg),
  :global(:root.gamepad-nav) .toolbar-row .ui-btn:focus :global(svg),
  :global(:root.gamepad-nav) .tab-more-btn:focus :global(svg) {
    color: var(--tv-ink-focus) !important;
  }
  :global(:root.tv) .section-tab:focus .tab-count,
  :global(:root.gamepad-nav) .section-tab:focus .tab-count {
    color: var(--tv-ink-focus-muted) !important;
    opacity: 1;
  }
  :global(:root.tv) .raw-head-cell:focus,
  :global(:root.gamepad-nav) .raw-head-cell:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .mirror-item:focus,
  :global(:root.gamepad-nav) .mirror-item:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .mirror-item:focus .text-muted,
  :global(:root.gamepad-nav) .mirror-item:focus .text-muted {
    color: var(--tv-ink-focus-muted) !important;
  }
  :global(:root.tv) .swr-refresh-apply:focus,
  :global(:root.gamepad-nav) .swr-refresh-apply:focus,
  :global(:root.tv) .swr-refresh-dismiss:focus,
  :global(:root.gamepad-nav) .swr-refresh-dismiss:focus {
    outline: none !important;
    background: var(--tv-surface-focus) !important;
    color: var(--tv-ink-focus) !important;
    border-radius: var(--base-border-radius, 0.4rem) !important;
    box-shadow: var(--tv-shadow-disc) !important;
  }
  :global(:root.tv) .raw-resize {
    display: none;
  }
  :global(:root.tv) .unavailable:focus-within,
  :global(:root.gamepad-nav) .unavailable:focus-within {
    opacity: 1;
  }

  .section-note {
    white-space: normal;
  }

  /* Calm borderless caution row matching Design Canvas surfaces. */
  .timeout-notice {
    background: hsla(var(--warning-color-hsl), 0.14);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    color: var(--ink-strong);
  }

  /* Information, not a warning: the list is complete, just wider than asked. */
  .relax-note {
    background: hsla(var(--white-color-hsl), 0.05);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    color: var(--ink-body);
  }

  .swr-refresh-notice {
    background: hsla(var(--white-color-hsl), 0.06);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    color: var(--ink-strong);
  }
  :global(.swr-refresh-icon) {
    color: var(--ink-body);
  }
  .swr-refresh-apply {
    --ui-btn-height: 2.6rem;
  }
  .swr-refresh-dismiss {
    --ui-btn-height: 2.6rem;
  }

  .ext-progress-banner {
    background: hsla(var(--white-color-hsl), 0.05);
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  .ext-progress-meta {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .ext-progress-track {
    width: 100%;
    height: 0.45rem;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .ext-progress-fill {
    height: 100%;
    border-radius: 999px;
    background: hsl(var(--white-color-hsl));
    transition: width 280ms ease-out;
  }

  :global(:root.phone) .ep-prefix {
    left: 9px;
    font-size: 12px;
  }
  :global(:root.phone) .pl-35 {
    padding-left: 30px !important;
  }
  :global(:root.phone) .autoplay-countdown {
    font-size: 12px;
  }
  :global(:root.phone) .controls {
    background: var(--phone-bg, var(--dark-color)) !important;
    padding: calc(12px + var(--safe-area-top, 0px)) max(14px, var(--safe-area-right, 0px)) 10px max(14px, var(--safe-area-left, 0px)) !important;
    margin-bottom: 6px !important;
  }
  :global(:root.phone) .release-close-btn {
    margin-top: 0 !important;
    --ui-btn-height: 36px;
  }
  :global(:root.phone) .toolbar-row .control {
    --ui-btn-height: 36px;
    --ui-tab-height: 36px;
    --ui-input-height: 36px;
    min-height: 36px;
  }
  :global(:root.phone) .dest-toggle {
    min-height: 36px;
    height: 36px;
  }
  :global(:root.phone) .toolbar-right .ui-btn-icon,
  :global(:root.phone) .swr-refresh-apply,
  :global(:root.phone) .swr-refresh-dismiss,
  :global(:root.phone) .release-filter-clear,
  :global(:root.phone) .group-eps-chip-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  :global(:root.phone) .release-body {
    padding-left: max(14px, var(--safe-area-left, 0px)) !important;
    padding-right: max(14px, var(--safe-area-right, 0px)) !important;
    padding-bottom: calc(20px + max(var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)));
  }
  :global(:root.phone) .raw-head-cell {
    min-height: 36px;
    padding-top: 6px;
    padding-bottom: 6px;
  }
  :global(:root.phone) .group-eps-list {
    flex: 1 1 auto;
    min-height: 0;
  }
  :global(:root.phone) .group-ep-row {
    min-height: 44px;
  }
  @media (max-width: 360px) {
    :global(:root.phone) .toolbar-row .section-tabs {
      order: 2;
      flex: 1 0 100%;
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone:not(.tv)) .controls {
      padding-top: max(8px, var(--safe-area-top, 0px)) !important;
      padding-bottom: 8px !important;
    }
    :global(:root.phone:not(.tv)) .title {
      font-size: 18px !important;
      line-height: 1.2;
    }
    :global(:root.phone:not(.tv)) .controls :global(.long-input) {
      margin-top: 8px !important;
      height: 36px !important;
    }
    :global(:root.phone:not(.tv)) .release-filter-input {
      --ui-input-height: 36px;
    }
    :global(:root.phone:not(.tv)) .toolbar-row {
      margin-top: 6px !important;
    }
  }
  .title {
    display: inline-block;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
    text-shadow: 2px 2px 4px hsla(var(--black-color-hsl), 1);
  }
  .mt-80 {
    margin-top: 8rem;
  }
  /* A phone: balanced proportions for the release sheet: edge-to-edge safe-area header, properly aligned title + close button,
     comfortable padding, evenly spaced controls, and an empty state that sits cleanly under the controls instead of floating. */
  @media (max-width: 575px) {
    .controls {
      padding: calc(1.2rem + var(--safe-area-top, 0px)) 1.4rem 1.2rem !important;
      margin-bottom: 0.6rem !important;
    }
    .release-header-row {
      gap: 1rem;
    }
    .title {
      font-size: 2.05rem !important;
      line-height: 1.25;
      margin-right: 0 !important;
    }
    .release-close-btn {
      margin-top: 0 !important;
      --ui-btn-height: 3.6rem;
    }
    .controls :global(.long-input) {
      margin-top: 1.2rem !important;
    }
    .toolbar-row {
      flex-wrap: wrap !important;
      gap: 0.6rem;
      margin-top: 0.9rem !important;
    }
    .toolbar-left,
    .toolbar-right {
      display: flex;
      align-items: center;
      gap: 0.6rem;
      min-width: 0;
    }
    .toolbar-left > div,
    .toolbar-right > div {
      margin-right: 0 !important;
    }
    .toolbar-right {
      margin-left: auto !important;
    }
    .section-tabs {
      margin: 0;
    }
    /* Several servers: the chooser, Episode and Autoplay fill the first row; the tabs and the right-hand controls share the second. */
    .toolbar-row.server-slot .toolbar-left {
      flex: 1 0 100%;
    }
    /* One server: the tabs take the whole second row. */
    .toolbar-row:not(.server-slot) .section-tabs {
      order: 1;
      flex: 1 0 100%;
    }
    /* A phone's buttons are 2px shorter than its fields (css.css :root.phone): the toolbar's square buttons match the fields. */
    .toolbar-right .ui-btn-icon {
      --ui-btn-height: var(--input-height);
    }
    .quality-picker-btn.quality-picker-compact {
      padding-left: 1rem !important;
      padding-right: 0.8rem !important;
    }
    .release-body {
      padding-left: 1.4rem !important;
      padding-right: 1.4rem !important;
      padding-bottom: calc(2rem + var(--safe-area-bottom, 0px));
      margin-top: 1rem !important;
    }
    .mt-80 {
      margin-top: 2.4rem;
    }
    .mt-80 :global(.h-410) {
      height: auto;
      min-height: 14rem;
    }
    .when-available {
      margin-top: 1.2rem;
    }
  }
  /* Phone in any orientation (including 844x390 landscape): never push empty state down with a 410px desktop box. */
  :global(:root.phone) .mt-80 {
    margin-top: 2rem;
  }
  :global(:root.phone) .mt-80 :global(.h-410) {
    height: auto;
    min-height: 12rem;
  }
  :global(:root.phone) .when-available {
    margin-top: 1rem;
  }
  @media (orientation: landscape) and (max-height: 500px) {
    :global(:root.phone) .mt-80 {
      margin-top: 0.8rem;
    }
    :global(:root.phone) .mt-80 :global(.h-410) {
      min-height: 8rem;
    }
  }
  /* A TV: the same, so the message is not left low under a tall empty box (review of 4 Dec). */
  :global(:root.tv) .mt-80 { margin-top: 2rem; }
  :global(:root.tv) .mt-80 :global(.h-410) { height: auto; }
  :global(:root.tv) .when-available { margin-top: 1rem; }
  @media (hover: none) and (pointer: none) {
    .mt-80 { margin-top: 2rem; }
    .mt-80 :global(.h-410) { height: auto; }
    .when-available { margin-top: 1rem; }
  }
  .source-picker-btn {
    --ui-btn-gap: 0.6rem;
    padding-left: 3.4rem;
    padding-right: 1.2rem;
    justify-content: flex-start;
  }
  .dest-toggle {
    align-items: stretch;
    flex-shrink: 0;
    height: var(--input-height, 3.2rem);
    padding: 0.3rem;
    gap: 0.2rem;
    background: var(--surface-control);
  }
  .dest-seg {
    --ui-seg-height: auto;
    gap: 0.6rem;
    padding: 0 1.1rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.3rem;
  }
  .dest-label {
    max-width: 11rem;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  @media (max-width: 480px) {
    .dest-label { display: none; }
    .dest-seg { padding: 0 0.9rem; }
  }
  @container (max-width: 480px) {
    .dest-label { display: none; }
    .dest-seg { padding: 0 0.9rem; }
  }
  :global(:root.phone) .dest-toggle { height: var(--input-height); padding: 3px; }
  .source-picker-label {
    max-width: 15rem;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .not-aired-box {
    min-height: 20rem;
  }
  /* A phone with several servers: the chooser stretches over what Episode and Autoplay leave of the first row. */
  .source-picker-wide {
    flex: 1 1 auto;
    min-width: 0;
  }
  .source-picker-wide :global(.nd-trigger-wrap) {
    width: 100%;
    min-width: 0;
  }
  .source-picker-wide .source-picker-label {
    flex: 1 1 auto;
    min-width: 0;
    max-width: none;
  }
  /* Fixed-width Autoplay triggers so toggling on/off or counting down never shifts the toolbar row. */
  .autoplay-wrap {
    position: relative;
    width: 14.4rem;
    min-width: 14.4rem;
    flex-shrink: 0;
  }
  .autoplay-btn {
    width: 100%;
    padding-left: 3.4rem !important;
    padding-right: 1rem !important;
    justify-content: flex-start;
    text-align: left;
  }
  .autoplay-btn-label {
    display: inline-block;
    font-variant-numeric: tabular-nums;
  }
  .autoplay-compact {
    width: 7.4rem;
    min-width: 7.4rem;
    --ui-btn-px: 0.8rem;
    --ui-btn-gap: 0.45rem;
    flex-shrink: 0;
  }
  :global(:root.phone) .autoplay-compact {
    width: 72px;
    min-width: 72px;
    --ui-btn-px: 8px;
    --ui-btn-gap: 5px;
  }
  .autoplay-countdown {
    font-size: 1.25rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .episode-num-wrap {
    flex-shrink: 0;
  }
  .ep-picker-btn {
    width: auto;
    --ui-btn-min-width: 7.4rem;
    --ui-btn-px: 0.85rem;
    --ui-btn-gap: 0.45rem;
    justify-content: space-between;
    font-variant-numeric: tabular-nums;
  }
  :global(:root.phone) .ep-picker-btn {
    --ui-btn-min-width: 74px;
    --ui-btn-px: 9px;
    --ui-btn-gap: 4px;
  }
  .ep-prefix-inline {
    font-size: 1.2rem;
    font-weight: 600;
  }
  :global(:root.phone) .ep-prefix-inline {
    font-size: 12px;
  }
  .ep-val {
    font-weight: 600;
    color: var(--ink-strong);
  }
  .ep-custom-input {
    width: 8.4rem !important;
    background-color: var(--surface-control);
  }
  :global(:root.phone) .ep-custom-input {
    width: 82px !important;
  }
  .ep-menu-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100025;
  }
  .ep-menu-backdrop {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
  }
  .ep-menu-panel {
    position: fixed;
    width: 17.5rem;
    max-height: min(34rem, calc(100vh - 2.4rem));
    overflow-y: auto;
    padding: 0.45rem;
    border-radius: 0.75rem;
    background: var(--tip-bg);
    border: var(--tip-border, 1px solid var(--hairline-subtle));
    box-shadow: var(--tip-shadow);
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .ep-opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    width: 100%;
    min-height: 3.4rem;
    padding: 0.5rem 0.9rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.3rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.12s ease;
  }
  .ep-opt-custom {
    justify-content: flex-start;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .ep-opt-sep {
    height: 1px;
    margin: 0.25rem 0.4rem;
    background: hsla(var(--white-color-hsl), 0.07);
  }
  @media (hover: hover) {
    .ep-opt:hover {
      background: hsla(var(--white-color-hsl), 0.07);
    }
  }
  .ep-opt.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
  }
  .rs-sheet-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-bottom: 4px;
  }
  .rs-sheet-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    min-height: 46px;
    padding: 9px 12px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.92);
    font-size: 14px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition: background-color 0.12s ease;
  }
  .rs-sheet-row:active {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .rs-sheet-row.active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
  }
  .rs-sheet-custom {
    color: hsla(var(--white-color-hsl), 0.8);
    margin-bottom: 4px;
    background: hsla(var(--white-color-hsl), 0.05);
  }
  .rs-sheet-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .rs-sheet-right {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
  .rs-sheet-count {
    font-size: 12.5px;
    color: hsla(var(--white-color-hsl), 0.56);
    font-variant-numeric: tabular-nums;
  }
  .px-25 {
    padding-left: 2.5rem;
    padding-right: 2rem;
  }
  :global(.pulsing) {
    animation: pulse 1.2s ease-in-out infinite;
  }
  @keyframes pulse {
    0%, 100% { opacity: 1; }
    50% { opacity: 0.4; }
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.pulsing) {
      animation: none;
    }
  }
</style>