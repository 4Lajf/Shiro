<script>
  // The one right-click menu of a show, wherever a show is shown (owner 2026-11-02: "unify the context menus so they are
  // the same in the same places"): the seasonal poster's menu, item for item. A surface adds its own items only below,
  // in the `extra` slot. No mouse-button glyphs beside the items (owner 2026-11-03: usage hints removed).
  import { onDestroy, tick } from 'svelte'
  import { windowControls, windowFocusKeeper } from '@/modules/lib/windowFocus.js'
  import { Search, Download, Play, MonitorPlay } from 'lucide-svelte'
  import { toast } from 'svelte-sonner'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { modal, registerBackOverlay } from '@/modules/navigation.js'
  import { openAnimeDetails } from '@/modules/seasonal/hooks.js'
  import { grabShow, grabMissing, grabEntireAnime, grabQueue } from '@/modules/seasonal/grab/client.js'
  import { localDiskMap, countBehindDisk, countOnDiskEpisodes } from '@/modules/seasonal/grab/localDisk.js'
  import { waitingBehind } from '@/modules/seasonal/grab/grabBadge.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiru.js'
  import { reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { updateSeasonalSettings, seasonalSettings } from '@/modules/seasonal/settings.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { openAirDates, hasAirDates } from '@/modules/seasonal/airDatesPanel.js'
  import { askedFrom, coveredByList, WHEN_AVAILABLE_WORDS } from '@/modules/seasonal/grab/whenAvailableCore.js'
  import { askWhenAvailable, stopWhenAvailable } from '@/modules/seasonal/grab/whenAvailable.js'
  import { adultRefused } from '@/modules/seasonal/grab/waitingForRelease.js'
  import { settings as appSettings } from '@/modules/settings.js'
  import Helper from '@/modules/providers/helper.js'
  import { showMenuRows } from '@/modules/seasonal/showMenuRows.js'
  import { effectivePreferredGroup, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { remoteServerCanDownload, remoteServerLabel, sendDownloadToRemote, tryPlayRemoteEpisode } from '@/modules/remoteServer/client.js'
  import { getOfflineEpisode, offlineEpisodes } from '@/modules/remoteServer/offlineCache.js'
  import { status as networkStatus } from '@/modules/networking.js'
  import { buildRemoteDownloadPayload } from '@/modules/remoteServer/protocol.js'
  import { playAnime } from '@/modals/torrent/TorrentModal.svelte'
  import { availableEpisodes, filesByMedia, torrentInfoForAllMedia, resolveNextPlayEpisode } from '@/modules/library/index.js'
  import { notesVersion, liveNoteOf, parseAnimeNote, getKnownNoteLabels, openNoteEditor, saveAnimeNote } from '@/modules/animeNotes.js'
  import { prefersReducedMotion } from '@/modules/motion.js'
  import { hasWatchPlan, openWatchPlanEditor } from '@/modules/seasonal/watchCalendarStore.js'

  /** How many notes used before the menu offers as one press each. */
  const QUICK_NOTES = 2
  /** The longest note a row shows whole: the menu is as wide as its longest row. */
  const NOTE_FITS = 28
  /** @param {string} text */
  const shortNote = (text) => (text.length > NOTE_FITS ? `${text.slice(0, NOTE_FITS - 1).trimEnd()}…` : text)

  /** @type {import('@/modules/seasonal/types.js').MissedCard & { targetEpisode?: number | null }} */
  export let card
  /** True while a download this menu started is being looked for (the card can show it too). */
  export let grabbing = false
  export let menuOpen = false
  /** The gestures the card answers to, by action ('search', 'download', 'play', 'online', 'details'), named beside those entries (owner 2026-11-10:
   *  gestures are fine "as long as context menu documents this"). @type {Record<string, string>} */
  export let gestures = {}
  /** The card is a "My calendar" session: its own rows edit the schedule, so the menu leaves out its calendar row. */
  export let hideCalendarItem = false

  let menuX = 0
  let menuY = 0
  let menuEl = null
  let menuLayerEl = null

  /** Keep overlays on document.body — card scale/filter break position:fixed. */
  function ensureBody (node) {
    if (node && node.parentNode !== document.body) document.body.appendChild(node)
  }

  function portal (node) {
    ensureBody(node)
    return {
      update () { ensureBody(node) },
      destroy () {
        if (node.parentNode) node.parentNode.removeChild(node)
      }
    }
  }

  /**
   * Place a fixed menu at viewport (clientX, clientY), then correct if a
   * transformed/filtered ancestor still skews getBoundingClientRect.
   */
  let menuRendered = false
  let menuShown = false
  let lastMenuOpen = false
  let menuOpenRaf = 0
  let menuCloseTimer = null
  let sheetDragStartY = 0
  let sheetDragStartTime = 0
  let sheetDragY = 0
  let sheetDragging = false
  let sheetDidDrag = false

  function clampMenu (clientX, clientY) {
    if (!menuEl) return
    const pad = 8
    const w = menuEl.offsetWidth || 220
    const h = menuEl.offsetHeight || 200
    let x = Math.min(Math.max(pad, clientX), Math.max(pad, window.innerWidth - w - pad))
    let y = Math.min(Math.max(pad, clientY), Math.max(pad, window.innerHeight - h - pad))

    if (menuLayerEl && menuLayerEl.parentNode !== document.body) {
      menuEl.style.left = `${x}px`
      menuEl.style.top = `${y}px`
      const rect = menuEl.getBoundingClientRect()
      const dx = x - rect.left
      const dy = y - rect.top
      if (dx || dy) {
        x += dx
        y += dy
      }
    }

    menuX = x
    menuY = y
  }

  async function syncMenuOpen () {
    if (menuCloseTimer) { clearTimeout(menuCloseTimer); menuCloseTimer = null }
    if (menuOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(menuOpenRaf); menuOpenRaf = 0 }
    sheetDragY = 0
    sheetDragging = false
    sheetDidDrag = false
    menuRendered = true
    if (prefersReducedMotion() || SUPPORTS.isTV || typeof requestAnimationFrame !== 'function') {
      menuShown = true
      return
    }
    await tick()
    if (!menuOpen) return
    ensureBody(menuLayerEl)
    void menuEl?.offsetHeight
    menuOpenRaf = requestAnimationFrame(() => {
      menuOpenRaf = 0
      if (menuOpen) menuShown = true
    })
  }

  async function syncMenuClose () {
    if (menuOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(menuOpenRaf); menuOpenRaf = 0 }
    sheetDragging = false
    if (sheetDragY > 0) {
      await tick()
      if (menuOpen) return
      void menuEl?.offsetHeight
      sheetDragY = 0
    }
    menuShown = false
    if (menuCloseTimer) clearTimeout(menuCloseTimer)
    const delay = (prefersReducedMotion() || SUPPORTS.isTV) ? 0 : (SUPPORTS.isPhone ? 230 : 120)
    if (delay === 0) {
      menuRendered = false
    } else {
      menuCloseTimer = setTimeout(() => {
        menuCloseTimer = null
        if (!menuOpen) menuRendered = false
      }, delay)
    }
  }

  // Must run before derived menu state (`menuActive`, `menuProgress`, `rows`) so `menuRendered` is updated in the same
  // Svelte update pass when `menuOpen` changes, while staying populated during close animations until unmounted.
  $: if (menuOpen !== lastMenuOpen) {
    lastMenuOpen = menuOpen
    if (menuOpen) syncMenuOpen()
    else syncMenuClose()
  }
  $: menuActive = menuOpen || menuRendered

  $: media = card?.media
  $: airedCount = Math.max(0, card?.latestAired || 0)
  $: watchedCount = Math.min(Math.max(0, card?.progress || 0), airedCount || card?.progress || 0)
  $: behindCount = Math.max(0, card?.behind || (airedCount - watchedCount))
  /** True watched progress from the user's list (0 if not tracked on any list yet, even on public airing cards). */
  $: actualWatched = media?.mediaListEntry
    ? Math.min(Math.max(0, Number(card?.progress ?? media.mediaListEntry.progress) || 0), airedCount || Number(card?.progress ?? media.mediaListEntry.progress) || 0)
    : (signedIn ? watchedCount : 0)
  $: menuProgress = (() => {
    if (!menuActive || !airedCount || !media?.id) return null
    try {
      let effectiveDiskMap = $localDiskMap
      if (!SUPPORTS.isTV) {
        const extra = {}
        let hasExtra = false
        for (const ep of localAvailableFor(media.id)) {
          const k = `${media.id}:${ep}`
          if (!effectiveDiskMap?.[k]) {
            extra[k] = true
            hasExtra = true
          }
        }
        if ($offlineEpisodes && typeof $offlineEpisodes === 'object') {
          for (const item of Object.values($offlineEpisodes)) {
            if (Number(item?.anilistId) !== Number(media.id)) continue
            const ep = Number(item?.episode)
            if (!Number.isFinite(ep) || ep <= 0) continue
            const k = `${media.id}:${ep}`
            if (!effectiveDiskMap?.[k] && !extra[k]) {
              extra[k] = true
              hasExtra = true
            }
          }
        }
        if (hasExtra) effectiveDiskMap = { ...(effectiveDiskMap || {}), ...extra }
      }
      const downloaded = SUPPORTS.isTV ? 0 : countOnDiskEpisodes(media.id, effectiveDiskMap)
      const disk = SUPPORTS.isTV ? { behind: Math.max(0, airedCount - actualWatched), ready: 0, missing: 0 } : countBehindDisk({ media, progress: actualWatched, latestAired: airedCount }, effectiveDiskMap)
      const events = SUPPORTS.isTV || !Array.isArray($grabQueue) ? [] : $grabQueue.filter((ev) => ev?.anilistId === media.id)
      const waiting = SUPPORTS.isTV ? 0 : Math.min(disk.missing, waitingBehind(events, { progress: actualWatched, aired: airedCount, now: Date.now(), onDisk: (ep) => !!effectiveDiskMap?.[`${media.id}:${ep}`] }))
      const missing = SUPPORTS.isTV ? 0 : Math.max(0, disk.missing - waiting)
      const wRatio = Math.min(1, Math.max(0, actualWatched / airedCount))
      const rRatio = SUPPORTS.isTV ? 0 : Math.min(1 - wRatio, Math.max(0, disk.ready / airedCount))
      const mRatio = SUPPORTS.isTV ? 0 : Math.min(1 - wRatio - rRatio, Math.max(0, missing / airedCount))
      return { watched: actualWatched, downloaded, missing, waiting, aired: airedCount, wRatio, rRatio, mRatio }
    } catch (err) {
      console.error('ShowContextMenu menuProgress failed', err)
      return null
    }
  })()
  $: effectiveBehind = media?.mediaListEntry
    ? Math.max(0, airedCount - actualWatched)
    : (signedIn ? behindCount : Math.max(0, airedCount - (menuProgress?.downloaded || 0)))
  /** The episode the menu acts on: the card's own episode, else the next unwatched aired one. */
  $: grabTargetEp = card?.targetEpisode ?? (behindCount > 0 ? (Number(card?.nextEpisode) || watchedCount + 1) : null)
  // Which of the four top rows are greyed, why, and the episode "Find downloads", "Play" and "Download" are about
  // (showMenuRows.js): signed out, those work offline too with no sign-in required.
  let signedIn = true
  function offlineEpisodeSetFor (mediaId) {
    if (!mediaId) return null
    /** @type {Set<number>} */
    const set = new Set()
    for (const item of Object.values(offlineEpisodes.value || {})) {
      if (Number(item?.anilistId) !== Number(mediaId)) continue
      const ep = Number(item?.episode)
      if (Number.isFinite(ep) && ep > 0) set.add(ep)
    }
    return set.size ? set : null
  }

  function localAvailableFor (mediaId) {
    if (!mediaId) return new Set()
    const files = filesByMedia().get(mediaId) || []
    const torrents = torrentInfoForAllMedia().get(mediaId)
    return availableEpisodes({ files, torrentEpisodes: torrents?.episodes || [] })
  }

  function resolveMenuPlayState (offlineNow) {
    if (!media?.id) return { ep: null, offWhy: '', avail: new Set() }
    const avail = localAvailableFor(media.id)
    const offlineSet = offlineEpisodeSetFor(media.id)
    if (card?.playDisabledWhy) {
      return { ep: targetEpisode(), offWhy: card.playDisabledWhy, avail }
    }
    if ('targetEpisode' in (card || {}) && card.targetEpisode != null) {
      const ep = Number(card.targetEpisode)
      const hasLocal = avail.has(ep) || !!offlineSet?.has(ep) || !!getOfflineEpisode(media.id, ep)?.localPath
      return { ep, offWhy: offlineNow && !hasLocal ? 'Offline' : '', avail }
    }
    if (offlineNow) {
      const resolved = resolveNextPlayEpisode(
        { watched: actualWatched, aired: airedCount, total: Number(media?.episodes) || 0, media },
        { available: avail, offlineEpisodes: offlineSet, offline: true }
      )
      if (resolved.playable) return { ep: resolved.nextEp, offWhy: '', avail }
      const why = resolved.isOfflineUnavailable
        ? 'Offline'
        : (resolved.isNotReleased ? 'Not aired' : (resolved.isCaughtUpAiring ? 'Caught up' : 'Completed'))
      return { ep: null, offWhy: why, avail }
    }
    return { ep: targetEpisode(), offWhy: '', avail }
  }

  // Compute menu-only derived state lazily while the menu is open/rendered so 200+ closed cards do zero work on store updates.
  $: isOffline = !!$networkStatus.match(/offline/i)
  $: rows = (() => {
    if (!menuActive) return null
    const base = showMenuRows({ behindEpisode: grabTargetEp, latestAired: card?.latestAired, behind: effectiveBehind, signedIn })
    const playState = resolveMenuPlayState(isOffline)
    const offlineOverrides = isOffline
      ? {
          find: { off: true, why: 'Offline' },
          download: { off: true, why: 'Offline' },
          missing: { off: true, why: 'Offline' }
        }
      : {}
    if (playState.offWhy) {
      return {
        ...base,
        ...offlineOverrides,
        openEpisode: playState.ep ?? base.openEpisode,
        play: { off: true, why: playState.offWhy }
      }
    }
    if (isOffline) {
      return {
        ...base,
        ...offlineOverrides,
        openEpisode: playState.ep ?? base.openEpisode
      }
    }
    return base
  })()
  $: showCfg = menuActive ? ($seasonalSettings.perShow?.[media?.id] || null) : null
  $: showEnabled = showCfg?.enabled !== false
  $: hasShowOverride = !!(showCfg && (showCfg.preferredGroup || showCfg.autoGrabGroup || showCfg.allowUntrusted || showCfg.titleOverrides?.length || showCfg.episodeNumbering || showCfg.episodeOffset != null))
  $: groupPref = menuActive ? ($groupAffinityVersion, effectivePreferredGroup(media?.id, showCfg?.preferredGroup)) : null
  $: hasLearnedGroup = !!(groupPref && groupPref.source === 'learned')

  onDestroy(() => {
    if (menuCloseTimer) { clearTimeout(menuCloseTimer); menuCloseTimer = null }
    if (menuOpenRaf && typeof cancelAnimationFrame === 'function') { cancelAnimationFrame(menuOpenRaf); menuOpenRaf = 0 }
  })

  /** Open the menu at a mouse event's position (a card's `contextmenu`). */
  export async function open (e) {
    e?.preventDefault?.()
    e?.stopPropagation?.()
    const clientX = e?.clientX ?? 0
    const clientY = e?.clientY ?? 0
    menuX = clientX
    menuY = clientY
    try { signedIn = !!Helper.hasList() } catch { signedIn = true }
    // The notes used most, read when the menu opens: a closed menu reads nothing.
    try { quickNotes = getKnownNoteLabels([], { limit: QUICK_NOTES }) } catch { quickNotes = [] }
    // Whether the show is on "My calendar", read when the menu opens.
    try { hasSchedule = hasWatchPlan(media?.id) } catch { hasSchedule = false }
    menuByKeys = openedByKeys()
    if (SUPPORTS.isPhone) {
      try { navigator.vibrate?.(18) } catch {}
    }
    menuOpen = true
    menuRendered = true
    if (lastMenuOpen) syncMenuOpen()
    await tick()
    ensureBody(menuLayerEl)
    if (!SUPPORTS.isPhone) {
      clampMenu(clientX, clientY)
    }
  }

  export function close () {
    sheetDragging = false
    sheetDragY = 0
    menuOpen = false
  }

  // A keyboard or a TV remote: the menu opens on its first item, and closed (Esc, Back, or a pick that stays on the page) it gives
  // the focus back to what opened it; it fell to the page body, from where the remote had to find its way again (review of 3 Dec).
  // Opened with a mouse, the focus stays where it was.
  let menuByKeys = false
  const menuFocus = windowFocusKeeper({
    active: () => (document.activeElement === document.body ? null : document.activeElement),
    frame: () => menuEl,
    isOpen: () => menuOpen,
    controls: (frame) => (menuByKeys ? windowControls(frame) : []),
    later: (fn, ms) => tick().then(() => setTimeout(fn, ms))
  })
  $: menuFocus(menuOpen)

  /** A TV, or a keyboard's focus on what opened the menu (a mouse's or a finger's focus is not :focus-visible). */
  function openedByKeys () {
    try {
      return document.documentElement.classList.contains('tv') || matchMedia('(hover: none) and (pointer: none)').matches || !!document.activeElement?.matches(':focus-visible')
    } catch { return false }
  }

  /** Esc closes the menu, as the release card's menu does (owner 2026-11-01: "the context meni doesnt close on ESC"). */
  function onWindowKey (/** @type {KeyboardEvent} */ e) {
    if (menuOpen && e.key === 'Escape' && !e.defaultPrevented) {
      e.preventDefault()
      e.stopImmediatePropagation()
      close()
    }
  }
  let keyListening = false
  let unregBack = null
  $: if (menuOpen && ($modal[modal.UPDATE_PROMPT] || $modal[modal.MINIMIZE_PROMPT])) {
    close()
  }
  $: if (typeof window !== 'undefined') {
    if (menuOpen && !keyListening) {
      keyListening = true
      window.addEventListener('keydown', onWindowKey, true)
      if (!unregBack) unregBack = registerBackOverlay(() => { close(); return true })
    } else if (!menuOpen && keyListening) {
      keyListening = false
      window.removeEventListener('keydown', onWindowKey, true)
      if (unregBack) { unregBack(); unregBack = null }
    }
  }
  onDestroy(() => {
    if (keyListening && typeof window !== 'undefined') {
      keyListening = false
      window.removeEventListener('keydown', onWindowKey, true)
    }
    if (unregBack) { unregBack(); unregBack = null }
    menuFocus(false)
  })

  /** Episode to search / grab / watch for this card. */
  function targetEpisode () {
    if (grabTargetEp != null) return grabTargetEp
    const latest = Number(card?.latestAired)
    return Number.isFinite(latest) && latest >= 1 ? latest : null
  }

  /** @param {{ autoplayBest?: boolean }} [opts] */
  export async function search (opts = {}) {
    const targetMedia = media
    const ep = targetEpisode()
    close()
    if (!targetMedia?.id) return
    await tick()
    if (ep == null) {
      openAnimeDetails(targetMedia)
      return
    }
    modal.open(modal.TORRENT_MENU, { media: targetMedia, episode: ep, autoplayBest: !!opts.autoplayBest })
  }

  export async function streamBest () {
    const targetMedia = media
    const offlineNow = !!networkStatus.value?.match(/offline/i)
    const playState = targetMedia?.id ? resolveMenuPlayState(offlineNow) : null
    close()
    if (!targetMedia?.id || !playState) return
    if (playState.offWhy) {
      toast.message(showName(), { description: playState.offWhy === 'Offline' ? 'Not saved on this device' : playState.offWhy })
      return
    }
    const ep = playState.ep
    await tick()
    if (ep == null) {
      openAnimeDetails(targetMedia)
      return
    }
    // Match Library playback: honor locally saved offline copy / paired remote server / on-disk or tracked torrent first.
    if (tryPlayRemoteEpisode(targetMedia, ep)) return
    if (playState.avail.has(ep)) {
      playAnime(targetMedia, ep, false)
      return
    }
    if (offlineNow) {
      toast.message(showName(), { description: 'Not saved on this device' })
      return
    }
    modal.open(modal.TORRENT_MENU, { media: targetMedia, episode: ep, autoplayBest: true })
  }

  /**
   * A hand grab that took nothing for its episode (`grabShow`'s `picker`): the user picks, in
   * the search modal for that episode, rather than AutoGrab falling back to another group.
   * @param {{ episode: number, reason: string }} picker
   */
  function openGrabPicker (picker) {
    if (!media?.id) return
    toast.message(`${showName()} · Episode ${picker.episode}`, { description: reasonLabel(picker.reason) })
    modal.open(modal.TORRENT_MENU, { media, episode: picker.episode })
  }

  // Every toast here names the show: the menu is gone when it shows, and several shows can be asked for at once.
  const showName = () => anilistClient.title(media) || 'This show'

  async function runGrab (fn, okMsg) {
    close()
    if (!media?.id || grabbing) return
    grabbing = true
    try {
      const res = await fn()
      if (res?.picker) openGrabPicker(res.picker)
      else if (res?.ok && !res?._toasted) toast.success(showName(), { description: okMsg })
      else if (!res?.ok) toast.message(showName(), { description: reasonLabel(res?.reason || 'no_match') })
    } catch (err) {
      // The error's own text is for the log, not the viewer (plain-words sweep 2026-11-11).
      console.error('grab failed', err)
      toast.error(showName(), { description: 'Could not download this episode. Try again, or choose a download yourself.', raw: err })
    } finally {
      grabbing = false
    }
  }

  /**
   * The app picks a download for the row's episode and starts it. Also the card's double-click, which can come with the menu
   * never opened: whether the viewer is signed in is read now. False when there is no episode to take (the caller may open the
   * downloads window instead).
   */
  export function downloadBest () {
    let signedInNow = true
    try { signedInNow = !!Helper.hasList() } catch { signedInNow = true }
    const ep = showMenuRows({ behindEpisode: grabTargetEp, latestAired: card?.latestAired, behind: behindCount, signedIn: signedInNow }).downloadEpisode
    if (ep == null || !media?.id) return false
    if (SUPPORTS.isTV) {
      if (remoteServerCanDownload.value) {
        close()
        return sendDownloadToRemote(buildRemoteDownloadPayload({ media, episode: ep }))
      }
      return false
    }
    // Signed out the show is on no list: the app's stored data of the show goes with the request (grab/client.js `grabShow`).
    return runGrab(() => grabShow({ anilistId: media.id, episode: ep, media }), `Episode ${ep} queued`)
  }

  function downloadMissing () {
    if (!airedCount || effectiveBehind < 1) return
    const progressForGrab = media?.mediaListEntry ? actualWatched : (signedIn ? watchedCount : 0)
    const count = effectiveBehind
    return runGrab(
      () => grabMissing({ anilistId: media.id, progress: progressForGrab, latestAired: card.latestAired, media }),
      `Downloading ${count || 1} missing episode${count === 1 ? '' : 's'}`
    )
  }

  function downloadEntireAnime () {
    if (!airedCount || !media?.id) return
    const total = airedCount
    return runGrab(
      async () => {
        const res = await grabEntireAnime({ anilistId: media.id, totalEpisodes: total, media })
        if (res?.ok && res?.group) {
          toast.success(showName(), {
            description: `Queued ${res.enqueued || total} episode${(res.enqueued || total) === 1 ? '' : 's'} from ${res.group} (single group)`
          })
          return { ...res, _toasted: true }
        }
        return res
      },
      `Downloading entire anime (${total} episodes, 1 group)`
    )
  }

  async function openDetails () {
    const targetMedia = media
    close()
    await tick()
    openAnimeDetails(targetMedia)
  }

  // "Download when available" (owner 2026-11-11): for a show that is not downloaded for by itself, one click and its episodes
  // are downloaded when a release exists; a second click stops it.
  $: askedShow = menuActive ? (askedFrom($seasonalSettings.perShow, media?.id) != null) : false
  $: coveredShow = menuActive ? coveredByList({ status: media?.mediaListEntry?.status || null, automatic: !!$seasonalSettings.autoGrab }) : false
  // Not offered for a show the adult-content setting refuses: nothing would be done for it.
  $: refusedShow = menuActive ? ($appSettings.adult, adultRefused(media?.id, media)) : false
  function toggleWhenAvailable () {
    close()
    if (!media?.id) return
    if (askedShow) {
      stopWhenAvailable(media.id)
      toast.message(showName(), { description: 'Shiru stopped auto-downloading episodes of this show.' })
    } else {
      // From the next episode not watched, else the next one to air.
      askWhenAvailable({ anilistId: media.id, episode: grabTargetEp ?? ((Number(card?.latestAired) || 0) + 1), title: anilistClient.title(media) || null })
      toast.message(showName(), { description: 'Shiru will automatically download episodes of this show as they become available.' })
    }
  }

  /** The show's episodes with the day each aired or airs, and the weeks that had none (owner 2026-11-11). */
  async function showAirDates () {
    const targetMedia = media
    close()
    await tick()
    openAirDates(targetMedia)
  }

  function toggleAutoGrabForShow (enabled) {
    close()
    if (!media?.id) return
    const cur = $seasonalSettings
    const perShow = { ...(cur.perShow || {}) }
    perShow[media.id] = { ...(perShow[media.id] || {}), enabled }
    updateSeasonalSettings({ perShow })
    toast.message(showName(), { description: enabled ? 'Automatic downloads on for this show' : 'Automatic downloads off for this show' })
  }

  function resetGroupPreference () {
    close()
    const was = groupPref?.group
    if (!clearGroup(media?.id)) return
    toast.success(showName(), { description: was ? `${was} is no longer preferred` : 'No group is preferred any more' })
  }

  async function openFixTheSearch () {
    const targetId = media?.id
    close()
    await tick()
    openOverridesPanel({ anilistId: targetId })
  }

  // The show's note (animeNotes.js): its first line beside "Edit note…"; with no note yet, the notes used most are one press each.
  /** @type {Array<{ label: string, key: string }>} */
  let quickNotes = []
  $: canNote = menuActive && Number(media?.id) > 0 && !media?.unlinked && Helper.keepsList()
  $: noteNow = canNote ? ($notesVersion, parseAnimeNote(liveNoteOf(media)).label) : ''
  async function editNote () {
    const targetMedia = media
    close()
    await tick()
    openNoteEditor(targetMedia)
  }
  let hasSchedule = false
  async function editSchedule () {
    const targetMedia = media
    close()
    await tick()
    openWatchPlanEditor({ media: targetMedia })
  }
  /** @param {string} label */
  async function quickNote (label) {
    close()
    if (!media?.id) return
    const res = await saveAnimeNote(media, label)
    if (res?.ok) toast.success(showName(), { description: res.addedToPlanning ? `Note: ${shortNote(label)}. Added to Planning.` : `Note: ${shortNote(label)}` })
  }
  $: sheetScrimOpacity = sheetDragY > 0 ? Math.max(0.15, 1 - sheetDragY / 300) : 1
  function onSheetTouchStart (e) {
    if (!SUPPORTS.isPhone || !e.touches?.length) return
    sheetDragStartY = e.touches[0].clientY
    sheetDragStartTime = Date.now()
    sheetDragY = 0
    sheetDragging = true
    sheetDidDrag = false
  }
  function onSheetTouchMove (e) {
    if (!sheetDragging || !e.touches?.length) return
    const dy = e.touches[0].clientY - sheetDragStartY
    if (Math.abs(dy) > 6) sheetDidDrag = true
    sheetDragY = dy > 0 ? dy : 0
  }
  function onSheetTouchEnd () {
    if (!sheetDragging) return
    const elapsed = Math.max(1, Date.now() - sheetDragStartTime)
    const velocity = sheetDragY / elapsed
    sheetDragging = false
    if (sheetDragY > 68 || (sheetDragY > 24 && velocity > 0.45)) {
      close()
    } else {
      sheetDragY = 0
    }
  }
  function onSheetHandleClick () {
    if (sheetDidDrag) { sheetDidDrag = false; return }
    close()
  }
</script>

{#if menuRendered && rows}
  <div class='menu-layer' class:menu-open={menuShown} class:phone-action-layer={SUPPORTS.isPhone} bind:this={menuLayerEl} use:portal>
    <button
      type='button'
      class='menu-backdrop not-reactive'
      class:sheet-dragging={sheetDragging}
      aria-label='Close menu'
      style:opacity={SUPPORTS.isPhone && sheetDragY > 0 ? sheetScrimOpacity : null}
      on:click={close}
      on:contextmenu|preventDefault={close}
    ></button>
    <div
      bind:this={menuEl}
      class='card-menu'
      class:phone-action-sheet={SUPPORTS.isPhone}
      class:sheet-dragging={sheetDragging}
      style:left={!SUPPORTS.isPhone ? `${menuX}px` : null}
      style:top={!SUPPORTS.isPhone ? `${menuY}px` : null}
      style:transform={SUPPORTS.isPhone && sheetDragY > 0 ? `translate3d(0, ${sheetDragY}px, 0)` : null}
      role='menu'
    >
      {#if SUPPORTS.isPhone}
        <div
          class='phone-sheet-top'
          on:touchstart|passive={onSheetTouchStart}
          on:touchmove|passive={onSheetTouchMove}
          on:touchend={onSheetTouchEnd}
          on:touchcancel={onSheetTouchEnd}
        >
          <div
            class='phone-sheet-handle-wrap'
            role='button'
            tabindex='-1'
            aria-label='Drag down to close'
            on:click={onSheetHandleClick}
          >
            <div class='phone-sheet-handle'></div>
          </div>
          <div class='phone-sheet-header'>
            {#if media?.coverImage?.medium || media?.coverImage?.large}
              <img src={media.coverImage.medium || media.coverImage.large} alt='' class='phone-sheet-poster' />
            {/if}
            <div class='phone-sheet-meta'>
              <div class='phone-sheet-title'>{showName()}</div>
              {#if rows?.openEpisode != null}
                <div class='phone-sheet-sub'>Episode {rows.openEpisode}{airedCount ? ` of ${airedCount}` : ''}</div>
              {:else if airedCount}
                <div class='phone-sheet-sub'>{airedCount} aired episode{airedCount === 1 ? '' : 's'}</div>
              {/if}
            </div>
          </div>
        </div>
        {#if menuProgress}
          <div class='menu-progress phone-sheet-progress' aria-label='Episode progress breakdown'>
            <div class='mp-bar' aria-hidden='true'>
              {#if menuProgress.wRatio > 0}<span class='mp-seg watched' style='width: {menuProgress.wRatio * 100}%'></span>{/if}
              {#if menuProgress.rRatio > 0}<span class='mp-seg ready' style='width: {menuProgress.rRatio * 100}%'></span>{/if}
              {#if menuProgress.mRatio > 0}<span class='mp-seg missing' style='width: {menuProgress.mRatio * 100}%'></span>{/if}
            </div>
            <div class='mp-stats'>
              <span class='mp-stat' class:is-zero={menuProgress.watched === 0}><span class='mp-dot watched'></span><strong>{menuProgress.watched}</strong> watched</span>
              <span class='mp-stat' class:is-zero={menuProgress.downloaded === 0}><span class='mp-dot ready'></span><strong>{menuProgress.downloaded}</strong> saved</span>
              <span class='mp-stat' class:is-zero={menuProgress.missing === 0}><span class='mp-dot missing'></span><strong>{menuProgress.missing}</strong> missing</span>
              {#if menuProgress.waiting > 0}
                <span class='mp-stat'><span class='mp-dot waiting'></span><strong>{menuProgress.waiting}</strong> waiting</span>
              {/if}
              <span class='mp-aired'>{menuProgress.aired} aired</span>
            </div>
          </div>
        {/if}
      {:else if SUPPORTS.isTV && media}
        <div class='tv-menu-header' aria-hidden='true'>
          <div class='tv-menu-title'>{showName()}</div>
          {#if menuProgress}
            <div class='mp-bar tv-mp-bar'>
              {#if menuProgress.wRatio > 0}<span class='mp-seg watched' style='width: {menuProgress.wRatio * 100}%'></span>{/if}
            </div>
            <div class='mp-stats tv-mp-stats'>
              <span class='mp-stat' class:is-zero={menuProgress.watched === 0}><span class='mp-dot watched'></span><strong>{menuProgress.watched}</strong> watched</span>
              <span class='mp-aired'>{menuProgress.aired} aired</span>
            </div>
          {:else if rows?.openEpisode != null}
            <div class='tv-menu-sub'>Episode {rows.openEpisode}{airedCount ? ` of ${airedCount}` : ''}</div>
          {:else if airedCount}
            <div class='tv-menu-sub'>{airedCount} aired episode{airedCount === 1 ? '' : 's'}</div>
          {/if}
        </div>
      {:else if menuProgress}
        <div class='menu-progress' aria-label='Episode progress breakdown'>
          <div class='mp-bar' aria-hidden='true'>
            {#if menuProgress.wRatio > 0}<span class='mp-seg watched' style='width: {menuProgress.wRatio * 100}%'></span>{/if}
            {#if menuProgress.rRatio > 0}<span class='mp-seg ready' style='width: {menuProgress.rRatio * 100}%'></span>{/if}
            {#if menuProgress.mRatio > 0}<span class='mp-seg missing' style='width: {menuProgress.mRatio * 100}%'></span>{/if}
          </div>
          <div class='mp-stats'>
            <span class='mp-stat' class:is-zero={menuProgress.watched === 0}><span class='mp-dot watched'></span><strong>{menuProgress.watched}</strong> watched</span>
            <span class='mp-stat' class:is-zero={menuProgress.downloaded === 0}><span class='mp-dot ready'></span><strong>{menuProgress.downloaded}</strong> saved</span>
            <span class='mp-stat' class:is-zero={menuProgress.missing === 0}><span class='mp-dot missing'></span><strong>{menuProgress.missing}</strong> missing</span>
            {#if menuProgress.waiting > 0}
              <span class='mp-stat'><span class='mp-dot waiting'></span><strong>{menuProgress.waiting}</strong> waiting</span>
            {/if}
            <span class='mp-aired'>{menuProgress.aired} aired</span>
          </div>
        </div>
        <div class='menu-sep'></div>
      {/if}
      <!-- A greyed row says why in the row itself, where a working row names its gesture (no hover-only text). -->
      <!-- The owner's order (R433, 14 Nov): Play the best one, Download the best one, Download missing episodes, Watch online (greyed);
           "Find downloads", not in his list, stays below them (R445, answered for him). -->
      <button type='button' class='card-menu-item' on:click={streamBest} disabled={grabbing || rows.play.off}>
        <Play size='1.8rem' class='menu-icon' />
        <span class='menu-item-text'>{rows.play.off && (rows.play.why === 'Completed' || rows.play.why === 'Caught up') ? 'Play next episode' : (rows.openEpisode != null ? `Play episode ${rows.openEpisode}` : 'Play the best one')}</span>
        {#if rows.play.why}<span class='menu-gesture'>{rows.play.why}</span>{:else if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.play}<span class='menu-gesture'>{gestures.play}</span>{/if}
      </button>
      <!-- An Android TV streams and keeps nothing locally (owner rule R528); when a remote server is paired (item 2.51),
           it offers sending the download there. -->
      {#if !SUPPORTS.isTV || $remoteServerCanDownload}
        <button type='button' class='card-menu-item' on:click={downloadBest} disabled={grabbing || rows.download.off}>
          <Download size='1.8rem' class='menu-icon' />
          <span class='menu-item-text'>{SUPPORTS.isTV ? (rows.downloadEpisode != null ? `Download episode ${rows.downloadEpisode} on ${$remoteServerLabel}` : `Download on ${$remoteServerLabel}`) : (rows.downloadEpisode != null ? `Download episode ${rows.downloadEpisode}` : 'Download the best one')}</span>
          {#if rows.download.why}<span class='menu-gesture'>{rows.download.why}</span>{:else if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.download}<span class='menu-gesture'>{gestures.download}</span>{/if}
        </button>
        {#if !SUPPORTS.isTV}
          <button type='button' class='card-menu-item' on:click={downloadMissing} disabled={grabbing || rows.missing.off}>
            <Download size='1.8rem' class='menu-icon' />
            <span class='menu-item-text'>Download missing episodes</span>
            {#if rows.missing.why}<span class='menu-gesture'>{rows.missing.why}</span>{/if}
          </button>
          {#if airedCount > 1}
            <button type='button' class='card-menu-item' on:click={downloadEntireAnime} disabled={grabbing || isOffline || !airedCount}>
              <Download size='1.8rem' class='menu-icon' />
              <span class='menu-item-text'>Download entire anime</span>
              <span class='menu-gesture'>{isOffline ? 'Offline' : '1 group'}</span>
            </button>
          {/if}
        {/if}
      {/if}
      <!-- A placeholder, back beside Play where it was until 10 Nov (owner 2026-11-13: "this would be opening the unoficial
           streams from other websites but isint implemented yet hence it should be a button placeholder disabled now"). Never
           enabled and no setting; why it cannot be pressed is said in the row itself, not in a hover text. -->
      <button type='button' class='card-menu-item phone-hide-placeholder' disabled>
        <MonitorPlay size='1.8rem' class='menu-icon' />
        <span class='menu-item-text'>Watch online</span>
        <span class='menu-gesture'>{!SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.online ? `${gestures.online} · Not available yet` : 'Not available yet'}</span>
      </button>
      <button type='button' class='card-menu-item' on:click={() => search()} disabled={grabbing || rows.find.off}>
        <Search size='1.8rem' class='menu-icon' />
        <span class='menu-item-text'>{rows.openEpisode != null ? `${SUPPORTS.isTV && !$remoteServerCanDownload ? 'Find releases' : 'Find downloads'} for episode ${rows.openEpisode}` : (SUPPORTS.isTV && !$remoteServerCanDownload ? 'Find releases' : 'Find downloads')}</span>
        {#if rows.find.why}<span class='menu-gesture'>{rows.find.why}</span>{:else if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.search}<span class='menu-gesture'>{gestures.search}</span>{/if}
      </button>
      <div class='menu-sep'></div>
      <button type='button' class='card-menu-item' on:click={openDetails}>
        <span class='menu-item-text'>Open details</span>
        {#if !SUPPORTS.isTV && !SUPPORTS.isPhone && gestures.details}<span class='menu-gesture'>{gestures.details}</span>{/if}
      </button>
      {#if hasAirDates(media)}
        <button type='button' class='card-menu-item' on:click={showAirDates}>
          <span class='menu-item-text'>Air dates</span>
        </button>
      {/if}
      {#if canNote}
        <button type='button' class='card-menu-item' on:click={editNote}>
          <span class='menu-item-text'>{noteNow ? 'Edit note…' : 'Add note…'}</span>
          {#if noteNow}<span class='menu-gesture'>{shortNote(noteNow)}</span>{/if}
        </button>
        {#if !noteNow}
          {#each quickNotes as item (item.key)}
            <button type='button' class='card-menu-item' on:click={() => quickNote(item.label)}>
              <span class='menu-item-text'>Note: {shortNote(item.label)}</span>
            </button>
          {/each}
        {/if}
        {#if !hideCalendarItem}
          <button type='button' class='card-menu-item' on:click={editSchedule}>
            <span class='menu-item-text'>{hasSchedule ? 'Edit schedule…' : 'Add to calendar…'}</span>
          </button>
        {/if}
      {/if}
      {#if KEEPS_DOWNLOAD_RECORDS && (askedShow || (!coveredShow && !refusedShow))}
        <button type='button' class='card-menu-item' on:click={toggleWhenAvailable}>
          <span class='menu-item-text'>{askedShow ? WHEN_AVAILABLE_WORDS.stopShow : WHEN_AVAILABLE_WORDS.ask}</span>
        </button>
      {/if}
      <!-- A show's own switch means something only while automatic downloads are on as a whole: with them off it changed
           nothing and still said "Automatic downloads on for this show" (half-built audit HB10). "Download when available"
           above is the offer that works then. -->
      {#if KEEPS_DOWNLOAD_RECORDS && $seasonalSettings.autoGrab}
        <button type='button' class='card-menu-item' on:click={() => toggleAutoGrabForShow(!showEnabled)}>
          <span class='menu-item-text'>{showEnabled ? 'Stop automatic downloads for this show' : 'Download this show automatically'}</span>
        </button>
      {/if}
      <!-- Sits next to Fix the search because it answers the same question ("why did it
           pick that?"), and naming the group in the label means the user does not have to
           open a panel to find out what they are about to clear. -->
      {#if hasLearnedGroup}
        <button type='button' class='card-menu-item' on:click={resetGroupPreference}>
          <span class='menu-item-text'>Stop preferring {groupPref.group}</span>
        </button>
      {/if}
      {#if hasShowOverride}
        <button type='button' class='card-menu-item' on:click={openFixTheSearch}><span class='menu-item-text'>Fix the search…</span></button>
      {/if}
      {#if $$slots.extra}
        <div class='menu-sep'></div>
        <slot name='extra' {close} />
      {/if}
    </div>
  </div>
{/if}

<style>
  .menu-layer:not(.menu-open),
  .menu-layer:not(.menu-open) .menu-backdrop,
  .menu-layer:not(.menu-open) .card-menu {
    pointer-events: none !important;
  }
  .menu-layer:not(.phone-action-layer) .card-menu {
    transform-origin: top left;
    opacity: 0;
    transform: translate3d(0, -4px, 0) scale(0.97);
    transition: opacity 140ms cubic-bezier(0.22, 1, 0.36, 1), transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .menu-layer.menu-open:not(.phone-action-layer) .card-menu {
    opacity: 1;
    transform: none;
  }
  .menu-layer:not(.menu-open):not(.phone-action-layer) .card-menu {
    transition: opacity 105ms cubic-bezier(0.4, 0, 1, 1), transform 105ms cubic-bezier(0.4, 0, 1, 1);
  }
  .phone-action-layer .menu-backdrop {
    background: rgba(0, 0, 0, 0.62) !important;
    opacity: 0;
    transition: opacity 210ms ease;
  }
  .phone-action-layer.menu-open .menu-backdrop {
    opacity: 1;
  }
  .phone-action-layer:not(.menu-open) .menu-backdrop {
    transition: opacity 170ms ease;
  }
  .phone-action-layer .menu-backdrop.sheet-dragging {
    transition: none;
  }
  .card-menu.phone-action-sheet {
    position: fixed !important;
    left: 0 !important;
    right: 0 !important;
    bottom: 0 !important;
    top: auto !important;
    width: 100% !important;
    min-width: 0 !important;
    max-width: 520px !important;
    margin: 0 auto !important;
    max-height: min(76vh, calc(100vh - max(var(--safe-area-top, 0px), 24px))) !important;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    background: var(--phone-sheet, var(--dark-color-light, #191c20)) !important;
    border: 0 !important;
    border-radius: 1rem 1rem 0 0 !important;
    padding: 0 calc(16px + max(0px, calc(max(var(--safe-area-right, 0px), var(--safe-area-navigation-right, 0px)) - max(0px, 100vw - 520px) / 2))) 0 calc(16px + max(0px, calc(var(--safe-area-left, 0px) - max(0px, 100vw - 520px) / 2))) !important;
    box-shadow: inset 0 1px 0 var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)), 0 -10px 30px rgba(0, 0, 0, 0.55) !important;
    gap: 4px !important;
    transform: translate3d(0, 100%, 0);
    transition: transform 300ms cubic-bezier(0.32, 0.72, 0, 1);
  }
  .card-menu.phone-action-sheet::after {
    content: '';
    display: block;
    flex-shrink: 0;
    height: max(12px, var(--safe-area-bottom, 0px), var(--safe-area-navigation-bottom, 0px));
  }
  @supports (height: 100dvh) {
    .card-menu.phone-action-sheet {
      max-height: min(76dvh, calc(100dvh - max(var(--safe-area-top, 0px), 24px))) !important;
    }
  }
  @media (max-height: 500px) and (orientation: landscape) {
    .card-menu.phone-action-sheet {
      max-height: calc(100vh - max(var(--safe-area-top, 0px), 12px)) !important;
    }
    @supports (height: 100dvh) {
      .card-menu.phone-action-sheet {
        max-height: calc(100dvh - max(var(--safe-area-top, 0px), 12px)) !important;
      }
    }
  }
  .phone-action-layer.menu-open .card-menu.phone-action-sheet {
    transform: translate3d(0, 0, 0);
  }
  .phone-action-layer:not(.menu-open) .card-menu.phone-action-sheet {
    transition: transform 210ms cubic-bezier(0.4, 0, 1, 1);
  }
  .card-menu.phone-action-sheet.sheet-dragging {
    transition: none;
  }
  :global(:root.tv) .menu-layer .card-menu,
  :global(:root.tv) .menu-layer .menu-backdrop {
    transition: none !important;
    transform: none !important;
    opacity: 1 !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .menu-layer .card-menu,
    .menu-layer .menu-backdrop {
      transition: none !important;
    }
  }
  .phone-sheet-top {
    position: sticky;
    top: 0;
    z-index: 2;
    flex-shrink: 0;
    background: var(--phone-sheet, var(--dark-color-light, #191c20));
    touch-action: none;
  }
  .phone-sheet-handle-wrap {
    padding: 10px 0 8px;
    display: flex;
    justify-content: center;
    touch-action: none;
    cursor: grab;
  }
  .phone-sheet-handle {
    width: 38px;
    height: 4px;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.24);
  }
  .phone-sheet-header {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 0 10px;
    margin-bottom: 4px;
  }
  .phone-sheet-poster {
    width: 34px;
    height: 48px;
    border-radius: 0.4rem;
    object-fit: cover;
    flex-shrink: 0;
  }
  .phone-sheet-meta {
    min-width: 0;
    flex: 1 1 auto;
  }
  .phone-sheet-title {
    font-size: 14px;
    line-height: 18px;
    font-weight: 700;
    color: hsla(var(--white-color-hsl), 0.94);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .phone-sheet-sub {
    font-size: 12px;
    line-height: 16px;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.56);
    margin-top: 2px;
  }
  .phone-action-sheet :global(.card-menu-item) {
    min-height: 44px !important;
    padding: 8px 12px !important;
    border-radius: 0.4rem !important;
    font-size: 14px !important;
    font-weight: 600;
    flex-wrap: wrap;
    row-gap: 2px !important;
    column-gap: 12px !important;
    transition: background-color 0.12s ease !important;
  }
  .phone-action-sheet :global(.card-menu-item:not(:disabled):active) {
    background: var(--phone-surface-2, var(--dark-color-very-light)) !important;
    transform: none !important;
    opacity: 1 !important;
  }
  .phone-action-sheet :global(.menu-icon) {
    width: 18px !important;
    height: 18px !important;
  }
  .phone-action-sheet :global(.menu-gesture) {
    flex: 1 1 100% !important;
    min-width: 0;
    white-space: normal !important;
    font-size: 12px !important;
    line-height: 16px !important;
    margin-left: 0 !important;
  }
  .phone-action-sheet :global(.menu-icon ~ .menu-gesture) {
    flex-basis: calc(100% - 30px) !important;
    margin-left: 30px !important;
  }
  .phone-action-sheet :global(.card-menu-item.phone-hide-placeholder) {
    display: none !important;
  }
  .phone-action-sheet :global(.menu-sep) {
    margin: 6px 4px !important;
    background: var(--phone-hairline, hsla(var(--white-color-hsl), 0.07)) !important;
  }
  .tv-menu-header {
    padding: 0.5rem 1.2rem 0.9rem;
    margin-bottom: 0.45rem;
    border-bottom: 1px solid rgba(255, 255, 255, 0.1);
    max-width: 34rem;
  }
  .tv-menu-title {
    font-size: 1.55rem;
    font-weight: 700;
    line-height: 1.25;
    color: #ffffff;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tv-menu-sub {
    font-size: 1.25rem;
    color: rgba(255, 255, 255, 0.62);
    margin-top: 0.2rem;
  }
  .menu-progress {
    display: flex;
    flex-direction: column;
    flex-shrink: 0;
    gap: 0.5rem;
    padding: 0.55rem 0.9rem 0.6rem;
    user-select: none;
  }
  .menu-progress.phone-sheet-progress {
    padding: 0 0 10px;
    margin-bottom: 4px;
    border-bottom: 1px solid var(--phone-hairline, hsla(var(--white-color-hsl), 0.07));
    gap: 6px;
  }
  .phone-sheet-progress .mp-bar {
    height: 4px;
    border-radius: 999px;
  }
  .tv-mp-bar {
    margin-top: 0.55rem;
  }
  .tv-mp-stats {
    margin-top: 0.45rem;
    font-size: 1.25rem;
  }
  .mp-bar {
    display: flex;
    width: 100%;
    height: 3px;
    border-radius: 2px;
    background: hsla(var(--white-color-hsl), 0.1);
    overflow: hidden;
  }
  .mp-seg {
    height: 100%;
    flex-shrink: 0;
  }
  .mp-seg.watched { background: var(--current-color, #3db4f2); opacity: 0.85; }
  .mp-seg.ready { background: var(--disk-color, #f2c12e); }
  .mp-seg.missing { background: var(--dropped-color, #e85d75); opacity: 0.85; }
  .mp-stats {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.35rem 0.85rem;
    font-size: 1.12rem;
    line-height: 1.25;
    color: hsla(var(--white-color-hsl), 0.66);
    font-variant-numeric: tabular-nums;
  }
  .phone-sheet-progress .mp-stats {
    gap: 4px 10px;
    font-size: 12px;
  }
  .phone-sheet-progress .mp-stat strong {
    color: hsl(var(--white-color-hsl));
  }
  .tv-menu-progress .mp-stats {
    font-size: 1.35rem;
  }
  .mp-stat {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
  }
  .mp-stat strong {
    font-weight: 700;
    color: #fff;
  }
  .mp-stat.is-zero {
    opacity: 0.45;
  }
  .mp-dot {
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .phone-sheet-progress .mp-dot {
    width: 6px;
    height: 6px;
  }
  .mp-dot.watched { background: var(--current-color, #3db4f2); }
  .mp-dot.ready { background: var(--disk-color, #f2c12e); }
  .mp-dot.missing { background: var(--dropped-color, #e85d75); }
  .mp-dot.waiting { background: transparent; box-shadow: inset 0 0 0 1px hsla(var(--white-color-hsl), 0.55); }
  .mp-aired {
    margin-left: auto;
    color: hsla(var(--white-color-hsl), 0.44);
    font-weight: 500;
  }
</style>
