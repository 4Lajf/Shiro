<script>
  import { onMount, onDestroy, tick } from 'svelte'
  import PreviewCard from '@/components/cards/PreviewCard.svelte'
  import EpisodeHoverPreview from './EpisodeHoverPreview.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import { formatMap, formatAiringWeekday, formatAiringClock, getEpisodeMetadataForMedia } from '@/modules/anime/anime.js'
  import { countdown } from '@/modules/util.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { resolveDelayNotice } from '@/modules/seasonal/delayNotice.js'
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import { createListener, baseFontSize, resizeObserver } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { CalendarDays, Tv, Clock, Download, RotateCcw, AlertTriangle, Loader, Bug, Search, Pause, Play, MonitorPlay, Lock } from 'lucide-svelte'
  import { privatelyAvailableNote } from '@/modules/seasonal/grab/privateAvailability.js'
  import { openAnimeDetails, canPlayOrGrabEpisode } from '@/modules/seasonal/hooks.js'
  import { modal } from '@/modules/navigation.js'
  import {
    grabShow,
    grabMissing,
    grabQueue,
    grabDebugLog,
    openGrabDebug,
    retryGrab
  } from '@/modules/seasonal/grab/client.js'
  import { eventReasonInfo, reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { updateSeasonalSettings, seasonalSettings } from '@/modules/seasonal/settings.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { effectivePreferredGroup, clearGroup, groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { localDiskMap, countBehindDisk, countOnDiskEpisodes } from '@/modules/seasonal/grab/localDisk.js'
  import { toast } from 'svelte-sonner'

  /** @type {import('@/modules/seasonal/types.js').MissedCard} */
  export let card
  /** @type {'show' | 'episode'} */
  export let previewMode = 'show'
  /** When false, hover only zooms the card (no preview popup). */
  // Off everywhere (owner 2026-11-02): hover zooms the card instead of opening a preview.
  export let enablePreview = false

  let media
  $: media = fromCache($mediaCache, media ?? mediaCache.value[card?.media?.id] ?? card?.media)

  const { reactive, init } = createListener(['btn', 'scoring', 'mute', 'preview-safe-area'])
  $: init(preview)

  let preview = false
  let container
  let poster
  let previewCard
  let leaveTimer
  let episodeTitle = null

  function openPreview () {
    if (!enablePreview || !settings.value.cardPreview) return
    if (preview) return
    preview = true
  }

  function closePreview () {
    if (!preview) return
    preview = false
  }

  function isInsideHitbox (target) {
    if (!(target instanceof Node)) return false
    return !!(poster?.contains(target) || previewCard?.contains(target))
  }

  function onPreviewEnter () {
    clearTimeout(leaveTimer)
  }

  function onPreviewLeave (e) {
    if (isInsideHitbox(e.relatedTarget)) return
    scheduleClose()
  }

  function scheduleClose () {
    clearTimeout(leaveTimer)
    leaveTimer = setTimeout(() => {
      if (poster?.matches(':hover') || previewCard?.matches(':hover')) return
      closePreview()
    }, 80)
    leaveTimer.unref?.()
  }

  function detachPreviewListeners (el) {
    if (!el) return
    el.removeEventListener('pointerenter', onPreviewEnter)
    el.removeEventListener('pointerleave', onPreviewLeave)
  }

  function attachPreviewListeners (el) {
    if (!el) return
    el.addEventListener('pointerenter', onPreviewEnter)
    el.addEventListener('pointerleave', onPreviewLeave)
  }

  let attachedPreview = null
  $: {
    if (attachedPreview !== previewCard) {
      detachPreviewListeners(attachedPreview)
      attachedPreview = previewCard
      attachPreviewListeners(previewCard)
    }
  }

  function onPosterEnter (e) {
    if (e.pointerType === 'touch') return
    clearTimeout(leaveTimer)
    openPreview()
  }

  function onPosterLeave (e) {
    if (e.pointerType === 'touch') return
    if (isInsideHitbox(e.relatedTarget)) return
    scheduleClose()
  }

  let baseWidth
  let imageWidth
  $: baseWidth = 19 * $baseFontSize
  $: scale = Math.max(imageWidth && baseWidth ? Math.min(imageWidth / baseWidth, .9) : .9, .75)
  const trackWidth = resizeObserver((_, entry) => {
    const width = entry.contentRect.width
    if (Math.abs(width - imageWidth) < 1) return
    imageWidth = width
  })

  let airingInfo = null
  let airingInterval = null
  /** Browser setInterval returns a number — keep period separately (can't set props on the id). */
  let airingIntervalMs = 0
  let delayNotice = null
  let dubUnsub = null
  let subUnsub = null

  function formatLiveCountdown (airingAt) {
    if (!airingAt) return null
    if (airingAt.delayedIndefinitely) return { time: 'Suspended', episode: airingAt.episode, live: false }
    const airingIn = (airingAt.time.getTime() - Date.now()) / 1000
    const episode = airingAt.episode.replace('{suffix}', (airingIn <= 0 ? 'out for' : 'in'))
    if (airingIn > 0 && airingIn < 3600) {
      const total = Math.max(0, Math.floor(airingIn))
      const m = Math.floor(total / 60)
      const s = total % 60
      return { time: `${m}m ${String(s).padStart(2, '0')}s`, episode, live: true }
    }
    return { time: countdown(airingIn), episode, live: false }
  }

  function refreshAiringInfo () {
    airingInfo = card.airingAtInfo ? formatLiveCountdown(card.airingAtInfo) : null
    delayNotice = resolveDelayNotice(media?.id, card?.nextEpisode, card.airingAtInfo)

    if (!card.airingAtInfo) {
      if (airingInterval != null) {
        clearInterval(airingInterval)
        airingInterval = null
        airingIntervalMs = 0
      }
      return
    }

    const needLive = !!(airingInfo?.live)
    const wantMs = needLive ? 1_000 : 60_000
    if (airingInterval != null && airingIntervalMs !== wantMs) {
      clearInterval(airingInterval)
      airingInterval = null
      airingIntervalMs = 0
    }
    if (airingInterval == null) {
      airingInterval = setInterval(refreshAiringInfo, wantMs)
      airingIntervalMs = wantMs
    }
  }

  function resolveEpisodeTitle (meta, mediaRef, ep) {
    const fromMeta = meta?.title?.en || meta?.title?.['x-jat'] || meta?.title?.ja || meta?.title?.jp
    if (fromMeta) return fromMeta
    const nodes = mediaRef?.streamingEpisodes || []
    const match = nodes.find((item) => {
      const m = (/Episode (\d+(\.\d+)?)/i).exec(item.title || '')
      return m && Number(m[1]) === Number(ep)
    })
    if (!match) return null
    const titleMatch = (/Episode \d+(\.\d+)?\s*[-–:]\s*(.+)$/i).exec(match.title || '')
    return titleMatch?.[2]?.trim() || null
  }

  let titleKey = ''
  async function loadEpisodeTitle (mediaRef, ep) {
    if (previewMode !== 'episode' || !mediaRef?.id || ep == null) {
      episodeTitle = null
      return
    }
    const key = `${mediaRef.id}:${ep}`
    if (key === titleKey && episodeTitle != null) return
    titleKey = key
    try {
      const all = await getEpisodeMetadataForMedia(mediaRef)
      if (titleKey !== key) return
      episodeTitle = resolveEpisodeTitle(all?.[ep], mediaRef, ep)
    } catch {
      if (titleKey !== key) return
      episodeTitle = resolveEpisodeTitle(null, mediaRef, ep)
    }
  }

  onMount(() => {
    refreshAiringInfo()
    dubUnsub = animeSchedule.dubAiring.subscribe(() => refreshAiringInfo())
    subUnsub = animeSchedule.subAiring.subscribe(() => refreshAiringInfo())
  })
  onDestroy(() => {
    clearTimeout(leaveTimer)
    clearTimeout(grabHoverTimer)
    clearTimeout(progressHoverTimer)
    clearTimeout(clickTimer)
    clearInterval(airingInterval)
    dubUnsub?.()
    subUnsub?.()
    detachPreviewListeners(attachedPreview)
  })

  $: if (card.airingAtInfo) refreshAiringInfo()
  $: loadEpisodeTitle(media, card?.nextEpisode ?? card?.upcomingEpisode)

  $: airedCount = Math.max(0, card.latestAired || 0)
  $: watchedCount = Math.min(Math.max(0, card.progress || 0), airedCount || card.progress || 0)
  $: behindCount = Math.max(0, card.behind || (airedCount - watchedCount))
  $: canGrab = canPlayOrGrabEpisode(card) && behindCount > 0
  /** Latest unwatched episode — actions only target this ep. */
  $: grabTargetEp = behindCount > 0
    ? (Number(card.nextEpisode) || watchedCount + 1)
    : null
  $: upcomingEp = card.upcomingEpisode
    ?? media?.nextAiringEpisode?.episode
    ?? null
  $: hasAiredActions = grabTargetEp != null
  $: watchedRatio = airedCount > 0
    ? Math.min(1, Math.max(0, watchedCount / airedCount))
    : 0
  $: airingDate = card.airingAtInfo?.time instanceof Date
    ? card.airingAtInfo.time
    : (card.airsAtMs != null ? new Date(card.airsAtMs) : null)
  $: airingWeekday = formatAiringWeekday(airingDate)
  $: airingClock = formatAiringClock(airingDate)

  // --- AutoGrab: badges only for transient states (queued / downloading / error) ---
  $: showEvents = ($grabQueue || []).filter((ev) => ev?.anilistId === media?.id)
  $: grabEvent = showEvents.find((ev) => grabTargetEp != null && Number(ev.episode) === grabTargetEp)
    || showEvents.find((ev) => ['queued', 'downloading', 'matched', 'failed', 'skipped'].includes(ev.status))
    || null
  $: grabTone = grabEvent
    ? (grabEvent.status === 'failed' || grabEvent.status === 'skipped') ? 'fail'
      : (grabEvent.status === 'downloading' || grabEvent.status === 'queued' || grabEvent.status === 'matched') ? 'down'
        : null
    : null
  $: grabPaused = grabEvent?.reason === 'paused'
  $: grabLabel = grabEvent ? formatGrabLabel(grabEvent) : ''
  $: grabReason = grabEvent ? eventReasonInfo(grabEvent) : null
  $: showGrabBadge = grabTone === 'down' || grabTone === 'fail'
  $: showFailActions = grabEvent && (grabEvent.status === 'skipped' || grabEvent.status === 'failed') && !grabPaused
  // Private-tracker copies AutoGrab saw but never downloads (owner F5): said whenever the
  // grab carries any, not only when the private copy was all there was.
  $: privateNote = privatelyAvailableNote(grabEvent?.privatelyAvailable)

  // Progress bar: blue watched · yellow on-disk unwatched · red missing
  $: diskBehind = mergeDiskWithGrab(card, $localDiskMap, showEvents)
  $: onDiskCount = card?.media?.id != null
    ? countOnDiskEpisodes(card.media.id, $localDiskMap)
    : 0
  $: readyRatio = airedCount > 0
    ? Math.min(1 - watchedRatio, Math.max(0, diskBehind.ready / airedCount))
    : 0
  $: missingRatio = airedCount > 0
    ? Math.min(1 - watchedRatio - readyRatio, Math.max(0, diskBehind.missing / airedCount))
    : 0

  function formatGrabLabel (ev) {
    if (ev.reason === 'paused') return `Paused · Ep ${ev.episode}`
    if (ev.status === 'downloading') return `Downloading · Ep ${ev.episode}`
    if (ev.status === 'queued' || ev.status === 'matched') return `Queued · Ep ${ev.episode}`
    if (ev.status === 'failed') return `Failed · ${reasonLabel(ev.reason || 'enqueue_failed')}`
    if (ev.status === 'skipped') return `Skip · ${reasonLabel(ev.reason)}`
    return ev.status
  }

  function grabStatusText (ev) {
    if (ev?.reason === 'paused') return 'paused'
    return ev?.status || ''
  }

  function mergeDiskWithGrab (c, map, events) {
    const base = countBehindDisk(c, map)
    if (!base.behind || !c?.media?.id) return base
    const progress = Math.max(0, Number(c.progress) || 0)
    const aired = Math.max(0, Number(c.latestAired) || 0)
    const now = Date.now()
    // Optimistic boost only for freshly-ready grabs (disk scan may lag a beat).
    // Stale ledger "ready" without files must not paint the yellow bar.
    const readyEps = new Set(
      (events || [])
        .filter((ev) => {
          if (ev?.status !== 'ready') return false
          const ep = Number(ev.episode)
          if (!(ep > progress && ep <= aired)) return false
          if (map?.[`${c.media.id}:${ep}`]) return true
          const age = now - Number(ev.updatedAt || 0)
          return age >= 0 && age < 120_000
        })
        .map((ev) => Number(ev.episode))
    )
    if (!readyEps.size) return base
    let ready = 0
    for (let ep = progress + 1; ep <= aired; ep++) {
      if (map?.[`${c.media.id}:${ep}`] || readyEps.has(ep)) ready++
    }
    ready = Math.min(base.behind, ready)
    return { ready, missing: Math.max(0, base.behind - ready), behind: base.behind }
  }

  let menuOpen = false
  let menuX = 0
  let menuY = 0
  let lastMenuX = 0
  let lastMenuY = 0
  let menuEl = null
  let menuLayerEl = null
  let grabbing = false
  let grabHover = false
  let grabHoverTimer = null
  let progressHover = false
  let progressHoverTimer = null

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
  function clampMenu (clientX, clientY) {
    if (!menuEl) return
    const pad = 8
    const w = menuEl.offsetWidth || 220
    const h = menuEl.offsetHeight || 200
    let x = Math.min(Math.max(pad, clientX), Math.max(pad, window.innerWidth - w - pad))
    let y = Math.min(Math.max(pad, clientY), Math.max(pad, window.innerHeight - h - pad))

    menuEl.style.position = 'fixed'
    menuEl.style.left = `${x}px`
    menuEl.style.top = `${y}px`

    const rect = menuEl.getBoundingClientRect()
    const dx = x - rect.left
    const dy = y - rect.top
    if (dx || dy) {
      x += dx
      y += dy
      menuEl.style.left = `${x}px`
      menuEl.style.top = `${y}px`
    }

    menuX = x
    menuY = y
  }

  async function placeMenu (clientX = lastMenuX, clientY = lastMenuY) {
    lastMenuX = clientX
    lastMenuY = clientY
    menuX = clientX
    menuY = clientY
    menuOpen = true
    await tick()
    ensureBody(menuLayerEl)
    clampMenu(clientX, clientY)
    requestAnimationFrame(() => {
      ensureBody(menuLayerEl)
      clampMenu(clientX, clientY)
    })
  }

  /** Episode to search / grab / watch for this card. */
  function targetEpisode () {
    if (grabTargetEp != null) return grabTargetEp
    const latest = Number(card?.latestAired)
    return Number.isFinite(latest) && latest >= 1 ? latest : null
  }

  /**
   * @param {{ autoplayBest?: boolean }} [opts]
   */
  function openTorrentSearch (opts = {}) {
    if (!media?.id) return
    const ep = targetEpisode()
    if (ep == null) {
      openAnimeDetails(media)
      return
    }
    modal.open(modal.TORRENT_MENU, { media, episode: ep, autoplayBest: !!opts.autoplayBest })
  }

  let clickTimer = null
  const CLICK_DELAY_MS = 280

  function handlePosterClick () {
    if (clickTimer) clearTimeout(clickTimer)
    clickTimer = setTimeout(() => {
      clickTimer = null
      openTorrentSearch()
    }, CLICK_DELAY_MS)
    clickTimer.unref?.()
  }

  function handlePosterDblClick () {
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    if (grabTargetEp != null) grabNext()
    else openTorrentSearch()
  }

  function handlePosterMouseDown (e) {
    if (e.button === 1) e.preventDefault()
  }

  /** Middle-click: stream best match for the latest unwatched episode. */
  function handlePosterAuxClick (e) {
    if (e.button !== 1) return
    e.preventDefault()
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    streamBest()
  }

  function searchNext () {
    closeMenu()
    openTorrentSearch()
  }

  function streamBest () {
    closeMenu()
    openTorrentSearch({ autoplayBest: true })
  }

  function onContextMenu (e) {
    e.preventDefault()
    e.stopPropagation()
    placeMenu(e.clientX, e.clientY)
  }

  function closeMenu () {
    menuOpen = false
  }

  function openDetails () {
    closeMenu()
    openAnimeDetails(media)
  }

  function openFixTheSearch () {
    closeMenu()
    openOverridesPanel({ anilistId: media?.id })
  }

  // Read through the version store so a reset from this menu — or from the search modal
  // while this card is still on screen — updates the tooltip without a reload.
  $: groupPref = ($groupAffinityVersion, effectivePreferredGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.preferredGroup
  ))
  // The unattended pin, not the browsing one — this tooltip claims what AutoGrab will take.
  $: groupTip = ($groupAffinityVersion, describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))
  $: hasLearnedGroup = ($groupAffinityVersion, !!groupPref && groupPref.source === 'learned')

  function resetGroupPreference () {
    closeMenu()
    if (!clearGroup(media?.id)) return
    toast.success('Group preference reset', {
      description: 'The next download picks on quality alone.'
    })
  }

  async function runGrab (fn, okMsg, debug = false) {
    closeMenu()
    if (!media?.id || grabbing) return
    grabbing = true
    try {
      const res = await fn(debug)
      if (debug) {
        toast.message('Debug grab finished')
        console.info('[AutoGrab debug]', res?.debug || res)
        openGrabDebug({ anilistId: media?.id })
        return
      }
      if (res?.picker) openGrabPicker(res.picker)
      else if (res?.ok) toast.success(okMsg)
      else toast.message(`Grab: ${reasonLabel(res?.reason || 'no_match')}`)
    } catch (err) {
      toast.error(err?.message || 'Grab failed')
    } finally {
      grabbing = false
    }
  }

  async function openFailDebug () {
    grabHover = false
    if (!media?.id) return
    const log = grabDebugLog.value
    const hasFocus = log?.targets?.some((t) => Number(t.anilistId) === Number(media.id))
    if (hasFocus) {
      openGrabDebug({ anilistId: media.id })
      return
    }
    if (grabbing) {
      openGrabDebug({ anilistId: media.id })
      return
    }
    if (!canGrab && !grabEvent?.episode) {
      openGrabDebug({ anilistId: media.id })
      return
    }
    grabbing = true
    try {
      toast.message('Capturing debug sweep…')
      const res = await grabShow({
        anilistId: media.id,
        episode: grabEvent?.episode || grabTargetEp,
        debug: true
      })
      console.info('[AutoGrab debug]', res?.debug || res)
      openGrabDebug({ anilistId: media.id })
    } catch (err) {
      toast.error(err?.message || 'Debug grab failed')
      openGrabDebug({ anilistId: media.id })
    } finally {
      grabbing = false
    }
  }

  function openFailFixSearch () {
    grabHover = false
    openOverridesPanel({ anilistId: media?.id })
  }

  function grabNext (e) {
    if (grabTargetEp == null) return
    const debug = !!e?.shiftKey
    return runGrab(
      // A click, not a poll: ask every host and wait, and fall through to the extended
      // mirrors rather than reporting nothing found.
      (dbg) => grabShow({ anilistId: media.id, episode: grabTargetEp, debug: dbg, thorough: true }),
      `Downloaded ep ${grabTargetEp}`,
      debug
    )
  }

  function grabAllMissing () {
    if (!airedCount || behindCount < 1) return
    return runGrab(
      () => grabMissing({
        anilistId: media.id,
        progress: card.progress,
        latestAired: card.latestAired
      }),
      `Downloading ${behindCount || 1} missing episode${behindCount === 1 ? '' : 's'}`
    )
  }

  function toggleAutoGrabForShow (enabled) {
    closeMenu()
    if (!media?.id) return
    const cur = $seasonalSettings
    const perShow = { ...(cur.perShow || {}) }
    perShow[media.id] = { ...(perShow[media.id] || {}), enabled }
    updateSeasonalSettings({ perShow })
    toast.message(enabled ? 'AutoGrab enabled for show' : 'AutoGrab disabled for show')
  }

  function onGrabBadgeEnter () {
    clearTimeout(grabHoverTimer)
    grabHover = true
  }

  function onGrabBadgeLeave () {
    clearTimeout(grabHoverTimer)
    grabHoverTimer = setTimeout(() => { grabHover = false }, 120)
  }

  function onProgressEnter () {
    clearTimeout(progressHoverTimer)
    progressHover = true
  }

  function onProgressLeave () {
    clearTimeout(progressHoverTimer)
    progressHoverTimer = setTimeout(() => { progressHover = false }, 100)
  }

  async function onRetryGrab (ev) {
    grabHover = false
    const res = await retryGrab({ anilistId: ev.anilistId, episode: ev.episode })
    if (res?.picker) openGrabPicker(res.picker)
  }

  /**
   * A hand grab that took nothing for its episode (`grabShow`'s `picker`): the user picks, in
   * the search modal for that episode, rather than AutoGrab falling back to another group.
   * @param {{ episode: number, reason: string }} picker
   */
  function openGrabPicker (picker) {
    if (!media?.id) return
    toast.message(`Grab: ${reasonLabel(picker.reason)}`, { description: `Pick a release for episode ${picker.episode}` })
    modal.open(modal.TORRENT_MENU, { media, episode: picker.episode })
  }

  $: showEnabled = $seasonalSettings.perShow?.[media?.id]?.enabled !== false

  /** Reasons where Fix the search is the most useful next step. */
  function showFixSearchHint (code) {
    return ['wrong_group', 'no_result', 'no_match', 'wrong_episode', 'wrong_season', 'parse_failed', 'disabled'].includes(code)
  }
</script>

{#if menuOpen}
  <div class="menu-layer" bind:this={menuLayerEl} use:portal>
    <button type="button" class="menu-backdrop" aria-label="Close menu" on:click={closeMenu} on:contextmenu|preventDefault={closeMenu}></button>
    <div
      bind:this={menuEl}
      class="card-menu"
      style="position: fixed; left: {menuX}px; top: {menuY}px; z-index: 100001;"
      role="menu"
    >
      <button type="button" class="card-menu-item" on:click={searchNext} disabled={grabbing || !hasAiredActions}>
        <Search size="1.4rem" class="menu-icon" />
        <span class="menu-item-text">Search{#if grabTargetEp != null}{' '}[#{grabTargetEp}]{/if}</span>
        <span class="mouse-hint" data-btn="left" title="Left click" aria-hidden="true">
          <svg viewBox="0 0 14 22" width="12" height="18">
            <rect x="1" y="1" width="12" height="20" rx="6" fill="none" stroke="currentColor" stroke-width="1.4"/>
            <line x1="7" y1="1" x2="7" y2="9" stroke="currentColor" stroke-width="1.2"/>
            <line x1="1" y1="9" x2="13" y2="9" stroke="currentColor" stroke-width="1.2"/>
            <rect x="2.2" y="2.2" width="4.3" height="6.2" rx="1.2" fill="currentColor"/>
          </svg>
        </span>
      </button>
      <button type="button" class="card-menu-item" on:click={grabNext} disabled={grabbing || !hasAiredActions}>
        <Download size="1.4rem" class="menu-icon" />
        <span class="menu-item-text">Download best{#if grabTargetEp != null}{' '}[#{grabTargetEp}]{/if}</span>
        <span class="mouse-hint" data-btn="dbl" title="Double-click" aria-hidden="true">
          <svg viewBox="0 0 14 22" width="12" height="18">
            <rect x="1" y="1" width="12" height="20" rx="6" fill="none" stroke="currentColor" stroke-width="1.4"/>
            <line x1="7" y1="1" x2="7" y2="9" stroke="currentColor" stroke-width="1.2"/>
            <line x1="1" y1="9" x2="13" y2="9" stroke="currentColor" stroke-width="1.2"/>
            <rect x="2.2" y="2.2" width="4.3" height="6.2" rx="1.2" fill="currentColor"/>
          </svg>
          <span class="mouse-dbl">2×</span>
        </span>
      </button>
      <button type="button" class="card-menu-item" on:click={grabAllMissing} disabled={grabbing || behindCount < 1}>
        <Download size="1.4rem" class="menu-icon" />
        <span class="menu-item-text">Download missing</span>
      </button>
      <button type="button" class="card-menu-item" on:click={streamBest} disabled={grabbing || !hasAiredActions}>
        <Play size="1.4rem" class="menu-icon" />
        <span class="menu-item-text">Stream best{#if grabTargetEp != null}{' '}[#{grabTargetEp}]{/if}</span>
        <span class="mouse-hint" data-btn="middle" title="Middle-click" aria-hidden="true">
          <svg viewBox="0 0 14 22" width="12" height="18">
            <rect x="1" y="1" width="12" height="20" rx="6" fill="none" stroke="currentColor" stroke-width="1.4"/>
            <line x1="7" y1="1" x2="7" y2="9" stroke="currentColor" stroke-width="1.2"/>
            <line x1="1" y1="9" x2="13" y2="9" stroke="currentColor" stroke-width="1.2"/>
            <rect x="5.7" y="3.2" width="2.6" height="4.4" rx="1" fill="currentColor"/>
          </svg>
        </span>
      </button>
      <button type="button" class="card-menu-item" disabled title="Coming soon">
        <MonitorPlay size="1.4rem" class="menu-icon" />
        <span class="menu-item-text">Watch online</span>
      </button>
      <div class="menu-sep"></div>
      <button type="button" class="card-menu-item" on:click={openDetails}>Open details</button>
      <button type="button" class="card-menu-item" on:click={() => toggleAutoGrabForShow(!showEnabled)}>
        {showEnabled ? 'Disable AutoGrab for this show' : 'Enable AutoGrab for this show'}
      </button>
      <!-- Sits next to Fix the search because it answers the same question ("why did it
           pick that?"), and naming the group in the label means the user does not have to
           open a panel to find out what they are about to clear. -->
      {#if hasLearnedGroup}
        <button type="button" class="card-menu-item" on:click={resetGroupPreference}>
          Reset remembered group ({groupPref.group})
        </button>
      {/if}
      <button type="button" class="card-menu-item" on:click={openFixTheSearch}>Fix the search…</button>
    </div>
  </div>
{/if}

<div
  bind:this={container}
  class="d-flex px-md-10 px-sm-5 px-5 py-10 position-relative small-card-ct seasonal-card-ct"
  class:zoom-hover={!enablePreview && !menuOpen}
  class:not-reactive={!$reactive}
>
  {#if enablePreview && preview && media}
    {#if previewMode === 'episode'}
      <EpisodeHoverPreview {card} {media} bind:element={previewCard} />
    {:else}
      <PreviewCard {media} _variables={{}} bind:element={previewCard} />
    {/if}
  {/if}
  <div class="item load-in small-card d-flex flex-column">
    {#if previewMode === 'episode'}
      <div
        class="w-full text-center episode-title font-weight-very-bold"
        class:text-white={!!episodeTitle}
        class:episode-title-empty={!episodeTitle}
        title={episodeTitle || undefined}
      >
        {episodeTitle || '\u00a0'}
      </div>
    {/if}
    {#if airingInfo}
      <div class="w-full text-center airing-line" class:text-nowrap={$settings.airingTimeOneLine} class:tight-top={previewMode === 'episode'}>
        {airingInfo.episode}&nbsp;<span class="font-weight-bold" class:text-success={airingInfo.episode.match(/out for/i)} class:text-warning={!!airingInfo.live} class:text-light={!airingInfo.episode.match(/out for/i) && !airingInfo.live}>{airingInfo.time}</span>
      </div>
    {:else if behindCount > 0 && grabTargetEp != null}
      <div class="w-full text-center airing-line text-muted" class:text-nowrap={$settings.airingTimeOneLine} class:tight-top={previewMode === 'episode'}>
        Episode {grabTargetEp}
      </div>
    {:else}
      <!-- Owner 2026-11-01: the line above the poster must not push one card's poster below its
           neighbours', so a card with nothing to say still reserves the line. -->
      <div class="w-full text-center airing-line airing-line-empty" class:tight-top={previewMode === 'episode'} aria-hidden="true">&nbsp;</div>
    {/if}
    <div
      bind:this={poster}
      use:trackWidth
      class="poster-hitbox d-inline-block position-relative mb-5 pointer"
      class:has-delay={!!delayNotice}
      role="button"
      tabindex="0"
      on:click={handlePosterClick}
      on:dblclick|preventDefault={handlePosterDblClick}
      on:mousedown={handlePosterMouseDown}
      on:auxclick={handlePosterAuxClick}
      on:pointerenter={onPosterEnter}
      on:pointerleave={onPosterLeave}
      on:contextmenu={onContextMenu}
      on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTorrentSearch() } }}
      use:hoverTip={groupTip}
    >
      <SmartImage
        class="d-inline-block cover-img cover-ratio w-full h-full rounded"
        color={media?.coverImage?.color || 'var(--tertiary-color)'}
        images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
      />
      <AudioLabel {media} style="transform: scaleY(-1) scale({scale}) !important; transform-origin: right !important; width: {100 / scale}% !important; bottom: {.4 * scale}rem !important;" />

      {#if delayNotice}
        <div class="delay-banner" title={delayNotice.label}>
          {delayNotice.label}
        </div>
      {/if}

      {#if showGrabBadge && grabEvent}
        <div
          class="grab-mark-wrap"
          class:open={grabHover}
          on:pointerenter={onGrabBadgeEnter}
          on:pointerleave={onGrabBadgeLeave}
        >
          <div
            class="grab-mark"
            class:down={grabTone === 'down'}
            class:fail={grabTone === 'fail'}
          >
            {#if grabTone === 'fail'}
              <AlertTriangle size="1.35rem" />
            {:else if grabPaused}
              <Pause size="1.35rem" />
            {:else if grabEvent.status === 'downloading'}
              <Loader size="1.35rem" class="spin" />
            {:else}
              <Download size="1.35rem" />
            {/if}
          </div>
          {#if grabHover}
            <div
              class="grab-hover"
              on:pointerenter={onGrabBadgeEnter}
              on:pointerleave={onGrabBadgeLeave}
            >
              <div class="grab-hover-title text-truncate">{grabLabel}</div>
              {#if grabReason && showFailActions}
                <div class="grab-hover-fail text-danger">{grabReason.label}</div>
                <div class="grab-hover-summary">{grabReason.summary}</div>
                {#if grabReason.steps?.length}
                  <ol class="grab-hover-steps">
                    {#each grabReason.steps.slice(0, 2) as step}
                      <li>{step}</li>
                    {/each}
                  </ol>
                {/if}
              {:else}
                <div class="grab-hover-meta text-muted">
                  {#if grabEvent.group}{grabEvent.group} · {/if}{grabStatusText(grabEvent)}
                </div>
              {/if}
              {#if grabEvent.title}
                <div class="grab-hover-file text-muted" title={grabEvent.title}>{grabEvent.title}</div>
              {/if}
              {#if grabReason?.detailMessage && showFailActions}
                <div class="grab-hover-meta text-muted" title={grabReason.detailMessage}>{grabReason.detailMessage}</div>
              {/if}
              {#if privateNote && !(grabReason?.code === 'private_tracker_only' && showFailActions)}
                <div class="grab-hover-meta text-muted d-flex align-items-center" title="Shiru never downloads from private trackers">
                  <Lock size="1.1rem" class="mr-5 flex-shrink-0" />{privateNote}
                </div>
              {/if}
              {#if showFailActions}
                <div class="grab-hover-actions">
                  <button type="button" class="grab-hover-btn primary" title="What AutoGrab tried" on:click|stopPropagation={openFailDebug}>
                    <Bug size="1.2rem" /> Why? Open debug
                  </button>
                  {#if showFixSearchHint(grabReason?.code)}
                    <button type="button" class="grab-hover-btn" title="Fix the search for this show" on:click|stopPropagation={openFailFixSearch}>
                      Fix the search…
                    </button>
                  {/if}
                  <button type="button" class="grab-hover-btn" title="Retry" on:click|stopPropagation={() => onRetryGrab(grabEvent)}>
                    <RotateCcw size="1.2rem" /> Retry
                  </button>
                </div>
              {/if}
            </div>
          {/if}
        </div>
      {/if}

      <!-- A grab with no transient badge still says it has private copies, as a tooltip. -->
      {#if privateNote && !showGrabBadge}
        <div class="private-mark" title="{privateNote}. Shiru never downloads from private trackers.">
          <Lock size="1.2rem" />
        </div>
      {/if}

      {#if behindCount > 0}
        <div class="behind-badge">
          {behindCount}
        </div>
      {/if}

      <div
        class="progress-hit"
        class:open={progressHover}
        on:pointerenter={onProgressEnter}
        on:pointerleave={onProgressLeave}
        on:click|stopPropagation
      >
        <div class="progress-track">
          {#if watchedRatio > 0}
            <div class="progress-watched" style="width: {watchedRatio * 100}%"></div>
          {/if}
          {#if readyRatio > 0}
            <div class="progress-ready" style="width: {readyRatio * 100}%"></div>
          {/if}
          {#if missingRatio > 0}
            <div class="progress-missing" style="width: {missingRatio * 100}%"></div>
          {/if}
        </div>
        {#if progressHover && airedCount > 0}
          <div class="progress-tip" role="tooltip">
            <div class="progress-tip-row">
              <span class="progress-swatch watched"></span>
              <span class="progress-tip-label">Watched</span>
              <span class="progress-tip-val">{watchedCount}</span>
            </div>
            <div class="progress-tip-row">
              <span class="progress-swatch ready"></span>
              <span class="progress-tip-label">On disk</span>
              <span class="progress-tip-val">{onDiskCount}</span>
            </div>
            <div class="progress-tip-row">
              <span class="progress-swatch missing"></span>
              <span class="progress-tip-label">Missing</span>
              <span class="progress-tip-val">{diskBehind.missing}</span>
            </div>
            <div class="progress-tip-foot text-muted">
              {airedCount} aired · {behindCount} behind
            </div>
          </div>
        {/if}
      </div>
    </div>
    <div
      class="text-white font-weight-very-bold font-size-16 title overflow-hidden pointer"
      role="button"
      tabindex="0"
      on:click={handlePosterClick}
      on:dblclick|preventDefault={handlePosterDblClick}
      on:mousedown={handlePosterMouseDown}
      on:auxclick={handlePosterAuxClick}
      on:keydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openTorrentSearch() } }}
    >
      {anilistClient.title(media)}
    </div>
    <div class="d-flex flex-row mt-auto font-weight-medium justify-content-between w-full text-muted">
      <div class="d-flex align-items-center pr-5">
        <CalendarDays class="pr-5" size="2.6rem" />
        <span class="line-height-1">{airingWeekday || media?.seasonYear || media?.startDate?.year || (media?.status === 'RELEASING' && currentYear) || 'N/A'}</span>
      </div>
      <div class="d-flex align-items-center text-nowrap text-right">
        {#if airingClock}
          <span class="line-height-1">{airingClock}</span>
          <Clock class="pl-5" size="2.6rem" />
        {:else}
          <span class="line-height-1">{formatMap[media?.format]}</span>
          <Tv class="pl-5" size="2.6rem" />
        {/if}
      </div>
    </div>
  </div>
</div>

<style>
  .seasonal-card-ct:hover {
    z-index: 30;
  }
  .zoom-hover .item {
    transition: transform 0.18s ease;
    transform-origin: center center;
  }
  .zoom-hover:hover .item {
    transform: scale(1.045);
  }
  .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.2;
  }
  .episode-title {
    font-size: 1.3rem;
    line-height: 1.2;
    min-height: 1.56rem;
    margin-bottom: 0.15rem;
    display: -webkit-box;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .episode-title-empty {
    visibility: hidden;
  }
  .item {
    width: 19rem;
    aspect-ratio: 152/296;
  }
  .poster-hitbox {
    width: 100%;
    line-height: 0;
  }
  /* Same corner family as the behind badge, on the left so the two never overlap. */
  .private-mark {
    position: absolute;
    left: 0.45rem;
    bottom: 0.85rem;
    z-index: 3;
    width: 2.2rem;
    height: 2.2rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 0.3rem;
    color: #fcd34d;
    background: rgba(0, 0, 0, 0.62);
    border: 1px solid rgba(252, 211, 77, 0.45);
  }
  .behind-badge {
    position: absolute;
    right: 0.45rem;
    bottom: 0.85rem;
    z-index: 3;
    width: 2.2rem;
    height: 2.2rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 0.3rem;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1;
    color: rgba(255, 255, 255, 0.95);
    background: rgba(0, 0, 0, 0.62);
    border: 1px solid rgba(255, 255, 255, 0.16);
    pointer-events: none;
  }
  .delay-banner {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 6;
    padding: 0.35rem 0.45rem;
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.25;
    text-align: center;
    color: rgba(255, 255, 255, 0.96);
    background: color-mix(in srgb, #c9a227 72%, rgba(0, 0, 0, 0.55));
    border-radius: 0.4rem 0.4rem 0 0;
    pointer-events: none;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
  }
  /* Compact status mark — icon chip, details on hover */
  .grab-mark-wrap {
    position: absolute;
    top: 0.45rem;
    left: 0.45rem;
    z-index: 5;
    pointer-events: auto;
  }
  .poster-hitbox.has-delay .grab-mark-wrap {
    top: 2.1rem;
  }
  .grab-mark {
    width: 2.4rem;
    height: 2.4rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 0.35rem;
    color: rgba(255, 255, 255, 0.95);
    background: rgba(0, 0, 0, 0.55);
    border: 1px solid rgba(255, 255, 255, 0.14);
    backdrop-filter: blur(4px);
    cursor: default;
  }
  .grab-mark.down {
    background: color-mix(in srgb, var(--primary-color, #3db4f2) 50%, rgba(0, 0, 0, 0.55));
    border-color: color-mix(in srgb, var(--primary-color, #3db4f2) 40%, transparent);
  }
  .grab-mark.fail {
    background: color-mix(in srgb, var(--danger-color, #e5204c) 45%, rgba(0, 0, 0, 0.55));
    border-color: color-mix(in srgb, var(--danger-color, #e5204c) 40%, transparent);
  }
  .grab-mark :global(.spin) {
    animation: grab-spin 1s linear infinite;
  }
  @keyframes grab-spin {
    to { transform: rotate(360deg); }
  }
  .grab-hover {
    position: absolute;
    top: 0;
    left: calc(100% + 0.4rem);
    z-index: 6;
    width: 18.5rem;
    padding: 0.55rem 0.65rem;
    border-radius: 0.4rem;
    background: rgba(18, 20, 26, 0.97);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
    text-align: left;
    pointer-events: auto;
  }
  .grab-hover-title {
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.25;
    margin-bottom: 0.2rem;
  }
  .grab-hover-meta {
    font-size: 1.05rem;
    line-height: 1.3;
    margin-top: 0.25rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .grab-hover-file {
    font-size: 1rem;
    line-height: 1.3;
    margin-top: 0.25rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .grab-hover-fail {
    font-size: 1.1rem;
    font-weight: 700;
    margin-top: 0.15rem;
    line-height: 1.3;
  }
  .grab-hover-summary {
    font-size: 1.05rem;
    line-height: 1.35;
    margin-top: 0.2rem;
    color: rgba(255, 255, 255, 0.78);
  }
  .grab-hover-steps {
    margin: 0.35rem 0 0;
    padding-left: 1.15rem;
    font-size: 1rem;
    line-height: 1.35;
    color: rgba(255, 255, 255, 0.68);
  }
  .grab-hover-steps li {
    margin-bottom: 0.2rem;
  }
  .grab-hover-actions {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    margin-top: 0.55rem;
  }
  .grab-hover-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    width: 100%;
    border: 1px solid rgba(255, 255, 255, 0.14);
    background: rgba(255, 255, 255, 0.08);
    color: inherit;
    border-radius: 0.3rem;
    padding: 0.4rem 0.55rem;
    font-size: 1.1rem;
    font-weight: 600;
    cursor: pointer;
  }
  .grab-hover-btn.primary {
    background: color-mix(in srgb, var(--primary-color, #3db4f2) 28%, rgba(255, 255, 255, 0.06));
    border-color: color-mix(in srgb, var(--primary-color, #3db4f2) 45%, transparent);
  }
  .grab-hover-btn:hover {
    background: rgba(255, 255, 255, 0.14);
  }
  .grab-hover-btn.primary:hover {
    background: color-mix(in srgb, var(--primary-color, #3db4f2) 40%, rgba(255, 255, 255, 0.08));
  }
  .progress-hit {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 1.35rem;
    z-index: 4;
    pointer-events: auto;
    display: flex;
    align-items: flex-end;
  }
  .progress-track {
    width: 100%;
    height: 0.55rem;
    background: rgba(0, 0, 0, 0.55);
    overflow: hidden;
    border-radius: 0 0 .4rem .4rem;
    display: flex;
    flex-direction: row;
  }
  .progress-watched {
    height: 100%;
    background: color-mix(in srgb, var(--current-color, #3db4f2) 80%, transparent);
    flex-shrink: 0;
  }
  .progress-ready {
    height: 100%;
    background: color-mix(in srgb, #e6b422 85%, transparent);
    flex-shrink: 0;
  }
  .progress-missing {
    height: 100%;
    background: color-mix(in srgb, var(--dropped-color, #e85d75) 80%, transparent);
    flex-shrink: 0;
  }
  .progress-tip {
    position: absolute;
    left: 50%;
    bottom: calc(100% + 0.35rem);
    transform: translateX(-50%);
    z-index: 8;
    min-width: 11.5rem;
    padding: 0.5rem 0.65rem;
    border-radius: 0.4rem;
    background: rgba(18, 20, 26, 0.97);
    border: 1px solid rgba(255, 255, 255, 0.16);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
    pointer-events: none;
  }
  .progress-tip-row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 1.15rem;
    line-height: 1.35;
    padding: 0.1rem 0;
  }
  .progress-swatch {
    width: 0.75rem;
    height: 0.75rem;
    border-radius: 0.15rem;
    flex-shrink: 0;
  }
  .progress-swatch.watched {
    background: color-mix(in srgb, var(--current-color, #3db4f2) 90%, white);
  }
  .progress-swatch.ready {
    background: #e6b422;
  }
  .progress-swatch.missing {
    background: color-mix(in srgb, var(--dropped-color, #e85d75) 90%, white);
  }
  .progress-tip-label {
    flex: 1 1 auto;
    min-width: 0;
  }
  .progress-tip-val {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .progress-tip-foot {
    margin-top: 0.3rem;
    padding-top: 0.3rem;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
    font-size: 1.05rem;
    line-height: 1.3;
  }
  .airing-line {
    font-size: 1.2rem;
    line-height: 1.2;
    padding-bottom: 1rem;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .airing-line.tight-top {
    padding-bottom: 0.65rem;
  }
  .airing-line-empty {
    visibility: hidden;
  }
  /* Portaled to body — keep layer out of any transformed/filtered ancestors. */
  .menu-layer {
    position: fixed;
    inset: 0;
    z-index: 100000;
    pointer-events: none;
  }
  .menu-backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    background: transparent;
    border: none;
    padding: 0;
    pointer-events: auto;
  }
  .card-menu {
    z-index: 1;
    min-width: 22rem;
    max-width: 28rem;
    padding: 0.4rem 0;
    background: var(--dm-card-bg, #1e1e24);
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 0.4rem;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    pointer-events: auto;
  }
  .card-menu-item {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    width: 100%;
    border: none;
    background: transparent;
    color: inherit;
    text-align: left;
    padding: 0.55rem 1rem;
    font-size: 1.3rem;
    cursor: pointer;
  }
  .card-menu-item:hover:not(:disabled) {
    background: rgba(255, 255, 255, 0.08);
  }
  .card-menu-item:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .menu-icon {
    flex-shrink: 0;
    opacity: 0.9;
  }
  .menu-item-text {
    flex: 1;
    min-width: 0;
  }
  .mouse-hint {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-left: 0.35rem;
    color: rgba(255, 255, 255, 0.55);
    line-height: 0;
  }
  .mouse-dbl {
    position: absolute;
    right: -0.55rem;
    top: -0.35rem;
    font-size: 0.85rem;
    font-weight: 700;
    line-height: 1;
    color: rgba(255, 255, 255, 0.7);
  }
  .menu-sep {
    height: 1px;
    margin: 0.35rem 0;
    background: rgba(255, 255, 255, 0.08);
  }
</style>
