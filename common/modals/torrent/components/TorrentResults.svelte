<script context='module'>
  import { settings } from '@/modules/settings.js'
  import { debounce, matchPhrase } from '@/modules/util.js'
  import { sanitiseTerms } from '@/modals/torrent/components/TorrentCard.svelte'
  import { add, stage } from '@/modules/torrent.js'
  import { scoreReleaseQuality, matchesPreferredResolution } from '@/modules/seasonal/grab/releaseQuality.js'
  import {
    aliveRank,
    seadexRank,
    totalReleaseScore,
    compareReleaseCandidates
  } from '@/modules/seasonal/grab/rankCandidates.js'
  import { nowPlaying as currentMedia } from '@/components/MediaHandler.svelte'
  import { animeSchedule } from '@/modules/anime/animeschedule.js'
  import { cache, caches } from '@/modules/cache.js'
  import { status } from '@/modules/networking.js'
  import { anitomyscript, getMediaMaxEp, getKitsuMappings, getEpisodeMetadataForMedia } from '@/modules/anime/anime.js'
  import { applyInferredReleaseGroup, isWeakReleaseGroup } from '@/modules/anime/anitomyGroup.js'
  import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { dedupe, getTorrentResults, updatePeerCounts } from '@/modules/extensions/handler.js'
  import { getId, getHash } from '@/modules/anime/animehash.js'
  import AnimeResolver from '@/modules/anime/animeresolver.js'
  import { anilistClient } from '@/modules/providers/anilist/anilist.js'
  import { click } from '@/modules/lib/click.js'
  import { toast } from 'svelte-sonner'
  import NestedDropdown from '@/components/overlays/NestedDropdown.svelte'
  import { X, Search, EllipsisVertical, Timer, Clapperboard, MonitorCog, ArrowDownWideNarrow, Paintbrush, ListMusic, ChevronUp, ChevronDown, RefreshCw, Telescope } from 'lucide-svelte'
  import Debug from 'debug'
  const debug = Debug('ui:torrents')

  /** @typedef {import('@/modules/providers/anilist/al.d.ts').Media} Media */
  /** @typedef {import('anitomyscript').AnitomyResult} AnitomyResult */
  /** @typedef {import('../../../../extensions').TorrentResult} Result */

  /** @param {Media} media */
  function isMovie (media) {
    if (!media) return false
    if (media.format === 'MOVIE') return true
    if ([...Object.values(media.title), ...media.synonyms].some(title => title?.toLowerCase().includes('movie') && !title?.toLowerCase().includes('short'))) return true // TODO: revisit this, it causes false positives since the term "movie" is used randomly on shorts that are clearly not movie length.
    // if (!getParentForSpecial(media)) return true // TODO: this is good for checking movies, but false positives with normal TV shows
    return media.duration > 80 && media.episodes === 1
  }

  /**
   * @param {Object} search
   * @param {AnitomyResult} result
   * @param {string} audioLang
   * @param {boolean} exactMatch
   */
  async function getRequestedAudio(search, result, audioLang, exactMatch = true) {
    const terms = [...new Map((await sanitiseTerms(search, result))?.map(term => [term.term.text, term.term])).values()]
    const checkTerm = (term, keyword) => (Array.isArray(term.text) ? term.text : [term.text]).some(text => text.toLowerCase().includes(keyword.toLowerCase()))
    const exactAudio = terms.some(term => checkTerm(term, audioLang))
    const dualAudio = terms.some(term => checkTerm(term, 'dual'))
    return exactAudio || (exactMatch ? exactAudio : dualAudio)
  }

  /**
   * @param {Object} search
   * @param {Result[]} results
   * @param {string} audioLang
   * @param {string[]} torrentProvider
   */
  async function getBest(search, results, audioLang, torrentProvider = []) {
    if (!results || !results.length) return null
    const candidates = []
    if (audioLang !== 'jpn') {
      const checks = await Promise.all(
        results.map(async result => ({
          result,
          exactBest: (await getRequestedAudio(search, result.parseObject, audioLang)) && result.seeders > 9,
          exactAlt: (await getRequestedAudio(search, result.parseObject, audioLang, false)) && result.seeders > 9,
          dualBest: (await getRequestedAudio(search, result.parseObject, audioLang)) && result.seeders > 1,
          dualAlt: (await getRequestedAudio(search, result.parseObject, audioLang, false)) && result.seeders > 1
        })))
      candidates.push(...checks.filter(check => check.exactBest).map(check => check.result), ...checks.filter(check => check.exactAlt).map(check => check.result), ...checks.filter(check => check.dualBest).map(check => check.result), ...checks.filter(check => check.dualAlt).map(check => check.result))
    }
    candidates.push(...results.filter(result => (result.type === 'best' || result.type === 'alt') && result.seeders > 9))
    const uniqueCandidates = Array.from(new Set(candidates))
    const toConsider = uniqueCandidates.length ? uniqueCandidates : results
    if (torrentProvider?.length) {
      const filteredByProvider = toConsider.filter(result => result.parseObject?.release_group && torrentProvider.some(provider => result.parseObject.release_group.toLowerCase().includes(provider.toLowerCase())))
      if (filteredByProvider.length) {
        return [...filteredByProvider].sort(compareByQuality)[0]
      }
    }
    return [...toConsider].sort(compareByQuality)[0] || results[0]
  }

  /** @param {Result} a @param {Result} b */
  function compareByQuality (a, b) {
    return compareReleaseCandidates(asCandidate(a), asCandidate(b), {
      trustedFirst: settings.value?.seasonal?.trustedFirst !== false
    })
  }

  /** @param {Result} result */
  function asCandidate (result) {
    const qualityScore = typeof result.qualityScore === 'number'
      ? result.qualityScore
      : scoreReleaseQuality(result.title, result.parseObject)
    const totalScore = typeof result.totalScore === 'number'
      ? result.totalScore
      : totalReleaseScore(result.title, result.parseObject, { seeders: result.seeders })
    return {
      seeders: result.seeders,
      trusted: result.trusted,
      seadex: result.seadex,
      seadexBest: result.seadexBest,
      preferenceRank: result.preferenceRank ?? (result.type === 'best' ? 0 : 40),
      qualityScore,
      totalScore,
      source: result.source
    }
  }

  /**
   * @param {Result[]} results
   * @param {string} sort
   * @param {boolean} [trustedFirst]
   * @param {string} [wantRes] rssQuality: '1080' | '720' | … | '' (Any)
   */
  function sortResults(results, sort, trustedFirst = true, wantRes = '') {
    if (!results) return { results: [], hiddenResults: [], usenetResults: [] }
    const deduped = Array.from(dedupe(results)).map(result => {
      if (!result.parseObject) result.parseObject = {}
      // Re-infer from the torrent title — Anitomy often misses unbracketed groups like VARYG.
      applyInferredReleaseGroup(result.parseObject, result.title || result.parseObject.file_name || '')
      if (isWeakReleaseGroup(result.parseObject.release_group)) {
        result.parseObject = { ...result.parseObject, release_group: 'No Group' }
      }
      if (typeof result.qualityScore !== 'number') {
        result.qualityScore = scoreReleaseQuality(result.title, result.parseObject)
      }
      if (typeof result.totalScore !== 'number') {
        result.totalScore = totalReleaseScore(result.title, result.parseObject, { seeders: result.seeders })
      }
      return result
    }).filter((r) => matchesPreferredResolution(r.title, r.parseObject, wantRes))
    /** NZB hits when Usenet download is not configured — fold under expandable */
    const usenetResults = deduped.filter((r) => r.usenetUnconfigured || (r.kind === 'nzb' && !settings.value?.seasonal?.usenet?.enabled))
    const usenetKeys = new Set(usenetResults.map((r) => r.hash || r.link || r.nzbUrl || r.title))
    const visible = deduped.filter((r) => !usenetKeys.has(r.hash || r.link || r.nzbUrl || r.title))
    const sorted = [...visible].sort((a, b) => {
      // Dead torrents always last — despite SeaDex / trusted / Best / sort mode
      const alive = aliveRank(b) - aliveRank(a)
      if (alive) return alive
      if (sort === 'best' || sort === 'seeders' || !sort) {
        return compareReleaseCandidates(asCandidate(a), asCandidate(b), { trustedFirst })
      }
      const seadex = seadexRank(b) - seadexRank(a)
      if (seadex) return seadex
      if (trustedFirst) {
        const trusted = (b.trusted ? 1 : 0) - (a.trusted ? 1 : 0)
        if (trusted) return trusted
      }
      switch (sort) {
        case 'smallest': return a.size - b.size
        case 'batch': return (b.type === 'batch') - (a.type === 'batch')
        case 'new': return new Date(b.date) - new Date(a.date)
        case 'old': return new Date(a.date) - new Date(b.date)
        default: return compareReleaseCandidates(asCandidate(a), asCandidate(b), { trustedFirst })
      }
    })
    return { results: sorted, hiddenResults: [], usenetResults }
  }

  function filterResults(results, searchText) {
    if (!searchText?.length) return results
    return results.filter(({ title }) => matchPhrase(searchText, title, 0.4, false, true)) || []
  }

  const languages = [
    { value: 'jpn', label: 'Japanese' },
    { value: 'eng', label: 'English' },
    { value: 'chi', label: 'Chinese' },
    { value: 'por', label: 'Portuguese' },
    { value: 'spa', label: 'Spanish' },
    { value: 'ger', label: 'German' },
    { value: 'pol', label: 'Polish' },
    { value: 'cze', label: 'Czech' },
    { value: 'dan', label: 'Danish' },
    { value: 'gre', label: 'Greek' },
    { value: 'fin', label: 'Finnish' },
    { value: 'fre', label: 'French' },
    { value: 'hun', label: 'Hungarian' },
    { value: 'ita', label: 'Italian' },
    { value: 'kor', label: 'Korean' },
    { value: 'dut', label: 'Dutch' },
    { value: 'nor', label: 'Norwegian' },
    { value: 'rum', label: 'Romanian' },
    { value: 'rus', label: 'Russian' },
    { value: 'slo', label: 'Slovak' },
    { value: 'swe', label: 'Swedish' },
    { value: 'ara', label: 'Arabic' },
    { value: 'idn', label: 'Indonesian' }
  ]

  /**
   * Clean error messages by removing extension path prefixes and getting the correct error line(s)
   * @param {string} errorMessage The error message to clean
   * @return {string} The clean error message
   */
  function cleanErrorMessage(errorMessage) {
    if (!errorMessage) return 'Unknown error occurred'
    let cleaned = errorMessage.replace(/^Source\s+[a-z]+(?::\/\/|:)\S*\s+/i, '')
    const failedMatch = cleaned.match(/failed to load results:\s*(.+)/i)
    if (failedMatch) cleaned = failedMatch[1]
    return cleaned.replace(/\\n/g, ' ').trim() || 'Unknown error occurred'
  }

  const SORT_OPTIONS = [
    { value: 'best', label: 'Best' },
    { value: 'seeders', label: 'Seeders' },
    { value: 'smallest', label: 'Smallest' },
    { value: 'new', label: 'Newest' },
    { value: 'old', label: 'Oldest' },
    { value: 'batch', label: 'Batch' }
  ]
  const QUALITY_OPTIONS = [
    { value: '1080', label: '1080p' },
    { value: '720', label: '720p' },
    { value: '540', label: '540p' },
    { value: '480', label: '480p' },
    { value: '', label: 'Any' }
  ]
</script>

<script>
  import TorrentCard from '@/modals/torrent/components/TorrentCard.svelte'
  import TorrentCardSk from '@/components/skeletons/TorrentCardSk.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import ErrorCard from '@/components/cards/ErrorCard.svelte'
  import { onDestroy } from 'svelte'
  import { writable } from 'simple-store-svelte'
  import { SEASONAL } from '@/modules/bridge.js'
  import {
    torrentSearchMeta,
    requestLongerHostTimeout,
    searchExtendedTorrentResults
  } from '@/modules/seasonal/grab/torrentSearch.js'
  import { LONG_HOST_TIMEOUT_MS } from '@/modules/seasonal/grab/cascadeSearch.js'

  /** @type {{ media: Media, episode?: number, autoplayBest?: boolean }} */
  export let search
  export let close

  let containerEl
  let countdown = 5
  let timeoutHandle
  const maxEpisode = 10_000
  const updateEpisode = debounce((value) => { if (search.episode !== value) search.episode = value }, 500)
  $: sortLabel = SORT_OPTIONS.find((o) => o.value === $settings.torrentSort)?.label || 'Best'
  $: qualityLabel = QUALITY_OPTIONS.find((o) => o.value === $settings.rssQuality)?.label || 'Any'
  $: sortMenuItems = SORT_OPTIONS.map((o) => ({
    label: o.label,
    value: $settings.torrentSort === o.value ? '✓' : undefined,
    valueCSS: 'text-primary font-size-18 font-weight-very-bold',
    close: true,
    onSelect: () => { $settings.torrentSort = o.value }
  }))
  $: qualityMenuItems = QUALITY_OPTIONS.map((o) => ({
    label: o.label,
    value: $settings.rssQuality === o.value ? '✓' : undefined,
    valueCSS: 'text-primary font-size-18 font-weight-very-bold',
    close: true,
    onSelect: () => { $settings.rssQuality = o.value }
  }))

  $: episodeSearch = search?.episode
  /** One-shot from middle-click, or persistent RSS autoplay setting. */
  $: autoplayEnabled = !!search?.autoplayBest || $settings.rssAutoplay

  /**
   * @param {ReturnType<typeof getBest>} promise
   * @param {boolean} ready
   * @param {boolean} enabled
   */
  async function autoPlay (promise, ready, enabled) {
    const best = await promise
    if (!search || !best || !ready) return
    if (enabled) {
      clearTimeout(timeoutHandle)
      const decrement = () => {
        countdown--
        if (countdown === 0) {
          play(best)
        } else {
          timeoutHandle = setTimeout(decrement, 1000)
        }
      }
      timeoutHandle = setTimeout(decrement, 1000)
    }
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

  async function addCachedHashes(cachedHashes) {
    if (!cachedHashes?.length) return
    const cachedTorrents = []
    const torrents = [...completedTorrents.value, ...seedingTorrents.value, ...stagingTorrents.value, loadedTorrent.value].filter(Boolean)
    for (const cached of cachedHashes) {
      const torrent = torrents.find(torrent => torrent.infoHash === cached.hash)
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
        seeders: torrent.totalSeeders ?? 0,
        leechers: torrent.totalLeechers ?? 0,
        hash: torrent.infoHash,
        size: torrent.size,
        date: torrent.date,
        accuracy: isLocked ? 'high' : 'medium',
        parseObject: (await anitomyscript(title))?.[0],
        source: { managed: true, name: `Local (${torrent.staging ? 'Staging' : torrent.seeding ? 'Seeding' : torrent.current ? 'Now Playing' : 'Completed'})` }
      })
    }
    if (cachedTorrents.length) results.update(result => ({ ...result, torrents: [...(result?.torrents ?? []), ...cachedTorrents] }))
  }

  async function queryExtensions (request) {
    $results = {}
    const cachedHashes = []
    for (const resolvedHash of getHash(search?.media?.id, { episode: search?.episode, client: true, batchGuess: true }, false, true, true) ?? []) {
      if (resolvedHash) {
        const cachedFile = getId(resolvedHash, { fileHash: resolvedHash }, true)
        if (cachedFile) cachedHashes.push(cachedFile)
        else {
          const cachedTorrent = getId(resolvedHash, {}, true)
          if (cachedTorrent) cachedHashes.push(cachedTorrent)
        }
      }
    }
    await addCachedHashes(cachedHashes)
    debug(`Querying extensions for torrent sources for ${search?.media?.id}`)
    let promises
    try {
      // Fetch all resolutions; rssQuality filters the list in sortResults.
      promises = await getTorrentResults({ ...request, batch, movie, resolution: '' })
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
    results.update(r => ({ ...r, resolved: true }))
    debug(`All query promises have successfully been resolved for ${search?.media?.id}:E${search?.episode}`, JSON.stringify(Array.from(uniqueErrors)))
    const errorsArray = Array.from(uniqueErrors)
    if (errorsArray.some(msg => msg?.includes('sources configured') || msg?.includes('Sources are inactive'))) return { errors: errorsArray.map((message) => ({ message })), errorCardOnly: true }
    const emptyResult = (msg) => /found no results|no matching releases|none were usable/i.test(String(msg || ''))
    if ($status !== 'offline' && errorsArray.some(emptyResult) && (search?.media?.status !== 'FINISHED' || !search?.media?.episodes) && (getMediaMaxEp(search?.media, true) < search?.episode)) {
      return { errors: [ { message: `${anilistClient.title(search.media)} ${search.media?.format !== 'MOVIE' || (getMediaMaxEp(search?.media, false) > 1) ? `Episode ${search.media.nextAiringEpisode?.episode || search.episode}` : ``} hasn't released yet! ${search?.media?.nextAiringEpisode?.timeUntilAiring ? `\n${search.media?.format !== 'MOVIE' || (getMediaMaxEp(search?.media, false) > 1) ? `This episode` : `This movie`} will be released on ${new Date(Date.now() + search.media.nextAiringEpisode?.timeUntilAiring * 1000).toDateString()}` : ''}` }], errorCardOnly: true }
    }
    // Empty-source replies → readable ErrorCard, not striped extension error rows
    if (errorsArray.length && errorsArray.every(emptyResult)) {
      return { errors: [{ message: 'found no results' }], errorCardOnly: true }
    }
    return { errors: Array.from(uniqueErrors).map((message) => ({ message })) }
  }

  let extendedSearching = false

  // Resolution is a display filter — changing the dropdown must not wipe/refetch results.
  $: queries = queryExtensions({ ...search })
  $: errors = getErrors({...search}, queries)

  $: queryResults = sortResults(
    $results?.torrents,
    $settings.torrentSort,
    $settings.seasonal?.trustedFirst !== false,
    $settings.rssQuality
  )
  $: lookup = queryResults?.results

  $: best = null
  let current = 0
  let bestPromiseId = current
  $: {
    bestPromiseId = ++current
    resolveBest(search, lookup, $settings.audioLanguage, $settings.torrentProvider)
  }
  async function resolveBest(search, lookup, audioLanguage, torrentProvider = []) {
    const result = await getBest(search, lookup, audioLanguage, torrentProvider)
    if (bestPromiseId === current) best = result
  }

  $: lookupHidden = queryResults?.hiddenResults
  $: lookupUsenet = queryResults?.usenetResults
  let viewHidden = false
  let viewUsenet = false

  $: if (!autoplayEnabled) clearTimeout(timeoutHandle)
  $: autoPlay(best, $results?.resolved, autoplayEnabled)

  const lastMagnet = cache.getEntry(caches.HISTORY, 'lastMagnet')?.[`${search?.media?.id}`]?.[`${search?.episode}`] || cache.getEntry(caches.HISTORY, 'lastMagnet')?.[`${search?.media?.id}`]?.batch
  let searchText = ''

  $: searchFoldKey = `${search?.media?.id ?? ''}:${search?.episode ?? ''}`
  $: {
    searchFoldKey
    viewHidden = false
    viewUsenet = false
  }

  $: timedOutHosts = $torrentSearchMeta?.timedOutHosts || []
  $: showTimeoutWarn = timedOutHosts.length > 0 &&
    $torrentSearchMeta?.at > 0 &&
    $results?.resolved
  $: extendedAvailable = $torrentSearchMeta?.extendedAvailable !== false
  $: extendedDone = !!$torrentSearchMeta?.extendedDone
  $: showExtendedCta = $results?.resolved &&
    !$results?.torrents?.length &&
    extendedAvailable &&
    !extendedDone &&
    !extendedSearching

  function refreshSearch () {
    queries = queryExtensions({ ...search })
  }

  function retryWithLongerTimeout () {
    requestLongerHostTimeout(LONG_HOST_TIMEOUT_MS)
    toast.message('Retrying with longer wait', {
      description: `Waiting up to ${Math.round(LONG_HOST_TIMEOUT_MS / 1000)}s per source`
    })
    refreshSearch()
  }

  /** Second-phase TsukiHime search — slower, opt-in when primary sources miss. */
  async function runExtendedSearch () {
    if (!$results?.resolved || extendedSearching || extendedDone || !search?.media?.id) return
    if (!Number.isFinite(Number(search.episode)) || Number(search.episode) < 1) return
    extendedSearching = true
    toast.message('Extended search…', { description: 'Querying TsukiHime (slower mirror)' })
    try {
      const found = await searchExtendedTorrentResults({
        media: search.media,
        episode: search.episode,
        resolution: ''
      })
      if (!found?.length) {
        toast.message('Extended search found nothing')
        return
      }
      const missingPeers = found.some((e) => e.seeders == null && e.leechers == null)
      const processed = (!settings.value.torrentAutoScrape || !missingPeers)
        ? await updatePeerCounts(found, true)
        : await updatePeerCounts(found, false)
      const existing = new Set(($results.torrents || []).map((t) => t.hash || t.link || t.title).filter(Boolean))
      const fresh = (processed || found).filter((t) => !existing.has(t.hash || t.link || t.title))
      if (fresh.length) addResults(fresh, { name: 'Extended' })
      toast.success(`Extended search found ${fresh.length || found.length} result${(fresh.length || found.length) === 1 ? '' : 's'}`)
    } catch (err) {
      toast.error(err?.message || 'Extended search failed')
      torrentSearchMeta.value = { ...torrentSearchMeta.value, extendedDone: true, at: Date.now() }
    } finally {
      extendedSearching = false
    }
  }
  /** @param {import('../../../../extensions').TorrentResult} result */
  function play (result) {
    if (result?.usenetUnconfigured || (result?.kind === 'nzb' && !$settings.seasonal?.usenet?.enabled)) {
      toast.warning('Usenet not configured', {
        description: 'Enable Seasonal → Usenet archives and set a download client to use NZB results.'
      })
      return
    }
    if (result?.kind === 'nzb') {
      queueNzb(result)
      return
    }
    $currentMedia = search
    $currentMedia.accuracy = result.accuracy
    const existingMagnets = cache.getEntry(caches.HISTORY, 'lastMagnet') || {}
    cache.setEntry(caches.HISTORY, 'lastMagnet', { ...existingMagnets, [search?.media?.id]: !result.parseObject?.episode_number || Array.isArray(result.parseObject.episode_number) ? { [`batch`]: result } : { ...(existingMagnets[search?.media?.id] || {}), [`${search.episode}`]: result } })
    add(result.link, { media: search?.media, episode: search?.episode }, result.hash)
    close()
  }

  /** @param {import('../../../../extensions').TorrentResult} result */
  function queue (result) {
    if (result?.usenetUnconfigured || (result?.kind === 'nzb' && !$settings.seasonal?.usenet?.enabled)) {
      toast.warning('Usenet not configured', {
        description: 'Enable Seasonal → Usenet archives and set a download client to use NZB results.'
      })
      return
    }
    if (result?.kind === 'nzb') {
      queueNzb(result)
      return
    }
    if (!result?.link) return
    const existingMagnets = cache.getEntry(caches.HISTORY, 'lastMagnet') || {}
    cache.setEntry(caches.HISTORY, 'lastMagnet', { ...existingMagnets, [search?.media?.id]: !result.parseObject?.episode_number || Array.isArray(result.parseObject.episode_number) ? { [`batch`]: result } : { ...(existingMagnets[search?.media?.id] || {}), [`${search.episode}`]: result } })
    stage(result.link, { media: search?.media, episode: search?.episode }, result.hash)
    toast.success('Queued for download')
  }

  /** @param {import('../../../../extensions').TorrentResult} result */
  async function queueNzb (result) {
    try {
      const usenet = $settings.seasonal?.usenet || {}
      const res = await SEASONAL.enqueueNzb({
        client: usenet.client || 'sabnzbd',
        url: usenet.clientUrl,
        apiKey: usenet.clientApiKey,
        password: usenet.clientApiKey,
        category: usenet.category,
        nzbUrl: result.nzbUrl || result.link,
        apikey: usenet.amenzbApiKey,
        name: result.title
      })
      if (!res?.ok) {
        toast.error('Usenet enqueue failed', { description: res?.error || 'Check SABnzbd/NZBGet settings' })
        return
      }
      toast.success('NZB queued', { description: 'Sent to your Usenet download client' })
    } catch (e) {
      toast.error('Usenet enqueue failed', { description: e?.message || String(e) })
    }
  }

  function episodeInput ({ target }) {
    const episode = Math.floor(Number(target.value))
    const episodeValue = episode > maxEpisode ? maxEpisode : episode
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

  function autoPlayToggle() {
    $settings.rssAutoplay = !$settings.rssAutoplay
    if ($settings.rssAutoplay) countdown = 5
  }

  onDestroy(() => {
    clearTimeout(timeoutHandle)
    viewHidden = false
    viewUsenet = false
    $results = {}
    search = null
    best = null
    current = 0
    bestPromiseId = 0
    scraping = false
    errorCardOnly = false
  })
</script>
<div bind:this={containerEl}>
  <div class='controls w-full bg-very-dark position-sticky top-0 z-10 pt-md-wh-20 pb-5 px-30 mb-10'>
    <div class='d-flex'>
      <h3 class='mb-0 font-weight-bold text-white title mr-5 font-scale-40'>{anilistClient.title(search?.media)}</h3>
      <button type='button' class='btn btn-square bg-dark-very-light mt-20 ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0' use:click={close}><X size='1.7rem' strokeWidth='3'/></button>
      <div class='position-absolute top-0 left-0 w-full h-full z--1 pointer-events-none'>
        <div class='position-absolute w-full h-full overflow-hidden' >
          <SmartImage class='img-cover w-full h-full' images={[
            search.media.bannerImage,
            ...(search.media.trailer?.id ? [
              `https://i.ytimg.com/vi/${search.media.trailer.id}/maxresdefault.jpg`,
              `https://i.ytimg.com/vi/${search.media.trailer.id}/hqdefault.jpg`] : []),
            () => getKitsuMappings(search.media.id).then(metadata =>
              [metadata?.included?.[0]?.attributes?.coverImage?.original,
              metadata?.included?.[0]?.attributes?.coverImage?.large,
              metadata?.included?.[0]?.attributes?.coverImage?.small,
              metadata?.included?.[0]?.attributes?.coverImage?.tiny]),
            () => getEpisodeMetadataForMedia(search.media).then(metadata => metadata?.[1]?.image),
            search.media.coverImage?.extraLarge]}
          />
        </div>
        <div class='position-absolute top-0 left-0 w-full h-full' style='background: var(--torrent-banner-gradient)' />
      </div>
    </div>
    <div class='input-group mt-20 h-40 long-input z-11'>
      <Search size='2.6rem' strokeWidth='2.5' class='position-absolute z-10 text-dark-light h-full pl-10 pointer-events-none' />
      <input
        type='search'
        class='form-control bg-dark-very-light pl-40 pr-30 rounded-3 h-40 text-truncate'
        autocomplete='off'
        spellcheck='false'
        data-option='search'
        placeholder='Filter torrents by text, or manually specify one by pasting a magnet link or torrent file' bind:value={searchText} />
      <div class='position-absolute right-0 h-full d-flex'>
        <NestedDropdown direction='left' panelHeightPadding={6.5} title='More Filters' alignStart={true} {containerEl} items={[
            {
              icon: Paintbrush,
              label: 'Auto-Scrape Results',
              value: $settings.torrentAutoScrape ? 'On' : 'Off',
              onSelect: () => $settings.torrentAutoScrape = !$settings.torrentAutoScrape
            },
            {
              icon: ListMusic,
              label: 'Preferred Audio',
              value: languages.find(language => language.value === $settings.audioLanguage)?.label,
              children: languages.map(language => ({
                label: language.label,
                value: language.value === $settings.audioLanguage ? '✓' : undefined,
                valueCSS: 'text-primary font-size-18 font-weight-very-bold',
                onSelect: () => $settings.audioLanguage = language.value
              })),
            }
          ]}>
          <button type='button' class='options h-full bg-transparent shadow-none border-0 pointer p-0 pr-10 muted d-flex align-items-center' title='More Options'>
            <EllipsisVertical size='2rem' />
          </button>
        </NestedDropdown>
      </div>
    </div>
    <div class='row mt-10'>
      <div class='col-12 col-sm-6 d-flex align-items-center justify-content-center justify-content-sm-start'>
        <div class='d-flex align-items-center mr-5' title='Toggle Autoplay'>
          <Timer size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <button type='button' class='form-control w-full bg-dark-very-light pointer control text-nowrap {!$settings.rssAutoplay ? `pl-15` : `px-25`}' use:click={() => autoPlayToggle()}>
          <span class:ml-20={!$settings.rssAutoplay} class:ml-10={$settings.rssAutoplay}>
            {#if $settings.rssAutoplay}
              Autoplay [{countdown}]
            {:else}
              Autoplay [Off]
            {/if}
          </span>
          </button>
        </div>
        <div class='d-flex align-items-center mr-5' style='width: calc(5.2rem + {(String(episodeSearch).length <= 10 ? String(episodeSearch).length : 10) * 1}rem) !important' title='Episode'>
          <Clapperboard size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <input type='number' inputmode='numeric' pattern='[0-9]*' max={maxEpisode} class='form-control bg-dark-very-light pl-40 control' placeholder='5' step='1' value={episodeSearch} on:input={episodeInput} disabled={(!search.episode && search.episode !== 0) || movie} />
        </div>
      </div>
      <div class='col-12 col-sm-6 d-flex align-items-center mt-5 justify-content-center mt-sm-0 justify-content-sm-end'>
        <div class='d-flex align-items-center mr-5' data-toggle='tooltip' data-placement='top' data-title='Extended Search (TsukiHime)'>
          <button
            type='button'
            class='btn btn-square bg-dark-very-light ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0'
            use:click={runExtendedSearch}
            disabled={!$results?.resolved || !extendedAvailable || extendedDone || extendedSearching}
          >
            <Telescope size='1.8rem' class={extendedSearching ? 'spinning' : ''} />
          </button>
        </div>
        <div class='d-flex align-items-center mr-5' data-toggle='tooltip' data-placement='top' data-title='Refresh Search Results'>
          <button type='button' class='btn btn-square bg-dark-very-light ml-auto d-flex align-items-center justify-content-center rounded-2 flex-shrink-0' use:click={refreshSearch} disabled={!$results?.resolved}><RefreshCw size='1.8rem' class={!$results?.resolved ? 'spinning' : ''} /></button>
        </div>
        <div class='d-flex align-items-center pr-5 position-relative' title='Sorting Preference'>
          <ArrowDownWideNarrow size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <NestedDropdown direction='left' panelHeightPadding={6.5} title='Sort' alignStart={true} {containerEl} items={sortMenuItems}>
            <button type='button' class='form-control w-full bg-dark-very-light pl-40 pr-25 control text-nowrap text-start pointer'>
              {sortLabel}
            </button>
          </NestedDropdown>
        </div>
        <div class='d-flex align-items-center position-relative' title='Video Quality'>
          <MonitorCog size='2.75rem' class='position-absolute z-10 text-dark-light pl-10 pointer-events-none' />
          <NestedDropdown direction='left' panelHeightPadding={6.5} title='Quality' alignStart={true} {containerEl} items={qualityMenuItems}>
            <button type='button' class='form-control w-full bg-dark-very-light pl-40 pr-25 control text-nowrap text-start pointer'>
              {qualityLabel}
            </button>
          </NestedDropdown>
        </div>
      </div>
    </div>
  </div>
  <div class='mt-15 mb-sm-15 px-30'>
    {#if showTimeoutWarn}
      <div class='timeout-warn d-flex flex-column flex-sm-row align-items-sm-center mb-15 px-15 py-12 rounded-3'>
        <div class='flex-grow-1 text-white-50 font-size-14 mb-10 mb-sm-0 mr-sm-15'>
          Some sources timed out ({timedOutHosts.join(', ')}) after {Math.round(($torrentSearchMeta?.hostTimeoutMs || 5000) / 1000)}s.
          Results may be incomplete — retry with a longer wait if needed.
        </div>
        <button
          type='button'
          class='btn btn-sm bg-dark-very-light text-white flex-shrink-0'
          use:click={retryWithLongerTimeout}
        >
          Retry ({Math.round(LONG_HOST_TIMEOUT_MS / 1000)}s)
        </button>
      </div>
    {/if}
    {#if showExtendedCta}
      <div class='extended-cta d-flex flex-column flex-sm-row align-items-sm-center mb-15 px-15 py-12 rounded-3'>
        <div class='flex-grow-1 text-white font-size-14 mb-10 mb-sm-0 mr-sm-15'>
          <div class='font-weight-bold mb-5'>No results from fast sources</div>
          <div class='text-white-50'>Try extended search — queries TsukiHime (slower, often finds more releases).</div>
        </div>
        <button
          type='button'
          class='btn btn-sm bg-primary text-white flex-shrink-0 d-flex align-items-center'
          use:click={runExtendedSearch}
          disabled={extendedSearching}
        >
          <Telescope size='1.5rem' class='mr-5 {extendedSearching ? `spinning` : ``}' />
          Extended Search
        </button>
      </div>
    {/if}
    {#await errors then errorResult}
      {#if errorResult?.errorCardOnly && $results?.resolved && !$results?.torrents?.length}
        <div class={showExtendedCta ? 'mt-15' : 'mt-80'}>
          {hideErrors()}
          <ErrorCard promise={Promise.resolve(errorResult)} />
        </div>
      {/if}
    {/await}
    {#if $results?.torrents?.length && !$results?.resolved && ($results?.torrents?.length !== lookupHidden?.length) && (!best || !Object.values(best)?.length)}
      <TorrentCardSk />
    {:else if $results?.torrents?.length}
      {#if best}<TorrentCard type='best' countdown={autoplayEnabled && $results?.resolved ? countdown : -1} result={best} {play} {queue} media={search.media} episode={search.episode} />{/if}
      {#if lastMagnet}
        {#each filterResults(lookup, searchText) as result}
          {#if ((result.link === lastMagnet.link) || (result.hash === lastMagnet.hash)) && (result.seeders ?? 0) > 1 && ((best?.link !== lastMagnet.link) && (best?.hash !== lastMagnet.hash)) }
            <TorrentCard type='magnet' result={result} {play} {queue} media={search.media} episode={search.episode} />
          {/if}
        {/each}
      {/if}
    {/if}
    {#each filterResults(lookup, searchText) as result}
      {#if ((best?.link !== result.link) && (best?.hash !== result.hash)) && (!lastMagnet || (((result.link !== lastMagnet.link) || (result.hash !== lastMagnet.hash)) || (result.seeders ?? 0) <= 1))}
        <TorrentCard {result} {play} {queue} media={search.media} episode={search.episode} />
      {/if}
    {/each}
    {#if queries}
      {#await queries then queries}
        {#each queries as [key, extension] (key)}
          {@const extensionName = `${(extension.name).slice(0, 25)}${extension?.name?.length > 25 ? '...' : ''}`}
          {#await extension.promise}
            <TorrentCardSk name={extensionName} icon={extension.icon || 'none'} />
          {:then resolved}
            {#if !resolved?.errors?.length}
              {addResults(Array.isArray(resolved) ? resolved : (resolved?.results || []), { name: extensionName, icon: extension.icon })}
            {/if}
          {/await}
        {/each}
      {/await}
    {/if}
    {#if !$results?.resolved}
      {#each Array.from({ length: $results?.torrents?.length ? Math.max(15 - $results.torrents.length, 0) : 15 }) as _}
        <TorrentCardSk />
      {/each}
    {/if}
    {#if lookupHidden?.length && $results?.torrents?.length && filterResults(lookupHidden, searchText)?.length}
      <button type='button' class='long-button mb-10 control bd-highlight h-50 btn w-full p-5 rounded-3 d-flex align-items-center font-size-16 font-weight-semi-bold overflow-hidden' class:bg-dark={!viewHidden} class:bg-primary={viewHidden} use:click={()=> { viewHidden = !viewHidden }}>
        <span class='ml-20'>{lookupHidden?.length} Unseeded Result{lookupHidden?.length > 1 ? 's' : ''} (Unavailable)</span>
        <svelte:component this={ viewHidden ? ChevronUp : ChevronDown } class='ml-auto mr-10' size='2.2rem' />
      </button>
      {#if viewHidden}
        {#each filterResults(lookupHidden, searchText) as result}
          {#if (!best || ((best.link !== result.link) && (best.hash !== result.hash))) && (!lastMagnet || (((result.link !== lastMagnet.link) || (result.hash !== lastMagnet.hash)) || (result.seeders ?? 0) <= 1))}
            <div class='unavailable'><TorrentCard {result} {play} {queue} media={search.media} episode={search.episode} /></div>
          {/if}
        {/each}
      {/if}
    {/if}
    {#if lookupUsenet?.length && filterResults(lookupUsenet, searchText)?.length}
      <button type='button' class='long-button mb-10 control bd-highlight h-50 btn w-full p-5 rounded-3 d-flex align-items-center font-size-16 font-weight-semi-bold overflow-hidden' class:bg-dark={!viewUsenet} class:bg-primary={viewUsenet} use:click={() => { viewUsenet = !viewUsenet }} title='NZB results found, but Usenet download is not configured in Seasonal settings'>
        <span class='ml-20 text-left'>{lookupUsenet.length} Usenet / NZB result{lookupUsenet.length > 1 ? 's' : ''} — not configured for download</span>
        <svelte:component this={ viewUsenet ? ChevronUp : ChevronDown } class='ml-auto mr-10 flex-shrink-0' size='2.2rem' />
      </button>
      {#if viewUsenet}
        <p class='text-muted font-size-12 px-20 mb-10'>
          These NZB matches are available from indexers, but Shiru will not download them until you enable <strong>Seasonal → Usenet archives</strong> and set a SABnzbd or NZBGet client.
        </p>
        {#each filterResults(lookupUsenet, searchText) as result}
          <div class='unavailable'><TorrentCard {result} {play} {queue} media={search.media} episode={search.episode} /></div>
        {/each}
      {/if}
    {/if}
    {#if queries && !errorCardOnly}
      {#await queries then queries}
        {#each queries as [key, extension] (key)}
          {@const extensionName = `${(extension.name).slice(0, 25)}${extension?.name?.length > 25 ? '...' : ''}`}
          {#await extension.promise then resolved}
            {#if resolved?.errors?.length}
              <TorrentCard type='error' result={{ title: cleanErrorMessage(resolved.errors[0].message), source: { name: extensionName, icon: extension.icon } }} media={search.media} episode={search.episode} />
            {/if}
          {:catch error}
            <TorrentCard type='error' result={{ title: cleanErrorMessage(error?.message), source: { name: extensionName, icon: extension.icon } }} media={search.media} episode={search.episode} />
          {/await}
        {/each}
      {/await}
    {/if}
  </div>
</div>

<style>
  .unavailable {
    opacity: 0.6;
  }

  .timeout-warn {
    background: hsla(38, 90%, 45%, 0.18);
    border: 1px solid hsla(38, 90%, 55%, 0.35);
  }

  .extended-cta {
    background: hsla(210, 70%, 45%, 0.18);
    border: 1px solid hsla(210, 70%, 60%, 0.4);
  }

  .controls {
    box-shadow: 0 1rem 1rem var(--dark-color-dim);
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
  :global(.spinning) {
    animation: spin 1s linear infinite;
  }
  @keyframes spin {
    from {
      transform: rotate(0deg);
    }
    to {
      transform: rotate(360deg);
    }
  }
</style>