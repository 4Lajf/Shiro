/**
 * The home screen's "New on Shiro" row: the index server's feed of releases its Shiro judgement matched to a new episode
 * (`latest.json`, read by releaseIndexEvents.js). An extra beside the user's own RSS rows (rss.js, upstream's), which are the home
 * feed again (owner 2026-11-05: "Yes, bring RSS back"). sections.js adds it with one line (`releaseFeedSection`).
 *
 * One card per (show, episode), newest upload first. A card carries no release of its own: a click opens that episode's release
 * search like any other episode card (EpisodeCard `playActive` without a link), where the user picks.
 */
import { writable } from 'simple-store-svelte'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { getEpisodeMetadataForMedia } from '@/modules/anime/anime.js'
import { shouldHideChineseAnime } from '@/modules/anime/chineseFilter.js'
import { settings } from '@/modules/settings.js'
import { feedEpisodes } from '@/modules/seasonal/grab/releaseIndexEvents.js'
import { fileEpisode, learnEpisodeZero } from '@/modules/anime/nextEpisode.js'
import { releaseIndexEventStore } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { currentLeads, refreshReleaseFeedShown } from '@/modules/releaseFeedShown.js'
import ReleaseFeedSection from '@/routes/home/components/ReleaseFeedSection.svelte'
import Debug from 'debug'
const debug = Debug('ui:release-feed')

/** Not "New Releases": that is the name a user's RSS feed gets by default (Settings → Interface → RSS Feeds → Add Feed). */
export const RELEASE_FEED_TITLE = 'New on Shiro'

/** A version of the feed: changes whenever a new episode arrives (the section's refresh compares it). */
export function releaseFeedVersion () {
  const episodes = feedEpisodes(currentLeads())
  // The numbers of the row's cards: one drawn before its show was known to have an episode 0 is drawn again.
  return episodes.length ? `${episodes.length}:${+episodes[0].date}:${episodes.slice(0, 12).map((e) => `${e.anilistId}:${e.episode}`)}` : ''
}

/**
 * One page of the feed as home-section items (`{ type: 'episode', data: Promise<card data> }`), like the other episode feeds.
 * @param {number} page @param {number} perPage
 */
export function getReleaseFeed (page, perPage, { homeRow = false } = {}) {
  const episodes = feedEpisodes(currentLeads())
  const slice = episodes.slice((page - 1) * perPage, page * perPage)
  const medias = slice.length
    ? anilistClient.searchAllIDS({ id: [...new Set(slice.map((e) => e.anilistId))] }).catch((error) => { debug('media lookup failed', error); return null })
    : Promise.resolve(null)
  const numbered = medias.then((found) => learnEpisodeZero(found?.data?.Page?.media || []))
  const cards = slice.map((item) => ({
    type: 'episode',
    data: (async () => {
      const found = await medias
      const media = found?.data?.Page?.media?.find((m) => m?.id === item.anilistId)
      if (!media || (homeRow && shouldHideChineseAnime(media, settings.value.chineseAnime))) return null
      await numbered
      const episode = fileEpisode(item.served, item.anilistId)
      let episodeData
      try {
        episodeData = (await getEpisodeMetadataForMedia(media))?.[episode]
      } catch (error) {
        debug('episode metadata failed', error)
      }
      const group = /^\s*\[([^\]]+)\]/.exec(item.name)?.[1]
      return { media, episode, date: item.date, episodeData,
        parseObject: { anime_title: item.name, file_name: item.name, ...(group ? { release_group: group } : {}) } }
    })()
  }))
  cards.more = Promise.resolve(episodes.length > page * perPage) // sections.js `hasMore`
  cards.answer = medias.then((found) => slice.length && !found?.data?.Page?.media?.length ? 'failed' : 'real') // sections.js `answerOf`
  return cards
}

/**
 * The home section (sections.js `createSections`). The feed fills from the index's latest.json (read every few minutes); the row is
 * redrawn only when a new episode arrived. Home draws it through ReleaseFeedSection.svelte, which hides it while the Shiro source is
 * off or the feed is empty (releaseFeedShown.js).
 * `stop`: sections.js makes the rows anew when the viewer's own change, and this one lets go of the settings and its timer.
 */
export function releaseFeedSection () {
  const section = {
    title: RELEASE_FEED_TITLE,
    sort: 'N/A',
    format: ['N/A'],
    load: (page = 1, perPage = 12, variables = {}) => getReleaseFeed(page, perPage, { homeRow: !!variables?.homeRow }),
    preview: writable(getReleaseFeed(1, 12, { homeRow: true })),
    variables: { disableSearch: true },
    isRSS: true,
    component: ReleaseFeedSection
  }
  refreshReleaseFeedShown()
  let version = releaseFeedVersion()
  section.interval = null
  const syncPollTimer = () => {
    refreshReleaseFeedShown()
    const connected = !!releaseIndexEventStore()
    if (!connected) {
      if (section.interval) { clearInterval(section.interval); section.interval = null }
      return
    }
    if (!section.interval) {
      section.interval = setInterval(() => {
        if (!releaseIndexEventStore()) {
          clearInterval(section.interval)
          section.interval = null
          refreshReleaseFeedShown()
          return
        }
        refreshReleaseFeedShown()
        const next = releaseFeedVersion()
        if (next === version) return
        version = next
        section.preview.value = getReleaseFeed(1, 12, { homeRow: true })
      }, 30000)
      section.interval?.unref?.()
    }
  }
  const unsubscribe = settings.subscribe(syncPollTimer)
  section.stop = () => {
    unsubscribe()
    clearInterval(section.interval)
    section.interval = null
  }
  return section
}
