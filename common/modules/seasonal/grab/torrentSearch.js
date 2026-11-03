/**
 * The torrent modal's built-in Shiru source (`shiruSource.js`): the release index's rows for the episode, or its small fallback's,
 * judged as AutoGrab judges them. The modal and AutoGrab share the target builder (`buildGrabTarget`) and the identity rules; the
 * modal softens group preference into ranks (lists all groups) and leaves resolution open, filtering client-side by rssQuality.
 *
 * The steps live in `modalTarget.js` and `modalSearch.js`, which the web search (`web/`) runs too; this module gives them the
 * app's readers: its ani.zip client, the user's list and the app's display title.
 */
import { getAniMappings } from '@/modules/anime/anime.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'
import { getSeasonalSettings } from '../settings.js'
import { listLedger } from './workQueue.js'
import { buildModalTargetWith } from './modalTarget.js'
import { searchModalWith } from './modalSearch.js'

/** The target's readers in the app. @param {any} media */
function appReaders (media) {
  return {
    settings: getSeasonalSettings(),
    aniMappings: getAniMappings,
    listLedger,
    displayTitle: anilistClient.title(media)
  }
}

/**
 * The torrent modal's target for one episode of one AniList entry (`buildModalTargetWith`, modalTarget.js), over the app's readers.
 *
 * @param {any} media an AniList media
 * @param {number} episode
 * @param {{ season?: number, absoluteEpisode?: number, resolution?: string }} [options] the extension handler's facts
 */
export async function buildModalTarget (media, episode, options = {}) {
  return buildModalTargetWith(media, episode, options, appReaders(media))
}

/**
 * @param {import('../../../../extensions').TorrentQuery} options
 * @returns {Promise<import('../../../../extensions').TorrentResult[]>}
 */
export async function searchShiruTorrentResults (options) {
  return searchModalWith(options, appReaders(options?.media))
}
