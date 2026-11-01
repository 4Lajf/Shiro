/**
 * The identity service over an offline catalog: for an anime's (AniList id, episode) and a release (title, files, info hash),
 * whether AutoGrab would take that release as that episode, and which file it would deliver.
 *
 * It is the app's own judgement, not a copy: `identifyRelease` (identityService.js: the one identity gate, `judgeRelease`, then the
 * delivery walk's file selection and file verifier) against the grab target AutoGrab's queue builds (`buildGrabTarget`, with the
 * queue's ani.zip keying, season hint, extras parent and alias owners). Only the inputs differ: the AniList entries and ani.zip
 * mappings come from the caller's catalog instead of the network and the user's list, so the release index can precompute
 * Shiru's answer for every release it holds and serve exactly that.
 *
 * Load under the app's module hooks with the network stubbed:
 *   SHIRU_BENCHMARK_NETWORKING_STUB=1 node --import <shiru>/scripts/shiru-node-hooks.mjs --experimental-default-type=module ...
 */
import { identifyRelease, IDENTITY_SERVICE_VERSION } from '../common/modules/seasonal/grab/identityService.js'
import { setReleaseIndexProofSource } from '../common/modules/seasonal/grab/releaseIndexProof.js'
import { setReleaseIndexCandidateSource } from '../common/modules/seasonal/grab/releaseIndexSearch.js'
import { buildGrabTarget } from '../common/modules/seasonal/grab/grabTarget.js'
import { aniListKeyedMappings, extrasParentMedia, resolveSeasonHint } from '../common/modules/seasonal/grab/episodeMapping.js'
import { listAliasOwnershipIndex } from '../common/modules/seasonal/grab/aliasOwnership.js'
import { DEFAULT_SEASONAL } from '../common/modules/seasonal/defaults.js'
import { latestAiredEpisode } from '../common/modules/seasonal/grab/airing.js'

export const IDENTITY_OFFLINE_VERSION = `identity-offline-v2+${IDENTITY_SERVICE_VERSION}`

/**
 * @param {{
 *   entries: any[],
 *   mappingsFor: (anilistId: number) => any,
 *   proofsFor?: (anilistId: number, episode: number) => Array<{ btih: string, file: string, size: number | null }>,
 *   ledger?: 'catalog' | 'self'
 * }} catalog
 *   `entries`: AniList entries as the app reads them (relations included). `mappingsFor`: ani.zip's mapping for an id (null when
 *   ani.zip has none). `proofsFor`: hash proofs of the episode (the index's tiers 1-2), read by the proof rule the benchmark
 *   connects (`releaseIndexProof.js`). `ledger`: whose titles another work owns, as the queue's list ledger: every entry of the
 *   catalog (the default, a list holding the whole catalog) or the entry alone.
 */
export async function createOfflineIdentity ({ entries, mappingsFor, proofsFor = null, ledger = 'catalog' } = {}) {
  // AniList media as the app reads them. A library export (the benchmark's library-all.json) carries the status as
  // `mediaStatus`: without `status` a finished show would read as nothing aired.
  const mediaById = new Map((entries || []).map((entry) => [Number(entry.id), entry.status == null && entry.mediaStatus != null ? { ...entry, status: entry.mediaStatus } : entry]))
  const resolveMedia = (id) => mediaById.get(Number(id)) || null
  const mappingCache = new Map()
  const mappings = (id) => {
    const key = Number(id)
    if (!mappingCache.has(key)) mappingCache.set(key, mappingsFor(key) ?? null)
    return mappingCache.get(key)
  }
  const catalogLedger = ledger === 'catalog' ? listAliasOwnershipIndex(entries || []) : null
  const targets = new Map()

  /** AutoGrab's grab target for the entry's episode, as the queue builds it (cached per entry and episode). */
  function targetFor (media, episode) {
    const key = `${media.id}:${episode}`
    if (targets.has(key)) return targets.get(key)
    const keyed = aniListKeyedMappings(media, mappings(media.id))
    const seasonHint = resolveSeasonHint(media, keyed, episode)
    const parent = !seasonHint ? extrasParentMedia(media) : null
    const target = buildGrabTarget(media, {
      episode,
      mappings: keyed,
      extrasParentMappings: parent?.id ? mappings(parent.id) : null,
      perShow: {},
      settings: DEFAULT_SEASONAL,
      progress: Math.max(0, episode - 1),
      // The episode asked about has aired whatever the schedule says, as the modal reads it.
      latestAired: Math.max(latestAiredEpisode(media), episode),
      resolveMedia,
      seasonHint,
      aliasOwnership: catalogLedger || listAliasOwnershipIndex([media]),
      groupScope: 'autograb'
    })
    if (targets.size > 4000) targets.clear()
    targets.set(key, target)
    return target
  }

  setReleaseIndexCandidateSource(null)
  setReleaseIndexProofSource(proofsFor ? (target) => proofsFor(Number(target?.anilistId), Number(target?.nextEpisode)) || [] : null)
  const deps = {
    async mediaFor (kind, id) { return kind === 'anilist' ? resolveMedia(id) : null },
    async targetFor (media, episode) { return { target: targetFor(media, episode), mappings: mappings(media.id) } }
  }

  return {
    version: IDENTITY_OFFLINE_VERSION,
    /**
     * Shiru's verdict for one release as one episode: `match` (AutoGrab takes it; `evidence.files.selected` is the file it delivers),
     * `refused` (another work, season or episode) or `unproven` (no file list, or the files do not prove the episode).
     * @param {{ anilistId: number, episode: number, title: string, files?: Array<{ path: string, length?: number }>, infoHash?: string, pubDate?: string }} release
     */
    identify (release) {
      return identifyRelease({ idKind: 'anilist', id: release.anilistId, episode: release.episode, title: release.title,
        files: release.files, infoHash: release.infoHash, pubDate: release.pubDate }, deps)
    },
    /** AutoGrab's grab target for a catalog entry's episode (null when the catalog lacks the id). */
    targetFor (anilistId, episode) {
      const media = resolveMedia(anilistId)
      return media ? targetFor(media, Number(episode)) : null
    }
  }
}
