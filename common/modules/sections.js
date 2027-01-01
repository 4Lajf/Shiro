import { anilistClient, seasons, currentSeason, currentYear } from '@/modules/providers/anilist/anilist.js'
import { animeSchedule, feedOrNull } from '@/modules/anime/animeschedule.js'
import { parseAnimeSiteLink, resolveAnimeSiteLink } from '@/modules/anime/animeLink.js'
import { cache, caches, mediaCache } from '@/modules/cache.js'
import { malDubs } from '@/modules/anime/animedubs.js'
import { loadedDubs } from '@/modules/anime/loadedDubs.js'
import { writable } from 'simple-store-svelte'
import { settings } from '@/modules/settings.js'
import { status } from '@/modules/networking.js'
import { SUPPORTS } from '@/modules/support.js'
import { localList } from '@/modules/localList/index.js'
import { RSSManager } from '@/modules/rss.js'
import { releaseFeedSection } from '@/modules/releaseFeed.js'
import { mendedHome, ownTitles } from '@/modules/homeOwnSections.js'
import { debounce, uniqueStore } from '@/modules/util.js'
import { SHUFFLED_HOME_SECTIONS, carouselRotation, shuffleForSection, shufflePageResponse } from '@/modules/homeCarouselOrder.js'
import equal from 'fast-deep-equal/es6'
import Helper from '@/modules/providers/helper.js'
import Debug from 'debug'
const debug = Debug('ui:sections')
const RSS_MIN_GAP_MS = 30_000
const RSS_MAX_GAP_MS = 5 * 60_000

const lastSearched = cache.getEntry(caches.HISTORY, 'lastSearched')
/** Read by nobody: animeschedule.js still writes it. Whether more cards follow is asked of the cards themselves (`hasMore`). */
export const hasNextPage = writable(true)
export const key = writable({})
export const search = writable(lastSearched || { genre: [], genre_not: [], tag: [], tag_not: [], format: [], format_not: [], status: [], status_not: [] })
search.subscribe(value => {
  if (!value.clearNext) {
    const searched = { ...value }
    delete searched.load
    delete searched.preview
    cache.setEntry(caches.HISTORY, 'lastSearched', searched)
  }
})

/**
 * A search for these words alone, asked for from outside the Search page (by voice, from a phone). Nothing of a list opened before or of
 * older filters stays: the words were looked for in that list only, or not at all.
 * @param {string} query
 */
export function searchFor (query) {
  search.value = { genre: [], genre_not: [], tag: [], tag_not: [], format: [], format_not: [], status: [], status_not: [], search: query, clearNow: true }
  key.value = {}
}

const hideStatus = ['CURRENT', 'REPEATING', 'COMPLETED', 'DROPPED']
const format = ['TV', 'MOVIE']
const status_not = ['NOT_YET_RELEASED', 'CANCELLED']

export default class SectionsManager {
  constructor (data = []) {
    this.sections = []
    for (const section of data) this.add(section)
  }

  /**
   * @param {object} data
   */
  add (data) {
    if (!data) return
    const { title, variables = {}, type, load = SectionsManager.createFallbackLoad(variables, type), preview = writable() } = data
    const section = { ...data, load, title, preview, variables }
    this.sections.push(section)
    return section
  }

  clear() {
    this.sections = []
  }

  static createFallbackLoad (variables, type) {
    return (page = 1, perPage = 50, search = variables) => {
      const parsedLink = typeof search?.search === 'string' ? parseAnimeSiteLink(search.search) : null
      if (parsedLink) {
        // A link that names its show only in words may mean any of the shows found by them: all are shown, the closest first.
        const isGuess = !!parsedLink.fallbackQuery
        const res = page > 1 && !isGuess
          ? Promise.resolve({ data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } })
          : resolveAnimeSiteLink(search.search).then(async (resolved) => {
            if (resolved?.anilistId) {
              return anilistClient.searchIDS({ page: 1, perPage: 1, id: [resolved.anilistId] })
            }
            if (parsedLink.site === 'mal' && Number(parsedLink.id) > 0) {
              return anilistClient.searchIDS({ page: 1, perPage: 1, idMal: [Number(parsedLink.id)] })
            }
            if (parsedLink.fallbackQuery) {
              return anilistClient.search({ page, perPage, search: parsedLink.fallbackQuery, sort: 'SEARCH_MATCH' })
            }
            return { data: { Page: { pageInfo: { hasNextPage: false }, media: [] } } }
          })
        return SectionsManager.wrapResponse(res, isGuess ? perPage : 1, type)
      }
      const res = (search.hideSubs ? loadedDubs() : Promise.resolve()).then(dubLists => {
        const hideSubs = search.hideSubs ? { idMal: dubLists.dubbed } : {}
        if ((search.hideMyAnime || search.showMyAnime) && Helper.hasList()) {
          return Helper.userLists(search).then(_res => {
            let animeFilter = {}
            const hasHideSubs = Object.keys(hideSubs)?.length > 0
            // The list kept on this device also holds shows MyAnimeList does not have: signed out it goes by AniList's numbers as well.
            const byAniListId = !hasHideSubs && !Helper.isMalAuth()
            const targetLists = Helper.requireUserListBuckets(_res)
            const statusFilter = search.hideMyAnime ? search.hideStatus : search.showStatus
            const userAnimeIds = Array.from(new Set(Helper.isAniAuth() ? targetLists.filter(({ status }) => statusFilter.includes(status)).flatMap(list => list.entries.map(({ media }) => hasHideSubs ? media?.idMal : media?.id)) : targetLists.filter(({ node }) => statusFilter.includes(Helper.statusMap(node.my_list_status.status))).map(({ node }) => byAniListId ? node.anilist_id : node.id))).filter(Boolean)
            // anilist queries do not support mix and match, you have to use the same id includes as excludes, id_not_in cannot be used with idMal_in.
            if (search.hideMyAnime) animeFilter = userAnimeIds.length ? { [byAniListId ? 'id_not' : 'idMal_not']: userAnimeIds } : {}
            else if (search.showMyAnime) animeFilter = { [byAniListId ? 'id' : 'idMal']: userAnimeIds.filter(id => !hasHideSubs || dubLists?.dubbed?.includes(id)) }
            return anilistClient.search({ page, perPage, ...hideSubs, ...animeFilter, ...SectionsManager.sanitiseObject(search), ...(search?.homeRow ? { filterChinese: true } : {}) })
          })
        }
        return anilistClient.search({ page, perPage, ...hideSubs, ...SectionsManager.sanitiseObject(search), ...(search?.homeRow ? { filterChinese: true } : {}) })
      })
      return SectionsManager.wrapResponse(res, perPage, type)
    }
  }

  static wrapResponse (res, length, type) {
    const cards = Array.from({ length }, (_, i) => ({ type, data: SectionsManager.seen(SectionsManager.fromPending(res, i)) }))
    cards.more = res.then(res => !!res?.data?.Page?.pageInfo?.hasNextPage, () => false) // a failed row is said once, by the row's own card (ErrorCard.svelte)
    cards.answer = res.then(res => res?.fromFallback ? 'standIn' : res?.errors?.length && !res.data?.Page?.media?.length ? 'failed' : 'real', () => 'failed')
    return cards
  }

  /**
   * What kind of answer these cards came from: 'real', 'standIn' (made from the shows the app holds, because AniList did not answer) or
   * 'failed'. After a failed page `hasMore` says no as it does at the end, so a list that scrolls on asks this too.
   * @param {any} cards what a section's `load` gave
   * @returns {Promise<'real' | 'standIn' | 'failed'>}
   */
  static async answerOf (cards) {
    if (cards?.answer) return cards.answer
    const answers = await Promise.allSettled((cards || []).map(({ data }) => data))
    return answers.length && answers.every(({ status }) => status === 'rejected') ? 'failed' : 'real'
  }

  /**
   * Whether more cards follow these. The answer belongs to the load that made them: it was one flag for the whole app, and a Home row
   * reloading in the background ended the Search page's scrolling.
   * @param {any} cards what a section's `load` gave
   * @returns {Promise<boolean>}
   */
  static async hasMore (cards) {
    if (!cards?.length) return false
    if (cards.more) return cards.more
    // A load that does not say (the schedule's feeds): there may be more until a page comes back with nothing in it.
    const answers = await Promise.allSettled(cards.map(({ data }) => data))
    return answers.some(({ status, value }) => status === 'fulfilled' && value != null)
  }

  /**
   * A card's answer whose failure counts as looked at. A row makes many more cards than it draws; when the row's answer fails,
   * every one of them fails, and the ones nothing draws were each an uncaught failure (about a hundred per failed row). Whoever
   * waits for a card still gets its failure.
   * @template T @param {Promise<T>} promise @returns {Promise<T>}
   */
  static seen (promise) {
    promise.catch(() => {})
    return promise
  }

  static async fromPending (_arr, i) {
    const arr = await _arr
    if (!arr) return null
    const { data, errors } = arr
    if (!data && errors) throw errors[0]
    return data?.Page.media[i]
  }

  static sanitiseObject = Helper.sanitiseObject

  /**
   * The shows left by the filters `searchIDS` does not ask AniList for.
   * @param {any[]} medias @param {Record<string, any>} variables
   * @returns {Promise<any[]>}
   */
  static async filteredHere (medias, { format_not, status_not, hideSubs, hideMyAnime, hideStatus, showMyAnime, showStatus }) {
    const dubbed = hideSubs ? (await loadedDubs()).dubbed : null
    const listed = (media, statuses) => !!statuses?.includes((mediaCache.value?.[media.id] ?? media).mediaListEntry?.status)
    return medias.filter((media) => !format_not?.includes(media.format) && !status_not?.includes(media.status) &&
      (!dubbed || dubbed.includes(media.idMal)) && !(hideMyAnime && listed(media, hideStatus)) && (!showMyAnime || listed(media, showStatus)))
  }

  /**
   * A page of a "You Missed" list: of these shows the ones that are out, by the viewer's filters.
   * @param {number} page @param {number} perPage @param {number[]} id @param {Record<string, any>} variables
   */
  static async missedPage (page, perPage, id, variables) {
    const out = ['FINISHED', 'RELEASING']
    const status = variables.status?.length ? out.filter((name) => variables.status.includes(name)) : out
    if (!status.length) return {}
    const { format_not, status_not, hideSubs, ...asked } = SectionsManager.sanitiseObject(variables)
    const query = { id, ...asked, sort: variables.sort || 'TRENDING_DESC', status }
    if (!format_not?.length && !status_not?.length && !hideSubs) return anilistClient.searchIDS({ page, perPage, ...query })
    // All of them first: pages of what AniList gives would come out short, or empty before the end.
    const res = await anilistClient.searchAllIDS(query)
    const found = res?.data?.Page?.media || []
    if (!found.length && res?.errors?.length) return { data: null, errors: res.errors }
    const media = await SectionsManager.filteredHere(found, { format_not, status_not, hideSubs })
    return { ...res, data: { Page: { pageInfo: { hasNextPage: page * perPage < media.length }, media: media.slice((page - 1) * perPage, page * perPage) } } }
  }
}

// A row that was renamed before its name was carried over to Home's order (homeOwnSections.js).
const mended = mendedHome(settings.value)
if (mended) settings.value = { ...settings.value, homeSections: mended }

// list of all possible home screen sections
export const sections = writable(createSections() || [])
const updateStores = [
  { store: writable(structuredClone(settings.value.homeSections)), key: 'homeSections' },
  { store: writable(structuredClone(settings.value.customSections)), key: 'customSections' },
  { store: writable(structuredClone(settings.value.rssFeedsNew)), key: 'rssFeedsNew' }
]
const debounceUpdate = debounce((value) => {
  let updated = false
  for (const { store, key } of updateStores) {
    if (JSON.stringify(store.value) !== JSON.stringify(value[key])) {
      updated = true
      store.set(structuredClone(value[key]))
    }
  }
  if (updated) makeSectionsAgain()
}, 3_000)
function makeSectionsAgain () {
  for (const section of sections.value) {
    clearInterval(section.interval)
    section.stop?.()
  }
  sections.value = createSections()
  // Home draws the manager's sections: without this it kept the old feed or genres, and their timers were just stopped.
  remapSections()
}
// The season's rows name their season when they are made: one that turned while the app stayed open kept the old one.
let rowsSeason = `${currentSeason} ${currentYear}`
setInterval(() => {
  const season = `${currentSeason} ${currentYear}`
  if (season === rowsSeason) return
  rowsSeason = season
  makeSectionsAgain()
}, 60_000).unref?.()
let lastChineseAnime = settings.value.chineseAnime
let lastHideMyAnime = settings.value.hideMyAnime
let lastAdult = settings.value.adult
settings.subscribe((value) => {
  debounceUpdate(value)
  // Which rows there are depends on it as well as what is in them.
  if (value.adult !== lastAdult) {
    lastAdult = value.adult
    makeSectionsAgain()
  }
  if (value.chineseAnime !== lastChineseAnime) {
    lastChineseAnime = value.chineseAnime
    reloadRows(() => true)
  }
  if (value.hideMyAnime !== lastHideMyAnime) {
    lastHideMyAnime = value.hideMyAnime
    const leavesOut = ({ variables }) => !!variables && 'hideMyAnime' in variables
    for (const section of sections.value.filter(leavesOut)) section.variables.hideMyAnime = value.hideMyAnime // the manager's rows share it
    reloadRows(leavesOut)
  }
})
/** Loads the rows a changed setting applies to again. One not loaded yet loads when it scrolls into view. @param {(section: any) => boolean} applies */
function reloadRows (applies) {
  for (const section of manager.sections) {
    try {
      if (!section.hide && section.preview.value && applies(section)) {
        const perPage = section.isRSS && !section.isSchedule ? 12 : 50
        section.preview.value = section.load(1, perPage, { ...section.variables, homeRow: true })
      }
    } catch (error) {
      debug(`Failed to reload ${section.title} after a setting changed:`, error)
    }
  }
}

function createSections () {
  const sectionFormat = (title) => (settings.value.homeSections.find(([t]) => t === title)?.[2] || [])
  const createSection = (section, variables = {}, staticSort) => ({ ...section, ...(section.ofList ? { hide: !Helper.hasList() } : {}), ...(section.sort && staticSort ? { sort: 'N/A' } : {}), variables: { ...variables, sort: settings.value.homeSections.find(([t]) => !staticSort && t === section.title)?.[1] ?? section.sort, ...(Array.isArray(sectionFormat(section.title)) && sectionFormat(section.title).length > 0 ? { format : sectionFormat(section.title) } : {}) } })
  // Home knows a section by its title: of two of the viewer's own with one title only the last could be shown.
  const titles = ownTitles(settings.value)
  return [
    // RSS feeds
    ...settings.value.rssFeedsNew.map(([, url], i) => {
      if (titles.rssFeedsNew[i] == null) return null
      const section = {
        title: titles.rssFeedsNew[i],
        url,
        sort: 'N/A',
        format: ['N/A'],
        load: (page = 1, perPage = 12, variables = {}) => RSSManager.getMediaForRSS(page, perPage, url, false, false, null, { homeRow: !!variables?.homeRow }),
        // Empty until the row is on screen: HomeSection's deferredLoad fills it, so a feed nobody shows is not downloaded for its cards.
        preview: writable(),
        variables: { disableSearch: true },
        isRSS: true
      }

      // Checked every 30 seconds while the feed keeps changing; each unchanged or failed read doubles the wait up to 5 minutes, and nothing
      // is read while the window is hidden. Every read downloads the whole feed from its host, so a quiet feed is not asked 2,880 times a day.
      // One that is not on screen (never added to Home, further down, or the PC app in the tray) is read every 5 minutes, and only when
      // the viewer wants to be told of its new episodes.
      let gapMs = RSS_MIN_GAP_MS
      let lastRead = Date.now()
      section.interval = setInterval(async () => {
        const isHidden = !!globalThis.document?.hidden
        const isShown = !!section.preview.value && !isHidden
        if (!isShown && (!settings.value.rssNotify?.length || (isHidden && (SUPPORTS.isAndroid || SUPPORTS.isWebOS)))) return
        if (Date.now() - lastRead < (isShown ? gapMs : RSS_MAX_GAP_MS)) return
        lastRead = Date.now()
        try {
          // Asked as the row was loaded (as many cards, a Home row): asked otherwise every read counts as a change.
          const perPage = section.preview.value?.length || 12
          const changed = await RSSManager.getContentChanged(1, perPage, url, false, true)
          if (changed) {
            gapMs = RSS_MIN_GAP_MS
            const loaded = RSSManager.getMediaForRSS(1, perPage, url, true, false, changed, { homeRow: true }) // says what is new
            for (const { data } of loaded) SectionsManager.seen(data)
            if (section.preview.value) section.preview.value = loaded
          } else gapMs = Math.min(gapMs * 2, RSS_MAX_GAP_MS)
        } catch (error) {
          gapMs = Math.min(gapMs * 2, RSS_MAX_GAP_MS)
          debug(`Failed to update RSS feed for ${url} at the scheduled interval, this is likely a temporary connection issue:`, JSON.stringify(error))
        }
      }, RSS_MIN_GAP_MS)

      return section
    }).filter(Boolean),
    // "New on Shiro": the index server's feed, an extra beside the user's own RSS rows (owner 2026-11-05: "Yes, bring RSS back")
    releaseFeedSection(),
    // official episode releases section
    ...['Dubbed Releases', 'Subbed Releases', ...(settings.value.adult === 'hentai' ? ['Hentai Releases'] : [])].map((title) => {
      const type = title.includes('Subbed') ? 'Sub' : title.includes('Dubbed') ? 'Dub' : 'Hentai'
      return {
        title,
        sort: 'N/A',
        format: !title.includes('Hentai') ? ['TV', 'MOVIE', 'OVA', 'ONA'] : ['OVA'],
        variables: { disableSearch: true },
        isRSS: true,
        isSchedule: true,
        load: (page = 1, perPage = 50, variables = {}) => animeSchedule.getMediaForRSS(page, perPage, type, { homeRow: !!variables?.homeRow }),
        // Empty until the row is on screen (HomeSection's deferredLoad): each preview is up to 7 AniList requests and 50 ani.zip lookups.
        preview: writable()
      }
    }),
    // user specific sections
    createSection({ title: 'Sequels You Missed', sort: 'POPULARITY_DESC', format: [], hide: !Helper.isAuthorized() || Helper.isMalAuth(),
      load: (page = 1, perPage = 50, variables = {}) => {
        if (Helper.isMalAuth()) return {} // not going to bother handling this, see below.
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const mediaList = (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'COMPLETED')?.entries
          const excludeSet = new Set((res.data.MediaListCollection?.lists || []).reduce((filtered, { status, entries }) => { return (['CURRENT', 'REPEATING', 'COMPLETED', 'DROPPED', 'PAUSED'].includes(status)) ? filtered.concat(entries) : filtered }, []).map(({ media }) => media.id).filter(Boolean))
          if (!mediaList) return {}
          const rawIds = [...new Set(mediaList.flatMap(({ media }) => media.relations.edges.filter(edge => edge.relationType === 'SEQUEL')).map(({ node }) => node.id).filter(id => id && !excludeSet.has(id)))]
          if (!rawIds.length) return {}
          const ids = variables.homeRow ? shuffleForSection('Sequels You Missed', rawIds) : rawIds
          const query = SectionsManager.missedPage(page, perPage, ids, variables)
          return variables.homeRow ? shufflePageResponse(query, 'Sequels You Missed') : query
        })
        return SectionsManager.wrapResponse(res, perPage)
      } // disable this section when authenticated with MyAnimeList. API for userLists fail to return relations and likely will never be fixed on their end.
    }, { userList: true, missedList: true, disableHide: true }),
    createSection({ title: 'Stories You Missed', sort: 'POPULARITY_DESC', format: [], hide: !Helper.isAuthorized() || Helper.isMalAuth(),
      load: (page = 1, perPage = 50, variables = {}) => {
        if (Helper.isMalAuth()) return {} // same as Sequels You Missed
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const mediaList = (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'COMPLETED')?.entries
          const excludeSet = new Set((res.data.MediaListCollection?.lists || []).reduce((filtered, { status, entries }) => { return (['CURRENT', 'REPEATING', 'COMPLETED', 'DROPPED', 'PAUSED'].includes(status)) ? filtered.concat(entries) : filtered }, []).map(({ media }) => media.id).filter(Boolean))
          if (!mediaList) return {}
          const ids = [...new Set(mediaList.flatMap(({ media }) => media.relations.edges.filter(edge => !['SEQUEL', 'CHARACTER', 'OTHER'].includes(edge.relationType))).map(({ node }) => node.id).filter(id => id && !excludeSet.has(id)))]
          if (!ids.length) return {}
          return SectionsManager.missedPage(page, perPage, ids, variables)
        })
        return SectionsManager.wrapResponse(res, perPage)
      } // disable this section when authenticated with MyAnimeList. API for userLists fail to return relations and likely will never be fixed on their end.
    }, { userList: true, missedList: true, disableHide: true }),
    createSection({ title: 'Continue Watching', sort: 'UPDATED_TIME_DESC', format: [], ofList: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          let mediaList = Helper.isAniAuth() ? (res.data.MediaListCollection?.lists || []).reduce((filtered, { status, entries }) => (status === 'CURRENT' || status === 'REPEATING') ? filtered.concat(entries) : filtered, []) : (res.data.MediaList || []).filter(({ node }) => (node.my_list_status.status === Helper.statusMap('CURRENT') || node.my_list_status.is_rewatching))
          if (!mediaList) return {}
          // A schedule feed that is down leaves the row as the viewer's list has it: it only says which shows are caught up.
          return Promise.all([feedOrNull(animeSchedule.dubAiringLists), feedOrNull(animeSchedule.dubAiredLists), malDubs.dubLists.value]).then(([airing, dubAired, dubLists]) => {
            if (settings.value.preferDubs) {
              const ids = []
              const twoWeeksAgo = Date.now() - (14 * 24 * 60 * 60 * 1_000)
              mediaList.forEach(watchMedia => {
                const media = watchMedia?.media || watchMedia?.node
                const isDubbed = dubLists?.dubbed?.includes(media?.idMal || media?.id)
                const isPartialDub = dubLists?.incomplete?.includes(media?.idMal || media?.id)
                const matchingAiring = airing?.find(item => (watchMedia?.media ? item?.media?.media?.id : item?.media?.media?.idMal) === media?.id)
                const airedDubs = (dubAired || []).filter(item => item?.id === media?.id || item?.idMal === media?.id)
                const latestDub = airedDubs.sort((a, b) => b?.episode?.aired - a?.episode?.aired)[0]
                const progress = media?.mediaListEntry?.progress ?? media?.my_list_status?.num_episodes_watched ?? 0
                if (isDubbed && (latestDub && progress === (latestDub.episode.aired + (airedDubs.some(item => item?.episode?.aired === 0) ? 1 : 0))) && ((media?.status === 'RELEASING' || media?.status === 'currently_airing') || (!isPartialDub && new Date(latestDub.episode.airedAt).getTime() >= twoWeeksAgo))) {
                  ids.push(media?.id)
                  return
                }
                if (matchingAiring && (media?.mediaListEntry || media?.my_list_status)) {
                  const now = new Date()
                  const episodes = matchingAiring?.media?.media?.airingSchedule?.nodes
                  const progress = (media?.mediaListEntry?.progress || media?.my_list_status?.num_episodes_watched || 0) - (matchingAiring?.media?.media?.zeroEpisode ? 1 : 0)
                  const sorted = episodes?.slice().sort((a, b) => a.episode - b.episode)
                  const closestDate = sorted?.findLast(episode => new Date(episode.airingAt) <= now)?.airingAt ?? sorted?.[0]?.airingAt
                  const targetEpisode = sorted?.findLast(episode => episode.airingAt === closestDate)
                  const episodeNumber = (targetEpisode?.episode ?? 0) - (new Date(targetEpisode?.airingAt) > now ? 1 : 0)
                  if ((progress === (episodeNumber + (media.episodes && (episodeNumber === media.episodes) ? 1 : 0))) && ((media?.status === 'RELEASING' || media?.status === 'currently_airing') || !(progress >= media?.num_episodes))) ids.push(media?.id)
                }
              })
              mediaList = mediaList.filter(media => !ids.includes(media?.media?.id || media?.node?.id))
            }
            if (!Helper.isMalAuth()) return Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
            return Promise.all([feedOrNull(animeSchedule.subAiringLists), feedOrNull(animeSchedule.subAiredLists), feedOrNull(animeSchedule.hentaiAiredLists)]).then(([airing, subAired, hentaiAired]) => {
              const ids = []
              mediaList.forEach(watchMedia => {
                const media = watchMedia?.node
                const matchingAiring = airing?.find(item => item?.idMal === media?.id)
                const airedSubs = (subAired || []).filter(item => item?.idMal === media?.id)
                const airedEpisodes = airedSubs.length ? airedSubs : (hentaiAired || []).filter(item => item?.idMal === media?.id)
                if (matchingAiring && media?.my_list_status) {
                  const now = Date.now() / 1000
                  const episodes = matchingAiring?.airingSchedule?.nodes || []
                  const closest = episodes.sort((a, b) => Math.abs(a.airingAt - now) - Math.abs(b.airingAt - now))[0]
                  const closestEpisodes = episodes.filter(ep => ep.airingAt === closest?.airingAt).map(ep => ep.episode)
                  const episodeNumber = closest ? closest.airingAt > now ? Math.min(...closestEpisodes) - 1 : Math.max(...closestEpisodes) : null
                  if (media?.my_list_status?.num_episodes_watched >= (episodeNumber || media?.num_episodes)) ids.push(media?.id)
                } else if (media?.status === 'currently_airing' && airedEpisodes.length) {
                  const latestEpisode = Math.max(...airedEpisodes.map(item => item?.episode?.aired ?? 0))
                  if (media?.my_list_status?.num_episodes_watched === latestEpisode) ids.push(media?.id)
                }
              })
              mediaList = mediaList.filter(media => !ids.includes(media?.media?.id || media?.node?.id))
              return Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
            })
          })
        })
        return SectionsManager.wrapResponse(res, perPage)
      }
    }, { userList: true, continueWatching: true, disableHide: true, status_not }),
    createSection({ title: 'Watching List', sort: 'UPDATED_TIME_DESC', format: [], ofList: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const mediaList = Helper.isAniAuth()
            ? (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'CURRENT')?.entries
            : (res.data.MediaList || []).filter(({ node }) => node.my_list_status.status === Helper.statusMap('CURRENT') && !node.my_list_status.is_rewatching)
          if (!mediaList) return {}
          return Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
        })
        return SectionsManager.wrapResponse(res, perPage)
      }
    }, { userList: true, disableHide: true, status_not }),
    createSection({ title: 'Rewatching List', sort: 'UPDATED_TIME_DESC', format: [], ofList: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const mediaList = Helper.isAniAuth()
            ? (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'REPEATING')?.entries
            : (res.data.MediaList || []).filter(({ node }) => node.my_list_status.is_rewatching === true)
          if (!mediaList) return {}
          return Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
        })
        return SectionsManager.wrapResponse(res, perPage)
      }
    }, { userList: true, disableHide: true, status_not }),
    createSection({ title: 'Completed List', sort: 'UPDATED_TIME_DESC', format: [], ofList: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const mediaList = Helper.isAniAuth()
            ? (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'COMPLETED')?.entries
            : (res.data.MediaList || []).filter(({ node }) => node.my_list_status.status === Helper.statusMap('COMPLETED'))
          if (!mediaList) return {}
          return Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
        })
        return SectionsManager.wrapResponse(res, perPage)
      }
    }, { userList: true, completedList: true, disableHide: true, status_not }),
    createSection({ title: 'Planning List', sort: 'POPULARITY_DESC', format: [], ofList: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const rawList = Helper.isAniAuth()
            ? (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'PLANNING')?.entries
            : (res.data.MediaList || []).filter(({ node }) => node.my_list_status.status === Helper.statusMap('PLANNING'))
          if (!rawList) return {}
          const mediaList = variables.homeRow ? shuffleForSection('Planning List', rawList) : rawList
          const paginated = Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
          return variables.homeRow ? shufflePageResponse(paginated, 'Planning List') : paginated
        })
        return SectionsManager.wrapResponse(res, perPage)
      }
    }, { userList: true, planningList: true, disableHide: true, status_not }),
    createSection({ title: 'Paused List', sort: 'UPDATED_TIME_DESC', format: [], ofList: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const mediaList = Helper.isAniAuth()
            ? (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'PAUSED')?.entries
            : (res.data.MediaList || []).filter(({ node }) => node.my_list_status.status === Helper.statusMap('PAUSED'))
          if (!mediaList) return {}
          return Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
        })
        return SectionsManager.wrapResponse(res, perPage)
      }
    }, { userList: true, disableHide: true, status_not }),
    createSection({ title: 'Dropped List', sort: 'UPDATED_TIME_DESC', format: [], ofList: true,
      load: (page = 1, perPage = 50, variables = {}) => {
        const res = Helper.userLists(variables).then(res => {
          if (!res?.data && res?.errors) throw res.errors[0]
          const mediaList = Helper.isAniAuth()
            ? (res.data.MediaListCollection?.lists || []).find(({ status }) => status === 'DROPPED')?.entries
            : (res.data.MediaList || []).filter(({ node }) => node.my_list_status.status === Helper.statusMap('DROPPED'))
          if (!mediaList) return {}
          return Helper.getPaginatedMediaList(page, perPage, variables, mediaList)
        })
        return SectionsManager.wrapResponse(res, perPage)
      }
    }, { userList: true, droppedList: true, disableHide: true, status_not }),
    // common, non-user specific sections
    createSection({ title: 'Popular This Season', sort: 'POPULARITY_DESC', format }, { season: currentSeason, year: currentYear, hideMyAnime: settings.value.hideMyAnime, hideStatus, status_not }, true),
    createSection({ title: 'Upcoming Next Season', sort: 'POPULARITY_DESC', format }, { season: seasons[(seasons.indexOf(currentSeason) + 1) % seasons.length], year: (currentYear + (currentSeason === 'FALL' ? 1 : 0)), hideMyAnime: settings.value.hideMyAnime, hideStatus, status: ['NOT_YET_RELEASED'], status_not: ['CANCELLED'] }),
    createSection({ title: 'Trending Now', sort: 'TRENDING_DESC', format }, { hideMyAnime: settings.value.hideMyAnime, hideStatus, status_not }, true),
    ...settings.value.customSections.map(([, genres, tags], i) => createSection({ title: titles.customSections[i], sort: 'TRENDING_DESC', format }, { ...(genres?.length > 0 ? { genre: genres } : {}), ...(tags?.length > 0 ? { tag: tags } : {}), hideMyAnime: settings.value.hideMyAnime, hideStatus, status_not }))
  ]
}

let mappedSections = {}
export const manager = new SectionsManager()
mapSections()

/** Whether the viewer has a list, and with it the rows of it on Home. Signed out it begins with the first show put on it, and ends with the last. */
export const hasListRows = writable(Helper.hasList())
localList.onChange(() => {
  const hasList = Helper.hasList()
  if (hasList === hasListRows.value) return
  for (const section of [...sections.value, ...manager.sections]) if (section.ofList) section.hide = !hasList
  hasListRows.value = hasList
})

export function remapSections() {
  manager.clear()
  mappedSections = {}
  mapSections()
}

function mapSections() {
  for (const section of sections.value) mappedSections[section.title] = section
  for (const sectionTitle of settings.value.homeSections) manager.add(mappedSections[sectionTitle[0]])
}

const continueWatching = 'Continue Watching'
const resolveData = async (data) => Promise.all(
  data.map(async item => {
    const resolved = item.data && typeof item.data.then === 'function' ? await item.data : item.data
    const media = resolved?.media || resolved
    return { ...item, data: (media ? { id: media.id, idMal: media.idMal, title: media.title, bannerImage: media.bannerImage, isAdult: media.isAdult, duration: media.duration, episodes: media.episodes, format: media.format } : resolved) }
  })
)
if (Helper.keepsList()) {
  refreshSections(Helper.getClient().userLists, ['Dubbed Releases', 'Subbed Releases', 'Hentai Releases'], true)
  refreshSections(Helper.getClient().userLists, [continueWatching, 'Sequels You Missed', 'Stories You Missed', 'Planning List', 'Completed List', 'Paused List', 'Dropped List', 'Watching List', 'Rewatching List'])
}
if (Helper.isMalAuth()) refreshSections(animeSchedule.subAiredLists, continueWatching) // When authorized with Anilist, this is already automatically handled.
refreshSections(animeSchedule.dubAiredLists, continueWatching)
function refreshSections(list, sections, schedule = false) {
  uniqueStore(list).subscribe(async (_value) => {
    const value = await Promise.resolve(_value).catch(() => null) // one that failed to load changes no row
    if (!value) return
    for (const section of manager.sections) {
      // remove preview value, to force UI to re-request data, which updates it once in viewport
      // A row not loaded yet (never on screen) is left alone: it loads fresh when it scrolls into view.
      if (sections.includes(section.title) && !section.hide && (!schedule || section.isSchedule) && section.preview.value) {
        const loaded = section.load(1, 50, { ...section.variables, homeRow: true })
        if (section.preview.value) await showIfChanged(section, loaded)
      }
    }
  })
}

/**
 * Gives a row its cards loaded anew when they are not the ones it shows. A load that failed changes nothing, and a row that shows a
 * failure takes them: either one ended the whole round, and the rows after it kept their old cards.
 */
async function showIfChanged(section, loaded) {
  const fresh = await resolveData(loaded).catch(() => null)
  if (fresh && !equal(fresh, await resolveData(section.preview.value).catch(() => null))) section.preview.value = loaded
}

// Back online: rows loaded while the app was offline (or thought it was) hold nothing or older picks, and they stayed that way until
// the app was restarted (2026-11-10). Each row already loaded is loaded again; one not loaded yet loads when it scrolls into view.
let wasOffline = /offline/i.test(status.value)
status.subscribe((value) => {
  const offline = /offline/i.test(value)
  if (wasOffline && !offline) {
    for (const section of manager.sections) {
      try {
        if (!section.hide && section.preview.value) section.preview.value = section.load(1, 50, { ...section.variables, homeRow: true })
      } catch (error) {
        debug(`Failed to reload ${section.title} after coming back online:`, error)
      }
    }
  }
  wasOffline = offline
})

// Every 6 hours, reshuffle the discovery carousels (`Sequels You Missed`, `Planning List`) if already loaded.
let lastRotation = carouselRotation.value
carouselRotation.subscribe((tick) => {
  if (tick === lastRotation) return
  lastRotation = tick
  for (const section of manager.sections) {
    if (SHUFFLED_HOME_SECTIONS.has(section.title) && !section.hide && section.preview.value) {
      section.preview.value = section.load(1, 50, { ...section.variables, homeRow: true })
    }
  }
})

// update AniSchedule 'Releases' feeds when a change is detected for the specified feed(s).
export function updateSections(updateFeeds, manifest) {
  for (const section of manager.sections) {
    try {
      if (section.isSchedule && updateFeeds.includes(section.title)) {
        animeSchedule.feedChanged(section.title.includes('Subbed') ? 'Sub' : section.title.includes('Dubbed') ? 'Dub' : 'Hentai', false, true, manifest).then((changed) => {
          if (changed && section.preview.value) section.preview.value = section.load(1, 50, { ...section.variables, homeRow: true })
        }).catch((error) => debug(`Failed to update ${section.title} feed, this is likely a temporary connection issue:`, error))
      }
    } catch (error) {
      debug(`Failed to update ${section.title} feed, this is likely a temporary connection issue:`, error)
    }
  }
}

// force update RSS feed when the user adjusts a series in the FileManager.
export async function updateRSS() {
  for (const section of manager.sections) {
    if (section.isRSS && !section.isSchedule && section.preview.value) {
      const url = section.url
      if (url?.trim()) {
        const loaded = RSSManager.getMediaForRSS(1, section.preview.value.length || 12, url, false, true, null, { homeRow: true })
        await showIfChanged(section, loaded)
      }
    }
  }
}
window.addEventListener('fileEdit', () => { updateRSS().catch((error) => debug('RSS update after a file edit failed', error)) })
