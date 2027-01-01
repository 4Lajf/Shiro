<script>
  import { onMount, onDestroy, tick } from 'svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import AnimeNoteBadge from '@/components/AnimeNoteBadge.svelte'
  import MediaSourceBadge from '@/components/MediaSourceBadge.svelte'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import FitWords from '@/components/FitWords.svelte'
  import Spinner from '@/components/Spinner.svelte'
  import { cardEpisode, episodeZeroVersion, fileEpisode, listEpisode } from '@/modules/anime/nextEpisode.js'
  import { formatMap, formatMapShort, formatAiringWeekday, formatAiringClock, getEpisodeTitle } from '@/modules/anime/anime.js'
  import { countdown, baseFontSize, resizeObserver, minuteClock, secondClock } from '@/modules/util.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { resolveDelayNotice, scheduleDelaysByMedia } from '@/modules/seasonal/delayNotice.js'
  import { posterBannerLabel } from '@/modules/seasonal/delayNoticeCore.js'
  import { compactAiringLabel, compactCountdown, compactDelayBanner } from '@/modules/shortWords.js'
  import { humanDay } from '@/modules/humanDate.js'
  import { airingLabel } from '@/modules/anime/airingEpisode.js'
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import { settings } from '@/modules/settings.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { CalendarDays, Tv, Clock, Download, RotateCcw, AlertTriangle, Pause, Lock, Search, FolderOpen, Wrench, Play, Monitor, Smartphone, X } from 'lucide-svelte'
  import { resumeFromRemoteHandoff, dismissRemoteHandoff } from '@/modules/remoteServer/tvCast.js'
  import { formatHandoffTime, handoffEpisodeProgress } from '@/modules/remoteServer/handoffCard.js'
  import { privatelyAvailableNote } from '@/modules/seasonal/grab/privateAvailability.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { portal } from '@/modules/lib/contextMenu.js'

  /** The longest note that fits one line across the poster (19rem card, 1rem letters). */
  const PRIVATE_NOTE_FITS = 30
  // On a phone and a TV the mark's letters are drawn larger (review of 4 Dec): there only notes as long as the short words fit.
  const PRIVATE_NOTE_FITS_LARGE = 25
  const largeMarkText = SUPPORTS.isTV || !!globalThis.matchMedia?.('(pointer: coarse), (hover: none) and (pointer: none)')?.matches
  import { openAnimeDetails, canPlayOrGrabEpisode } from '@/modules/seasonal/hooks.js'
  import { modal } from '@/modules/navigation.js'
  import { grabQueue, retryGrab } from '@/modules/seasonal/grab/client.js'
  import { eventReasonInfo, reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { usenetJobs, stopUsenetJob } from '@/modules/seasonal/grab/usenetJobs.js'
  import { badgeLabel, isUnderWay, isWaitingForGroup, waitingBehind } from '@/modules/seasonal/grab/grabBadge.js'
  import { pickDownloadFolder } from '@/modules/downloadFolder.js'
  import { seasonalSettings } from '@/modules/seasonal/settings.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { hoverTip, hideHoverTips } from '@/modules/lib/hoverTip.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { localDiskMap, countBehindDisk, hasEpisodeLocally } from '@/modules/seasonal/grab/localDisk.js'
  import { decisionResolved } from '@/modules/seasonal/grab/pendingDecisions.js'
  import { seedingTorrents, completedTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { toast } from 'svelte-sonner'

  /** @type {import('@/modules/seasonal/types.js').MissedCard} */
  export let card
  /** `episode`: the card names the episode above its poster (Today's row). Hover only zooms the card: no preview popup
   *  (owner 2026-11-02: "i dont like how the hover works can we remove it from the entire app and make it like in the home page"). */
  /** @type {'show' | 'episode'} */
  export let previewMode = 'show'
  /** True for Continue Watching cards: clicking directly opens/resumes the next episode from the release you left off on. */
  export let continueWatching = false

  let media
  $: media = fromCache($mediaCache, media ?? mediaCache.value[card?.media?.id] ?? card?.media)
  $: handoff = card?.handoff || null
  $: handoffTimeLabel = handoff ? formatHandoffTime(handoff.currentTime) : ''
  $: handoffProgressRatio = handoff ? handoffEpisodeProgress(handoff) : null
  let resumingHandoff = false

  async function resumeHandoff () {
    if (!handoff || resumingHandoff) return
    resumingHandoff = true
    try {
      await resumeFromRemoteHandoff(handoff)
    } finally {
      resumingHandoff = false
    }
  }

  function dismissHandoff (e) {
    e?.stopPropagation?.()
    if (!handoff) return
    dismissRemoteHandoff(handoff)
  }

  let episodeTitle = null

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
  let airingClockUnsub = null
  let airingClockPeriodMs = 0
  let delayNotice = null
  let dubUnsub = null
  let subUnsub = null
  let scheduleUnsub = null

  function formatLiveCountdown (airingAt) {
    if (!airingAt) return null
    // No date to count down to: no countdown line (owner: dates and countdowns, never a status such as "Suspended").
    if (airingAt.delayedIndefinitely) return null
    const airingIn = (airingAt.time.getTime() - Date.now()) / 1000
    // "Episode 5 airs in 3d 5h 30m", the day as the hover text (owner 2026-11-11; the words are airingEpisode.js `airingLabel`, as on the app's other cards).
    const episode = airingLabel(airingAt.episode, airingIn)
    const date = airingIn > 0 ? humanDay(airingAt.time, { relative: false, capital: true }) : undefined
    if (airingIn > 0 && airingIn < 3600) {
      const total = Math.max(0, Math.floor(airingIn))
      const m = Math.floor(total / 60)
      const s = total % 60
      return { time: `${m}m ${String(s).padStart(2, '0')}s`, episode, live: true, date }
    }
    return { time: airingIn <= 0 ? `${countdown(airingIn)} ago` : countdown(airingIn), episode, live: false, date }
  }

  function refreshAiringInfo () {
    airingInfo = card.airingAtInfo ? formatLiveCountdown(card.airingAtInfo) : null
    // A broadcast break for everyone; a dub's delay only for a viewer who prefers dubs (delayNoticeCore.js).
    delayNotice = resolveDelayNotice(media?.id, listNumber(card), card.airingAtInfo, { dub: !!settings.value?.preferDubs, media })
    // If a broadcast break moved the episode later than AniList's base schedule, count down to the delayed time so the
    // line above the poster and the banner agree.
    if (delayNotice?.source === 'broadcast' && delayNotice.until instanceof Date && card.airingAtInfo?.time instanceof Date &&
      delayNotice.until.getTime() > card.airingAtInfo.time.getTime() + 3600_000) {
      airingInfo = formatLiveCountdown({ ...card.airingAtInfo, time: delayNotice.until })
    }

    if (!card.airingAtInfo) {
      if (airingClockUnsub) {
        airingClockUnsub()
        airingClockUnsub = null
        airingClockPeriodMs = 0
      }
      return
    }

    const needLive = !!(airingInfo?.live)
    const wantMs = needLive ? 1_000 : 60_000
    if (airingClockUnsub && airingClockPeriodMs !== wantMs) {
      airingClockUnsub()
      airingClockUnsub = null
      airingClockPeriodMs = 0
    }
    if (!airingClockUnsub) {
      const clock = needLive ? secondClock : minuteClock
      let firstTick = true
      airingClockPeriodMs = wantMs
      airingClockUnsub = clock.subscribe(() => {
        if (firstTick) { firstTick = false; return }
        refreshAiringInfo()
      })
    }
  }

  function listNumber (of) {
    return of?.nextEpisode == null ? null : listEpisode(cardEpisode(of), of.media?.id)
  }

  let titleKey = ''
  async function loadEpisodeTitle (mediaRef, ep) {
    if (previewMode !== 'episode' || !mediaRef?.id || ep == null) {
      episodeTitle = null
      titleKey = ''
      return
    }
    const key = `${mediaRef.id}:${ep}`
    if (key === titleKey) return
    titleKey = key
    const title = await getEpisodeTitle(mediaRef, ep)
    if (titleKey === key) episodeTitle = title
  }

  function subscribeAfterInitial (store, fn) {
    let first = true
    return store.subscribe(() => {
      if (first) { first = false; return }
      fn()
    })
  }

  onMount(() => {
    refreshAiringInfo()
    dubUnsub = subscribeAfterInitial(animeSchedule.dubAiring, refreshAiringInfo)
    subUnsub = subscribeAfterInitial(animeSchedule.subAiring, refreshAiringInfo)
    scheduleUnsub = subscribeAfterInitial(scheduleDelaysByMedia, refreshAiringInfo)
  })
  onDestroy(() => {
    clearTimeout(grabHoverTimer)
    clearTimeout(clickTimer)
    airingClockUnsub?.()
    airingClockUnsub = null
    dubUnsub?.()
    subUnsub?.()
    scheduleUnsub?.()
  })

  $: if (card.airingAtInfo) ($episodeZeroVersion, refreshAiringInfo())
  // Titles and dates go by AniList's own count, which numbers an episode 0 as its first.
  $: loadEpisodeTitle(media, ($episodeZeroVersion, listNumber(card)) ?? card?.upcomingEpisode)

  $: airedCount = Math.max(0, card.latestAired || 0)
  $: watchedCount = Math.min(Math.max(0, card.progress || 0), airedCount || card.progress || 0)
  $: behindCount = Math.max(0, card.behind || (airedCount - watchedCount))
  $: canGrab = ($episodeZeroVersion, canPlayOrGrabEpisode(card)) && behindCount > 0
  /** Latest unwatched episode — actions only target this ep. */
  $: grabTargetEp = behindCount > 0
    ? ($episodeZeroVersion, cardEpisode(card) ?? fileEpisode(watchedCount, card.media?.id) + 1)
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
  // A miss shows only for the episode the card is about, and only while it still needs the user: another episode's old miss, or
  // one since watched or downloaded, is history (decisionResolved; it showed episode 2's miss while episode 2 was seeding).
  $: grabEvent = showEvents.find((ev) => grabTargetEp != null && Number(ev.episode) === grabTargetEp)
    || showEvents.find((ev) => isUnderWay(ev))
    || null
  $: grabMissSettled = !!grabEvent && (grabEvent.status === 'failed' || grabEvent.status === 'skipped') &&
    ($localDiskMap, $seedingTorrents, $completedTorrents, $stagingTorrents, decisionResolved(grabEvent, media, { hasLocal: hasEpisodeLocally }))
  // A wait for the viewer's groups that still runs is not a failure (7.13): it reads as waiting, in the blue of a download under
  // way, with no Retry. `waitClock` moves when the nearest wait of this show ends, so the poster changes then by itself.
  $: grabWaiting = isWaitingForGroup(grabEvent, waitClock)
  $: grabTone = grabEvent && !grabMissSettled
    ? grabWaiting ? 'wait'
      : (grabEvent.status === 'failed' || grabEvent.status === 'skipped') ? 'fail'
        : isUnderWay(grabEvent) ? 'down'
          : null
    : null
  $: grabPaused = grabEvent?.reason === 'paused'
  // A built-in Usenet download is not in Downloads: how far it is, and the way to stop it, are here.
  $: usenetJob = grabEvent?.usenetJob ? $usenetJobs.find((job) => job.id === grabEvent.usenetJob) || null : null
  $: grabLabel = grabEvent ? formatGrabLabel(grabEvent, waitClock) : ''
  $: grabReason = grabEvent ? eventReasonInfo(grabEvent) : null
  $: showGrabBadge = grabTone === 'down' || grabTone === 'fail' || grabTone === 'wait'
  $: showFailActions = grabEvent && (grabEvent.status === 'skipped' || grabEvent.status === 'failed') && !grabPaused
  // Private-tracker copies AutoGrab saw but never downloads: said whenever the grab carries any, not only when the private copy
  // was all there was.
  $: privateNote = privatelyAvailableNote(grabEvent?.privatelyAvailable)
  // On the poster the note keeps one line (R343: "dont wrap use shorter wording"): tracker names that would not fit give the
  // note's own shorter words, "Also on a private tracker"; the full note stays in the mark's title.
  $: privateNoteShort = privateNote.length > PRIVATE_NOTE_FITS ? privatelyAvailableNote([{}]) : privateNote
  // With the larger letters of a phone or a TV a tracker's name has no room, so the short words show there (review of 4 Dec).
  $: if (largeMarkText && privateNote.length > PRIVATE_NOTE_FITS_LARGE) privateNoteShort = privatelyAvailableNote([{}])

  // Progress bar: blue watched · yellow on-disk unwatched · red missing
  $: diskBehind = ($episodeZeroVersion, mergeDiskWithGrab(card, $localDiskMap, showEvents, waitClock))
  // When the nearest running wait of this show ends, the clock moves and the poster reads the records again.
  let waitClock = Date.now()
  let waitTimer = null
  $: {
    clearTimeout(waitTimer)
    waitTimer = null
    const ends = showEvents.filter((ev) => isWaitingForGroup(ev, waitClock)).map((ev) => Number(ev.detail.heldUntil))
    if (ends.length) {
      // setTimeout runs at once for a wait longer than about 24 days; a later tick sets the next one.
      const delay = Math.min(Math.max(0, Math.min(...ends) - Date.now()) + 1000, 24 * 60 * 60 * 1000)
      waitTimer = setTimeout(() => { waitClock = Date.now() }, delay)
    }
  }
  onDestroy(() => clearTimeout(waitTimer))
  // On a TV nothing is kept (R528), so the bar shows only what was watched: no downloaded or missing part (review of 4 Dec).
  $: readyRatio = !SUPPORTS.isTV && airedCount > 0
    ? Math.min(1 - watchedRatio, Math.max(0, diskBehind.ready / airedCount))
    : 0
  $: missingRatio = !SUPPORTS.isTV && airedCount > 0
    ? Math.min(1 - watchedRatio - readyRatio, Math.max(0, diskBehind.missing / airedCount))
    : 0

  // (The mark's words and which states are "under way": grabBadge.js. An episode with the viewer's Usenet app is one of them.)
  const formatGrabLabel = badgeLabel

  function mergeDiskWithGrab (c, map, events, clock) {
    const counted = countBehindDisk(c, map)
    if (!counted.behind || !c?.media?.id) return { ...counted, waiting: 0 }
    const progress = fileEpisode(Math.max(0, Number(c.progress) || 0), c.media.id)
    const aired = fileEpisode(Math.max(0, Number(c.latestAired) || 0), c.media.id)
    // An episode still waiting for the viewer's groups is not marked red as missing (7.13); the tip counts it on its own.
    const waiting = Math.min(counted.missing, waitingBehind(events, { progress, aired, now: clock, onDisk: (ep) => !!map?.[`${c.media.id}:${ep}`] }))
    const base = { ...counted, missing: counted.missing - waiting, waiting }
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
    return { ready, missing: Math.max(0, base.behind - ready - waiting), waiting, behind: base.behind }
  }

  /** The show has a note: it sits under the title, which keeps one line then. */
  let hasNote = false
  let menuOpen = false
  /** @type {ShowContextMenu} */
  let showMenu
  // The menu acts on the cached media, like the rest of the card.
  $: menuCard = { ...card, media }
  let grabbing = false
  let grabHover = false
  let grabTriggerEl = null
  let grabPopoverEl = null
  let grabPopX = 0
  let grabPopY = 0
  let grabPopReady = false
  // The card's three lines of ours (the line above the poster, the delay banner, the words of the download mark) stay on one line
  // and are never cut off: where the full words have no room, shorter ones are shown ("Ep", "subs": FitWords.svelte, owner
  // 2026-11-13); the letters are never drawn smaller. The mark's box grows by what its shortest words still lack.
  let grabTitleNeed = 0
  let grabHoverTimer = null

  function safeInsetPx (name) {
    try {
      const val = parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name))
      return Number.isFinite(val) && val > 0 ? val : 0
    } catch { return 0 }
  }

  function placeGrabPopover () {
    if (!grabTriggerEl || !grabPopoverEl) return
    const pad = 10
    const padTop = Math.max(pad, safeInsetPx('--safe-area-top') + 4)
    const padBottom = Math.max(pad, safeInsetPx('--safe-area-bottom') + 4)
    const padLeft = Math.max(pad, safeInsetPx('--safe-area-left') + 4)
    const padRight = Math.max(pad, safeInsetPx('--safe-area-right') + 4)
    const gap = 8
    const tr = grabTriggerEl.getBoundingClientRect()
    const w = grabPopoverEl.offsetWidth || 250
    const h = grabPopoverEl.offsetHeight || 160
    let x = tr.right + gap
    if (x + w > window.innerWidth - padRight) {
      const leftSide = tr.left - w - gap
      x = leftSide >= padLeft ? leftSide : Math.max(padLeft, window.innerWidth - w - padRight)
    }
    let y = tr.top
    if (y + h > window.innerHeight - padBottom) {
      y = Math.max(padTop, window.innerHeight - h - padBottom)
    }
    if (y < padTop) y = padTop
    grabPopX = Math.round(x)
    grabPopY = Math.round(y)
    grabPopReady = true
  }

  $: if (grabHover && grabPopoverEl) {
    // Re-clamp if FitWords adjusts min-width after mount.
    void grabTitleNeed
    tick().then(placeGrabPopover)
  }

  function onPopoverWindowKey (e) {
    if (e.key !== 'Escape') return
    if (grabHover) {
      e.preventDefault()
      e.stopPropagation()
      grabHover = false
    }
  }

  function onPopoverViewportChange (e) {
    if (!grabHover) return
    if (e?.type === 'scroll' && grabPopoverEl && e.target instanceof Node && grabPopoverEl.contains(e.target)) return
    grabHover = false
  }

  /** Episode to search / grab / watch for this card. */
  function targetEpisode () {
    if (grabTargetEp != null) return grabTargetEp
    const latest = Number(card?.latestAired)
    return Number.isFinite(latest) && latest >= 1 ? fileEpisode(latest, card.media?.id) : null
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
  // What each gesture on the poster does, named in its right-click menu (owner 2026-11-10: "as long as context menu documents this").
  // One click opens the download search, a double click plays the first-choice download, a middle click opens the show's details.
  const POSTER_GESTURES = { search: 'Click', play: 'Double-click', details: 'Middle-click' }
  $: posterGestures = continueWatching ? { play: 'Click', details: 'Middle-click' } : POSTER_GESTURES

  /** @param {MouseEvent} [e] */
  // A remote's OK can arrive as a key and then a click: the search opened by the key is not opened again by the click.
  let keyOpenedAt = 0
  function openFromKey (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    keyOpenedAt = Date.now()
    if (handoff) {
      resumeHandoff()
      return
    }
    if (continueWatching) {
      streamBest()
      return
    }
    if (SUPPORTS.isPhone) {
      if (media) openAnimeDetails(media)
      return
    }
    openTorrentSearch()
  }
  // The AutoGrab mark opens its popover for keyboard and remote too (it opened on pointer hover only): focus opens it, focus
  // leaving the mark and its popover closes it, Enter or Space toggles it; its keys are never the poster's.
  function onGrabBadgeFocusOut (e) {
    const next = e.relatedTarget
    if (grabTriggerEl?.contains(next) || grabPopoverEl?.contains(next)) return
    onGrabBadgeLeave()
  }
  function onGrabBadgeKey (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    if (grabHover) grabHover = false
    else onGrabBadgeEnter()
  }

  function handlePosterClick (e) {
    // A click inside the AutoGrab popover, handoff dismiss button, or grab mark is theirs, never the poster's.
    if (e?.target instanceof Element && e.target.closest('.grab-mark-wrap, [data-popover], .handoff-dismiss')) return
    if (Date.now() - keyOpenedAt < 600) return
    if (handoff) {
      if (clickTimer) {
        clearTimeout(clickTimer)
        clickTimer = null
      }
      resumeHandoff()
      return
    }
    if (continueWatching) {
      if (clickTimer) {
        clearTimeout(clickTimer)
        clickTimer = null
      }
      streamBest()
      return
    }
    if (SUPPORTS.isPhone) {
      if (media) openAnimeDetails(media)
      return
    }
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
    if (handoff) {
      resumeHandoff()
      return
    }
    // The menu's "Play episode N": the first-choice download, in the player (R427).
    streamBest()
  }

  function handlePosterMouseDown (e) {
    if (e.button === 1) e.preventDefault()
  }

  /** Middle-click: opens the show's details page. */
  function handlePosterAuxClick (e) {
    if (e.button !== 1) return
    e.preventDefault()
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
    if (media) openAnimeDetails(media)
  }

  function streamBest () {
    showMenu?.streamBest()
  }

  function onContextMenu (e) {
    showMenu?.open(e)
  }

  // The unattended pin, not the browsing one — this tooltip claims what AutoGrab will take.
  $: groupTip = ($groupAffinityVersion, describeAutoGrabGroup(
    media?.id,
    $seasonalSettings.perShow?.[media?.id]?.autoGrabGroup
  ))
  // On TV, keep 1 card = 1 D-pad stop while still exposing airing date, watched progress, and grab status on card focus (R145/R323).
  $: cardFocusTip = (() => {
    if (!SUPPORTS.isTV) {
      if (handoff) {
        return {
          lines: [
            { text: `Continue from ${handoff.deviceName}`, bold: true },
            { text: `Episode ${handoff.episode} at ${handoffTimeLabel}` }
          ]
        }
      }
      return groupTip
    }
    const lines = []
    if (handoff) {
      lines.push({ text: `Continue from ${handoff.deviceName}`, bold: true })
      lines.push({ text: `Episode ${handoff.episode} at ${handoffTimeLabel}` })
    }
    if (airingInfo?.date) lines.push({ text: airingInfo.date, bold: true })
    if (airedCount > 0) lines.push({ text: `Watched ${watchedCount} / ${airedCount} aired` })
    if (showGrabBadge && grabLabel) lines.push({ text: grabLabel })
    if (groupTip) {
      if (typeof groupTip === 'string') lines.push({ text: groupTip })
      else if (Array.isArray(groupTip.lines)) lines.push(...groupTip.lines)
    }
    return lines.length ? { lines } : null
  })()

  // See releases: the release list of the episode the mark is about, which shows what was found and in what order.
  function openFailReleases () {
    grabHover = false
    if (!media?.id || !grabEvent) return
    modal.open(modal.TORRENT_MENU, { media, episode: Number(grabEvent.episode) })
  }

  function openFailFixSearch () {
    grabHover = false
    openOverridesPanel({ anilistId: media?.id })
  }

  async function onGrabBadgeEnter () {
    clearTimeout(grabHoverTimer)
    // One popover at a time: not over an open menu or another card's popover, and a tip on screen gives way.
    if (!grabHover && document.querySelector('[role="menu"], [data-popover]')) return
    hideHoverTips()
    if (!grabHover) {
      grabPopReady = false
      grabHover = true
      await tick()
      placeGrabPopover()
      requestAnimationFrame(placeGrabPopover)
    }
  }

  /** Whether the popover was open when the press began: a tap focuses the mark first, which opens it, and its click closed it again. */
  let grabOpenAtPress = null
  function onGrabBadgeClick () {
    const wasOpen = grabOpenAtPress ?? grabHover
    grabOpenAtPress = null
    if (wasOpen) grabHover = false
    else onGrabBadgeEnter()
  }

  function onGrabBadgePointerEnter (e) {
    if (e?.pointerType && e.pointerType !== 'mouse') return
    onGrabBadgeEnter()
  }

  function onGrabBadgePointerLeave (e) {
    if (e?.pointerType && e.pointerType !== 'mouse') return
    onGrabBadgeLeave()
  }

  function onGrabBadgeLeave () {
    clearTimeout(grabHoverTimer)
    grabHoverTimer = setTimeout(() => { grabHover = false }, 180)
  }

  async function onRetryGrab (ev) {
    grabHover = false
    const res = await retryGrab({ anilistId: ev.anilistId, episode: ev.episode, media })
    if (res?.picker) openGrabPicker(res.picker)
  }

  /**
   * A hand grab that took nothing for its episode (`grabShow`'s `picker`): the user picks, in
   * the search modal for that episode, rather than AutoGrab falling back to another group.
   * @param {{ episode: number, reason: string }} picker
   */
  function openGrabPicker (picker) {
    if (!media?.id) return
    toast.message(`${anilistClient.title(media)} · Episode ${picker.episode}`, { description: reasonLabel(picker.reason) })
    modal.open(modal.TORRENT_MENU, { media, episode: picker.episode })
  }

  /** Reasons where Fix the search is the most useful next step. */
  function showFixSearchHint (code) {
    return ['wrong_group', 'no_result', 'no_match', 'wrong_episode', 'wrong_season', 'parse_failed', 'disabled'].includes(code)
  }
</script>

<svelte:window on:keydown={onPopoverWindowKey} on:scroll|capture={onPopoverViewportChange} on:resize={onPopoverViewportChange} />
<ShowContextMenu bind:this={showMenu} bind:menuOpen bind:grabbing card={menuCard} gestures={posterGestures} />

<div
  class="d-flex px-md-10 px-sm-5 px-5 py-10 position-relative small-card-ct seasonal-card-ct"
  class:is-handoff={!!handoff}
  class:zoom-hover={!menuOpen && !grabHover}
  data-no-cut-text
>
  <div class="item load-in small-card d-flex flex-column">
    {#if previewMode === 'episode'}
      <div
        class="w-full text-center episode-title font-weight-very-bold"
        class:text-white={!!episodeTitle}
        class:episode-title-empty={!episodeTitle}
        title={episodeTitle || undefined}
        data-tip-overflow
      >
        {episodeTitle || '\u00a0'}
      </div>
    {/if}
    {#if handoff}
      <div class="w-full text-center airing-line handoff-line text-nowrap" class:tight-top={previewMode === 'episode'}>
        <span>Ep {handoff.episode}</span><span class="handoff-dot" aria-hidden="true">&nbsp;·&nbsp;</span><span class="handoff-time">{handoffTimeLabel}</span>
      </div>
    {:else if airingInfo}
      {@const airingEpText = $phoneLayout ? compactAiringLabel(airingInfo.episode) : airingInfo.episode}
      {@const airingTimeText = $phoneLayout ? compactCountdown(airingInfo.time) : airingInfo.time}
      <div class="w-full text-center airing-line" class:tight-top={previewMode === 'episode'} title={airingInfo.date}>
        <FitWords text={airingEpText} let:words><span class="airing-text">{words}&nbsp;<span class="font-weight-bold" class:text-success={airingInfo.episode.match(/came out/i)} class:text-light={!airingInfo.episode.match(/came out/i)}>{airingTimeText}</span></span></FitWords>
      </div>
    {:else if behindCount > 0 && grabTargetEp != null}
      <div class="w-full text-center airing-line text-muted text-nowrap" class:tight-top={previewMode === 'episode'}>
        Episode {grabTargetEp}
      </div>
    {:else}
      <!-- Owner 2026-11-01: the line above the poster must not push one card's poster below its
           neighbours', so a card with nothing to say still reserves the line. -->
      <div class="w-full text-center airing-line airing-line-empty" class:tight-top={previewMode === 'episode'} aria-hidden="true">&nbsp;</div>
    {/if}
    <div
      use:trackWidth
      class="poster-hitbox poster-box d-inline-block position-relative mb-5 pointer"
      class:has-delay={!!delayNotice}
      role="button"
      tabindex="0"
      on:click={handlePosterClick}
      on:dblclick|preventDefault={handlePosterDblClick}
      on:mousedown={handlePosterMouseDown}
      on:auxclick={handlePosterAuxClick}
      on:contextmenu={onContextMenu} data-held-menu
      on:keydown={openFromKey}
      use:hoverTip={cardFocusTip}
    >
      <SmartImage
        class="d-inline-block cover-img cover-ratio w-full h-full"
        color={media?.coverImage?.color || 'var(--tertiary-color)'}
        images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
      />
      <AudioLabel {media} style="transform: scaleY(-1) scale({scale}) !important; transform-origin: right !important; width: {100 / scale}% !important; bottom: {.4 * scale}rem !important;" />

      <!-- The delay banner and the download mark, one under the other, so the mark never lies under the banner's words. The
           banner is one line: "Delayed · Episode 1100 subs · in 53d 0h" reads "Ep 1100" where the poster is too narrow. -->
      <div class="poster-top">
      {#if delayNotice && !handoff}
        {@const fullDelayText = posterBannerLabel(delayNotice, { lineEpisode: Number(airingInfo?.episode?.match(/\d+/)?.[0]), lineCountsDown: /airs in$/.test(airingInfo?.episode || '') })}
        <div class="delay-banner" title={fullDelayText}>
          <FitWords text={$phoneLayout ? compactDelayBanner(fullDelayText) : fullDelayText} />
        </div>
      {/if}

      {#if showGrabBadge && grabEvent}
        <!-- svelte-ignore a11y-no-noninteractive-tabindex -->
        <div
          class="grab-mark-wrap"
          bind:this={grabTriggerEl}
          data-popover-trigger
          class:open={grabHover}
          role={SUPPORTS.isTV ? undefined : 'button'}
          tabindex={SUPPORTS.isTV ? -1 : 0}
          aria-hidden={SUPPORTS.isTV ? 'true' : undefined}
          aria-label={grabLabel}
          aria-expanded={grabHover}
          on:pointerenter={onGrabBadgePointerEnter}
          on:pointerleave={onGrabBadgePointerLeave}
          on:focusin={onGrabBadgeEnter}
          on:focusout={onGrabBadgeFocusOut}
          on:keydown={onGrabBadgeKey}
          on:pointerdown={() => { grabOpenAtPress = grabHover }}
          on:click|stopPropagation={onGrabBadgeClick}
        >
          <div
            class="grab-mark"
            class:down={grabTone === 'down' || grabTone === 'wait'}
            class:fail={grabTone === 'fail'}
            class:paused={grabPaused}
          >
            {#if grabTone === 'fail'}
              <AlertTriangle size="1.35rem" />
            {:else if grabTone === 'wait'}
              <Clock size="1.35rem" />
            {:else if grabPaused}
              <Pause size="1.35rem" />
            {:else if grabEvent.status === 'downloading'}
              <Spinner size="1.35rem" />
            {:else}
              <Download size="1.35rem" />
            {/if}
          </div>
          {#if grabHover}
            <div
              class="grab-hover"
              class:ready={grabPopReady}
              bind:this={grabPopoverEl}
              use:portal
              data-popover
              on:pointerenter={onGrabBadgeEnter}
              on:pointerleave={onGrabBadgeLeave}
              on:focusout={onGrabBadgeFocusOut}
              style:left={`${grabPopX}px`}
              style:top={`${grabPopY}px`}
              style:min-width={grabTitleNeed ? `calc(${grabTitleNeed}px + 5.6rem)` : null}
            >
              <div class="grab-hover-head">
                <span
                  class="grab-hover-icon"
                  class:fail={grabTone === 'fail'}
                  class:down={grabTone === 'down' || grabTone === 'wait'}
                  class:paused={grabPaused}
                >
                  {#if grabTone === 'fail'}
                    <AlertTriangle size="1.4rem" />
                  {:else if grabTone === 'wait'}
                    <Clock size="1.4rem" />
                  {:else if grabPaused}
                    <Pause size="1.4rem" />
                  {:else if grabEvent.status === 'downloading'}
                    <Spinner size="1.4rem" />
                  {:else}
                    <Download size="1.4rem" />
                  {/if}
                </span>
                <!-- One line, never cut off: "With your Usenet app · Episode 1100" reads "Ep 1100" where it has no room. -->
                <div class="grab-hover-title"><FitWords text={grabLabel} bind:need={grabTitleNeed} /></div>
              </div>

              {#if (grabReason && showFailActions) || (grabEvent.group && !String(grabEvent.title || '').toLowerCase().includes(`[${String(grabEvent.group).toLowerCase()}]`)) || grabEvent.title || (grabReason?.detailMessage && showFailActions) || (privateNote && !(grabReason?.code === 'private_tracker_only' && showFailActions))}
                <div class="grab-hover-body">
                  {#if grabReason && showFailActions}
                    <!-- While the wait runs the title already says "Waiting for your group", and it is not a failure: no red line. -->
                    {#if !grabWaiting}
                      <div class="grab-hover-fail">{grabReason.label}</div>
                    {/if}
                    <div class="grab-hover-summary">{grabReason.summary}</div>
                  {:else}
                    <!-- The group only when the file name doesn't already start with it (owner 2026-11-09: "Do not duplicate information"). -->
                    {#if grabEvent.group && !String(grabEvent.title || '').toLowerCase().includes(`[${String(grabEvent.group).toLowerCase()}]`)}
                      <div class="grab-hover-meta">{grabEvent.group}</div>
                    {/if}
                  {/if}
                  {#if grabEvent.title}
                    <div class="grab-hover-file">{grabEvent.title}</div>
                  {/if}
                  {#if grabReason?.detailMessage && showFailActions}
                    <div class="grab-hover-meta">{grabReason.detailMessage}</div>
                  {/if}
                  {#if privateNote && !(grabReason?.code === 'private_tracker_only' && showFailActions)}
                    <div class="grab-hover-private">
                      <Lock size="1.15rem" class="flex-shrink-0" />
                      <span>{privateNote}</span>
                    </div>
                  {/if}
                </div>
              {/if}

              {#if usenetJob}
                <div class="grab-hover-body">
                  <div class="grab-hover-meta">{usenetJob.waiting ? 'Waits for another Usenet download to finish' : usenetJob.percent != null ? `${usenetJob.percent}% downloaded` : 'Starting'}</div>
                </div>
                <div class="grab-hover-actions">
                  <button type="button" class="ui-btn ui-btn-quiet ui-btn-sm grab-hover-btn" disabled={usenetJob.isStopped} on:click|stopPropagation={() => stopUsenetJob(usenetJob.id)}>
                    <X size="1.3rem" />
                    <span>Stop download</span>
                  </button>
                </div>
              {/if}

              {#if showFailActions}
                <div class="grab-hover-actions">
                  {#if grabReason?.code === 'needs_download_folder'}
                    <!-- The episode waits for the viewer to say where downloads go (owner 2026-11-10); the question can be closed, so the line keeps its own way to answer. -->
                    <button type="button" class="ui-btn ui-btn-primary ui-btn-sm grab-hover-btn" on:click|stopPropagation={() => pickDownloadFolder()}>
                      <FolderOpen size="1.3rem" />
                      <span>Choose folder…</span>
                    </button>
                  {/if}
                  <button
                    type="button"
                    class="ui-btn ui-btn-sm grab-hover-btn"
                    class:ui-btn-primary={grabReason?.code !== 'needs_download_folder'}
                    class:ui-btn-quiet={grabReason?.code === 'needs_download_folder'}
                    on:click|stopPropagation={openFailReleases}
                  >
                    <Search size="1.3rem" />
                    <span>Choose a download yourself</span>
                  </button>
                  <!-- A running wait keeps only the viewer's own pick: nothing failed to fix or retry yet. -->
                  {#if !grabWaiting}
                    {#if showFixSearchHint(grabReason?.code)}
                      <div class="grab-hover-row">
                        <button type="button" class="ui-btn ui-btn-quiet ui-btn-sm grab-hover-btn" on:click|stopPropagation={openFailFixSearch}>
                          <Wrench size="1.2rem" />
                          <span>Fix the search…</span>
                        </button>
                        <button type="button" class="ui-btn ui-btn-quiet ui-btn-sm grab-hover-btn" on:click|stopPropagation={() => onRetryGrab(grabEvent)}>
                          <RotateCcw size="1.2rem" />
                          <span>Retry</span>
                        </button>
                      </div>
                    {:else}
                      <button type="button" class="ui-btn ui-btn-quiet ui-btn-sm grab-hover-btn" on:click|stopPropagation={() => onRetryGrab(grabEvent)}>
                        <RotateCcw size="1.2rem" />
                        <span>Retry</span>
                      </button>
                    {/if}
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
      </div>

      <!-- A grab with no transient badge still says it has private copies, in words on the poster (no text only on hover: 9.22). -->
      {#if privateNote && !showGrabBadge}
        <div class="private-mark" title={privateNote !== privateNoteShort ? privateNote : undefined}>
          <Lock size="1.2rem" class="flex-shrink-0" />
          <span class="private-mark-text">{privateNoteShort}</span>
        </div>
      {/if}

      {#if handoff}
        <div class="handoff-badge" aria-hidden="true">
          <Play size="1.1rem" fill="currentColor" strokeWidth="2.2" />
          <span>{resumingHandoff ? 'Opening…' : 'Continue'}</span>
        </div>
        {#if !SUPPORTS.isTV}
          <button
            type="button"
            class="handoff-dismiss"
            title="Dismiss continue from another device"
            aria-label="Dismiss continue from another device"
            on:click|stopPropagation={dismissHandoff}
          >
            <X size="1.3rem" strokeWidth="2.4" />
          </button>
        {/if}
      {:else if behindCount > 0}
        <div class="behind-badge">
          {behindCount}
        </div>
      {/if}

      <div class="poster-source-slot">
        <MediaSourceBadge mediaId={media?.id} variant="poster" includeLocal={false} />
      </div>

      <div class="progress-hit" aria-hidden="true">
        <div class="progress-track">
          {#if handoff && handoffProgressRatio != null}
            <div class="progress-handoff" style="width: {handoffProgressRatio * 100}%"></div>
          {:else}
            {#if watchedRatio > 0}
              <div class="progress-watched" style="width: {watchedRatio * 100}%"></div>
            {/if}
            {#if readyRatio > 0}
              <div class="progress-ready" style="width: {readyRatio * 100}%"></div>
            {/if}
            {#if missingRatio > 0}
              <div class="progress-missing" style="width: {missingRatio * 100}%"></div>
            {/if}
          {/if}
        </div>
      </div>
    </div>
    <div
      class="text-white font-weight-very-bold font-size-16 title overflow-hidden pointer"
      class:one-line={hasNote}
      role="button"
      tabindex="-1"
      on:click={handlePosterClick}
      on:dblclick|preventDefault={handlePosterDblClick}
      on:mousedown={handlePosterMouseDown}
      on:auxclick={handlePosterAuxClick}
      on:keydown={openFromKey}
    >
      {anilistClient.title(media)}
    </div>
    <div class="note-line" class:d-none={!hasNote}><AnimeNoteBadge {media} compact bind:present={hasNote} /></div>
    <div class="card-meta-row d-flex flex-row mt-auto font-weight-medium justify-content-between w-full text-muted" class:handoff-meta={!!handoff}>
      {#if handoff}
        <div class="d-flex align-items-center pr-5 handoff-device mw-0">
          {#if handoff.deviceKind === 'tv'}
            <Tv class="handoff-dev-icon flex-shrink-0" size="1.55rem" />
          {:else if handoff.deviceKind === 'phone' || handoff.deviceKind === 'mobile'}
            <Smartphone class="handoff-dev-icon flex-shrink-0" size="1.55rem" />
          {:else}
            <Monitor class="handoff-dev-icon flex-shrink-0" size="1.55rem" />
          {/if}
          <span class="line-height-1 text-truncate">{handoff.deviceName}</span>
        </div>
        <div class="d-flex align-items-center text-nowrap text-right flex-shrink-0 handoff-state">
          <span class="line-height-1">{handoff.paused ? 'Paused' : 'Playing'}</span>
        </div>
      {:else}
        <div class="d-flex align-items-center pr-5">
          <CalendarDays class="pr-5" size="2.6rem" />
          <span class="line-height-1">{airingWeekday || media?.seasonYear || media?.startDate?.year || (media?.status === 'RELEASING' && currentYear) || '-'}</span>
        </div>
        <div class="d-flex align-items-center text-nowrap text-right">
          {#if airingClock}
            <span class="line-height-1">{airingClock}</span>
            <Clock class="pl-5" size="2.6rem" />
          {:else}
            <span class="line-height-1">{($phoneLayout ? formatMapShort : formatMap)[media?.format]}</span>
            <Tv class="pl-5" size="2.6rem" />
          {/if}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  .zoom-hover .item {
    transition: transform 0.18s ease;
    transform-origin: center center;
  }
  @media (hover: hover) {
    .seasonal-card-ct:hover {
      z-index: 30;
    }
    .zoom-hover:hover .item {
      transform: scale(1.045);
    }
  }
  :global(:root.phone) .seasonal-card-ct:active .item {
    transition: transform var(--phone-tap, 95ms) ease;
    transform: scale(0.965);
  }
  @media (prefers-reduced-motion: reduce) {
    .zoom-hover .item,
    :global(:root.phone) .seasonal-card-ct:active .item {
      transition: none;
      transform: none;
    }
  }
  .title {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    line-height: 1.2;
  }
  /* A show with a note: the title keeps one line and the note takes the other, so the card is as tall as its neighbours. */
  .title.one-line {
    -webkit-line-clamp: 1;
  }
  /* Exactly as tall as the title line it replaces (16 pixels of text at a line height of 1.2). */
  .note-line {
    display: flex;
    align-items: center;
    min-width: 0;
    height: 1.92rem;
  }
  .note-line > :global(.anime-note) {
    height: 1.8rem;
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
  /* The poster fills its box, so the keyboard focus ring is drawn on top of the image. */
  :global(:root:not(.phone):not(.tv):not(.gamepad-nav)) .poster-hitbox:focus-visible {
    outline: .4rem solid var(--white-color);
    outline-offset: -.4rem;
    box-shadow: none !important;
  }
  /* Native Android TV Tier 1A artwork focus: identical pure 1.10x elevation + deep floating shadow to SmallCard (zero boxy border). */
  :global(:root.tv) .seasonal-card-ct {
    padding-left: 1.2rem !important;
    padding-right: 1.2rem !important;
  }
  :global(:root.tv) .seasonal-card-ct .item {
    transition: transform var(--tv-out, 120ms) var(--tv-ease-out, cubic-bezier(0.4, 0, 1, 1));
  }
  :global(:root.tv) .seasonal-card-ct:focus-within .item,
  :global(:root.gamepad-nav) .seasonal-card-ct:focus-within .item {
    transition: transform var(--tv-in, 180ms) var(--tv-ease, cubic-bezier(0.22, 1, 0.36, 1));
    transform: scale(var(--tv-scale-poster, 1.1));
  }
  :global(:root.tv) .poster-hitbox,
  :global(:root.gamepad-nav) .poster-hitbox {
    isolation: isolate;
    border-radius: var(--media-radius, 0px) !important;
  }
  :global(:root.tv) .poster-hitbox :global(img),
  :global(:root.gamepad-nav) .poster-hitbox :global(img) {
    border-radius: var(--media-radius, 0px) !important;
  }
  :global(:root.tv) .poster-hitbox:focus,
  :global(:root.gamepad-nav) .poster-hitbox:focus {
    outline: none !important;
    background-color: transparent !important;
    box-shadow: none !important;
  }
  :global(:root.tv) .poster-hitbox::before,
  :global(:root.gamepad-nav) .poster-hitbox::before {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: -1;
    border-radius: inherit;
    pointer-events: none;
    box-shadow: var(--tv-shadow-card);
    opacity: 0;
    transition: opacity var(--tv-out, 120ms) var(--tv-ease-out, ease);
  }
  :global(:root.tv) .seasonal-card-ct:focus-within .poster-hitbox::before,
  :global(:root.gamepad-nav) .seasonal-card-ct:focus-within .poster-hitbox::before {
    transition: opacity var(--tv-in, 180ms) var(--tv-ease, ease);
    opacity: 1;
  }
  :global(:root.tv) .title {
    color: var(--tv-dim-text) !important;
    transition: color 130ms ease;
  }
  :global(:root.tv) .seasonal-card-ct:focus-within .title,
  :global(:root.gamepad-nav) .seasonal-card-ct:focus-within .title {
    color: var(--tv-lit-text, hsl(var(--white-color-hsl))) !important;
  }
  /* Same corner family as the behind badge, on the left so the two never overlap. */
  .private-mark {
    position: absolute;
    left: 0.45rem;
    right: 0.45rem;
    bottom: 3.35rem;
    z-index: 3;
    height: 2.2rem;
    padding: 0 0.45rem;
    display: flex;
    align-items: center;
    gap: 0.4rem;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1rem;
    line-height: 1;
    white-space: nowrap;
    color: hsla(var(--white-color-hsl), 0.94);
    background: hsla(var(--dark-color-hsl), 0.84);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    border: 0;
  }
  .private-mark :global(svg) {
    color: var(--warning-color);
  }
  .private-mark-text {
    min-width: 0;
    white-space: nowrap;
  }
  .behind-badge {
    position: absolute;
    right: 0.45rem;
    bottom: 0.85rem;
    z-index: 3;
    min-width: 2.2rem;
    width: auto;
    height: 2.2rem;
    padding: 0 0.45rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.94);
    background: hsla(var(--dark-color-hsl), 0.84);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    border: 0;
    pointer-events: none;
  }
  :global(:root.tv) .private-mark,
  :global(:root.tv) .behind-badge,
  :global(:root.tv) .grab-mark {
    background: var(--dark-color);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .poster-top {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 6;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    pointer-events: none;
  }
  .delay-banner {
    align-self: stretch;
    padding: 0.35rem 0.45rem;
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.25;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: hsla(var(--white-color-hsl), 0.96);
    background: hsla(var(--warning-color-hsl), 0.88);
    border-radius: var(--media-radius, 0px) var(--media-radius, 0px) 0 0;
    pointer-events: none;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-shadow: 0 1px 2px hsla(var(--black-color-hsl), 0.35);
  }
  @supports (background: color-mix(in srgb, red, blue)) {
    .delay-banner {
      background: color-mix(in srgb, var(--warning-color) 72%, hsla(var(--black-color-hsl), 0.55));
    }
  }
  /* Compact status mark — icon chip, details on hover */
  .grab-mark-wrap {
    position: relative;
    margin: 0.45rem 0 0 0.45rem;
    z-index: 5;
    pointer-events: auto;
  }
  /* Right under the banner, however many lines it takes. */
  .poster-hitbox.has-delay .grab-mark-wrap {
    margin-top: 0.1rem;
  }
  .grab-mark {
    position: relative;
    width: 2.55rem;
    height: 2.55rem;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: var(--base-border-radius, 0.4rem);
    color: hsla(var(--white-color-hsl), 0.94);
    background: hsla(var(--dark-color-hsl), 0.84);
    border: 0;
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    cursor: pointer;
    transition: background-color 0.14s ease, filter 0.14s ease;
  }
  .grab-mark-wrap.open .grab-mark,
  .grab-mark:active {
    filter: brightness(1.14);
  }
  @media (hover: hover) {
    .grab-mark-wrap:hover .grab-mark {
      filter: brightness(1.14);
    }
  }
  :global(:root:not(.tv):not(.gamepad-nav)) .grab-mark-wrap:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none !important;
  }
  .grab-mark.down {
    color: var(--current-color);
  }
  .grab-mark.fail {
    color: var(--danger-ink);
  }
  .grab-mark.paused {
    color: hsla(var(--white-color-hsl), 0.9);
  }
  /* Portaled to document.body: every rule starts at .grab-hover so it never relies on an ancestor inside the card. */
  .grab-hover {
    position: fixed;
    z-index: 100001;
    width: 25rem;
    max-width: calc(100vw - 2rem);
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
    padding: 1.05rem 1.15rem;
    border-radius: 0.75rem;
    background: var(--dark-color-light);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.1);
    box-shadow: 0 1.2rem 3.4rem hsla(var(--black-color-hsl), 0.58);
    color: var(--dm-base-text-color);
    text-align: left;
    overflow: hidden;
    pointer-events: auto;
    visibility: hidden;
    opacity: 0;
    transition: opacity 0.12s ease;
  }
  .grab-hover.ready {
    visibility: visible;
    opacity: 1;
  }
  .grab-hover-head {
    display: flex;
    align-items: center;
    gap: 0.65rem;
  }
  .grab-hover-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: hsla(var(--white-color-hsl), 0.85);
  }
  .grab-hover-icon.fail {
    color: var(--danger-ink);
  }
  .grab-hover-icon.down {
    color: var(--current-color);
  }
  .grab-hover-icon.paused {
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .grab-hover-title {
    min-width: 0;
    flex: 1;
    font-size: 1.25rem;
    font-weight: 700;
    color: hsl(var(--white-color-hsl));
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .grab-hover-body {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .grab-hover-fail {
    font-size: 1.22rem;
    font-weight: 700;
    line-height: 1.3;
    color: var(--danger-ink);
  }
  .grab-hover-summary {
    font-size: 1.18rem;
    line-height: 1.45;
    color: hsla(var(--white-color-hsl), 0.78);
  }
  .grab-hover-meta {
    font-size: 1.12rem;
    line-height: 1.38;
    color: hsla(var(--white-color-hsl), 0.58);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .grab-hover-file {
    font-size: 1.12rem;
    line-height: 1.38;
    color: hsla(var(--white-color-hsl), 0.62);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .grab-hover-private {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 1.12rem;
    line-height: 1.35;
    color: var(--warning-color);
  }
  .grab-hover-actions {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding-top: 0.75rem;
    border-top: 0.1rem solid hsla(var(--white-color-hsl), 0.07);
  }
  .grab-hover-row {
    display: flex;
    gap: 0.45rem;
  }
  .grab-hover-row > .grab-hover-btn {
    flex: 1 1 0;
    min-width: 0;
  }
  .grab-hover-btn {
    width: 100%;
    --ui-btn-height: 3.1rem;
    --ui-btn-px: 0.9rem;
    --ui-btn-gap: 0.45rem;
    --ui-btn-font-size: 1.18rem;
    --ui-btn-font-weight: 600;
  }
  .progress-hit {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: 1.35rem;
    z-index: 4;
    pointer-events: none;
    display: flex;
    align-items: flex-end;
  }
  .progress-track {
    width: 100%;
    height: 0.55rem;
    background: hsla(var(--black-color-hsl), 0.55);
    overflow: hidden;
    border-radius: 0 0 var(--media-radius, 0px) var(--media-radius, 0px);
    display: flex;
    flex-direction: row;
  }
  .progress-watched {
    height: 100%;
    background: var(--current-color);
    flex-shrink: 0;
  }
  .progress-ready {
    height: 100%;
    background: var(--disk-color, var(--warning-color));
    flex-shrink: 0;
  }
  .progress-missing {
    height: 100%;
    background: var(--dropped-color);
    flex-shrink: 0;
  }
  @supports (background: color-mix(in srgb, red, blue)) {
    .progress-watched {
      background: color-mix(in srgb, var(--current-color) 80%, transparent);
    }
    .progress-ready {
      background: color-mix(in srgb, var(--disk-color, var(--warning-color)) 85%, transparent);
    }
    .progress-missing {
      background: color-mix(in srgb, var(--dropped-color) 80%, transparent);
    }
  }
  /* One line, never cut off: its words give way to shorter ones where they have no room (FitWords.svelte). */
  .airing-line {
    position: relative;
    font-size: 1.2rem;
    line-height: 1.2;
    padding-bottom: 1rem;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .airing-line.tight-top {
    padding-bottom: 0.65rem;
  }
  .airing-line-empty {
    visibility: hidden;
  }
  /* Read on a phone and from the sofa: the line above the poster, the delay banner and the private-tracker mark were 9 to 11
     pixels. The line above the poster gives its extra height back below it, so the posters stay where they were; the mark
     grows with its words (review of 4 Dec). */
  @media (pointer: coarse) {
    .airing-line {
      font-size: 1.3rem;
      padding-bottom: 0.88rem;
    }
    .airing-line.tight-top {
      padding-bottom: 0.53rem;
    }
    .delay-banner {
      font-size: 1.3rem;
    }
    .private-mark {
      height: auto;
      min-height: 2.2rem;
      padding: 0.2rem 0.3rem;
      gap: 0.3rem;
      font-size: 1.3rem;
    }
  }
  :global(:root.tv) .airing-line {
    font-size: 1.4rem;
    padding-bottom: 0.76rem;
  }
  :global(:root.tv) .airing-line.tight-top {
    padding-bottom: 0.41rem;
  }
  :global(:root.tv) .delay-banner {
    font-size: 1.4rem;
  }
  :global(:root.tv) .private-mark {
    height: auto;
    min-height: 2.2rem;
    padding: 0.2rem 0.3rem;
    gap: 0.3rem;
    font-size: 1.4rem;
  }
  @media (hover: none) and (pointer: none) {
    .airing-line {
      font-size: 1.4rem;
      padding-bottom: 0.76rem;
    }
    .airing-line.tight-top {
      padding-bottom: 0.41rem;
    }
    .delay-banner {
      font-size: 1.4rem;
    }
    .private-mark {
      height: auto;
      min-height: 2.2rem;
      padding: 0.2rem 0.3rem;
      gap: 0.3rem;
      font-size: 1.4rem;
    }
  }
  /* Android Phone: match SmallCard cover aspect ratio, crisp PC rounding, title sizing, and centered PC metadata. */
  :global(:root.phone) .seasonal-card-ct {
    align-items: stretch;
  }
  :global(:root.phone) .item {
    aspect-ratio: auto !important;
    height: auto;
    align-self: stretch;
  }
  :global(:root.phone) .airing-line {
    text-align: center !important;
    font-size: 12px !important;
    line-height: 15px !important;
    padding-bottom: 6px !important;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .poster-hitbox :global(.cover-img) {
    border-radius: var(--media-radius, 0px);
  }
  :global(:root.phone) .poster-hitbox :global(.cover-img) {
    aspect-ratio: 161 / 230 !important;
    border-radius: var(--media-radius, 0px) !important;
  }
  @supports not (aspect-ratio: 1 / 1) {
    :global(:root.phone) .poster-hitbox :global(.cover-img) {
      height: 164px !important;
    }
  }
  /* Two lines of room whatever the title's length (2 x 17px); with a note, one line each. */
  :global(:root.phone) .title {
    font-size: 13px !important;
    line-height: 17px !important;
    margin-top: 5px !important;
    min-height: 34px;
    flex-shrink: 0;
    transition: opacity 0.12s ease;
  }
  :global(:root.phone) .title:active {
    opacity: 0.72;
  }
  :global(:root.phone) .title.one-line {
    min-height: 17px;
  }
  :global(:root.phone) .poster-hitbox:active {
    opacity: 0.86;
  }
  :global(:root.phone) .note-line {
    height: 20px;
  }
  :global(:root.phone) .episode-title {
    font-size: 12px;
    line-height: 15px;
    min-height: 15px;
  }
  :global(:root.phone) .behind-badge {
    min-width: 22px;
    width: auto;
    height: 22px;
    padding: 0 4px;
    font-size: 11px;
    border-radius: 0.4rem;
  }
  .card-meta-row {
    font-variant-numeric: tabular-nums;
  }
  :global(:root.phone) .card-meta-row {
    flex-shrink: 0;
    justify-content: space-between !important;
    align-items: center !important;
    font-size: 11px !important;
    line-height: 14px !important;
    margin-top: 4px !important;
    gap: 6px;
    overflow: hidden;
  }
  :global(:root.phone) .card-meta-row :global(svg) {
    display: inline-block !important;
    width: 12px !important;
    height: 12px !important;
    padding: 0 !important;
    flex-shrink: 0;
  }
  :global(:root.phone) .card-meta-row > div {
    padding: 0 !important;
    gap: 3px;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :global(:root.phone) .delay-banner {
    font-size: 10px;
    line-height: 14px;
    padding: 3px 4px;
  }
  :global(:root.phone) .private-mark {
    font-size: 11px;
    line-height: 14px;
    min-height: 22px;
    padding: 2px 5px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .private-mark :global(svg) {
    width: 12px;
    height: 12px;
    flex-shrink: 0;
  }
  :global(:root.phone) .grab-mark {
    width: 28px;
    height: 28px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .grab-mark :global(svg) {
    width: 14px;
    height: 14px;
  }
  :global(:root.phone) .grab-mark::after {
    content: '';
    position: absolute;
    top: -8px;
    right: -8px;
    bottom: -8px;
    left: -8px;
  }
  :global(:root.phone) .grab-hover {
    width: min(292px, calc(100vw - 28px));
    border-radius: 0.4rem;
    padding: 12px;
    gap: 8px;
    background: var(--phone-sheet, var(--dark-color-light));
    border-color: var(--phone-hairline, hsla(var(--white-color-hsl), 0.08));
  }
  :global(:root.phone) .grab-hover :global(svg) {
    width: 14px;
    height: 14px;
    flex-shrink: 0;
  }
  :global(:root.phone) .grab-hover-title {
    font-size: 13px;
    line-height: 18px;
  }
  :global(:root.phone) .grab-hover-fail,
  :global(:root.phone) .grab-hover-summary {
    font-size: 12px;
    line-height: 17px;
  }
  :global(:root.phone) .grab-hover-meta,
  :global(:root.phone) .grab-hover-file,
  :global(:root.phone) .grab-hover-private {
    font-size: 11px;
    line-height: 15px;
  }
  :global(:root.phone) .grab-hover-actions {
    gap: 8px;
    padding-top: 8px;
  }
  :global(:root.phone) .grab-hover-row {
    gap: 8px;
  }
  :global(:root.phone) .grab-hover-btn {
    position: relative;
    --ui-btn-height: var(--phone-touch-min, 36px);
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  :global(:root.phone) .grab-hover-btn::after {
    content: '';
    position: absolute;
    top: -4px;
    right: 0;
    bottom: -4px;
    left: 0;
  }
  .poster-source-slot {
    position: absolute;
    bottom: 1.05rem;
    left: 0.45rem;
    max-width: calc(100% - 0.9rem);
    z-index: 5;
    pointer-events: none;
  }

  /* Highlighted cross-device Continue Watching card (replaces the old banner in RemoteStatusBanner). */
  .seasonal-card-ct.is-handoff {
    background: var(--dark-color-light);
    border-radius: var(--base-border-radius, 0.4rem);
    margin-right: 0.4rem;
  }
  :global(:root.phone) .seasonal-card-ct.is-handoff {
    margin-right: 4px;
  }
  .handoff-line {
    color: hsla(var(--white-color-hsl), 0.72);
    font-weight: 600;
    letter-spacing: 0.01em;
  }
  .handoff-dot {
    color: hsla(var(--white-color-hsl), 0.42);
  }
  .handoff-time {
    color: var(--current-color);
    font-weight: 700;
  }
  .handoff-badge {
    position: absolute;
    top: 0.45rem;
    left: 0.45rem;
    z-index: 8;
    height: 2.2rem;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0 0.6rem;
    border-radius: var(--base-border-radius, 0.4rem);
    border: 0;
    background: hsla(var(--dark-color-hsl), 0.84);
    color: hsla(var(--white-color-hsl), 0.94);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    box-shadow: 0 1px 4px hsla(var(--black-color-hsl), 0.35);
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1;
    pointer-events: none;
  }
  .handoff-badge :global(svg) {
    color: var(--current-color);
    flex-shrink: 0;
  }
  .handoff-dismiss {
    position: absolute;
    top: 0.45rem;
    right: 0.45rem;
    z-index: 9;
    width: 2.2rem;
    height: 2.2rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--dark-color-hsl), 0.84);
    color: hsla(var(--white-color-hsl), 0.78);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    box-shadow: 0 1px 4px hsla(var(--black-color-hsl), 0.35);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transform: none !important;
    transition: background-color 0.14s ease, color 0.14s ease;
  }
  :global(:root.tv) .handoff-badge,
  :global(:root.tv) .handoff-dismiss {
    backdrop-filter: none !important;
    -webkit-backdrop-filter: none !important;
    background: var(--dark-color);
  }
  @media (hover: hover) {
    .handoff-dismiss:hover {
      background: var(--gray-color-light);
      color: hsl(var(--white-color-hsl));
    }
  }
  .handoff-dismiss:active {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .progress-handoff {
    height: 100%;
    background: var(--current-color);
    flex-shrink: 0;
  }
  .handoff-meta {
    gap: 0.6rem;
    color: hsla(var(--white-color-hsl), 0.86) !important;
  }
  .handoff-device {
    gap: 0.45rem;
  }
  .handoff-device :global(.handoff-dev-icon) {
    color: var(--current-color);
  }
  .handoff-state {
    color: hsla(var(--white-color-hsl), 0.58);
    font-size: 0.92em;
  }
  :global(:root.phone) .seasonal-card-ct {
    padding-left: 6px !important;
    padding-right: 6px !important;
  }
  :global(:root.phone) .handoff-badge {
    top: 4px;
    left: 4px;
    height: 22px;
    padding: 0 6px;
    gap: 4px;
    font-size: 11px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .handoff-badge :global(svg) {
    width: 11px;
    height: 11px;
  }
  :global(:root.phone) .handoff-dismiss {
    top: 4px;
    right: 4px;
    width: 22px;
    height: 22px;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .handoff-dismiss :global(svg) {
    width: 12px;
    height: 12px;
  }
  :global(:root.phone) .handoff-dismiss::after {
    content: '';
    position: absolute;
    top: -8px;
    right: -8px;
    bottom: -8px;
    left: -8px;
  }
  :global(:root.phone) .handoff-device :global(.handoff-dev-icon) {
    width: 13px;
    height: 13px;
  }
</style>
