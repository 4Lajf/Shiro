<script context='module'>
  import { animeSchedule, feedOrNull } from '@/modules/anime/animeschedule.js'
  import { malDubs } from '@/modules/anime/animedubs.js'
  import { humanDay, windowsDate } from '@/modules/humanDate.js'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { createListener, past } from '@/modules/util.js'

  const episodeRx = /Episode (\d+) - (.*)/
  const { reactive, init } = createListener(['torrent-button'])
  init(true)

  /** "Mon, Nov 23" in the viewer's locale. */
  const dayDate = (date) => humanDay(date, { weekday: false })

  async function dubbedEpisode(i, media) {
    if (!settings.value.cardAudio) return
    const episode = i + 1
    const entry = (await feedOrNull(animeSchedule.dubAiringLists))?.find(entry => entry.media?.media?.id === media.id)
    const episodeEntry = (await feedOrNull(animeSchedule.dubAiredLists))?.find(entry => entry?.id === media.id && entry?.episode?.aired === episode)
    if (entry && !episodeEntry) {
      const airingEntry = entry?.media?.media?.airingSchedule?.nodes.find((entry) => entry.episode === episode)
      const airingSchedule = airingEntry || entry?.media?.media?.airingSchedule?.nodes[episode - 1] || entry?.media?.media?.airingSchedule?.nodes[0]
      const isDelayed = (episodeDate) => !!(episodeDate && (((new Date(entry.delayedUntil) >= new Date(episodeDate)) && ((new Date(entry.delayedFrom) > new Date(episodeDate)) || (new Date(entry.delayedUntil).getTime() === new Date(episodeDate).getTime()) || ((new Date(entry.delayedFrom) <= new Date(episodeDate)) && (entry.episodeNumber === entry.media?.media?.airingSchedule?.nodes[0].episode) && (new Date(entry.delayedUntil).getTime() === new Date(entry.media?.media?.airingSchedule?.nodes[0].airingAt).getTime()))) && (new Date(entry.delayedUntil) > new Date())) || entry.delayedIndefinitely))
      const delayed = isDelayed(entry.episodeDate) || (airingEntry && isDelayed(airingSchedule?.airingAt))
      const numberOfEpisodes = entry.subtractedEpisodeNumber || 1
      if (entry.episodeDate && entry.episodeNumber <= episode) {
        // Dates and countdowns, never "Suspended" or "(Delayed)" (owner). A new date: that date, counting down. No new date: the first
        // missing episode shows the date it was due (the delay's start); later ones show no dub date, since a projected weekly date
        // would read as a schedule for a dub that stopped (Yu-Gi-Oh! Go Rush!! showed "due Wed, Jun 7").
        if (entry.delayedIndefinitely) {
          if (episode !== entry.episodeNumber) return
          const dueAt = dueDateOf(entry)
          // No airdate: a past date would mark the episode as dubbed (the dub label and the list's own dates read `airdate`).
          return dueAt ? { airdate: null, text: `due ${dayDate(dueAt)}`, delayed: true } : undefined
        }
        const weeks = entry.episodeNumber >= episode ? 0 : episode - entry.episodeNumber
        const due = past(new Date(entry.episodeDate), weeks, true)
        const airDate = delayed ? past(new Date(entry.delayedUntil), weeks, true) : due
        return { airdate: airDate, text: ((episode > entry.episodeNumber) && (numberOfEpisodes > 4) && !entry.unaired) ? '–' : delayed ? `${dayDate(airDate)} · ${since(airDate)}` : since(airDate), delayed: delayed }
      } else if (airingSchedule && airingSchedule.episode <= episode) {
        const at = new Date(airingSchedule.airingAt)
        return { airdate: airingSchedule.airingAt, text: delayed ? `${dayDate(at)} · ${since(at)}` : since(at), delayed: delayed && !entry.delayedIndefinitely }
      } else {
        return { airdate: new Date().toISOString(), text: `Finished`, delayed: false }
      }
    } else if (episodeEntry) {
      return { airdate: episodeEntry.episode.airedAt, text: `${since(new Date(episodeEntry.episode.airedAt))}`, delayed: false }
    } else if ((await malDubs.dubLists.value)?.incomplete?.includes(media.idMal) && (await feedOrNull(animeSchedule.dubAiredLists))?.find(entry => entry?.id === media.id && entry?.episode?.aired === 1)) {
      return { text: '–', delayed: true, notPlanned: true }
    } else if (!entry && !episodeEntry && (media.seasonYear >= new Date().getFullYear()) && await malDubs.isDubMedia(media)) {
      return { text: '–', delayed: false }
    }
  }
</script>

<script>
  import { loadedTorrent, completedTorrents, seedingTorrents, stagingTorrents } from '@/modules/torrent.js'
  import { status as networkStatus } from '@/modules/networking.js'
  import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
  import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'
  import { warmEpisodeReleases } from '@/modules/seasonal/grab/rankedModal.js'
  import { since, monthDay, matchPhrase, capitalize } from '@/modules/util.js'
  import { click } from '@/modules/lib/click.js'
  import { onDestroy, tick } from 'svelte'
  import { episodeByAirDate } from '@/modules/extensions/handler.js'
  import { liveAnimeProgress } from '@/modules/anime/animeprogress.js'
  import { getHash, animeHashVersion } from '@/modules/anime/animehash.js'
  import { wrongEpisodeChanged } from '@/modules/library/wrongEpisode.js'
  import { getAniMappings, getMappedEpisodeCount, hasZeroEpisode, durationMap, dueDateOf } from '@/modules/anime/anime.js'
  import { episodeTitle, pickEpisodeTitle, usableEpisodeTitle } from '@/modules/anime/episodeTitle.js'
  import { loadTvmazeEpisodeTitles, TVMAZE_CREDIT } from '@/modules/anime/tvmazeTitles.js'
  import { withTvmazeTitles } from '@/modules/anime/tvmazeEpisodes.js'
  import { episodesList, malEpisode, MAL_WAIT_MS } from '@/modules/episodes.js'
  import { createRowAnswers } from '@/modules/anime/episodeRowAnswers.js'
  import { answerNow } from '@/modules/anime/episodeColumnPace.js'
  import EpisodeListSk from '@/components/skeletons/EpisodeListSk.svelte'
  import TorrentButton from '@/components/TorrentButton.svelte'
  import AudioLabel from '@/components/AudioLabel.svelte'
  import SmartImage from '@/components/visual/SmartImage.svelte'
  import { MoreHorizontal, ChevronLeft, ChevronRight } from 'lucide-svelte'

  export let media

  export let episodeOrder = true

  export let watched = false

  export let hasSpoiler = false

  export let episodeCount

  export let userProgress = 0

  export let play

  export let episodeLoad = null

  export let mobileList = false

  export let episodeList = []

  let mobileWaiting = null

  $: id = media.id
  $: idMal = media.idMal
  $: duration = media.duration
  $: animeProgress = liveAnimeProgress(id)

  // Ported from lycoris-cafe-v2: series of 15+ episodes split into clean pages of 12,
  // opening on the page holding the viewer's next episode.
  const PAGINATE_THRESHOLD = 15
  const PAGE_SIZE = 12
  const PAGER_SLOTS = 7

  let maxEpisodes = 12
  let page = 0
  let pageInitFor = null
  let lastOrder = episodeOrder

  $: orderedEpisodes = episodeList?.length ? (episodeOrder ? episodeList : [...episodeList].reverse()) : []
  $: paginated = orderedEpisodes.length >= PAGINATE_THRESHOLD
  $: totalPages = paginated ? Math.ceil(orderedEpisodes.length / PAGE_SIZE) : 1
  $: if (episodeOrder !== lastOrder) {
    lastOrder = episodeOrder
    page = 0
  }
  $: if (episodeList?.length && pageInitFor !== id) {
    pageInitFor = id
    if (paginated) {
      const nextEp = (Number(userProgress) || 0) + 1
      const idx = orderedEpisodes.findIndex((ep) => ep.episode === nextEp)
      page = idx >= 0 ? Math.floor(idx / PAGE_SIZE) : 0
    } else {
      page = 0
    }
  }
  $: safePage = Math.min(Math.max(page, 0), totalPages - 1)
  $: pageOffset = paginated ? safePage * PAGE_SIZE : 0
  $: currentEpisodes = paginated
    ? orderedEpisodes.slice(pageOffset, pageOffset + PAGE_SIZE)
    : orderedEpisodes

  function pageSpan (index) {
    const start = index * PAGE_SIZE
    const first = orderedEpisodes[start]
    const last = orderedEpisodes[Math.min(orderedEpisodes.length, start + PAGE_SIZE) - 1]
    if (!first || !last) return ''
    return first.episode === last.episode ? `${first.episode}` : `${first.episode}–${last.episode}`
  }

  $: pagerSlots = (() => {
    const last = totalPages - 1
    const at = (index) => ({ key: `page-${index}`, page: index })
    const run = (from, count) => Array.from({ length: count }, (_, i) => at(from + i))
    if (totalPages <= PAGER_SLOTS) return run(0, totalPages)
    const edge = PAGER_SLOTS - 2
    const gapStart = { key: 'gap-start', page: null }
    const gapEnd = { key: 'gap-end', page: null }
    if (safePage < edge - 1) return [...run(0, edge), gapEnd, at(last)]
    if (safePage > last - (edge - 1)) return [at(0), gapStart, ...run(last - edge + 1, edge)]
    return [at(0), gapStart, ...run(safePage - 1, 3), gapEnd, at(last)]
  })()

  $: visibleSpan = paginated ? pageSpan(safePage) : ''
  $: totalLastEp = episodeList?.length ? episodeList[episodeList.length - 1]?.episode : ''

  function goToPage (next, fromBottom = false) {
    const target = Math.min(Math.max(next, 0), totalPages - 1)
    if (target === safePage) return
    page = target
    if (fromBottom && container) {
      tick().then(() => {
        if (mobileList) container.scrollIntoView?.({ behavior: 'smooth', block: 'start' })
        else container.scrollTo?.({ top: 0, behavior: 'smooth' })
      })
    }
  }

  let requestId = 0
  // ani.zip's answer is waited for this long; then the episodes are listed without it and the list is built again when it comes.
  const ANIZIP_WAIT_MS = 2500
  // The app sources episode titles itself (owner 2026-11-04; `episodeTitle.js`): ani.zip's row, TVmaze's title (one cached
  // show list), AniList's streaming title, MyAnimeList's row (never the index server: release search only). Filler and
  // recap marks are MyAnimeList's (its own page, one per 100 episodes, cached); a card waits for it at most MAL_WAIT_MS.
  /** The credit line of each source whose titles the list shows (TVmaze's CC BY-SA credit). */
  let titleCredits = []
  const malRow = (episode) => malEpisode(idMal, episode)
  // A row's answers stay one promise while the column grows, so rows already there are not redrawn (episodeRowAnswers.js).
  const rowAnswers = createRowAnswers()
  // The first build takes MyAnimeList's rows (titles, filler marks) that are already in and is built again once the rest came
  // (episodeColumnPace.js).
  async function load (waitForMal = false) {
    const _requestId = ++requestId
    const cancelled = () => _requestId !== requestId
    const malStillComing = []

    // The list does not wait for ani.zip without a limit: a slow or failing ani.zip (its requests queue behind a pause after one
    // failure) left the page with no episode at all for as long as it took (seen twice on 2026-11-10). After ANIZIP_WAIT_MS the
    // episodes are listed from AniList's count, and when the answer arrives the list is built again with its titles and pictures.
    const asked = Promise.resolve(getAniMappings({ id, idMal })).then((m) => m || {}).catch(() => ({}))
    const early = await Promise.race([asked, new Promise((resolve) => setTimeout(() => resolve(null), ANIZIP_WAIT_MS))])
    if (cancelled()) return null
    if (early === null) {
      asked.then((late) => {
        if (cancelled() || !late?.episodes) return
        const again = load()
        // Rows already on screen stay until the new list is ready; an empty page keeps its placeholder rows meanwhile.
        if (!episodeList?.length) episodeLoad = again
      })
    }
    const mappings = early || {}
    const tvmaze = await loadTvmazeEpisodeTitles(id, mappings)
    if (cancelled()) return null
    let usedTvmaze = false
    const { specialCount, episodeCount: newEpisodeCount } = mappings
    const mappedEpisodeCount = getMappedEpisodeCount(media, mappings)
    const listEpisodeCount = Math.max(episodeCount || 0, mappedEpisodeCount || 0)
    // TVmaze's titles ride on ani.zip's rows, so each follows its row wherever the list places it (air-date matching, episode 0).
    const episodes = withTvmazeTitles(mappings.episodes, tvmaze)
    const getEpisode = (episode) => {
      const keys = Object.keys(episodes || {})
      const episodeData = episodes?.[episode] || episodes?.[`O${episode}`]
      // Handle mappings edge case where there are two entries with the same episode. This typically happens when a movie or special gets broken up into multiple parts for streaming e.g: https://anilist.co/anime/151384 and https://anilist.co/anime/194884
      if (episode === 1 && specialCount === 0 && episodes?.['1'] && episodes?.['O1'] && (media.format === 'MOVIE' || media.format === 'SPECIAL' || episodeData?.title?.en?.match(/MOVIE/i)) && keys.length > (media.episodes ?? 0) && media.status === 'FINISHED') {
        return episodes[keys[1]]
      }
      return episodeData
    }

    /** @type {{ zeroEpisode: object; airingAt: number; episode: number; filler?: boolean; dubAiring?: object; }[]} */
    let result = Array.from({ length: listEpisodeCount }, (_, i) => ({
      episode: i + 1, image: null, summary: null, rating: null, title: null, length: null, airdate: null, airingAt: null, filler: malRow(i + 1), dubAiring: dubbedEpisode(i, media)
    }))
    let alEpisodes = result

    // fallback: pull episodes from airing schedule if anime doesn't have expected episode count
    if (!(media.episodes && media.episodes === newEpisodeCount && media.status === 'FINISHED')) {
      const settled = media.airingSchedule
      if (settled?.length >= newEpisodeCount) {
        alEpisodes = settled.map((episode, i) => ({
          ...episode, airingAt: episode.airingAt, episode: episode.episode, filler: malRow(i + 1), dubAiring: dubbedEpisode(i, media)
        }))
      } else if (settled?.length) {
        const settledMap = settled.reduce((acc, { airingAt, episode }) => {
          acc[episode] = { airingAt, episode }
          return acc
        }, {})
        alEpisodes = alEpisodes.map((episode, i) => {
          const settledData = settledMap?.[episode.episode]
          if (settledData) return { ...episode, airingAt: settledData.airingAt ?? episode.airingAt, episode: settledData.episode ?? episode.episode, filler: malRow(i + 1), dubAiring: dubbedEpisode(i, media)}
          return episode
        })
      }
    }

    // AniList's count short of the list's: MyAnimeList's episode count fills it (its last page; its titles and air dates where that
    // page holds the episode). A slow or missing page waits at most MAL_WAIT_MS and falls back to the watched progress.
    if ((alEpisodes.length < episodeCount) || (!alEpisodes.length && !episodeCount)) {
      const eps = await Promise.race([
        Promise.resolve(episodesList.getEpisodeData(idMal)).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), MAL_WAIT_MS))
      ])
      if (cancelled()) return null
      if (eps?.length > 0) {
        const lastId = eps[eps.length - 1].episode_id
        alEpisodes = Array.from({ length: (lastId) }, (_, i) => {
          const row = eps.find(e => e.episode_id === (i + 1))
          return { episode: i + 1, image: null, summary: null, rating: null, title: row?.title ?? null, length: null, airdate: null, airingAt: row?.aired ?? null, filler: row || malRow(i + 1), dubAiring: dubbedEpisode(i, media) }
        })
      } else if ((media?.status === 'RELEASING' || media?.status === 'FINISHED')) {
        alEpisodes = Array.from({ length: (media?.mediaListEntry?.progress > 0 ? media?.mediaListEntry?.progress : 1) }, (_, i) => ({
          episode: i + 1, image: null, summary: null, rating: null, title: null, length: null, airdate: null, airingAt: null, filler: malRow(i + 1), dubAiring: dubbedEpisode(i, media)
        }))
      }
    }

    // Airing and MAL fallbacks must respect a rejected mapping count too.
    if (mappedEpisodeCount < newEpisodeCount) alEpisodes = alEpisodes.filter(({ episode }) => episode <= listEpisodeCount)

    let lastValidAirDate = null
    let lastDuration = durationMap[media?.format]
    let zeroAsFirstEpisode
    const zeroEpisode = await hasZeroEpisode(media, mappings)
    if (cancelled()) return null
    if (zeroEpisode) alEpisodes.unshift({ episode: 0, title: zeroEpisode[0].title, airingAt: media.airingSchedule?.nodes?.find(node => node.episode === 1)?.airingAt || zeroEpisode[0].airingAt, filler: malRow(0), dubAiring: dubbedEpisode(0, media)})
    for (const { episode, title: oldTitle, airingAt, filler, dubAiring } of alEpisodes?.length ? alEpisodes : [{ episode: 1, title: null, airingAt: null, filler: null, dubAiring: null }]) {
      if (cancelled()) return null
      const mal = waitForMal ? { done: true, value: await filler } : await answerNow(filler)
      if (!mal.done) malStillComing.push(filler)
      const airingPromise = await airingAt
      const alDate = airingPromise && new Date(typeof airingPromise === 'number' ? (airingPromise || 0) * 1000 : (airingPromise || 0))

      // validate by air date if the anime has specials AND doesn't have matching episode count
      const needsValidation = !(!specialCount || (media.episodes && media.episodes === newEpisodeCount && episodes && getEpisode(Number(episode))))
      const { image, summary, overview, rating, title: newTitle, tvmazeTitle, length, airdate } = needsValidation ? episodeByAirDate(null, episodes, episode) : (episodes && getEpisode(Number(episode)) || {})
      const streamingThumbnail = media.streamingEpisodes?.find(ep => episodeRx.exec(ep.title) && Number(episodeRx.exec(ep.title)[1]) === episode)?.thumbnail
      // MyAnimeList's title is used only when no other source has an English one (its row is asked for the mark anyway).
      const titleSources = { row: { title: newTitle }, tvmaze: tvmazeTitle, media, episode }
      const title = episode === 0 ? oldTitle : episodeTitle(titleSources, ['en']) || episodeTitle({ ...titleSources, mal: mal.value }) || pickEpisodeTitle([oldTitle])
      // TVmaze is credited when one of its titles is shown that no other source gives.
      if (title && episode !== 0 && title === usableEpisodeTitle(tvmazeTitle) && title !== episodeTitle({ ...titleSources, tvmaze: null })) usedTvmaze = true
      lastDuration = length || duration || lastDuration

      // fix any weird dates when maintainers are lazy.
      const scheduledEntry = media?.airingSchedule?.nodes.find((entry) => entry.episode === episode + (zeroEpisode ? 1 : 0))
      const scheduledDate = scheduledEntry ? new Date(scheduledEntry.airingAt * 1000) : null
      let validatedAiringAt = lastValidAirDate ? (((scheduledDate >= lastValidAirDate) || ((scheduledDate?.getDate() >= lastValidAirDate.getDate()) && (scheduledDate?.getMonth() >= lastValidAirDate.getMonth()) && (scheduledDate?.getFullYear() >= lastValidAirDate.getFullYear()))) ? scheduledDate : null) : scheduledDate
      if (!validatedAiringAt) {
        const fallbackAirDate = airdate ? new Date(airdate) : null
        validatedAiringAt = lastValidAirDate ? ((alDate || fallbackAirDate) >= lastValidAirDate) || (((alDate || fallbackAirDate)?.getDate() >= lastValidAirDate.getDate()) && ((alDate || fallbackAirDate)?.getMonth() >= lastValidAirDate.getMonth()) && ((alDate || fallbackAirDate)?.getFullYear() >= lastValidAirDate.getFullYear())) ? (alDate || fallbackAirDate) : null : (alDate || fallbackAirDate)
        if (validatedAiringAt) {
          lastValidAirDate = validatedAiringAt
        }
      } else {
        lastValidAirDate = validatedAiringAt
      }

      // fix for when multi-header sub releases aren't properly updated on Anilist, but the exact same dub multi-header release exists. Should prevent any episodes being marked unreleased if a dub clearly exists for it, therefore the sub exists.
      let _dubAiring = dubAiring
      if (_dubAiring && validatedAiringAt && media.status !== 'FINISHED') {
        _dubAiring = await dubAiring
        if (_dubAiring?.airdate && new Date(_dubAiring.airdate).getTime() < new Date(validatedAiringAt).getTime()) validatedAiringAt = _dubAiring.airdate
      }

      let zeroSummary
      if (episode === 0) { // might get lucky and randomly find the zero episode from anilist mappings
        const findZeroEpisode = (title, data) => {
          for (const route in data) if (matchPhrase(data[route]?.title?.en, title, 0.4)) return data[route]
          return null
        }
        const zeroEpisode = findZeroEpisode(title, mappings?.episodes)
        zeroSummary = zeroEpisode?.summary || zeroEpisode?.[0]?.summary || zeroEpisode?.overview || zeroEpisode?.[0]?.overview || 'Episode 0: a prequel, prologue or teaser that may matter to the story.'
        lastDuration = zeroEpisode?.length || zeroEpisode?.[0]?.length || lastDuration
      }
      if (zeroEpisode && episode === 1 && /episode\s*0/i.test(newTitle?.en || newTitle?.['x-jat'] || (typeof oldTitle === 'string' ? oldTitle : ''))) {
        zeroAsFirstEpisode = true
        continue // skip setting this episode as it's Episode 0
      }

      const episodeNumber = episode - (zeroAsFirstEpisode ? 1 : 0)
      const foundTitle = (media?.status === 'FINISHED' || (validatedAiringAt && new Date(validatedAiringAt).getTime() <= (Date.now() + 7 * 24 * 60 * 60 * 1000))) ? usableEpisodeTitle(title) : null
      result[episodeNumber - (!zeroEpisode ? 1 : 0)] = { zeroEpisode, episode: episodeNumber, image: (media?.status === 'FINISHED' || (validatedAiringAt && new Date(validatedAiringAt).getTime() <= (Date.now() + 7 * 24 * 60 * 60 * 1000))) ? episode === 0 ? zeroEpisode[0]?.thumbnail : result.some((ep) => ep.image === (image || streamingThumbnail) && ep.episode !== episodeNumber) ? null : (image || streamingThumbnail) : null, summary: (media?.status === 'FINISHED' || (validatedAiringAt && new Date(validatedAiringAt).getTime() <= Date.now()) || ((episode === 0 || episode === 1) && !validatedAiringAt && media?.status === 'RELEASING')) ? episode === 0 ? (zeroSummary || summary || overview) : result.some((ep) => ep.summary === (summary || overview) && ep.episode !== episodeNumber) ? null : (summary || overview) : `This episode ${validatedAiringAt || (media?.status === 'NOT_YET_RELEASED' && (media?.startDate?.month || media?.season || media?.seasonYear)) ? `will be released ${validatedAiringAt || media?.startDate?.month ? `${validatedAiringAt ? `on` : `in`} ${(windowsDate(validatedAiringAt || new Date(media.startDate.year, media.startDate.month, media.startDate.day), { day: !!validatedAiringAt }) || monthDay(validatedAiringAt || new Date(media.startDate.year, media.startDate.month, media.startDate.day), !validatedAiringAt))}` : `in ${media?.season ? capitalize(media?.season?.toLowerCase()) : ''} ${media?.seasonYear || ''}`}.` : ` is in production and does not have an estimated release date.`}`, rating, title: foundTitle && media?.episodes === 1 && (foundTitle.match(/ web|web |movie/i) || foundTitle.toLowerCase() === 'web') ? 'The Movie' : foundTitle, length: media?.status === 'FINISHED' || validatedAiringAt ? lastDuration : null, airdate: validatedAiringAt, airingAt: validatedAiringAt, filler: mal.value, dubAiring: !zeroEpisode ? _dubAiring : dubbedEpisode(episodeNumber - 1, media) }
    }

    if (cancelled()) return null
    titleCredits = usedTvmaze ? [TVMAZE_CREDIT] : []
    if (zeroEpisode && result.length === alEpisodes.length) result = result.slice(0, -1)
    const bannerImage = media?.bannerImage || media?.coverImage?.extraLarge || mappings?.images?.find(image => image.coverType === 'Fanart')?.url || mappings?.images?.find(image => image.coverType === 'Poster')?.url || mappings?.images?.find(image => image.coverType === 'Banner')?.url || mappings?.images?.find(image => image.coverType === 'Clearlogo')?.url
    if (bannerImage && result?.some(episode => episode?.image)) result = result.map(episode => episode?.image ? episode : { ...episode, image: bannerImage })
    episodeList = result
    if (malStillComing.length) Promise.all(malStillComing).then(() => { if (!cancelled()) load(true) })
    return result?.length > 0 ? result : null
  }

  $: if (media) {
    episodeList = []
    episodeOrder = true
    page = 0
    pageInitFor = null
    mobileWaiting = null
    if (!mobileList) episodeLoad = load()
  }

  let container
  $: if (id && container) container.scrollTo({top: 0, behavior: 'smooth'})

  function mobileWait(condition, interval = 1000) {
    if (mobileWaiting) return mobileList ? mobileWaiting : null
    mobileWaiting = new Promise(resolve => setTimeout(resolve, 1000))
    mobileWaiting = new Promise((resolve) => {
      const check = () => {
        if (mobileWaiting) {
          if (condition()) resolve()
          else setTimeout(check, interval)
        }
      }
      check()
    })
    return mobileWaiting
  }

  // Memoize duplicate-title checks per episodeList and episode-hash lookups per torrent membership set
  // so 1-second download speed ticks do not redo O(N^2) title matching or full hash-history scans.
  let dupListRef = null
  let dupCache = new Map()
  function isDuplicateEpisodeTitle (list, epNum, resolvedTitle) {
    if (!resolvedTitle || !Array.isArray(list) || !list.length) return false
    if (list !== dupListRef) {
      dupListRef = list
      dupCache = new Map()
    }
    const cacheKey = `${epNum}\u0000${resolvedTitle}`
    if (dupCache.has(cacheKey)) return dupCache.get(cacheKey)
    let matched = false
    for (let i = 0; i < list.length; i++) {
      const ep = list[i]
      if (ep && ep.episode < epNum && typeof ep.title === 'string' && matchPhrase(ep.title, resolvedTitle, 0.1, true)) {
        matched = true
        break
      }
    }
    dupCache.set(cacheKey, matched)
    return matched
  }

  $: torrentSetKey = `${$loadedTorrent?.infoHash || ''}|${($stagingTorrents || []).map(t => t?.infoHash || '').join(',')}|${($seedingTorrents || []).map(t => t?.infoHash || '').join(',')}|${($completedTorrents || []).map(t => t?.infoHash || '').join(',')}|h${$animeHashVersion}|w${$wrongEpisodeChanged}`
  let hashCacheKey = ''
  let hashCacheMap = new Map()
  function resolveEpisodeHash (showId, ep, setKey) {
    if (!showId) return null
    if (setKey !== hashCacheKey) {
      hashCacheKey = setKey
      hashCacheMap = new Map()
    }
    const cacheKey = `${showId}:${ep}`
    if (hashCacheMap.has(cacheKey)) return hashCacheMap.get(cacheKey)
    const found = getHash(showId, { episode: ep, client: true, batchGuess: true }, false, true)
    hashCacheMap.set(cacheKey, found)
    return found
  }

  let hoverWarmTimer = null
  function scheduleHoverWarm (episode, unreleased) {
    clearTimeout(hoverWarmTimer)
    if (unreleased || !media?.id || episode < 1 || $networkStatus === 'offline' || !shiruSourceEnabled()) return
    const showId = media.id
    hoverWarmTimer = setTimeout(() => {
      warmEpisodeReleases({ client: releaseIndexClient(), anilistId: showId, episode, full: false })
    }, 120)
  }
  // Nothing stands right of an episode card in the TV list, so the remote's Right stays on it; it jumped up to Reverse
  // (review of 4 Dec).
  function stayOnCard (event) {
    if (!SUPPORTS.isTV || event.key !== 'ArrowRight' || event.target !== event.currentTarget) return
    event.preventDefault()
    event.stopPropagation()
  }
  function cancelHoverWarm () {
    clearTimeout(hoverWarmTimer)
    hoverWarmTimer = null
  }

  onDestroy(() => {
    cancelHoverWarm()
    mobileWaiting = null
    episodeList = []
    episodeLoad = null
  })
</script>

<div bind:this={container} class='episode-list overflow-y-auto overflow-x-hidden {$$restProps.class}'>
  {#await (episodeLoad || mobileWait(() => episodeList?.length > 0 || !episodeList)?.then(() => episodeList))}
    {#each Array.from({ length: media?.status !== 'NOT_YET_RELEASED' ? Math.max(Math.min(episodeCount || 0, maxEpisodes), 1) : 1 }) as _}
      <div class='w-full px-20 my-20 content-visibility-auto scale h-150' class:h-165={SUPPORTS.isAndroid}>
        <EpisodeListSk />
      </div>
    {/each}
  {:then _}
    {#if episodeList}
      {#if paginated}
        <nav class='ep-pager top' aria-label='Episode pages'>
          <div class='pager-bar'>
            <div class='pager-pages'>
              <button type='button' class='pg arrow not-reactive' aria-label='Previous page' disabled={safePage === 0} on:click={() => goToPage(safePage - 1, false)}>
                <ChevronLeft size='1.6rem' strokeWidth={2.4} />
              </button>
              {#each pagerSlots as slot (slot.key)}
                {#if slot.page === null}
                  <span class='pg gap' aria-hidden='true'>…</span>
                {:else}
                  <button type='button' class='pg num not-reactive' title={`Ep ${pageSpan(slot.page)}`} aria-current={slot.page === safePage ? 'page' : undefined} on:click={() => goToPage(slot.page, false)}>
                    {slot.page + 1}
                  </button>
                {/if}
              {/each}
              <button type='button' class='pg arrow not-reactive' aria-label='Next page' disabled={safePage >= totalPages - 1} on:click={() => goToPage(safePage + 1, false)}>
                <ChevronRight size='1.6rem' strokeWidth={2.4} />
              </button>
            </div>
            <span class='pager-span'>Ep {visibleSpan} / {totalLastEp}</span>
          </div>
        </nav>
      {/if}
      {#each currentEpisodes as { zeroEpisode, episode, image, summary, rating, title, length, airdate, filler, dubAiring}, index (episode)}
        {@const absIndex = pageOffset + index}
        {@const prevEp = orderedEpisodes[episodeOrder ? absIndex - 1 : absIndex + 1]}
        {#await rowAnswers(currentEpisodes[index], prevEp)}
          <div class='w-full px-20 content-visibility-auto scale h-150 my-20' class:h-165={SUPPORTS.isAndroid}>
            <EpisodeListSk/>
          </div>
        {:then [title, filler, dubAiring, nextDubAiring]}
          {#if media?.status === 'FINISHED' || (episodeOrder ? (absIndex === 0 || ((prevEp?.airdate && (new Date(prevEp.airdate).getTime() <= new Date().getTime())) || (media?.status !== 'NOT_YET_RELEASED' && airdate && prevEp?.airdate && (prevEp?.airdate === airdate)) || (nextDubAiring?.airdate && new Date(nextDubAiring.airdate).getTime() === new Date(dubAiring.airdate).getTime()))) : (absIndex === orderedEpisodes.length - 1 || (prevEp?.airdate && (new Date(prevEp.airdate).getTime() <= new Date().getTime())) || (prevEp?.airdate && prevEp?.airdate === airdate) || (nextDubAiring?.airdate && new Date(nextDubAiring.airdate).getTime() === new Date(dubAiring.airdate).getTime())))}
            {@const unreleased = media?.status !== 'FINISHED' && ((airdate && new Date(airdate).getTime() > new Date()) || (!airdate && (episode > 1 || media?.status === 'NOT_YET_RELEASED')))}
            {@const completed = !watched && userProgress >= (episode + (zeroEpisode ? 1 : 0))}
            {@const isSpoiler = hasSpoiler && !completed}
            {@const target = userProgress + 1 === (episode + (zeroEpisode ? 1 : 0))}
            {@const hasFiller = filler?.filler || filler?.recap}
            {@const progress = !watched && ($animeProgress?.[episode] ?? 0)}
            {@const resolvedTitle = (isSpoiler && ['strict', 'hermit'].includes($settings.spoilers)) || isDuplicateEpisodeTitle(episodeList, episode, title) ? null : title}
            {@const largeCard = image}
            {@const resolvedHash = resolveEpisodeHash(media?.id, episode, torrentSetKey)}
            <div class='w-full content-visibility-auto scale my-20' class:opacity-half={completed} class:scale-target={target} class:px-20={!target} class:px-10={target} class:h-150={!SUPPORTS.isAndroid && largeCard} class:h-165={SUPPORTS.isAndroid && largeCard}>
              <div role='button' tabindex='0' class='episode-card rounded-2 w-full h-full overflow-hidden d-flex flex-xsm-column flex-row position-relative {unreleased ? `unreleased not-allowed` : `pointer`}' class:not-reactive={!$reactive} class:smallCard={!largeCard} class:android={SUPPORTS.isAndroid} class:border={hasFiller} class:bg-black={completed} class:border-secondary={hasFiller} class:bg-dark-light={!completed && !target} class:bg-dark-very-light={!completed && target} use:click={() => play(media, episode)} on:contextmenu|preventDefault={() => play(media, episode, true)} data-held-menu on:keydown={stayOnCard} on:pointerenter={() => scheduleHoverWarm(episode, unreleased)} on:pointerleave={cancelHoverWarm}>
                <div class='unreleased-overlay position-absolute top-0 left-0 right-0 h-full pointer-events-none rounded-2' class:d-none={!unreleased}/>
                {#if image}
                  <div class='d-flex ep-thumb-wrap'>
                    <div class='overflow-hidden w-full'>
                      <SmartImage class='img-cover {!SUPPORTS.isAndroid ? `h-150` : `h-165`} w-full w-sm-265 {isSpoiler && [`minimal`, `moderate`, `strict`, `hermit`].includes($settings.spoilers) ? `img-spoiler` : ``}' color='var(--dark-color-very-light)' images={[image, './no_image_episode.jpg']}/>
                    </div>
                    {#if resolvedHash}
                      <div class='position-relative torrent-button-container'>
                        <div class='position-absolute top-0 right-0 text-danger icon-padding icon-shadow'>
                          <TorrentButton class='btn btn-square shadow-none bg-transparent bd-highlight h-40 w-40' hash={[resolvedHash]} search={{ media, episode }} size={'3rem'} strokeWidth={'2.3'}/>
                        </div>
                      </div>
                    {/if}
                    {#if dubAiring}
                      <div class='position-relative d-none sm-label'>
                        <AudioLabel {media} episodeList={true} dubbed={dubAiring?.airdate && (new Date(dubAiring.airdate).getTime() <= new Date().getTime())} subbed={(airdate && (new Date(airdate).getTime() <= new Date().getTime())) || (dubAiring?.airdate && (new Date(dubAiring.airdate).getTime() <= new Date().getTime()))} />
                      </div>
                    {/if}
                  </div>
                {/if}
                {#if hasFiller}
                  <div class='position-absolute bottom-0 right-0 bg-secondary py-5 px-10 text-dark rounded-top rounded-left font-weight-bold'>
                    {filler?.filler ? 'Filler' : 'Recap'}
                  </div>
                {/if}
                {#if !image && resolvedHash}
                  <div class='position-absolute bottom-0 right-0 mr-5 mb-5 text-danger icon-shadow torrent-button-container' class:mb-30={hasFiller}>
                    <TorrentButton class='btn btn-square shadow-none bg-transparent bd-highlight h-40 w-40' hash={[resolvedHash]} search={{ media, episode }} size={'3rem'} strokeWidth={'2.3'}/>
                  </div>
                {/if}
                <div class='h-full w-full px-20 pt-15 d-flex flex-column'>
                  <div class='w-full d-flex flex-row mb-15'>
                    <div class='text-white font-weight-bold font-size-16 overflow-hidden title'>
                      {#if resolvedTitle && !new RegExp(`(?<![\\d.])${episode}(?![\\d.])`).test(resolvedTitle) && media?.episodes !== 1}{episode}. {/if}{resolvedTitle || 'Episode ' + episode}
                    </div>
                    {#if length}
                      <div class='ml-auto pl-5' class:text-spoiler={isSpoiler && ['hermit'].includes($settings.spoilers)}>
                        {length}m
                      </div>
                    {/if}
                    {#if SUPPORTS.isPhone && !unreleased}
                      <button
                        type='button'
                        class='phone-ep-picker-btn'
                        aria-label={`Choose release for Episode ${episode}`}
                        title='Choose release'
                        on:click|stopPropagation={() => play(media, episode, true)}
                      >
                        <MoreHorizontal size='18' />
                      </button>
                    {/if}
                  </div>
                  {#if completed}
                    <div class='progress mb-10'>
                      <div class='progress-bar w-full'/>
                    </div>
                  {:else if progress}
                    <div class='progress mb-15'>
                      <div class='progress-bar' style='width: {progress}%'/>
                    </div>
                  {/if}
                  <div class='ep-summary font-size-12 overflow-hidden {(!completed && !progress) || !dubAiring ? `line-3 line-sm-4` : `line-2 line-sm-3`}' class:text-spoiler={!unreleased && isSpoiler && ['moderate', 'strict', 'hermit'].includes($settings.spoilers)} class:mb-10={!largeCard} class:summary={unreleased} class:font-weight-bold={unreleased}>
                    {summary?.replace(/\s*\(?source:\s*[\s\S]+?\)?$/i, '') || ''}
                  </div>
                  <div class='ep-date font-size-12 mt-auto' class:mb-5={dubAiring} class:mb-10={!dubAiring}>
                    {#if dubAiring}
                      <div class='d-flex flex-row date-row'>
                        <div class='mr-5 py-5 px-10 text-dark text-nowrap rounded-top rounded-left font-weight-bold' class:lg-label={image} class:bg-danger={dubAiring.delayed} class:bg-senary={!dubAiring.delayed}>
                          Dub: {dubAiring.text}
                        </div>
                        <div class='py-5 px-10 text-dark text-nowrap rounded-top rounded-left font-weight-bold bg-septenary' class:lg-label={image} class:bg-danger={!airdate && dubAiring.delayed && !dubAiring.notPlanned}>
                          Sub:
                          {#if airdate}
                            {since(new Date(airdate))}
                          {:else if !dubAiring.notPlanned}
                            {dubAiring.text}
                          {:else if (media.status === 'RELEASING' && episode > 1 && unreleased) || (media.status === 'NOT_YET_RELEASED' && !media.startDate?.month && !media?.season)}
                            –
                          {:else if ((media.status === 'NOT_YET_RELEASED' || episode <= 1) && !media.startDate?.month && media?.season)}
                            {capitalize(media.season.toLowerCase()) + ' ' + (media.seasonYear || '')}
                          {:else if ((media.status === 'NOT_YET_RELEASED' || episode <= 1) && media.startDate?.month)}
                            {windowsDate(new Date(media.startDate.year, media.startDate.month, media.startDate.day), { long: false, day: false }) || monthDay(new Date(media.startDate.year, media.startDate.month, media.startDate.day), true)}
                          {:else if media.status === 'FINISHED'}
                            Released
                          {:else}
                            –
                          {/if}
                        </div>
                      </div>
                    {:else}
                      {#if airdate}
                        {since(new Date(airdate))}
                      {:else if (media.status === 'RELEASING' && episode > 1 && unreleased) || (media.status === 'NOT_YET_RELEASED' && !media.startDate?.month && !media?.season)}
                        –
                      {:else if ((media.status === 'NOT_YET_RELEASED' || episode <= 1) && !media.startDate?.month && media?.season)}
                        {capitalize(media.season.toLowerCase()) + ' ' + (media.seasonYear || '')}
                      {:else if ((media.status === 'NOT_YET_RELEASED' || episode <= 1) && media.startDate?.month)}
                        {windowsDate(new Date(media.startDate.year, media.startDate.month, media.startDate.day), { long: false, day: false }) || monthDay(new Date(media.startDate.year, media.startDate.month, media.startDate.day), true)}
                      {:else if media.status === 'FINISHED'}
                        Released
                      {:else}
                        –
                      {/if}
                    {/if}
                    {#if airdate && dubAiring && (new Date(airdate).getTime() > new Date().getTime())}
                      <span class='d-none' class:sm-label={image}>{since(new Date(airdate))}</span>
                    {/if}
                  </div>
                </div>
              </div>
            </div>
          {/if}
        {/await}
      {/each}
      {#if paginated}
        <nav class='ep-pager bottom' aria-label='Episode pages'>
          <div class='pager-bar'>
            <div class='pager-pages'>
              <button type='button' class='pg arrow not-reactive' aria-label='Previous page' disabled={safePage === 0} on:click={() => goToPage(safePage - 1, true)}>
                <ChevronLeft size='1.6rem' strokeWidth={2.4} />
              </button>
              {#each pagerSlots as slot (slot.key)}
                {#if slot.page === null}
                  <span class='pg gap' aria-hidden='true'>…</span>
                {:else}
                  <button type='button' class='pg num not-reactive' title={`Ep ${pageSpan(slot.page)}`} aria-current={slot.page === safePage ? 'page' : undefined} on:click={() => goToPage(slot.page, true)}>
                    {slot.page + 1}
                  </button>
                {/if}
              {/each}
              <button type='button' class='pg arrow not-reactive' aria-label='Next page' disabled={safePage >= totalPages - 1} on:click={() => goToPage(safePage + 1, true)}>
                <ChevronRight size='1.6rem' strokeWidth={2.4} />
              </button>
            </div>
            <span class='pager-span'>Ep {visibleSpan} / {totalLastEp}</span>
          </div>
        </nav>
      {/if}
      {#if titleCredits.length && (!paginated || safePage === totalPages - 1)}
        <div class='px-20 pb-20 font-size-12 text-muted'>Episode titles: {titleCredits.join(' · ')}</div>
      {/if}
    {/if}
  {/await}
</div>

<style>
  .icon-padding {
    padding-top: .25rem;
    padding-right: .25rem;
  }
  /*
   * No blur, and the release line sits above the stripes (a positioned box paints over unpositioned text): blurred and striped,
   * the red "will be released on" line was hard to read.
   */
  .unreleased {
    filter: grayscale(50%);
  }
  .unreleased:hover, .unreleased:focus {
    filter: grayscale(20%);
  }
  .unreleased .summary {
    position: relative;
    color: var(--accent-color);
  }
  .unreleased-overlay {
    background: repeating-linear-gradient(-45deg, hsla(var(--black-color-hsl), 0.3), hsla(var(--black-color-hsl), 0.3) 1rem, transparent 1rem, transparent 2rem);
  }
  .opacity-half {
    opacity: 50%;
  }
  .title {
    display: -webkit-box !important;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
    word-break: break-all;
  }
  .scale {
    transition: opacity .2s ease-in-out, transform .2s ease-in-out, padding .1s ease-in-out;
  }
  @media (hover: hover) and (pointer: fine) {
    .scale:hover {
      transform: scale(1.035);
    }
    .scale-target:hover {
      transform: scale(1.015) !important;
    }
  }
  .scale:focus {
    transform: scale(1.035);
  }
  .scale-target:focus {
    transform: scale(1.015) !important;
  }
  .episode-card .torrent-button-container {
    opacity: 0;
    will-change: opacity;
    transition: opacity .2s ease;
  }
  .episode-card:hover .torrent-button-container {
    opacity: 1;
  }
  /*
   * The focus ring is drawn above the episode picture, which otherwise covered its left side (review of 4 Dec).
   */
  .episode-card:focus-visible::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 .4rem var(--tertiary-color);
    pointer-events: none;
    z-index: 2;
  }
  .border {
    --dm-border-color: white;
  }
  .progress {
    height: .2rem;
    min-height: .2rem;
  }
  @media (max-width: 310px), (min-width: 993px) and (max-width: 1300px) {
    .lg-label {
      display: none !important;
    }
    .sm-label {
      display: inline !important;
    }
  }
  /* TV uses the PC 2-column Details layout at 156rem (~1200px PC equivalent), so match the compact side-column labels. */
  :global(:root.tv) .lg-label {
    display: none !important;
  }
  :global(:root.tv) .sm-label {
    display: inline !important;
  }
  @media (hover: none) and (pointer: none) {
    .lg-label {
      display: none !important;
    }
    .sm-label {
      display: inline !important;
    }
  }
  @media (max-width: 576px) {
    .line-sm-3 {
      -webkit-line-clamp: 3 !important;
    }
    .line-sm-4 {
      -webkit-line-clamp: 4 !important;
    }
    .episode-card:not(.smallCard) {
      height: 32.6rem !important
    }
    .episode-card.android:not(.smallCard) {
      height: 33.6rem !important
    }
    .flex-xsm-column {
      flex-direction: column !important;
    }
    .scale {
      height: auto !important;
    }
    .date-row {
      justify-content: center !important;
    }
  }

  @media (min-width: 1920px) {
    .scale:hover, .scale:focus {
      transform: scale(1.04);
    }
    .scale-target:hover, .scale-target:focus {
      transform: scale(1.02) !important;
    }
  }
  @media (min-width: 2400px) {
    .scale:hover, .scale:focus {
      transform: scale(1.03);
    }
    .scale-target:hover, .scale-target:focus {
      transform: scale(1.015) !important;
    }
  }
  @media (min-width: 3360px) {
    .scale:hover, .scale:focus {
      transform: scale(1.02);
    }
    .scale-target:hover, .scale-target:focus {
      transform: scale(1.01) !important;
    }
  }
  @media (min-width: 4800px) {
    .scale:hover, .scale:focus {
      transform: scale(1.01);
    }
    .scale-target:hover, .scale-target:focus {
      transform: scale(1.005) !important;
    }
  }
  /*
   * The summary and air-date line are readable on every touch screen (a phone held sideways, a tablet) and from the sofa on a TV,
   * not only on a phone held upright; three summary lines still fit the card (review of 4 Dec).
   */
  @media (pointer: coarse) {
    .ep-summary { font-size: 1.4rem !important; }
    .ep-date { font-size: 1.3rem !important; }
  }
  :global(:root.tv) .ep-summary, :global(:root.tv) .ep-date { font-size: 1.4rem !important; }
  @media (hover: none) and (pointer: none) {
    .ep-summary, .ep-date { font-size: 1.4rem !important; }
  }

  /* Episode pagination bar (15+ episode series, ported from lycoris-cafe-v2). */
  .ep-pager {
    --pg-size: 3.2rem;
    min-width: 0;
    padding: 0 2rem;
  }
  .ep-pager.top {
    padding-top: 1.6rem;
  }
  .ep-pager.bottom {
    padding-bottom: 1.6rem;
  }
  .pager-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .8rem 1rem;
    padding: .5rem .6rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: .6rem;
    background: var(--dark-color-light);
  }
  .pager-pages {
    display: flex;
    flex: 0 1 auto;
    align-items: center;
    gap: .25rem;
    min-width: 0;
    max-width: 100%;
  }
  .pg {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--pg-size);
    min-width: 2.4rem;
    height: var(--pg-size);
    padding: 0;
    border: 0;
    border-radius: .4rem;
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.72);
    font-size: 1.3rem;
    font-weight: 500;
    line-height: 1;
    font-variant-numeric: tabular-nums;
  }
  button.pg {
    cursor: pointer;
    transition: background-color .15s ease, color .15s ease, opacity .15s ease;
  }
  .pg.gap {
    color: hsla(var(--white-color-hsl), 0.4);
    cursor: default;
    user-select: none;
  }
  .pg:disabled {
    opacity: .35;
    cursor: default;
  }
  button.pg:not(:disabled):not([aria-current='page']):hover,
  button.pg:not([aria-current='page']):focus-visible {
    background: hsla(var(--white-color-hsl), 0.08);
    color: hsl(var(--white-color-hsl));
  }
  .pg[aria-current='page'] {
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
    font-weight: 700;
    cursor: default;
  }
  .pager-span {
    margin-left: auto;
    padding-right: .6rem;
    color: hsla(var(--white-color-hsl), 0.55);
    font-size: 1.2rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  /* Android Phone: sleek 16:9 horizontal episode rows with crisp PC rounding & compact release picker button. */
  .phone-ep-picker-btn {
    width: 30px;
    height: 30px;
    min-height: 30px;
    margin: -4px -6px -4px 4px;
    border: 0;
    border-radius: 5px;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.68);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .phone-ep-picker-btn:active {
    background: hsla(0, 0%, 100%, 0.12);
    color: #fff;
  }
  :global(:root.phone) .ep-pager {
    --pg-size: 30px;
    padding: 0;
  }
  :global(:root.phone) .ep-pager.top {
    padding: 4px 0 8px;
  }
  :global(:root.phone) .ep-pager.bottom {
    padding: 8px 0 4px;
  }
  :global(:root.phone) .pager-bar {
    padding: 4px 6px;
    border-radius: 6px;
    gap: 4px 8px;
  }
  :global(:root.phone) .pg {
    font-size: 12.5px;
    min-width: 26px;
  }
  :global(:root.phone) .pager-span {
    font-size: 11.5px;
    padding-right: 4px;
  }
  :global(:root.phone) .scale {
    padding-left: 0 !important;
    padding-right: 0 !important;
    margin-top: 6px !important;
    margin-bottom: 6px !important;
    height: auto !important;
  }
  :global(:root.phone) .episode-card,
  :global(:root.phone) .episode-card.android:not(.smallCard),
  :global(:root.phone) .episode-card:not(.smallCard) {
    flex-direction: row !important;
    align-items: center;
    min-height: 70px !important;
    height: auto !important;
    border-radius: 6px !important;
    border: 1px solid hsla(0, 0%, 100%, 0.06);
    background: var(--dark-color-light) !important;
  }
  :global(:root.phone) .episode-card.bg-dark-very-light {
    background: var(--dark-color-very-light) !important;
    border-color: hsla(0, 0%, 100%, 0.14);
  }
  :global(:root.phone) .episode-card > .ep-thumb-wrap {
    width: 112px;
    min-width: 112px;
    max-width: 112px;
    height: 63px;
    margin: 5px 0 5px 5px;
    border-radius: 0.4rem;
    overflow: hidden;
    flex-shrink: 0;
  }
  :global(:root.phone) .episode-card > .ep-thumb-wrap > div {
    width: 112px !important;
    height: 63px !important;
  }
  :global(:root.phone) .episode-card > .ep-thumb-wrap :global(img) {
    width: 112px !important;
    height: 63px !important;
    object-fit: cover !important;
  }
  :global(:root.phone) .episode-card > .h-full.w-full {
    padding: 6px 10px !important;
    min-width: 0;
    justify-content: center;
  }
  :global(:root.phone) .episode-card .mb-15 {
    margin-bottom: 3px !important;
    align-items: center;
  }
  :global(:root.phone) .episode-card .title {
    font-size: 13.5px !important;
    line-height: 17px !important;
    -webkit-line-clamp: 2 !important;
    word-break: normal !important;
  }
  :global(:root.phone) .episode-card .ml-auto.pl-5 {
    font-size: 11.5px;
    color: hsla(0, 0%, 100%, 0.52);
  }
  :global(:root.phone) .episode-card .ep-summary {
    display: none !important;
  }
  :global(:root.phone) .episode-card .ep-date {
    font-size: 11.5px !important;
    margin-bottom: 0 !important;
    color: hsla(0, 0%, 100%, 0.54);
  }
  :global(:root.phone) .episode-card .torrent-button-container {
    opacity: 1 !important;
  }
</style>
