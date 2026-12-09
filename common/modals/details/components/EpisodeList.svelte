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
  import { getAniMappings, getMappedEpisodeCount, hasZeroEpisode, durationMap, dueDateOf, setStatus } from '@/modules/anime/anime.js'
  import { mediaCache } from '@/modules/cache.js'
  import { modal } from '@/modules/navigation.js'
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
  import { MoreHorizontal, ChevronLeft, ChevronRight, Play, ListVideo, CheckCheck } from 'lucide-svelte'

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

  // A phone: an episode's own actions open in a sheet from its "more" button.
  /** @type {{ episode: number, listEpisode: number, name: string } | null} */
  let sheetFor = null
  $: if (id) sheetFor = null
  $: sheetEntry = sheetFor ? ($mediaCache[id]?.mediaListEntry ?? media?.mediaListEntry) : null
  // Offered where there is a list to keep it on, unless the list already stands exactly there.
  $: sheetCanMark = !!sheetFor && Helper.keepsList() && !media?.unlinked && Number(sheetEntry?.progress || 0) !== sheetFor.listEpisode

  /** @param {number} episode @param {any} zeroEpisode @param {string | null} name */
  function openEpisodeSheet (episode, zeroEpisode, name) {
    sheetFor = { episode, listEpisode: episode + (zeroEpisode ? 1 : 0), name: name || `Episode ${episode}` }
  }
  /** Long-press on Phone opens the same episode action sheet as the three-dot button; PC/TV right-click keeps release search. */
  function handleEpisodeContextMenu (episode, zeroEpisode, name, unreleased) {
    if (SUPPORTS.isPhone) {
      if (unreleased) return
      try { navigator.vibrate?.(18) } catch {}
      openEpisodeSheet(episode, zeroEpisode, name)
      return
    }
    play(media, episode, true)
  }
  /** Closes the sheet first, so the window an action opens is not opened under it. @param {(picked: { episode: number, listEpisode: number, name: string }) => void} action */
  async function fromSheet (action) {
    const picked = sheetFor
    sheetFor = null
    if (!picked) return
    await tick()
    action(picked)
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
            {@const thumb = image || (SUPPORTS.isPhone ? (media?.bannerImage || media?.coverImage?.extraLarge || './no_image_episode.jpg') : null)}
            <div class='ep-item content-visibility-auto' class:is-completed={completed} class:is-target={target} class:is-unreleased={unreleased}>
              <div
                role='button'
                tabindex='0'
                class='episode-card ep-card {unreleased ? "unreleased not-allowed" : "pointer"}'
                class:not-reactive={!$reactive}
                class:no-thumb={!thumb}
                class:has-filler={hasFiller}
                use:click={() => play(media, episode)}
                on:contextmenu|preventDefault={() => handleEpisodeContextMenu(episode, zeroEpisode, resolvedTitle, unreleased)}
                data-held-menu
                on:keydown={stayOnCard}
                on:pointerenter={() => scheduleHoverWarm(episode, unreleased)}
                on:pointerleave={cancelHoverWarm}
              >
                {#if thumb}
                  <div class='ep-thumb'>
                    <SmartImage class='ep-thumb-img {isSpoiler && ["minimal", "moderate", "strict", "hermit"].includes($settings.spoilers) ? "img-spoiler" : ""}' color='var(--dark-color-very-light)' images={SUPPORTS.isPhone ? [...new Set([image, media?.bannerImage, media?.coverImage?.extraLarge, './no_image_episode.jpg'].filter(Boolean))] : [image, './no_image_episode.jpg']} />
                    {#if media?.episodes !== 1}
                      <span class='ep-num-badge'>EP {episode}</span>
                    {/if}
                    {#if length}
                      <span class='ep-dur-badge' class:text-spoiler={isSpoiler && ['hermit'].includes($settings.spoilers)}>{length}m</span>
                    {/if}
                    {#if resolvedHash}
                      <div class='ep-torrent-overlay torrent-button-container'>
                        <TorrentButton class='btn btn-square shadow-none bg-transparent bd-highlight h-30 w-30' hash={[resolvedHash]} search={{ media, episode }} size={'2rem'} strokeWidth={'2.3'}/>
                      </div>
                    {/if}
                    {#if completed || progress}
                      <div class='ep-thumb-progress' aria-hidden='true'>
                        <div class='ep-thumb-progress-fill' style='width: {completed ? 100 : progress}%'></div>
                      </div>
                    {/if}
                  </div>
                {/if}
                <div class='ep-body'>
                  <div class='ep-head'>
                    <div class='ep-title'>
                      {#if (!thumb || SUPPORTS.isPhone) && media?.episodes !== 1 && (!resolvedTitle || !new RegExp(`(?<![\\d.])${episode}(?![\\d.])`).test(resolvedTitle))}<span class='ep-inline-num'>{episode}.</span> {/if}{resolvedTitle || `Episode ${episode}`}
                    </div>
                    {#if hasFiller}
                      <span class='ep-flag'>{filler?.filler ? 'Filler' : 'Recap'}</span>
                    {/if}
                    {#if !thumb && length}
                      <span class='ep-inline-dur' class:text-spoiler={isSpoiler && ['hermit'].includes($settings.spoilers)}>{length}m</span>
                    {/if}
                    {#if !thumb && resolvedHash}
                      <div class='ep-inline-torrent torrent-button-container'>
                        <TorrentButton class='btn btn-square shadow-none bg-transparent bd-highlight h-30 w-30' hash={[resolvedHash]} search={{ media, episode }} size={'2rem'} strokeWidth={'2.3'}/>
                      </div>
                    {/if}
                    {#if SUPPORTS.isPhone && !unreleased}
                      <button
                        type='button'
                        class='phone-ep-picker-btn'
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
                  {#if SUPPORTS.isPhone}
                    <div class='ep-track' aria-hidden='true'>
                      <div class='ep-thumb-progress-fill' style='width: {completed ? 100 : (progress || 0)}%'></div>
                    </div>
                  {/if}
                  {#if !thumb && (completed || progress)}
                    <div class='ep-inline-progress' aria-hidden='true'>
                      <div class='ep-thumb-progress-fill' style='width: {completed ? 100 : progress}%'></div>
                    </div>
                  {/if}
                  {#if cleanSummary}
                    <div class='ep-summary' class:text-spoiler={!unreleased && isSpoiler && ['moderate', 'strict', 'hermit'].includes($settings.spoilers)} class:is-unreleased-msg={unreleased}>
                      {cleanSummary}
                    </div>
                  {/if}
                  <div class='ep-meta'>
                    {#if dubAiring}
                      <span class='ep-chip-sub'>Sub {subDateText}</span>
                      <span class='ep-chip-dub' class:is-delayed={dubAiring.delayed}>Dub {dubAiring.text}</span>
                    {:else}
                      <span class='ep-date-text'>{subDateText}</span>
                    {/if}
                    {#if SUPPORTS.isPhone && length}
                      <span class='ep-meta-dur' class:text-spoiler={isSpoiler && ['hermit'].includes($settings.spoilers)}>{length}m</span>
                    {/if}
                    {#if dubAiring && !SUPPORTS.isPhone}
                      <span class='ep-audio-slot'>
                        <AudioLabel {media} episodeList={true} dubbed={dubAiring?.airdate && (new Date(dubAiring.airdate).getTime() <= new Date().getTime())} subbed={(airdate && (new Date(airdate).getTime() <= new Date().getTime())) || (dubAiring?.airdate && (new Date(dubAiring.airdate).getTime() <= new Date().getTime()))} />
                      </span>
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

{#if SUPPORTS.isPhone}
  <BottomSheet open={!!sheetFor} title={sheetFor ? (media?.episodes === 1 ? sheetFor.name : `${sheetFor.episode}. ${sheetFor.name}`) : ''} onClose={() => { sheetFor = null }}>
    {#if sheetFor}
      <div class='ep-sheet'>
        <button type='button' class='ep-sheet-row' on:click={() => fromSheet((picked) => play(media, picked.episode))}>
          <Play size='17' strokeWidth='2' class='ep-sheet-icon' />
          <span>Play episode {sheetFor.episode}</span>
        </button>
        <button type='button' class='ep-sheet-row' on:click={() => fromSheet((picked) => modal.open(modal.TORRENT_MENU, { media, episode: picked.episode }))}>
          <ListVideo size='17' strokeWidth='2' class='ep-sheet-icon' />
          <span>Choose release</span>
        </button>
        {#if sheetCanMark}
          <button type='button' class='ep-sheet-row' on:click={() => fromSheet(markWatchedUpTo)}>
            <CheckCheck size='17' strokeWidth='2' class='ep-sheet-icon' />
            <span>Mark watched up to episode {sheetFor.episode}</span>
          </button>
        {/if}
      </div>
    {/if}
  </BottomSheet>
{/if}

<style>
  /* Holistic episode list redesign: crisp horizontal 16:9 rows across desktop, TV, and mobile. */
  .ep-item {
    width: 100%;
    padding: 0 1.4rem;
    margin: .9rem 0;
    transition: opacity .18s ease, transform .18s ease;
  }
  .ep-item.is-completed {
    opacity: .56;
  }
  .ep-item.is-completed:hover {
    opacity: .82;
  }
  .ep-card {
    position: relative;
    display: flex;
    flex-direction: row;
    align-items: stretch;
    width: 100%;
    min-height: 11.4rem;
    overflow: hidden;
    border-radius: .6rem;
    border: var(--base-border-width, 1px) solid hsla(var(--white-color-hsl), 0.06);
    background: var(--dark-color-light);
    color: var(--dm-base-text-color);
    transition: background-color .15s ease, border-color .15s ease;
  }
  .ep-card.no-thumb {
    min-height: 7.4rem;
  }
  .ep-item.is-target .ep-card {
    background: var(--dark-color-very-light);
    border-color: hsla(var(--white-color-hsl), 0.16);
  }
  .ep-item.is-completed .ep-card {
    background: hsla(var(--dark-color-dim-hsl, 220deg, 12%, 6%), 0.9);
  }
  .ep-card.has-filler {
    border-color: hsla(var(--white-color-hsl), 0.22);
  }
  .ep-card.unreleased {
    opacity: .62;
    filter: grayscale(45%);
  }
  .ep-card:not(.unreleased):hover {
    background: var(--dark-color-very-light);
    border-color: hsla(var(--white-color-hsl), 0.14);
  }
  .ep-card:focus-visible::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow: inset 0 0 0 .35rem var(--tertiary-color);
    pointer-events: none;
    z-index: 3;
  }

  .ep-thumb {
    position: relative;
    flex: none;
    width: 19rem;
    aspect-ratio: 16 / 9;
    align-self: center;
    margin: .65rem 0 .65rem .65rem;
    border-radius: .4rem;
    overflow: hidden;
    background: var(--dark-color-very-light);
  }
  .ep-thumb :global(.ep-thumb-img) {
    width: 100% !important;
    height: 100% !important;
    object-fit: cover !important;
    display: block;
  }
  .ep-num-badge {
    position: absolute;
    top: .45rem;
    left: .45rem;
    z-index: 2;
    padding: .15rem .5rem;
    border-radius: .3rem;
    background: rgba(12, 14, 18, 0.78);
    color: #fff;
    font-size: 1.05rem;
    font-weight: 700;
    letter-spacing: .03em;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .ep-dur-badge {
    position: absolute;
    right: .45rem;
    bottom: .5rem;
    z-index: 2;
    padding: .12rem .45rem;
    border-radius: .3rem;
    background: rgba(12, 14, 18, 0.78);
    color: hsla(var(--white-color-hsl), 0.9);
    font-size: 1.05rem;
    font-weight: 600;
    line-height: 1.2;
    font-variant-numeric: tabular-nums;
  }
  .ep-thumb-progress {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    height: .28rem;
    background: rgba(0, 0, 0, 0.45);
    z-index: 2;
  }
  .ep-thumb-progress-fill {
    height: 100%;
    background: var(--tertiary-color, #4e84eb);
  }
  .ep-torrent-overlay {
    position: absolute;
    top: .3rem;
    right: .3rem;
    z-index: 2;
    opacity: 0;
    transition: opacity .15s ease;
  }
  .ep-card:hover .ep-torrent-overlay {
    opacity: 1;
  }

  .ep-body {
    flex: 1 1 0;
    min-width: 0;
    padding: 1rem 1.3rem;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: .45rem;
  }
  .ep-head {
    display: flex;
    align-items: center;
    gap: .6rem;
    min-width: 0;
  }
  .ep-title {
    flex: 1 1 0;
    min-width: 0;
    font-size: 1.48rem;
    font-weight: 700;
    line-height: 1.3;
    color: hsl(var(--white-color-hsl));
    display: -webkit-box;
    -webkit-line-clamp: 1;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .ep-inline-num {
    color: hsla(var(--white-color-hsl), 0.55);
    font-variant-numeric: tabular-nums;
  }
  .ep-inline-dur {
    flex-shrink: 0;
    font-size: 1.2rem;
    color: hsla(var(--white-color-hsl), 0.55);
    font-variant-numeric: tabular-nums;
  }
  .ep-flag {
    flex-shrink: 0;
    padding: .15rem .55rem;
    border-radius: .3rem;
    background: hsla(var(--white-color-hsl), 0.14);
    color: #fff;
    font-size: 1.05rem;
    font-weight: 700;
    line-height: 1.2;
  }
  .ep-inline-progress {
    height: .22rem;
    width: 100%;
    border-radius: 999px;
    background: hsla(var(--white-color-hsl), 0.12);
    overflow: hidden;
  }
  .ep-summary {
    font-size: 1.25rem;
    line-height: 1.4;
    color: hsla(var(--white-color-hsl), 0.62);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .ep-summary.is-unreleased-msg {
    color: var(--accent-color);
    font-weight: 600;
  }
  .ep-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: .55rem;
    margin-top: auto;
    font-size: 1.18rem;
    line-height: 1.2;
    color: hsla(var(--white-color-hsl), 0.52);
    font-variant-numeric: tabular-nums;
  }
  .ep-chip-sub,
  .ep-chip-dub {
    display: inline-flex;
    align-items: center;
    padding: .18rem .55rem;
    border-radius: .3rem;
    background: hsla(var(--white-color-hsl), 0.06);
    border: 1px solid hsla(var(--white-color-hsl), 0.08);
    color: hsla(var(--white-color-hsl), 0.78);
    font-size: 1.1rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .ep-chip-dub.is-delayed {
    border-color: color-mix(in srgb, var(--danger-color) 45%, transparent);
    color: color-mix(in srgb, var(--danger-color) 40%, #fff);
  }
  .ep-audio-slot {
    margin-left: auto;
  }

  /* Episode pagination bar (15+ episode series, ported from lycoris-cafe-v2). */
  .ep-pager {
    --pg-size: 3.1rem;
    min-width: 0;
    padding: 0 1.4rem;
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
    font-size: 1.28rem;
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
    padding-right: .5rem;
    color: hsla(var(--white-color-hsl), 0.55);
    font-size: 1.18rem;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .phone-ep-picker-btn {
    width: 32px;
    height: 32px;
    min-height: 32px;
    margin: -6px -2px -6px 0;
    padding: 0;
    border: 0;
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.65);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .phone-ep-picker-btn:active {
    background: var(--gray-color-light);
    color: #fff;
  }
  /* A phone's episode row: how far the episode was watched, as one thin track under its title. */
  .ep-track {
    height: 3px;
    width: 100%;
    border-radius: 0.4rem;
    background: hsla(var(--white-color-hsl), 0.1);
    overflow: hidden;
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
    border-radius: 0.4rem;
    background: transparent;
    color: hsla(0, 0%, 100%, 0.92);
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
    color: hsla(0, 0%, 100%, 0.65);
    flex-shrink: 0;
  }

  /* Compact horizontal mobile rows (both :root.phone and narrow <= 576px viewports). */
  @media (max-width: 576px) {
    .ep-item {
      padding: 0;
      margin: 6px 0;
    }
    .ep-card {
      min-height: 70px;
      border-radius: 6px;
    }
    .ep-thumb {
      width: 112px;
      min-width: 112px;
      height: 63px;
      aspect-ratio: 16 / 9;
      margin: 5px 0 5px 5px;
      border-radius: 0.4rem;
    }
    .ep-num-badge,
    .ep-dur-badge {
      font-size: 10px;
      padding: 1px 4px;
    }
    .ep-body {
      padding: 6px 9px;
      gap: 3px;
    }
    .ep-title {
      font-size: 13.5px;
      line-height: 17px;
      -webkit-line-clamp: 2;
    }
    .ep-summary {
      display: none;
    }
    .ep-meta {
      font-size: 11.5px;
      gap: 5px;
    }
    .ep-chip-sub,
    .ep-chip-dub {
      font-size: 10.5px;
      padding: 1px 5px;
    }
    .ep-torrent-overlay {
      opacity: 1;
    }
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
      border-radius: 6px;
      gap: 4px 8px;
    }
    .pg {
      font-size: 12px;
      min-width: 24px;
    }
    .pager-span {
      font-size: 11px;
      padding-right: 4px;
    }
  }
  :global(:root.tv) .ep-summary,
  :global(:root.tv) .ep-meta {
    font-size: 1.35rem;
  }

  /* A phone: every episode is one borderless card of the app's own surface: its picture at the left edge (the show's banner or
     poster where the episode has none), then its number and title, the watched track, and when it came out and how long it is. */
  :global(:root.phone) .ep-item {
    padding: 0;
    margin: 6px 0;
  }
  :global(:root.phone) .ep-card {
    min-height: 68px;
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-light);
  }
  :global(:root.phone) .ep-item.is-target .ep-card,
  :global(:root.phone) .ep-card:not(.unreleased):hover {
    background: var(--dark-color-very-light);
  }
  :global(:root.phone) .ep-item.is-completed .ep-card {
    background: var(--dark-color-light);
  }
  :global(:root.phone) .ep-thumb {
    position: relative;
    width: 120px;
    min-width: 120px;
    height: auto;
    min-height: 68px;
    aspect-ratio: auto;
    align-self: stretch;
    margin: 0;
    overflow: hidden;
    border-radius: 0.4rem 0 0 0.4rem;
  }
  /* Pin the image to the thumb box so portrait cover fallbacks never stretch the row taller than 16:9 thumbnails. */
  :global(:root.phone) .ep-thumb :global(.ep-thumb-img) {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center 22%;
  }
  :global(:root.phone) .ep-num-badge,
  :global(:root.phone) .ep-dur-badge,
  :global(:root.phone) .ep-thumb-progress {
    display: none;
  }
  :global(:root.phone) .ep-body {
    padding: 8px 8px 8px 10px;
    gap: 6px;
    justify-content: center;
  }
  :global(:root.phone) .ep-head {
    align-items: flex-start;
    gap: 6px;
  }
  :global(:root.phone) .ep-title {
    font-size: 13.5px;
    line-height: 17px;
    -webkit-line-clamp: 2;
  }
  :global(:root.phone) .ep-flag {
    border-radius: 0.4rem;
    font-size: 10.5px;
    background: var(--gray-color-light);
  }
  :global(:root.phone) .ep-summary {
    display: none;
  }
  :global(:root.phone) .ep-meta {
    margin-top: 0;
    font-size: 11.5px;
    gap: 5px;
  }
  :global(:root.phone) .ep-chip-sub,
  :global(:root.phone) .ep-chip-dub {
    border: 0;
    border-radius: 0.4rem;
    background: var(--dark-color-very-light);
    font-size: 10.5px;
    padding: 1px 5px;
  }
  :global(:root.phone) .ep-item.is-target .ep-chip-sub,
  :global(:root.phone) .ep-item.is-target .ep-chip-dub {
    background: var(--gray-color-light);
  }
  :global(:root.phone) .ep-torrent-overlay {
    opacity: 1;
  }
  :global(:root.phone) .pager-bar {
    border: 0;
    border-radius: 0.4rem;
  }
  :global(:root.phone) .pg[aria-current='page'] {
    background: var(--gray-color-light);
  }
</style>
