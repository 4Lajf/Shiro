<script>
  import { tick, onDestroy } from 'svelte'
  import { Play, Download, Trash2, Info, X, Wrench, RotateCcw } from 'lucide-svelte'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { seasonalSettings } from '@/modules/seasonal/settings.js'
  import { effectivePreferredGroup, clearGroup, clearedGroupNotice, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { status } from '@/modules/networking.js'
  import { remoteServerEnabled, remoteServerCanDownload, remoteServerLabel, remoteEpisodesByMedia, playRemoteEpisode, tryPlayRemoteEpisode, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { chooseDownloadTarget } from '@/modules/remoteServer/downloadTarget.js'
  import { isOfflineCacheSupported, offlineDownloads, saveRemoteEpisodeOffline, getOfflineEpisode } from '@/modules/remoteServer/offlineCache.js'
  import { buildRemoteDownloadPayload, remoteEpisodeMatches } from '@/modules/remoteServer/protocol.js'
  import { toast } from 'svelte-sonner'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { formatMap, getEpisodeMetadataForMedia, getAniMappings, cachedMalEpisode } from '@/modules/anime/anime.js'
  import { aniListEpisodeRows, episodeTitle } from '@/modules/anime/episodeTitle.js'
  import { loadTvmazeEpisodeTitles } from '@/modules/anime/tvmazeTitles.js'
  import { withTvmazeTitles } from '@/modules/anime/tvmazeEpisodes.js'
  import { getId } from '@/modules/anime/animehash.js'
  import { heldEpisodes } from '@/modules/anime/joinedFile.js'
  import { modal } from '@/modules/navigation.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { availableEpisodes, resolveBarTotal, resolveCardProgressState, UNKNOWN_EPISODE_TOTAL, episodeHasDownload, episodeRanges, nextEpisodeRange } from '@/modules/library/index.js'
  import { UNLINKED_NOTES } from '@/modules/library/lists.js'
  import { stagingTorrents, seedingTorrents, completedTorrents, loadedTorrent } from '@/modules/torrent.js'
  import { grabShow } from '@/modules/seasonal/grab/client.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import LibraryEpisodeCard from './LibraryEpisodeCard.svelte'
  import EpisodeContextMenu from './EpisodeContextMenu.svelte'
  import { canCorrect, correctedByViewer, startWrongShow, matchAgain } from '@/modules/library/wrongShowFlow.js'
  import { downloadsOfEpisode, reportWrongEpisode } from '@/modules/library/wrongEpisodeFlow.js'

  /** @type {import('@/modules/library/types.js').LibraryCard | null} */
  export let card = null
  export let drawer = false
  export let scoreFormat = undefined
  /** @type {Set<number> | null} */
  export let offlineEpisodeSet = null
  export let onPlay = () => {}
  export let onDownload = () => {}
  export let onRemove = () => {}
  /** @type {(card: any, episode: number) => void | Promise<void>} */
  export let onRemoveEpisode = () => {}
  /** Whether the Library has a card for a show (only shows on the viewer's lists do): "Wrong show…" says so before the answer. @type {(mediaId: number) => boolean} */
  export let isListed = () => true
  export let onClose = () => {}

  let epMeta = null
  /** TVmaze's titles for the selected show, by ani.zip key (`tvmazeTitles.js`). */
  let tvmazeTitles = null
  let destroyed = false
  let metaForId = null
  let metaSeq = 0
  let metaFetchTimer = null
  let metaRetry = null
  /** @type {Set<string>} active manual grabs keyed as `${mediaId}:${ep}` so switching shows preserves status */
  let grabbingKeys = new Set()
  /** @type {Set<number>} */
  let savingOfflineMediaIds = new Set()

  function grabbingForMedia (keys, mediaId) {
    /** @type {Set<number>} */
    const set = new Set()
    if (!mediaId) return set
    const prefix = `${mediaId}:`
    for (const key of keys) {
      if (key.startsWith(prefix)) set.add(Number(key.slice(prefix.length)))
    }
    return set
  }

  $: grabbingEps = grabbingForMedia(grabbingKeys, media?.id)
  $: remoteShowEps = media?.id ? ($remoteEpisodesByMedia.get(media.id) || []) : []
  $: savingOfflineThisShow = !!(media?.id && (
    savingOfflineMediaIds.has(media.id) ||
    Object.values($offlineDownloads || {}).some((d) => Number(d?.anilistId) === Number(media.id))
  ))
  $: canSaveShowOffline = isOfflineCacheSupported() && $remoteServerEnabled && !offline && remoteShowEps.length > 0

  async function saveNextEpisodesOffline () {
    const targetId = media?.id
    if (!targetId || savingOfflineThisShow || offline) return
    const watched = Number(card?.watched) || 0
    const candidates = remoteShowEps
      .filter((e) => Number(e.episode) > watched && !getOfflineEpisode(targetId, Number(e.episode)))
      .sort((a, b) => Number(a.episode) - Number(b.episode))
      .slice(0, 3)
    const picks = candidates.length
      ? candidates
      : remoteShowEps
          .filter((e) => !getOfflineEpisode(targetId, Number(e.episode)))
          .sort((a, b) => Number(a.episode) - Number(b.episode))
          .slice(0, 3)
    if (!picks.length) {
      toast.info('All available episodes are already saved offline')
      return
    }
    const targetTitle = title
    savingOfflineMediaIds = new Set([...savingOfflineMediaIds, targetId])
    try {
      let saved = 0
      let cancelled = false
      for (const ep of picks) {
        const res = await saveRemoteEpisodeOffline(ep, { title: targetTitle })
        if (res?.ok) saved++
        else if (res?.cancelled) {
          cancelled = true
          break
        }
      }
      if (saved) toast.success(`Saved ${saved} episode${saved === 1 ? '' : 's'} for offline viewing`, { description: targetTitle })
      else if (!cancelled) toast.error('Could not save episodes offline')
    } finally {
      if (!destroyed) {
        const next = new Set(savingOfflineMediaIds)
        next.delete(targetId)
        savingOfflineMediaIds = next
      }
    }
  }

  onDestroy(() => {
    destroyed = true
    metaForId = null
    clearTimeout(metaFetchTimer)
    clearTimeout(metaRetry)
  })

  $: media = card?.media
  $: title = media ? anilistClient.title(media) : ''
  // A MyAnimeList show with no single AniList entry (lists.js unlinkedMalMedia): the note, no actions, no episode list.
  $: unlinkedNote = media?.unlinked ? UNLINKED_NOTES[media.unlinked] || UNLINKED_NOTES.none : ''
  $: effectiveScoreFormat = scoreFormat ?? Helper.getUser()?.mediaListOptions?.scoreFormat
  $: userScoreLabel = Helper.formatListScore(media?.mediaListEntry?.score, effectiveScoreFormat)
  $: synopsis = media?.description
    ? media.description.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim()
    : ''
  $: offline = !!$status.match(/offline/i)
  $: available = card ? availableEpisodes(card) : new Set()
  $: progressState = card
    ? resolveCardProgressState(card, { offline, isAuthorized: Helper.isAuthorized(), available, offlineEpisodes: offlineEpisodeSet })
    : null
  $: primaryPlayDisabled = !!(progressState && !progressState.canPlayNext)
  $: primaryPlayLabel = progressState && !progressState.canPlayNext
    ? (progressState.statusText || 'Completed')
    : (progressState ? progressState.playLabel : 'Continue')
  $: deletableEpisodes = (() => {
    const set = new Set()
    for (const f of card?.files || []) {
      if (!f?.path) continue
      for (const ep of heldEpisodes(f)) set.add(ep)
    }
    for (const n of card?.torrentEpisodes || []) {
      const ep = Number(n)
      if (Number.isFinite(ep) && ep > 0) set.add(ep)
    }
    return set
  })()
  $: hasDeletableFiles = !!(card?.files || []).some(f => f?.path)
    || !!(card?.torrentEpisodes || []).length
    || !!(card?.torrentHashes || []).length
  $: knownTotal = card?.total || 0
  // An unknown total is a dash, never a guess.
  $: totalLabel = knownTotal || '-'
  // Slot count: known total, else assume 12 (still show ? in the episodes field)
  $: slotCount = resolveBarTotal({
    total: knownTotal,
    aired: card?.aired || 0,
    watched: card?.watched || 0,
    assume: UNKNOWN_EPISODE_TOTAL
  })
  // A long show is listed a hundred episodes at a time, with a menu of the hundreds, so every episode can be reached.
  $: ranges = episodeRanges(slotCount)
  let rangeIndex = 0
  /** @type {HTMLElement | undefined} */
  let listEl
  let shownForId = null
  // A newly selected show opens on the hundred the viewer is at, with the last episode they watched at the top.
  $: if ((media?.id ?? null) !== shownForId) {
    shownForId = media?.id ?? null
    episodeMenu?.close?.()
    const next = nextEpisodeRange(card?.watched || 0, slotCount)
    rangeIndex = next.index
    scrollToEpisode(shownForId, next.episode - 1)
  }
  $: range = ranges[Math.min(rangeIndex, ranges.length - 1)] || { start: 1, end: 0 }
  $: episodes = Array.from({ length: range.end - range.start + 1 }, (_, i) => range.start + i)
  // The number column is as wide as the longest number listed, so the titles line up.
  $: numWidth = `${Math.max(2.8, String(range.end).length * 0.9)}rem`

  function scrollToEpisode (id, ep) {
    tick().then(() => {
      if (!listEl || shownForId !== id) return
      const row = listEl.children[Math.max(0, ep - range.start)]
      listEl.scrollTop = row ? listEl.scrollTop + row.getBoundingClientRect().top - listEl.getBoundingClientRect().top : 0
    })
  }

  function showRangeFromTop () {
    if (listEl) listEl.scrollTop = 0
  }
  // Which group the next automatic download will take, and why. Shown here as well as in the search modal because this panel is
  // where a user reviews a whole season at once, which is when an inconsistent set of groups becomes visible.
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.preferredGroup
  ))
  // The unattended pin, not the browsing one — this tooltip claims what AutoGrab will take.
  // Said only when it names another group than the line it sits on (no tip repeats visible text).
  $: groupTip = ($groupAffinityVersion, describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))
  $: groupLineTip = groupTip && groupPref?.group && !groupTip.includes(groupPref.group) ? groupTip : ''

  function openFixTheSearch () {
    if (media?.id) openOverridesPanel({ anilistId: media.id })
  }

  // Every toast here names the show (the panel can be closed, or show another, by the time a grab answers).
  const showName = (of = media) => anilistClient.title(of) || 'This show'

  function resetGroupPreference () {
    const was = groupPref?.group
    if (clearGroup(media?.id)) toast.success(showName(), { description: clearedGroupNotice(was) })
  }
  $: airedCount = card?.aired || 0
  $: finished = media?.status === 'FINISHED'
  $: bannerImages = [
    media?.bannerImage,
    media?.trailer?.id ? `https://i.ytimg.com/vi/${media.trailer.id}/hqdefault.jpg` : null,
    media?.coverImage?.extraLarge
  ].filter(Boolean)
  $: fetching = fetchingTorrents($stagingTorrents, $loadedTorrent)
  // Changes when the client's downloads change, or when one being fetched learns which episodes it holds. It does not change
  // with a progress report: those arrive every second, and finding an episode's download reads the whole download history.
  // Empty while nothing is being fetched.
  $: downloadsKey = !fetching.length ? '' : [
    $loadedTorrent?.infoHash || '',
    ...[$stagingTorrents, $seedingTorrents, $completedTorrents].map(list => (list || []).map(t => t?.infoHash).join(',')),
    ...fetching.map(t => {
      const item = getId(t.infoHash, {}, true)
      return `${item?.updatedAt || 0}:${item?.files?.length || 0}`
    })
  ].join('|')
  $: hashByEp = episodeDownloads(media?.id, episodes, fetching, downloadsKey)
  $: downloadByEp = buildDownloadMap(hashByEp, fetching, grabbingEps)

  // The id is captured: by the time the metadata arrives the selection may be gone (media undefined).
  // Brief debounce avoids firing bursts of network lookups while clicking/arrowing rapidly across rows.
  $: if (media?.id && !media.unlinked && media.id !== metaForId) {
    const forId = media.id
    const forMedia = media
    const seq = ++metaSeq
    metaForId = forId
    epMeta = null
    tvmazeTitles = null
    clearTimeout(metaFetchTimer)
    clearTimeout(metaRetry)
    metaFetchTimer = setTimeout(() => {
      if (destroyed || seq !== metaSeq || metaForId !== forId) return
      getAniMappings(forId)
        .then(mappings => mappings && loadTvmazeEpisodeTitles(forId, mappings))
        .then(titles => { if (!destroyed && seq === metaSeq && metaForId === forId) tvmazeTitles = titles || null })
        .catch(() => {})
      getEpisodeMetadataForMedia(forMedia)
        .then(meta => { if (!destroyed && seq === metaSeq && metaForId === forId) epMeta = meta || null })
        .catch(() => { if (!destroyed && seq === metaSeq && metaForId === forId) epMeta = null })
        // Nothing came (the lookup failed, or the site has nothing yet): asked again after a minute while this show stays open.
        .finally(() => {
          if (!destroyed && seq === metaSeq && metaForId === forId) {
            clearTimeout(metaRetry)
            if (!epMeta) metaRetry = setTimeout(retryEpisodeMeta, 60_000, forId, seq, 1)
          }
        })
    }, 80)
  } else if ((!media?.id || media.unlinked) && metaForId !== null) {
    metaSeq++
    metaForId = null
    epMeta = null
    tvmazeTitles = null
    clearTimeout(metaFetchTimer)
    clearTimeout(metaRetry)
  }
  /** Asks for the open show's episode data again when the first ask brought nothing; only that, nothing else is reset. */
  function retryEpisodeMeta (forId, seq, attempt = 1) {
    if (destroyed || seq !== metaSeq || metaForId !== forId || epMeta || media?.id !== forId) return
    getEpisodeMetadataForMedia(media)
      .then(meta => { if (!destroyed && seq === metaSeq && metaForId === forId) epMeta = meta || null })
      .catch(() => {})
      .finally(() => {
        if (!destroyed && seq === metaSeq && metaForId === forId) {
          clearTimeout(metaRetry)
          if (!epMeta && attempt < 5) {
            metaRetry = setTimeout(retryEpisodeMeta, 60_000, forId, seq, attempt + 1)
          }
        }
      })
  }

  $: epRows = aniListEpisodeRows(media, withTvmazeTitles(epMeta, tvmazeTitles))
  $: episodeTitleOf = (ep) => episodeTitle({ row: epRows?.[ep], media, episode: ep, mal: cachedMalEpisode(media?.idMal, ep) }) || ''

  /** The downloads still being fetched: the queue, and the open one while it is incomplete. */
  function fetchingTorrents (staging, loaded) {
    const torrents = [...(staging || [])]
    if (loaded?.infoHash && (loaded.progress ?? 1) < 1) torrents.push(loaded)
    return torrents
  }

  /**
   * The download each listed episode comes from, when there is one. Single O(fetching.length) pass over
   * active downloads instead of scanning the entire animehash cache per episode.
   * @param {number|undefined} mediaId
   * @param {number[]} epList
   * @param {any[]} fetchingList
   * @param {string} key empty while nothing is being fetched: then nothing is looked up
   * @returns {Map<number, string>}
   */
  function episodeDownloads (mediaId, epList, fetchingList, key) {
    const map = new Map()
    if (!mediaId || !key || !fetchingList?.length) return map
    for (const torrent of fetchingList) {
      const hash = torrent?.infoHash
      if (!hash) continue
      const item = getId(hash, {}, true)
      if (!item) continue
      if (Array.isArray(item.files) && item.files.length) {
        for (const f of item.files) {
          if (f?.mediaId !== mediaId) continue
          for (const ep of heldEpisodes(f)) {
            if (!map.has(ep)) map.set(ep, hash)
          }
        }
      } else if (item.mediaId === mediaId) {
        const ep = Number(item.episode)
        if (Number.isFinite(ep) && ep > 0) {
          if (!map.has(ep)) map.set(ep, hash)
        } else if (!item.episode && item.episode !== 0) {
          // Unindexed batch torrent matching this media: show progress on listed episodes.
          for (const listedEp of epList) if (!map.has(listedEp)) map.set(listedEp, hash)
        }
      }
    }
    return map
  }

  /**
   * @param {Map<number, string>} hashes
   * @param {any[]} torrents
   * @param {Set<number>} grabbing
   */
  function buildDownloadMap (hashes, torrents, grabbing) {
    /** @type {Map<number, { progress: number, statusText: string }>} */
    const map = new Map()
    for (const ep of grabbing) {
      map.set(ep, { progress: 0, statusText: 'Looking for it…' })
    }
    for (const [ep, hash] of hashes) {
      const torrent = torrents.find(t => t.infoHash === hash)
      if (!torrent) continue
      const progress = Number(torrent.progress) || 0
      if (progress >= 1 && !grabbing.has(ep)) continue
      map.set(ep, {
        progress,
        statusText: progress > 0 ? `Downloading ${(progress * 100).toFixed(0)}%` : 'Downloading…'
      })
    }
    return map
  }

  $: remoteShowEpisodes = !offline && $remoteServerEnabled && media?.id ? ($remoteEpisodesByMedia.get(media.id) || []) : []
  $: isRemoteAvailable = (ep) => remoteShowEpisodes.some((entry) => remoteEpisodeMatches(entry, ep))
  $: isAired = (ep) => {
    if (available.has(ep) || offlineEpisodeSet?.has(ep) || isRemoteAvailable(ep)) return true
    if (airedCount > 0) return ep <= airedCount
    if (finished) return true
    // Align with resolveNextPlayEpisode for RELEASING/HIATUS shows lacking an AniList schedule so Episode 1 (or watched + 1) stays playable.
    if (media?.status !== 'NOT_YET_RELEASED') return ep <= (card?.watched || 0) + 1
    return false
  }
  $: isBlank = (ep) => !isAired(ep)

  /** Single click / configured action: open torrent search for this episode */
  function openTorrentSearch (ep) {
    if (!media || isBlank(ep)) return
    if (offline && (offlineEpisodeSet?.has(ep) || available.has(ep))) {
      onPlay(card, ep)
      return
    }
    if (offline) {
      toast.message(showName(), { description: 'Not saved on this device' })
      return
    }
    playAnime(media, ep, true)
  }

  /** Play episode via Library's unified play handler (offline -> paired server -> on-disk/torrent -> autoplay best). */
  function playEpisodeOnline (ep) {
    if (!media || isBlank(ep)) return
    onPlay(card, ep)
  }

  function latestAiredEpisode () {
    const aired = Number(card?.aired) || 0
    if (aired > 0) return aired
    return null
  }

  /** Double click: AutoGrab best match when missing (or send to remote server on TV) */
  async function autoGrabEpisode (ep) {
    if (!media || isBlank(ep)) return
    if (SUPPORTS.isTV && isRemoteAvailable(ep)) {
      tryPlayRemoteEpisode(media, ep)
      return
    }
    if (!SUPPORTS.isTV && (available.has(ep) || !!offlineEpisodeSet?.has(ep)) && !grabbingEps.has(ep)) {
      if (offlineEpisodeSet?.has(ep) && !available.has(ep)) {
        const offlineRec = getOfflineEpisode(media.id, ep)
        if (offlineRec) {
          playRemoteEpisode(offlineRec, { media, episode: ep, navigate: true })
          return
        }
      }
      playAnime(media, ep, false)
      return
    }
    const target = await chooseDownloadTarget({
      title: `Download episode ${ep}`,
      message: `Save ${showName()} episode ${ep} on your phone or send it to ${remoteServerLabel.value || 'your PC'}?`
    })
    if (!target || target === 'none') return
    if (target === 'remote') {
      if (isRemoteAvailable(ep)) {
        tryPlayRemoteEpisode(media, ep)
        return
      }
      await sendDownloadToRemote(buildRemoteDownloadPayload({ media, episode: ep }))
      return
    }
    if (offline) {
      toast.message(showName(), { description: 'Not saved on this device' })
      return
    }
    const grabKey = `${media.id}:${ep}`
    if (grabbingKeys.has(grabKey)) return

    grabbingKeys = new Set([...grabbingKeys, grabKey])
    const asked = media
    try {
      // Asked for by hand, so search the way the torrent modal does — every host, waited
      // on, extended mirrors if nothing turns up. The library is mostly finished shows,
      // where the fast unattended path is the wrong trade.
      const res = await grabShow({ anilistId: media.id, episode: ep, media })
      if (res?.picker) {
        // Nothing was taken (the group it waits for is absent, or no release would do): the
        // user picks, in the search modal for that episode, rather than AutoGrab picking another.
        toast.message(`${showName(asked)} · Episode ${res.picker.episode}`, { description: reasonLabel(res.picker.reason) })
        if (!destroyed) playAnime(asked, res.picker.episode, true)
      } else if (res?.ok) {
        toast.success(showName(asked), { description: `Episode ${ep} queued` })
      } else {
        toast.message(showName(asked), { description: reasonLabel(res?.reason || 'no_match') })
      }
    } catch (err) {
      // The error's own text is for the log, not the viewer (plain-words sweep 2026-11-11).
      console.error('grab failed', err)
      toast.error(showName(asked), { description: 'Could not download this episode. Try again, or choose a download yourself.', raw: err })
    } finally {
      if (!destroyed) {
        const next = new Set(grabbingKeys)
        next.delete(grabKey)
        grabbingKeys = next
      }
    }
  }

  /**
   * @param {'torrentSearch'|'download'|'downloadLatest'|'playOnline'|'playLatest'|'animeInfo'} action
   * @param {number} ep
   */
  function runEpisodeAction (action, ep) {
    if (!media) return
    const latest = latestAiredEpisode()
    switch (action) {
      case 'torrentSearch':
        openTorrentSearch(ep)
        break
      case 'playOnline':
        playEpisodeOnline(ep)
        break
      case 'playLatest':
        if (latest == null) {
          toast.message('No aired episode to play yet')
          return
        }
        playEpisodeOnline(latest)
        break
      case 'download':
        autoGrabEpisode(ep)
        break
      case 'downloadLatest':
        if (latest == null) {
          toast.message('No aired episode to download yet')
          return
        }
        autoGrabEpisode(latest)
        break
      case 'animeInfo':
        viewDetails()
        break
      default:
        openTorrentSearch(ep)
    }
  }

  // Every gesture acts on the episode that was clicked (owner 2026-11-10: "double-click acts on the row that was clicked"), with one
  // fixed meaning each (the settings cut of 2026-11-10); the right-click menu names them.
  const clickAction = 'torrentSearch'
  // A TV streams and keeps nothing (owner rule R528): a double press plays the episode there instead of downloading it (review of 4 Dec).
  const dblClickAction = SUPPORTS.isTV ? 'playOnline' : 'download'
  const middleClickAction = 'playOnline'
  // Which gesture does what, for the right-click menu (owner 2026-11-10: gestures are fine "as long as context menu documents this").
  const episodeGestures = [['Click', clickAction], ['Double-click', dblClickAction], ['Middle-click', middleClickAction]]
    .reduce((map, [name, action]) => ({ ...map, [action]: [...(map[action] || []), name] }), /** @type {Record<string, string[]>} */ ({}))

  function onEpClick (ep) {
    if ($phoneLayout && (available?.has?.(ep) || offlineEpisodeSet?.has?.(ep) || isRemoteAvailable(ep))) {
      onPlay(card, ep)
      return
    }
    runEpisodeAction(clickAction, ep)
  }

  function onEpDblClick (ep) {
    runEpisodeAction(dblClickAction, ep)
  }

  function onEpMiddleClick (ep) {
    runEpisodeAction(middleClickAction, ep)
  }

  /** @type {any} */
  let episodeMenu = null
  /** @type {number | null} */
  let menuEpisode = null
  let menuCanCorrect = false
  let menuByViewer = false
  let menuCanReport = false
  /** @param {MouseEvent} e @param {number} ep */
  function openEpisodeMenu (e, ep) {
    menuEpisode = ep
    // Read each time the menu opens: "Wrong show…" and its undo change what the Library lists for this file.
    menuCanCorrect = canCorrect(card, ep)
    menuByViewer = correctedByViewer(card, ep)
    // A download counts as this episode: it can be reported as the wrong one.
    menuCanReport = !!media?.id && !media.unlinked && downloadsOfEpisode(media.id, ep).length > 0
    episodeMenu?.open(e)
  }

  function viewDetails () {
    if (media) modal.open(modal.ANIME_DETAILS, media)
  }

  function remove () {
    if (!hasDeletableFiles) return
    onRemove(card)
  }

  function removeEpisode (ep) {
    if (!episodeHasDownload(card, ep)) return
    onRemoveEpisode(card, ep)
  }
</script>

{#if !card}
  <div class='details empty d-flex align-items-center justify-content-center text-muted'>
    Select a show
  </div>
{:else}
  <div class='details' class:drawer>
    {#if drawer}
      <button type='button' class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center close-btn' aria-label='Close' on:click={onClose}>
        <X size='1.8rem' />
      </button>
    {/if}

    <div class='banner position-relative flex-shrink-0'>
      <SmartImage
        class='banner-img w-full h-full'
        color={media?.coverImage?.color || 'var(--tertiary-color)'}
        images={[...bannerImages, './no_image_banner.jpg']}
      />
      <div class='banner-fade'></div>
    </div>

    <div class='body flex-1 min-h-0 d-flex flex-column'>
      <div class='static zoom-room'>
        <div class='hero d-flex align-items-end'>
          <div class='poster flex-shrink-0'>
            <SmartImage
              class='cover-img cover-ratio d-inline-block rounded w-full h-full'
              color={media?.coverImage?.color || 'var(--tertiary-color)'}
              images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
            />
          </div>
          <div class='hero-meta mw-0 flex-1'>
            <h3 class='title m-0 text-white font-weight-semi-bold font-size-20'>{title}</h3>
            <div class='stats text-muted'>
              <span>{formatMap[media?.format] || '-'}</span>
              {#if media?.status}
                <span>·</span>
                <span class='text-capitalize'>{media.status.replace(/_/g, ' ').toLowerCase()}</span>
              {/if}
              {#if userScoreLabel}
                <span>·</span>
                <span>{userScoreLabel}</span>
              {/if}
            </div>
            <!-- The show's note, changed or added in one press. -->
            <div class='note-row'><AnimeNoteBadge {media} interactive showEmptyPrompt /></div>
          </div>
        </div>

        {#if unlinkedNote}
          <p class='unlinked-note text-muted'>{unlinkedNote}</p>
          <p class='unlinked-note text-muted'>{card.watched || 0} / {totalLabel} watched</p>
        {:else}
        <!-- The torrent modal's controls: text actions as form controls, the rest as square icon buttons. -->
        <div class='actions d-flex align-items-center'>
          <button
            type='button'
            class='ui-btn ui-btn-primary font-weight-bold action-main action-primary'
            disabled={primaryPlayDisabled}
            data-dpad-entry={drawer && !primaryPlayDisabled ? '' : undefined}
            on:click={() => { if (!primaryPlayDisabled) onPlay(card, progressState?.canPlayNext ? progressState.nextEp : undefined) }}
          >
            <Play size='1.6rem' fill='currentColor' />
            <span>{primaryPlayLabel}</span>
          </button>
          <!-- A TV streams and keeps nothing locally (owner rule R528); when paired with a PC or custom server (item 2.51),
               this button sends the next missing episode there. -->
          {#if !SUPPORTS.isTV || $remoteServerCanDownload}
          <button type='button' class='ui-btn ui-btn-quiet action-main action-secondary' disabled={offline} data-dpad-entry={drawer && primaryPlayDisabled && !offline ? '' : undefined} on:click={() => onDownload(card)}>
            <Download size='1.6rem' />
            <span>{SUPPORTS.isTV ? `Download on ${$remoteServerLabel}` : 'Download'}</span>
          </button>
          {/if}
          {#if canSaveShowOffline}
          <button type='button' class='btn border-0 shadow-none pointer d-flex align-items-center justify-content-center action-main action-secondary' disabled={savingOfflineThisShow} on:click={saveNextEpisodesOffline}>
            <Download size='1.5rem' />
            <span>{savingOfflineThisShow ? 'Saving offline…' : 'Save next 3 offline'}</span>
          </button>
          {/if}
          <div class='action-icons d-flex align-items-center flex-shrink-0'>
            <button type='button' class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center flex-shrink-0 action-icon' data-dpad-entry={drawer && primaryPlayDisabled && (offline || (SUPPORTS.isTV && !$remoteServerCanDownload)) ? '' : undefined} title='Details' aria-label='Details' on:click={viewDetails}>
              <Info size='1.8rem' /><span class='action-icon-label'>Details</span>
            </button>
            <button type='button' class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center flex-shrink-0 action-icon' title='Fix the search' aria-label='Fix the search' on:click={openFixTheSearch}>
              <Wrench size='1.8rem' /><span class='action-icon-label'>Fix search</span>
            </button>
            <!-- Nothing is kept on a TV (owner rule R528), so nothing to delete there (review of 4 Dec). -->
            {#if !SUPPORTS.isTV}
            <button type='button' data-focus-tier='danger' class='btn btn-square border-0 shadow-none d-flex align-items-center justify-content-center flex-shrink-0 action-icon action-danger' disabled={!hasDeletableFiles} title='Delete downloaded files' aria-label='Delete downloaded files' on:click={remove}>
              <Trash2 size='1.8rem' /><span class='action-icon-label'>Delete</span>
            </button>
            {/if}
          </div>
        </div>

        {/if}

        {#if synopsis}
          <p class='synopsis text-muted'>{synopsis}</p>
        {/if}
      </div>

      {#if !unlinkedNote}
      <div class='episodes flex-1 min-h-0 d-flex flex-column'>
        <div class='episodes-head flex-shrink-0'>
          <div class='episodes-head-row d-flex align-items-center'>
            <h4 class='m-0 font-weight-semi-bold font-size-16 text-white'>Episodes</h4>
            <span class='ep-count text-muted'>{card.watched || 0} / {totalLabel} watched</span>
            {#if ranges.length > 1}
              <SelectMenu
                variant='control'
                class='bg-dark-light range-select'
                label='Episodes shown'
                options={ranges.map((r, i) => ({ value: i, label: `${r.start}–${r.end}` }))}
                bind:value={rangeIndex}
                on:change={showRangeFromTop}
              />
            {/if}
            <!-- The group every episode here comes from, on the header's free end instead of a line of its own (owner 2026-11-09:
                 "Downloads from ASW" is kinda wasting space). -->
            {#if groupPref}
              <span class='group-pref d-flex align-items-center ml-auto' use:hoverTip={groupLineTip}>
                <span class='text-muted'>From</span>
                <strong class='group-pref-name text-truncate'>{groupPref.group}</strong>
                {#if groupPref.source === 'learned'}
                  <button type='button' class='btn btn-square btn-link text-muted d-flex align-items-center justify-content-center group-pref-reset' title='Reset' aria-label='Forget this group' on:click={resetGroupPreference}>
                    <RotateCcw size='1.3rem' />
                  </button>
                {/if}
              </span>
            {/if}
          </div>
        </div>
        {#key `${media?.id ?? ''}:${rangeIndex}`}
        <div class='ep-list zoom-room d-flex flex-column flex-1 min-h-0 overflow-y-auto' style='--ep-num-width: {numWidth}' bind:this={listEl}>
          {#each episodes as ep (`${media?.id ?? ''}:${ep}`)}
            {@const dl = downloadByEp.get(ep)}
            <LibraryEpisodeCard
              episode={ep}
              title={episodeTitleOf(ep)}
              watched={ep <= (card.watched || 0)}
              onDisk={available.has(ep) || !!offlineEpisodeSet?.has(ep)}
              remoteReady={isRemoteAvailable(ep)}
              remoteLabel={$remoteServerLabel}
              aired={isAired(ep)}
              blank={isBlank(ep)}
              downloading={!!dl}
              progress={dl?.progress || 0}
              statusText={dl?.statusText || ''}
              canDelete={!SUPPORTS.isTV && deletableEpisodes.has(ep)}
              onSelect={() => onEpClick(ep)}
              onAutoGrab={() => onEpDblClick(ep)}
              onMiddleClick={() => onEpMiddleClick(ep)}
              onContextInfo={(e) => openEpisodeMenu(e, ep)}
              onDelete={() => removeEpisode(ep)}
            />
          {/each}
        </div>
        {/key}
        <EpisodeContextMenu bind:this={episodeMenu} episode={menuEpisode} {offline} isLocal={menuEpisode != null && (available.has(menuEpisode) || !!offlineEpisodeSet?.has(menuEpisode))} canDelete={!SUPPORTS.isTV && menuEpisode != null && episodeHasDownload(card, menuEpisode)} gestures={episodeGestures}
          canCorrect={menuCanCorrect} byViewer={menuByViewer} canReport={menuCanReport}
          onAction={(action) => menuEpisode != null && (action === 'delete' ? removeEpisode(menuEpisode) : action === 'wrongShow' ? startWrongShow({ card, episode: menuEpisode, isListed }) : action === 'matchAgain' ? matchAgain({ card, episode: menuEpisode }) : action === 'wrongEpisode' ? reportWrongEpisode({ mediaId: media?.id, episode: menuEpisode }) : runEpisodeAction(action, menuEpisode))} />
      </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .unlinked-note {
    margin: 1rem 0 0;
    font-variant-numeric: tabular-nums;
  }
  /* Framed like the list beside it (LibraryPage .list-pane). */
  .details {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--dark-color);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    border-radius: 0.4rem;
    overflow: hidden;
  }
  .details.empty {
    min-height: 28rem;
  }
  .details.drawer {
    border-radius: 0;
    border: 0;
    border-left: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
  }
  /* Below the window's menu bar (Menubar.svelte), which spans the top of the drawer and takes its clicks. */
  .close-btn {
    position: absolute;
    top: var(--titlebar-clearance, calc(32px + 1rem));
    right: 1rem;
    z-index: 5;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--dark-color-hsl), 0.78);
    color: hsla(var(--white-color-hsl), 0.9);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  @media (hover: hover) {
    .close-btn:hover {
      background: var(--dark-color-very-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  .banner {
    height: 12rem;
  }
  .banner :global(img),
  .banner :global(.banner-img) {
    object-fit: cover;
    display: block;
  }
  .banner-fade {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    background: linear-gradient(to bottom, hsla(var(--dark-color-hsl), 0.2) 0%, hsla(var(--dark-color-hsl), 0.7) 55%, var(--dark-color) 100%);
    pointer-events: none;
  }
  .body {
    padding: 0 1.5rem 1rem;
    margin-top: -6rem;
    position: relative;
    z-index: 1;
    overflow: hidden;
    min-height: 0;
  }
  .static {
    flex: 0 1 auto;
    max-height: 55%;
    overflow-y: auto;
    overscroll-behavior: contain;
    min-height: 0;
  }
  .hero {
    gap: 1.2rem;
    margin-bottom: 1.2rem;
  }
  .poster {
    width: 9rem;
    border-radius: 0.4rem;
    overflow: hidden;
    box-shadow: 0 0.8rem 2.4rem hsla(var(--black-color-hsl), 0.5);
  }
  .poster :global(img) {
    aspect-ratio: 152 / 220;
    object-fit: cover;
    display: block;
  }
  @supports not (aspect-ratio: 1) {
    .poster :global(img) {
      height: 13.03rem;
    }
  }
  .title {
    line-height: 1.2;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
    margin-top: 0.5rem;
  }
  .note-row {
    display: flex;
    min-width: 0;
    margin-top: 0.7rem;
  }
  .note-row:empty {
    display: none;
  }
  .actions {
    gap: 0.5rem;
    margin-bottom: 1rem;
  }
  .action-icons {
    gap: 0.5rem;
  }
  /* One height for every action (owner 2026-11-02: "the buttons are not uniform size"); the icon buttons are square. */
  .actions button {
    height: 3.6rem;
    min-height: 3.6rem;
    margin: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  .actions button.btn-square {
    width: 3.6rem;
    min-width: 3.6rem;
    padding: 0;
  }
  .action-secondary,
  .action-icon {
    background: var(--dark-color-light);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  @media (hover: hover) {
    .action-secondary:not(:disabled):hover,
    .action-icon:not(.action-danger):not(:disabled):hover {
      background: var(--dark-color-very-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  /* A finger: every action the app's touch height, still one size for all (31 pixels on a phone). */
  @media (pointer: coarse) {
    .actions button {
      height: 4.2rem;
      min-height: 4.2rem;
    }
    .actions button.btn-square {
      width: 4.2rem;
      min-width: 4.2rem;
    }
  }
  .action-main {
    flex: 1 1 0;
    min-width: 0;
    gap: 0.5rem;
    padding: 0 1.2rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .action-main span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  /* A phone: Continue and Download share the first line and the three square buttons follow on the next when there is no room,
     so no label is cut short ("Downl…" on a 360-pixel phone, look of 3 Dec). */
  @media (max-width: 575px) {
    .actions {
      flex-wrap: wrap;
    }
    .action-main {
      flex: 1 1 11rem;
      min-width: max-content;
    }
  }
  .action-danger:not(:disabled) {
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--danger-ink);
  }
  @media (hover: hover) {
    .action-danger:not(:disabled):hover {
      background: var(--danger-fill);
      color: hsl(var(--white-color-hsl));
    }
  }
  :global(:root.tv) .action-danger:not(:disabled):focus,
  :global(:root.gamepad-nav) .action-danger:not(:disabled):focus {
    background: var(--tv-danger-focus) !important;
    color: #ffffff !important;
    box-shadow: var(--tv-shadow-disc) !important;
  }
  :global(:root.tv) .action-danger:not(:disabled):focus :global(svg),
  :global(:root.gamepad-nav) .action-danger:not(:disabled):focus :global(svg) {
    color: #ffffff !important;
  }
  .action-danger:disabled {
    opacity: 0.4;
  }
  .group-pref {
    gap: 0.4rem;
    min-width: 0;
    padding-left: 1rem;
    font-size: 1.25rem;
  }
  .group-pref-name {
    color: hsl(var(--white-color-hsl));
    font-weight: 600;
    max-width: 14rem;
  }
  .group-pref-reset {
    width: 2.4rem;
    height: 2.4rem;
    min-height: 2.4rem;
    padding: 0;
  }
  .synopsis {
    font-size: 1.25rem;
    line-height: 1.5;
    margin: 0 0 1rem;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .episodes {
    flex: 1 1 45%;
    min-height: 16rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.08);
    padding-top: 1rem;
  }
  .episodes-head {
    margin-bottom: 0.8rem;
  }
  .episodes-head-row {
    flex-wrap: wrap;
    row-gap: 0.4rem;
  }
  .ep-count {
    margin-left: 0.8rem;
    font-size: 1.25rem;
    font-variant-numeric: tabular-nums;
  }
  .episodes-head-row :global(.range-select) {
    width: auto;
    height: 2.6rem;
    margin-left: 0.8rem;
    padding: 0 0.7rem;
    font-size: 1.15rem;
    font-variant-numeric: tabular-nums;
  }
  .ep-list {
    gap: 0.4rem;
    padding-bottom: 0.4rem;
    overscroll-behavior: contain;
  }
  /* A finger: the show's details, the watched count, the group and the episode range readable on a phone (they were 10.8 pixels),
     the count kept on one line (review of 4 Dec). After the rules above, which it lost to when it came first, and the range
     at the app's button height (it was 22 pixels tall; review of 4 Dec). */
  @media (pointer: coarse) {
    .stats,
    .group-pref,
    .synopsis,
    .ep-count,
    .episodes-head-row :global(.range-select) {
      font-size: 1.3rem;
    }
    .ep-count {
      white-space: nowrap;
    }
    .episodes-head-row :global(.range-select) {
      height: var(--button-height);
    }
  }
  @media (max-height: 820px), (max-width: 1200px) {
    .banner {
      height: 9rem;
    }
    .body {
      margin-top: -4.5rem;
    }
    .poster {
      width: 7.5rem;
    }
    .static {
      max-height: none;
      overflow: visible;
    }
    .synopsis {
      display: none;
    }
    .episodes {
      min-height: 18rem;
      flex-basis: 55%;
    }
  }
  /* A TV: title, buttons and episodes in one column that scrolls as the remote moves down; squeezed into the panel's height, the
     episode list was drawn over the title and the buttons (960 wide) or hid them (1920 wide), TV look of 3 Dec. The whole panel
     scrolls, not only the part under the picture, so Up from the buttons reaches Close above them (review of 4 Dec). */
  :global(:root.tv) .details {
    overflow-y: auto;
  }
  :global(:root.tv) .banner {
    height: 12rem;
  }
  :global(:root.tv) .body {
    margin-top: -6rem;
    flex: 0 0 auto;
    overflow: visible;
  }
  :global(:root.tv) .poster {
    width: 9.5rem;
  }
  :global(:root.tv) .static {
    flex: 0 0 auto;
    max-height: none;
    overflow: visible;
  }
  :global(:root.tv) .synopsis {
    display: block;
  }
  :global(:root.phone:not(.tv)) .synopsis {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 12px;
    line-height: 17px;
  }
  :global(:root.tv) .episodes {
    flex: 0 0 auto;
    min-height: 0;
  }
  :global(:root.tv) .ep-list {
    flex: 0 0 auto !important;
    overflow-y: visible !important;
    overscroll-behavior: auto !important;
  }
  /* A TV: the show's details, the watched count, the group and the episode range readable from the sofa (they were 12 pixels on a
     960-wide TV), the count kept on one line (review of 4 Dec). */
  :global(:root.tv) .stats,
  :global(:root.tv) .group-pref,
  :global(:root.tv) .synopsis,
  :global(:root.tv) .ep-count,
  :global(:root.tv) .episodes-head-row :global(.range-select) {
    font-size: 1.35rem;
  }
  :global(:root.tv) .ep-count {
    white-space: nowrap;
  }
  @media (hover: none) and (pointer: none) {
    .details {
      overflow-y: auto;
    }
    .banner {
      height: 12rem;
    }
    .body {
      margin-top: -6rem;
      flex: 0 0 auto;
      overflow: visible;
    }
    .poster {
      width: 9.5rem;
    }
    .static {
      flex: 0 0 auto;
      max-height: none;
      overflow: visible;
    }
    .synopsis {
      display: block;
    }
    .episodes {
      flex: 0 0 auto;
      min-height: 0;
    }
    .ep-list {
      flex: 0 0 auto !important;
      overflow-y: visible !important;
      overscroll-behavior: auto !important;
    }
    .stats,
    .group-pref,
    .synopsis,
    .ep-count,
    .episodes-head-row :global(.range-select) {
      font-size: 1.35rem;
    }
    .ep-count {
      white-space: nowrap;
    }
  }
  :global(:root.phone) .details.drawer {
    border-left: 0;
    background: var(--phone-bg, var(--dark-color));
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior: contain;
    touch-action: pan-y;
    padding-bottom: 0;
  }
  :global(:root.phone) .close-btn {
    position: fixed;
    top: max(12px, var(--safe-area-top, 0px));
    right: calc(12px + max(var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px)));
    width: 36px;
    height: 36px;
    border-radius: 0.4rem !important;
    transition: background-color 0.12s ease;
  }
  :global(:root.phone:not(.gamepad-nav)) .close-btn:not(:active),
  :global(:root.phone.gamepad-nav) .close-btn:not(:focus):not(:active) {
    background: var(--phone-glass, hsla(var(--dark-color-hsl), 0.84)) !important;
  }
  :global(:root.phone) .close-btn:active {
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
  }
  :global(:root.phone) .unlinked-note {
    font-size: 13px;
    line-height: 18px;
  }
  :global(:root.phone) .close-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .banner {
    height: calc(108px + var(--safe-area-top, 0px));
  }
  :global(:root.phone) .body {
    flex: 0 0 auto !important;
    overflow: visible !important;
    padding: 0 calc(var(--phone-gutter, 14px) + max(var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px))) max(18px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px)) calc(var(--phone-gutter, 14px) + var(--safe-area-left, 0px));
    margin-top: -52px;
  }
  :global(:root.phone) .static {
    flex: 0 0 auto !important;
    max-height: none !important;
    overflow: visible !important;
  }
  :global(:root.phone) .hero {
    gap: 12px;
    margin-bottom: 12px;
  }
  :global(:root.phone) .poster {
    width: 72px;
    height: 104px;
  }
  :global(:root.phone) .title {
    font-size: 17px !important;
    line-height: 22px !important;
  }
  :global(:root.phone) .stats,
  :global(:root.phone) .group-pref,
  :global(:root.phone) .ep-count {
    font-size: 12px !important;
    line-height: 16px !important;
  }
  .action-icon-label {
    display: none;
  }
  :global(:root.phone) .actions {
    gap: 8px;
    flex-wrap: wrap;
  }
  :global(:root.phone) .action-icons {
    flex: 1 0 100%;
    width: 100%;
    gap: 8px;
    margin-left: 0;
  }
  :global(:root.phone) .action-main {
    flex: 1 1 110px;
    min-width: max-content;
    max-width: 100%;
  }
  :global(:root.phone) .actions button {
    position: relative;
    height: 40px;
    min-height: 40px;
    border-radius: 0.4rem !important;
    font-size: 13px;
    transition: background-color 0.12s ease, transform 95ms ease;
  }
  :global(:root.phone) .actions button:not(:disabled):active {
    transform: scale(0.97);
  }
  :global(:root.phone) .close-btn:active {
    transform: scale(0.92);
  }
  .ep-list {
    animation: lib-ep-in 170ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  @keyframes lib-ep-in {
    from { opacity: 0; transform: translate3d(0, 6px, 0); }
    to { opacity: 1; transform: translate3d(0, 0, 0); }
  }
  :global(:root.tv) .ep-list {
    animation: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .ep-list {
      animation: none;
    }
    :global(:root.phone) .actions button:not(:disabled):active,
    :global(:root.phone) .close-btn:active {
      transform: none;
    }
  }
  :global(:root.phone) .actions button:not(.action-primary):not(:disabled):active {
    background: var(--gray-color-light) !important;
  }
  :global(:root.phone) .close-btn :global(svg) {
    width: 18px;
    height: 18px;
  }
  :global(:root.phone) .actions button :global(svg) {
    width: 16px;
    height: 16px;
  }
  :global(:root.phone) .actions button::after {
    content: '';
    position: absolute;
    top: -2px;
    right: -2px;
    bottom: -2px;
    left: -2px;
  }
  :global(:root.phone) .action-icons button.btn-square {
    flex: 1 1 0;
    width: auto;
    min-width: 0;
    height: 36px;
    min-height: 36px;
    padding: 0 8px;
    gap: 6px;
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 12px;
    font-weight: 600;
  }
  :global(:root.phone:not(.gamepad-nav)) .action-icons button.btn-square,
  :global(:root.phone.gamepad-nav) .action-icons button.btn-square:not(:focus) {
    background: var(--phone-surface-1, var(--dark-color-light)) !important;
  }
  :global(:root.phone) .action-icons button.btn-square::after {
    top: -4px;
    right: -2px;
    bottom: -4px;
    left: -2px;
  }
  :global(:root.phone) .action-icons button.btn-square :global(svg) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
    opacity: 0.85;
  }
  :global(:root.phone) .action-icons .action-icon-label {
    display: inline;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(:root.phone:not(.gamepad-nav)) .actions button.action-danger:not(:disabled):not(:active),
  :global(:root.phone.gamepad-nav) .actions button.action-danger:not(:disabled):not(:focus):not(:active) {
    background: hsla(var(--danger-fill-hsl), 0.16) !important;
    color: var(--phone-danger-text, var(--danger-ink));
  }
  :global(:root.phone) .actions button.action-danger:not(:disabled):active {
    background: var(--phone-danger-bg, var(--danger-fill)) !important;
    color: hsl(var(--white-color-hsl));
  }
  :global(:root.phone) .actions > .action-primary {
    background: hsl(var(--white-color-hsl)) !important;
    border-color: transparent !important;
    color: var(--dark-color) !important;
  }
  :global(:root.phone) .actions > .action-primary:not(:disabled):active {
    background: var(--white-color-dim) !important;
  }
  :global(:root.phone) .actions > .action-primary:disabled {
    opacity: 0.45;
  }
  :global(:root.phone) .episodes {
    flex: 0 0 auto !important;
    min-height: 0 !important;
    overflow: visible !important;
    border-top-color: var(--phone-hairline, hsla(var(--white-color-hsl), 0.07));
    padding-top: 10px;
  }
  :global(:root.phone) .ep-list {
    flex: 0 0 auto !important;
    overflow-y: visible !important;
    overscroll-behavior: auto !important;
    gap: 8px;
  }
  :global(:root.phone) .episodes-head {
    margin-bottom: 8px;
  }
  :global(:root.phone) .episodes-head-row {
    row-gap: 8px;
  }
  :global(:root.phone) .episodes-head h4 {
    font-size: 14px !important;
    line-height: 20px !important;
  }
  :global(:root.phone) .episodes-head-row :global(.range-select) {
    position: relative;
    height: 36px;
    min-height: 36px;
    padding: 0 10px;
    font-size: 12px !important;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .episodes-head-row :global(.range-select::after) {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  :global(:root.phone) .group-pref-reset {
    position: relative;
    width: 36px;
    height: 36px;
    min-height: 36px;
    border-radius: 0.4rem;
    transition: background-color 0.12s ease;
  }
  :global(:root.phone:not(.gamepad-nav)) .group-pref-reset:not(:active),
  :global(:root.phone.gamepad-nav) .group-pref-reset:not(:focus):not(:active) {
    color: hsla(var(--white-color-hsl), 0.6) !important;
  }
  :global(:root.phone) .group-pref-reset :global(svg) {
    width: 14px;
    height: 14px;
  }
  :global(:root.phone) .group-pref-reset:active {
    background: var(--phone-surface-2, var(--dark-color-very-light));
    color: hsla(var(--white-color-hsl), 0.9) !important;
  }
  :global(:root.phone) .group-pref-reset::after {
    content: '';
    position: absolute;
    top: -4px;
    right: -4px;
    bottom: -4px;
    left: -4px;
  }
  @media (min-width: 769px) {
    :global(:root.phone) .body {
      padding-left: calc(var(--phone-gutter, 14px) + max(0px, calc(var(--safe-area-left, 0px) - max(0px, 100vw - 560px))));
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .banner {
      height: calc(82px + var(--safe-area-top, 0px));
    }
    :global(:root.phone) .body {
      margin-top: -40px;
      padding-left: calc(var(--phone-gutter, 14px) + max(0px, calc(var(--safe-area-left, 0px) - max(0px, 100vw - 560px))));
      padding-bottom: max(18px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
    }
    :global(:root.phone) .hero {
      margin-bottom: 10px;
    }
    :global(:root.phone) .poster {
      width: 60px;
      height: 86px;
    }
    :global(:root.phone) .actions {
      flex-wrap: nowrap;
      gap: 6px;
    }
    :global(:root.phone) .action-main {
      flex: 1 1 0;
      min-width: 0;
    }
    :global(:root.phone) .action-icons {
      flex: 0 0 auto;
      width: auto;
      gap: 6px;
    }
    :global(:root.phone) .action-icons button.btn-square {
      flex: 0 0 auto;
      width: 38px;
      height: 40px;
      min-height: 40px;
      padding: 0;
    }
    :global(:root.phone) .action-icons .action-icon-label {
      display: none;
    }
  }
</style>
