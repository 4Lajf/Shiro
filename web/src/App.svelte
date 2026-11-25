<script>
  import { onMount, tick } from 'svelte'
  import { RANK_RESOLUTIONS, RANK_SIZE_BANDS } from '@/modules/seasonal/grab/rankPrefs.js'
  import { latestAiredEpisode } from '@/modules/seasonal/grab/airing.js'
  import { releaseHostLabel, releasePageUrl } from '@/modules/seasonal/grab/modalView.js'
  import { POSSIBLY_INACCURATE_TITLE, possiblyInaccurateBadge, possiblyInaccurateTone, possiblyInaccurateWhy, STALE_REASON, lastSeenDay } from '@/modules/seasonal/grab/possiblyInaccurate.js'
  import { parseAnimeSiteLink } from '@/modules/anime/animeLink.js'
  import { searchShows, resolveAnimeLink, fetchMedia, displayTitle, episodeReleases, standaloneText, knownMirrorCount, lookedUpMirrors } from './pipeline.js'
  import { loadWebSettings, saveWebSettings, defaultWebState, customSettingsCount, isAdultConfirmed, setAdultConfirmed, isAdultMedia } from './webSettings.js'
  import {
    formatBytes, formatDateTime, formatShortDate, copyToClipboard,
    formatShowStatus, formatShowType, magnetUriOf, torrentUrlOf, isMac, mapLabelText
  } from './format.js'
  import ReleaseCard from './ReleaseCard.svelte'
  import BrowseHome from './BrowseHome.svelte'
  import ContextMenu from './ContextMenu.svelte'

  const RESOLUTIONS = RANK_RESOLUTIONS.map((value) => [value, value ? `${value}p` : 'Any quality'])
  const SIZE_OPTIONS = [
    ['', 'No preference'],
    ...RANK_SIZE_BANDS.map((v) => [v, v === 'tiny' ? 'Tiny (under 300 MB)' : v === 'mini' ? 'Mini (under 500 MB)' : v === 'standard' ? 'Standard (up to 1.5 GB)' : 'Huge (over 1.5 GB)'])
  ]

  const hasInitialHash = typeof location !== 'undefined' && /^#\/\d+/.test(location.hash)

  let webState = loadWebSettings()
  let groupsText = (webState.seasonal.groups || []).join(', ')
  let prefsOpen = false

  // Header search (active on show view)
  let query = ''
  let shows = []
  let searching = false
  let searchFailed = false
  let headerLinkMatch = null
  let headerLinkNotFound = null
  let pickerOpen = false
  let activePick = -1
  let headerSearchDoneFor = ''
  let headerPendingEnter = false
  let headerSearchSeq = 0
  let headerSearchInput = null
  let landingSearchInput = null

  // Show & episode state
  let media = null
  let episode = 1
  let state = hasInitialHash ? 'loading' : 'idle' // idle | loading | done | error
  let errorTitle = ''
  let errorText = ''
  let pendingPick = null // { id, ep } for accurate retry if show fetch fails
  let lookingInfo = null
  let view = null
  let tab = 'main'
  let tabWasAuto = false
  let autoTabNotice = ''
  let filterText = ''
  let epGridOpen = false
  let epRangeIdx = 0
  let mirrorFor = null
  let MirrorsModalComp = null
  let apiView = false
  let apiTab = 'api'
  let ApiRssPageComp = null
  let adultConfirmed = isAdultConfirmed()
  let adultGate = null
  let coverBroken = false
  let headerBrokenCovers = {}
  let runId = 0
  let pickSeq = 0

  // Sticky toolbar, popovers & tab scrolling
  let barStuck = false
  let tabsEl = null
  let tabsFadeLeft = false
  let tabsFadeRight = false
  let prefsBtnEl = null
  let prefsPopEl = null
  let epGridBtnEl = null
  let isRefreshing = false

  // Raw table sort
  let rawSortKey = 'seeders'
  let rawSortDesc = true

  // Custom full-page context menu & toast
  let ctxMenu = null
  let lastKeyContextAt = 0
  let toastText = ''
  let toastTimer = null

  function showToast (msg, ms = 2800) {
    toastText = msg
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { toastText = '' }, ms)
  }

  function observeSticky (node) {
    const obs = new IntersectionObserver(
      ([entry]) => { barStuck = !entry.isIntersecting },
      { threshold: [1], rootMargin: '-57px 0px 0px 0px' }
    )
    obs.observe(node)
    return {
      destroy () {
        obs.disconnect()
        barStuck = false
      }
    }
  }

  function trackTabOverflow (node) {
    const update = () => {
      tabsFadeLeft = node.scrollLeft > 4
      tabsFadeRight = node.scrollWidth - node.clientWidth - node.scrollLeft > 4
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null
    ro?.observe(node)
    node.addEventListener('scroll', update, { passive: true })
    requestAnimationFrame(update)
    return {
      update,
      destroy () {
        ro?.disconnect()
        node.removeEventListener('scroll', update)
        tabsFadeLeft = false
        tabsFadeRight = false
      }
    }
  }

  function sourceHostOf (row) {
    const host = releaseHostLabel(row)
    return !host || /\bshiru\b/i.test(host) ? '–' : host
  }

  function friendlyNzbIndexer (row) {
    const raw = String(row?.nzb?.indexer || '').trim()
    if (raw) {
      const known = { animetosho: 'Anime Tosho', nzbgeek: 'NZBGeek', drunkenslug: 'DrunkenSlug', nzbplanet: 'NZBplanet', abnzb: 'abNZB' }
      return known[raw.toLowerCase()] || raw
    }
    const host = releaseHostLabel(row)
    return host && !/\bshiru\b/i.test(host) ? host : ''
  }

  $: customCount = customSettingsCount(webState)
  $: airedMax = media ? Math.max(0, latestAiredEpisode(media) || 0) : 0
  $: isAiring = media?.status === 'RELEASING'
  $: isUpcoming = media?.status === 'NOT_YET_RELEASED'
  $: rawMaxEpisode = media ? Math.max(1, Number(media.episodes) || airedMax || 1) : 1
  $: maxEpisode = media ? Math.min(5000, Math.max(rawMaxEpisode, episode)) : 1
  $: isSingleEntry = !!media && rawMaxEpisode === 1 && !isAiring && (media.format === 'MOVIE' || media.format === 'SPECIAL' || media.format === 'OVA')
  $: isUnaired = !!media && (isUpcoming || (isAiring && airedMax > 0 && episode > airedMax))
  $: list = view?.list

  $: filterNorm = filterText.trim().toLowerCase()
  function matchesFilter (row, norm) {
    if (!norm) return true
    const hay = `${row.title || ''} ${row.served?.displayName || ''} ${row.served?.groupName || ''} ${(row.served?.terms || []).map((t) => t.text).join(' ')} ${(row.served?.labels || []).map((l) => `${l.text} ${mapLabelText(l.text)}`).join(' ')}`.toLowerCase()
    return norm.split(/\s+/).every((part) => hay.includes(part))
  }

  $: filteredResults = (list?.results || []).filter((r) => matchesFilter(r, filterNorm))
  $: filteredUnmeasured = (list?.unmeasuredResults || []).filter((r) => matchesFilter(r, filterNorm))
  $: filteredUsenet = (list?.usenetResults || []).filter((r) => matchesFilter(r, filterNorm))
  $: filteredPrivate = (list?.privateResults || []).filter((r) => matchesFilter(r, filterNorm))
  $: filteredForeign = (list?.foreignResults || []).filter((r) => matchesFilter(r, filterNorm))
  $: filteredPossible = (list?.possibleResults || []).filter((r) => matchesFilter(r, filterNorm))
  $: filteredDead = (list?.deadResults || []).filter((r) => matchesFilter(r, filterNorm))
  $: filteredRaw = (list?.rawResults || []).filter((r) => matchesFilter(r, filterNorm))

  $: tabs = list
    ? [
        { id: 'main', label: 'Recommended', all: [...(list.results || []), ...(list.unmeasuredResults || [])], matched: filteredResults.length + filteredUnmeasured.length },
        { id: 'usenet', label: 'Usenet', all: list.usenetResults || [], matched: filteredUsenet.length },
        { id: 'private', label: 'Private', all: list.privateResults || [], matched: filteredPrivate.length },
        { id: 'foreign', label: 'Other language', all: list.foreignResults || [], matched: filteredForeign.length },
        { id: 'possible', label: POSSIBLY_INACCURATE_TITLE, all: list.possibleResults || [], matched: filteredPossible.length },
        { id: 'dead', label: 'Unseeded', all: list.deadResults || [], matched: filteredDead.length },
        { id: 'raw', label: 'All releases', all: list.rawResults || [], matched: filteredRaw.length }
      ].filter((t) => t.id === 'main' || t.all.length)
    : []
  $: if (tabs.length && !tabs.some((t) => t.id === tab)) tab = 'main'
  $: otherPopulatedTabs = tabs.filter((t) => t.id !== 'main' && t.all.length > 0)
  $: nonRawPopulatedTabs = otherPopulatedTabs.filter((t) => t.id !== 'raw')
  $: emptyRecommendedMsg = (() => {
    if (nonRawPopulatedTabs.length === 1) {
      const only = nonRawPopulatedTabs[0]
      if (only.id === 'foreign') return only.all.length === 1 ? 'The only release found is in another language.' : `The ${only.all.length} releases found are in another language.`
      if (only.id === 'dead') return only.all.length === 1 ? 'The only release found has no active seeders.' : `The ${only.all.length} releases found have no active seeders.`
      if (only.id === 'possible') return 'Found releases could not be confirmed for this episode.'
      if (only.id === 'usenet') return 'Only Usenet releases were found for this episode.'
      if (only.id === 'private') return 'Only private-tracker releases were found for this episode.'
    }
    return 'Downloads were found, but they are set aside under the other tabs (different language, unseeded, or unconfirmed).'
  })()
  $: activeTabObj = tabs.find((t) => t.id === tab) || null
  $: activeTabEmptyByFilter = !!filterNorm && !!activeTabObj && activeTabObj.all.length > 0 && activeTabObj.matched === 0

  $: bestIsNotFirst = tab === 'main' && !filterNorm && filteredResults.length > 1 && filteredResults[0]?.served?.cardType !== 'best' && filteredResults.some((r) => r?.served?.cardType === 'best')

  $: sortedRaw = [...filteredRaw].sort((a, b) => {
    const dir = rawSortDesc ? -1 : 1
    if (rawSortKey === 'source') return dir * sourceHostOf(a).localeCompare(sourceHostOf(b))
    if (rawSortKey === 'name') return dir * String(a.title || '').localeCompare(String(b.title || ''))
    if (rawSortKey === 'date') return dir * ((a.date?.getTime?.() || 0) - (b.date?.getTime?.() || 0))
    const av = a[rawSortKey] != null ? Number(a[rawSortKey]) : -1
    const bv = b[rawSortKey] != null ? Number(b[rawSortKey]) : -1
    return dir * (av - bv)
  })

  // Lookup map from row key -> row object for document-level right-click handling
  $: rowLookup = (() => {
    const map = new Map()
    if (!list) return map
    for (const grp of [list.results, list.unmeasuredResults, list.usenetResults, list.privateResults, list.foreignResults, list.possibleResults, list.deadResults, list.rawResults]) {
      for (const r of grp || []) {
        const k = r.key || r.hash || r.title || ''
        if (k && !map.has(k)) map.set(k, r)
      }
    }
    return map
  })()

  // Episode grid range tabs (for > 100 episodes)
  $: epRanges = (() => {
    const out = []
    for (let s = 1; s <= maxEpisode; s += 100) {
      out.push({ start: s, end: Math.min(maxEpisode, s + 99) })
    }
    return out
  })()
  $: if (epRangeIdx >= epRanges.length) epRangeIdx = 0
  $: epNumbers = epRanges[epRangeIdx]
    ? Array.from({ length: epRanges[epRangeIdx].end - epRanges[epRangeIdx].start + 1 }, (_, i) => epRanges[epRangeIdx].start + i)
    : []

  function toggleEpGrid () {
    epGridOpen = !epGridOpen
    if (epGridOpen) {
      epRangeIdx = Math.floor((episode - 1) / 100)
      tick().then(() => {
        const activeBtn = document.querySelector('.ep-pop .ep-grid button.active') || document.querySelector('.ep-pop .ep-grid button')
        activeBtn?.focus({ preventScroll: true })
      })
    }
  }

  $: primaryTitle = media ? displayTitle(media, webState) : ''
  $: altTitle = (() => {
    if (!media?.title) return ''
    const other = webState.app.titleLang === 'romaji' ? media.title.english : media.title.romaji
    return other && other !== primaryTitle ? other : ''
  })()
  $: showFactsLine = (() => {
    if (!media) return ''
    const parts = []
    if (media.format) parts.push(formatShowType(media.format))
    if (media.seasonYear) parts.push(String(media.seasonYear))
    if (media.episodes) parts.push(`${media.episodes} ${media.episodes === 1 ? 'episode' : 'episodes'}`)
    if (isAiring) {
      if (airedMax > 0) parts.push(`episode ${airedMax} is the latest`)
    } else if (media.status) {
      const st = formatShowStatus(media.status)
      if (st) parts.push(st)
    }
    return parts.join(', ')
  })()

  $: if (typeof document !== 'undefined') {
    document.title = apiView
      ? 'API & RSS · Anime Release Index'
      : media
        ? `${primaryTitle}${isSingleEntry ? '' : ` — Episode ${episode}`} · Anime Release Index`
        : 'Anime Release Index'
  }

  function sortRaw (key) {
    if (rawSortKey === key) rawSortDesc = !rawSortDesc
    else { rawSortKey = key; rawSortDesc = key !== 'name' && key !== 'source' }
  }

  function possibleReasonOf (row) {
    const rawReason = row.rejectReason
    const rawBadge = possiblyInaccurateBadge(rawReason)
    let badge = rawBadge
    let why = standaloneText(possiblyInaccurateWhy(rawReason, row.uncertainties, row))
    if (rawReason === STALE_REASON && row.lastSeenAt) {
      const day = lastSeenDay(row.lastSeenAt)
      if (day) {
        const escapedDay = day.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const missingReason = !row.staleReason || /no longer found|missing|gone/i.test(String(row.staleReason))
        badge = missingReason ? `Not seen since ${day}` : `Not picked since ${day}`
        // Avoid repeating the day directly beneath the chip
        if (!row.staleReason || new RegExp(`^Not found since ${escapedDay}\\.?$`, 'i').test(why.trim())) {
          why = ''
        } else {
          why = why.replace(new RegExp(`^Previously picked on ${escapedDay}\\.?\\s*`, 'i'), '')
          if (why) why = why.charAt(0).toUpperCase() + why.slice(1)
        }
      }
    }
    return { badge, rawBadge, why, cls: possiblyInaccurateTone(rawReason) }
  }

  async function executeHeaderLinkResolve (q, parsed) {
    const seq = ++headerSearchSeq
    searching = true
    searchFailed = false
    headerLinkMatch = null
    headerLinkNotFound = null
    pickerOpen = true
    try {
      const got = await resolveAnimeLink(q, webState)
      if (seq !== headerSearchSeq || query.trim() !== q) return
      headerSearchDoneFor = q
      if (got?.link?.anilistId) {
        const show = got.media || { id: got.link.anilistId }
        headerLinkMatch = { show, link: got.link, episode: got.episode }
        if (headerPendingEnter) {
          headerPendingEnter = false
          pickerOpen = false
          pick(show, got.episode)
          return
        }
      } else {
        headerLinkNotFound = parsed
        headerPendingEnter = false
      }
      pickerOpen = true
    } catch {
      if (seq !== headerSearchSeq || query.trim() !== q) return
      searchFailed = true
      headerSearchDoneFor = q
      headerPendingEnter = false
      pickerOpen = true
    } finally {
      if (seq === headerSearchSeq) searching = false
    }
  }

  async function executeHeaderSearch (q) {
    const seq = ++headerSearchSeq
    searching = true
    searchFailed = false
    headerLinkMatch = null
    headerLinkNotFound = null
    try {
      const res = await searchShows(q, webState)
      if (seq !== headerSearchSeq || query.trim() !== q) return
      shows = res
      headerSearchDoneFor = q
      if (headerPendingEnter) {
        headerPendingEnter = false
        if (res.length) {
          pickerOpen = false
          pick(res[0])
          return
        }
      }
      pickerOpen = true
    } catch {
      if (seq !== headerSearchSeq || query.trim() !== q) return
      shows = []
      headerSearchDoneFor = q
      searchFailed = true
      headerPendingEnter = false
      pickerOpen = true
    } finally {
      if (seq === headerSearchSeq) searching = false
    }
  }

  let searchTimer = null
  function onHeaderQuery () {
    clearTimeout(searchTimer)
    activePick = -1
    headerPendingEnter = false
    searchFailed = false
    headerLinkMatch = null
    headerLinkNotFound = null
    const q = query.trim()
    if (!q) {
      shows = []
      pickerOpen = false
      searching = false
      headerSearchDoneFor = ''
      return
    }
    const parsed = parseAnimeSiteLink(q)
    if (parsed) {
      shows = []
      if (parsed.anilistId) {
        pickerOpen = true
        searching = false
        headerSearchDoneFor = q
        return
      }
      executeHeaderLinkResolve(q, parsed)
      return
    }
    if (headerSearchDoneFor !== q) shows = []
    searching = true
    pickerOpen = true
    searchTimer = setTimeout(() => executeHeaderSearch(q), 240)
  }

  function onHeaderKeydown (e) {
    if (e.key === 'Escape') {
      pickerOpen = false
      headerPendingEnter = false
      e.currentTarget.blur()
      return
    }
    if (e.key === 'ArrowDown' && shows.length) {
      e.preventDefault()
      pickerOpen = true
      activePick = (activePick + 1) % shows.length
      return
    }
    if (e.key === 'ArrowUp' && shows.length) {
      e.preventDefault()
      pickerOpen = true
      activePick = activePick <= 0 ? shows.length - 1 : activePick - 1
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      const q = query.trim()
      if (!q) return
      const parsed = parseAnimeSiteLink(q)
      if (parsed) {
        if (parsed.anilistId) {
          pickerOpen = false
          pick({ id: parsed.anilistId }, parsed.episode)
          return
        }
        if (headerLinkMatch && headerSearchDoneFor === q) {
          pickerOpen = false
          pick(headerLinkMatch.show, headerLinkMatch.episode)
          return
        }
        headerPendingEnter = true
        if (!searching) executeHeaderLinkResolve(q, parsed)
        return
      }
      if (headerSearchDoneFor === q && shows.length) {
        pickerOpen = false
        pick(shows[activePick >= 0 ? activePick : 0])
      } else {
        clearTimeout(searchTimer)
        headerPendingEnter = true
        executeHeaderSearch(q)
      }
    }
  }

  async function openApiPage (sub = 'api', { replaceUrl = false } = {}) {
    runId++
    pickSeq++
    apiView = true
    apiTab = sub === 'rss' ? 'rss' : 'api'
    pickerOpen = false
    epGridOpen = false
    prefsOpen = false
    const targetHash = apiTab === 'rss' ? '#/api/rss' : '#/api'
    if (location.hash !== targetHash) {
      if (replaceUrl) history.replaceState(null, '', `${location.pathname}${location.search}${targetHash}`)
      else history.pushState(null, '', `${location.pathname}${location.search}${targetHash}`)
    }
    if (!ApiRssPageComp) {
      try {
        const mod = await import('./ApiRssPage.svelte')
        ApiRssPageComp = mod.default
      } catch {
        showToast('Could not load API & RSS page. Reload and try again.')
      }
    }
  }

  function goHome () {
    runId++
    pickSeq++
    apiView = false
    media = null
    view = null
    tab = 'main'
    tabWasAuto = false
    autoTabNotice = ''
    pendingPick = null
    state = 'idle'
    errorTitle = ''
    errorText = ''
    lookingInfo = null
    filterText = ''
    query = ''
    shows = []
    pickerOpen = false
    epGridOpen = false
    prefsOpen = false
    if (location.hash) history.pushState(null, '', location.pathname + location.search)
  }

  function confirmAdultGate () {
    if (!adultGate) return
    const target = adultGate
    adultConfirmed = true
    setAdultConfirmed(true)
    adultGate = null
    pick(target.show, target.ep, { fromRecent: target.fromRecent, replaceUrl: target.replaceUrl })
  }

  function cancelAdultGate () {
    adultGate = null
    if (!media && location.hash) goHome()
  }

  function hideAdultFromGate () {
    adultGate = null
    updatePrefs({}, { adult: 'none' })
    if (!media && location.hash) goHome()
    showToast('Adult titles hidden in Preferences')
  }

  async function pick (show, ep = null, { fromRecent = false, replaceUrl = false } = {}) {
    if (!adultConfirmed && isAdultMedia(show)) {
      pickerOpen = false
      epGridOpen = false
      adultGate = {
        show,
        ep,
        fromRecent,
        replaceUrl,
        title: show?.title ? displayTitle(show, webState) : ''
      }
      return
    }
    const seq = ++pickSeq
    apiView = false
    adultGate = null
    pendingPick = { id: show.id, ep, fromRecent }
    pickerOpen = false
    activePick = -1
    filterText = ''
    query = ''
    lookingInfo = null
    epGridOpen = false
    coverBroken = false
    if (media?.id !== show.id) {
      media = null
      view = null
      tab = 'main'
      tabWasAuto = false
    }
    isRefreshing = false
    state = 'loading'
    errorTitle = ''
    errorText = ''
    try {
      const fetched = await fetchMedia(show.id)
      if (seq !== pickSeq) return
      if (!fetched) {
        media = null
        view = null
        pendingPick = null
        state = 'error'
        errorTitle = 'Show not found'
        errorText = `AniList has no anime with ID ${show.id}.`
        return
      }
      if (!adultConfirmed && isAdultMedia(fetched)) {
        media = null
        view = null
        pendingPick = null
        state = 'idle'
        adultGate = {
          show: fetched,
          ep,
          fromRecent,
          replaceUrl,
          title: displayTitle(fetched, webState)
        }
        return
      }
      media = fetched
      const fetchedAired = Math.max(0, latestAiredEpisode(fetched) || 0)
      const fetchedCap = Math.max(1, Number(fetched.episodes) || fetchedAired || 1)
      // Smart episode default: airing shows open latest aired episode; finished/other shows start at Episode 1.
      const defaultEp = fetched.status === 'RELEASING' ? Math.max(1, fetchedAired || 1) : 1
      const requested = ep != null ? Math.max(1, Math.floor(Number(ep) || 1)) : defaultEp
      // Keep ahead-of-AniList recent arrivals up to +2; clamp wild URL episodes cleanly.
      const maxAllowed = fetched.episodes
        ? (fromRecent ? fetchedCap + 2 : fetchedCap)
        : Math.max(fetchedAired + 2, 2000)
      const clamped = Math.min(maxAllowed, requested)
      // Only replace history when an explicit out-of-range episode was clamped (in-app picks push so Back returns to Browse).
      const wasNormalized = ep != null && clamped !== requested
      episode = clamped
      pendingPick = null
      await run({ replaceUrl: replaceUrl || wasNormalized })
    } catch {
      if (seq !== pickSeq) return
      state = 'error'
      errorTitle = 'Could not load show'
      errorText = 'AniList is not answering right now. Try again in a moment.'
    }
  }

  async function run ({ fresh = false, keepView = false, replaceUrl = false } = {}) {
    if (!media) return
    const id = ++runId
    isRefreshing = keepView && !!view
    if (tabWasAuto) {
      tab = 'main'
      tabWasAuto = false
    }
    if (!isRefreshing) {
      view = null
      state = 'loading'
    }
    lookingInfo = null
    errorTitle = ''
    errorText = ''
    const targetHash = `#/${media.id}/${episode}`
    if (location.hash !== targetHash) {
      if (replaceUrl) history.replaceState(null, '', `${location.pathname}${location.search}${targetHash}`)
      else history.pushState(null, '', `${location.pathname}${location.search}${targetHash}`)
    }
    try {
      const got = await episodeReleases(media, episode, webState, {
        fresh,
        stillWanted: () => id === runId,
        onLooking: (info) => { if (id === runId) lookingInfo = info }
      })
      if (id !== runId) return
      view = got
      lookingInfo = null
      isRefreshing = false
      autoTabNotice = ''
      // When Recommended is empty on an aired episode and exactly one non-raw tab has releases (e.g. Other language),
      // land directly on that release instead of an empty tab, with an honest one-line explanation above it.
      if (tab === 'main' && !isUnaired && (got.status === 'ok' || got.status === 'none')) {
        const l = got.list
        const mainEmpty = !(l?.results?.length || l?.unmeasuredResults?.length)
        if (mainEmpty) {
          const candidates = [
            ['usenet', l?.usenetResults?.length || 0, 'Only Usenet releases were found'],
            ['private', l?.privateResults?.length || 0, 'Only private-tracker releases were found (no public download link available)'],
            ['foreign', l?.foreignResults?.length || 0, (l?.foreignResults?.length || 0) === 1 ? 'The only release found is in another language' : `The ${l?.foreignResults?.length} releases found are in another language`],
            ['possible', l?.possibleResults?.length || 0, isSingleEntry ? 'Found releases could not be confirmed for this title — check the filename before downloading' : 'Found releases could not be confirmed for this episode — check the filename before downloading'],
            ['dead', l?.deadResults?.length || 0, (l?.deadResults?.length || 0) === 1 ? 'The only release found has no active seeders' : `The ${l?.deadResults?.length} releases found have no active seeders`]
          ].filter(([, count]) => count > 0)
          if (candidates.length === 1) {
            tab = /** @type {string} */ (candidates[0][0])
            tabWasAuto = true
            const reasonText = String(candidates[0][2])
            autoTabNotice = `No recommended releases${isSingleEntry ? '' : ` for episode ${episode}`} — ${reasonText.charAt(0).toLowerCase()}${reasonText.slice(1)}.`
          }
        }
      }
      state = 'done'
    } catch {
      if (id !== runId) return
      lookingInfo = null
      isRefreshing = false
      state = 'error'
      errorTitle = 'Could not load releases'
      errorText = 'The release index did not answer. Check your connection and try again.'
    }
  }

  function selectEpisode (n, inputEl = null) {
    const raw = String(n ?? '').trim()
    const num = Number(raw)
    if (!raw || !Number.isFinite(num)) {
      if (inputEl) inputEl.value = String(episode)
      epGridOpen = false
      return
    }
    const next = Math.min(maxEpisode, Math.max(1, Math.floor(num)))
    if (inputEl) inputEl.value = String(next)
    epGridOpen = false
    if (next !== episode) {
      episode = next
      run()
    }
  }

  function retryError () {
    if (pendingPick) pick({ id: pendingPick.id }, pendingPick.ep, { fromRecent: pendingPick.fromRecent, replaceUrl: true })
    else if (media) run({ fresh: true })
    else goHome()
  }

  function prefersReducedMotion () {
    return !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  }

  function selectTab (id, { focus = false } = {}) {
    tab = id
    tabWasAuto = false
    autoTabNotice = ''
    tick().then(() => {
      if (id === 'main' && tabsEl) {
        tabsEl.scrollTo({ left: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
      }
      const btn = tabsEl?.querySelector(`[data-tab="${id}"]`)
      if (btn) {
        if (id !== 'main') btn.scrollIntoView({ inline: 'center', block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
        if (focus) btn.focus({ preventScroll: true })
      }
    })
  }

  function onTabKeydown (e) {
    if (!tabs.length) return
    const idx = tabs.findIndex((t) => t.id === tab)
    let nextIdx = -1
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length
    else if (e.key === 'Home') nextIdx = 0
    else if (e.key === 'End') nextIdx = tabs.length - 1
    if (nextIdx >= 0) {
      e.preventDefault()
      selectTab(tabs[nextIdx].id, { focus: true })
    }
  }

  function openAllReleasesTab () {
    selectTab('raw')
    tick().then(() => {
      tabsEl?.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'nearest' })
    })
  }

  function updatePrefs (patchSeasonal = {}, patchApp = {}) {
    const affectsRank = Object.keys(patchSeasonal).length > 0 || 'preferDubs' in patchApp
    webState = {
      seasonal: { ...webState.seasonal, ...patchSeasonal },
      app: { ...webState.app, ...patchApp }
    }
    saveWebSettings(webState)
    if (media && affectsRank) run({ keepView: true })
  }

  function onGroupsChange () {
    const groups = groupsText.split(',').map((g) => g.trim()).filter(Boolean)
    const prev = (webState.seasonal.groups || []).join(', ')
    if (groups.join(', ') === prev) return
    updatePrefs({ groups })
  }

  function closePrefs ({ restoreFocus = false } = {}) {
    if (!prefsOpen) return
    onGroupsChange()
    prefsOpen = false
    if (restoreFocus) prefsBtnEl?.focus({ preventScroll: true })
  }

  function togglePrefs () {
    if (prefsOpen) {
      closePrefs()
    } else {
      prefsOpen = true
      tick().then(() => {
        prefsPopEl?.querySelector('.prefs-fields select, .prefs-fields input')?.focus({ preventScroll: true })
      })
    }
  }

  function resetPrefs () {
    webState = defaultWebState()
    groupsText = (webState.seasonal.groups || []).join(', ')
    saveWebSettings(webState)
    if (media) run({ keepView: true })
  }

  async function openMirrors (row) {
    if (!row) return
    if (!MirrorsModalComp) {
      try {
        const mod = await import('./MirrorsModal.svelte')
        MirrorsModalComp = mod.default
      } catch {
        mirrorFor = null
        showToast('Could not open website links. Reload the page and try again.')
        return
      }
    }
    mirrorFor = row
  }

  async function copyWithToast (text, okLabel) {
    const ok = await copyToClipboard(text)
    showToast(ok ? okLabel : 'Could not copy to clipboard')
  }

  function onMagnetClick () {
    const isCoarse = window.matchMedia?.('(pointer: coarse)').matches
    showToast(isCoarse
      ? 'Opening in your torrent app… Nothing opened? Tap ⋯ to copy the magnet.'
      : 'Opening in your torrent app… Nothing opened? Right-click to copy the magnet.',
      5000
    )
  }

  // ---- Full-page custom context menu builders ----
  function buildRowMenu (row, { isPrivate = false } = {}) {
    const title = row.served?.displayName || row.title || 'Release'
    const grp = row.served?.groupName || row.privateTracker || ''
    const header = grp ? { title: grp, sub: title } : { title }
    const pageUrl = releasePageUrl(row)

    if (isPrivate || row.privateTracker) {
      const items = []
      if (pageUrl) items.push({ label: 'Open listing page', action: () => window.open(pageUrl, '_blank', 'noopener,noreferrer') })
      items.push({ label: 'Copy release title', action: () => copyWithToast(row.title || title, 'Release title copied') })
      return { header, items }
    }

    if (row.kind === 'nzb') {
      const nzbId = row.nzb?.id ? String(row.nzb.id) : ''
      const idx = friendlyNzbIndexer(row)
      const items = [
        { label: 'Open listing page', disabled: !pageUrl, action: () => pageUrl && window.open(pageUrl, '_blank', 'noopener,noreferrer') },
        { label: idx ? `Copy ${idx} post ID` : 'Copy post ID', disabled: !nzbId, action: () => copyWithToast(nzbId, idx ? `${idx} post ID copied` : 'Post ID copied') },
        { sep: true },
        { label: 'Copy release title', action: () => copyWithToast(row.title || title, 'Release title copied') }
      ]
      return { header, items }
    }

    const magnet = magnetUriOf(row)
    const torrent = torrentUrlOf(row)
    const hash = /^[0-9a-f]{40}$/i.test(String(row.hash || '')) ? row.hash : ''
    const canMirrors = !!(hash || row.mirrors?.length || row.toshoUrl)

    const items = [
      { label: 'Open magnet', disabled: !magnet, action: () => { if (magnet) { location.href = magnet; onMagnetClick() } } },
      { label: 'Copy magnet', disabled: !magnet, action: () => copyWithToast(magnet, 'Magnet copied') },
      { sep: true },
      { label: 'Download .torrent', disabled: !torrent, action: () => torrent && window.open(torrent, '_blank', 'noopener,noreferrer') },
      { label: 'Copy .torrent link', disabled: !torrent, action: () => copyWithToast(torrent, '.torrent link copied') },
      { label: 'Website links…', disabled: !canMirrors, action: () => openMirrors(row) },
      { label: 'Open listing page', disabled: !pageUrl, action: () => pageUrl && window.open(pageUrl, '_blank', 'noopener,noreferrer') },
      { sep: true },
      { label: 'Copy release title', action: () => copyWithToast(row.title || title, 'Release title copied') },
      { label: 'Copy infohash', disabled: !hash, action: () => copyWithToast(hash, 'Infohash copied') }
    ]
    return { header, items }
  }

  function openRowMenu (row, x, y, opts = {}) {
    ctxMenu = { x, y, alignRight: !!opts.alignRight, focusFirst: !!opts.focusFirst, ...buildRowMenu(row, opts) }
  }

  function pointInSelection (x, y) {
    const sel = window.getSelection?.()
    if (!sel || sel.isCollapsed || !sel.toString().trim()) return null
    try {
      for (let i = 0; i < sel.rangeCount; i++) {
        const rects = sel.getRangeAt(i).getClientRects()
        for (const r of rects) {
          if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) {
            return sel.toString()
          }
        }
      }
    } catch {}
    return null
  }

  function onGlobalContextMenu (e) {
    const target = /** @type {HTMLElement | null} */ (e.target)
    if (!target || target.closest('.ctx-layer')) return

    const isCoarse = window.matchMedia?.('(pointer: coarse)').matches
    // Keyboard context menu (Shift+F10 / ContextMenu key) sends pointerType '' or button -1/65535 or (0,0); touch long-press sends pointerType 'touch' with real coords.
    const isKeyboard = (e.clientX === 0 && e.clientY === 0) ||
      e.button < 0 ||
      e.button === 65535 ||
      (typeof PointerEvent !== 'undefined' && e instanceof PointerEvent && e.pointerType === '') ||
      (Date.now() - lastKeyContextAt < 400)

    // Shift + right-click (including macOS Shift + Ctrl + click) bypasses to native browser menu; Shift+F10 still opens custom menu.
    if (e.shiftKey && !isKeyboard) return
    let x = e.clientX
    let y = e.clientY
    if (isKeyboard && document.activeElement) {
      const r = document.activeElement.getBoundingClientRect()
      x = r.left + Math.min(24, r.width / 2)
      y = r.bottom + 4
    }

    // Number inputs keep the native menu so spinbuttons/paste stay predictable
    if (target.closest('input[type="number"]')) return

    // 1. Text / search inputs & textareas only (skip on coarse touch so native editing works)
    const input = target.closest('input[type="text"], input[type="search"], textarea')
    if (input && !input.hasAttribute('disabled') && !input.hasAttribute('readonly')) {
      if (isCoarse) return
      e.preventDefault()
      const el = /** @type {HTMLInputElement} */ (input)
      const hasSel = (el.selectionEnd ?? 0) > (el.selectionStart ?? 0)
      const selected = hasSel ? el.value.slice(el.selectionStart, el.selectionEnd) : ''
      const pasteKey = isMac() ? 'Cmd+V' : 'Ctrl+V'
      ctxMenu = {
        x, y, focusFirst: isKeyboard,
        items: [
          {
            label: 'Cut',
            disabled: !hasSel,
            action: async () => {
              if (!hasSel) return
              const selStart = el.selectionStart
              const selEnd = el.selectionEnd
              if (!(await copyToClipboard(selected))) {
                showToast('Could not copy to clipboard')
                return
              }
              el.focus()
              if (selStart != null && selEnd != null) el.setSelectionRange(selStart, selEnd)
              if (!document.execCommand?.('delete')) {
                el.setRangeText('', selStart ?? 0, selEnd ?? 0, 'start')
              }
              el.dispatchEvent(new Event('input', { bubbles: true }))
              el.dispatchEvent(new Event('change', { bubbles: true }))
              showToast('Cut to clipboard')
            }
          },
          { label: 'Copy', disabled: !hasSel, action: () => copyWithToast(selected, 'Copied') },
          {
            label: 'Paste',
            action: async () => {
              el.focus()
              try {
                if (navigator.clipboard?.readText) {
                  const text = await navigator.clipboard.readText()
                  el.focus()
                  if (!document.execCommand?.('insertText', false, text)) {
                    el.setRangeText(text, el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length, 'end')
                  }
                  el.dispatchEvent(new Event('input', { bubbles: true }))
                  el.dispatchEvent(new Event('change', { bubbles: true }))
                  return
                }
              } catch {}
              el.focus()
              showToast(`Press ${pasteKey} to paste`)
            }
          },
          { sep: true },
          { label: 'Select all', disabled: !el.value, action: () => { el.focus(); el.select() } }
        ]
      }
      return
    }

    // 2. Selected text (only when click landed on plain selected text, NOT on a link/button/show card; skip on coarse touch)
    const onInteractiveTarget = !!target.closest('a, button, [data-ctx-show]')
    if (!isCoarse && !isKeyboard && !onInteractiveTarget) {
      const selText = pointInSelection(x, y)
      if (selText) {
        e.preventDefault()
        ctxMenu = {
          x, y,
          items: [
            { label: 'Copy', action: () => copyWithToast(selText, 'Copied') },
            { label: 'Select all', action: () => { const r = document.createRange(); r.selectNodeContents(document.body); const s = window.getSelection(); s.removeAllRanges(); s.addRange(r) } }
          ]
        }
        return
      }
    }

    // 3. Release row / Magnet link / Raw table row
    const rowEl = target.closest('[data-row-key]')
    if (rowEl) {
      const row = rowLookup.get(rowEl.getAttribute('data-row-key') || '')
      if (row) {
        e.preventDefault()
        openRowMenu(row, x, y, { isPrivate: rowEl.classList.contains('is-private') || !!row.privateTracker, focusFirst: isKeyboard })
        return
      }
    }

    // 4. Show card / Recent arrival / Search suggestion
    const showEl = target.closest('[data-ctx-show]')
    if (showEl) {
      const showId = Number(showEl.getAttribute('data-ctx-show'))
      const epAttr = showEl.getAttribute('data-ctx-ep')
      const epNum = epAttr ? Number(epAttr) : null
      const title = showEl.getAttribute('data-ctx-title') || `Show #${showId}`
      if (showId > 0) {
        e.preventDefault()
        const url = `${location.origin}${location.pathname}${location.search}#/${showId}${epNum ? `/${epNum}` : ''}`
        ctxMenu = {
          x, y, focusFirst: isKeyboard,
          header: { title, sub: epNum ? `Episode ${epNum}` : undefined },
          items: [
            { label: epNum ? `Open episode ${epNum}` : 'Open show', action: () => pick({ id: showId }, epNum, { fromRecent: epNum != null }) },
            { label: 'Open in new tab', action: () => window.open(url, '_blank', 'noopener,noreferrer') },
            { sep: true },
            { label: 'Copy link', action: () => copyWithToast(url, 'Link copied') }
          ]
        }
        return
      }
    }

    // On coarse touch devices, never hijack links or plain page background (preserve native long-press text selection & link sheets)
    if (isCoarse) return

    // 5. External link (AniList, MyAnimeList, mirrors, footer, etc.)
    const linkEl = target.closest('a[href^="http"]')
    if (linkEl) {
      const href = linkEl.getAttribute('href')
      if (href) {
        e.preventDefault()
        ctxMenu = {
          x, y, focusFirst: isKeyboard,
          items: [
            { label: 'Open link in new tab', action: () => window.open(href, '_blank', 'noopener,noreferrer') },
            { label: 'Copy link address', action: () => copyWithToast(href, 'Link copied') }
          ]
        }
        return
      }
    }

    // 6. Page background
    e.preventDefault()
    const inOverlay = !!mirrorFor || !!adultGate || !!target.closest('.prefs-pop, .dialog, .ep-pop, .backdrop, .sheet-backdrop')
    const items = []
    if (media && !inOverlay) {
      items.push({ label: 'Refresh releases', action: () => run({ fresh: true }) })
    }
    items.push({ label: 'Copy page link', action: () => copyWithToast(location.href, 'Page link copied') })
    if (!inOverlay) {
      items.push({ label: prefsOpen ? 'Close preferences' : 'Preferences', action: togglePrefs })
    }
    ctxMenu = { x, y, focusFirst: isKeyboard, items, hint: 'Shift + right-click for browser menu' }
  }

  function fromHash () {
    const apiMatch = /^#\/api(?:\/(rss))?\/?$/i.exec(location.hash)
    if (apiMatch) {
      openApiPage(apiMatch[1] ? 'rss' : 'api', { replaceUrl: true })
      return
    }
    const m = /^#\/(\d+)(?:\/(\d+))?/.exec(location.hash)
    if (!m) {
      if (apiView || media || state !== 'idle') goHome()
      return
    }
    apiView = false
    const id = Number(m[1])
    const ep = m[2] ? Number(m[2]) : null
    if (media?.id === id && (ep == null || ep === episode)) return
    pick({ id }, ep, { replaceUrl: true })
  }

  function onGlobalClick (e) {
    const t = e.target
    if (t?.closest?.('.ctx-layer')) return
    if (!t?.closest?.('.hdr-search')) pickerOpen = false
    if (!t?.closest?.('.ep-grid-wrap')) epGridOpen = false
    if (!t?.closest?.('.prefs-wrap')) closePrefs()
  }

  function onGlobalKeydown (e) {
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      lastKeyContextAt = Date.now()
      return
    }
    if (e.key === 'Escape') {
      if (ctxMenu) return
      if (adultGate) { cancelAdultGate(); return }
      if (prefsOpen) closePrefs({ restoreFocus: true })
      if (epGridOpen) {
        epGridOpen = false
        epGridBtnEl?.focus({ preventScroll: true })
      }
      if (pickerOpen) pickerOpen = false
      return
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = document.activeElement?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      e.preventDefault()
      if (headerSearchInput) headerSearchInput.focus()
      else if (landingSearchInput) landingSearchInput.focus()
    }
  }

  onMount(() => {
    fromHash()
    window.addEventListener('hashchange', fromHash)
    document.addEventListener('click', onGlobalClick)
    document.addEventListener('contextmenu', onGlobalContextMenu)
    window.addEventListener('keydown', onGlobalKeydown)
    return () => {
      window.removeEventListener('hashchange', fromHash)
      document.removeEventListener('click', onGlobalClick)
      document.removeEventListener('contextmenu', onGlobalContextMenu)
      window.removeEventListener('keydown', onGlobalKeydown)
    }
  })

  $: headerDirectLink = parseAnimeSiteLink(query)
</script>

<div class='shell'>
  <header class='topbar'>
    <div class='wrap topbar-inner'>
      <button type='button' class='brand' on:click={goHome} title='Anime Release Index'>
        <svg class='brand-mark' viewBox='0 0 32 32' width='26' height='26' aria-hidden='true'>
          <rect width='32' height='32' rx='8' fill='#26272c' />
          <rect x='7' y='8' width='18' height='3.2' rx='1.6' fill='#ecebe7' />
          <rect x='7' y='14.4' width='12' height='3.2' rx='1.6' fill='#adada9' />
          <rect x='7' y='20.8' width='7' height='3.2' rx='1.6' fill='#7c7d82' />
        </svg>
        <span class='brand-name'>Anime Release Index</span>
      </button>

      {#if apiView || media || state === 'error' || state === 'loading'}
        <div class='hdr-search'>
          <svg class='hdr-search-ic' viewBox='0 0 18 18' width='15' height='15' fill='none' stroke='currentColor' stroke-width='1.7' aria-hidden='true'>
            <circle cx='8' cy='8' r='5.4' /><path d='m12.2 12.2 3.5 3.5' stroke-linecap='round' />
          </svg>
          <input
            bind:this={headerSearchInput}
            type='search'
            role='combobox'
            aria-expanded={pickerOpen}
            aria-controls={pickerOpen ? 'header-suggestions' : undefined}
            aria-activedescendant={pickerOpen && activePick >= 0 ? `hdr-sug-${activePick}` : undefined}
            aria-autocomplete='list'
            placeholder='Search anime or paste AniList, MAL, AniDB, or Kitsu link…'
            bind:value={query}
            on:input={onHeaderQuery}
            on:keydown={onHeaderKeydown}
            on:focus={() => { if (query.trim() && (shows.length || headerDirectLink || headerLinkMatch || headerLinkNotFound || headerSearchDoneFor || searchFailed)) pickerOpen = true }}
            aria-label='Search anime'
            autocomplete='off'
            spellcheck='false'
          />
          {#if pickerOpen}
            <ul id='header-suggestions' class='hdr-sugg' role='listbox'>
              {#if headerDirectLink?.anilistId}
                <li role='presentation'>
                  <a
                    href='#/{headerDirectLink.anilistId}{headerDirectLink.episode ? `/${headerDirectLink.episode}` : ''}'
                    role='option'
                    aria-selected='true'
                    class='hdr-sugg-item active'
                    data-ctx-show={headerDirectLink.anilistId}
                    data-ctx-ep={headerDirectLink.episode || undefined}
                    data-ctx-title='AniList show #{headerDirectLink.anilistId}'
                    on:click={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pick({ id: headerDirectLink.anilistId }, headerDirectLink.episode) } }}
                  >
                    <span>Open AniList show #{headerDirectLink.anilistId}{headerDirectLink.episode ? ` — Episode ${headerDirectLink.episode}` : ''}</span>
                  </a>
                </li>
              {:else if headerLinkMatch}
                {@const matchedShow = headerLinkMatch.show}
                {@const matchedTitle = matchedShow?.title ? displayTitle(matchedShow, webState) : `AniList show #${matchedShow.id}`}
                <li role='presentation'>
                  <a
                    href='#/{matchedShow.id}{headerLinkMatch.episode ? `/${headerLinkMatch.episode}` : ''}'
                    role='option'
                    aria-selected='true'
                    class='hdr-sugg-item active'
                    data-ctx-show={matchedShow.id}
                    data-ctx-ep={headerLinkMatch.episode || undefined}
                    data-ctx-title={matchedTitle}
                    on:click={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pick(matchedShow, headerLinkMatch.episode) } }}
                  >
                    {#if matchedShow.coverImage?.medium && !headerBrokenCovers[matchedShow.id]}
                      <img src={matchedShow.coverImage.medium} alt='' on:error={() => { headerBrokenCovers = { ...headerBrokenCovers, [matchedShow.id]: true } }} />
                    {:else}
                      <span class='s-ph' style='background: {matchedShow.coverImage?.color || "#303138"}'>{matchedTitle.charAt(0).toUpperCase() || '?'}</span>
                    {/if}
                    <span class='s-tx'>
                      <span class='s-title'>{matchedTitle}</span>
                      <span class='s-meta'>Matched from {headerLinkMatch.link.label}{headerLinkMatch.episode ? ` · Episode ${headerLinkMatch.episode}` : ''}</span>
                    </span>
                  </a>
                </li>
              {:else if headerDirectLink && searching}
                <li class='hdr-sugg-empty'>Matching {headerDirectLink.label} link via ani.zip…</li>
              {:else if headerLinkNotFound}
                <li class='hdr-sugg-empty'>Couldn’t match that {headerLinkNotFound.label} link to an AniList entry. Try searching by title.</li>
              {:else if searchFailed}
                <li class='hdr-sugg-empty'>Search isn’t answering right now. Try again in a moment.</li>
              {:else if shows.length}
                {#each shows as s, i (s.id)}
                  {@const t = displayTitle(s, webState)}
                  <li role='presentation'>
                    <a
                      id='hdr-sug-{i}'
                      href='#/{s.id}'
                      role='option'
                      aria-selected={i === activePick}
                      class='hdr-sugg-item'
                      class:active={i === activePick}
                      data-ctx-show={s.id}
                      data-ctx-title={t}
                      on:click={(e) => { if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); pick(s) } }}
                    >
                      {#if s.coverImage?.medium && !headerBrokenCovers[s.id]}
                        <img src={s.coverImage.medium} alt='' on:error={() => { headerBrokenCovers = { ...headerBrokenCovers, [s.id]: true } }} />
                      {:else}
                        <span class='s-ph' style='background: {s.coverImage?.color || "#303138"}'>{t.charAt(0).toUpperCase() || '?'}</span>
                      {/if}
                      <span class='s-tx'>
                        <span class='s-title'>{t}</span>
                        <span class='s-meta'>{[formatShowType(s.format), s.seasonYear, s.episodes ? `${s.episodes} ${s.episodes === 1 ? 'episode' : 'episodes'}` : ''].filter(Boolean).join(', ')}</span>
                      </span>
                    </a>
                  </li>
                {/each}
              {:else if searching && !shows.length}
                <li class='hdr-sugg-empty'>Searching…</li>
              {:else if !searching && headerSearchDoneFor}
                <li class='hdr-sugg-empty'>No anime titled “{headerSearchDoneFor}”. Check the spelling, or paste a link from AniList, MAL, AniDB, or Kitsu.</li>
              {/if}
            </ul>
          {/if}
        </div>
      {/if}

      <div class='topbar-right'>
        <a
          href='#/api'
          class='nav-link'
          class:active={apiView}
          on:click|preventDefault={() => openApiPage('api')}
        >
          API &amp; RSS
        </a>

        <div class='prefs-wrap'>
        <button
          bind:this={prefsBtnEl}
          type='button'
          class='prefs-btn'
          class:open={prefsOpen}
          aria-expanded={prefsOpen}
          on:click={togglePrefs}
        >
          <svg viewBox='0 0 16 16' width='15' height='15' fill='none' stroke='currentColor' stroke-width='1.5' stroke-linecap='round' aria-hidden='true'>
            <path d='M2.5 4.5h11M2.5 8h11M2.5 11.5h11' /><circle cx='6' cy='4.5' r='1.5' fill='#26272c' /><circle cx='10.5' cy='8' r='1.5' fill='#26272c' /><circle cx='7.5' cy='11.5' r='1.5' fill='#26272c' />
          </svg>
          <span>Preferences</span>
          {#if customCount}<span class='prefs-count'>{customCount}</span>{/if}
        </button>

        {#if prefsOpen}
          <div class='sheet-backdrop' role='presentation' on:click|stopPropagation={() => closePrefs({ restoreFocus: true })}></div>
          <div bind:this={prefsPopEl} class='prefs-pop' role='dialog' aria-label='Preferences'>
            <div class='prefs-head'>
              <span class='prefs-title'>Preferences</span>
              <div class='prefs-head-acts'>
                {#if customCount}
                  <button type='button' class='reset-link' on:click={resetPrefs}>Reset to defaults</button>
                {/if}
                <button type='button' class='sheet-close' aria-label='Close preferences' on:click={() => closePrefs({ restoreFocus: true })}>
                  <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' aria-hidden='true'><path d='m4 4 8 8M12 4l-8 8' /></svg>
                </button>
              </div>
            </div>

            <div class='prefs-fields'>
              <label class='p-field'>
                <span>Video quality</span>
                <select value={webState.seasonal.resolution ?? '1080'} on:change={(e) => updatePrefs({ resolution: e.currentTarget.value })}>
                  {#each RESOLUTIONS as [value, label]}<option {value}>{label}</option>{/each}
                </select>
              </label>

              <label class='p-field'>
                <span>File size</span>
                <select value={webState.seasonal.autoGrabSize ?? 'standard'} on:change={(e) => updatePrefs({ autoGrabSize: e.currentTarget.value })}>
                  {#each SIZE_OPTIONS as [value, label]}<option {value}>{label}</option>{/each}
                </select>
              </label>

              <label class='p-field'>
                <span>Show titles in</span>
                <select value={webState.app.titleLang} on:change={(e) => updatePrefs({}, { titleLang: e.currentTarget.value })}>
                  <option value='romaji'>Romaji</option>
                  <option value='english'>English</option>
                </select>
              </label>

              <label class='p-field'>
                <span>Favorite groups (comma separated)</span>
                <input
                  type='text'
                  bind:value={groupsText}
                  on:change={onGroupsChange}
                  on:keydown={(e) => { if (e.key === 'Enter') { onGroupsChange(); e.currentTarget.blur() } }}
                  placeholder='SubsPlease, Erai-raws, ASW'
                />
              </label>

              <label class='p-check'>
                <input type='checkbox' checked={webState.app.preferDubs} on:change={(e) => updatePrefs({}, { preferDubs: e.currentTarget.checked })} />
                <span>Prefer English dubs</span>
              </label>

              <label class='p-check'>
                <input type='checkbox' checked={webState.app.adult === 'hentai'} on:change={(e) => updatePrefs({}, { adult: e.currentTarget.checked ? 'hentai' : 'none' })} />
                <span>Show adult titles</span>
              </label>
            </div>
          </div>
        {/if}
      </div>
      </div>
    </div>
  </header>

  <main class='wrap main' data-state={state} data-status={view?.status || ''}>
    {#if apiView}
      {#if ApiRssPageComp}
        <svelte:component this={ApiRssPageComp} initialTab={apiTab} onBack={goHome} onToast={showToast} />
      {:else}
        <p class='list-note'>Loading API &amp; RSS reference…</p>
      {/if}
    {:else if !media && state === 'idle'}
      <BrowseHome {webState} {adultConfirmed} onPickShow={(show, ep) => pick(show, ep, { fromRecent: ep != null })} bind:searchInputEl={landingSearchInput} />
    {:else}
      {#if media}
        {#if media.bannerImage || media.coverImage?.large}
          <div class='show-wash' aria-hidden='true'>
            <img src={media.bannerImage || media.coverImage.large} alt='' />
          </div>
        {/if}

        <section class='show-head'>
          <div class='show-cover-wrap' style='background: {media.coverImage?.color || "#26272c"}'>
            {#if (media.coverImage?.large || media.coverImage?.medium) && !coverBroken}
              <img class='show-cover' src={media.coverImage.large || media.coverImage.medium} alt='' on:error={() => { coverBroken = true }} />
            {:else}
              <span class='cover-init'>{primaryTitle.charAt(0).toUpperCase() || '?'}</span>
            {/if}
          </div>

          <div class='show-tx'>
            <button type='button' class='back-link' on:click={goHome}>
              <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
                <path d='M10 3.5 5.5 8 10 12.5' />
              </svg>
              Browse
            </button>

            <h1 title={primaryTitle}>{primaryTitle}</h1>
            {#if altTitle}<p class='alt-title'>{altTitle}</p>{/if}

            <div class='show-meta-row'>
              <div class='show-facts'>
                {#if isAiring}
                  <span class='air-chip'>Airing</span>
                {/if}
                <span>{showFactsLine}</span>
              </div>
              <div class='ext-links'>
                <a href='https://anilist.co/anime/{media.id}' target='_blank' rel='noopener noreferrer'>
                  AniList
                  <svg viewBox='0 0 16 16' width='12' height='12' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'>
                    <path d='M6 4h6v6M12 4 5 11' stroke-linecap='round' stroke-linejoin='round' />
                  </svg>
                </a>
                {#if media.idMal}
                  <a href='https://myanimelist.net/anime/{media.idMal}' target='_blank' rel='noopener noreferrer'>
                    MyAnimeList
                    <svg viewBox='0 0 16 16' width='12' height='12' fill='none' stroke='currentColor' stroke-width='1.6' aria-hidden='true'>
                      <path d='M6 4h6v6M12 4 5 11' stroke-linecap='round' stroke-linejoin='round' />
                    </svg>
                  </a>
                {/if}
              </div>
            </div>
          </div>
        </section>

        <div use:observeSticky class='bar-sentinel' aria-hidden='true'></div>
        <div class='bar' class:stuck={barStuck}>
          {#if !isSingleEntry}
            <div class='bar-l'>
              <div class='stepper' role='group' aria-label='Episode'>
                <button type='button' class='step-btn' disabled={episode <= 1} on:click={() => selectEpisode(episode - 1)} aria-label='Previous episode'>
                  <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
                    <path d='M10 3.5 5.5 8 10 12.5' />
                  </svg>
                </button>
                <label class='ep-field'>
                  <span class='ep-word-long'>Episode</span>
                  <span class='ep-word-short'>Ep</span>
                  <input
                    type='number'
                    min='1'
                    max={maxEpisode}
                    value={episode}
                    on:change={(e) => selectEpisode(e.currentTarget.value, e.currentTarget)}
                    on:keydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); selectEpisode(e.currentTarget.value, e.currentTarget); e.currentTarget.blur() } }}
                    aria-label='Episode number'
                  />
                  {#if media.episodes}
                    <span class='ep-of-long'>of {media.episodes}</span>
                    <span class='ep-of-short'>/ {media.episodes}</span>
                  {:else if airedMax > 0}
                    <span class='ep-of-long'>latest {airedMax}</span>
                  {/if}
                </label>
                <button type='button' class='step-btn' disabled={episode >= maxEpisode} on:click={() => selectEpisode(episode + 1)} aria-label='Next episode'>
                  <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
                    <path d='M6 3.5 10.5 8 6 12.5' />
                  </svg>
                </button>
              </div>

              {#if maxEpisode > 1}
                <div class='ep-grid-wrap'>
                  <button bind:this={epGridBtnEl} type='button' class='bar-btn' class:open={epGridOpen} aria-expanded={epGridOpen} on:click={toggleEpGrid}>
                    Episodes
                    <svg viewBox='0 0 16 16' width='12' height='12' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
                      <path d='m4 6 4 4 4-4' />
                    </svg>
                  </button>
                  {#if epGridOpen}
                    <div class='sheet-backdrop' role='presentation' on:click|stopPropagation={() => { epGridOpen = false; epGridBtnEl?.focus({ preventScroll: true }) }}></div>
                    <div class='ep-pop' role='dialog' aria-label='Choose episode'>
                      <div class='ep-sheet-head'>
                        <span>Choose episode</span>
                        <button type='button' class='sheet-close' aria-label='Close episodes' on:click={() => { epGridOpen = false; epGridBtnEl?.focus({ preventScroll: true }) }}>
                          <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.8' stroke-linecap='round' aria-hidden='true'><path d='m4 4 8 8M12 4l-8 8' /></svg>
                        </button>
                      </div>
                      {#if epRanges.length > 1}
                        <div class='ep-ranges'>
                          {#each epRanges as rng, idx}
                            <button type='button' class:active={idx === epRangeIdx} on:click={() => { epRangeIdx = idx }}>
                              {rng.start}–{rng.end}
                            </button>
                          {/each}
                        </div>
                      {/if}
                      <div class='ep-grid'>
                        {#each epNumbers as n}
                          {@const notAired = isAiring && airedMax > 0 && n > airedMax}
                          <button
                            type='button'
                            class:active={n === episode}
                            class:unaired={notAired}
                            aria-current={n === episode ? 'page' : undefined}
                            title={notAired ? 'Not aired yet' : undefined}
                            aria-label={notAired ? `Episode ${n} (not aired yet)` : `Episode ${n}`}
                            on:click={() => selectEpisode(n)}
                          >{n}</button>
                        {/each}
                      </div>
                    </div>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}

          <div class='bar-r'>
            <div class='filter-wrap'>
              <svg viewBox='0 0 16 16' width='14' height='14' fill='none' stroke='currentColor' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
                <path d='M2.5 3.5h11l-4.2 5v4l-2.6-1.3V8.5l-4.2-5z' />
              </svg>
              <input type='search' bind:value={filterText} placeholder='Filter releases' aria-label='Filter releases' />
            </div>

            <label class='res-wrap'>
              <span class='res-lbl'>Quality</span>
              <select
                class='res-sel'
                value={webState.seasonal.resolution ?? '1080'}
                on:change={(e) => updatePrefs({ resolution: e.currentTarget.value })}
                aria-label='Preferred video quality'
              >
                {#each RESOLUTIONS as [value, label]}<option {value}>{label}</option>{/each}
              </select>
            </label>

            <button type='button' class='bar-btn icon-only' on:click={() => run({ fresh: true })} title='Refresh releases' aria-label='Refresh releases'>
              <svg viewBox='0 0 16 16' width='15' height='15' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' stroke-linejoin='round' aria-hidden='true'>
                <path d='M13.5 8a5.5 5.5 0 1 1-1.4-3.7' /><path d='M13.5 2.5v3h-3' />
              </svg>
            </button>
          </div>
        </div>
      {/if}

      {#if tabs.length > 1 && media && (state === 'done' || isRefreshing)}
        <div
          bind:this={tabsEl}
          use:trackTabOverflow={tabs.map((t) => `${t.id}:${filterNorm ? t.matched : t.all.length}`).join(',')}
          class='tabs'
          class:dim={isRefreshing}
          class:fade-left={tabsFadeLeft}
          class:fade-right={tabsFadeRight}
          role='tablist'
          aria-label='Release categories'
        >
          {#each tabs as t (t.id)}
            <button
              id='tab-{t.id}'
              type='button'
              role='tab'
              data-tab={t.id}
              class:active={tab === t.id}
              aria-selected={tab === t.id}
              tabindex={tab === t.id ? 0 : -1}
              on:keydown={onTabKeydown}
              on:click={() => selectTab(t.id)}
            >
              {t.label} <span class='tab-count'>{filterNorm ? t.matched : t.all.length}</span>
            </button>
          {/each}
        </div>
      {/if}

      {#if state === 'loading' && !isRefreshing}
        {#if isUnaired && media}
          <section class='empty-state'>
            {#if isUpcoming}
              <h2>This show hasn’t started airing yet</h2>
              <p>Releases will appear here once episodes begin airing.</p>
            {:else}
              <h2>Episode {episode} hasn’t aired yet</h2>
              <p>Episode {airedMax} is the latest aired episode for this show.</p>
              <div class='empty-acts'>
                <button type='button' class='action-pill' on:click={() => selectEpisode(airedMax)}>Go to episode {airedMax}</button>
              </div>
            {/if}
            <p class='quiet-check'>Checking for early releases…</p>
          </section>
        {:else}
          <section class='state-wrap'>
            <p class='loading-line'>
              {#if lookingInfo}
                {lookingInfo.line}{#if lookingInfo.queueLine}{' '}{lookingInfo.queueLine}{/if}
              {:else if media}
                Loading releases{isSingleEntry ? '' : ` for episode ${episode}`}…
              {:else}
                Loading show…
              {/if}
            </p>
            <div class='skel-list' aria-hidden='true'>
              {#each Array(4) as _}<div class='skel-row'></div>{/each}
            </div>
          </section>
        {/if}
      {:else if state === 'error'}
        <section class='empty-state'>
          <h2>{errorTitle || 'Could not load releases'}</h2>
          <p>{errorText || 'The release index did not answer. Check your connection and try again.'}</p>
          <div class='empty-acts'>
            {#if pendingPick || media}
              <button type='button' class='action-pill' on:click={retryError}>Try again</button>
            {:else}
              <button type='button' class='action-pill' on:click={goHome}>Browse anime</button>
            {/if}
          </div>
        </section>
      {:else if (state === 'done' || isRefreshing) && view}
        {#if isUnaired && !otherPopulatedTabs.length && !(list?.results?.length || list?.unmeasuredResults?.length)}
          <section class='empty-state'>
            {#if isUpcoming}
              <h2>This show hasn’t started airing yet</h2>
              <p>Releases will appear here once episodes begin airing.</p>
            {:else}
              <h2>Episode {episode} hasn’t aired yet</h2>
              <p>Episode {airedMax} is the latest aired episode for this show.</p>
              <div class='empty-acts'>
                <button type='button' class='action-pill' on:click={() => selectEpisode(airedMax)}>Go to episode {airedMax}</button>
              </div>
            {/if}
          </section>
        {:else if view.status !== 'ok' && view.status !== 'none'}
          <section class='empty-state'>
            <h2>{view.status === 'looking' ? 'Still looking for this episode' : 'Release list unavailable'}</h2>
            <p>{view.message || 'The release index could not answer right now. Try again shortly.'}</p>
            <div class='empty-acts'>
              <button type='button' class='action-pill' on:click={() => run({ fresh: true })}>Try again</button>
            </div>
          </section>
        {:else}
          {#if autoTabNotice && tab !== 'main'}
            <p class='list-note'>{autoTabNotice}</p>
          {/if}

          {#if isUnaired && tab === 'main' && (filteredResults.length || filteredUnmeasured.length)}
            <p class='list-note'>
              {isUpcoming ? 'This show hasn’t started airing yet; early releases are shown below.' : `Episode ${episode} hasn’t aired yet; early releases are shown below.`}
            </p>
          {/if}

          {#if list?.resolution?.relaxed && tab === 'main' && list.results.length}
            {@const wantedRes = String(list.resolution.wanted || view?.wantRes || '').replace(/p$/i, '')}
            {#if wantedRes}
              <p class='list-note'>
                {list.resolution.matched ? `Only ${list.resolution.matched}` : 'No'} release{list.resolution.matched === 1 ? '' : 's'} at {wantedRes}p, so other qualities follow.
              </p>
            {/if}
          {/if}

          {#if bestIsNotFirst}
            <p class='list-note'>Curated rows are community top-quality picks; the outlined row is the best fit for your quality and size preferences.</p>
          {/if}

          <div class='results' class:dim-list={isRefreshing} role={tabs.length > 1 ? 'tabpanel' : undefined} aria-labelledby={tabs.length > 1 ? `tab-${tab}` : undefined}>
            {#if activeTabEmptyByFilter}
              <div class='empty-inline'>
                Nothing here matches “{filterText}”.
                <button type='button' class='inline-link' on:click={() => { filterText = '' }}>Clear filter</button>
              </div>
            {:else if tab === 'main'}
              {#if !filteredResults.length && !filteredUnmeasured.length}
                {#if isUnaired}
                  <div class='empty-state'>
                    {#if isUpcoming}
                      <h2>This show hasn’t started airing yet</h2>
                      <p>No confirmed releases exist for it yet. Unconfirmed entries are listed under the other tabs above.</p>
                    {:else}
                      <h2>Episode {episode} hasn’t aired yet</h2>
                      <p>Episode {airedMax} is the latest aired episode for this show.</p>
                      <div class='empty-acts'>
                        <button type='button' class='action-pill' on:click={() => selectEpisode(airedMax)}>Go to episode {airedMax}</button>
                      </div>
                    {/if}
                  </div>
                {:else if otherPopulatedTabs.length}
                  <div class='empty-state'>
                    <h2>No recommended releases{isSingleEntry ? '' : ` for episode ${episode}`}</h2>
                    <p>{emptyRecommendedMsg}</p>
                    <div class='empty-acts'>
                      {#each otherPopulatedTabs as ot (ot.id)}
                        <button type='button' class='action-pill' on:click={() => selectTab(ot.id)}>
                          {ot.id === 'raw'
                            ? `See all ${ot.all.length} ${ot.all.length === 1 ? 'release' : 'releases'}`
                            : `See ${ot.id === 'usenet' ? ot.label : ot.label.toLowerCase()} (${ot.all.length})`}
                        </button>
                      {/each}
                    </div>
                  </div>
                {:else}
                  <div class='empty-state'>
                    <h2>No releases found{isSingleEntry ? '' : ` for episode ${episode}`}</h2>
                    <p>No verified downloads are indexed here yet.</p>
                    <div class='empty-acts'>
                      <button type='button' class='action-pill' on:click={() => run({ fresh: true })}>Refresh</button>
                    </div>
                  </div>
                {/if}
              {:else}
                <div class='row-group' data-group='results'>
                  {#each filteredResults as result (result.key || result.hash || result.title)}
                    <ReleaseCard
                      {result}
                      wantRes={view.wantRes}
                      onOpenMenu={openRowMenu}
                      onOpenMirrors={openMirrors}
                      {onMagnetClick}
                      onToast={showToast}
                    />
                  {/each}
                </div>

                {#if filteredUnmeasured.length}
                  <div class='sub-head'>
                    <h3>Seeders not confirmed</h3>
                    <p>Nobody has counted the seeders on these yet, so they may be slow.</p>
                  </div>
                  <div class='row-group' data-group='unmeasuredResults'>
                    {#each filteredUnmeasured as result (result.key || result.hash || result.title)}
                      <ReleaseCard
                        {result}
                        seedersUnknown
                        wantRes={view.wantRes}
                        onOpenMenu={openRowMenu}
                        onOpenMirrors={openMirrors}
                        {onMagnetClick}
                        onToast={showToast}
                      />
                    {/each}
                  </div>
                {/if}

                {#if list?.hiddenRevisions > 0 && !filterNorm}
                  <p class='revisions-note'>
                    {list.hiddenRevisions} older {list.hiddenRevisions === 1 ? 'version' : 'versions'} from the same groups {list.hiddenRevisions === 1 ? 'is' : 'are'} hidden.
                    <button type='button' class='inline-link' on:click={openAllReleasesTab}>See all releases</button>
                  </p>
                {/if}
              {/if}
            {:else if tab === 'usenet'}
              <div class='row-group' data-group='usenetResults'>
                {#each filteredUsenet as result (result.key || result.hash || result.title)}
                  <ReleaseCard {result} wantRes={view.wantRes} onOpenMenu={openRowMenu} onToast={showToast} />
                {/each}
              </div>
            {:else if tab === 'private'}
              {#if !autoTabNotice}
                <p class='list-note'>Only listed on private trackers, so no public download link is available.</p>
              {/if}
              <div class='row-group' data-group='privateResults'>
                {#each filteredPrivate as result (result.key || result.hash || result.title)}
                  <ReleaseCard {result} isPrivate onOpenMenu={openRowMenu} onToast={showToast} />
                {/each}
              </div>
            {:else if tab === 'foreign'}
              <div class='row-group' data-group='foreignResults'>
                {#each filteredForeign as result (result.key || result.hash || result.title)}
                  <ReleaseCard
                    {result}
                    wantRes={view.wantRes}
                    reason={{ badge: result.languageLabel || 'Other language', cls: 'chip-warn' }}
                    onOpenMenu={openRowMenu}
                    onOpenMirrors={openMirrors}
                    {onMagnetClick}
                    onToast={showToast}
                  />
                {/each}
              </div>
            {:else if tab === 'possible'}
              {#if !autoTabNotice}
                <p class='list-note'>{isSingleEntry ? 'These could not be confirmed as this title.' : `These could not be confirmed as episode ${episode}.`} Check the filename before downloading.</p>
              {/if}
              <div class='row-group' data-group='possibleResults'>
                {#each filteredPossible as result (result.key || result.hash || result.title)}
                  <ReleaseCard
                    {result}
                    wantRes={view.wantRes}
                    showWhy
                    reason={possibleReasonOf(result)}
                    onOpenMenu={openRowMenu}
                    onOpenMirrors={openMirrors}
                    {onMagnetClick}
                    onToast={showToast}
                  />
                {/each}
              </div>
            {:else if tab === 'dead'}
              {#if !autoTabNotice}
                <p class='list-note'>No active seeders seen, or seeder counts weren’t reported.</p>
              {/if}
              <div class='row-group' data-group='deadResults'>
                {#each filteredDead as result (result.key || result.hash || result.title)}
                  <ReleaseCard
                    {result}
                    wantRes={view.wantRes}
                    onOpenMenu={openRowMenu}
                    onOpenMirrors={openMirrors}
                    {onMagnetClick}
                    onToast={showToast}
                  />
                {/each}
              </div>
            {:else if tab === 'raw'}
              <div class='raw-mobile-sort'>
                <label>
                  <span>Sort by</span>
                  <select value={rawSortKey} on:change={(e) => { rawSortKey = e.currentTarget.value; rawSortDesc = rawSortKey !== 'name' && rawSortKey !== 'source' }}>
                    <option value='seeders'>Seeders</option>
                    <option value='date'>Uploaded</option>
                    <option value='size'>Size</option>
                    <option value='downloads'>Downloads</option>
                    <option value='name'>Release name</option>
                    <option value='source'>Source</option>
                  </select>
                </label>
                <button
                  type='button'
                  class='sort-dir-btn'
                  aria-label={rawSortDesc ? 'Sort descending, switch to ascending' : 'Sort ascending, switch to descending'}
                  title={rawSortDesc ? 'Descending' : 'Ascending'}
                  on:click={() => { rawSortDesc = !rawSortDesc }}
                >
                  {rawSortDesc ? '↓' : '↑'}
                </button>
              </div>

              <div class='raw-table-wrap'>
                <table class='raw-table'>
                  <thead>
                    <tr>
                      <th aria-sort={rawSortKey === 'source' ? (rawSortDesc ? 'descending' : 'ascending') : 'none'}>
                        <button type='button' on:click={() => sortRaw('source')}>Source {rawSortKey === 'source' ? (rawSortDesc ? '↓' : '↑') : ''}</button>
                      </th>
                      <th aria-sort={rawSortKey === 'name' ? (rawSortDesc ? 'descending' : 'ascending') : 'none'}>
                        <button type='button' on:click={() => sortRaw('name')}>Release name {rawSortKey === 'name' ? (rawSortDesc ? '↓' : '↑') : ''}</button>
                      </th>
                      <th class='num' aria-sort={rawSortKey === 'size' ? (rawSortDesc ? 'descending' : 'ascending') : 'none'}>
                        <button type='button' on:click={() => sortRaw('size')}>Size {rawSortKey === 'size' ? (rawSortDesc ? '↓' : '↑') : ''}</button>
                      </th>
                      <th class='num' aria-sort={rawSortKey === 'date' ? (rawSortDesc ? 'descending' : 'ascending') : 'none'}>
                        <button type='button' on:click={() => sortRaw('date')}>Uploaded {rawSortKey === 'date' ? (rawSortDesc ? '↓' : '↑') : ''}</button>
                      </th>
                      <th class='num' aria-sort={rawSortKey === 'seeders' ? (rawSortDesc ? 'descending' : 'ascending') : 'none'}>
                        <button type='button' on:click={() => sortRaw('seeders')}>Seeders {rawSortKey === 'seeders' ? (rawSortDesc ? '↓' : '↑') : ''}</button>
                      </th>
                      <th class='num' aria-sort={rawSortKey === 'downloads' ? (rawSortDesc ? 'descending' : 'ascending') : 'none'}>
                        <button type='button' on:click={() => sortRaw('downloads')}>Downloads {rawSortKey === 'downloads' ? (rawSortDesc ? '↓' : '↑') : ''}</button>
                      </th>
                      <th class='num'>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {#each sortedRaw as row (row.key || row.hash || row.title)}
                      {@const m = magnetUriOf(row)}
                      {@const srcHost = sourceHostOf(row)}
                      {@const rawMirrors = m ? (knownMirrorCount(row, $lookedUpMirrors) || 0) : 0}
                      <tr class:dead={row.seeders === 0} data-row-key={row.key || row.hash || row.title || ''}>
                        <td class='col-src'>{srcHost}</td>
                        <td class='col-name' title={row.title}>
                          <span class='raw-title-clamp'>{row.title}</span>
                          <span class='raw-mobile-facts'>
                            {#if srcHost !== '–'}<span class='nowrap'>{srcHost}</span>{/if}
                            <span class='nowrap'>{formatBytes(row.size)}</span>
                            {#if row.kind !== 'nzb'}<span class='nowrap'>{row.seeders != null ? `${row.seeders} ${row.seeders === 1 ? 'seeder' : 'seeders'}` : 'seeders unknown'}</span>{/if}
                            {#if row.dateKnown !== false}<span class='nowrap'>{formatShortDate(row.date)}</span>{/if}
                          </span>
                        </td>
                        <td class='num'>{formatBytes(row.size)}</td>
                        <td class='num' title={row.dateKnown !== false ? formatDateTime(row.date) : ''}>{row.dateKnown !== false ? formatShortDate(row.date) : '–'}</td>
                        <td class='num'>{row.seeders ?? '–'}</td>
                        <td class='num'>{row.downloads != null ? row.downloads.toLocaleString() : '–'}</td>
                        <td class='num col-act'>
                          <div class='raw-act-group'>
                            {#if rawMirrors > 0}
                              <button
                                type='button'
                                class='raw-mir'
                                title={rawMirrors === 1 ? '1 website mirror' : `${rawMirrors} website mirrors`}
                                aria-label={rawMirrors === 1 ? 'Mirrors (1 website link)' : `Mirrors (${rawMirrors} website links)`}
                                on:click|stopPropagation={() => openMirrors(row)}
                              >
                                Mirrors
                              </button>
                            {/if}
                            {#if m}
                              <a class='raw-mag' href={m} title='Open in your torrent app (right-click to copy)' on:click={onMagnetClick}>Magnet</a>
                            {:else if row.kind === 'nzb' && releasePageUrl(row)}
                              <a class='raw-mag' href={releasePageUrl(row)} target='_blank' rel='noopener noreferrer'>Listing</a>
                            {:else if row.kind === 'nzb' && row.nzb?.id}
                              <button type='button' class='raw-mag' on:click={() => { const idx = friendlyNzbIndexer(row); copyWithToast(String(row.nzb.id), idx ? `${idx} post ID copied` : 'Post ID copied') }}>Copy ID</button>
                            {:else}
                              <span class='muted'>–</span>
                            {/if}
                            <button
                              type='button'
                              class='raw-more'
                              aria-haspopup='menu'
                              aria-label='More actions'
                              title='More actions'
                              on:click|stopPropagation={(e) => {
                                const r = e.currentTarget.getBoundingClientRect()
                                openRowMenu(row, r.right, r.bottom + 4, { isPrivate: !!row.privateTracker, alignRight: true, focusFirst: e.detail === 0 })
                              }}
                            >
                              <svg viewBox='0 0 16 16' width='14' height='14' fill='currentColor' aria-hidden='true'>
                                <circle cx='3.5' cy='8' r='1.2' /><circle cx='8' cy='8' r='1.2' /><circle cx='12.5' cy='8' r='1.2' />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                    {/each}
                  </tbody>
                </table>
              </div>
            {/if}
          </div>
        {/if}
      {/if}
    {/if}
  </main>

  <footer class='site-footer'>
    <div class='wrap footer-inner'>
      <p class='shiru-plug'>
        <strong>Shiru</strong> is an all-in-one anime multimedia center. It finds, downloads and plays your shows on its own, powered by this same release index and ranking engine.
        <a href='https://github.com/4Lajf/Shiru' target='_blank' rel='noopener noreferrer'>Get Shiru on GitHub</a>
      </p>
      <div class='footer-right'>
        <a href='#/api' class='footer-link' on:click|preventDefault={() => openApiPage('api')}>API &amp; RSS</a>
        <span class='footer-meta'>Titles and artwork from AniList</span>
      </div>
    </div>
  </footer>
</div>

{#if mirrorFor && MirrorsModalComp}
  <svelte:component this={MirrorsModalComp} result={mirrorFor} onClose={() => { mirrorFor = null }} />
{/if}

{#if adultGate}
  <div class='backdrop adult-backdrop' role='presentation' on:click|self={cancelAdultGate}>
    <div class='dialog adult-dialog' role='alertdialog' aria-modal='true' aria-labelledby='adult-gate-title'>
      <div class='adult-head'>
        <h2 id='adult-gate-title'>Mature content (18+)</h2>
        <button type='button' class='adult-close' on:click={cancelAdultGate} aria-label='Close'>
          <svg viewBox='0 0 16 16' width='16' height='16' fill='none' stroke='currentColor' stroke-width='1.7' stroke-linecap='round' aria-hidden='true'>
            <path d='m4 4 8 8M12 4l-8 8' />
          </svg>
        </button>
      </div>
      <p class='adult-msg'>
        {#if adultGate.title}
          <strong>{adultGate.title}</strong> is marked for adult audiences on AniList.
        {:else}
          This title is marked for adult audiences on AniList.
        {/if}
        Confirm you are 18 or older to view its releases. You won’t be asked again this session.
      </p>
      <div class='adult-foot'>
        <button type='button' class='adult-hide-link' on:click={hideAdultFromGate}>Hide adult titles</button>
        <div class='adult-acts'>
          <button type='button' class='adult-cancel' on:click={cancelAdultGate}>Go back</button>
          <button type='button' class='adult-confirm' on:click={confirmAdultGate}>Continue</button>
        </div>
      </div>
    </div>
  </div>
{/if}

<ContextMenu menu={ctxMenu} onClose={() => { ctxMenu = null }} />

<div class='toast' class:visible={!!toastText} role='status' aria-live='polite' aria-atomic='true'>{toastText}</div>

<style>
  :global(:root) {
    --canvas: #1c1d21;
    --raise: #26272c;
    --raise-2: #303138;
    --ink: #ecebe7;
    --ink-2: #adada9;
    --ink-3: #9d9ea1;
    --line: rgba(255, 255, 255, 0.08);
  }
  :global(html) { scrollbar-gutter: stable; }
  :global(*) { box-sizing: border-box; }
  :global(body) {
    margin: 0;
    background: var(--canvas);
    color: var(--ink);
    font-family: 'Nunito Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    font-size: 15px;
    line-height: 1.45;
    -webkit-font-smoothing: antialiased;
    font-variant-numeric: tabular-nums;
  }

  .shell {
    position: relative;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    overflow-x: clip;
  }
  .wrap {
    width: 100%;
    max-width: 1120px;
    margin: 0 auto;
    padding-left: 20px;
    padding-right: 20px;
  }

  /* Header */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 60;
    background: rgba(28, 29, 33, 0.9);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--line);
  }
  .topbar-inner {
    height: 56px;
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 4px 6px 4px 0;
    border: 0;
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: 15.5px;
    font-weight: 700;
    letter-spacing: -0.015em;
    cursor: pointer;
    white-space: nowrap;
  }
  .brand:hover { opacity: 0.9; }
  .brand:focus-visible,
  .prefs-btn:focus-visible,
  .back-link:focus-visible,
  .step-btn:focus-visible,
  .bar-btn:focus-visible,
  .action-pill:focus-visible,
  .inline-link:focus-visible,
  .tabs button:focus-visible,
  .ext-links a:focus-visible,
  .shiru-plug a:focus-visible,
  .raw-mag:focus-visible,
  .raw-more:focus-visible,
  .reset-link:focus-visible,
  .sheet-close:focus-visible,
  .ep-grid button:focus-visible,
  .ep-ranges button:focus-visible,
  .raw-table th button:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.5);
    outline-offset: 1px;
  }

  .hdr-search {
    position: relative;
    flex: 1;
    max-width: 440px;
    margin-left: 6px;
  }
  .hdr-search-ic {
    position: absolute;
    left: 11px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--ink-3);
    pointer-events: none;
  }
  .hdr-search input {
    width: 100%;
    height: 36px;
    padding: 0 12px 0 34px;
    border: 0;
    border-radius: 8px;
    background: var(--raise);
    color: var(--ink);
    font: inherit;
    font-size: 14px;
  }
  .hdr-search input::placeholder { color: var(--ink-3); }
  .hdr-search input:focus {
    outline: 2px solid rgba(255, 255, 255, 0.45);
    outline-offset: 1px;
    background: var(--raise-2);
  }
  .hdr-sugg {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    z-index: 80;
    margin: 0;
    padding: 6px;
    list-style: none;
    max-height: 380px;
    overflow: auto;
    border-radius: 12px;
    background: #2b2c32;
    box-shadow: 0 16px 42px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
  }
  .hdr-sugg-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 6px 8px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
  }
  .hdr-sugg-item:hover, .hdr-sugg-item.active { background: rgba(255, 255, 255, 0.09); }
  .hdr-sugg-item img, .s-ph { width: 28px; height: 40px; border-radius: 6px; object-fit: cover; flex: none; }
  .s-ph { display: grid; place-items: center; font-size: 13px; font-weight: 700; color: rgba(255, 255, 255, 0.85); }
  .s-tx { min-width: 0; display: flex; flex-direction: column; }
  .s-title { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .s-meta { font-size: 12px; color: var(--ink-3); }
  .hdr-sugg-empty { padding: 10px; font-size: 13.5px; color: var(--ink-2); }

  /* Topbar right controls (API & RSS link + Preferences popover) */
  .topbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
    flex: none;
  }
  .nav-link {
    display: inline-flex;
    align-items: center;
    height: 34px;
    padding: 0 11px;
    border-radius: 8px;
    color: var(--ink-2);
    font-size: 13.5px;
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
    transition: background 100ms ease, color 100ms ease;
  }
  .nav-link:hover, .nav-link.active {
    background: var(--raise);
    color: var(--ink);
  }
  .nav-link:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.5); outline-offset: 1px; }

  /* Preferences popover */
  .prefs-wrap {
    position: relative;
  }
  .prefs-btn {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 34px;
    padding: 0 12px;
    border: 0;
    border-radius: 8px;
    background: var(--raise);
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .prefs-btn:hover, .prefs-btn.open { background: var(--raise-2); }
  .prefs-count {
    display: inline-grid;
    place-items: center;
    min-width: 18px;
    height: 18px;
    padding: 0 5px;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.16);
    font-size: 11.5px;
  }
  .prefs-pop {
    position: absolute;
    top: calc(100% + 8px);
    right: 0;
    width: 316px;
    padding: 16px;
    border-radius: 16px;
    background: #2b2c32;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.58), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
    z-index: 90;
  }
  .prefs-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 14px;
  }
  .prefs-title { font-size: 15px; font-weight: 700; }
  .reset-link {
    border: 0;
    background: transparent;
    color: var(--ink-2);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    padding: 2px 4px;
    border-radius: 6px;
  }
  .reset-link:hover { color: var(--ink); background: rgba(255, 255, 255, 0.07); }
  .prefs-fields {
    display: grid;
    gap: 12px;
  }
  .p-field {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 13px;
    color: var(--ink-2);
  }
  .p-field select,
  .p-field input {
    height: 36px;
    padding: 0 10px;
    border: 0;
    border-radius: 8px;
    background: var(--canvas);
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
  }
  .p-field select:focus,
  .p-field input:focus {
    outline: 2px solid rgba(255, 255, 255, 0.45);
    outline-offset: 1px;
  }
  .p-check {
    display: flex;
    align-items: center;
    gap: 9px;
    font-size: 13.5px;
    color: var(--ink);
    cursor: pointer;
  }
  .p-check input { width: 16px; height: 16px; accent-color: #ecebe7; margin: 0; }

  /* Main content */
  .main {
    position: relative;
    isolation: isolate;
    flex: 1;
    padding-top: 22px;
    padding-bottom: 48px;
  }

  /* Show wash & compact header */
  .show-wash {
    position: absolute;
    top: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 100vw;
    height: 310px;
    overflow: hidden;
    pointer-events: none;
    z-index: -1;
  }
  .show-wash img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: blur(34px) saturate(1.25);
    transform: scale(1.12);
    opacity: 0.42;
  }
  .show-wash::after {
    content: '';
    position: absolute;
    inset: 0;
    background: linear-gradient(to bottom, rgba(28, 29, 33, 0.26) 0%, rgba(28, 29, 33, 0.62) 60%, var(--canvas) 100%);
  }

  .show-head {
    position: relative;
    z-index: 1;
    display: flex;
    align-items: flex-start;
    gap: 18px;
    margin-bottom: 20px;
  }
  .show-cover-wrap {
    width: 96px;
    aspect-ratio: 2 / 3;
    border-radius: 12px;
    overflow: hidden;
    flex: none;
    display: grid;
    place-items: center;
  }
  .show-cover {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
  .cover-init {
    font-size: 32px;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.85);
  }
  .show-tx {
    min-width: 0;
    flex: 1;
    padding-top: 2px;
  }
  .sheet-backdrop { display: none; }
  .prefs-head-acts {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }
  .ep-sheet-head {
    display: none;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 10px;
    font-size: 14px;
    font-weight: 700;
    color: var(--ink);
  }
  .sheet-close {
    display: none;
    place-items: center;
    width: 30px;
    height: 30px;
    border: 0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink-2);
    cursor: pointer;
  }
  .sheet-close:hover { background: rgba(255, 255, 255, 0.14); color: var(--ink); }
  .back-link {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 10px 5px 4px;
    margin: -3px 0 4px -4px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ink-2);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .back-link:hover { color: var(--ink); background: rgba(255, 255, 255, 0.08); }
  .show-tx h1 {
    margin: 0;
    font-size: 29px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1.18;
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .alt-title {
    margin: 4px 0 0;
    font-size: 14.5px;
    color: var(--ink-2);
  }
  .show-meta-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 16px;
    margin-top: 10px;
  }
  .show-facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    font-size: 13.5px;
    color: var(--ink-2);
  }
  .air-chip {
    padding: 2px 7px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    background: rgba(255, 255, 255, 0.09);
    color: var(--ink-2);
  }
  .ext-links {
    display: flex;
    align-items: center;
    gap: 14px;
  }
  .ext-links a {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 5px 6px;
    margin: -5px -6px;
    border-radius: 6px;
    font-size: 13px;
    font-weight: 600;
    color: var(--ink-2);
    text-decoration: none;
  }
  .ext-links a:hover { color: var(--ink); background: rgba(255, 255, 255, 0.06); }

  /* Single-row sticky toolbar */
  .bar-sentinel { height: 1px; margin-bottom: -1px; }
  .bar {
    position: sticky;
    top: 56px;
    z-index: 30;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
    padding: 10px 0;
    margin-bottom: 10px;
    background: transparent;
    transition: background 120ms ease;
  }
  .bar.stuck {
    position: sticky;
  }
  .bar.stuck::before {
    content: '';
    position: absolute;
    inset: 0;
    left: 50%;
    transform: translateX(-50%);
    width: 100vw;
    background: rgba(28, 29, 33, 0.94);
    backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--line);
    z-index: -1;
    pointer-events: none;
  }
  .bar-l, .bar-r {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .bar-r {
    flex: 1 1 240px;
    justify-content: flex-end;
  }

  .stepper {
    display: inline-flex;
    align-items: center;
    height: 36px;
    border-radius: 8px;
    background: var(--raise);
  }
  .step-btn {
    display: inline-grid;
    place-items: center;
    width: 32px;
    height: 36px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink);
    cursor: pointer;
  }
  .step-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.08); }
  .step-btn:disabled { opacity: 0.35; cursor: default; }

  .ep-field {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 0 4px;
    font-size: 13.5px;
    color: var(--ink-2);
    white-space: nowrap;
  }
  .ep-word-short, .ep-of-short { display: none; }
  .ep-field input {
    width: 48px;
    height: 26px;
    padding: 0 4px;
    border: 0;
    border-radius: 6px;
    background: var(--canvas);
    color: var(--ink);
    font: inherit;
    font-weight: 700;
    text-align: center;
    appearance: textfield;
    -moz-appearance: textfield;
  }
  .ep-field input:focus {
    outline: 2px solid rgba(255, 255, 255, 0.45);
    outline-offset: 1px;
  }
  .ep-field input::-webkit-inner-spin-button,
  .ep-field input::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }

  .ep-grid-wrap { position: relative; }
  .bar-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    height: 36px;
    padding: 0 11px;
    border: 0;
    border-radius: 8px;
    background: var(--raise);
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
  }
  .bar-btn:hover, .bar-btn.open { background: var(--raise-2); }
  .bar-btn.icon-only { width: 36px; padding: 0; color: var(--ink-2); }
  .bar-btn.icon-only:hover { color: var(--ink); }

  .ep-pop {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    width: min(364px, calc(100vw - 32px));
    padding: 12px;
    border-radius: 12px;
    background: #2b2c32;
    box-shadow: 0 16px 42px rgba(0, 0, 0, 0.58), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
    z-index: 70;
  }
  .ep-ranges {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 10px;
  }
  .ep-ranges button {
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ink-2);
    font: inherit;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .ep-ranges button:hover { background: rgba(255, 255, 255, 0.07); color: var(--ink); }
  .ep-ranges button.active { background: rgba(255, 255, 255, 0.14); color: var(--ink); }
  .ep-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(44px, 1fr));
    gap: 5px;
    max-height: 280px;
    overflow: auto;
  }
  .ep-grid button {
    height: 34px;
    border: 0;
    border-radius: 8px;
    background: var(--canvas);
    color: var(--ink-2);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }
  .ep-grid button:hover { background: var(--raise-2); color: var(--ink); }
  .ep-grid button.active { background: rgba(255, 255, 255, 0.18); color: var(--ink); }
  .ep-grid button.unaired {
    background: transparent;
    color: var(--ink-2);
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.16);
    opacity: 0.78;
  }

  .filter-wrap {
    position: relative;
    flex: 0 1 210px;
    min-width: 120px;
  }
  .filter-wrap svg {
    position: absolute;
    left: 10px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--ink-3);
    pointer-events: none;
  }
  .filter-wrap input {
    width: 100%;
    height: 36px;
    padding: 0 10px 0 30px;
    border: 0;
    border-radius: 8px;
    background: var(--raise);
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
  }
  .filter-wrap input::placeholder { color: var(--ink-3); }
  .filter-wrap input:focus {
    outline: 2px solid rgba(255, 255, 255, 0.45);
    outline-offset: 1px;
    background: var(--raise-2);
  }
  .res-wrap {
    display: inline-flex;
    align-items: center;
    height: 36px;
    padding: 0 4px 0 10px;
    border-radius: 8px;
    background: var(--raise);
    gap: 4px;
  }
  .res-wrap:hover { background: var(--raise-2); }
  .res-lbl {
    font-size: 12.5px;
    color: var(--ink-3);
    user-select: none;
  }
  .res-sel {
    height: 34px;
    padding: 0 6px 0 2px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ink);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .res-sel option { background: #26272c; color: var(--ink); }
  .res-sel:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.45); outline-offset: 1px; }

  /* Underline tab strip — single baseline everywhere (scrolls cleanly with edge fade below 980px) */
  .tabs {
    position: relative;
    z-index: 1;
    display: flex;
    flex-wrap: nowrap;
    gap: 2px 4px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--line);
    transition: opacity 120ms ease;
  }
  .tabs.dim { opacity: 0.55; }
  .tabs button {
    position: relative;
    padding: 9px 12px 10px;
    border: 0;
    background: transparent;
    color: var(--ink-2);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    flex: none;
  }
  .tabs button:hover { color: var(--ink); }
  .tabs button.active { color: var(--ink); }
  .tabs button.active::after {
    content: '';
    position: absolute;
    left: 10px;
    right: 10px;
    bottom: 0;
    height: 2px;
    border-radius: 2px;
    background: rgba(236, 235, 231, 0.85);
  }
  .tab-count {
    margin-left: 4px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--ink-3);
  }

  /* Release rows grid (subgrid aligns size, seeders, age, and content-sized actions across rows) */
  .row-group {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 98px 116px 98px auto;
    column-gap: 14px;
    row-gap: 8px;
  }
  @media (max-width: 1099px) {
    .row-group {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
  }

  .sub-head {
    margin: 22px 0 10px;
  }
  .sub-head h3 {
    margin: 0;
    font-size: 15px;
    font-weight: 700;
    color: var(--ink);
  }
  .sub-head p {
    margin: 3px 0 0;
    font-size: 13px;
    color: var(--ink-3);
  }

  .list-note, .revisions-note {
    margin: 0 0 12px;
    font-size: 13.5px;
    color: var(--ink-2);
  }
  .revisions-note {
    margin: 14px 0 0;
    color: var(--ink-3);
  }
  .inline-link {
    border: 0;
    background: transparent;
    padding: 0 2px;
    color: var(--ink);
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  /* Loading & empty states */
  .loading-line {
    margin: 4px 0 12px;
    font-size: 14px;
    color: var(--ink-2);
  }
  .skel-list {
    display: grid;
    gap: 8px;
  }
  .skel-row {
    height: 70px;
    border-radius: 12px;
    background: var(--raise);
    opacity: 0.55;
  }
  .empty-state {
    padding: 36px 0;
    text-align: left;
  }
  .empty-state h2 {
    margin: 0 0 6px;
    font-size: 18px;
  }
  .empty-state p {
    margin: 0;
    font-size: 14.5px;
    color: var(--ink-2);
  }
  .empty-acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 14px;
  }
  .quiet-check {
    margin: 14px 0 0;
    font-size: 13px;
    color: var(--ink-3);
  }
  .action-pill {
    height: 36px;
    padding: 0 14px;
    border: 0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.14);
    color: var(--ink);
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
  .action-pill:hover { background: rgba(255, 255, 255, 0.22); }
  .empty-inline {
    padding: 20px 4px;
    font-size: 14px;
    color: var(--ink-2);
  }

  .results.dim-list {
    opacity: 0.55;
    transition: opacity 120ms ease;
  }

  /* All releases table */
  .raw-mobile-sort { display: none; margin-bottom: 10px; }
  .raw-table-wrap { width: 100%; }
  .raw-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13.5px;
  }
  .raw-table th {
    position: sticky;
    top: 112px;
    z-index: 5;
    background: var(--canvas);
    text-align: left;
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    color: var(--ink-3);
    font-weight: 600;
    white-space: nowrap;
  }
  .raw-table th button {
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    padding: 0;
    cursor: pointer;
  }
  .raw-table th button:hover { color: var(--ink); }
  .raw-table td {
    padding: 10px;
    border-bottom: 1px solid var(--line);
    vertical-align: middle;
  }
  .raw-table tbody tr:hover { background: rgba(255, 255, 255, 0.035); }
  .raw-table tr.dead td { color: var(--ink-3); }
  .raw-table .num { text-align: right; white-space: nowrap; }
  .col-src { color: var(--ink-2); white-space: nowrap; }
  .col-name { max-width: 480px; }
  .raw-title-clamp {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .raw-mobile-facts { display: none; }
  .raw-act-group {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
  }
  .raw-mir {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 8px;
    border: 0;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.06);
    color: var(--ink-2);
    font: inherit;
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 100ms ease, color 100ms ease;
  }
  .raw-mir:hover {
    background: rgba(255, 255, 255, 0.13);
    color: var(--ink);
  }
  .raw-mir:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.5); outline-offset: 1px; }
  .raw-mag {
    display: inline-flex;
    align-items: center;
    height: 28px;
    padding: 0 10px;
    border: 0;
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.12);
    color: var(--ink);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    text-decoration: none;
    cursor: pointer;
  }
  .raw-mag:hover { background: rgba(255, 255, 255, 0.2); }
  .raw-more {
    display: inline-grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--ink-3);
    cursor: pointer;
  }
  .raw-more:hover { background: rgba(255, 255, 255, 0.1); color: var(--ink); }
  .muted { color: var(--ink-3); }

  /* Standalone footer with Shiru all-in-one multimedia center plug */
  .site-footer {
    margin-top: auto;
    border-top: 1px solid var(--line);
    padding: 20px 0 28px;
  }
  .footer-inner {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px 24px;
    font-size: 13.5px;
    color: var(--ink-3);
  }
  .shiru-plug {
    margin: 0;
    max-width: 72ch;
    line-height: 1.5;
  }
  .shiru-plug strong { color: var(--ink); }
  .shiru-plug a {
    color: var(--ink);
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;
    white-space: nowrap;
  }
  .footer-right {
    display: flex;
    align-items: baseline;
    gap: 14px;
    flex-wrap: wrap;
  }
  .footer-link {
    color: var(--ink-2);
    font-weight: 600;
    text-decoration: none;
    white-space: nowrap;
  }
  .footer-link:hover { color: var(--ink); text-decoration: underline; text-underline-offset: 2px; }
  .footer-meta { white-space: nowrap; }

  /* First-time 18+ adult content confirmation dialog (matches MirrorsModal chrome) */
  .adult-backdrop {
    position: fixed;
    inset: 0;
    z-index: 9000;
    display: grid;
    place-items: center;
    padding: 16px;
    background: rgba(12, 13, 16, 0.72);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
  }
  .adult-dialog {
    width: 100%;
    max-width: 440px;
    padding: 20px;
    border-radius: 16px;
    background: #26272c;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.6), inset 0 0 0 1px rgba(255, 255, 255, 0.09);
    color: var(--ink);
  }
  .adult-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 10px;
  }
  .adult-dialog h2 {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    color: var(--ink);
  }
  .adult-close {
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 32px;
    height: 32px;
    margin: -4px -4px -4px 0;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--ink-3);
    cursor: pointer;
  }
  .adult-close:hover {
    background: rgba(255, 255, 255, 0.08);
    color: var(--ink);
  }
  .adult-msg {
    margin: 0;
    font-size: 14px;
    line-height: 1.5;
    color: var(--ink-2);
  }
  .adult-msg strong { color: var(--ink); }
  .adult-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
    margin-top: 18px;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  .adult-acts {
    display: flex;
    gap: 8px;
    margin-left: auto;
  }
  .adult-confirm, .adult-cancel {
    height: 34px;
    padding: 0 14px;
    border: 0;
    border-radius: 8px;
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .adult-confirm {
    background: var(--ink);
    color: #18191d;
  }
  .adult-confirm:hover { opacity: 0.9; }
  .adult-cancel {
    background: rgba(255, 255, 255, 0.09);
    color: var(--ink);
  }
  .adult-cancel:hover { background: rgba(255, 255, 255, 0.15); }
  .adult-hide-link {
    padding: 4px 0;
    border: 0;
    background: transparent;
    color: var(--ink-3);
    font: inherit;
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .adult-hide-link:hover { color: var(--ink-2); }
  .adult-close:focus-visible,
  .adult-confirm:focus-visible,
  .adult-cancel:focus-visible,
  .adult-hide-link:focus-visible {
    outline: 2px solid rgba(255, 255, 255, 0.5);
    outline-offset: 1px;
  }

  /* Toast (kept mounted so screen-reader live regions reliably announce changes) */
  .toast {
    position: fixed;
    left: 50%;
    bottom: 20px;
    transform: translateX(-50%);
    z-index: 11000;
    padding: 9px 14px;
    border-radius: 12px;
    background: #303138;
    color: var(--ink);
    font-size: 13.5px;
    font-weight: 600;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55), inset 0 0 0 1px rgba(255, 255, 255, 0.1);
    max-width: calc(100vw - 32px);
    text-align: center;
    opacity: 0;
    pointer-events: none;
    transition: opacity 120ms ease;
  }
  .toast.visible {
    opacity: 1;
  }

  /* Stacked All releases list on tablet & phone (matching ReleaseCard breakpoint) */
  @media (max-width: 1099px) {
    .raw-mobile-sort {
      display: flex;
      align-items: center;
      gap: 8px;
    }
    .sort-dir-btn {
      display: inline-grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border: 0;
      border-radius: 8px;
      background: var(--raise);
      color: var(--ink);
      font: inherit;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
    }
    .sort-dir-btn:hover { background: var(--raise-2); }
    .sort-dir-btn:focus-visible { outline: 2px solid rgba(255, 255, 255, 0.5); outline-offset: 1px; }
    .raw-mobile-sort label {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 13px;
      color: var(--ink-2);
    }
    .raw-mobile-sort select {
      height: 34px;
      padding: 0 10px;
      border: 0;
      border-radius: 8px;
      background: var(--raise);
      color: var(--ink);
      font: inherit;
      font-size: 13.5px;
    }
    .raw-table thead,
    .raw-table td.col-src,
    .raw-table td.num:not(.col-act) { display: none; }
    .raw-table td.col-name { padding: 11px 10px 11px 8px; max-width: none; }
    .raw-mobile-facts {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 2px 10px;
      margin-top: 4px;
      font-size: 12.5px;
      color: var(--ink-3);
    }
    .nowrap { white-space: nowrap; }
    .raw-mir { height: 34px; padding: 0 9px; font-size: 12.5px; }
    .raw-mag { height: 34px; padding: 0 11px; font-size: 13px; }
    .raw-more { width: 34px; height: 34px; }
  }

  /* Compact stepper and single-row scrollable tabs below 980px */
  @media (max-width: 980px) {
    .ep-word-long, .ep-of-long { display: none; }
    .ep-word-short, .ep-of-short { display: inline; }
    .bar-r { flex-basis: 200px; }
    .filter-wrap { flex: 1 1 120px; min-width: 100px; }
    .res-lbl { display: none; }
    .res-wrap { padding: 0 4px 0 8px; }
    .tabs {
      overflow-x: auto;
      scrollbar-width: none;
    }
    .tabs.fade-right {
      mask-image: linear-gradient(to right, #000 0%, #000 90%, transparent 100%);
      -webkit-mask-image: linear-gradient(to right, #000 0%, #000 90%, transparent 100%);
    }
    .tabs.fade-left {
      mask-image: linear-gradient(to right, transparent 0%, #000 8%, #000 100%);
      -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 8%, #000 100%);
    }
    .tabs.fade-left.fade-right {
      mask-image: linear-gradient(to right, transparent 0%, #000 8%, #000 90%, transparent 100%);
      -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 8%, #000 90%, transparent 100%);
    }
    .tabs::-webkit-scrollbar { display: none; }
    .tabs button { padding: 8px 10px 9px; font-size: 13px; }
    .tabs button.active::after { left: 8px; right: 8px; }
  }

  @media (max-width: 639px) {
    .wrap { padding-left: 14px; padding-right: 14px; }
    .topbar {
      position: relative;
      z-index: auto;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
      background: var(--canvas);
    }
    .raw-title-clamp {
      display: block;
      -webkit-line-clamp: unset;
      overflow: visible;
    }
    .raw-mir { height: 38px; padding: 0 9px; font-size: 12.5px; }
    .raw-mag { height: 38px; padding: 0 12px; font-size: 13.5px; }
    .raw-more { width: 38px; height: 38px; }
    .topbar-inner { height: auto; flex-wrap: wrap; padding-top: 10px; padding-bottom: 10px; gap: 10px; }
    .hdr-search { order: 3; flex: 1 0 100%; max-width: none; margin-left: 0; }
    .sheet-backdrop {
      display: block;
      position: fixed;
      inset: 0;
      z-index: 90;
      background: rgba(0, 0, 0, 0.45);
    }
    .sheet-close { display: inline-grid; }
    .ep-sheet-head { display: flex; }
    .prefs-pop {
      position: fixed;
      inset: auto 0 0 0;
      width: auto;
      max-height: 85vh;
      overflow: auto;
      border-radius: 16px 16px 0 0;
      padding: 18px 16px max(22px, env(safe-area-inset-bottom));
      z-index: 95;
    }
    .main { padding-top: 14px; }
    .show-head { gap: 12px; margin-bottom: 12px; }
    .show-cover-wrap { width: 62px; }
    .show-tx h1 { font-size: 22px; }
    .alt-title { display: none; }
    .show-meta-row { margin-top: 6px; gap: 6px 12px; }
    .bar { position: relative; top: auto; z-index: auto; padding: 6px 0; margin-bottom: 6px; }
    .bar.stuck::before { display: none; }
    .bar-r { justify-content: flex-start; flex-basis: 100%; }
    .filter-wrap { flex: 1 1 auto; max-width: none; }
    .ep-pop {
      position: fixed;
      inset: auto 0 0 0;
      top: auto;
      left: 0;
      width: auto;
      max-height: 75vh;
      overflow: auto;
      border-radius: 16px 16px 0 0;
      padding: 14px 14px max(20px, env(safe-area-inset-bottom));
      z-index: 95;
    }
  }
</style>
