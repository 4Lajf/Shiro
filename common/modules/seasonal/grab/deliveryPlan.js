/**
 * The exact file-selection intent passed from seasonal AutoGrab to the torrent client.
 *
 * Keeping this small transform separate makes the benchmark able to replay the delivery
 * plan without carrying a second, subtly divergent copy of enqueue's episode arithmetic.
 * It says which episode numbers the client is asked to find; the client still resolves
 * those numbers against the torrent's real file list. A provider can additionally name a
 * concrete in-torrent file. That is delivery guidance, not episode proof: the benchmark
 * records it separately and never lets it certify a textually different file.
 */
import { installmentAbsoluteRange } from './episodeMapping.js'
import { releaseEpisodeSpan } from './titleNormalize.js'
import { extrasKindFromTitles, extrasParentTitles } from './baselineOrSearch.js'
import { episodesFromFileName, wantedEpisodeFileIndexes } from '../../anime/episodeFromName.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'

export const SEASONAL_DELIVERY_PLAN_VERSION = 'seasonal-delivery-plan-v3'
const TORRENTIO_FILE_HINT_SOURCE = 'torrentio'

/**
 * Keep only concrete, zero-based torrent-file indexes. In particular, `Number(null) === 0`
 * must never turn a missing provider field into an instruction to download the first file.
 * @param {unknown} values
 * @returns {number[]}
 */
function normalizedFileIndex (value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return null
  const index = Number(value)
  return Number.isInteger(index) && index >= 0 ? index : null
}

function normalizedFilePath (value) {
  if (value == null) return ''
  return String(value)
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.{1,2}\/+/, '')
    .replace(/\/{2,}/g, '/')
    .replace(/^\/+|\/+$/g, '')
    .toLocaleLowerCase()
}

/**
 * A numeric Torrentio `fileIdx` is ambiguous: the public contract calls it an index of a
 * video file, while a torrent manifest also has non-video files. Only a matching inner path
 * tells us which coordinate system was actually used. Keep pathless hints for audit
 * transparency, but never turn one into a file selection.
 *
 * @param {unknown} values
 * @returns {Array<{ index: number, path: string, source: 'torrentio' }>}
 */
export function normalizeFileIndexHints (values) {
  if (!Array.isArray(values)) return []
  const result = []
  const seen = new Set()
  for (const raw of values) {
    if (!raw || typeof raw !== 'object') continue
    const source = String(raw.source || raw.fileIdxSource || '').trim().toLowerCase()
    const index = normalizedFileIndex(raw.index ?? raw.fileIdx)
    if (source !== TORRENTIO_FILE_HINT_SOURCE || index == null) continue
    const path = String(raw.path ?? raw.fileIdxPath ?? '').trim()
    const key = `${source}\u0000${index}\u0000${normalizedFilePath(path)}`
    if (!seen.has(key)) {
      seen.add(key)
      result.push({ index, path, source: TORRENTIO_FILE_HINT_SOURCE })
    }
  }
  return result
}

/**
 * The only current provider whose result contract gives a file index is Torrentio. Keep the
 * source check here so enqueue, the audit harness, and report replay cannot accidentally
 * treat an unrelated numeric field as a trusted delivery instruction. `host` is accepted
 * for ledgers written before `fileIdxSource` was added.
 *
 * @param {any} candidate
 * @returns {Array<{ index: number, path: string, source: 'torrentio' }>}
 */
export function deliveryFileIndexHintsForCandidate (candidate) {
  const source = String(candidate?.fileIdxSource || candidate?.host || '').trim().toLowerCase()
  // Two resolver responses for the same hash but different requested file paths are not a
  // consensus. Picking either would make the later query silently decide the user's file.
  if (source !== TORRENTIO_FILE_HINT_SOURCE || (Array.isArray(candidate?.fileIdxConflict) && candidate.fileIdxConflict.length)) return []
  return normalizeFileIndexHints([{
    index: candidate?.fileIdx,
    path: candidate?.fileIdxPath,
    source
  }])
}

/**
 * An info hash identifies a swarm, never an AniList entry.  A target reference is therefore
 * carried independently through staging so a completed file can only be associated with the
 * exact entry/episode that requested it.  Episode zero remains structurally valid for callers
 * that represent specials that way, although ordinary delivery requests are positive.
 *
 * @param {unknown} value
 * @returns {{ targetMediaId: number, targetEpisode: number } | null}
 */
export function normalizeSeasonalTargetReference (value) {
  const mediaId = Number(value?.targetMediaId ?? value?.mediaId ?? value?.anilistId)
  const episode = Number(value?.targetEpisode ?? value?.episode ?? value?.nextEpisode)
  if (!Number.isInteger(mediaId) || mediaId <= 0 || !Number.isInteger(episode) || episode < 0) return null
  return { targetMediaId: mediaId, targetEpisode: episode }
}

function runtimeProofHash (value) {
  const hash = String(value || '').trim().toLowerCase()
  return /^[a-f0-9]{40,64}$/i.test(hash) ? hash : null
}

function runtimeProofString (value, limit = 500) {
  const text = String(value || '').trim()
  return text ? text.slice(0, limit) : ''
}

function runtimeProofStrings (value, limit = 32) {
  if (!Array.isArray(value)) return []
  const seen = new Set()
  const out = []
  for (const raw of value) {
    const text = runtimeProofString(raw)
    const key = text.toLocaleLowerCase()
    if (!text || seen.has(key)) continue
    seen.add(key)
    out.push(text)
    if (out.length >= limit) break
  }
  return out
}

function runtimeProofNumber (value, min = 0) {
  const number = Number(value)
  return Number.isFinite(number) && number >= min ? number : null
}

function runtimeProofRelatedTitles (value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const raw of value) {
    const id = Number(raw?.id)
    const titles = runtimeProofStrings(raw?.titles, 16)
    const key = `${Number.isInteger(id) && id > 0 ? id : ''}\u0000${titles.map((title) => title.toLocaleLowerCase()).join('\u0001')}`
    if (!titles.length || seen.has(key)) continue
    seen.add(key)
    out.push({ ...(Number.isInteger(id) && id > 0 ? { id } : {}), titles })
    if (out.length >= 32) break
  }
  return out
}

/**
 * Freeze the small evidence surface the runtime file oracle needs.  A target lives in the
 * renderer, while WebTorrent lives in another window and can outlast a search turn; carrying
 * a normalized snapshot prevents a later cache refresh from silently changing the identity
 * that a completed file is credited to.  This is evidence, not a user-visible metadata cache.
 *
 * @param {import('./types.js').GrabTarget | any} target
 * @param {{ title?: string, infoHash?: string, guid?: string } | any} candidate
 * @returns {{ candidate: { title: string, infoHash: string }, target: Record<string, any> } | null}
 */
export function seasonalRuntimeProofForCandidate (target, candidate) {
  const reference = normalizeSeasonalTargetReference(target)
  const title = runtimeProofString(candidate?.title)
  const infoHash = runtimeProofHash(candidate?.infoHash)
  if (!reference || !title || !infoHash) return null

  const snapshot = {
    anilistId: reference.targetMediaId,
    nextEpisode: reference.targetEpisode,
    titles: runtimeProofStrings(target?.titles),
    rawSearchTitles: runtimeProofStrings(target?.rawSearchTitles),
    relatedTitles: runtimeProofRelatedTitles(target?.relatedTitles),
    ...(runtimeProofString(target?.format, 40) ? { format: runtimeProofString(target.format, 40).toUpperCase() } : {}),
    ...([['episodes', 0], ['latestAired', 0], ['seasonHint', 1], ['extrasParentSeasonHint', 1], ['mappedEpisode', 1], ['absoluteEpisode', 1], ['tvSlotEpisode', 1], ['year', 0], ['partHint', 1], ['episodeOffset', -1000000]]
      .flatMap(([key, min]) => {
        const number = runtimeProofNumber(target?.[key], Number(min))
        return number == null ? [] : [[key, number]]
      })
      .reduce((out, [key, value]) => ({ ...out, [key]: value }), {})),
    ...(target?.episodeNumbering === 'seasonal' || target?.episodeNumbering === 'absolute' || target?.episodeNumbering === 'offset'
      ? { episodeNumbering: target.episodeNumbering }
      : {})
  }
  return { candidate: { title, infoHash }, target: snapshot }
}

/**
 * Re-sanitize a proof after it crosses the preload/MessagePort boundary.  The expected
 * target reference comes from the same delivery intent, so a malformed or cross-target proof
 * can degrade liveness but can never attach a completed file to a different episode.
 *
 * @param {unknown} value
 * @param {unknown} [expectedTarget]
 * @returns {ReturnType<typeof seasonalRuntimeProofForCandidate>}
 */
export function normalizeSeasonalRuntimeProof (value, expectedTarget) {
  if (!value || typeof value !== 'object') return null
  const target = value.target
  const actual = normalizeSeasonalTargetReference(target)
  const expected = expectedTarget == null ? null : normalizeSeasonalTargetReference(expectedTarget)
  if (!actual || (expected && (actual.targetMediaId !== expected.targetMediaId || actual.targetEpisode !== expected.targetEpisode))) return null
  return seasonalRuntimeProofForCandidate(target, value.candidate)
}

/**
 * Build the file-selection intent for a release selected for a seasonal target.
 *
 * @param {import('./types.js').GrabTarget} target
 * @param {string} releaseTitle
 * @param {{ format?: string | null, resolvedEpisode?: number | null, fileIndexHints?: Array<{ index: number, path?: string, source?: string }> }} [opts]
 * @returns {{ version: string, wantedEpisodes: number[], extrasTarget: boolean, extrasKind: string | null, seasonHint?: number, fileIndexHints?: Array<{ index: number, path: string, source: 'torrentio' }> }}
 */
export function seasonalDeliveryPlan (target, releaseTitle, opts = {}) {
  const packRange = installmentAbsoluteRange({
    installment: target?.absoluteEpisode,
    episodesPerInstallment: target?.episodes ?? target?.latestAired,
    span: releaseEpisodeSpan(releaseTitle || ''),
    format: target?.format
  })
  const nextEpisode = Number(target?.nextEpisode)
  const resolvedEpisode = Number(opts?.resolvedEpisode)
  const inRun = packRange && Number.isFinite(nextEpisode)
    ? packRange.lo + Math.max(0, nextEpisode - 1)
    : null
  const wantedEpisodes = inRun != null && inRun <= packRange?.hi
    ? [inRun]
    // The picker already resolved this release against one concrete allowed number. Carry it
    // into delivery rather than selecting every alternative (seasonal 01 + mapped 13) from a
    // mixed pack. This is what keeps a split-cour selection from downloading its sibling too.
    : Number.isFinite(resolvedEpisode) && resolvedEpisode > 0
      ? [resolvedEpisode]
    // `mappedEpisode` is the season-continuous number from ani.zip (a Part 2 entry's
    // episode 1 is often file 13). The resolver already accepts it; omitting it here
    // made a correctly matched release fall through to whole-pack selection at delivery.
    : [target?.nextEpisode, target?.mappedEpisode, target?.absoluteEpisode, target?.tvSlotEpisode]
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0)
  const fmt = String(target?.format || opts?.format || '').toUpperCase()
  const extrasTarget =
    extrasParentTitles(target?.titles || []).length > 0 ||
    fmt === 'OVA' ||
    fmt === 'ONA' ||
    fmt === 'SPECIAL'
  const targetSeason = Number(target?.seasonHint)
  const seasonHint = !extrasTarget && Number.isFinite(targetSeason) && targetSeason > 0
    ? targetSeason
    : null
  const fileIndexHints = normalizeFileIndexHints(opts?.fileIndexHints)
  return {
    version: SEASONAL_DELIVERY_PLAN_VERSION,
    wantedEpisodes: [...new Set(wantedEpisodes)],
    extrasTarget,
    extrasKind: extrasTarget ? extrasKindFromTitles(target?.titles || []) : null,
    // A positive filename season is a veto for an ordinary target. It prevents a combined
    // S01/S02 pack from selecting both E01 files merely because their episode numbers match.
    ...(seasonHint != null ? { seasonHint } : {}),
    // Omit the additive field when absent so historical no-hint run artifacts can still be
    // replayed byte-for-byte. A nonempty value changes delivery behavior and is persisted.
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
}

/**
 * Resolve a provider file hint against a parsed torrent manifest.
 *
 * We intentionally do not treat `index` alone as a raw manifest index. Torrentio's public
 * wording does not establish whether non-video files count. Its inner path is the concrete
 * claim; when that path maps to exactly one video file it is safe to select, and the status
 * records which coordinate interpretation happened to agree. A stale, absent, or ambiguous
 * path falls back to ordinary filename matching.
 *
 * @param {{ files?: Array<{path?: string, name?: string}> } | Array<{path?: string, name?: string}> | null | undefined} manifest
 * @param {unknown} hints
 * @returns {{ selectedFileIndexes: number[], usedFileIndexHint: boolean, fileIndexHintStatus: string }}
 */
export function manifestFileIndexHintSelection (manifest, hints) {
  const files = Array.isArray(manifest) ? manifest : (manifest?.files || [])
  const normalizedHints = normalizeFileIndexHints(hints)
  if (!normalizedHints.length) {
    return { selectedFileIndexes: [], usedFileIndexHint: false, fileIndexHintStatus: 'absent' }
  }
  // A stage represents one picker choice. A conflicting set cannot be combined as though it
  // meant several wanted files; it instead loses its hint and uses the ordinary resolver.
  if (normalizedHints.length !== 1) {
    return { selectedFileIndexes: [], usedFileIndexHint: false, fileIndexHintStatus: 'conflicting_provider_hints' }
  }
  const hint = normalizedHints[0]
  const hintPath = normalizedFilePath(hint.path)
  if (!hintPath) {
    return { selectedFileIndexes: [], usedFileIndexHint: false, fileIndexHintStatus: 'unusable_missing_provider_path' }
  }
  const videoIndexes = files.flatMap((file, index) => {
    const name = String(file?.path || file?.name || '')
    return isVideoFilePath(name) ? [index] : []
  })
  const matchingIndexes = videoIndexes.filter((index) => {
    const path = normalizedFilePath(files[index]?.path || files[index]?.name || '')
    return path === hintPath || path.endsWith(`/${hintPath}`) || hintPath.endsWith(`/${path}`)
  })
  if (matchingIndexes.length !== 1) {
    return {
      selectedFileIndexes: [],
      usedFileIndexHint: false,
      fileIndexHintStatus: matchingIndexes.length ? 'ambiguous_provider_path' : 'provider_path_not_in_manifest'
    }
  }
  const selectedIndex = matchingIndexes[0]
  const rawPath = normalizedFilePath(files[hint.index]?.path || files[hint.index]?.name || '')
  const videoPath = normalizedFilePath(files[videoIndexes[hint.index]]?.path || files[videoIndexes[hint.index]]?.name || '')
  const fileIndexHintStatus = rawPath === hintPath || rawPath.endsWith(`/${hintPath}`) || hintPath.endsWith(`/${rawPath}`)
    ? 'path_confirmed_raw_index'
    : videoPath === hintPath || videoPath.endsWith(`/${hintPath}`) || hintPath.endsWith(`/${videoPath}`)
      ? 'path_confirmed_video_index'
      : 'path_confirmed_index_coordinate_mismatch'
  return { selectedFileIndexes: [selectedIndex], usedFileIndexHint: true, fileIndexHintStatus }
}

/**
 * Replay the torrent worker's selected-video set over an immutable torrent manifest.
 *
 * An empty name match has the same semantics as `WebTorrentClient.selectWantedFiles`: the
 * client selects the whole torrent. The audit records just its video subset (the user-facing
 * delivery surface) plus `wholePackFallback`, so a report cannot mistake that fallback for
 * a clean single-file selection.
 *
 * @param {import('./types.js').GrabTarget} target
 * @param {string} releaseTitle
 * @param {{ files?: Array<{path?: string, name?: string}> } | null | undefined} manifest
 * @param {{ format?: string | null, resolvedEpisode?: number | null, fileIndexHints?: Array<{ index: number, path?: string, source?: string }> }} [opts]
 * @returns {{ deliveryPlan: ReturnType<typeof seasonalDeliveryPlan>, selectedFileIndexes: number[], wholePackFallback: boolean, usedFileIndexHint?: boolean, fileIndexHintStatus?: string }}
 */
export function seasonalManifestDeliverySelection (target, releaseTitle, manifest, opts = {}) {
  const deliveryPlan = seasonalDeliveryPlan(target, releaseTitle, opts)
  if (!manifest) {
    return { deliveryPlan, selectedFileIndexes: [], wholePackFallback: false }
  }
  const names = (manifest.files || []).map((file) => String(file?.path || file?.name || ''))
  const hintSelection = manifestFileIndexHintSelection(manifest, deliveryPlan.fileIndexHints)
  const matches = hintSelection.usedFileIndexHint
    ? hintSelection.selectedFileIndexes
    : wantedEpisodeFileIndexes(
      names,
      deliveryPlan.wantedEpisodes,
      deliveryPlan.extrasTarget
        ? { extrasTarget: true, extrasKind: deliveryPlan.extrasKind }
        : { seasonHint: deliveryPlan.seasonHint }
    )
  const videoIndexes = names.flatMap((name, index) => isVideoFilePath(name) ? [index] : [])
  return {
    deliveryPlan,
    selectedFileIndexes: matches.length ? matches : videoIndexes,
    wholePackFallback: matches.length === 0 && deliveryPlan.wantedEpisodes.length > 0 && videoIndexes.length > 1,
    ...(hintSelection.fileIndexHintStatus !== 'absent' ? { fileIndexHintStatus: hintSelection.fileIndexHintStatus } : {}),
    ...(hintSelection.usedFileIndexHint ? { usedFileIndexHint: true } : {})
  }
}

/**
 * Produce only the *candidate* target→file associations from a staged manifest. This is
 * intentionally narrower than file selection: delivery can fall back to a provider path or
 * every extra for liveness, while an `already_local` association needs a single, explicit
 * filename episode proof. The worker adds the independent title/season oracle before it
 * publishes these candidates to `animehash`.
 *
 * @param {{ files?: Array<{path?: string, name?: string}> } | Array<{path?: string, name?: string}> | null | undefined} manifest
 * @param {unknown} intents
 * @param {{ selectedFileIndexes?: Iterable<number> | number[] }} [opts]
 * @returns {{ mappings: Array<{ fileIndex: number, targetMediaId: number, targetEpisode: number }>, suppressed: Array<{ targetMediaId: number, targetEpisode: number, reason: string, fileIndexes?: number[] }> }}
 */
export function seasonalManifestTargetFileMappings (manifest, intents, opts = {}) {
  const files = Array.isArray(manifest) ? manifest : (manifest?.files || [])
  const selectedFileIndexes = opts?.selectedFileIndexes
  const selected = new Set()
  if (selectedFileIndexes && typeof selectedFileIndexes[Symbol.iterator] === 'function') {
    for (const raw of selectedFileIndexes) {
      const index = Number(raw)
      if (Number.isInteger(index) && index >= 0) selected.add(index)
    }
  }
  const rawIntents = Array.isArray(intents) ? intents : []
  const names = files.map((file) => String(file?.path || file?.name || ''))
  /** @type {Array<{ fileIndex: number, targetMediaId: number, targetEpisode: number }>} */
  const claims = []
  /** @type {Array<{ targetMediaId: number, targetEpisode: number, reason: string, fileIndexes?: number[] }>} */
  const suppressed = []

  for (const intent of rawIntents) {
    const target = normalizeSeasonalTargetReference(intent)
    if (!target) continue // Targetless legacy cache may still download, never certify local.
    if (intent?.extrasTarget) {
      // Parent-extra relation proof is richer than an episode label. Preserve liveness, but
      // do not turn a generic S00/OVA filename into an automatic local/ready assertion.
      suppressed.push({ ...target, reason: 'extra_target_requires_relation_proof' })
      continue
    }
    const wanted = [...new Set((intent?.wantedEpisodes || []).map(Number)
      .filter((episode) => Number.isInteger(episode) && episode > 0))]
    if (!wanted.length) {
      suppressed.push({ ...target, reason: 'missing_wanted_episode' })
      continue
    }
    const normalMatches = wantedEpisodeFileIndexes(names, wanted, {
      seasonHint: intent?.seasonHint
    })
    // `wantedEpisodeFileIndexes` has deliberate liveness fallbacks for extras. Never use a
    // selector result alone as proof: a target mapping requires an explicitly parsed episode
    // number from this exact filename as well.
    const explicitSelected = normalMatches.filter((index) => {
      if (!selected.has(index) || !isVideoFilePath(names[index])) return false
      const episodes = episodesFromFileName(names[index])
      return episodes.some((episode) => wanted.includes(episode))
    })
    if (explicitSelected.length !== 1) {
      suppressed.push({
        ...target,
        reason: explicitSelected.length ? 'multiple_explicit_target_files' : 'provider_only_or_unproven_file',
        ...(explicitSelected.length ? { fileIndexes: explicitSelected } : {})
      })
      continue
    }
    claims.push({ fileIndex: explicitSelected[0], ...target })
  }

  // An AniList target is allowed to have exactly one literal file proof.  The same target
  // can arrive through both reset and mapped/absolute numbering, and those two delivery
  // intents may resolve to different files in a pack.  Picking whichever finishes first
  // would make a wrong episode look ready, so suppress the target as a whole instead.
  const byTarget = new Map()
  for (const claim of claims) {
    const key = `${claim.targetMediaId}:${claim.targetEpisode}`
    const existing = byTarget.get(key) || []
    existing.push(claim)
    byTarget.set(key, existing)
  }
  const targetUniqueClaims = []
  for (const targetClaims of byTarget.values()) {
    const fileIndexes = [...new Set(targetClaims.map((claim) => claim.fileIndex))]
    if (fileIndexes.length !== 1) {
      const target = targetClaims[0]
      suppressed.push({
        targetMediaId: target.targetMediaId,
        targetEpisode: target.targetEpisode,
        reason: 'multiple_files_claimed_for_target',
        fileIndexes
      })
      continue
    }
    // Repeated equivalent intents are harmless. Keep one deterministic claim for the
    // later cross-target/file collision check.
    targetUniqueClaims.push(targetClaims[0])
  }

  const byFileIndex = new Map()
  for (const claim of targetUniqueClaims) {
    const existing = byFileIndex.get(claim.fileIndex) || []
    existing.push(claim)
    byFileIndex.set(claim.fileIndex, existing)
  }
  const mappings = []
  for (const [fileIndex, fileClaims] of byFileIndex) {
    const targetKeys = new Set(fileClaims.map((claim) => `${claim.targetMediaId}:${claim.targetEpisode}`))
    if (targetKeys.size === 1) {
      mappings.push(fileClaims[0])
      continue
    }
    for (const claim of fileClaims) {
      suppressed.push({
        targetMediaId: claim.targetMediaId,
        targetEpisode: claim.targetEpisode,
        reason: 'multiple_targets_claim_same_file',
        fileIndexes: [fileIndex]
      })
    }
  }
  return { mappings, suppressed }
}
