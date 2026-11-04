/**
 * The home feed's "New Releases": the index server's feed of releases its Shiru judgement matched to a new episode (`latest.json`,
 * read by releaseIndexEvents.js), in place of the user's own RSS feeds (owner 2026-11-03: "Take from the server API - remove").
 *
 * One card per (show, episode), newest upload first. A card carries no release of its own: a click opens that episode's release
 * search like any other episode card (EpisodeCard `playActive` without a link), where the user picks.
 */
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { getEpisodeMetadataForMedia } from '@/modules/anime/anime.js'
import { releaseIndexEventStore } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { feedEpisodes } from '@/modules/seasonal/grab/releaseIndexEvents.js'
import Debug from 'debug'
const debug = Debug('ui:release-feed')

export const RELEASE_FEED_TITLE = 'New Releases'

/** The leads the index's events brought so far, or none when nothing is connected. */
const currentLeads = () => releaseIndexEventStore()?.recent?.() || []

/** A version of the feed: changes whenever a new episode arrives (the section's refresh compares it). */
export function releaseFeedVersion () {
  const episodes = feedEpisodes(currentLeads())
  return episodes.length ? `${episodes.length}:${episodes[0].anilistId}:${episodes[0].episode}:${+episodes[0].date}` : ''
}

/**
 * One page of the feed as home-section items (`{ type: 'episode', data: Promise<card data> }`), like the other episode feeds.
 * @param {number} page @param {number} perPage @param {(more: boolean) => void} [setHasNext]
 */
export function getReleaseFeed (page, perPage, setHasNext = () => {}) {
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
      if (!media) return null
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
