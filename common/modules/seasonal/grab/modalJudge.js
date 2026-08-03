/**
 * The torrent modal's judging step: turn a raw candidate pool into the ranked rows the
 * user sees.
 *
 * Its own module so a probe can compare it against AutoGrab without importing the search
 * driver, which reaches `@/modules/anime/anime.js` and from there the whole renderer.
 * Every reimplementation of a search step in this repo has drifted from the app at least
 * once, and a comparison built on a lookalike answers a question nobody asked.
 */
import { parseReleaseTitle, applyIndexerMetadata } from '@/modules/anime/anitomyParse.js'
import { acceptCandidate, rankingSettings, rankingTarget } from './filters.js'
import { preferenceRank, compareReleaseCandidates, toRankCandidate, markSupersededVersions, sizeToBytes } from './rankCandidates.js'
import { sortEngineFromSettings, computeRankScore } from './sortEngine.js'
import { parseEpisodeField } from './episodeField.js'
import { normalizeTorrentId } from './torrentId.js'
import { resolveReleaseToTarget } from './resolve.js'
import { nyaaLog } from './searchLog.js'

const LOG_REJECT_SAMPLES = 12



/**
 * Judge, rank and shape a candidate pool the way the torrent modal does.
 *
 * Exported so a probe can measure the modal against AutoGrab without owning a second
 * copy of these rules. Every reimplementation of a search step in this repo has drifted
 * from the app at least once, and a comparison built on a lookalike answers a question
 * nobody asked.
 *
 * The modal deliberately differs from `pickAcceptableRelease` here: it lists everything
 * that resolves to the episode (untrusted included, NZBs included whether or not Usenet
 * is configured) because the user is choosing, whereas AutoGrab must commit to one row
 * unattended and so applies the real trust setting, the seen/claimed ledger and the
 * delivery preference.
 *
 * @param {import('./types.js').NyaaItem[]} sourceItems
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ usenetOn?: boolean, lastPlayedGroup?: string, preferredGroup?: string, logContext?: { mediaId?: number, episode?: number } }} [opts]
 * @returns {Promise<import('../../../../extensions').TorrentResult[]>}
 */
export async function judgeModalResults (sourceItems, target, settings, opts = {}) {
  const usenetOn = !!opts.usenetOn
  const { mediaId, episode } = opts.logContext || {}
  // Modal: list all episode matches — rank trusted/groups/resolution, don't hard-drop untrusted.
  // Same relaxation the picker applies; it was called `hardSettings` here and `softSettings`
  // there while zeroing exactly the same two fields, which made the pair read as opposites.
  const acceptSettings = { ...rankingSettings(settings), allowUntrustedDownloads: true }
  const acceptTarget = rankingTarget(target)

  /** @type {Array<{ item: import('./types.js').NyaaItem, parsed: any, rank: number, quality: number }>} */
  const accepted = []
  /** @type {Record<string, number>} */
  const skipCounts = { parse: 0, no_match: 0, wrong_episode: 0, remake: 0, other: 0 }
  /** @type {Array<{ title: string, reason: string, parsedEp?: any, animeTitle?: string, group?: string }>} */
  const rejectSamples = []

  /**
   * @param {string} reason
   * @param {import('./types.js').NyaaItem} item
   * @param {any} [parsed]
   */
  const noteReject = (reason, item, parsed) => {
    const key = reason in skipCounts ? reason : 'other'
    skipCounts[key] = (skipCounts[key] || 0) + 1
    if (rejectSamples.length < LOG_REJECT_SAMPLES) {
      rejectSamples.push({
        title: item.title,
        reason,
        parsedEp: parsed?.episodeNumber,
        animeTitle: parsed?.animeTitle,
        group: parsed?.releaseGroup
      })
    }
  }

  const judged = await Promise.all(sourceItems.map(async (item) => {
    let parsed
    try {
      parsed = applyIndexerMetadata(await parseReleaseTitle(item.title), item)
      if (parsed && !parsed.raw) parsed = { ...parsed, raw: { file_name: item.title } }
      else if (parsed?.raw && !parsed.raw.file_name) parsed.raw.file_name = item.title
    } catch {
      return { item, reject: 'parse' }
    }

    const resolved = await resolveReleaseToTarget(parsed, target, {
      seadex: !!(item.seadex || item.seadexBest || item.host === 'seadex'),
      host: item.host,
      episodeAddressed: item.episodeAddressed
    })
    if (!resolved.ok) {
      return { item, parsed, reject: resolved.reason || 'no_match' }
    }

    const parsedForFilter = { ...parsed, episodeNumber: resolved.episode }
    const verdict = acceptCandidate(item, parsedForFilter, acceptTarget, acceptSettings, { episodeResolved: true })
    if (!verdict.ok) {
      return { item, parsed: parsedForFilter, reject: verdict.reason || 'other' }
    }

    // Same factory AutoGrab builds through, so both hand the comparator identical objects.
    const engine = sortEngineFromSettings(settings)
    const candidate = toRankCandidate(item, parsedForFilter, {
      preferredResolution: target.resolution || settings.resolution,
      preferredCodecs: engine.preferredCodecs,
      preferenceRank: preferenceRank(parsedForFilter, target, settings, item)
    })
    /**
     * Decided here, where the *original* parse is still in scope.
     *
     * `parsedForFilter.episodeNumber` has been rewritten to the target's episode, which
     * flattens a range: "01-12" becomes "4" and every pack then reads as a single episode.
     * `episodeSpanRank` works off the candidate, so it sees only the flattened value and
     * cannot tell. The indexer's own flag wins where it exists; otherwise infer from the
     * untouched parse.
     */
    candidate.isBatchRow = item.isBatch != null
      ? !!item.isBatch
      : parseEpisodeField(parsed.episodeNumber).single == null
    return candidate
  }))

  for (const row of judged) {
    if (row.reject) {
      noteReject(row.reject, row.item, row.parsed)
      continue
    }
    accepted.push(row)
  }

  // Same pool-level pass AutoGrab runs, so both agree on which rows are obsolete.
  markSupersededVersions(accepted)

  const trustedFirst = settings.trustedFirst !== false
  const engine = sortEngineFromSettings(settings)
  // The group affinity has to be applied here too, not only in the component that
  // re-sorts afterwards: `bestPref` below crowns the "Best Release" badge, and a badge
  // chosen by different rules than the list lands on a row that is not at the top.
  const rankOpts = { trustedFirst, sortEngine: engine, settings, target, lastPlayedGroup: opts.lastPlayedGroup, preferredGroup: opts.preferredGroup }

  /**
   * "Best Release" badge = the Sort Engine's winner *among the releases that are not
   * already curated*.
   *
   * Curated rows carry their own "Curated Best" / "Curated Alt" badge and lead the list on
   * their own merit, so crowning one says nothing new — the useful answer sits one step
   * down: "and if you don't want the curated pick, which is best?". That is also the row
   * AutoGrab takes.
   *
   * Decided here rather than only in the component, because the component re-crowns solely
   * on its score-ordered modes. Under "Smallest" / "Newest" / "Oldest" / "Batch" it leaves
   * this value untouched, so a curated row crowned here would reach the card still marked
   * `best` and render both badges at once.
   */
  const ranked = [...accepted].sort((a, b) => compareReleaseCandidates(a, b, rankOpts))
  const bestPref = ranked.find((r) => !r.seadex && !(r.item?.seadexBest || r.item?.host === 'seadex')) || null

  // Display order matches AutoGrab pick (seed health included when Sort Engine weighs it)
  accepted.sort((a, b) => compareReleaseCandidates(a, b, rankOpts))

  nyaaLog('filter', {
    mediaId,
    episode,
    accepted: accepted.length,
    total: sourceItems.length,
    skipCounts,
    rejectSamples,
    acceptedSample: accepted.slice(0, 5).map(({ item, parsed, preferenceRank: rank, qualityScore, totalScore }) => ({
      title: item.title,
      ep: parsed.episodeNumber,
      group: parsed.releaseGroup,
      rank,
      qualityScore,
      totalScore,
      trusted: !!item.trusted,
      seeders: item.seeders
    }))
  })

  if (!accepted.length) {
    nyaaLog('empty', {
      reason: 'all_filtered',
      mediaId,
      episode,
      skipCounts,
      hint: 'Check rejectSamples: no_match = title mismatch, wrong_episode = ep/S# mapping, remake = remake blocked'
    })
  }

  return accepted.map((row) => {
    const { item, preferenceRank: rank, qualityScore, totalScore } = row
    // The number the list was actually ordered by. Recomputing it downstream from the
    // mapped row gives a different answer, because the mapped row is a different shape
    // (no `parseObject`, no superseded flag) — which is exactly the class of bug that let
    // AutoGrab and the modal disagree in the first place.
    const rankScore = computeRankScore(row, rankOpts)
    return {
      title: item.title,
      link: item.kind === 'nzb' ? (item.nzbUrl || item.link || '') : normalizeTorrentId(item),
      seeders: item.seeders == null ? null : (Number(item.seeders) || 0),
      leechers: 0,
      downloads: 0,
      hash: item.infoHash || '',
      size: sizeToBytes(item.size),
      date: item.pubDate ? new Date(item.pubDate) : new Date(),
      accuracy: rank <= 5 ? 'high' : 'medium',
      type: bestPref && item.infoHash && bestPref.item.infoHash === item.infoHash ? 'best' : 'alt',
      trusted: !!item.trusted,
      remake: !!item.remake,
      /**
       * Does this release span more than the wanted episode?
       *
       * The indexer's own flag wins: AnimeTosho publishes `is_batch` and knows what is in
       * the torrent, where `episodeSpanRank` only infers it from the absence of an episode
       * number in the filename. That inference is why `[BDMV] … [BD-BOX]` read as a single
       * episode — it has no episode token to find.
       *
       * A separate field rather than `type: 'batch'`. `type` is the badge channel, and
       * folding "is a pack" into it would make packs ineligible for "Best Release" — two
       * thirds of all rows measured. The comparator deliberately ranks packs equally,
       * because only the wanted episode's files are ever downloaded out of one.
       */
      batch: !!row.isBatchRow,
      qualityScore,
      totalScore,
      preferenceRank: rank,
      rankScore,
      superseded: !!row.superseded,
      _breakdown: row._breakdown,
      _axis: row._axis,
      _codec: row._codec,
      _audio: row._audio,
      kind: item.kind === 'nzb' ? 'nzb' : 'torrent',
      nzbUrl: item.nzbUrl || (item.kind === 'nzb' ? item.link : undefined),
      /** True when this is an NZB hit but Usenet download client is not configured */
      usenetUnconfigured: item.kind === 'nzb' && !usenetOn,
      seadex: !!item.seadex,
      seadexBest: !!item.seadexBest,
      host: item.host,
      // Carried through from `tagForeignReleases`. Dropping it here meant a non-English
      // release reached the modal indistinguishable from an English one and sat in the
      // main list — a Russian dub of Mushoku Tensei ranked second on the default preset.
      fallbackLanguage: !!item.fallbackLanguage,
      languageLabel: item.languageLabel,
      // Enables the mirrors control. Survives `mergeByHash`, so a Nyaa row that AnimeTosho
      // also indexed picks this up from the AnimeTosho copy of the same infoHash.
      toshoUrl: item.toshoUrl
    }

  }).filter((r) => r.link || r.hash || r.nzbUrl)
}
