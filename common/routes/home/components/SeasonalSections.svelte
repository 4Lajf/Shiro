<script>
  import { onMount, tick } from 'svelte'
  import { humanDay } from '@/modules/humanDate.js'
  import { RefreshCw, ChevronLeft, ChevronRight, ChevronDown, Download, X } from 'lucide-svelte'
  import { click } from '@/modules/lib/click.js'
  import { hoverTip } from '@/modules/lib/hoverTip.js'
  import { page, modal } from '@/modules/navigation.js'
  import { status } from '@/modules/networking.js'
  import { settings } from '@/modules/settings.js'
  import { isHiddenByAdult } from '@/modules/anime/adultContent.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { KEEPS_DOWNLOAD_RECORDS } from '@/modules/bridgeShiro.js'
  import Spinner from '@/components/Spinner.svelte'
  import SelectMenu from '@/components/SelectMenu.svelte'
  import { hasListRows } from '@/modules/sections.js'
  import MissedPosterGrid from '@/routes/seasonal/components/MissedPosterGrid.svelte'
  import SmallCardSk from '@/components/skeletons/SmallCardSk.svelte'
  import TodayTimelineRow from './TodayTimelineRow.svelte'
  import { scheduleCredited } from '@/modules/seasonal/delayNotice.js'
  import { filterVisibleTodayCards, filterUpcomingAiringCards } from '@/modules/seasonal/todayFilter.js'
  import { localList } from '@/modules/localList/index.js'
  import { openScheduleForDay } from '@/modules/seasonal/scheduleStores.js'
  import { computeHomeRowPlan } from '@/modules/homeLayout.js'
  import { COMMON } from '@/modules/bridge.js'
  import { popoverPop } from '@/modules/motion.js'

  import {
    airingCards,
    catchUpCards,
    missedStatus,
    refreshMissedCards,
    keepSeasonalHomeCurrent,
    todayCards,
    todayDayStart,
    todayStatus,
    refreshTodayCards,
    seasonalSettings,
    updateSeasonalSettings
  } from '@/modules/seasonal/index.js'
  import {
    grabStatus,
    grabMeta,
    backlogPause,
    resumeBacklogDownloads,
    checkMissingNow,
    DOWNLOADS_PER_CHECK,
    refreshGrabQueue
  } from '@/modules/seasonal/grab/client.js'
  import { loadedTorrent, stagingTorrents, seedingTorrents, completedTorrents } from '@/modules/torrent.js'
  import { waitingShows } from '@/modules/seasonal/grab/waitingForRelease.js'
  import { backlogNoticeWords } from '@/modules/seasonal/grab/behindBacklog.js'
  import { downloadMissing } from '@/routes/home/missingDownloads.js'
  import { buildGrabWorkQueue } from '@/modules/seasonal/grab/workQueue.js'
  import { chooseDownloadTarget } from '@/modules/remoteServer/downloadTarget.js'
  import { toast } from 'svelte-sonner'
  import { sortCatchUpCards } from '@/modules/seasonal/grab/sortCatchUp.js'
  import { libraryRequest, mapCatchUpSortToLibrary, filesByMedia, torrentInfoForAllMedia, libraryDiskMap } from '@/modules/library/index.js'
  import { offlineEpisodes } from '@/modules/remoteServer/offlineCache.js'
  import { remoteHandoffState, remoteServerLabel, remoteServerState, remoteLibraryEpisodes, sendDownloadToRemote } from '@/modules/remoteServer/client.js'
  import { buildRemoteDownloadPayload, findRemoteEpisodes } from '@/modules/remoteServer/protocol.js'
  import { dismissedHandoffAt } from '@/modules/remoteServer/tvCast.js'
  import { isHandoffActive, buildHandoffCard, mergeHandoffIntoCatchUp } from '@/modules/remoteServer/handoffCard.js'
  import { mediaCache } from '@/modules/cache.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'

  /** True when the parent passes a `releases` slot (New episodes Sub/Dub) to participate in adaptive row ordering. */
  export let hasReleases = false

  let refreshing = false
  let checking = false
  let backlogNoteOpen = false
  /** @type {HTMLElement | null} */
  let backlogSlotEl = null
  /** The day-previous button (focus fallback when an action chip removes itself). */
  let prevDayButton
  /** The "Download missing episodes" button, for focus handoff when the off-button turns on and removes itself. */
  let missingButton
  async function turnAutoGrabOn (e) {
    if (!KEEPS_DOWNLOAD_RECORDS || autoOn) return
    let keyVisible = false
    try { keyVisible = !!e?.currentTarget?.matches?.(':focus-visible') } catch {}
    const moveFocus = e?.type === 'keydown' || e?.detail === 0 || keyVisible
    updateSeasonalSettings({ autoGrab: true, autoGrabOffered: true })
    toast.message('Automatic downloads on')
    if (moveFocus) {
      await tick()
      ;(missingButton || prevDayButton)?.focus()
    }
  }
  /** The Continue Watching row, for its scroll buttons. */
  let catchUpRow
  // Signed out these sections show what airs and what is popular now (owner 2026-11-10: the first screen works with no account).
  $: signedIn = $hasListRows

  // The sign-in line can be put away for good; signing in stays in More, the Library and Settings.
  const DISMISS_SIGN_IN_KEY = 'shiro:dismissHomeSignIn'
  let signInDismissed = (() => {
    try { return localStorage.getItem(DISMISS_SIGN_IN_KEY) === '1' } catch { return false }
  })()
  async function dismissSignIn () {
    signInDismissed = true
    try { localStorage.setItem(DISMISS_SIGN_IN_KEY, '1') } catch {}
    if (SUPPORTS.isTV) {
      await tick()
      prevDayButton?.focus?.()
    }
  }

  let handoffNowTick = Date.now()
  let localListTick = 0
  let fetchedHandoffMediaId = 0

  onMount(() => {
    refreshMissedCards()
    refreshTodayCards({ force: true, dayAnchor: Date.now() })
    const stopKeeping = keepSeasonalHomeCurrent()
    const unsubLocal = localList.onChange?.(() => { localListTick++ })
    const handoffTimer = setInterval(() => { handoffNowTick = Date.now() }, 60_000)
    handoffTimer.unref?.()
    // Back online: what was asked for while offline is asked for again (Home's own rows do the same in sections.js).
    let wasOffline = /offline/i.test(status.value)
    const stopStatus = status.subscribe((value) => {
      const offline = /offline/i.test(value)
      if (wasOffline && !offline) refresh()
      wasOffline = offline
    })
    return () => { clearInterval(handoffTimer); unsubLocal?.(); stopKeeping?.(); stopStatus() }
  })

  // Busy buttons stay enabled and ignore presses: a disabled button drops the remote's focus (TV audit 2026-11-10).
  async function refresh () {
    if (refreshBusy) return
    refreshing = true
    initialDiskOrderToken++
    try {
      await Promise.all([
        refreshMissedCards({ force: true }),
        refreshTodayCards({ force: true })
      ])
    } finally {
      refreshing = false
    }
  }

  /**
   * "Download missing episodes": every show on the list with an episode waiting (client.js `checkMissingNow`), and what came of
   * it is said (missingCheckWords.js). A phone with a paired PC is asked where they should go (missingDownloads.js).
   * @param {MouseEvent} [_e]
   */
  async function runGrabCheck (_e) {
    if (grabBusy || SUPPORTS.isTV) return
    checking = true
    try {
      const pc = remoteServerLabel.value || 'your PC'
      const said = await downloadMissing({
        choose: () => chooseDownloadTarget({ title: 'Download missing episodes', message: `Save them on your phone or send them to ${pc}?` }),
        here: checkMissingNow,
        waiting: () => buildGrabWorkQueue({ taken: (id, episode) => findRemoteEpisodes(remoteLibraryEpisodes.value, id, episode).length > 0 }),
        send: ({ media, displayTitle, nextEpisode }) => sendDownloadToRemote(buildRemoteDownloadPayload({ media, title: displayTitle, episode: nextEpisode }), { quiet: true }),
        connected: () => remoteServerState.value?.status === 'connected',
        pc,
        limit: DOWNLOADS_PER_CHECK
      })
      await refreshGrabQueue()
      if (said) toast[said.kind]('Missing episodes', { description: said.text })
    } finally {
      checking = false
    }
  }

  function handleResumeBacklog () {
    backlogNoteOpen = false
    resumeBacklogDownloads()
  }

  function closeBacklogOutside (event) {
    if (backlogNoteOpen && backlogSlotEl && !backlogSlotEl.contains(event.target)) {
      backlogNoteOpen = false
    }
  }

  /** Navigate to Schedule with the requested day offset from today pre-selected (-1 yesterday, 0 today, +1 tomorrow). */
  function openDayInSchedule (deltaDays) {
    const base = new Date($todayDayStart || Date.now())
    base.setHours(0, 0, 0, 0)
    base.setDate(base.getDate() + deltaDays)
    openScheduleForDay(base)
  }

  let lastChineseAnime = $settings.chineseAnime
  $: if (!signedIn && $settings.chineseAnime !== lastChineseAnime) {
    lastChineseAnime = $settings.chineseAnime
    refresh()
  }

  $: activeHandoff = isHandoffActive($remoteHandoffState, {
    dismissedAt: $dismissedHandoffAt,
    now: handoffNowTick
  }) && !isHiddenByAdult($mediaCache[Number($remoteHandoffState?.mediaId)], $settings.adult) ? $remoteHandoffState : null

  $: handoffMediaId = Number(activeHandoff?.mediaId) || 0
  $: handoffCachedMedia = handoffMediaId ? ($mediaCache[handoffMediaId] || null) : null
  $: handoffExistingCard = handoffMediaId
    ? (($catchUpCards || []).find((c) => Number(c?.media?.id) === handoffMediaId)
      || ($todayCards || []).find((c) => Number(c?.media?.id) === handoffMediaId)
      || ($airingCards || []).find((c) => Number(c?.media?.id) === handoffMediaId)
      || null)
    : null
  $: if (handoffMediaId && !handoffCachedMedia && !handoffExistingCard?.media?.coverImage?.extraLarge && fetchedHandoffMediaId !== handoffMediaId) {
    fetchedHandoffMediaId = handoffMediaId
    anilistClient.searchIDSingle({ id: handoffMediaId }).catch(() => {})
  }
  $: handoffCard = activeHandoff ? buildHandoffCard(activeHandoff, handoffExistingCard, handoffCachedMedia) : null

  $: empty = !$airingCards.length && !$catchUpCards.length && !$todayCards.length && !handoffCard
  $: listLoadError = $missedStatus === 'error' || $todayStatus === 'error'
  $: timelineHasScheduleCredit = (() => {
    const credited = $scheduleCredited
    if (!credited) return false
    const inTimeline = [
      ...visibleTodayCards,
      ...upcomingAiringCards,
      ...(rowPlan?.combineMode !== 'none' ? ($catchUpCards || []) : [])
    ]
    return inTimeline.some((c) => c?.media?.id && !!credited[c.media.id])
  })()
  $: missedLoaded = $missedStatus === 'ready' || $missedStatus === 'error'
  $: todayLoaded = ($todayStatus === 'ready' || $todayStatus === 'error') && missedLoaded
  $: seasonalLoaded = todayLoaded
  const localProgressById = (id) => localList.get(id)?.progress
  $: visibleTodayCards = (localListTick, filterVisibleTodayCards($todayCards, {
    mediaById: $mediaCache,
    localProgressById
  }))
  $: todayIdSet = new Set(visibleTodayCards.map((c) => c?.media?.id).filter(Boolean))
  $: upcomingAiringCards = (localListTick, filterUpcomingAiringCards($airingCards, {
    todayIdSet,
    nowMs: handoffNowTick,
    mediaById: $mediaCache,
    localProgressById
  }))
  $: upcomingCount = upcomingAiringCards.length

  $: rowPlan = computeHomeRowPlan({
    signedIn,
    airingCount: $airingCards.length,
    todayCount: visibleTodayCards.length,
    upcomingCount,
    catchUpCount: displayCatchUp.length,
    loaded: seasonalLoaded,
    todayLoaded,
    catchUpLoaded: missedLoaded,
    hasReleases
  })
  $: sectionOrder = rowPlan.order

  $: dayLabel = formatDayLabel($todayDayStart)
  $: isToday = startOfDayMs($todayDayStart) === startOfDayMs(Date.now())
  $: autoOn = !!$seasonalSettings?.autoGrab
  $: backlogWords = $backlogPause?.paused ? backlogNoticeWords($backlogPause) : null
  $: backlogSkippedCount = Math.max(0, Math.floor(Number($backlogPause?.missingCount) || 0))
  $: backlogShowCount = Math.max(0, Math.floor(Number($backlogPause?.showCount) || 0))
  $: if (!backlogWords) backlogNoteOpen = false
  $: grabBusy = checking || $grabStatus === 'running'
  $: refreshBusy = refreshing || $missedStatus === 'loading' || $todayStatus === 'loading'

  const CATCHUP_SORT_OPTIONS = [
    { value: 'recent', label: 'Latest update' },
    { value: 'behind', label: 'Most behind' },
    { value: 'title', label: 'Title' },
    { value: 'watched', label: 'Episodes watched' }
  ]

  $: catchUpSort = $seasonalSettings?.catchUpSort || 'recent'
  $: catchUpSortValue = catchUpSort === 'ready' ? 'recent' : catchUpSort
  $: offlineMediaIds = (() => {
    const ids = new Set()
    for (const item of Object.values($offlineEpisodes || {})) {
      const id = Number(item?.anilistId)
      if (Number.isFinite(id) && id > 0) ids.add(id)
    }
    return ids
  })()
  // Re-sort once when the initial Library disk scan or torrent list populates on cold start, then keep posters steady under the pointer.
  let initialDiskOrderToken = 0
  let initialTorrentOrderToken = 0
  $: if (initialDiskOrderToken === 0 && Object.keys($libraryDiskMap || {}).length > 0) {
    initialDiskOrderToken = 1
  }
  $: if (initialTorrentOrderToken === 0 && (($loadedTorrent?.infoHash ? 1 : 0) + ($stagingTorrents?.length || 0) + ($seedingTorrents?.length || 0) + ($completedTorrents?.length || 0)) > 0) {
    initialTorrentOrderToken = 1
  }
  $: sortedCatchUp = orderCatchUp($catchUpCards, catchUpSort, initialDiskOrderToken + initialTorrentOrderToken, offlineMediaIds)
  $: displayCatchUp = mergeHandoffIntoCatchUp(sortedCatchUp, handoffCard)

  function buildDownloadedMediaIds (offlineIds) {
    /** @type {Set<number>} */
    const ids = new Set(offlineIds || [])
    for (const [id, list] of filesByMedia()) {
      if (list?.length) ids.add(Number(id))
    }
    for (const [id, info] of torrentInfoForAllMedia()) {
      if (info?.episodes?.length) ids.add(Number(id))
    }
    return ids
  }

  function orderCatchUp (cards, mode, _diskToken, offlineIds) {
    return sortCatchUpCards(cards || [], {
      mode,
      pinDownloaded: !SUPPORTS.isTV,
      downloadedMediaIds: buildDownloadedMediaIds(offlineIds)
    })
  }

  function openContinueWatching () {
    const mapped = mapCatchUpSortToLibrary(catchUpSort)
    const hasBehind = ($catchUpCards || []).length > 0
    libraryRequest.value = hasBehind
      ? { status: 'CURRENT', sort: mapped.key, asc: mapped.asc, behindOnly: true, finishedOnly: true }
      : { status: 'CURRENT', sort: mapped.key, asc: mapped.asc }
    page.navigateTo(page.TORRENT_MANAGER)
  }

  function startOfDayMs (d) {
    const x = new Date(d)
    x.setHours(0, 0, 0, 0)
    return x.getTime()
  }

  function formatDayLabel (d) {
    if (!d) return 'Today'
    return humanDay(new Date(d), { capital: true })
  }
</script>

<svelte:window on:pointerdown={closeBacklogOutside} on:keydown={(e) => { if (e.key === 'Escape' && backlogNoteOpen) { e.preventDefault(); e.stopPropagation(); backlogNoteOpen = false } }} />

<!-- Adaptive top sections under the hero banner: Today, Continue Watching, and slotted New episodes reorder cleanly for seasonal vs non-airing viewers. -->
<div class="seasonal-sections pt-20">
  {#if signedIn && listLoadError && empty}
    <div class="px-20">
      <div class="list-error py-20 text-center px-10">
        <div class="font-weight-semi-bold font-size-18 text-danger mb-5">Couldn’t load your anime list</div>
        <div class="text-muted font-size-14 mb-15">Your connection, AniList or MyAnimeList may be having trouble. Try again in a moment.</div>
        <button
          type="button"
          class="ui-btn ui-btn-quiet ui-btn-sm"
          use:click={refresh}
          aria-disabled={refreshBusy}
        >
          Try again
        </button>
      </div>
    </div>
    {#if hasReleases}
      <div class="releases-slot-wrap">
        <slot name="releases" />
      </div>
    {/if}
  {:else}
    {#if !signedIn && !signInDismissed}
      <div class="px-20 phone-signin-wrap">
        <div class="quiet-line phone-signin-row d-flex align-items-center flex-wrap mb-20">
          <span class="signin-text">Add shows to your list or sign in to track them here.</span>
          <button type="button" class="ui-btn ui-btn-quiet ui-btn-sm phone-signin-cta" use:click={() => modal.open(modal.PROFILE)}>Sign in</button>
          <button type="button" class="ui-btn ui-btn-ghost ui-btn-icon signin-dismiss" aria-label="Dismiss" title="Dismiss" use:click={dismissSignIn}><X size="1.6rem" strokeWidth="2.5" /></button>
        </div>
      </div>
    {/if}

    {#if !signedIn && handoffCard}
      <div class="px-20">
        <section class="mb-30">
          <div class="d-flex align-items-center justify-content-between mb-10 flex-wrap catchup-head">
            <h3 class="m-0 font-weight-bold font-size-22 text-white">Continue Watching</h3>
          </div>
          <MissedPosterGrid cards={[handoffCard]} row continueWatching />
        </section>
      </div>
    {/if}

    {#each sectionOrder as key, idx (key)}
      {#if key === 'today' || (key === 'catchUp' && signedIn && rowPlan.combineMode === 'catchUp-with-airing')}
        <div class="px-20">
          <TodayTimelineRow
            todayCards={$todayCards}
            airingCards={$airingCards}
            catchUpCards={rowPlan.combineMode !== 'none' ? displayCatchUp : []}
            combineMode={rowPlan.combineMode}
            {dayLabel}
            {isToday}
            todayLoading={$todayStatus === 'loading'}
            airingLoading={$missedStatus === 'loading'}
            {signedIn}
            bind:prevDayButton
            onPrevDay={() => openDayInSchedule(-1)}
            onTodayClick={() => openDayInSchedule(0)}
            onNextDay={() => openDayInSchedule(1)}
            onContinueWatchingClick={openContinueWatching}
          >
            <svelte:fragment slot="actions">
              {#if signedIn && KEEPS_DOWNLOAD_RECORDS}
                {#if !autoOn}
                  <button
                    type="button"
                    class="toolbar-state toolbar-state-btn"
                    use:click={turnAutoGrabOn}
                    use:hoverTip={'Turn on automatic downloads'}
                  >
                    <span class="state-dot state-dot-off" aria-hidden="true" />
                    <span>Auto-download off</span>
                  </button>
                {:else if backlogWords}
                  <div class="backlog-slot" bind:this={backlogSlotEl}>
                    <button
                      type="button"
                      class="backlog-dot-btn"
                      aria-expanded={backlogNoteOpen}
                      title={backlogNoteOpen ? undefined : `${backlogWords.title}: ${backlogWords.message}`}
                      use:click={() => { backlogNoteOpen = !backlogNoteOpen }}
                    >
                      <span class="backlog-dot" aria-hidden="true" />
                      <span>Latest only</span>
                      {#if backlogSkippedCount > 0}
                        <span class="backlog-muted">{backlogSkippedCount} skipped</span>
                      {/if}
                      <ChevronDown size="1.4rem" class={backlogNoteOpen ? 'backlog-chev open' : 'backlog-chev'} />
                    </button>
                    {#if backlogNoteOpen}
                      <div class="backlog-popover" role="dialog" data-popover aria-label={backlogWords.title} in:popoverPop={{ duration: 150 }} out:popoverPop={{ duration: 110, out: true }}>
                        <h4>{backlogWords.title}</h4>
                        <p>
                          {#if backlogSkippedCount > 0}
                            <b>{backlogSkippedCount} older episode{backlogSkippedCount === 1 ? '' : 's'}</b>{#if backlogShowCount > 1} across {backlogShowCount} shows{/if} were left for manual download.
                          {:else}
                            {backlogWords.message}
                          {/if}
                        </p>
                        <button type="button" class="ui-btn ui-btn-primary ui-btn-sm backlog-solid-btn" use:click={handleResumeBacklog}>
                          <Download size="1.4rem" />
                          <span>{backlogWords.resumeLabel}</span>
                        </button>
                      </div>
                    {/if}
                  </div>
                {:else if $grabMeta.quiet}
                  <span class="toolbar-state">
                    <span>Quiet hours</span>
                  </span>
                {:else if grabBusy}
                  <span class="toolbar-state active">
                    <Spinner size="1.2rem" />
                    <span>Searching…</span>
                  </span>
                {:else}
                  <button
                    type="button"
                    class="toolbar-state toolbar-state-btn active"
                    use:click={runGrabCheck}
                    use:hoverTip={'Automatic downloads are active. Click to check for new episodes now.'}
                  >
                    <span class="state-dot state-dot-active" aria-hidden="true" />
                    <span>Auto-download on{#if $waitingShows.length > 0} · {$waitingShows.length} waiting{/if}</span>
                  </button>
                {/if}
              {/if}
              <!-- A TV keeps nothing it plays, so it offers no local downloads (R528); PC and Android Phone both allow manual catch-up. -->
              {#if signedIn && !SUPPORTS.isTV}
                <button
                  type="button"
                  class="ui-btn ui-btn-ghost ui-btn-sm text-muted"
                  bind:this={missingButton}
                  on:click={runGrabCheck}
                  aria-disabled={grabBusy}
                >
                  {#if grabBusy}
                    <Spinner size="1.5rem" />
                  {:else}
                    <Download size="1.5rem" />
                  {/if}
                  <span class="font-size-12">Download missing episodes</span>
                </button>
              {/if}
              <button
                type="button"
                class="ui-btn ui-btn-ghost ui-btn-icon text-muted"
                use:click={refresh}
                aria-disabled={refreshBusy}
                title="Refresh"
              >
                {#if refreshBusy}
                  <Spinner size="1.8rem" />
                {:else}
                  <RefreshCw size="1.8rem" />
                {/if}
              </button>
            </svelte:fragment>
          </TodayTimelineRow>

          {#if timelineHasScheduleCredit}
            <!-- AnimeSchedule.net's API terms ask for a visible credit where its data shows (some delay banners above). -->
            <div class="text-muted font-size-12 mb-20 schedule-credit">
              Some delay dates from {#if SUPPORTS.isTV}<span>AnimeSchedule.net</span>{:else}<button type="button" class="ui-btn ui-btn-ghost ui-btn-sm text-muted align-baseline" style="--ui-btn-height: auto; --ui-btn-px: 0.3rem; --ui-btn-font-size: 1.2rem;" on:click={() => COMMON.openURI('https://animeschedule.net')}>AnimeSchedule.net</button>{/if}
            </div>
          {/if}
        </div>
      {:else if key === 'catchUp' && signedIn && (displayCatchUp.length || !missedLoaded)}
        <div class="px-20">
          <section class="mb-30">
            <div class="d-flex align-items-center justify-content-between mb-10 flex-wrap catchup-head">
              <div class="d-flex align-items-baseline">
                <button type="button" class="ui-btn ui-btn-ghost catchup-title-btn text-white" use:click={openContinueWatching}>Continue Watching</button>
              </div>
              {#if displayCatchUp.length}
                <div class="d-flex align-items-center catchup-controls">
                  <SelectMenu
                    variant="control"
                    class="control bg-dark-light catchup-sort-select"
                    label="Sort Continue Watching"
                    options={CATCHUP_SORT_OPTIONS}
                    value={catchUpSortValue}
                    on:change={(e) => updateSeasonalSettings({ catchUpSort: e.detail })}
                  />
                  <button
                    type="button"
                    class="ui-btn ui-btn-quiet ui-btn-sm more-btn"
                    use:click={openContinueWatching}
                  >
                    <span>More</span>
                  </button>
                  {#if !SUPPORTS.isAndroid && !$phoneLayout}
                    <button type="button" tabindex="-1" aria-hidden="true" class="ui-btn ui-btn-ghost ui-btn-icon text-muted catchup-arrow" on:click={() => catchUpRow?.scroll('left')} title="Scroll left"><ChevronLeft size="2rem" /></button>
                    <button type="button" tabindex="-1" aria-hidden="true" class="ui-btn ui-btn-ghost ui-btn-icon text-muted catchup-arrow" on:click={() => catchUpRow?.scroll('right')} title="Scroll right"><ChevronRight size="2rem" /></button>
                  {/if}
                </div>
              {/if}
            </div>
            {#if displayCatchUp.length}
              <MissedPosterGrid cards={displayCatchUp} row continueWatching bind:this={catchUpRow} />
            {:else}
              <div class="position-relative" aria-busy="true">
                <div class="sk-catchup-row tv-carousel-row d-flex flex-row justify-content-start pl-15 pl-sm-10 pl-md-0">
                  {#each Array.from({ length: 8 }) as _, i (i)}
                    <SmallCardSk airingLine />
                  {/each}
                </div>
              </div>
            {/if}
          </section>
        </div>
      {:else if key === 'releases' && hasReleases}
        <div class="releases-slot-wrap" class:mb-20={idx < sectionOrder.length - 1}>
          <slot name="releases" />
        </div>
      {/if}
    {/each}
  {/if}
</div>

<style>
  .catchup-head {
    gap: 0.65rem;
  }
  .sk-catchup-row {
    margin: 0 -0.5rem;
    overflow-x: hidden;
  }
  .sk-catchup-row > :global(*) {
    flex-shrink: 0;
  }
  .sk-catchup-row :global(.item.small-card) {
    width: 19rem !important;
  }
  :global(:root.phone) .sk-catchup-row {
    margin: 0 -14px;
    padding-left: 9px !important;
    padding-right: 14px !important;
  }
  :global(:root.phone) .sk-catchup-row :global(.item.small-card) {
    width: 132px !important;
  }
  .catchup-title-btn {
    text-decoration: none;
  }
  .catchup-controls {
    gap: 0.5rem;
  }
  .catchup-controls :global(.menu-main.catchup-sort-select) {
    width: auto;
    min-width: 0;
    height: 2.6rem;
    padding: 0 0.85rem;
    font-size: 1.25rem;
    font-weight: 600;
    background-color: var(--surface-subtle);
  }
  :global(:root.tv) .catchup-controls :global(.menu-main.catchup-sort-select) {
    height: 3.4rem;
    padding: 0 1.15rem;
    font-size: 1.35rem;
  }
  :global(:root.tv) .more-btn {
    --ui-btn-height: 3.4rem;
    --ui-btn-px: 1.15rem;
    --ui-btn-font-size: 1.35rem;
  }
  :global(:root.phone) .catchup-controls :global(.menu-main.catchup-sort-select) {
    position: relative;
    height: 28px;
    padding: 0 10px;
    font-size: 12px;
  }
  :global(:root.phone) .catchup-controls :global(.menu-main.catchup-sort-select::after) {
    content: '';
    position: absolute;
    top: -5px;
    right: -4px;
    bottom: -5px;
    left: -4px;
  }
  .more-btn {
    --ui-btn-height: 2.6rem;
    --ui-btn-px: 0.9rem;
    --ui-btn-font-size: 1.25rem;
    --ui-btn-font-weight: 600;
    --ui-btn-radius: var(--base-border-radius, 0.4rem);
    text-decoration: none;
  }
  .quiet-line {
    gap: 0.5rem 1rem;
    padding: 0.8rem 1.2rem;
    border-radius: 0.6rem;
    background: hsla(var(--white-color-hsl), 0.05);
    font-size: 1.4rem;
  }
  .signin-dismiss {
    --ui-btn-height: 2.8rem;
    margin-left: auto;
    flex-shrink: 0;
  }
  /* Sign in: a button a finger can hit on a phone (it was 22 pixels tall). */
  @media (pointer: coarse) {
    .quiet-line .ui-btn {
      /* A touch button's full height: 3.6rem came to only 31 pixels at a phone's text size (review of 3 Dec). */
      --ui-btn-height: max(3.6rem, var(--button-height, 3.6rem));
      --ui-btn-px: 1.4rem;
      /* The line's own text size: "Sign in" was 10.4 pixels on a phone (review of 4 Dec). */
      --ui-btn-font-size: inherit;
    }
  }
  /* "Sign in" at the line's own text size from the sofa: it was 11.5 pixels on a TV (review of 4 Dec). */
  :global(:root.tv) .quiet-line .ui-btn {
    --ui-btn-font-size: inherit;
  }
  @media (hover: none) and (pointer: none) {
    .quiet-line .ui-btn {
      --ui-btn-font-size: inherit;
    }
  }
  /* Unified rounded-rectangle toolbar status control (matches Backlog Guard & Shiro chrome, no 999px pills). */
  .toolbar-state {
    height: 2.8rem;
    padding: 0 0.9rem;
    margin-right: 0.4rem;
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.06);
    color: var(--dm-muted-text-color);
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .toolbar-state-btn {
    border: 0;
    font-family: inherit;
    cursor: pointer;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .toolbar-state-btn:hover {
    background: hsla(var(--white-color-hsl), 0.12);
    color: hsl(var(--white-color-hsl));
  }
  .toolbar-state-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .toolbar-state.active {
    color: hsl(var(--white-color-hsl));
  }
  .state-dot {
    flex: none;
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
  }
  .state-dot-off {
    border: 0.15rem solid hsla(var(--white-color-hsl), 0.36);
  }
  .toolbar-state-btn:hover .state-dot-off {
    border-color: hsla(var(--white-color-hsl), 0.65);
  }
  .state-dot-active {
    background: var(--current-color);
  }

  /* Backlog guard (Option 3: calm status dot in Shiro's dark chrome + anchored note popover) */
  .backlog-slot {
    position: relative;
    display: flex;
    align-items: center;
    margin-right: 0.4rem;
  }
  .backlog-dot-btn {
    height: 2.8rem;
    padding: 0 0.65rem 0 0.9rem;
    display: inline-flex;
    align-items: center;
    gap: 0.7rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.06);
    color: hsl(var(--white-color-hsl));
    font-size: 1.2rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    cursor: pointer;
    transform: none !important;
    transition: background 0.15s ease, color 0.15s ease;
  }
  .backlog-dot-btn:hover,
  .backlog-dot-btn[aria-expanded='true'] {
    background: hsla(var(--white-color-hsl), 0.12);
  }
  .backlog-dot-btn:focus:not(:focus-visible) {
    outline: none;
    box-shadow: none;
  }
  .backlog-dot {
    flex: none;
    width: 0.8rem;
    height: 0.8rem;
    border-radius: 50%;
    background: var(--warning-color);
  }
  .backlog-muted {
    color: var(--dm-muted-text-color);
    font-variant-numeric: tabular-nums;
  }
  .backlog-slot :global(.backlog-chev) {
    color: var(--dm-muted-text-color);
    transition: transform 0.15s ease;
  }
  .backlog-slot :global(.backlog-chev.open) {
    transform: rotate(180deg);
  }
  .backlog-popover {
    position: absolute;
    top: calc(100% + 0.8rem);
    right: 0;
    z-index: 30;
    width: 27.6rem;
    max-width: calc(100vw - 2.8rem);
    padding: 1.2rem 1.2rem 1.2rem 1.3rem;
    border-radius: 0.75rem;
    background: var(--dark-color-light);
    border: 0.1rem solid hsla(var(--white-color-hsl), 0.12);
    box-shadow: 0 1.2rem 3.4rem hsla(var(--black-color-hsl), 0.58);
    white-space: normal;
  }
  .backlog-popover h4 {
    margin: 0;
    font-size: 1.35rem;
    font-weight: 700;
    line-height: 1.25;
    color: hsl(var(--white-color-hsl));
  }
  .backlog-popover p {
    margin: 0.5rem 0 1.2rem;
    font-size: 1.2rem;
    line-height: 1.45;
    color: var(--dm-muted-text-color);
  }
  .backlog-popover p b {
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .backlog-solid-btn {
    --ui-btn-height: 2.8rem;
    --ui-btn-px: 1.2rem;
    --ui-btn-font-size: 1.2rem;
    --ui-btn-font-weight: 600;
    --ui-btn-gap: 0.6rem;
  }
  .catchup-title-btn {
    --ui-btn-height: auto;
    --ui-btn-px: 0;
    --ui-btn-font-size: 2.2rem;
    --ui-btn-font-weight: 700;
    line-height: 1.2;
  }
  :global(:root.tv) .catchup-title-btn {
    --ui-btn-px: 0.9rem;
    padding-top: 0.3rem;
    padding-bottom: 0.3rem;
    margin: -0.3rem -0.9rem;
  }

  /* Android Phone Sign-In row & section gutter polish (:root.phone only) — compact PC aesthetic, no wasted top gap. */
  :global(:root.phone) .seasonal-sections {
    padding-top: 8px !important;
  }
  :global(:root.phone) .releases-slot-wrap.mb-20 {
    margin-bottom: 10px !important;
  }
  :global(:root.phone) .seasonal-sections > .px-20 {
    padding-left: var(--phone-gutter, 14px) !important;
    padding-right: var(--phone-gutter, 14px) !important;
  }
  :global(:root.phone) .catchup-title-btn {
    --ui-btn-font-size: 16px;
    line-height: 22px;
  }
  :global(:root.phone) .catchup-arrow {
    display: none !important;
  }
  :global(:root.phone) .more-btn {
    position: relative;
    --ui-btn-height: 28px;
    --ui-btn-px: 10px;
    --ui-btn-font-size: 12px;
    --ui-btn-radius: var(--base-border-radius, 0.4rem);
  }
  :global(:root.phone) .more-btn::after {
    content: '';
    position: absolute;
    top: -5px;
    right: -4px;
    bottom: -5px;
    left: -4px;
  }
  :global(:root.phone) .phone-signin-wrap {
    padding-left: var(--phone-gutter, 14px) !important;
    padding-right: var(--phone-gutter, 14px) !important;
  }
  :global(:root.phone) .phone-signin-row {
    flex-wrap: nowrap !important;
    min-height: 44px;
    padding: 6px 6px 6px 12px;
    margin-bottom: 12px !important;
    border: 0 !important;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
    gap: 8px;
    font-size: 12.5px;
  }
  :global(:root.phone) .signin-text {
    flex: 1 1 auto;
    min-width: 0;
    color: hsla(var(--white-color-hsl), 0.8);
  }
  :global(:root.phone) .phone-signin-cta {
    --ui-btn-height: 36px;
    --ui-btn-px: 12px;
    --ui-btn-font-size: 12.5px;
    --ui-btn-font-weight: 600;
    flex-shrink: 0;
  }
  :global(:root.phone) .signin-dismiss {
    --ui-btn-height: var(--phone-touch-min, 36px);
    margin-left: 0;
  }
  :global(:root.phone) .signin-dismiss :global(svg) {
    width: 15px;
    height: 15px;
  }
</style>
