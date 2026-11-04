/**
 * The torrent modal's built-in Shiru source for one episode (`shiruSource.js`): the release index's rows, or its small fallback's,
 * judged as AutoGrab judges them. The modal (`searchShiruTorrentResults`, torrentSearch.js) and the web search (`web/`) both list
 * an episode through this function; they differ only in the target's readers (`buildModalTargetWith`: ani.zip, the user's list,
 * the display title), which each passes its own.
 */
import { SEASONAL } from '@/modules/bridge.js'
import { shiruSourceItems } from '@/modules/extensions/shiruSource.js'
import { buildModalTargetWith } from './modalTarget.js'
import { addCatalogAliases } from './catalogAliases.js'
import { judgeModalResults } from './modalJudge.js'
import { releaseIndexNameOnlyAnswers, releaseIndexStaleAnswers } from './possiblyInaccurate.js'
import { releaseIndexPrivateAnswers } from './privateReleases.js'
import { nyaaLog } from './searchLog.js'
import { lastGroupFor, lastLineFor } from './groupAffinity.js'
import { tagForeignReleases } from './candidatePool.js'

/**
 * @param {import('../../../../extensions').TorrentQuery} options
 * @param {Parameters<typeof buildModalTargetWith>[3]} readers
 * @returns {Promise<import('../../../../extensions').TorrentResult[]>}
 */
export async function searchModalWith (options, readers) {
  const media = options?.media
  const episode = Number(options?.episode)
  if (!media?.id || !Number.isFinite(episode) || episode < 1) {
    nyaaLog('abort', { reason: 'bad_input', mediaId: media?.id, episode: options?.episode })
    return []
  }

  const { target, settings, perShow } = await buildModalTargetWith(media, episode, options, readers)
  // Other catalogs' names that name this work and no other (`addCatalogAliases`): matched, never searched.
  addCatalogAliases(target)
  // What AutoGrab's last walk for this episode refused only for lack of proof: shown in the
  // "Possibly inaccurate" section, never ranked. A bridge without the call has no record.
  const unproven = await Promise.resolve(SEASONAL.possiblyInaccurate?.({ anilistId: media.id, episode })).catch(() => []) || []
  const buildResults = (/** @type {import('./types.js').NyaaItem[]} */ sourceItems) => judgeModalResults(sourceItems, target, settings, {
    usenetOn: !!settings.usenet?.enabled,
    // The two group signals kept apart: what the user last actually took ranks above
    // SeaDex, what they pinned ranks below it.
    lastPlayedGroup: lastGroupFor(media.id)?.group || '',
    // And the line it was taken in, so the list's order inside that group is AutoGrab's (`releaseLine.js`).
    lastPlayedLine: lastLineFor(media.id),
    preferredGroup: perShow.preferredGroup || '',
    logContext: { mediaId: media.id, episode },
    unproven
  })

  const own = await shiruSourceItems(target)
  nyaaLog('shiru', {
    mediaId: media.id,
    episode,
    via: own.via,
    indexStatus: own.indexStatus,
    rows: own.items.length,
    failures: own.failures
  })
  if (!own.items.length) {
    // Nothing listed, but AutoGrab's walk (or the index: by name, a stale listing, a private tracker) may have found something: the
    // "Possibly inaccurate" and private sections stand on those records alone, which is the case they exist for.
    const recorded = unproven.length || releaseIndexNameOnlyAnswers(target).length || releaseIndexStaleAnswers(target).length ||
      releaseIndexPrivateAnswers(target).length
    return recorded ? buildResults([]) : []
  }
  return buildResults(tagForeignReleases(own.items))
}
