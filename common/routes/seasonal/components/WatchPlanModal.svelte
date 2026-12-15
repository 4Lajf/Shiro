<script>
  // The schedule editor of "My calendar": one window for the whole app (mounted once in App.svelte), opened from a show's menu
  // ("Add to calendar…", "Edit schedule…"), from the Schedule's Add button and from a session's menu (move one session, add an
  // extra one). Nothing is saved until Save; Escape, Back and Cancel close it unchanged.
  import { onDestroy, tick } from 'svelte'
  import { X, ChevronDown, Minus, Plus, CalendarDays } from 'lucide-svelte'
  import { registerBackOverlay } from '@/modules/navigation.js'
  import { escapePopover, closedPopover } from '@/modules/lib/popover.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import Helper from '@/modules/providers/helper.js'
  import { mediaCache } from '@/modules/cache.js'
  import { localList } from '@/modules/localList/index.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { scrimFade, modalPop, smoothSlide } from '@/modules/motion.js'
  import { dialogPortal as portal } from '@/modules/lib/dialogActions.js'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import CalendarPicker from '@/components/CalendarPicker.svelte'
  import TimePicker from '@/components/TimePicker.svelte'
  import {
    MAX_NOTE_LENGTH,
    getKnownNoteLabels,
    parseAnimeNote,
    composeAnimeNote,
    normalizeNoteKey,
    liveNoteOf,
    localNoteIds
  } from '@/modules/animeNotes.js'
  import { watchPlanEditorState, watchCalendarVersion, visiblePlansByMedia, closeWatchPlanEditor } from '@/modules/seasonal/watchCalendarStore.js'
  import {
    activeOwner,
    addExtraSession,
    ensureLocalListInMediaCache,
    getWatchPlan,
    getZeroOffsetForMedia,
    liveListEntryOf,
    moveSession,
    rebindLocalPlan,
    removeWatchPlan,
    resolveCalendarMedia,
    saveWatchPlan,
    syncFreshEntryForNoteSave,
    allPlans
  } from '@/modules/seasonal/watchCalendar.js'
  import {
    MAX_EPISODES_PER_SESSION,
    addDaysToKey,
    canRebindLocalPlan,
    episodeAirsAtMs,
    isDateKey,
    isOccupiedDate,
    isSingleSitting,
    isTimeString,
    isoWeekday,
    listPlanSlots,
    localDateKey,
    parseLocalDateKey
  } from '@/modules/seasonal/watchCalendarCore.js'

  const WEEKDAYS = [
    { n: 1, short: 'Mon', long: 'Monday' },
    { n: 2, short: 'Tue', long: 'Tuesday' },
    { n: 3, short: 'Wed', long: 'Wednesday' },
    { n: 4, short: 'Thu', long: 'Thursday' },
    { n: 5, short: 'Fri', long: 'Friday' },
    { n: 6, short: 'Sat', long: 'Saturday' },
    { n: 7, short: 'Sun', long: 'Sunday' }
  ]
  const DEFAULT_TIME = '20:00'
  const QUICK_PICKS = 8
  const SUGGESTIONS_SHOWN = 6

  let openedAt = 0
  /** @type {'add' | 'edit' | 'move' | 'add-extra'} */
  let mode = 'add'
  /** @type {any} */
  let plan = null
  /** @type {any} */
  let media = null
  let exKey = ''
  let fromExKey = ''
  let defaultDate = ''

  // The form.
  /** @type {'weekly' | 'once'} */
  let kind = 'weekly'
  /** @type {number[]} */
  let weekdays = []
  let date = ''
  let time = DEFAULT_TIME
  let anytime = true
  let anyEpisodes = true
  let perSession = 1
  /** @type {'list' | 'plan'} */
  let progressMode = 'list'
  let progressTouched = false
  /** The next episode as shown (Episode 0 shows count from 0). */
  let nextShown = 1
  let nextTouched = false
  let label = ''
  let details = ''
  let detailsOpen = false
  let originalNote = ''
  let saving = false
  /** @type {Array<{ label: string, key: string, hue: { hex: string } }>} */
  let known = []

  // The show picker (adding, with no show yet).
  let query = ''
  /** @type {any[]} */
  let quickPicks = []
  /** @type {any[]} */
  let results = []
  let searching = false
  let searchTimer = null
  let searchSeq = 0

  /** @type {HTMLElement | null} */
  let dialogEl = null

  $: state = $watchPlanEditorState
  $: open = !!state
  $: if (state && state.openedAt !== openedAt) start(state)
  $: if (!open && openedAt) openedAt = 0

  /** @param {any} s */
  function start (s) {
    openedAt = s.openedAt
    saving = false
    query = ''
    results = []
    exKey = s.exKey || ''
    fromExKey = s.fromExKey || s.exKey || ''
    defaultDate = isDateKey(s.defaultDate) ? s.defaultDate : localDateKey(Date.now())
    plan = s.planId ? getWatchPlan(s.planId) : null
    const wanted = s.mode === 'add-session' ? 'add-extra' : s.mode
    mode = plan && (wanted === 'move' || wanted === 'add-extra' || wanted === 'edit') ? wanted : (plan ? 'edit' : 'add')
    if (mode === 'move' && !exKey) mode = 'edit'
    const fromState = s.media || (s.mediaId ? mediaCache.value?.[s.mediaId] : null)
    media = plan ? (fromState && Number(fromState.id) === Number(plan.mediaId) ? fromState : resolveCalendarMedia(plan)) : (fromState || null)
    known = getKnownNoteLabels([], { limit: 40 })
    if (mode === 'move' || mode === 'add-extra') startSession(s)
    else fillForm()
    if (mode === 'add' && !media) loadQuickPicks()
  }

  /** The compact form: one session's day and time. @param {any} s */
  function startSession (s) {
    date = defaultDate
    const slotTime = s.slotTime !== undefined ? s.slotTime : plan?.time
    anytime = mode === 'move' ? slotTime == null : plan?.time == null
    time = isTimeString(mode === 'move' ? slotTime : plan?.time) ? (mode === 'move' ? slotTime : plan.time) : DEFAULT_TIME
    anyEpisodes = plan?.episodesPerSession === null
    perSession = Math.max(1, Number(plan?.episodesPerSession) || 1)
    if (mode === 'add-extra') {
      // A day after the session the menu was opened from that has none yet.
      for (let i = 1; i <= 14 && isOccupiedDate(plan, date); i++) date = addDaysToKey(defaultDate, i)
    }
  }

  /** The full form, from the schedule or from the show. */
  function fillForm () {
    progressTouched = false
    nextTouched = false
    const note = media ? parseAnimeNote(liveNoteOf(media)) : { label: '', details: '' }
    label = note.label
    details = note.details
    detailsOpen = !!note.details
    originalNote = composeAnimeNote(note.label, note.details)
    if (plan) {
      kind = plan.kind === 'once' ? 'once' : 'weekly'
      weekdays = kind === 'weekly' ? [...(plan.weekdays || [])] : [isoWeekday(parseLocalDateKey(defaultDate) || new Date())]
      date = kind === 'once' ? plan.date : defaultDate
      anytime = plan.time == null
      time = isTimeString(plan.time) ? plan.time : DEFAULT_TIME
      anyEpisodes = plan.episodesPerSession === null
      perSession = Math.max(1, Number(plan.episodesPerSession) || 1)
      progressMode = plan.progressMode === 'plan' ? 'plan' : 'list'
      progressTouched = true
      const listed = liveListEntryOf(plan.mediaId)
      nextShown = (plan.progressMode === 'plan' ? Number(plan.nextEpisode) || 1 : (Number(listed?.progress) || 0) + 1) - zeroOffsetOf(plan.mediaId)
      return
    }
    fillDefaultsForShow()
  }

  function zeroOffsetOf (id) {
    return getZeroOffsetForMedia(id) === 1 ? 1 : 0
  }

  /** A new schedule for the picked show: when it airs next, anytime, any episodes, its list's next episode. */
  function fillDefaultsForShow () {
    const single = media ? isSingleSitting(media, null) : false
    const listed = media ? liveListEntryOf(media.id) : null
    const next = (Number(listed?.progress) || 0) + 1
    const airsAt = media ? episodeAirsAtMs(media, next) : null
    const airsKey = airsAt != null && airsAt > Date.now() ? localDateKey(airsAt) : ''
    kind = single ? 'once' : 'weekly'
    date = airsKey || defaultDate
    weekdays = [isoWeekday(parseLocalDateKey(airsKey || defaultDate) || new Date())]
    anytime = true
    time = DEFAULT_TIME
    anyEpisodes = true
    perSession = 1
    nextShown = next - (media ? zeroOffsetOf(media.id) : 0)
    progressMode = defaultProgressMode()
  }

  /** Track separately when the list cannot carry this schedule: not on it, finished on it, or watched with people. */
  function defaultProgressMode () {
    if (!media) return 'list'
    const status = liveListEntryOf(media.id)?.status
    if (!status || status === 'COMPLETED') return 'plan'
    if (nextTouched) return 'plan'
    if (parseAnimeNote(label).people.length > 0) return 'plan'
    return 'list'
  }
  // Adding: the default follows the note and the next episode until the viewer picks one.
  $: if (open && mode === 'add' && media && !progressTouched) progressMode = (label, nextTouched, defaultProgressMode())

  // ---- Derived ------------------------------------------------------------------------------------------------------------

  $: title = media ? (anilistClient.title(media) || media.title?.userPreferred || 'This show') : ''
  $: compact = mode === 'move' || mode === 'add-extra'
  $: single = media ? isSingleSitting(media, plan) : false
  $: zeroOffset = media ? zeroOffsetOf(media.id) : 0
  $: minNext = zeroOffset ? 0 : 1
  $: canNote = !compact && !!media && Number(media.id) > 0 && !media.unlinked && Helper.keepsList()
  // Read again whenever the calendar redraws (the account's lists loading bump it), so Save wakes up once the account is known.
  $: owner = open ? ($watchCalendarVersion, activeOwner()) : null
  $: canRebind = open && mode === 'edit' && plan ? canRebindLocalPlan(plan, allPlans(), owner) : false
  $: labelKey = normalizeNoteKey(label)
  $: suggestions = known.filter((item) => item.key !== labelKey).slice(0, SUGGESTIONS_SHOWN)
  $: composedNote = composeAnimeNote(label, details)
  $: occupied = compact && plan && isDateKey(date)
    ? (mode === 'move' ? isOccupiedDate(plan, date, { excludeKey: exKey }) : isOccupiedDate(plan, date))
    : false
  // The session on the picked day (adding an extra one there is refused): "Move instead" opens that one (never a watched session).
  $: occupyingSlot = mode === 'add-extra' && occupied ? (listPlanSlots(plan, date, date).find((s) => s.dateKey === date && s.action !== 'skip' && s.action !== 'done') || null) : null
  $: occupyingKey = occupyingSlot?.exKey || ''
  $: timeOk = anytime || isTimeString(time)
  $: nextOk = progressMode !== 'plan' || (nextShown !== '' && nextShown != null && Number.isInteger(Number(nextShown)) && Number(nextShown) >= minNext)
  $: formOk = compact
    ? isDateKey(date) && timeOk && !occupied && (anyEpisodes || (perSession >= 1 && perSession <= MAX_EPISODES_PER_SESSION))
    : !!media && timeOk && nextOk && (kind === 'weekly' ? weekdays.length > 0 : isDateKey(date))
  $: canSave = !saving && !!owner && formOk
  $: blockedWhy = !open ? '' : !owner ? 'Your account is still loading' : (!compact && kind === 'weekly' && media && !weekdays.length) ? 'Pick at least one day' : ((compact || (kind === 'once' && media)) && !isDateKey(date)) ? 'Pick a day' : (!nextOk ? `The next episode is ${minNext} or later` : '')

  // ---- The show picker ----------------------------------------------------------------------------------------------------

  const validId = (m) => Number.isInteger(Number(m?.id)) && Number(m.id) > 0 && !m?.unlinked

  /** Shows to pick from at once: watching, rewatching and planned on the list, then shows with a note. */
  async function loadQuickPicks () {
    const seq = openedAt
    const out = new Map()
    const add = (m) => { if (validId(m) && !out.has(Number(m.id))) out.set(Number(m.id), m) }
    if (!Helper.isAuthorized()) {
      const entries = localList.entries()
        .filter((e) => ['CURRENT', 'REPEATING', 'PLANNING'].includes(e?.status))
        .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
      ensureLocalListInMediaCache(entries.map((e) => e.mediaId))
      for (const e of entries) {
        const m = mediaCache.value?.[e.mediaId] || (e.meta ? { id: e.mediaId, ...e.meta } : null)
        add(m)
      }
    } else {
      try {
        const { loadLibraryLists } = await import('@/modules/library/lists.js')
        const lists = await loadLibraryLists()
        for (const status of ['CURRENT', 'REPEATING', 'PLANNING']) for (const m of lists?.[status] || []) add(mediaCache.value?.[m.id] || m)
      } catch {}
    }
    for (const id of localNoteIds()) add(mediaCache.value?.[id])
    if (seq !== openedAt) return
    quickPicks = [...out.values()].slice(0, QUICK_PICKS * 3)
    if (SUPPORTS.isTV && quickPicks.length && !media && open) {
      await tick()
      if (seq === openedAt && !media && open && (!dialogEl?.contains(document.activeElement) || document.activeElement?.classList?.contains('plan-close'))) {
        dialogEl?.querySelector('.picks .pick')?.focus?.({ preventScroll: true })
      }
    }
  }

  /** Match already-loaded shows (user's list + mediaCache) synchronously so search feels instant while AniList responds. */
  function findLocalMatches (q) {
    const needle = q.toLowerCase()
    const seen = new Set()
    const starts = []
    const contains = []
    const consider = (m) => {
      if (!validId(m)) return
      const id = Number(m.id)
      if (seen.has(id)) return
      const titles = [
        m.title?.userPreferred,
        m.title?.english,
        m.title?.romaji,
        m.title?.native,
        ...(Array.isArray(m.synonyms) ? m.synonyms : [])
      ].filter((t) => typeof t === 'string' && t)
      let hit = 0
      for (const t of titles) {
        const lower = t.toLowerCase()
        if (lower.startsWith(needle)) { hit = 2; break }
        if (lower.includes(needle)) hit = 1
      }
      if (!hit) return
      seen.add(id)
      if (hit === 2) starts.push(m)
      else contains.push(m)
    }
    for (const m of quickPicks) consider(m)
    const cache = mediaCache.value || {}
    for (const key in cache) consider(cache[key])
    return [...starts, ...contains].slice(0, 12)
  }

  function onQuery () {
    if (searchTimer) clearTimeout(searchTimer)
    const q = query.trim()
    if (q.length < 2) {
      searchSeq++
      results = []
      searching = false
      return
    }
    results = findLocalMatches(q)
    searching = true
    searchTimer = setTimeout(() => runSearch(q), 200)
  }

  /** @param {string} q */
  async function runSearch (q) {
    const seq = ++searchSeq
    try {
      const res = await anilistClient.search({ search: q, page: 1, perPage: 12 })
      if (seq !== searchSeq) return
      const remote = (res?.data?.Page?.media || []).filter(validId)
      if (remote.length) {
        results = remote
      } else {
        results = findLocalMatches(q)
      }
      if (!Helper.isAuthorized()) ensureLocalListInMediaCache(results.map((m) => m.id))
    } catch {
      if (seq === searchSeq) results = findLocalMatches(q)
    } finally {
      if (seq === searchSeq) searching = false
    }
  }

  $: shownPicks = query.trim().length >= 2
    ? results
    : quickPicks.slice(0, QUICK_PICKS)

  /** @param {any} m */
  function pickShow (m) {
    const id = Number(m?.id)
    const existing = visiblePlansByMedia.value?.get(id)
    media = mediaCache.value?.[id] || m
    if (existing) {
      plan = getWatchPlan(existing.id)
      mode = 'edit'
    }
    fillForm()
    focusFirst()
  }

  // ---- Form controls ------------------------------------------------------------------------------------------------------

  /** @param {number} n */
  function toggleDay (n) {
    weekdays = weekdays.includes(n) ? weekdays.filter((d) => d !== n) : [...weekdays, n].sort((a, b) => a - b)
  }
  /** @param {number} delta */
  function stepPerSession (delta) {
    perSession = Math.max(1, Math.min(MAX_EPISODES_PER_SESSION, perSession + delta))
  }
  /** @param {'list' | 'plan'} next */
  function chooseProgress (next) {
    progressMode = next
    progressTouched = true
  }

  // ---- Save ---------------------------------------------------------------------------------------------------------------

  function close () {
    if (saving) return
    closeWatchPlanEditor()
  }

  async function save () {
    if (!canSave) return
    if (compact) {
      const at = anytime ? null : time
      const res = mode === 'move'
        ? moveSession(plan.id, exKey, date, at)
        : addExtraSession(plan.id, date, { time: at, episodes: single ? undefined : (anyEpisodes ? null : perSession) })
      if (res?.ok) closeWatchPlanEditor()
      return
    }
    saving = true
    try {
      const resolvedMedia = media
      const ownsPlan = !plan || plan.owner === owner
      const input = {
        id: plan?.id,
        mediaId: Number(resolvedMedia.id),
        media: resolvedMedia,
        kind,
        weekdays: kind === 'weekly' ? weekdays : undefined,
        date: kind === 'once' ? date : undefined,
        time: anytime ? null : time,
        episodesPerSession: single ? 1 : (anyEpisodes ? null : perSession),
        progressMode,
        nextEpisode: progressMode === 'plan' ? Math.max(1, Number(nextShown) + zeroOffset) : undefined,
        ...(canNote && ownsPlan ? { group: parseAnimeNote(label).people.length > 0 } : {})
      }
      const res = saveWatchPlan(input)
      if (!res?.ok) return
      if (canNote && composedNote !== originalNote) await syncFreshEntryForNoteSave(resolvedMedia, composedNote)
      saving = false
      closeWatchPlanEditor()
    } finally {
      saving = false
    }
  }

  function removePlan () {
    if (!plan || saving) return
    const res = removeWatchPlan(plan.id)
    if (res?.ok) closeWatchPlanEditor()
  }

  function useMyAccount () {
    if (!plan) return
    const res = rebindLocalPlan(plan.id)
    if (res?.ok) plan = getWatchPlan(plan.id)
  }

  /** "Move instead": the session already on that day, opened to be moved. */
  function moveInstead () {
    if (!occupyingSlot) return
    exKey = occupyingSlot.exKey
    anytime = occupyingSlot.time == null
    if (occupyingSlot.time) time = occupyingSlot.time
    mode = 'move'
  }

  // ---- The window ---------------------------------------------------------------------------------------------------------

  // Where the keyboard and the remote start: the first field, never Remove.
  // On TV, never call raw `.focus()` on a text input on open (that bypasses dpadNavigate's deferred-edit guard
  // and pops up the Android TV IME, trapping D-pad navigation); land on the first quick-pick button instead.
  async function focusFirst () {
    await tick()
    requestAnimationFrame(() => {
      const target = SUPPORTS.isTV
        ? (dialogEl?.querySelector('.plan-body button:not([disabled])') || dialogEl?.querySelector('.plan-close'))
        : (dialogEl?.querySelector('[data-autofocus]') || dialogEl?.querySelector('.plan-body button:not([disabled]), .plan-body input'))
      if (target instanceof HTMLElement) target.focus({ preventScroll: true })
    })
  }
  function focusStart (node) {
    dialogEl = node
    focusFirst()
    return { destroy () { if (dialogEl === node) dialogEl = null } }
  }

  // Escape closes an open calendar or clock first, then this window only (never saves).
  function onKey (/** @type {KeyboardEvent} */ event) {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return
    event.stopImmediatePropagation()
    event.preventDefault()
    if (!escapePopover()) close()
  }

  function onScrim (e) {
    if (closedPopover(e)) return
    close()
  }

  let unregBack = null
  $: if (open) {
    if (!unregBack) unregBack = registerBackOverlay(() => { if (!escapePopover()) close(); return true })
  } else if (unregBack) {
    unregBack()
    unregBack = null
  }
  onDestroy(() => {
    unregBack?.()
    unregBack = null
    if (searchTimer) clearTimeout(searchTimer)
  })
</script>

<svelte:window on:keydown|capture={onKey} />
{#if open}
  <div class='plan-layer modal show' use:portal>
    <button type='button' class='plan-scrim' tabindex='-1' aria-label='Close' out:scrimFade|global={{ duration: 160 }} on:click={onScrim}></button>
    {#key openedAt}
      <div
        class='plan-dialog'
        role='dialog'
        aria-modal='true'
        aria-label={title ? `Schedule for ${title}` : 'Add to calendar'}
        out:modalPop|global={{ duration: 190, sheetOnPhone: true, out: true }}
        use:focusStart
      >
        {#if $phoneLayout}
          <button type='button' class='phone-handle-wrap' tabindex='-1' aria-label='Close' on:click={onScrim}>
            <span class='phone-handle'></span>
          </button>
        {/if}
        <header class='plan-head d-flex align-items-center'>
          <span class='plan-head-icon d-flex flex-shrink-0' aria-hidden='true'><CalendarDays size='1.8rem' /></span>
          <div class='plan-title text-truncate' title={!compact && media ? title : undefined} data-tip-overflow>
            {#if mode === 'move'}Move session{:else if mode === 'add-extra'}Extra session{:else if media}{title}{:else}Add to calendar{/if}
          </div>
          <button type='button' class='plan-close hover-fill-soft tv-focus-pill d-flex align-items-center justify-content-center flex-shrink-0 pointer' aria-label='Close' title='Close' on:click={close}><X size='1.7rem' strokeWidth='2.5' /></button>
        </header>

        <div class='plan-body'>
          {#if compact}
            <div class='plan-show-line text-truncate' title={title} data-tip-overflow>{title}</div>
            <div class='plan-section'>
              <div class='plan-caption'>Day</div>
              <CalendarPicker label='Day' bind:value={date} wrong={occupied} />
              {#if occupied}
                <div class='plan-warn d-flex align-items-center flex-wrap'>
                  <span>Already scheduled on this day</span>
                  {#if mode === 'add-extra' && occupyingKey}
                    <button type='button' class='plan-link tv-focus-pill pointer' on:click={moveInstead}>Move instead</button>
                  {/if}
                </div>
              {/if}
            </div>
            <div class='plan-section'>
              <div class='plan-caption'>Time</div>
              <div class='time-row d-flex align-items-center'>
                <div class='time-cell'><TimePicker label='Time' bind:value={time} disabled={anytime} /></div>
                <button type='button' class='plan-toggle tv-focus-pill pointer' class:on={anytime} aria-pressed={anytime} on:click={() => { anytime = !anytime }}>Anytime</button>
              </div>
            </div>
            {#if mode === 'add-extra' && !single}
              <div class='plan-section'>
                <div class='plan-caption'>Episodes</div>
                <div class='ep-row d-flex align-items-center'>
                  <div class='stepper d-inline-flex align-items-center' class:disabled={anyEpisodes}>
                    <button type='button' class='step-btn tv-focus-pill pointer' aria-label='Fewer episodes' disabled={anyEpisodes || perSession <= 1} on:click={() => stepPerSession(-1)}><Minus size='1.5rem' /></button>
                    <span class='step-value'>{perSession}</span>
                    <button type='button' class='step-btn tv-focus-pill pointer' aria-label='More episodes' disabled={anyEpisodes || perSession >= MAX_EPISODES_PER_SESSION} on:click={() => stepPerSession(1)}><Plus size='1.5rem' /></button>
                  </div>
                  <button type='button' class='plan-toggle tv-focus-pill pointer' class:on={anyEpisodes} aria-pressed={anyEpisodes} on:click={() => { anyEpisodes = !anyEpisodes }}>Any</button>
                </div>
              </div>
            {/if}
          {:else if !media}
            <!-- Adding with no show yet: pick one. -->
            <input
              type='search'
              class='plan-field'
              aria-label='Find a show'
              placeholder='Find a show'
              autocomplete='off'
              spellcheck='false'
              data-autofocus
              bind:value={query}
              on:input={onQuery} />
            <div class='picks'>
              {#each shownPicks as m (m.id)}
                <button type='button' class='pick tv-focus-pill d-flex align-items-center pointer' on:click={() => pickShow(m)}>
                  <span class='pick-cover flex-shrink-0'>
                    <SmartImage class='w-full h-full' color={m.coverImage?.color || 'var(--tertiary-color)'} images={[m.coverImage?.medium || m.coverImage?.extraLarge, './no_image_cover.jpg']} />
                  </span>
                  <span class='pick-title text-truncate'>{anilistClient.title(m) || m.title?.userPreferred || m.title?.romaji || ''}</span>
                </button>
              {:else}
                {#if query.trim().length >= 2}
                  <div class='picks-empty'>{searching ? 'Searching…' : 'No shows found'}</div>
                {/if}
              {/each}
            </div>
          {:else}
            <div class='plan-section first'>
              <div class='seg d-flex' role='group' aria-label='How often'>
                <button type='button' class='seg-btn tv-focus-pill pointer' class:on={kind === 'weekly'} aria-pressed={kind === 'weekly'} data-autofocus on:click={() => { kind = 'weekly' }}>Weekly</button>
                <button type='button' class='seg-btn tv-focus-pill pointer' class:on={kind === 'once'} aria-pressed={kind === 'once'} on:click={() => { kind = 'once' }}>One-time</button>
              </div>
              {#if kind === 'weekly'}
                <div class='days d-flex' role='group' aria-label='Days'>
                  {#each WEEKDAYS as day (day.n)}
                    <button type='button' class='day-btn tv-focus-pill pointer' class:on={weekdays.includes(day.n)} aria-pressed={weekdays.includes(day.n)} aria-label={day.long} on:click={() => toggleDay(day.n)}>{day.short}</button>
                  {/each}
                </div>
              {:else}
                <div class='once-date'><CalendarPicker label='Day' bind:value={date} /></div>
              {/if}
            </div>

            <div class='plan-section'>
              <div class='plan-caption'>Time</div>
              <div class='time-row d-flex align-items-center'>
                <div class='time-cell'><TimePicker label='Time' bind:value={time} disabled={anytime} /></div>
                <button type='button' class='plan-toggle tv-focus-pill pointer' class:on={anytime} aria-pressed={anytime} on:click={() => { anytime = !anytime }}>Anytime</button>
              </div>
            </div>

            {#if !single}
              <div class='plan-section'>
                <div class='plan-caption'>Episodes per session</div>
                <div class='ep-row d-flex align-items-center'>
                  <div class='stepper d-inline-flex align-items-center' class:disabled={anyEpisodes}>
                    <button type='button' class='step-btn tv-focus-pill pointer' aria-label='Fewer episodes' disabled={anyEpisodes || perSession <= 1} on:click={() => stepPerSession(-1)}><Minus size='1.5rem' /></button>
                    <span class='step-value'>{perSession}</span>
                    <button type='button' class='step-btn tv-focus-pill pointer' aria-label='More episodes' disabled={anyEpisodes || perSession >= MAX_EPISODES_PER_SESSION} on:click={() => stepPerSession(1)}><Plus size='1.5rem' /></button>
                  </div>
                  <button type='button' class='plan-toggle tv-focus-pill pointer' class:on={anyEpisodes} aria-pressed={anyEpisodes} on:click={() => { anyEpisodes = !anyEpisodes }}>Any</button>
                </div>
              </div>

              <div class='plan-section'>
                <div class='plan-caption'>Progress</div>
                <div class='seg d-flex' role='group' aria-label='Progress'>
                  <button type='button' class='seg-btn tv-focus-pill pointer' class:on={progressMode === 'list'} aria-pressed={progressMode === 'list'} on:click={() => chooseProgress('list')}>Track with my list</button>
                  <button type='button' class='seg-btn tv-focus-pill pointer' class:on={progressMode === 'plan'} aria-pressed={progressMode === 'plan'} on:click={() => chooseProgress('plan')}>Track separately</button>
                </div>
                {#if progressMode === 'plan'}
                  <label class='next-row d-flex align-items-center' transition:smoothSlide={{ duration: 150 }}>
                    <span class='next-label'>Next episode</span>
                    <input
                      type='number'
                      class='plan-field next-field'
                      inputmode='numeric'
                      min={minNext}
                      step='1'
                      bind:value={nextShown}
                      on:input={() => { nextTouched = true }} />
                  </label>
                {/if}
              </div>
            {/if}

            {#if canNote}
              <div class='plan-section'>
                <div class='plan-caption'>Note</div>
                <input
                  type='text'
                  class='plan-field'
                  aria-label='Note'
                  placeholder='e.g. With Sarah'
                  autocomplete='off'
                  spellcheck='false'
                  maxlength={MAX_NOTE_LENGTH}
                  bind:value={label} />
                {#if suggestions.length}
                  <div class='suggestions d-flex flex-wrap' role='group' aria-label='Used before'>
                    {#each suggestions as item (item.key)}
                      <button type='button' class='suggestion tv-focus-pill pointer' class:on={item.key === normalizeNoteKey(label)} aria-pressed={item.key === normalizeNoteKey(label)} style:--note-hue={item.hue.hex} on:click={() => { label = item.label }}><span class='text-truncate'>{item.label}</span></button>
                    {/each}
                  </div>
                {/if}
                <button type='button' class='details-toggle tv-focus-pill d-inline-flex align-items-center pointer' class:on={detailsOpen} aria-expanded={detailsOpen} on:click={() => { detailsOpen = !detailsOpen }}>
                  <ChevronDown size='1.5rem' class='details-chevron' />
                  <span>{details.trim() ? 'Details' : 'Add details'}</span>
                </button>
                {#if detailsOpen}
                  <textarea transition:smoothSlide={{ duration: 170 }} class='plan-field plan-details' aria-label='Details' rows='3' maxlength={MAX_NOTE_LENGTH} bind:value={details}></textarea>
                {/if}
              </div>
            {/if}

            {#if canRebind}
              <div class='plan-section'>
                <button type='button' class='plan-btn quiet tv-focus-pill pointer' on:click={useMyAccount}>Use my account</button>
              </div>
            {/if}
          {/if}
        </div>

        {#if compact || media}
          <footer class='plan-foot d-flex align-items-center'>
            {#if mode === 'edit' && plan}
              <button type='button' class='plan-btn quiet danger tv-focus-danger pointer' disabled={saving} on:click={removePlan}>Remove</button>
            {/if}
            {#if blockedWhy}<span class='plan-why text-truncate'>{blockedWhy}</span>{/if}
            <button type='button' class='plan-btn quiet tv-focus-pill pointer ml-auto' disabled={saving} on:click={close}>Cancel</button>
            <button type='button' class='plan-btn primary tv-focus-cta pointer' disabled={!canSave} on:click={save}>Save</button>
          </footer>
        {/if}
      </div>
    {/key}
  </div>
{/if}

<style>
  .plan-layer.modal.show {
    background: none;
    transition: none;
    overflow: visible;
  }
  .plan-layer {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 100000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 4.4rem 1.6rem 1.6rem;
    cursor: auto;
  }
  .plan-scrim {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    padding: 0;
    border: 0;
    background: hsla(var(--black-color-hsl), 0.68);
    cursor: default;
    animation: plan-scrim-in .15s ease;
  }
  /* The note editor's window (AnimeNoteModal): the same surface, edges, corners and field fills. */
  .plan-dialog {
    --field-fill: hsla(var(--white-color-hsl), 0.05);
    --field-fill-hover: hsla(var(--white-color-hsl), 0.08);
    --field-edge: hsla(var(--white-color-hsl), 0.1);
    --field-edge-hover: hsla(var(--white-color-hsl), 0.18);
    --field-edge-focus: hsla(var(--white-color-hsl), 0.38);
    --time-field-bg: var(--field-fill);
    --time-field-border: var(--field-edge);
    --time-field-border-active: var(--field-edge-hover);
    --input-height: 4.2rem;
    position: relative;
    display: flex;
    flex-direction: column;
    width: min(48rem, 100%);
    max-height: 100%;
    overflow: hidden;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.1);
    border-radius: .75rem;
    background: hsl(var(--dark-color-light-hsl));
    box-shadow: 0 1.4rem 4rem hsla(var(--black-color-hsl), 0.62);
    color: hsla(var(--white-color-hsl), 0.9);
    text-align: left;
    white-space: normal;
    animation: plan-in .18s cubic-bezier(.2, .8, .2, 1);
  }
  @keyframes plan-scrim-in {
    from { opacity: 0; }
    to { opacity: 1; }
  }
  @keyframes plan-in {
    from { opacity: 0; transform: translateY(.8rem) scale(.98); }
    to { opacity: 1; transform: none; }
  }
  :global(:root.tv) .plan-scrim,
  :global(:root.tv) .plan-dialog {
    animation: none !important;
  }
  .plan-layer button:hover {
    scale: 1;
  }

  .plan-head {
    flex: none;
    gap: 1rem;
    padding: 1.6rem 1.4rem 1.2rem 2rem;
  }
  .plan-head-icon {
    color: hsla(var(--white-color-hsl), 0.5);
  }
  .plan-title {
    flex: 1 1 0;
    min-width: 0;
    font-size: 1.7rem;
    font-weight: 700;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
  }
  .plan-close {
    width: 3.4rem;
    height: 3.4rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
    transition: background-color .15s ease, color .15s ease;
  }

  .plan-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: .4rem 2rem 2rem;
  }
  .plan-show-line {
    font-size: 1.4rem;
    color: hsla(var(--white-color-hsl), 0.7);
  }
  .plan-section {
    margin-top: 1.6rem;
  }
  .plan-section.first {
    margin-top: .4rem;
  }
  /* Sentence-case captions, no tracked capitals. */
  .plan-caption {
    margin-bottom: .7rem;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.6rem;
    color: hsla(var(--white-color-hsl), 0.62);
  }
  .plan-field {
    display: block;
    width: 100%;
    height: 4.2rem;
    margin: 0;
    padding: 0 1.3rem;
    border: var(--base-border-width, 1px) solid var(--field-edge);
    border-radius: .5rem;
    outline: none;
    appearance: none;
    background-color: var(--field-fill);
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.4rem;
    color-scheme: dark;
    transition: background-color .15s ease, border-color .15s ease;
  }
  .plan-field::placeholder {
    color: hsla(var(--white-color-hsl), 0.38);
  }
  .plan-field:hover {
    border-color: var(--field-edge-hover);
    background-color: var(--field-fill-hover);
  }
  .plan-field:focus-visible {
    border-color: var(--field-edge-focus);
    background-color: var(--field-fill-hover);
  }
  .plan-details {
    height: auto;
    min-height: 8.4rem;
    max-height: 24rem;
    margin-top: 1rem;
    padding: 1rem 1.3rem;
    line-height: 1.5;
    resize: vertical;
  }

  /* Two or more choices side by side: the picked one a plain lighter fill (R6). */
  .seg {
    gap: .4rem;
    padding: .3rem;
    border-radius: .6rem;
    background: var(--field-fill);
  }
  .seg-btn {
    flex: 1 1 0;
    min-width: 0;
    height: 3.6rem;
    padding: 0 1rem;
    border: 0;
    border-radius: .45rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.7);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    transition: background-color .15s ease, color .15s ease;
  }
  .seg-btn:hover, .seg-btn:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .seg-btn.on {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .days {
    gap: .4rem;
    margin-top: 1rem;
  }
  .day-btn {
    flex: 1 1 0;
    min-width: 0;
    height: 3.8rem;
    padding: 0;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--field-fill);
    color: hsla(var(--white-color-hsl), 0.72);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    transition: background-color .15s ease, color .15s ease;
  }
  .day-btn:hover, .day-btn:focus-visible {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .day-btn.on {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .once-date {
    margin-top: 1rem;
  }
  .time-row {
    gap: .8rem;
  }
  .time-cell {
    flex: 1 1 auto;
    min-width: 0;
  }
  .plan-toggle {
    flex: none;
    height: 4.2rem;
    padding: 0 1.4rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--field-fill);
    color: hsla(var(--white-color-hsl), 0.72);
    font-family: inherit;
    font-size: 1.35rem;
    font-weight: 600;
    transition: background-color .15s ease, color .15s ease;
  }
  .plan-toggle:hover, .plan-toggle:focus-visible {
    background: var(--dark-color-very-light);
    color: hsl(var(--white-color-hsl));
  }
  .plan-toggle.on {
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
  }
  .ep-row {
    gap: .8rem;
  }
  .stepper {
    gap: .2rem;
    padding: .3rem;
    border-radius: .6rem;
    background: var(--field-fill);
    transition: opacity .15s ease;
  }
  .stepper.disabled {
    opacity: .45;
  }
  .step-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 3.6rem;
    height: 3.6rem;
    padding: 0;
    border: 0;
    border-radius: .45rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.8);
    transition: background-color .15s ease;
  }
  .step-btn:not([disabled]):hover, .step-btn:focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
  }
  .step-btn[disabled] {
    opacity: .35;
    cursor: default;
  }
  .step-value {
    min-width: 3.2rem;
    text-align: center;
    font-size: 1.5rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .next-row {
    gap: 1rem;
    margin-top: 1rem;
  }
  .next-label {
    font-size: 1.35rem;
    color: hsla(var(--white-color-hsl), 0.72);
  }
  .next-field {
    width: 9rem;
    font-variant-numeric: tabular-nums;
  }
  .plan-warn {
    gap: .4rem 1rem;
    margin-top: .8rem;
    font-size: 1.3rem;
    color: var(--danger-ink);
  }
  .plan-link {
    padding: .2rem .6rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    text-decoration: none;
    transition: background-color .15s ease;
  }
  .plan-link:hover, .plan-link:focus-visible {
    background: hsla(var(--white-color-hsl), 0.15);
  }

  /* The show picker. */
  .picks {
    display: flex;
    flex-direction: column;
    gap: .2rem;
    margin-top: 1rem;
  }
  .pick {
    gap: 1rem;
    width: 100%;
    min-height: 5.2rem;
    padding: .5rem .6rem;
    border: 0;
    border-radius: .5rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.9);
    font-family: inherit;
    font-size: 1.4rem;
    font-weight: 600;
    text-align: left;
    transition: background-color .12s ease;
  }
  .pick:hover, .pick:focus-visible {
    background: hsla(var(--white-color-hsl), 0.065);
  }
  .pick-cover {
    width: 3rem;
    aspect-ratio: 152 / 220;
    border-radius: .3rem;
    overflow: hidden;
  }
  @supports not (aspect-ratio: 1) {
    .pick-cover {
      height: 4.34rem;
    }
  }
  .pick-cover :global(img) {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .pick-title {
    min-width: 0;
  }
  .picks-empty {
    padding: 1.2rem .6rem;
    font-size: 1.35rem;
    color: hsla(var(--white-color-hsl), 0.55);
  }

  /* A note used before, in the colour its chip has on the show's cards (plain fallbacks before color-mix). */
  .suggestions {
    gap: .8rem;
    margin-top: 1rem;
  }
  .suggestion {
    --note-hue: #919eb0;
    display: inline-flex;
    align-items: center;
    min-width: 0;
    max-width: 100%;
    height: 3.2rem;
    padding: 0 1.2rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.12);
    background: color-mix(in srgb, var(--note-hue) 20%, transparent);
    color: hsl(var(--white-color-hsl));
    color: color-mix(in srgb, var(--note-hue) 55%, hsl(var(--white-color-hsl)));
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1.3;
    transition: background-color .15s ease, color .15s ease;
  }
  .suggestion:hover, .suggestion:focus-visible {
    background: hsla(var(--white-color-hsl), 0.22);
    background: color-mix(in srgb, var(--note-hue) 34%, transparent);
    color: hsl(var(--white-color-hsl));
  }
  .details-toggle {
    gap: .5rem;
    height: 2.8rem;
    margin-top: 1rem;
    padding: 0;
    border: 0;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.62);
    font-family: inherit;
    font-size: 1.3rem;
    font-weight: 600;
    line-height: 1;
    transition: color .15s ease;
  }
  .details-toggle:hover, .details-toggle:focus-visible {
    color: hsl(var(--white-color-hsl));
  }
  .details-toggle :global(.details-chevron) {
    flex-shrink: 0;
    transform: rotate(-90deg);
    transition: transform .15s ease;
  }
  .details-toggle.on :global(.details-chevron) {
    transform: rotate(0deg);
  }

  .plan-foot {
    flex: none;
    gap: 1rem;
    padding: 1.4rem 2rem 1.6rem;
    border-top: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.07);
  }
  .plan-why {
    min-width: 0;
    font-size: 1.25rem;
    color: hsla(var(--white-color-hsl), 0.55);
  }
  .plan-btn {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    height: 3.8rem;
    padding: 0 1.8rem;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    font-family: inherit;
    font-size: 1.4rem;
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    transition: background-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .plan-btn[disabled] {
    opacity: .4;
    cursor: default;
  }
  .plan-btn.primary {
    min-width: 10rem;
    background: hsl(var(--white-color-hsl));
    color: hsl(var(--dark-color-hsl));
  }
  .plan-btn.primary:not([disabled]):hover, .plan-btn.primary:not([disabled]):focus-visible {
    background: hsla(var(--white-color-hsl), 0.86);
  }
  .plan-btn.quiet {
    background: hsla(var(--white-color-hsl), 0.07);
    color: hsla(var(--white-color-hsl), 0.9);
  }
  .plan-btn.quiet:not([disabled]):hover, .plan-btn.quiet:not([disabled]):focus-visible {
    background: hsla(var(--white-color-hsl), 0.13);
    color: hsl(var(--white-color-hsl));
  }
  .plan-btn.quiet.danger {
    background: hsla(var(--danger-fill-hsl), 0.16);
    color: var(--danger-ink);
  }
  .plan-btn.quiet.danger:not([disabled]):hover, .plan-btn.quiet.danger:not([disabled]):focus-visible {
    background: hsla(var(--danger-fill-hsl), 0.28);
    color: var(--danger-ink);
  }

  /* A phone: a sheet along the bottom of the screen, under the thumb. */
  @media (max-width: 640px) {
    .plan-layer {
      align-items: flex-end;
      padding: 4.4rem 0 0;
    }
    .plan-dialog {
      width: 100%;
      border-right: 0;
      border-bottom: 0;
      border-left: 0;
      border-radius: 1.2rem 1.2rem 0 0;
      padding-bottom: max(var(--safe-area-navigation-bottom, 0px), var(--safe-area-gesture-bottom, 0px));
      animation-name: plan-sheet-in;
    }
    .plan-head {
      padding: 1.6rem 1rem 1.2rem 1.6rem;
    }
    .plan-body {
      padding: .4rem 1.6rem 1.6rem;
    }
    .plan-foot {
      flex-wrap: wrap;
      padding: 1.2rem 1.6rem 1.4rem;
    }
    .plan-why {
      flex: 1 1 100%;
      order: -1;
    }
  }
  @keyframes plan-sheet-in {
    from { opacity: 0; transform: translateY(2.4rem); }
    to { opacity: 1; transform: none; }
  }
  /* A finger: fields, chips and buttons a finger's size; text fields at 16 pixels so the phone does not zoom in. */
  @media (pointer: coarse) {
    .plan-dialog {
      --input-height: 5rem;
      --field-height: 5rem;
    }
    .plan-field:not(.plan-details) {
      height: 5rem;
    }
    .plan-field {
      font-size: 16px;
    }
    .plan-close {
      width: max(4.4rem, var(--button-height, 4.4rem));
      height: max(4.4rem, var(--button-height, 4.4rem));
    }
    .plan-btn, .seg-btn, .day-btn, .plan-toggle, .step-btn, .suggestion, .details-toggle {
      min-height: 44px;
    }
    .step-btn {
      min-width: 44px;
    }
    .plan-toggle {
      height: 5rem;
    }
  }
  :global(:root.phone) .plan-layer {
    align-items: flex-end;
    padding: max(24px, var(--safe-area-top, 0px)) 0 0;
  }
  :global(:root.phone) .plan-dialog {
    width: 100%;
    max-width: 560px;
    border-right: 0;
    border-bottom: 0;
    border-left: 0;
    background: var(--dark-color-light) !important;
    border-radius: 1rem 1rem 0 0 !important;
    padding-bottom: max(var(--safe-area-navigation-bottom, 0px), var(--safe-area-gesture-bottom, 0px), var(--safe-area-bottom, 0px));
    max-height: calc(100vh - max(var(--safe-area-top, 0px), 24px));
    max-height: calc(100dvh - max(var(--safe-area-top, 0px), 24px));
  }
  :global(:root.phone) .plan-foot {
    flex-wrap: wrap;
  }
  @media (max-height: 500px) and (orientation: landscape) {
    :global(:root.phone) .plan-layer {
      align-items: flex-start;
      padding: max(10px, var(--safe-area-top, 0px)) max(12px, var(--safe-area-right, 0px)) max(10px, var(--safe-area-bottom, 0px)) max(12px, var(--safe-area-left, 0px));
    }
    :global(:root.phone) .plan-dialog {
      border-radius: 0.75rem !important;
      max-height: calc(100vh - max(20px, var(--safe-area-top, 0px) + var(--safe-area-bottom, 0px)));
      max-height: calc(100dvh - max(20px, var(--safe-area-top, 0px) + var(--safe-area-bottom, 0px)));
    }
  }
  :global(:root.phone) .plan-field {
    font-size: 16px;
  }
  :global(:root.phone) .day-btn {
    font-size: 12px;
  }
  .phone-handle-wrap {
    width: 100%;
    padding: 10px 0 4px;
    border: 0;
    background: transparent;
    display: flex;
    justify-content: center;
  }
  .phone-handle {
    width: 38px;
    height: 4px;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.24);
  }
  /* A TV: read from the sofa (button/chip focus uses shared .tv-focus-* classes in common/css.css). */
  :global(:root.tv) .seg-btn, :global(:root.tv) .day-btn, :global(:root.tv) .plan-toggle,
  :global(:root.tv) .suggestion, :global(:root.tv) .details-toggle, :global(:root.tv) .plan-caption {
    font-size: 1.45rem;
  }
  :global(:root.tv) .plan-field:focus,
  :global(:root.gamepad-nav) .plan-field:focus {
    outline: none !important;
    border-color: transparent !important;
    background: var(--tv-surface-focus, #f4f6fb) !important;
    color: var(--tv-ink-focus, #0e1015) !important;
    box-shadow: var(--tv-shadow-pill) !important;
  }
  :global(:root.tv) .plan-field:focus::placeholder,
  :global(:root.gamepad-nav) .plan-field:focus::placeholder {
    color: rgba(14, 16, 21, 0.55) !important;
  }
  @media (prefers-reduced-motion: reduce) {
    .plan-dialog, .plan-scrim {
      animation: none;
    }
  }
</style>
