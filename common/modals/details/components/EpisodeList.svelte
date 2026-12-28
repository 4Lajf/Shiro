<script context='module'>
  import { animeSchedule, feedOrNull } from '@/modules/anime/animeschedule.js'
  import { malDubs } from '@/modules/anime/animedubs.js'
  import { humanDay, windowsDate } from '@/modules/humanDate.js'
  import { settings } from '@/modules/settings.js'
  import { SUPPORTS } from '@/modules/support.js'
  import { phoneLayout } from '@/modules/layout.js'
  import { createListener, past } from '@/modules/util.js'

  const episodeRx = /Episode (\d+) - (.*)/
  const { reactive, init } = createListener(['torrent-button'])
  init(true)

  /** "Mon, Nov 23" in the viewer's locale. */
  const dayDate = (date) => humanDay(date, { weekday: false })

  /** Pre-resolve per-show dub feeds once per load() instead of scanning dub lists O(N) times for 1,000+ episode series. */
  async function prepareDubContext (media) {
    if (!settings.value.cardAudio || !media) return null
    const [airingLists, airedLists, dubLists] = await Promise.all([
      feedOrNull(animeSchedule.dubAiringLists),
      feedOrNull(animeSchedule.dubAiredLists),
      Promise.resolve(malDubs.dubLists.value).catch(() => null)
    ])
    const entry = airingLists?.find(e => e.media?.media?.id === media.id) || null
    const airedByEp = new Map()
    if (Array.isArray(airedLists)) {
      for (const e of airedLists) {
        if (e?.id === media.id && e?.episode?.aired != null && !airedByEp.has(e.episode.aired)) {
          airedByEp.set(e.episode.aired, e)
        }
      }
    }
    const entryNodes = entry?.media?.media?.airingSchedule?.nodes || null
    const entryNodeByEp = new Map()
    if (Array.isArray(entryNodes)) {
      for (const n of entryNodes) if (n?.episode != null && !entryNodeByEp.has(n.episode)) entryNodeByEp.set(n.episode, n)
    }
    const incompleteAndEp1Aired = Boolean(dubLists?.incomplete?.includes(media.idMal) && airedByEp.has(1))
    const isRecentDub = !entry && (media.seasonYear >= new Date().getFullYear())
      ? await malDubs.isDubMedia(media)
      : false
    return { entry, airedByEp, entryNodes, entryNodeByEp, incompleteAndEp1Aired, isRecentDub }
  }

  function dubbedEpisodeFromContext (i, media, ctx) {
    if (!ctx) return undefined
    const episode = i + 1
    const entry = ctx.entry
    const episodeEntry = ctx.airedByEp.get(episode)
    if (entry && !episodeEntry) {
      const airingEntry = ctx.entryNodeByEp.get(episode)
      const airingSchedule = airingEntry || ctx.entryNodes?.[episode - 1] || ctx.entryNodes?.[0]
      const firstAirAt = ctx.entryNodes?.[0]?.airingAt
      const isDelayed = (episodeDate) => !!(episodeDate && (((new Date(entry.delayedUntil) >= new Date(episodeDate)) && ((new Date(entry.delayedFrom) > new Date(episodeDate)) || (new Date(entry.delayedUntil).getTime() === new Date(episodeDate).getTime()) || ((new Date(entry.delayedFrom) <= new Date(episodeDate)) && (entry.episodeNumber === ctx.entryNodes?.[0]?.episode) && (new Date(entry.delayedUntil).getTime() === new Date(firstAirAt).getTime()))) && (new Date(entry.delayedUntil) > new Date())) || entry.delayedIndefinitely))
      const delayed = isDelayed(entry.episodeDate) || (airingEntry && isDelayed(airingSchedule?.airingAt))
      const numberOfEpisodes = entry.subtractedEpisodeNumber || 1
      if (entry.episodeDate && entry.episodeNumber <= episode) {
        if (entry.delayedIndefinitely) {
          if (episode !== entry.episodeNumber) return
          const dueAt = dueDateOf(entry)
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
    } else if (ctx.incompleteAndEp1Aired) {
      return { text: '–', delayed: true, notPlanned: true }
    } else if (!entry && !episodeEntry && ctx.isRecentDub) {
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
  import { getAniMappings, getMappedEpisodeCount, hasZeroEpisode, durationMap, dueDateOf, setStatus } from '@/modules/anime/anime.js'
  import { mediaCache } from '@/modules/cache.js'
  import { modal, registerBackOverlay } from '@/modules/navigation.js'
  import { portal, clampMenuPosition, openedByKeys, createMenuFocusKeeper } from '@/modules/lib/contextMenu.js'
  import Helper from '@/modules/providers/helper.js'
  import BottomSheet from '@/components/BottomSheet.svelte'
  import { toast } from 'svelte-sonner'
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
  import MediaSourceBadge from '@/components/MediaSourceBadge.svelte'
  import { MoreHorizontal, ChevronLeft, ChevronRight, Play, ListVideo, CheckCheck } from 'lucide-svelte'
  import { cutText } from '@/modules/lib/cutText.js'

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

  // Series of 15+ episodes split into clean pages of 12, opening on the page holding the viewer's next episode.
  const PAGINATE_THRESHOLD = 15
  const PAGE_SIZE = 12
  const PAGER_SLOTS = 7

  let maxEpisodes = 12
  let page = 0
  let pageInitFor = null
  let lastOrder = episodeOrder

  // Only paginate episodes that are actually shown (all episodes once finished; aired + next upcoming while airing),
  // so pagination and Reverse never land on blank future pages.
  $: visibleEpisodes = (() => {
    if (!episodeList?.length) return []
    if (media?.status === 'FINISHED') return episodeList
    const now = Date.now()
    return episodeList.filter((ep, i) => {
      if (i === 0) return true
      const prev = episodeList[i - 1]
      if (!prev?.airdate) return false
      const prevTime = new Date(prev.airdate).getTime()
      if (Number.isFinite(prevTime) && prevTime <= now) return true
      if (media?.status !== 'NOT_YET_RELEASED' && ep.airdate && prev.airdate === ep.airdate) return true
      return false
    })
  })()

  $: orderedEpisodes = visibleEpisodes.length ? (episodeOrder ? visibleEpisodes : [...visibleEpisodes].reverse()) : []
  $: paginated = orderedEpisodes.length >= PAGINATE_THRESHOLD
  $: totalPages = paginated ? Math.ceil(orderedEpisodes.length / PAGE_SIZE) : 1
  $: if (episodeOrder !== lastOrder) {
    lastOrder = episodeOrder
    page = 0
  }
  $: if (visibleEpisodes.length && pageInitFor !== id) {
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

  function pageSpan (index, list = orderedEpisodes) {
    const start = index * PAGE_SIZE
    const first = list[start]
    const last = list[Math.min(list.length, start + PAGE_SIZE) - 1]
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

  $: visibleSpan = paginated ? pageSpan(safePage, orderedEpisodes) : ''
  $: totalLastEp = visibleEpisodes.length ? visibleEpisodes[visibleEpisodes.length - 1]?.episode : ''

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
  const ANIZIP_WAIT_MS = 2500
  let titleCredits = []
  const malRow = (episode) => malEpisode(idMal, episode)
  const rowAnswers = createRowAnswers()

  async function load (waitForMal = false) {
    const _requestId = ++requestId
    const cancelled = () => _requestId !== requestId
    const malStillComing = []

    const asked = Promise.resolve(getAniMappings({ id, idMal })).then((m) => m || {}).catch(() => ({}))
    const early = await Promise.race([asked, new Promise((resolve) => setTimeout(() => resolve(null), ANIZIP_WAIT_MS))])
    if (cancelled()) return null
    if (early === null) {
      asked.then((late) => {
        if (cancelled() || !late?.episodes) return
        const again = load()
        if (!episodeList?.length) episodeLoad = again
      })
    }
    const mappings = early || {}
    const tvmaze = await loadTvmazeEpisodeTitles(id, mappings)
    if (cancelled()) return null
    const dubCtx = await prepareDubContext(media)
    if (cancelled()) return null
    const dubFor = (i) => dubbedEpisodeFromContext(i, media, dubCtx)
    let usedTvmaze = false
    const { specialCount, episodeCount: newEpisodeCount } = mappings
    const mappedEpisodeCount = getMappedEpisodeCount(media, mappings)
    const listEpisodeCount = Math.max(episodeCount || 0, mappedEpisodeCount || 0)
    const episodes = withTvmazeTitles(mappings.episodes, tvmaze)
    const episodeKeys = Object.keys(episodes || {})
    const getEpisode = (episode) => {
      const episodeData = episodes?.[episode] || episodes?.[`O${episode}`]
      if (episode === 1 && specialCount === 0 && episodes?.['1'] && episodes?.['O1'] && (media.format === 'MOVIE' || media.format === 'SPECIAL' || episodeData?.title?.en?.match(/MOVIE/i)) && episodeKeys.length > (media.episodes ?? 0) && media.status === 'FINISHED') {
        return episodes[episodeKeys[1]]
      }
      return episodeData
    }

    /** @type {{ zeroEpisode: object; airingAt: number; episode: number; filler?: boolean; dubAiring?: object; }[]} */
    let result = Array.from({ length: listEpisodeCount }, (_, i) => ({
      episode: i + 1, image: null, summary: null, rating: null, title: null, length: null, airdate: null, airingAt: null, filler: malRow(i + 1), dubAiring: dubFor(i)
    }))
    let alEpisodes = result

    if (!(media.episodes && media.episodes === newEpisodeCount && media.status === 'FINISHED')) {
      const settled = media.airingSchedule
      if (settled?.length >= newEpisodeCount) {
        alEpisodes = settled.map((episode, i) => ({
          ...episode, airingAt: episode.airingAt, episode: episode.episode, filler: malRow(i + 1), dubAiring: dubFor(i)
        }))
      } else if (settled?.length) {
        const settledMap = settled.reduce((acc, { airingAt, episode }) => {
          acc[episode] = { airingAt, episode }
          return acc
        }, {})
        alEpisodes = alEpisodes.map((episode, i) => {
          const settledData = settledMap?.[episode.episode]
          if (settledData) return { ...episode, airingAt: settledData.airingAt ?? episode.airingAt, episode: settledData.episode ?? episode.episode, filler: malRow(i + 1), dubAiring: dubFor(i) }
          return episode
        })
      }
    }

    if ((alEpisodes.length < episodeCount) || (!alEpisodes.length && !episodeCount)) {
      const eps = await Promise.race([
        Promise.resolve(episodesList.getEpisodeData(idMal)).catch(() => null),
        new Promise((resolve) => setTimeout(() => resolve(null), MAL_WAIT_MS))
      ])
      if (cancelled()) return null
      if (eps?.length > 0) {
        const lastId = eps[eps.length - 1].episode_id
        const epsById = new Map()
        for (const e of eps) if (!epsById.has(e.episode_id)) epsById.set(e.episode_id, e)
        alEpisodes = Array.from({ length: (lastId) }, (_, i) => {
          const row = epsById.get(i + 1)
          return { episode: i + 1, image: null, summary: null, rating: null, title: row?.title ?? null, length: null, airdate: null, airingAt: row?.aired ?? null, filler: row || malRow(i + 1), dubAiring: dubFor(i) }
        })
      } else if ((media?.status === 'RELEASING' || media?.status === 'FINISHED')) {
        alEpisodes = Array.from({ length: (media?.mediaListEntry?.progress > 0 ? media?.mediaListEntry?.progress : 1) }, (_, i) => ({
          episode: i + 1, image: null, summary: null, rating: null, title: null, length: null, airdate: null, airingAt: null, filler: malRow(i + 1), dubAiring: dubFor(i)
        }))
      }
    }

    if (mappedEpisodeCount < newEpisodeCount) alEpisodes = alEpisodes.filter(({ episode }) => episode <= listEpisodeCount)

    const streamingThumbMap = new Map()
    if (Array.isArray(media?.streamingEpisodes)) {
      for (const ep of media.streamingEpisodes) {
        const m = episodeRx.exec(ep?.title)
        if (m) {
          const num = Number(m[1])
          if (!streamingThumbMap.has(num)) streamingThumbMap.set(num, ep.thumbnail)
        }
      }
    }
    const scheduledNodeMap = new Map()
    if (Array.isArray(media?.airingSchedule?.nodes)) {
      for (const node of media.airingSchedule.nodes) {
        if (node?.episode != null && !scheduledNodeMap.has(node.episode)) scheduledNodeMap.set(node.episode, node)
      }
    }
    const seenImages = new Set()
    const seenSummaries = new Set()
    const nowMs = Date.now()
    const nextWeekMs = nowMs + 7 * 24 * 60 * 60 * 1000

    let lastValidAirDate = null
    let lastDuration = durationMap[media?.format]
    let zeroAsFirstEpisode
    const zeroEpisode = await hasZeroEpisode(media, mappings)
    if (cancelled()) return null
    if (zeroEpisode) alEpisodes.unshift({ episode: 0, title: zeroEpisode[0].title, airingAt: scheduledNodeMap.get(1)?.airingAt || zeroEpisode[0].airingAt, filler: malRow(0), dubAiring: dubFor(0) })
    const loopItems = alEpisodes?.length ? alEpisodes : [{ episode: 1, title: null, airingAt: null, filler: null, dubAiring: null }]
    for (let loopIdx = 0; loopIdx < loopItems.length; loopIdx++) {
      if (loopIdx > 0 && loopIdx % 150 === 0) await new Promise((resolve) => setTimeout(resolve, 0))
      if (cancelled()) return null
      const { episode, title: oldTitle, airingAt, filler, dubAiring } = loopItems[loopIdx]
      const mal = waitForMal ? { done: true, value: await filler } : await answerNow(filler)
      if (!mal.done) malStillComing.push(filler)
      const airingPromise = typeof airingAt?.then === 'function' ? await airingAt : airingAt
      const alDate = airingPromise && new Date(typeof airingPromise === 'number' ? (airingPromise || 0) * 1000 : (airingPromise || 0))

      const needsValidation = !(!specialCount || (media.episodes && media.episodes === newEpisodeCount && episodes && getEpisode(Number(episode))))
      const { image, summary, overview, rating, title: newTitle, tvmazeTitle, length, airdate } = needsValidation ? episodeByAirDate(null, episodes, episode) : (episodes && getEpisode(Number(episode)) || {})
      const streamingThumbnail = streamingThumbMap.get(episode)
      const titleSources = { row: { title: newTitle }, tvmaze: tvmazeTitle, media, episode }
      const title = episode === 0 ? oldTitle : episodeTitle(titleSources, ['en']) || episodeTitle({ ...titleSources, mal: mal.value }) || pickEpisodeTitle([oldTitle])
      if (title && episode !== 0 && title === usableEpisodeTitle(tvmazeTitle) && title !== episodeTitle({ ...titleSources, tvmaze: null })) usedTvmaze = true
      lastDuration = length || duration || lastDuration

      const scheduledEntry = scheduledNodeMap.get(episode + (zeroEpisode ? 1 : 0))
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

      let _dubAiring = dubAiring
      if (_dubAiring && validatedAiringAt && media.status !== 'FINISHED') {
        if (typeof _dubAiring.then === 'function') _dubAiring = await _dubAiring
        if (_dubAiring?.airdate && new Date(_dubAiring.airdate).getTime() < new Date(validatedAiringAt).getTime()) validatedAiringAt = _dubAiring.airdate
      }

      let zeroSummary
      if (episode === 0) {
        const findZeroEpisode = (title, data) => {
          for (const route in data) if (matchPhrase(data[route]?.title?.en, title, 0.4)) return data[route]
          return null
        }
        const zeroEpMatch = findZeroEpisode(title, mappings?.episodes)
        zeroSummary = zeroEpMatch?.summary || zeroEpMatch?.[0]?.summary || zeroEpMatch?.overview || zeroEpMatch?.[0]?.overview || null
        lastDuration = zeroEpMatch?.length || zeroEpMatch?.[0]?.length || lastDuration
      }
      if (zeroEpisode && episode === 1 && /episode\s*0/i.test(newTitle?.en || newTitle?.['x-jat'] || (typeof oldTitle === 'string' ? oldTitle : ''))) {
        zeroAsFirstEpisode = true
        continue
      }

      const episodeNumber = episode - (zeroAsFirstEpisode ? 1 : 0)
      const airTimeMs = validatedAiringAt ? new Date(validatedAiringAt).getTime() : NaN
      const withinNextWeek = media?.status === 'FINISHED' || (Number.isFinite(airTimeMs) && airTimeMs <= nextWeekMs)
      const foundTitle = withinNextWeek ? usableEpisodeTitle(title) : null
      const candidateImage = image || streamingThumbnail || null
      let resolvedImage = null
      if (withinNextWeek) {
        if (episode === 0) resolvedImage = zeroEpisode[0]?.thumbnail || null
        else if (candidateImage && !seenImages.has(candidateImage)) {
          seenImages.add(candidateImage)
          resolvedImage = candidateImage
        }
      }
      const candidateSummary = summary || overview || null
      let resolvedSummary
      if (media?.status === 'FINISHED' || (Number.isFinite(airTimeMs) && airTimeMs <= nowMs) || ((episode === 0 || episode === 1) && !validatedAiringAt && media?.status === 'RELEASING')) {
        if (episode === 0) resolvedSummary = zeroSummary || candidateSummary
        else if (candidateSummary && !seenSummaries.has(candidateSummary)) {
          seenSummaries.add(candidateSummary)
          resolvedSummary = candidateSummary
        } else {
          resolvedSummary = null
        }
      } else {
        resolvedSummary = `This episode ${validatedAiringAt || (media?.status === 'NOT_YET_RELEASED' && (media?.startDate?.month || media?.season || media?.seasonYear)) ? `will be released ${validatedAiringAt || media?.startDate?.month ? `${validatedAiringAt ? `on` : `in`} ${(windowsDate(validatedAiringAt || new Date(media.startDate.year, media.startDate.month, media.startDate.day), { day: !!validatedAiringAt }) || monthDay(validatedAiringAt || new Date(media.startDate.year, media.startDate.month, media.startDate.day), !validatedAiringAt))}` : `in ${media?.season ? capitalize(media?.season?.toLowerCase()) : ''} ${media?.seasonYear || ''}`}.` : ` is in production and does not have an estimated release date.`}`
      }
      result[episodeNumber - (!zeroEpisode ? 1 : 0)] = { zeroEpisode, episode: episodeNumber, image: resolvedImage, summary: resolvedSummary, rating, title: foundTitle && media?.episodes === 1 && (foundTitle.match(/ web|web |movie/i) || foundTitle.toLowerCase() === 'web') ? 'The Movie' : foundTitle, length: media?.status === 'FINISHED' || validatedAiringAt ? lastDuration : null, airdate: validatedAiringAt, airingAt: validatedAiringAt, filler: mal.value, dubAiring: !zeroEpisode ? _dubAiring : dubFor(episodeNumber - 1) }
    }

    if (cancelled()) return null
    titleCredits = usedTvmaze ? [TVMAZE_CREDIT] : []
    if (zeroEpisode && result.length === alEpisodes.length) result = result.slice(0, -1)
    const bannerImage = media?.bannerImage || media?.coverImage?.extraLarge || mappings?.images?.find(image => image.coverType === 'Fanart')?.url || mappings?.images?.find(image => image.coverType === 'Poster')?.url || mappings?.images?.find(image => image.coverType === 'Banner')?.url || mappings?.images?.find(image => image.coverType === 'Clearlogo')?.url
    if (bannerImage) result = result.map(episode => episode?.image ? episode : { ...episode, image: bannerImage })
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
  function stayOnCard (event) {
    const spatial = SUPPORTS.isTV || (typeof document !== 'undefined' && document.documentElement?.classList?.contains('gamepad-nav'))
    if (!spatial || event.key !== 'ArrowRight' || event.target !== event.currentTarget) return
    event.preventDefault()
    event.stopPropagation()
  }
  function cancelHoverWarm () {
    clearTimeout(hoverWarmTimer)
    hoverWarmTimer = null
  }

  /** @type {{ episode: number, listEpisode: number, name: string } | null} */
  let sheetFor = null
  let menuX = 0
  let menuY = 0
  let menuEl = null
  let menuLayerEl = null
  let menuByKeys = false
  const menuFocus = createMenuFocusKeeper({
    frame: () => menuEl,
    isOpen: () => !!sheetFor && !$phoneLayout,
    isByKeys: () => menuByKeys
  })
  $: menuFocus(!!sheetFor && !$phoneLayout)
  let unregisterBackMenu = null
  $: if (id) closeEpisodeMenu()
  $: sheetEntry = sheetFor ? ($mediaCache[id]?.mediaListEntry ?? media?.mediaListEntry) : null
  $: sheetCanMark = !!sheetFor && Helper.keepsList() && !media?.unlinked && Number(sheetEntry?.progress || 0) !== sheetFor.listEpisode

  function closeEpisodeMenu () {
    sheetFor = null
    unregisterBackMenu?.()
    unregisterBackMenu = null
  }

  /** @param {number} episode @param {any} zeroEpisode @param {string | null} name @param {MouseEvent | Event | null} [event] */
  async function openEpisodeSheet (episode, zeroEpisode, name, event = null) {
    menuByKeys = openedByKeys(event, SUPPORTS.isTV)
    sheetFor = { episode, listEpisode: episode + (zeroEpisode ? 1 : 0), name: name || `Episode ${episode}` }
    if (!$phoneLayout) {
      unregisterBackMenu?.()
      unregisterBackMenu = registerBackOverlay(() => {
        if (!sheetFor) return false
        closeEpisodeMenu()
        return true
      })
      const ev = /** @type {any} */ (event)
      let x = Number(ev?.clientX) || 0
      let y = Number(ev?.clientY) || 0
      if (!x && !y && ev?.currentTarget?.getBoundingClientRect) {
        const rect = ev.currentTarget.getBoundingClientRect()
        x = Math.round(rect.left + Math.min(rect.width * 0.5, 180))
        y = Math.round(rect.top + rect.height * 0.5)
      }
      menuX = x
      menuY = y
      await tick()
      if (menuEl) {
        const clamped = clampMenuPosition(menuEl, menuLayerEl, x, y)
        if (clamped) {
          menuX = clamped.x
          menuY = clamped.y
        }
        menuEl.querySelector('button:not([disabled])')?.focus?.({ preventScroll: true })
      }
    }
  }
  /** Context menu / long-press / TV Hold-OK opens the unified episode actions menu (Play, Choose release, Mark watched up to episode N) on PC, Phone, and TV. */
  function handleEpisodeContextMenu (episode, zeroEpisode, name, unreleased, event = null) {
    if (unreleased) return
    if ($phoneLayout) {
      try { navigator.vibrate?.(18) } catch {}
    }
    openEpisodeSheet(episode, zeroEpisode, name, event)
  }
  /** @param {(picked: { episode: number, listEpisode: number, name: string }) => void} action */
  async function fromSheet (action) {
    const picked = sheetFor
    closeEpisodeMenu()
    if (!picked) return
    await tick()
    action(picked)
  }
  function onMenuKey (e) {
    if (!sheetFor || $phoneLayout) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopImmediatePropagation()
      closeEpisodeMenu()
    }
  }
  /** @param {{ episode: number, listEpisode: number }} picked */
  async function markWatchedUpTo (picked) {
    const show = mediaCache.value[id] || media
    const total = Number(show?.episodes) || 0
    const current = show?.mediaListEntry?.status
    const status = total && picked.listEpisode >= total ? 'COMPLETED' : (current === 'REPEATING' ? 'REPEATING' : 'CURRENT')
    try {
      const res = await setStatus(status, { episode: picked.listEpisode }, show)
      if (res?.errors?.length || res === null) throw new Error(res?.errors?.[0]?.message || 'not saved')
      toast.success(`Watched up to episode ${picked.episode}`)
    } catch (error) {
      console.warn('[episodes] could not save the progress', error)
      toast.error('Your progress was not saved', { description: 'Your list did not take the change. Try again in a moment.' })
    }
  }

  onDestroy(() => {
    unregisterBackMenu?.()
    unregisterBackMenu = null
    cancelHoverWarm()
    mobileWaiting = null
    episodeList = []
    episodeLoad = null
  })
</script>

<div bind:this={container} class='episode-list overflow-y-auto overflow-x-hidden {$$restProps.class}'>
  {#await (episodeLoad || mobileWait(() => episodeList?.length > 0 || !episodeList)?.then(() => episodeList))}
    {#if (episodeCount || 0) >= PAGINATE_THRESHOLD && media?.status !== 'NOT_YET_RELEASED'}
      <div class='ep-pager top' aria-hidden='true'>
        <div class='pager-bar'>
          <div class='pager-pages'>
            {#each [0, 1, 2, 3, 4] as idx (idx)}
              <span class='pg skeloader sk-pg' />
            {/each}
          </div>
          <span class='pager-span skeloader sk-pager-span' />
        </div>
      </div>
    {/if}
    {#each Array.from({ length: media?.status !== 'NOT_YET_RELEASED' ? Math.max(Math.min(episodeCount || 0, maxEpisodes), 1) : 1 }) as _}
      <EpisodeListSk />
    {/each}
  {:then _}
    {#if episodeList}
      {#if paginated}
        <nav class='ep-pager top' aria-label='Episode pages'>
          <div class='pager-bar'>
            <div class='pager-pages'>
              <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-ghost ui-btn-icon pg arrow not-reactive' aria-label='Previous page' disabled={safePage === 0} on:click={() => goToPage(safePage - 1, false)}>
                <ChevronLeft size='1.6rem' strokeWidth={2.4} />
              </button>
              {#each pagerSlots as slot (slot.key)}
                {#if slot.page === null}
                  <span class='pg gap' aria-hidden='true'>…</span>
                {:else}
                  <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-ghost ui-btn-icon pg num not-reactive' title={`Ep ${pageSpan(slot.page, orderedEpisodes)}`} aria-current={slot.page === safePage ? 'page' : undefined} on:click={() => goToPage(slot.page, false)}>
                    {slot.page + 1}
                  </button>
                {/if}
              {/each}
              <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-ghost ui-btn-icon pg arrow not-reactive' aria-label='Next page' disabled={safePage >= totalPages - 1} on:click={() => goToPage(safePage + 1, false)}>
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
          <EpisodeListSk />
        {:then [title, filler, dubAiring, nextDubAiring]}
          {#if media?.status === 'FINISHED' || (episodeOrder ? (absIndex === 0 || ((prevEp?.airdate && (new Date(prevEp.airdate).getTime() <= new Date().getTime())) || (media?.status !== 'NOT_YET_RELEASED' && airdate && prevEp?.airdate && (prevEp?.airdate === airdate)) || (nextDubAiring?.airdate && new Date(nextDubAiring.airdate).getTime() === new Date(dubAiring.airdate).getTime()))) : (absIndex === orderedEpisodes.length - 1 || (prevEp?.airdate && (new Date(prevEp.airdate).getTime() <= new Date().getTime())) || (prevEp?.airdate && prevEp?.airdate === airdate) || (nextDubAiring?.airdate && new Date(nextDubAiring.airdate).getTime() === new Date(dubAiring.airdate).getTime())))}
            {@const unreleased = media?.status !== 'FINISHED' && ((airdate && new Date(airdate).getTime() > new Date()) || (!airdate && (episode > 1 || media?.status === 'NOT_YET_RELEASED')))}
            {@const completed = !watched && userProgress >= (episode + (zeroEpisode ? 1 : 0))}
            {@const isSpoiler = hasSpoiler && !completed}
            {@const target = userProgress + 1 === (episode + (zeroEpisode ? 1 : 0))}
            {@const hasFiller = filler?.filler || filler?.recap}
            {@const progress = !watched && ($animeProgress?.[episode] ?? 0)}
            {@const resolvedTitle = (isSpoiler && ['strict', 'hermit'].includes($settings.spoilers)) || isDuplicateEpisodeTitle(episodeList, episode, title) ? null : title}
            {@const cleanSummary = summary?.replace(/\s*\(?source:\s*[\s\S]+?\)?$/i, '')?.trim() || ''}
            {@const resolvedHash = resolveEpisodeHash(media?.id, episode, torrentSetKey)}
            {@const subDateText = airdate
              ? since(new Date(airdate))
              : (dubAiring && !dubAiring.notPlanned
                ? dubAiring.text
                : ((media.status === 'RELEASING' && episode > 1 && unreleased) || (media.status === 'NOT_YET_RELEASED' && !media.startDate?.month && !media?.season)
                  ? '–'
                  : (((media.status === 'NOT_YET_RELEASED' || episode <= 1) && !media.startDate?.month && media?.season)
                    ? `${capitalize(media.season.toLowerCase())} ${media.seasonYear || ''}`.trim()
                    : (((media.status === 'NOT_YET_RELEASED' || episode <= 1) && media.startDate?.month)
                      ? (windowsDate(new Date(media.startDate.year, media.startDate.month, media.startDate.day), { long: false, day: false }) || monthDay(new Date(media.startDate.year, media.startDate.month, media.startDate.day), true))
                      : (media.status === 'FINISHED' ? 'Released' : '–')))))}
            {@const largeCard = Boolean(image)}
            {@const thumbImages = [...new Set([image, media?.bannerImage, media?.coverImage?.extraLarge, media?.coverImage?.medium, './no_image_episode.jpg'].filter(Boolean))]}
            {#if $phoneLayout}
              <div class='ep-item content-visibility-auto' class:is-completed={completed} class:is-target={target} class:is-unreleased={unreleased}>
                <div
                  role='button'
                  tabindex='0'
                  class='episode-card ep-card {unreleased ? "unreleased not-allowed" : "pointer"}'
                  class:not-reactive={!$reactive}
                  class:has-filler={hasFiller}
                  use:click={() => play(media, episode)}
                  on:contextmenu|preventDefault={(e) => handleEpisodeContextMenu(episode, zeroEpisode, resolvedTitle, unreleased, e)}
                  data-held-menu
                  on:keydown={stayOnCard}
                  on:pointerenter={() => scheduleHoverWarm(episode, unreleased)}
                  on:pointerleave={cancelHoverWarm}
                >
                  <div class='ep-thumb'>
                    <SmartImage class='ep-thumb-img {isSpoiler && ["minimal", "moderate", "strict", "hermit"].includes($settings.spoilers) ? "img-spoiler" : ""}' color='var(--dark-color-very-light)' images={thumbImages} />
                    {#if resolvedHash}
                      <div class='ep-torrent-overlay torrent-button-container'>
                        <TorrentButton class='ui-btn ui-btn-ghost ui-btn-icon ep-torrent-btn' hash={[resolvedHash]} search={{ media, episode }} size={'2rem'} strokeWidth={'2.3'}/>
                      </div>
                    {/if}
                  </div>
                  <div class='ep-body'>
                    <div class='ep-head'>
                      <div class='ep-title' use:cutText>
                        {#if media?.episodes !== 1 && (!resolvedTitle || !new RegExp(`(?<![\\d.])${episode}(?![\\d.])`).test(resolvedTitle))}<span class='ep-inline-num'>{episode}.</span> {/if}{resolvedTitle || `Episode ${episode}`}
                      </div>
                      {#if hasFiller}
                        <span class='ep-flag'>{filler?.filler ? 'Filler' : 'Recap'}</span>
                      {/if}
                      {#if !unreleased}
                        <button
                          type='button'
                          class='ui-btn ui-btn-ghost ui-btn-icon phone-ep-picker-btn'
                          aria-label={`More for episode ${episode}`}
                          aria-haspopup='dialog'
                          on:click|stopPropagation={() => openEpisodeSheet(episode, zeroEpisode, resolvedTitle)}
                          on:pointerdown|stopPropagation
                          on:pointerup|stopPropagation
                          on:contextmenu|stopPropagation|preventDefault
                          on:keydown|stopPropagation
                        >
                          <MoreHorizontal size='18' />
                        </button>
                      {/if}
                    </div>
                    {#if cleanSummary}
                      <div class='ep-phone-summary' class:text-spoiler={!unreleased && isSpoiler && ['moderate', 'strict', 'hermit'].includes($settings.spoilers)} class:is-unreleased={unreleased}>
                        {cleanSummary}
                      </div>
                    {/if}
                    <div class='ep-track' aria-hidden='true'>
                      <div class='ep-thumb-progress-fill' style='width: {completed ? 100 : (progress || 0)}%'></div>
                    </div>
                    <div class='ep-meta'>
                      {#if dubAiring}
                        <span class='ep-chip-sub'>Sub {subDateText}</span>
                        <span class='ep-chip-dub' class:is-delayed={dubAiring.delayed}>Dub {dubAiring.text}</span>
                      {:else}
                        <span class='ep-date-text'>{subDateText}</span>
                      {/if}
                      {#if length}
                        <span class='ep-meta-dur' class:text-spoiler={isSpoiler && ['hermit'].includes($settings.spoilers)}>{length}m</span>
                      {/if}
                      {#if !unreleased}
                        <MediaSourceBadge mediaId={media?.id} {episode} variant='inline' localEpisodes={resolvedHash ? [episode] : null} />
                      {/if}
                    </div>
                  </div>
                </div>
              </div>
            {:else}
              <div class='w-full content-visibility-auto scale load-in my-20 px-20' class:opacity-half={completed} class:scale-target={target} class:h-150={!SUPPORTS.isAndroid && largeCard} class:h-165={SUPPORTS.isAndroid && largeCard}>
                <div
                  role='button'
                  tabindex='0'
                  class='episode-card w-full h-full overflow-hidden d-flex flex-xsm-column flex-row position-relative {unreleased ? "unreleased not-allowed" : "pointer"}'
                  class:not-reactive={!$reactive}
                  class:smallCard={!largeCard}
                  class:android={SUPPORTS.isAndroid}
                  class:bg-dark-dim={completed}
                  class:bg-dark-light={!completed && !target}
                  class:bg-dark-very-light={!completed && target}
                  use:click={() => play(media, episode)}
                  on:contextmenu|preventDefault={(e) => handleEpisodeContextMenu(episode, zeroEpisode, resolvedTitle, unreleased, e)}
                  data-held-menu
                  on:keydown={stayOnCard}
                  on:pointerenter={() => scheduleHoverWarm(episode, unreleased)}
                  on:pointerleave={cancelHoverWarm}
                >
                  <div class='unreleased-overlay position-absolute top-0 left-0 right-0 h-full pointer-events-none' class:d-none={!unreleased}/>
                  {#if image}
                    <div class='d-flex flex-shrink-0'>
                      <div class='overflow-hidden w-full'>
                        <SmartImage class='img-cover {!SUPPORTS.isAndroid ? "h-150" : "h-165"} w-full w-sm-265 {isSpoiler && ["minimal", "moderate", "strict", "hermit"].includes($settings.spoilers) ? "img-spoiler" : ""}' color='var(--dark-color-very-light)' images={thumbImages}/>
                      </div>
                      {#if resolvedHash}
                        <div class='position-relative torrent-button-container'>
                          <div class='position-absolute top-0 right-0 text-danger icon-padding icon-shadow'>
                            <TorrentButton class='ui-btn ui-btn-ghost ui-btn-icon ep-desktop-torrent-btn' hash={[resolvedHash]} search={{ media, episode }} size={'3rem'} strokeWidth={'2.3'}/>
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
                    <div class='ep-filler-badge position-absolute bottom-0 right-0 font-weight-bold'>
                      {filler?.filler ? 'Filler' : 'Recap'}
                    </div>
                  {/if}
                  {#if !image && resolvedHash}
                    <div class='position-absolute bottom-0 right-0 mr-5 mb-5 text-danger icon-shadow torrent-button-container' class:mb-30={hasFiller}>
                      <TorrentButton class='ui-btn ui-btn-ghost ui-btn-icon ep-desktop-torrent-btn' hash={[resolvedHash]} search={{ media, episode }} size={'3rem'} strokeWidth={'2.3'}/>
                    </div>
                  {/if}
                  <div class='h-full w-full px-20 pt-15 d-flex flex-column mw-0'>
                    <div class='w-full d-flex flex-row mb-15'>
                      <div class='text-white font-weight-bold font-size-16 overflow-hidden title' use:cutText>
                        {#if resolvedTitle && !new RegExp(`(?<![\\d.])${episode}(?![\\d.])`).test(resolvedTitle) && media?.episodes !== 1}<span class='ep-num'>{episode}.</span> {/if}{resolvedTitle || 'Episode ' + episode}
                      </div>
                      {#if length}
                        <div class='ep-dur ml-auto pl-5 flex-shrink-0' class:text-spoiler={isSpoiler && ['hermit'].includes($settings.spoilers)}>
                          {length}m
                        </div>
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
                    <div class='ep-summary font-size-12 overflow-hidden {(!completed && !progress) || !dubAiring ? "line-3 line-sm-4" : "line-2 line-sm-3"}' class:text-spoiler={!unreleased && isSpoiler && ['moderate', 'strict', 'hermit'].includes($settings.spoilers)} class:mb-10={!largeCard} class:summary={unreleased} class:font-weight-bold={unreleased}>
                      {cleanSummary}
                    </div>
                    <div class='ep-date font-size-12 mt-auto' class:mb-5={dubAiring} class:mb-10={!dubAiring}>
                      {#if dubAiring}
                        <div class='d-inline-flex flex-row date-row align-items-center' class:lg-label={image}>
                          <div class='ep-desk-chip mr-5 text-nowrap font-weight-bold' class:lg-label={image} class:is-delayed={dubAiring.delayed}>
                            Dub: {dubAiring.text}
                          </div>
                          <div class='ep-desk-chip text-nowrap font-weight-bold' class:lg-label={image} class:is-delayed={!airdate && dubAiring.delayed && !dubAiring.notPlanned}>
                            Sub: {subDateText}
                          </div>
                        </div>
                      {:else}
                        <span>{subDateText}</span>
                      {/if}
                      {#if airdate && dubAiring && (new Date(airdate).getTime() > new Date().getTime())}
                        <span class='d-none' class:sm-label={image}>{since(new Date(airdate))}</span>
                      {/if}
                      {#if !unreleased}
                        <span class='ep-source-slot'>
                          <MediaSourceBadge mediaId={media?.id} {episode} variant='inline' localEpisodes={resolvedHash ? [episode] : null} />
                        </span>
                      {/if}
                    </div>
                  </div>
                </div>
              </div>
            {/if}
          {/if}
        {/await}
      {/each}
      {#if paginated}
        <nav class='ep-pager bottom' aria-label='Episode pages'>
          <div class='pager-bar'>
            <div class='pager-pages'>
              <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-ghost ui-btn-icon pg arrow not-reactive' aria-label='Previous page' disabled={safePage === 0} on:click={() => goToPage(safePage - 1, true)}>
                <ChevronLeft size='1.6rem' strokeWidth={2.4} />
              </button>
              {#each pagerSlots as slot (slot.key)}
                {#if slot.page === null}
                  <span class='pg gap' aria-hidden='true'>…</span>
                {:else}
                  <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-ghost ui-btn-icon pg num not-reactive' title={`Ep ${pageSpan(slot.page, orderedEpisodes)}`} aria-current={slot.page === safePage ? 'page' : undefined} on:click={() => goToPage(slot.page, true)}>
                    {slot.page + 1}
                  </button>
                {/if}
              {/each}
              <button data-focus-tier='flat' type='button' class='ui-btn ui-btn-ghost ui-btn-icon pg arrow not-reactive' aria-label='Next page' disabled={safePage >= totalPages - 1} on:click={() => goToPage(safePage + 1, true)}>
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

<svelte:window on:keydown|capture={onMenuKey} />
{#if $phoneLayout}
  <BottomSheet open={!!sheetFor} title={sheetFor ? (media?.episodes === 1 ? sheetFor.name : `${sheetFor.episode}. ${sheetFor.name}`) : ''} onClose={closeEpisodeMenu}>
    {#if sheetFor}
      <div class='ep-sheet'>
        <button data-focus-tier='row' type='button' class='ep-sheet-row' on:click={() => fromSheet((picked) => play(media, picked.episode))}>
          <Play size='17' strokeWidth='2' class='ep-sheet-icon' />
          <span>Play episode {sheetFor.episode}</span>
        </button>
        <button data-focus-tier='row' type='button' class='ep-sheet-row' on:click={() => fromSheet((picked) => modal.open(modal.TORRENT_MENU, { media, episode: picked.episode }))}>
          <ListVideo size='17' strokeWidth='2' class='ep-sheet-icon' />
          <span>Choose release</span>
        </button>
        {#if sheetCanMark}
          <button data-focus-tier='row' type='button' class='ep-sheet-row' on:click={() => fromSheet(markWatchedUpTo)}>
            <CheckCheck size='17' strokeWidth='2' class='ep-sheet-icon' />
            <span>Mark watched up to episode {sheetFor.episode}</span>
          </button>
        {/if}
      </div>
    {/if}
  </BottomSheet>
{:else if sheetFor}
  <div bind:this={menuLayerEl} class='menu-layer menu-open' use:portal>
    <button type='button' class='menu-backdrop not-reactive' aria-label='Close menu' on:click={closeEpisodeMenu} on:contextmenu|preventDefault={closeEpisodeMenu}></button>
    <div bind:this={menuEl} class='card-menu' style:left={`${menuX}px`} style:top={`${menuY}px`} role='menu'>
      <button type='button' role='menuitem' class='card-menu-item' on:click={() => fromSheet((picked) => play(media, picked.episode))}>
        <Play size='1.7rem' class='menu-icon' />
        <span class='menu-item-text'>Play episode {sheetFor.episode}</span>
      </button>
      <button type='button' role='menuitem' class='card-menu-item' on:click={() => fromSheet((picked) => modal.open(modal.TORRENT_MENU, { media, episode: picked.episode }))}>
        <ListVideo size='1.7rem' class='menu-icon' />
        <span class='menu-item-text'>Choose release</span>
      </button>
      {#if sheetCanMark}
        <button type='button' role='menuitem' class='card-menu-item' on:click={() => fromSheet(markWatchedUpTo)}>
          <CheckCheck size='1.7rem' class='menu-icon' />
          <span class='menu-item-text'>Mark watched up to episode {sheetFor.episode}</span>
        </button>
      {/if}
    </div>
  </div>
{/if}

<style>
  /* Restored PC & TV full-bleed episode cards (classic horizontal layout). */
  .episode-card {
    border-radius: var(--media-radius, 0px);
  }
  .episode-card :global(.ep-desktop-torrent-btn) {
    --ui-btn-height: 4rem;
  }
  .icon-padding {
    padding-top: .25rem;
    padding-right: .25rem;
  }
  .unreleased {
    filter: grayscale(50%);
  }
  @media (hover: hover) {
    .unreleased:hover {
      filter: grayscale(20%);
    }
  }
  .unreleased:focus-visible {
    filter: grayscale(20%);
  }
  :global(:root.tv) .unreleased:focus,
  :global(:root.gamepad-nav) .unreleased:focus {
    filter: grayscale(20%);
  }
  .unreleased .summary {
    position: relative;
    color: var(--ink-control);
  }
  .unreleased-overlay {
    background: repeating-linear-gradient(-45deg, hsla(var(--white-color-hsl), 0.06), hsla(var(--white-color-hsl), 0.06) 1rem, transparent 1rem, transparent 2rem);
  }
  .opacity-half {
    opacity: 50%;
  }
  .title {
    display: -webkit-box !important;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
    word-break: break-all;
    font-variant-numeric: tabular-nums;
  }
  .ep-num,
  .ep-dur,
  .ep-date {
    font-variant-numeric: tabular-nums;
  }
  .ep-desk-chip {
    display: inline-flex;
    align-items: center;
    padding: 0.3rem 0.75rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: var(--ink-body);
    font-variant-numeric: tabular-nums;
  }
  .scale-target .ep-desk-chip {
    background: var(--gray-color-light);
  }
  .ep-desk-chip.is-delayed {
    background: var(--danger-fill-soft);
    color: var(--danger-ink);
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
  .scale:focus-visible {
    transform: scale(1.035);
  }
  .scale-target:focus-visible {
    transform: scale(1.015) !important;
  }
  :global(:root.tv) .scale:focus,
  :global(:root.gamepad-nav) .scale:focus {
    transform: scale(1.035);
  }
  :global(:root.tv) .scale-target:focus,
  :global(:root.gamepad-nav) .scale-target:focus {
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
  /* The focus ring is drawn above the episode picture, which otherwise covered its left side (review of 4 Dec). */
  :global(:root:not(.tv):not(.gamepad-nav)) .episode-card:focus-visible::after {
    content: '';
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 .4rem var(--white-color);
    pointer-events: none;
    z-index: 2;
  }
  .border {
    --dm-border-color: hsl(var(--white-color-hsl));
  }
  .progress {
    height: .2rem;
    min-height: .2rem;
  }
  .ep-source-slot {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    margin-left: .6rem;
  }
  .ep-source-slot:empty {
    display: none;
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
    .episode-card:not(.ep-card):not(.smallCard) {
      height: 32.6rem !important;
    }
    .episode-card.android:not(.ep-card):not(.smallCard) {
      height: 33.6rem !important;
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
    @media (hover: hover) and (pointer: fine) {
      .scale:hover {
        transform: scale(1.04);
      }
      .scale-target:hover {
        transform: scale(1.02) !important;
      }
    }
    .scale:focus-visible {
      transform: scale(1.04);
    }
    .scale-target:focus-visible {
      transform: scale(1.02) !important;
    }
    :global(:root.tv) .scale:focus,
    :global(:root.gamepad-nav) .scale:focus {
      transform: scale(1.04);
    }
    :global(:root.tv) .scale-target:focus,
    :global(:root.gamepad-nav) .scale-target:focus {
      transform: scale(1.02) !important;
    }
  }
  @media (min-width: 2400px) {
    @media (hover: hover) and (pointer: fine) {
      .scale:hover {
        transform: scale(1.03);
      }
      .scale-target:hover {
        transform: scale(1.015) !important;
      }
    }
    .scale:focus-visible {
      transform: scale(1.03);
    }
    .scale-target:focus-visible {
      transform: scale(1.015) !important;
    }
    :global(:root.tv) .scale:focus,
    :global(:root.gamepad-nav) .scale:focus {
      transform: scale(1.03);
    }
    :global(:root.tv) .scale-target:focus,
    :global(:root.gamepad-nav) .scale-target:focus {
      transform: scale(1.015) !important;
    }
  }
  @media (min-width: 3360px) {
    @media (hover: hover) and (pointer: fine) {
      .scale:hover {
        transform: scale(1.02);
      }
      .scale-target:hover {
        transform: scale(1.01) !important;
      }
    }
    .scale:focus-visible {
      transform: scale(1.02);
    }
    .scale-target:focus-visible {
      transform: scale(1.01) !important;
    }
    :global(:root.tv) .scale:focus,
    :global(:root.gamepad-nav) .scale:focus {
      transform: scale(1.02);
    }
    :global(:root.tv) .scale-target:focus,
    :global(:root.gamepad-nav) .scale-target:focus {
      transform: scale(1.01) !important;
    }
  }
  @media (min-width: 4800px) {
    @media (hover: hover) and (pointer: fine) {
      .scale:hover {
        transform: scale(1.01);
      }
      .scale-target:hover {
        transform: scale(1.005) !important;
      }
    }
    .scale:focus-visible {
      transform: scale(1.01);
    }
    .scale-target:focus-visible {
      transform: scale(1.005) !important;
    }
    :global(:root.tv) .scale:focus,
    :global(:root.gamepad-nav) .scale:focus {
      transform: scale(1.01);
    }
    :global(:root.tv) .scale-target:focus,
    :global(:root.gamepad-nav) .scale-target:focus {
      transform: scale(1.005) !important;
    }
  }
  @media (pointer: coarse) {
    .ep-summary { font-size: 1.4rem !important; }
    .ep-date { font-size: 1.3rem !important; }
  }
  :global(:root.tv) .scale,
  :global(:root.gamepad-nav) .scale {
    content-visibility: visible;
  }
  :global(:root.tv) .scale:focus-within,
  :global(:root.gamepad-nav) .scale:focus-within {
    position: relative;
    z-index: 6;
  }
  :global(:root.tv) .scale.opacity-half:focus-within,
  :global(:root.gamepad-nav) .scale.opacity-half:focus-within {
    opacity: 1 !important;
  }
  /* Border-free native episode card focus highlight (no heavy white outline ring). */
  :global(:root.tv) .episode-card:focus,
  :global(:root.gamepad-nav) .episode-card:focus {
    outline: none !important;
    background: var(--tv-fill-row) !important;
    box-shadow: var(--tv-shadow-card) !important;
  }
  :global(:root.tv) .episode-card:focus::after,
  :global(:root.gamepad-nav) .episode-card:focus::after {
    content: none !important;
  }
  :global(:root.tv) .ep-summary, :global(:root.tv) .ep-date { font-size: 1.4rem !important; }
  @media (hover: none) and (pointer: none) {
    .ep-summary, .ep-date { font-size: 1.4rem !important; }
  }

  /* Episode pagination bar (15+ episode series). */
  .ep-pager {
    --pg-size: 3.1rem;
    min-width: 0;
    padding: 0 2rem;
  }
  .ep-pager.top {
    padding-top: 1.2rem;
    padding-bottom: .4rem;
  }
  .ep-pager.bottom {
    padding-top: .4rem;
    padding-bottom: 1.4rem;
  }
  .pager-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: .6rem .9rem;
    padding: .45rem .6rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    border-radius: var(--base-border-radius, .4rem);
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
    --ui-btn-height: var(--pg-size);
    --ui-btn-min-width: 2.4rem;
    --ui-btn-font-size: 1.28rem;
    --ui-btn-font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  span.pg {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--pg-size);
    min-width: 2.4rem;
    height: var(--pg-size);
    border-radius: var(--base-border-radius, .4rem);
    font-size: 1.28rem;
    font-weight: 600;
    line-height: 1;
  }
  .pg.gap {
    color: var(--ink-muted);
    cursor: default;
    user-select: none;
  }
  .pg[aria-current='page'] {
    background: hsla(var(--white-color-hsl), 0.14);
    color: hsl(var(--white-color-hsl));
    cursor: default;
  }
  .pager-span {
    margin-left: auto;
    padding-right: .5rem;
    color: hsla(var(--white-color-hsl), 0.55);
    font-size: 1.18rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .sk-pg {
    background: var(--dark-color-very-light);
  }
  .sk-pager-span {
    width: 6.4rem;
    height: 1.3rem;
    padding-right: 0;
    margin-right: .5rem;
    border-radius: .3rem;
    background: var(--dark-color-very-light);
  }

  /* Compact Phone episode cards (:root.phone). */
  .ep-item {
    width: 100%;
    padding: 0;
    margin: 6px 0;
    transition: opacity .18s ease, transform .18s ease;
  }
  .ep-item.is-completed {
    opacity: .56;
  }
  .ep-card {
    position: relative;
    display: flex;
    flex-direction: row;
    align-items: stretch;
    width: 100%;
    min-height: 68px;
    overflow: hidden;
    border: 0;
    border-radius: var(--media-radius, 0px);
    background: var(--dark-color-light);
    color: var(--dm-base-text-color);
    transition: background-color .15s ease;
  }
  .ep-item.is-target .ep-card,
  .ep-card:not(.unreleased):active {
    background: var(--dark-color-very-light);
  }
  .ep-item.is-completed .ep-card {
    background: var(--dark-color-light);
  }
  .ep-card.unreleased {
    opacity: .62;
    filter: grayscale(45%);
  }
  .ep-thumb {
    position: relative;
    flex: none;
    width: clamp(92px, 30vw, 120px);
    min-width: clamp(92px, 30vw, 120px);
    height: auto;
    min-height: 68px;
    align-self: stretch;
    margin: 0;
    border-radius: var(--media-radius, 0px);
    overflow: hidden;
    background: var(--dark-color-very-light);
  }
  .ep-thumb :global(.ep-thumb-img) {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: 0;
    width: 100% !important;
    height: 100% !important;
    object-fit: cover !important;
    object-position: center 22%;
    display: block;
  }
  .episode-card .ep-torrent-overlay.torrent-button-container {
    position: absolute;
    top: 4px;
    right: 4px;
    z-index: 2;
    opacity: 1;
  }
  .ep-torrent-overlay :global(.ep-torrent-btn) {
    --ui-btn-height: var(--phone-touch-min, 36px);
  }
  .ep-phone-summary {
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: 11.5px;
    line-height: 15px;
    color: hsla(var(--white-color-hsl), 0.68);
  }
  .ep-phone-summary.is-unreleased {
    color: hsla(var(--white-color-hsl), 0.85);
    font-weight: 600;
  }
  .ep-body {
    flex: 1 1 0;
    min-width: 0;
    padding: 8px 8px 8px 10px;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 6px;
  }
  .ep-head {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
  }
  .ep-title {
    flex: 1 1 0;
    min-width: 0;
    font-size: 13.5px;
    font-weight: 700;
    line-height: 17px;
    color: hsl(var(--white-color-hsl));
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .ep-inline-num {
    color: hsla(var(--white-color-hsl), 0.55);
    font-variant-numeric: tabular-nums;
  }
  .ep-flag {
    flex-shrink: 0;
    padding: .15rem .55rem;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--gray-color-light);
    color: hsl(var(--white-color-hsl));
    font-size: 10.5px;
    font-weight: 700;
    line-height: 1.2;
  }
  .ep-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-top: 0;
    font-size: 11.5px;
    line-height: 1.2;
    color: hsla(var(--white-color-hsl), 0.52);
    font-variant-numeric: tabular-nums;
  }
  .ep-filler-badge {
    display: inline-flex;
    align-items: center;
    height: 2.2rem;
    margin: 0.45rem;
    padding: 0 0.7rem;
    background: hsla(var(--dark-color-hsl), 0.84);
    backdrop-filter: blur(4px);
    -webkit-backdrop-filter: blur(4px);
    color: var(--warning-color);
    border-radius: var(--base-border-radius, 0.4rem);
    font-size: 1.15rem;
    line-height: 1;
  }
  :global(:root.tv) .ep-filler-badge {
    background: var(--dark-color);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
  .ep-chip-sub,
  .ep-chip-dub {
    display: inline-flex;
    align-items: center;
    padding: 1px 5px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: var(--dark-color-very-light);
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 10.5px;
    font-weight: 600;
    white-space: nowrap;
  }
  .ep-item.is-target .ep-chip-sub,
  .ep-item.is-target .ep-chip-dub {
    background: var(--gray-color-light);
  }
  .ep-chip-dub.is-delayed {
    color: var(--danger-ink);
  }
  .phone-ep-picker-btn {
    --ui-btn-height: var(--phone-touch-min, 36px);
    margin: -6px -4px -6px 0;
    flex-shrink: 0;
  }
  .ep-track {
    height: 3px;
    width: 100%;
    border-radius: var(--base-border-radius, 0.4rem);
    background: hsla(var(--white-color-hsl), 0.1);
    overflow: hidden;
  }
  .ep-thumb-progress-fill {
    height: 100%;
    background: var(--current-color);
  }
  .ep-meta-dur::before {
    content: '·';
    margin-right: 5px;
    color: hsla(var(--white-color-hsl), 0.35);
  }
  .ep-sheet {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .ep-sheet-row {
    width: 100%;
    min-height: 42px;
    padding: 8px 10px;
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
    background: transparent;
    color: hsla(var(--white-color-hsl), 0.92);
    font-size: 13.5px;
    font-weight: 500;
    text-align: left;
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .ep-sheet-row:active {
    background: var(--gray-color-light);
  }
  .ep-sheet-row :global(.ep-sheet-icon) {
    color: hsla(var(--white-color-hsl), 0.65);
    flex-shrink: 0;
  }

  @media (max-width: 576px) {
    .ep-pager {
      --pg-size: 28px;
      padding: 0;
    }
    .ep-pager.top {
      padding: 2px 0 6px;
    }
    .ep-pager.bottom {
      padding: 6px 0 2px;
    }
    .pager-bar {
      padding: 4px 6px;
      border-radius: var(--base-border-radius, 0.4rem);
      gap: 4px 8px;
    }
    .pg {
      --ui-btn-font-size: 12px;
      --ui-btn-min-width: 24px;
    }
    span.pg {
      font-size: 12px;
      min-width: 24px;
    }
    .pager-span {
      font-size: 11px;
      padding-right: 4px;
    }
  }
  :global(:root.phone) .ep-pager {
    --pg-size: 36px;
    padding: 0;
  }
  :global(:root.phone) .ep-pager .pg {
    --ui-btn-min-width: 36px;
    --ui-btn-height: 36px;
  }
  :global(:root.phone) .ep-pager span.pg {
    min-width: 36px;
    height: 36px;
  }
  :global(:root.phone) .pager-bar {
    border: 0;
    border-radius: var(--base-border-radius, 0.4rem);
  }
  :global(:root.phone) .pg[aria-current='page'] {
    background: var(--gray-color-light);
  }
</style>
