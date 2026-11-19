<script>
  import { onMount, onDestroy } from 'svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import ShowContextMenu from '@/components/ShowContextMenu.svelte'
  import FitWords from '@/components/FitWords.svelte'
  import Spinner from '@/components/Spinner.svelte'
  import { formatMap, formatAiringWeekday, formatAiringClock, getEpisodeTitle } from '@/modules/anime/anime.js'
  import { countdown } from '@/modules/util.js'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { resolveDelayNotice, resolveSubWait } from '@/modules/seasonal/delayNotice.js'
  import { posterBannerLabel } from '@/modules/seasonal/delayNoticeCore.js'
  import { requestSyoboi, syoboiByMedia } from '@/modules/seasonal/syoboi.js'
  import { requestArrivals, arrivalsByMedia } from '@/modules/seasonal/lateSubs.js'
  import { humanDay } from '@/modules/humanDate.js'
  import { airingLabel } from '@/modules/anime/airingEpisode.js'
  import { requestScheduleDelays, scheduleDelaysByMedia } from '@/modules/seasonal/scheduleDelays.js'
  import { anilistClient, currentYear } from '@/modules/providers/anilist/anilist.js'
  import { baseFontSize, resizeObserver } from '@/modules/util.js'
  import { settings } from '@/modules/settings.js'
  import { mediaCache, fromCache } from '@/modules/cache.js'
  import { CalendarDays, Tv, Clock, Download, RotateCcw, AlertTriangle, Pause, Lock } from 'lucide-svelte'
  import { privatelyAvailableNote } from '@/modules/seasonal/grab/privateAvailability.js'

  /** The longest note that fits one line across the poster (19rem card, 1rem letters). */
  const PRIVATE_NOTE_FITS = 30
  import { openAnimeDetails, canPlayOrGrabEpisode } from '@/modules/seasonal/hooks.js'
  import { modal } from '@/modules/navigation.js'
  import { grabQueue, retryGrab } from '@/modules/seasonal/grab/client.js'
  import { eventReasonInfo, reasonLabel } from '@/modules/seasonal/grab/reasons.js'
  import { badgeLabel, isUnderWay, isWaitingForGroup, waitingBehind } from '@/modules/seasonal/grab/grabBadge.js'
  import { pickDownloadFolder } from '@/modules/downloadFolder.js'
  import { seasonalSettings } from '@/modules/seasonal/settings.js'
  import { openOverridesPanel } from '@/modules/seasonal/overridesPanel.js'
  import { groupAffinityVersion } from '@/modules/seasonal/grab/groupAffinity.js'
  import { hoverTip, hideHoverTips } from '@/modules/lib/hoverTip.js'
  import { describeAutoGrabGroup } from '@/modules/seasonal/grab/groupTip.js'
  import { localDiskMap, countBehindDisk, countOnDiskEpisodes, hasEpisodeLocally } from '@/modules/seasonal/grab/localDisk.js'
  import { decisionResolved } from '@/modules/seasonal/grab/pendingDecisions.js'
  import { seedingTorrents, completedTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { toast } from 'svelte-sonner'

  /** @type {import('@/modules/seasonal/types.js').MissedCard} */
  export let card
  /** `episode`: the card names the episode above its poster (Today's row). Hover only zooms the card: no preview popup
   *  (owner 2026-11-02: "i dont like how the hover works can we remove it from the entire app and make it like in the home page"). */
  /** @type {'show' | 'episode'} */
  export let previewMode = 'show'

  let media
  $: media = fromCache($mediaCache, media ?? mediaCache.value[card?.media?.id] ?? card?.media)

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
  let airingInterval = null
  /** Browser setInterval returns a number — keep period separately (can't set props on the id). */
  let airingIntervalMs = 0
  let delayNotice = null
  let dubUnsub = null
  let subUnsub = null
  let syoboiUnsub = null
  let arrivalsUnsub = null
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
    delayNotice = resolveDelayNotice(media?.id, card?.nextEpisode, card.airingAtInfo, { dub: !!settings.value?.preferDubs, media })
    // A break moved the episode later than AniList says (Syoboi knew, AniList did not): the countdown counts to the new time, so the
    // line above the poster and the banner agree.
    if (delayNotice?.source === 'broadcast' && delayNotice.until instanceof Date && card.airingAtInfo?.time instanceof Date &&
      delayNotice.until.getTime() > card.airingAtInfo.time.getTime() + 3600_000) {
      airingInfo = formatLiveCountdown({ ...card.airingAtInfo, time: delayNotice.until })
    }
    // Subs that normally take a while: "Episode 5 subtitles expected in 1d 13h" (a countdown to their usual time) in place of "came out 3h ago" until they appear.
    const subWait = airingInfo && !delayNotice ? resolveSubWait(media?.id, { dub: !!settings.value?.preferDubs }) : null
    if (subWait && /came out/.test(airingInfo.episode) && Number(airingInfo.episode.match(/\d+/)?.[0]) === subWait.episode) {
      airingInfo = { time: countdown((subWait.dueMs - Date.now()) / 1000), episode: `Episode ${subWait.episode} subtitles expected in`, live: false }
    }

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

  let titleKey = ''
  async function loadEpisodeTitle (mediaRef, ep) {
    if (previewMode !== 'episode' || !mediaRef?.id || ep == null) {
      episodeTitle = null
      return
    }
    const key = `${mediaRef.id}:${ep}`
    if (key === titleKey && episodeTitle != null) return
    titleKey = key
    const title = await getEpisodeTitle(mediaRef, ep)
    if (titleKey === key) episodeTitle = title
  }

  onMount(() => {
    refreshAiringInfo()
    dubUnsub = animeSchedule.dubAiring.subscribe(() => refreshAiringInfo())
    subUnsub = animeSchedule.subAiring.subscribe(() => refreshAiringInfo())
    // Japanese TV listings for the breaks AniList missed (syoboi.js); the banner refreshes when they arrive.
    requestSyoboi(media)
    syoboiUnsub = syoboiByMedia.subscribe(() => refreshAiringInfo())
    // The release history of its recent episodes, for "later than usual" (lateSubs.js).
    requestArrivals(media)
    arrivalsUnsub = arrivalsByMedia.subscribe(() => refreshAiringInfo())
    // AnimeSchedule.net's delays, as the release index lists them (scheduleDelays.js; one read for every poster).
    requestScheduleDelays()
    scheduleUnsub = scheduleDelaysByMedia.subscribe(() => refreshAiringInfo())
  })
  onDestroy(() => {
    clearTimeout(grabHoverTimer)
    clearTimeout(progressHoverTimer)
    clearTimeout(clickTimer)
    clearInterval(airingInterval)
    dubUnsub?.()
    subUnsub?.()
    syoboiUnsub?.()
    arrivalsUnsub?.()
    scheduleUnsub?.()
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

  // Progress bar: blue watched · yellow on-disk unwatched · red missing
  $: diskBehind = mergeDiskWithGrab(card, $localDiskMap, showEvents, waitClock)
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
  $: onDiskCount = card?.media?.id != null
    ? countOnDiskEpisodes(card.media.id, $localDiskMap)
    : 0
  $: readyRatio = airedCount > 0
    ? Math.min(1 - watchedRatio, Math.max(0, diskBehind.ready / airedCount))
    : 0
  $: missingRatio = airedCount > 0
    ? Math.min(1 - watchedRatio - readyRatio, Math.max(0, diskBehind.missing / airedCount))
    : 0

  // (The mark's words and which states are "under way": grabBadge.js. An episode with the viewer's Usenet app is one of them.)
  const formatGrabLabel = badgeLabel

  function mergeDiskWithGrab (c, map, events, clock) {
    const counted = countBehindDisk(c, map)
    if (!counted.behind || !c?.media?.id) return { ...counted, waiting: 0 }
    const progress = Math.max(0, Number(c.progress) || 0)
    const aired = Math.max(0, Number(c.latestAired) || 0)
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

  let menuOpen = false
  /** @type {ShowContextMenu} */
  let showMenu
  // The menu acts on the cached media, like the rest of the card.
  $: menuCard = { ...card, media }
  let grabbing = false
  let grabHover = false
  // The card's three lines of ours (the line above the poster, the delay banner, the words of the download mark) stay on one line
  // and are never cut off: where the full words have no room, shorter ones are shown ("Ep", "subs": FitWords.svelte, owner
  // 2026-11-13); the letters are never drawn smaller. The mark's box grows by what its shortest words still lack.
  let grabTitleNeed = 0
  let grabHoverTimer = null
  let progressHover = false
  let progressHoverTimer = null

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
  // What each gesture on the poster does, named in its right-click menu (owner 2026-11-10: "as long as context menu documents this").
  // The owner's clicks (R427, 14 Nov): one click opens the download search, a double click plays the first-choice download, a middle
  // click plays it online (greyed while that is not available).
  const POSTER_GESTURES = { search: 'Click, Enter', play: 'Double-click', online: 'Middle-click' }

  /** @param {MouseEvent} [e] */
  // A remote's OK can arrive as a key and then a click: the search opened by the key is not opened again by the click.
  let keyOpenedAt = 0
  function openFromKey (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    keyOpenedAt = Date.now()
    openTorrentSearch()
  }
  // The AutoGrab mark opens its popover for keyboard and remote too (it opened on pointer hover only): focus opens it, focus
  // leaving the mark and its popover closes it, Enter or Space toggles it; its keys are never the poster's.
  function onGrabBadgeFocusOut (e) {
    if (!e.currentTarget.contains(e.relatedTarget)) onGrabBadgeLeave()
  }
  function onGrabBadgeKey (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return
    e.preventDefault()
    e.stopPropagation()
    if (grabHover) grabHover = false
    else onGrabBadgeEnter()
  }

  function handlePosterClick (e) {
    // A click inside the AutoGrab popover or on its mark is the popover's, never the poster's.
    if (e?.target instanceof Element && e.target.closest('.grab-mark-wrap, [data-popover]')) return
    if (Date.now() - keyOpenedAt < 600) return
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
    // The menu's "Play episode N": the first-choice download, in the player (R427).
    streamBest()
  }

  function handlePosterMouseDown (e) {
    if (e.button === 1) e.preventDefault()
  }

  /** Middle-click: plays the episode online (R427), not available yet: it does nothing, as the menu's greyed "Watch online" row. */
  function handlePosterAuxClick (e) {
    if (e.button !== 1) return
    e.preventDefault()
    if (clickTimer) {
      clearTimeout(clickTimer)
      clickTimer = null
    }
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

  function onGrabBadgeEnter () {
    clearTimeout(grabHoverTimer)
    // One popover at a time: not over an open menu or another card's popover, and a tip on screen gives way.
    if (!grabHover && document.querySelector('[role="menu"], [data-popover]')) return
    hideHoverTips()
    grabHover = true
  }

  function onGrabBadgeLeave () {
    clearTimeout(grabHoverTimer)
    grabHoverTimer = setTimeout(() => { grabHover = false }, 120)
  }

  function onProgressEnter () {
    clearTimeout(progressHoverTimer)
    if (!progressHover && document.querySelector('[role="menu"], [data-popover]')) return
    hideHoverTips()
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
    toast.message(`${anilistClient.title(media)} · Episode ${picker.episode}`, { description: reasonLabel(picker.reason) })
    modal.open(modal.TORRENT_MENU, { media, episode: picker.episode })
  }

  /** Reasons where Fix the search is the most useful next step. */
  function showFixSearchHint (code) {
    return ['wrong_group', 'no_result', 'no_match', 'wrong_episode', 'wrong_season', 'parse_failed', 'disabled'].includes(code)
  }
</script>

<ShowContextMenu bind:this={showMenu} bind:menuOpen bind:grabbing card={menuCard} gestures={POSTER_GESTURES} />

<div
  class="d-flex px-md-10 px-sm-5 px-5 py-10 position-relative small-card-ct seasonal-card-ct"
  class:zoom-hover={!menuOpen}
>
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
      <div class="w-full text-center airing-line" class:tight-top={previewMode === 'episode'} title={airingInfo.date}>
        <FitWords text={airingInfo.episode} let:words><span class="airing-text">{words}&nbsp;<span class="font-weight-bold" class:text-success={airingInfo.episode.match(/came out/i)} class:text-warning={!!airingInfo.live} class:text-light={!airingInfo.episode.match(/came out/i) && !airingInfo.live}>{airingInfo.time}</span></span></FitWords>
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
      use:hoverTip={groupTip}
    >
      <SmartImage
        class="d-inline-block cover-img cover-ratio w-full h-full rounded"
        color={media?.coverImage?.color || 'var(--tertiary-color)'}
        images={[media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_cover.jpg']}
      />
      <AudioLabel {media} style="transform: scaleY(-1) scale({scale}) !important; transform-origin: right !important; width: {100 / scale}% !important; bottom: {.4 * scale}rem !important;" />

      <!-- The delay banner and the download mark, one under the other, so the mark never lies under the banner's words. The
           banner is one line: "Delayed · Episode 1100 subs · in 53d 0h" reads "Ep 1100" where the poster is too narrow. -->
      <div class="poster-top">
      {#if delayNotice}
        <div class="delay-banner">
          <FitWords text={posterBannerLabel(delayNotice, { lineEpisode: Number(airingInfo?.episode?.match(/\d+/)?.[0]), lineCountsDown: /airs in$/.test(airingInfo?.episode || '') })} />
        </div>
      {/if}

      {#if showGrabBadge && grabEvent}
        <div
          class="grab-mark-wrap"
          data-popover-trigger
          class:open={grabHover}
          role="button"
          tabindex="0"
          aria-label={grabLabel}
          aria-expanded={grabHover}
          on:pointerenter={onGrabBadgeEnter}
          on:pointerleave={onGrabBadgeLeave}
          on:focusin={onGrabBadgeEnter}
          on:focusout={onGrabBadgeFocusOut}
          on:keydown={onGrabBadgeKey}
        >
          <div
            class="grab-mark"
            class:down={grabTone === 'down' || grabTone === 'wait'}
            class:fail={grabTone === 'fail'}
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
              data-popover
              on:pointerenter={onGrabBadgeEnter}
              on:pointerleave={onGrabBadgeLeave}
              style:min-width={grabTitleNeed ? `calc(${grabTitleNeed}px + 1.3rem + 2px)` : null}
            >
              <!-- One line, never cut off: "With your Usenet app · Episode 1100" reads "Ep 1100" where it has no room. -->
              <div class="grab-hover-title"><FitWords text={grabLabel} bind:need={grabTitleNeed} /></div>
              {#if grabReason && showFailActions}
                <!-- While the wait runs the title already says "Waiting for your group", and it is not a failure: no red line. -->
                {#if !grabWaiting}
                  <div class="grab-hover-fail text-danger">{grabReason.label}</div>
                {/if}
                <div class="grab-hover-summary">{grabReason.summary}</div>
              {:else}
                <!-- The group only when the file name doesn't already start with it (owner 2026-11-09: "Do not duplicate information"). -->
                {#if grabEvent.group && !String(grabEvent.title || '').toLowerCase().includes(`[${String(grabEvent.group).toLowerCase()}]`)}
                  <div class="grab-hover-meta text-muted">{grabEvent.group}</div>
                {/if}
              {/if}
              {#if grabEvent.title}
                <div class="grab-hover-file text-muted">{grabEvent.title}</div>
              {/if}
              {#if grabReason?.detailMessage && showFailActions}
                <div class="grab-hover-meta text-muted">{grabReason.detailMessage}</div>
              {/if}
              {#if privateNote && !(grabReason?.code === 'private_tracker_only' && showFailActions)}
                <div class="grab-hover-meta text-muted d-flex align-items-center">
                  <Lock size="1.1rem" class="mr-5 flex-shrink-0" />{privateNote}
                </div>
              {/if}
              {#if showFailActions}
                <div class="grab-hover-actions">
                  {#if grabReason?.code === 'needs_download_folder'}
                    <!-- The episode waits for the viewer to say where downloads go (owner 2026-11-10); the question can be closed, so the line keeps its own way to answer. -->
                    <button type="button" class="grab-hover-btn primary" on:click|stopPropagation={() => pickDownloadFolder()}>
                      Choose folder…
                    </button>
                  {/if}
                  <button type="button" class="grab-hover-btn{grabReason?.code === 'needs_download_folder' ? '' : ' primary'}" on:click|stopPropagation={openFailReleases}>
                    Choose a download yourself
                  </button>
                  <!-- A running wait keeps only the viewer's own pick: nothing failed to fix or retry yet. -->
                  {#if !grabWaiting}
                    {#if showFixSearchHint(grabReason?.code)}
                      <button type="button" class="grab-hover-btn" on:click|stopPropagation={openFailFixSearch}>
                        Fix the search…
                      </button>
                    {/if}
                    <button type="button" class="grab-hover-btn" on:click|stopPropagation={() => onRetryGrab(grabEvent)}>
                      <RotateCcw size="1.2rem" /> Retry
                    </button>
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
        <div class="private-mark" title={privateNote}>
          <Lock size="1.2rem" class="flex-shrink-0" />
          <span class="private-mark-text">{privateNoteShort}</span>
        </div>
      {/if}

      {#if behindCount > 0}
        <div class="behind-badge">
          {behindCount}
        </div>
      {/if}

      <div
        class="progress-hit"
        role="button"
        tabindex="0"
        aria-label="Watched, on disk and missing episodes"
        aria-expanded={progressHover}
        data-popover-trigger
        class:open={progressHover}
        on:pointerenter={onProgressEnter}
        on:pointerleave={onProgressLeave}
        on:focusin={onProgressEnter}
        on:focusout={onProgressLeave}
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
            {#if diskBehind.waiting > 0}
              <div class="progress-tip-row">
                <span class="progress-swatch waiting"></span>
                <span class="progress-tip-label">Waiting for your group</span>
                <span class="progress-tip-val">{diskBehind.waiting}</span>
              </div>
            {/if}
            <div class="progress-tip-foot text-muted">
              {airedCount} aired
            </div>
          </div>
        {/if}
      </div>
    </div>
    <div
      class="text-white font-weight-very-bold font-size-16 title overflow-hidden pointer"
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
    <div class="d-flex flex-row mt-auto font-weight-medium justify-content-between w-full text-muted">
      <div class="d-flex align-items-center pr-5">
        <CalendarDays class="pr-5" size="2.6rem" />
        <span class="line-height-1">{airingWeekday || media?.seasonYear || media?.startDate?.year || (media?.status === 'RELEASING' && currentYear) || '—'}</span>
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
  /* The poster fills its box, so the keyboard and remote focus ring is drawn on top of the image. */
  .poster-hitbox:focus-visible {
    outline: .4rem solid var(--tertiary-color);
    outline-offset: -.4rem;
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
    border-radius: 0.3rem;
    font-size: 1rem;
    line-height: 1;
    white-space: nowrap;
    color: #fcd34d;
    background: rgba(0, 0, 0, 0.62);
    border: 1px solid rgba(252, 211, 77, 0.45);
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
    color: rgba(255, 255, 255, 0.96);
    background: color-mix(in srgb, #c9a227 72%, rgba(0, 0, 0, 0.55));
    border-radius: 0.4rem 0.4rem 0 0;
    pointer-events: none;
    text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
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
  .grab-hover {
    position: absolute;
    top: 0;
    left: calc(100% + 0.4rem);
    z-index: 6;
    width: 18.5rem;
    padding: 0.55rem 0.65rem;
    border-radius: var(--tip-radius);
    background: var(--tip-bg);
    border: var(--tip-border);
    box-shadow: var(--tip-shadow);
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
    padding: 0.5rem 0.75rem;
    border-radius: var(--tip-radius);
    background: var(--tip-bg);
    border: var(--tip-border);
    box-shadow: var(--tip-shadow);
    color: var(--dm-base-text-color);
    pointer-events: none;
  }
  .progress-tip-row {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    font-size: 1.2rem;
    line-height: 1.4;
    padding: 0.1rem 0;
  }
  .progress-swatch {
    width: 0.65rem;
    height: 0.65rem;
    border-radius: 50%;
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
  /* The bar leaves a waiting episode unpainted; the swatch shows that empty track. */
  .progress-swatch.waiting {
    background: rgba(0, 0, 0, 0.55);
    box-shadow: inset 0 0 0 1px var(--dm-muted-text-color);
  }
  .progress-tip-label {
    flex: 1 1 auto;
    min-width: 0;
    color: var(--dm-muted-text-color);
  }
  .progress-tip-val {
    font-weight: 700;
    color: var(--white-color, #fff);
    font-variant-numeric: tabular-nums;
  }
  .progress-tip-foot {
    margin-top: 0.3rem;
    padding-top: 0.3rem;
    border-top: 1px solid var(--tip-divider);
    font-size: 1.1rem;
    line-height: 1.3;
  }
  /* One line, never cut off: its words give way to shorter ones where they have no room (FitWords.svelte). */
  .airing-line {
    position: relative;
    font-size: 1.2rem;
    line-height: 1.2;
    padding-bottom: 1rem;
    white-space: nowrap;
  }
  .airing-line.tight-top {
    padding-bottom: 0.65rem;
  }
  .airing-line-empty {
    visibility: hidden;
  }
</style>
