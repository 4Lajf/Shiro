/**
 * Library module barrel: folder scanning (`scan.js`), disk map persistence (`diskMap.js`),
 * user-list flattening (`lists.js`), card math (`aggregate.js`/`episodeMath.js`), and the
 * torrent <-> media/episode lookup used to enrich cards with in-flight/seeding torrents.
 *
 * Depends on browser-only modules (cache/torrent stores/animehash), so — like `scan.js` — this
 * is verified by code review rather than a plain-Node selftest.
 */
import { getHash } from '@/modules/anime/animehash.js'
import { cache } from '@/modules/cache.js'
import { filesForMedia } from './diskMap.js'
import Debug from 'debug'
const debug = Debug('ui:library:index')

// Only used when the media's episode count isn't already cached locally (e.g. never opened this
// session) — falls back to probing a generous range so newly-added shows still surface torrents.
const DEFAULT_PROBE_EPISODES = 24
// Upper bound on how many episodes a single lookup will probe, so a long-running/uncached show
// can't turn this into an unbounded loop.
const MAX_PROBE_EPISODES = 50

/**
 * Episode numbers worth asking `getHash` about for this media: every episode already known to
 * be on disk, plus a 1..N range derived from the cached media's episode count (or a sane default
 * when that isn't cached).
 *
 * @param {number} mediaId
 * @returns {Set<number>}
 */
function candidateEpisodes (mediaId) {
  const media = cache.getMedia(mediaId)
  const maxEp = Number(media?.nextAiringEpisode?.episode ? media.nextAiringEpisode.episode - 1 : media?.episodes) || 0
  const upper = Math.min(maxEp || DEFAULT_PROBE_EPISODES, MAX_PROBE_EPISODES)

  const episodes = new Set()
  for (let episode = 1; episode <= upper; episode++) episodes.add(episode)
  for (const file of filesForMedia(mediaId)) {
    if (Number.isFinite(file.episode) && file.episode > 0) episodes.add(file.episode)
  }
  return episodes
}

/**
 * Collects the episodes and torrent hashes currently relevant to a media, for building a
 * library card's `torrentEpisodes`/`torrentHashes` (see `aggregate.js#buildLibraryCard`).
 *
 * Delegates entirely to `getHash` from `animehash.js`, which already cross-references the live
 * torrent client state (`loadedTorrent`, `stagingTorrents`, `seedingTorrents`, `completedTorrents`)
 * internally — so a hash is only returned here if it both (a) was previously resolved to this
 * media/episode and (b) currently exists in one of those stores. `batchGuess: true` also picks up
 * whole-release/batch torrents that have no single episode number.
 *
 * @param {number} mediaId
 * @returns {{ episodes: number[], hashes: string[] }}
 */
export function torrentInfoForMedia (mediaId) {
  if (!mediaId) return { episodes: [], hashes: [] }

  const episodeSet = new Set()
  const hashSet = new Set()

  for (const episode of candidateEpisodes(mediaId)) {
    const hashes = getHash(mediaId, { episode, client: true, batchGuess: true }, false, false, true) || []
    if (hashes.length) {
      episodeSet.add(episode)
      for (const hash of hashes) hashSet.add(hash)
    }
  }

  // No-episode pass: catches batch torrents recorded without a specific episode.
  const batchHashes = getHash(mediaId, { client: true, batchGuess: true }, false, false, true) || []
  for (const hash of batchHashes) hashSet.add(hash)

  debug(`Found ${hashSet.size} torrent hash(es) across ${episodeSet.size} episode(s) for media ${mediaId}`)
  return { episodes: [...episodeSet].sort((a, b) => a - b), hashes: [...hashSet] }
}

export { getLibraryRoots, scanLibraryFolders } from './scan.js'
export { loadLibraryLists, flattenUserLists, STATUSES } from './lists.js'
export {
  libraryDiskMap,
  loadDiskMap,
  persistDiskMap,
  upsertDiskEntries,
  removeDiskPaths,
  filesForMedia,
  verifyDiskMap
} from './diskMap.js'
export { buildLibraryCard, mediaSortTitle } from './aggregate.js'
export { resolveAiredCount, resolveTotalCount, uniqueEpisodeCount, barWidths } from './episodeMath.js'
