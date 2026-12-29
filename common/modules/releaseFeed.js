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
  return episodes.length ? `${episodes.length}:${episodes[0].anilistId}:${episodes[0].episode}:${+episodes[0].date}` : ''
}

/**
 * One page of the feed as home-section items (`{ type: 'episode', data: Promise<card data> }`), like the other episode feeds.
 * @param {number} page @param {number} perPage @param {(more: boolean) => void} [setHasNext]
 */
export function getReleaseFeed (page, perPage, setHasNext = () => {}, { homeRow = false } = {}) {
  const episodes = feedEpisodes(currentLeads())
  const slice = episodes.slice((page - 1) * perPage, page * perPage)
  setHasNext(episodes.length > page * perPage)
  const medias = slice.length
    ? anilistClient.searchAllIDS({ id: [...new Set(slice.map((e) => e.anilistId))] }).catch((error) => { debug('media lookup failed', error); return null })
    : Promise.resolve(null)
  return slice.map((item) => ({
    type: 'episode',
    data: (async () => {
      const found = await medias
      const media = found?.data?.Page?.media?.find((m) => m?.id === item.anilistId)
      if (!media || (homeRow && shouldHideChineseAnime(media, settings.value.chineseAnime))) return null
      let episodeData
      try {
        episodeData = (await getEpisodeMetadataForMedia(media))?.[item.episode]
      } catch (error) {
        debug('episode metadata failed', error)
      }
      const group = /^\s*\[([^\]]+)\]/.exec(item.name)?.[1]
      return { media, episode: item.episode, date: item.date, episodeData,
        parseObject: { anime_title: item.name, file_name: item.name, ...(group ? { release_group: group } : {}) } }
    })()
  }))
}

/**
 * The home section (sections.js `createSections`). The feed fills from the index's latest.json (read every few minutes); the row is
 * redrawn only when a new episode arrived. Home draws it through ReleaseFeedSection.svelte, which hides it while the Shiro source is
 * off or the feed is empty (releaseFeedShown.js).
 * @param {import('simple-store-svelte').Writable<boolean>} hasNextPage sections.js's paging flag
 */
export function releaseFeedSection (hasNextPage) {
  const section = {
    title: RELEASE_FEED_TITLE,
    sort: 'N/A',
    format: ['N/A'],
    load: (page = 1, perPage = 12, variables = {}) => getReleaseFeed(page, perPage, (more) => { hasNextPage.value = more }, { homeRow: !!variables?.homeRow }),
    preview: writable(getReleaseFeed(1, 12, undefined, { homeRow: true })),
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
        section.preview.value = getReleaseFeed(1, 12, undefined, { homeRow: true })
      }, 30000)
      section.interval?.unref?.()
    }
  }
  settings.subscribe(syncPollTimer)
  return section
}
