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
import { installmentAbsoluteRange, allowedSearchEpisodes, prequelContinuousPackMapping, prologueFirstKey, formatOf, relatedOf, titlesOf, zeroEpisodeTarget } from './episodeMapping.js'
import { foldAlnum, releaseEpisodeSpan, releaseSeasonSpan, seasonTokenFromReleaseTitle, unaccountedDerivativeMarker } from './titleNormalize.js'
import { extrasKindFromTitles } from './baselineOrSearch.js'
import { episodesFromFileName, wantedEpisodeFileIndexes, normalizeOrdinalSeasonLabels } from '../../anime/episodeFromName.js'
import { countedOnNumbers, explicitSegmentSeasons, extraMarkedPath, extraNotedPath, episodeTitleProofIndexes, extraParentPack, seriesRunFileForFilm, wordsNameExtraKind, isDeliveryVideoPath as isVideoFilePath, namesFranchise, normalizedInfoHash, ownTitleSeasonNamed, packNumberingOffsets, partSeason, pathNamesOwnExtraKind, releasePublishedAt, seadexProvenFileIndex, parentSlotFileIndex, seasonalTargetIsExtra, torrentRootFolder, unsettledFolder, verifyBenchmarkCandidate, verifyBenchmarkTorrentManifest, verifySeasonalRuntimeFileMapping } from './benchmarkVerifier.js'
import { hashProvenFileIndex } from './releaseIndexProof.js'
import { readCatalogReference } from './catalogReference.js'

export const SEASONAL_DELIVERY_PLAN_VERSION = 'seasonal-delivery-plan-v8'
const TORRENTIO_FILE_HINT_SOURCE = 'torrentio'
const fileName = (file) => String(file?.path || file?.name || '')
const filesOf = (manifest) => Array.isArray(manifest) ? manifest : (manifest?.files || [])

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

/**
 * The episode numbers a stage asks for: 0 is one (a prologue, a `- 00`), a missing value is not.
 * @param {unknown} episodes
 * @returns {number[]}
 */
function stagedEpisodeNumbers (episodes) {
  return [...new Set((Array.isArray(episodes) ? episodes : []).filter((e) => e != null && e !== '').map(Number)
    .filter((episode) => Number.isInteger(episode) && episode >= 0))]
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
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) && number >= min ? number : null
}

const RUNTIME_PROOF_RELATED_LIMIT = 32
// Relations the worker's file mapping reads structurally: prequelContinuousPackMapping needs the one serial PREQUEL (and every serial
// SEQUEL, which makes the pack ambiguous), and the manifest verifier reads PARENT (and PREQUEL / SEQUEL) as the target's own series. A
// snapshot that dropped one past the cap would judge a file in the worker differently from how inspection judged it on the full target.
const RUNTIME_PROOF_STRUCTURAL_RELATIONS = new Set(['PREQUEL', 'SEQUEL', 'PARENT'])

/**
 * Normalized related titles for the runtime-proof snapshot, in the target's own order.
 * PREQUEL / SEQUEL / PARENT relations are always kept; the other relations fill whatever
 * room is left under the 32-entry cap. Idempotent, so re-normalizing a snapshot keeps it.
 */
function runtimeProofRelatedTitles (value) {
  const all = normalizedRuntimeProofRelatedTitles(value)
  const structural = all.filter((row) => RUNTIME_PROOF_STRUCTURAL_RELATIONS.has(row.relationType)).length
  let room = Math.max(0, RUNTIME_PROOF_RELATED_LIMIT - structural)
  return all.filter((row) => {
    if (RUNTIME_PROOF_STRUCTURAL_RELATIONS.has(row.relationType)) return true
    if (room <= 0) return false
    room--
    return true
  })
}

function normalizedRuntimeProofRelatedTitles (value) {
  if (!Array.isArray(value)) return []
  const out = []
  const seen = new Set()
  for (const raw of value) {
    const id = Number(raw?.id)
    const titles = runtimeProofStrings(raw?.titles, 16)
    const format = runtimeProofString(raw?.format, 40).toUpperCase()
    const relationType = runtimeProofString(raw?.relationType, 40).toUpperCase()
    const episodes = runtimeProofNumber(raw?.episodes, 1)
    const year = runtimeProofNumber(raw?.year, 1900)
    const premiered = runtimeProofNumber(raw?.premiered, 19000100)
    const key = `${Number.isInteger(id) && id > 0 ? id : ''}\u0000${titles.map((title) => title.toLocaleLowerCase()).join('\u0001')}`
    if (!titles.length || seen.has(key)) continue
    seen.add(key)
    out.push({ ...(Number.isInteger(id) && id > 0 ? { id } : {}), titles,
      ...(['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'].includes(format) ? { format } : {}),
      ...(['SEQUEL', 'PREQUEL', 'PARENT', 'ALTERNATIVE', 'SIDE_STORY', 'SPIN_OFF', 'OTHER'].includes(relationType)
        ? { relationType } : {}),
      ...(Number.isInteger(episodes) && episodes <= 1000 ? { episodes } : {}),
      ...(Number.isInteger(year) && year <= 2200 ? { year } : {}),
      ...(Number.isInteger(premiered) && premiered <= 22001231 ? { premiered } : {}) })
  }
  return out
}

const RUNTIME_PROOF_ALIAS_OWNER_LIMIT = 256

const runtimeProofInstant = (value) => {
  const ms = Date.parse(runtimeProofString(value, 40))
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

/**
 * The target's calendar facts for the runtime-proof snapshot (`airedAt`, `episodeAirDate`,
 * `followingAirDate`, `startAirDate`, `mappedSeason`, `sceneNumbering`, `episodeTitles`, `weeklyRelease`): the worker's file oracle checks the release's
 * publication date, TVDB numbering and episode titles against them as the renderer's did. Idempotent.
 */
function runtimeProofCalendar (target) {
  const out = {}
  // AniList's broadcast instant for the episode (epoch ms), read before the ani.zip date.
  const airedAt = runtimeProofNumber(target?.airedAt, 1)
  if (Number.isFinite(airedAt) && airedAt < 1e14) out.airedAt = airedAt
  for (const key of ['episodeAirDate', 'followingAirDate', 'startAirDate']) {
    const instant = runtimeProofInstant(target?.[key])
    if (instant) out[key] = instant
  }
  const mappedSeason = runtimeProofNumber(target?.mappedSeason, 1)
  if (Number.isInteger(mappedSeason) && mappedSeason <= 100) out.mappedSeason = mappedSeason
  const scene = target?.sceneNumbering
  // Season 0: a key TVDB files as a special, whose AniList number TVDB gives a later key.
  const season = runtimeProofNumber(scene?.season, 0)
  const episode = runtimeProofNumber(scene?.episode, 1)
  if (Number.isInteger(season) && season <= 100 && Number.isInteger(episode) && episode <= 100000) {
    const key = runtimeProofNumber(scene?.sameNumberKey, 1)
    const sameSeason = runtimeProofNumber(scene?.sameNumberSeason, 1)
    out.sceneNumbering = { season, episode,
      sameNumberKey: Number.isInteger(key) && key <= 100000 ? key : null,
      sameNumberSeason: Number.isInteger(sameSeason) && sameSeason <= 100 ? sameSeason : null,
      sameNumberAirDate: runtimeProofInstant(scene?.sameNumberAirDate),
      // An unknown shift reads as a merge, where neither numbering alone proves the episode.
      shift: ['special', 'beyond', 'counted', 'drift'].includes(scene?.shift) ? scene.shift : 'merge' }
  }
  // Folded titles: letters and digits only.
  const titles = (list) => runtimeProofStrings(list, 512).filter((title) => /^[a-z0-9]{1,200}$/.test(title))
  if (target?.episodeTitles) {
    const extras = (Array.isArray(target.episodeTitles.extras) ? target.episodeTitles.extras : []).filter((n) => Number.isInteger(n) && n > 0 && n <= 1000).slice(0, 200)
    out.episodeTitles = { own: titles(target.episodeTitles.own), other: titles(target.episodeTitles.other),
      ...(['segments', 'parts'].includes(target.episodeTitles.split) ? { split: target.episodeTitles.split } : {}), ...(extras.length ? { extras } : {}),
      ...(Number.isInteger(target.episodeTitles.through) && target.episodeTitles.through > 0 && target.episodeTitles.through <= 100000 ? { through: target.episodeTitles.through } : {}),
      ...(Number.isInteger(target.episodeTitles.unplaced) && target.episodeTitles.unplaced > 0 && target.episodeTitles.unplaced <= 1000 ? { unplaced: target.episodeTitles.unplaced } : {}) }
    // Where the extra stands among its parent's AniDB specials (`parentSpecialPlace`): the worker reads the same place file.
    const place = target.episodeTitles.parentSpecialPlace
    const at = runtimeProofNumber(place?.place, 1)
    const count = runtimeProofNumber(place?.count, 1)
    const parentAnilistId = runtimeProofNumber(place?.parentAnilistId, 1)
    const season = runtimeProofNumber(place?.season, 1)
    if (Number.isInteger(at) && Number.isInteger(count) && at <= count && count <= 200 && Number.isSafeInteger(parentAnilistId)) {
      out.episodeTitles.parentSpecialPlace = { parentAnilistId, place: at, count, season: Number.isInteger(season) && season <= 100 ? season : null }
    }
  }
  const until = runtimeProofInstant(target?.weeklyRelease?.until)
  const weeklyNumbers = (list) => (Array.isArray(list) ? list : []).filter((n) => Number.isInteger(n) && n > 0 && n <= 100000).slice(0, 3)
  const later = weeklyNumbers(target?.weeklyRelease?.later)
  const earlier = weeklyNumbers(target?.weeklyRelease?.earlier)
  if (until) out.weeklyRelease = { numbers: weeklyNumbers(target.weeklyRelease.numbers), until, ...(later.length ? { later } : {}), ...(earlier.length ? { earlier } : {}) }
  return out
}

/**
 * The target's alias-ownership ledger rows (`aliasOwners`) for the runtime-proof snapshot.
 * The renderer judges a manifest with them, so the worker's file oracle must too: without
 * them a name another work answers to would verify there while it stays unproven here.
 * Only the fields `competingOwners` reads survive; malformed rows are dropped.
 */
function runtimeProofAliasOwners (value) {
  if (!Array.isArray(value)) return []
  const out = []
  for (const raw of value) {
    const key = runtimeProofString(raw?.key, 300)
    const id = Number(raw?.id)
    if (!/^[^|]+\|\d{1,2}\|\d{1,2}$/.test(key) || !Number.isSafeInteger(id) || id <= 0) continue
    const episodes = runtimeProofNumber(raw?.episodes, 1)
    const year = runtimeProofNumber(raw?.year, 1900)
    const premiered = runtimeProofNumber(raw?.premiered, 19000100)
    const format = runtimeProofString(raw?.format, 40).toUpperCase()
    const spellings = runtimeProofStrings(raw?.spellings, 8).filter((spelling) => /^\d{1,2}(?:~[^~\s]{1,8})?f?$/u.test(spelling))
    // How far a serial owner's numbering runs (`reach`, null when unknown) and the sequels it
    // runs through (`chain`): without them the worker would read a known chain as unknown.
    const reach = runtimeProofNumber(raw?.reach, 1)
    const chain = Array.isArray(raw?.chain)
      ? raw.chain.map(Number).filter((value) => Number.isSafeInteger(value) && value > 0).slice(0, 16)
      : null
    out.push({ key, id,
      episodes: Number.isInteger(episodes) && episodes <= 100000 ? episodes : null,
      year: Number.isInteger(year) && year <= 2200 ? year : null,
      ...(Number.isInteger(premiered) && premiered <= 22001231 ? { premiered } : {}),
      format: ['TV', 'TV_SHORT', 'MOVIE', 'SPECIAL', 'OVA', 'ONA', 'MUSIC'].includes(format) ? format : null,
      spellings: spellings.length ? spellings : ['0'],
      ...(raw && 'reach' in raw ? { reach: Number.isInteger(reach) && reach <= 100000 ? reach : null } : {}),
      ...(chain ? { chain } : {}),
      ...(raw?.main === true ? { main: true } : {}),
      ...(raw?.later === true ? { later: true } : {}),
      ...(raw && 'native' in raw ? { native: raw.native ? runtimeProofString(raw.native, 200) : null } : {}) })
    if (out.length >= RUNTIME_PROOF_ALIAS_OWNER_LIMIT) break
  }
  return out
}

// A file's name without its folder, extension and bracketed tags: `Show - 05 - Clean ED` of `[Grp] Show - 05 - Clean ED [1080p].mkv`.
const nameCore = (path) => String(path || '').split(/[\/]/).pop().replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' ')
  .replace(/\[[^\]]*\]|\([^)]*\)|【[^】]*】/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Whether a file is a sibling's name with words set off after it (`Show - 05 - Clean ED`, `Show - Making Of` beside `Show - 05`,
 * `Show`): that sibling's bonus cut, never the episode or film itself. A version mark (`05v2`) or a range (`05-06`) adds no words.
 * @param {string} path
 * @param {string[]} siblings
 */
function plainTwinTail (path, siblings) {
  return twinTail(path, siblings) != null
}

/** The words a file's name sets off after a sibling's whole name (`Clean ED` of `Show - 05 - Clean ED` beside `Show - 05`), else null. */
function twinTail (path, siblings) {
  const core = nameCore(path)
  for (const other of siblings) {
    const base = nameCore(other)
    const rest = core.slice(base.length)
    if (!!base && base !== core && core.startsWith(base) && /^\s*[-–—~:.]?\s*\p{L}/u.test(rest) && (rest.match(/\p{L}/gu) || []).length >= 2) return rest
  }
  return null
}

/**
 * Freeze the small evidence surface the runtime file oracle needs.  A target lives in the
 * renderer, while WebTorrent lives in another window and can outlast a search turn; carrying
 * a normalized snapshot prevents a later cache refresh from silently changing the identity
 * that a completed file is credited to.  This is evidence, not a user-visible metadata cache.
 *
 * @param {import('./types.js').GrabTarget | any} target
 * @param {{ title?: string, infoHash?: string, guid?: string, groupListing?: string[] } | any} candidate
 * @returns {{ candidate: { title: string, infoHash: string, groupListing?: string[] }, target: Record<string, any> } | null}
 */
export function seasonalRuntimeProofForCandidate (target, candidate) {
  const reference = normalizeSeasonalTargetReference(target)
  const title = runtimeProofString(candidate?.title)
  const infoHash = normalizedInfoHash(candidate?.infoHash)
  if (!reference || !title || !infoHash) return null

  const snapshot = {
    anilistId: reference.targetMediaId,
    ...(Number.isSafeInteger(target?.idMal) && target.idMal > 0 ? { idMal: target.idMal } : {}),
    ...(Number.isSafeInteger(target?.anidbAid) && target.anidbAid > 0 ? { anidbAid: target.anidbAid } : {}),
    ...(Number.isSafeInteger(target?.anidbEid) && target.anidbEid > 0 ? { anidbEid: target.anidbEid } : {}),
    nextEpisode: reference.targetEpisode,
    titles: runtimeProofStrings(target?.titles),
    rawSearchTitles: runtimeProofStrings(target?.rawSearchTitles),
    nativeTitles: runtimeProofStrings(target?.nativeTitles),
    relatedTitles: runtimeProofRelatedTitles(target?.relatedTitles),
    ...(Array.isArray(target?.aliasOwners) ? { aliasOwners: runtimeProofAliasOwners(target.aliasOwners) } : {}),
    ...(runtimeProofString(target?.format, 40) ? { format: runtimeProofString(target.format, 40).toUpperCase() } : {}),
    ...([['episodes', 0], ['latestAired', 0], ['seasonHint', 1], ['extrasParentSeasonHint', 1], ['mappedEpisode', 1], ['absoluteEpisode', 1], ['chainEpisodes', 1], ['tvSlotEpisode', 1], ['year', 0], ['partHint', 1], ['episodeOffset', -1000000]]
      .flatMap(([key, min]) => {
        const number = runtimeProofNumber(target?.[key], Number(min))
        return number == null ? [] : [[key, number]]
      })
      .reduce((out, [key, value]) => ({ ...out, [key]: value }), {})),
    ...(target?.episodeNumbering === 'seasonal' || target?.episodeNumbering === 'absolute' || target?.episodeNumbering === 'offset'
      ? { episodeNumbering: target.episodeNumbering }
      : {}),
    // The calendar facts the file oracle checks a publication date against.
    ...runtimeProofCalendar(target)
  }
  const guid = runtimeProofString(candidate?.guid)
  const published = runtimeProofString(candidate?.pubDate || candidate?.date, 100)
  const publishedAt = Number.isFinite(Date.parse(published)) ? new Date(published).toISOString() : null
  const groupListing = runtimeProofStrings(candidate?.groupListing, 12)
  return { candidate: { title, infoHash, ...(guid ? { guid } : {}),
    ...(publishedAt ? { date: publishedAt } : {}), ...(groupListing.length ? { groupListing } : {}) }, target: snapshot }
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
  // Episode 0 asked for (a prologue, a `- 00` picked by hand) is the file numbered 0, never no episode: an empty list stages
  // no intent and the worker takes the whole torrent. Only a stated 0 counts (`Number(null)` is 0 too).
  const wantedEpisodes = zeroEpisodeTarget(target)
    ? [0]
    : inRun != null && inRun <= packRange?.hi
    ? [inRun]
    // The picker already resolved this release against one concrete allowed number. Carry it
    // into delivery rather than selecting every alternative (seasonal 01 + mapped 13) from a
    // mixed pack. This is what keeps a split-cour selection from downloading its sibling too.
    : Number.isFinite(resolvedEpisode) && resolvedEpisode > 0
      ? [resolvedEpisode]
    // `mappedEpisode` is the season-continuous number from ani.zip (a Part 2 entry's episode 1 is often file 13). The resolver already
    // accepts it; omitting it here made a correctly matched release fall through to whole-pack selection at delivery.
    : [target?.nextEpisode, target?.mappedEpisode, target?.absoluteEpisode, target?.tvSlotEpisode]
      .map(Number)
      .filter((n) => Number.isFinite(n) && n > 0)
  const fmt = String(target?.format || opts?.format || '').toUpperCase()
  const extrasTarget = seasonalTargetIsExtra({ ...target, format: fmt })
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
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
}

/**
 * Normalize a torrent path once before its directory labels are examined.  A pack root can
 * name many seasons, but a child directory such as `Season 06/` is an ownership claim for
 * the file beneath it.
 *
 * @param {unknown} value
 * @returns {string[]}
 */
function filePathSegments (value) {
  return String(value || '').replace(/\\/g, '/').split('/').map((part) => part.trim()).filter(Boolean)
}

/**
 * The seasons one directory label declares (`explicitSegmentSeasons`), its ordinal labels read first (`Second Season`).
 * Broad labels yield more than one season, neutral rather than assigning all of their files to the first season named.
 * @param {string} value
 * @returns {number[]}
 */
const explicitDirectorySeasons = (value) => explicitSegmentSeasons(normalizeOrdinalSeasonLabels(value))

/**
 * A root which enumerates S01 through S09 is intentionally neutral.  Any directory with a
 * single, different season is not: it tells us exactly where that file lives.
 *
 * @param {string} path
 * @param {number | null | undefined} seasonHint
 */
function pathClaimsOtherSeason (path, seasonHint) {
  const wantedSeason = Number(seasonHint)
  if (!Number.isFinite(wantedSeason) || wantedSeason <= 0) return false
  return filePathSegments(path).slice(0, -1).some((segment) => {
    const seasons = explicitDirectorySeasons(segment)
    return seasons.length === 1 && seasons[0] !== wantedSeason
  })
}

/**
 * Keep the ordinary-TV selector out of dedicated credits and films.  This is directory
 * scoped on purpose: `Movie` or `ED` in an episode title is not enough to discard a real
 * episode, while `Movies/` or `OP And ED (2009)/` is a concrete package partition.
 *
 * @param {string} path
 */
function pathIsDedicatedNonEpisodeContent (path, targetTitles = []) {
  return unownedFolders(path, targetTitles).some((segment) =>
    /^(?:movies?|films?)(?:\s*[-–—:]?\s*0*\d{1,3})?$/i.test(segment) ||
    /^(?:\d{1,3}\s*)?(?:op|opening|ed|ending)(?:\s*\([^)]*\))?$/i.test(segment) ||
    /^(?:op|opening)\s*(?:and|&)\s*(?:ed|ending)(?:\s*\([^)]*\))?$/i.test(segment)
  )
}

/** A path's folders, those named as one of `targetTitles` set aside. */
function unownedFolders (path, targetTitles) {
  const owned = new Set(targetTitles.map(title => String(title).trim().toLowerCase()))
  return filePathSegments(path).slice(0, -1).filter(segment => !owned.has(segment.toLowerCase()))
}

function pathIsDedicatedCredits (path, targetTitles = []) {
  return unownedFolders(path, targetTitles).some(segment => /^(?:nc|ncop|nced|op|ed)$/i.test(segment))
}

function pathIsSupplementaryContent (path, targetTitles = []) {
  const parts = filePathSegments(path)
  const basename = parts.at(-1) || ''
  const readable = basename.replace(/_/g, ' ')
  const numberedSupplement = /\b(extras?|omake|picture[ .-]+drama)\s*[-#]?\s*\d{1,3}(?=$|[\s.[(-])/i.exec(readable)
  if (numberedSupplement) {
    const marker = numberedSupplement[1].toLowerCase().replace(/[ .-]+/g, ' ').replace(/^extras$/, 'extra')
    const owned = targetTitles.some(title => {
      const text = String(title).toLowerCase().replace(/[_.-]+/g, ' ')
      return marker === 'extra' ? /\bextras?\b/.test(text) : text.includes(marker)
    })
    // A supplement label before its number identifies the content. If an ordinary
    // episode number already precedes it, the words may belong to the subtitle.
    if (!owned && !/\s[-–—]\s*\d{1,3}\s*[-–—]/.test(readable.slice(0, numberedSupplement.index))) return true
  }
  const ownsInterview = targetTitles.some(title => /\binterviews?\b/i.test(String(title)))
  // A numbered interview is bonus material; "Show - 01 - The Interview" is
  // an episode title. Do not infer this from an arbitrary mid-title word.
  if (!ownsInterview && (parts.slice(0, -1).some(part => /^(?:(?:cast|staff|english|japanese)[\s._-]+)?interviews?$/i.test(part)) ||
      /(?:^|[\s._-])interviews?[\s._-]+\d{1,3}(?=$|[\s._[(-])/i.test(basename))) return true
  // Re-edits have their own numbering. Dedicated partitions identify that cut
  // without guessing from an ordinary episode's subtitle or encode tags.
  const alternateCut = /^(?:director['’]?s?[\s._-]+cut|re[\s._-]*edit(?:ed)?|shin[\s._-]+henshuu?[\s._-]*ban)$/i
  const ownsCut = targetTitles.some(title => /\b(?:director['’]?s?[\s._-]+cut|re[\s._-]*edit(?:ed)?|shin[\s._-]+henshuu?[\s._-]*ban)\b/i.test(String(title)))
  return !ownsCut && parts.slice(0, -1).some(part => alternateCut.test(part))
}

/**
 * Whether a file sits in a prologue key's slot by its name: numbered `00` as the run's first (`1x00`, `S01E00`, `Ep00`, `- 00`), or
 * spelling one of the key's own titles (`Prologue`).
 * @param {string} path
 * @param {any} target
 */
function prologueSlotPath (path, target) {
  const base = (filePathSegments(path).at(-1) || '').replace(/[_.]/g, ' ')
  if (/(?:^|[^\dA-Za-z])(?:\d{1,2}x0{1,2}|S\d{1,2}E0{1,2}|EP?\s*0{1,2}|#\s*0{1,2}|[-–—]\s*0{2})(?!\d)/i.test(base)) return true
  const own = (target?.episodeTitles?.own || []).filter((title) => title.length >= 6 && !/^(?:episode|ep)\d+/.test(title))
  const folded = foldAlnum(base)
  return own.some((title) => folded.includes(title))
}

/**
 * A fan re-dub's own file (`Hellsing Ultimate Abridged/…`, `Show - 01 [Fandub].mkv`): a folder or its name carries a derivative
 * marker the target's own names do not claim (`unaccountedDerivativeMarker`). A pack that lists one among its contents
 * (`(OVAs, The Dawn, Abridged)`) is admitted for its other files; these are never selected.
 *
 * @param {string} path
 * @param {string[]} [targetTitles]
 */
function pathIsDerivativeWork (path, targetTitles = []) {
  const titles = targetTitles.length ? targetTitles : ['']
  return filePathSegments(path).some((segment) => unaccountedDerivativeMarker(segment, titles) != null)
}

/** The most videos a film's package may hold for each to be proven on its own (a franchise box is left to its names). */
const MOVIE_PROOF_LIMIT = 40

// A film torrent may include playable menus, trailers and promos. Their dedicated
// directories make them safe to leave deselected; another film at the root does not.
function pathIsDedicatedMovieSupplement (path) {
  return filePathSegments(path).slice(0, -1).some(segment =>
    /^(?:menus?(?:\s*(?:\+|&|and)\s*pvs?)?|pvs?|promos?|trailers?|teasers?|extras?|bonus(?:\s+features?)?|special\s+features?)$/i.test(segment))
}

/**
 * The generic filename parser intentionally accepts a trailing number for loose scene
 * naming.  In `Show - 167 - 100 Against 1`, that tail is part of the episode title, not an
 * assertion that the file is episode one.  A plausible short range remains valid.
 *
 * @param {string} path
 * @param {Set<number>} wanted
 */
function pathHasIncompatibleEpisodeLead (path, wanted) {
  const basename = filePathSegments(path).at(-1) || ''
  const pair = basename.match(/\s[-–—]\s*0*(\d{1,3})(?:v\d+)?\s*[-–—]\s*0*(\d{1,3})(?:v\d+)?(?=\D|$)/i)
  if (!pair) return false
  const first = Number(pair[1])
  const second = Number(pair[2])
  if (!Number.isFinite(first) || !Number.isFinite(second)) return false
  if (second > first && second - first <= 12) {
    for (const episode of wanted) {
      if (episode >= first && episode <= second) return false
    }
  }
  return !wanted.has(first)
}

/**
 * Apply the package-partition vetoes to an already chosen set of file indexes. This is also
 * used for a provider path hint: a path-confirmed hint identifies a file coordinate, but it
 * does not make `Movies/` or `Season 06/` appropriate for a Season 1 request.
 *
 * @param {string[]} names
 * @param {number[]} indexes
 * @param {Array<number | string>} episodes
 * @param {{ extrasTarget?: boolean, seasonHint?: number | null }} [opts]
 * @returns {{ selectedFileIndexes: number[], rejectedFileIndexes: number[] }}
 */
function seasonallySafeFileIndexes (names, indexes, episodes, opts = {}) {
  // `Movies/` is a strong contradiction for S01E01, but it is the expected directory for a movie target. The worker carries a season
  // hint, not a media-format snapshot, so apply package-partition vetoes only where a positive season gives that distinction meaning.
  const seasonScoped = Number.isFinite(Number(opts.seasonHint)) && Number(opts.seasonHint) > 0
  if (opts.extrasTarget) {
    const derivative = indexes.filter((index) => pathIsDerivativeWork(String(names?.[index] || ''), opts.targetTitles))
    return { selectedFileIndexes: indexes.filter((index) => !derivative.includes(index)), rejectedFileIndexes: derivative }
  }
  const wanted = new Set(stagedEpisodeNumbers(episodes))
  const selectedFileIndexes = []
  const rejectedFileIndexes = []
  for (const index of indexes) {
    const path = String(names?.[index] || '')
    if (
      pathIsDerivativeWork(path, opts.targetTitles) ||
      pathIsDedicatedCredits(path, opts.targetTitles) ||
      pathIsSupplementaryContent(path, opts.targetTitles) ||
      (seasonScoped && (pathClaimsOtherSeason(path, opts.seasonHint) ||
        pathIsDedicatedNonEpisodeContent(path, opts.targetTitles) ||
        pathHasIncompatibleEpisodeLead(path, wanted)))
    ) {
      rejectedFileIndexes.push(index)
    } else {
      selectedFileIndexes.push(index)
    }
  }
  return { selectedFileIndexes, rejectedFileIndexes }
}

/**
 * Shared, conservative ordinary-TV file selection.  `wantedEpisodeFileIndexes` is rightly
 * permissive for liveness; this extra pass handles a multi-season package where a broad
 * root makes OP/ED clips, movies, and another season all look like E01.  Extras retain the
 * existing dedicated behavior because their numbering namespace is intentionally different.
 *
 * `rejectedFileIndexes` lets the live worker distinguish "no readable episode evidence"
 * (where a whole-pack fallback is still useful) from "the only evidence was contradicting"
 * (where downloading every video would be unsafe).
 *
 * @param {string[]} names
 * @param {Array<number | string>} episodes
 * @param {{ extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number | null }} [opts]
 * @returns {{ selectedFileIndexes: number[], rejectedFileIndexes: number[] }}
 */
export function seasonalWantedFileSelection (names, episodes, opts = {}) {
  // Only video files deliver an episode, and a file marked as the number's extra (`Ep 13 Epilogue`, `EP13 Commentary`) gives way to a
  // plain file stating it; for an extra, the other way round (`OVA/Show OVA - 01` beside the series' `Show - 01`).
  let selected = wantedEpisodeFileIndexes(
    names,
    episodes,
    opts.extrasTarget
      ? { extrasTarget: true, extrasKind: opts.extrasKind || null }
      : { seasonHint: opts.seasonHint, target: opts.target }
  ).filter((index) => isVideoFilePath(names[index]) && !pathIsDerivativeWork(names[index], opts.targetTitles) &&
    !(opts.target && seriesRunFileForFilm(names, index, opts.target, opts.packName)))
  const root = torrentRootFolder(names)
  const below = (index) => root ? names[index].slice(root.length + 1) : names[index]
  // A file whose name notes it as something beside its episode (`- 01 (Making)`, `Staff Interview`) gives way to one that
  // does not, an extra's too: when its notes are all that read as the extra's, the plain files stating the number are its
  // episodes, if any are. For an extra, one naming its own kind (`OVA/`, `Show Specials - 01`) then wins, and of those one
  // outside a folder of notes (`Bonus/Show OVA - 01` beside `Show OVA - 01`).
  const noted = (index) => opts.extrasTarget ? extraNotedPath(below(index), opts.target) : (!!opts.target && extraMarkedPath(names[index], opts.target) ? 'name' : null)
  // An extra's file in its parent's pack (more plain-numbered files than the extra has episodes): never one of the parent's plain
  // numbers, only a file the pack marks as the extra's or names by the extra's own name past the run's (`extraParentPack`).
  const parentPack = opts.extrasTarget && opts.target ? extraParentPack(names, below, episodes, opts.target) : null
  if (parentPack) {
    const own = selected.filter((index) => parentPack.marked.has(index) || parentPack.ownNamed(index))
    selected = own.length ? own : parentPack.chosen
  }
  // An extra's files a pack names by its own kind (`OVAs/Bikini Warriors-13..18`), none of them chosen, beside the plain files that read
  // the number (`Bikini Warriors - 01`, the series' first episode): those are another work's. The kind's run numbered on, as many files as
  // the extra has episodes, holds its episode n at its n-th place; any other run names none.
  const kindRun = opts.extrasTarget && !parentPack && opts.target && selected.length
    ? names.flatMap((name, index) => isVideoFilePath(name) && pathNamesOwnExtraKind(below(index), opts.target, opts.extrasKind) &&
      episodesFromFileName(filePathSegments(name).at(-1) || '', { allowContentExtras: true }).length === 1 ? [index] : []) : []
  const rejectedByKind = kindRun.length && !selected.some((index) => kindRun.includes(index)) ? selected : []
  if (rejectedByKind.length) {
    const at = (index) => episodesFromFileName(filePathSegments(names[index]).at(-1) || '', { allowContentExtras: true })[0]
    const run = [...kindRun].sort((a, b) => at(a) - at(b))
    const contiguous = run.length === Number(opts.target.episodes) && run.every((index, i) => at(index) === at(run[0]) + i)
    const wanted = (episodes || []).map(Number)
    selected = contiguous && wanted.length === 1 && run[wanted[0] - 1] != null ? [run[wanted[0] - 1]] : []
    if (!selected.length) return { selectedFileIndexes: [], rejectedFileIndexes: rejectedByKind }
  }
  let plain = selected.filter((index) => noted(index) !== 'name')
  if (opts.extrasTarget && !parentPack && !plain.length && selected.length) {
    plain = wantedEpisodeFileIndexes(names, episodes, {}).filter((index) => isVideoFilePath(names[index]) && noted(index) !== 'name')
  }
  if (plain.length) selected = plain
  const preferred = opts.extrasTarget ? selected.filter((index) => pathNamesOwnExtraKind(below(index), opts.target, opts.extrasKind)) : []
  if (preferred.length) selected = preferred
  const unfoldered = opts.extrasTarget ? selected.filter((index) => !noted(index)) : []
  if (unfoldered.length) selected = unfoldered
  // So does a file under a folder that leaves its work open (`Bonus/`, `Shorts/`, `Show 2/` beside `Show/`).
  const settled = opts.target && !opts.extrasTarget
    ? selected.filter((index) => unsettledFolder(below(index), opts.target) == null) : selected
  if (settled.length) selected = settled
  if (!selected.length) {
    return { selectedFileIndexes: selected, rejectedFileIndexes: [] }
  }
  if (!opts.extrasTarget && !(Number(opts.seasonHint) > 0)) {
    const seasons = new Set()
    for (const index of selected) {
      const parts = filePathSegments(names[index])
      const filenameSeason = seasonTokenFromReleaseTitle(parts.at(-1) || '')
      if (filenameSeason) seasons.add(filenameSeason)
      for (const part of parts.slice(0, -1)) {
        const stated = explicitDirectorySeasons(part)
        if (stated.length === 1) seasons.add(stated[0])
      }
    }
    // Several E01 files in distinct seasons cannot be resolved by episode alone. Preserve
    // the veto so neither the worker nor benchmark expands this into a whole-pack download.
    if (seasons.size > 1) return { selectedFileIndexes: [], rejectedFileIndexes: selected, seasonTie: selected }
  }
  return seasonallySafeFileIndexes(names, selected, episodes, opts)
}

/**
 * A whole-pack fallback is a liveness tool, never permission to override a contradictory
 * filename/path selection from another target sharing this swarm.
 *
 * @param {Array<{ selectionVetoed?: boolean } | null | undefined>} selections
 */
export function seasonalWholePackFallbackIsSafe (selections) {
  return !(selections || []).some((selection) => !!selection?.selectionVetoed)
}

/** An extra file numbered by its kind alone after the parent's name: `Clannad - S01OVA02`, `Haiyore! Nyaruko-san OVA 1`. */
const PLACE_NUMBERED = /^(.*?)[\s._-]*(?:S(\d{1,2})[\s._-]*)?(?:OVA|OAD|OAV|SP|Specials?)[\s._-]*0*(\d{1,2})(?:v\d)?$/i
const PLACE_KIND_WORD = /(?:^|[^a-z])(?:S\d{1,2})?(?:OVA|OAD|OAV|SP|Specials?)(?:[^a-z]|$)/i
/** A tag group closing a file name (`(BD 1920x1080p AVC FLAC)`, `[A3E1F426]`), or a group's opening it (`[Judas]`). */
const TAG_GROUPS = /^(?:\s*\[[^\]]*\])+|(?:\s*[[(][^\])]*[\])])+\s*$/g

/**
 * The one file a one-episode extra's place among its parent's AniDB specials names (`parentSpecialPlace`), in a folder numbering the
 * parent's extras by place alone (`[Judas] Clannad S1/Extras/[Judas] Clannad - S01OVA01..02`: CLANNAD's second special, Tomoyo-hen, is
 * `S01OVA02`). Every condition holds, or none is read:
 * - each file of the run states the parent's own name, an extra kind and a number, and nothing more (no file names another work);
 * - the folder's other videos are the parent's plain episodes (no kind word); a kind-numbered file under another name sets the folder aside;
 * - the run numbers 1 to N, once each, N the parent's count of specials;
 * - every season the path or the file states is the parent's own (`Clannad S2/Extras/S02OVA02` is After Story's, Kyou-hen);
 * - exactly one folder qualifies.
 * Returns the file index, else null.
 *
 * @param {string[]} names
 * @param {any} target
 * @returns {number | null}
 */
export function parentSpecialPlaceFile (names, target) {
  const place = target?.episodeTitles?.parentSpecialPlace
  if (!place || !(Number(place.place) >= 1) || !(Number(place.count) >= Number(place.place)) || Number(target?.episodes) !== 1 ||
    Number(target?.nextEpisode) !== 1) return null
  const parent = relatedOf(target).find((relation) => Number(relation?.id) === Number(place.parentAnilistId))
  const parentNames = new Set(titlesOf(parent).map(foldAlnum).filter((name) => name.length >= 3))
  if (!parentNames.size) return null
  const season = Number(place.season) > 0 ? Number(place.season) : null
  /** @type {Map<string, number[]>} */
  const folders = new Map()
  names.forEach((name, index) => {
    if (!isVideoFilePath(name)) return
    const folder = name.slice(0, name.lastIndexOf('/') + 1)
    folders.set(folder, [...(folders.get(folder) || []), index])
  })
  const hits = []
  for (const [folder, indexes] of folders) {
    const run = []
    let foreign = false
    for (const index of indexes) {
      const leaf = (filePathSegments(names[index]).at(-1) || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/_/g, ' ')
      const reading = PLACE_NUMBERED.exec(leaf.replace(TAG_GROUPS, '').trim())
      // A file naming an extra any other way (`Show OVA 2 - Title`, `Show W OVA 2`) numbers the parent's extras its own way.
      if (!reading && PLACE_KIND_WORD.test(leaf)) { foreign = true; break }
      if (!reading) continue
      if (!parentNames.has(foldAlnum(reading[1]))) { foreign = true; break }
      run.push({ index, number: Number(reading[3]), season: reading[2] != null ? Number(reading[2]) : null })
    }
    if (foreign || !run.length) continue
    const numbers = run.map(({ number }) => number).sort((a, b) => a - b)
    if (numbers.length !== Number(place.count) || numbers.some((number, i) => number !== i + 1)) continue
    const folderSeasons = filePathSegments(folder).flatMap((segment) => {
      const seasons = explicitDirectorySeasons(segment)
      return seasons.length === 1 ? seasons : []
    })
    const stated = [...folderSeasons, ...run.map(({ season }) => season).filter((value) => value != null)]
    if (stated.some((value) => value !== season)) continue
    hits.push(run.find(({ number }) => number === Number(place.place)).index)
  }
  return hits.length === 1 ? hits[0] : null
}

/**
 * The doubts a place-numbered extra's file (`parentSpecialPlaceFile`) settles: which work the parent's name before the kind and number
 * means, and so which extra the file is; and which season a package naming several (`Seasons 1-2 + OVAs`) means for an unsuffixed extra,
 * the place file's folder stating none but the parent's own; and whether a file under the package's notes folder (`Extras/`) is the
 * extra's, as the parent-pack proofs settle it (`benchmarkVerifier.js` `unproven_extra_marker`). Never a conflict, a numbering, year,
 * safety or selection doubt.
 */
export const PARENT_SPECIAL_PLACE_SETTLES = new Set([
  ...['unqualified_head', 'extra_identity', 'alias_ownership', 'work_context_identity', 'path_context_identity', 'season_for_unsuffixed_target']
    .flatMap((doubt) => ['candidate_', 'manifest_', 'selected_file_'].map((scope) => `${scope}unproven_${doubt}`)),
  'selected_file_unproven_extra_marker',
  'selected_file_identity_or_episode_unproven'
])

/**
 * A proof of a place-numbered extra's file (`parentSpecialPlaceFile`) that keeps no conflict, no unsafe torrent and no doubt the
 * place does not settle (`PARENT_SPECIAL_PLACE_SETTLES`).
 * @param {any} proof
 */
export function parentSpecialPlaceSettles (proof) {
  return proof?.verdict === 'verified' || (proof?.verdict === 'ambiguous' && !proof.conflicts?.length &&
    proof.torrentSafety?.verdict !== 'rejected' && (proof.uncertainties || []).every((doubt) => PARENT_SPECIAL_PLACE_SETTLES.has(doubt)))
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
  const files = filesOf(manifest)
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
  const videoIndexes = files.flatMap((file, index) => isVideoFilePath(fileName(file)) ? [index] : [])
  // The file at a place holds the provider's path, either path ending in the other.
  const holdsHint = (index) => {
    const path = normalizedFilePath(fileName(files[index]))
    return path === hintPath || path.endsWith(`/${hintPath}`) || hintPath.endsWith(`/${path}`)
  }
  const matchingIndexes = videoIndexes.filter(holdsHint)
  if (matchingIndexes.length !== 1) {
    return {
      selectedFileIndexes: [],
      usedFileIndexHint: false,
      fileIndexHintStatus: matchingIndexes.length ? 'ambiguous_provider_path' : 'provider_path_not_in_manifest'
    }
  }
  const selectedIndex = matchingIndexes[0]
  const fileIndexHintStatus = holdsHint(hint.index) ? 'path_confirmed_raw_index'
    : holdsHint(videoIndexes[hint.index]) ? 'path_confirmed_video_index' : 'path_confirmed_index_coordinate_mismatch'
  return { selectedFileIndexes: [selectedIndex], usedFileIndexHint: true, fileIndexHintStatus }
}

/**
 * A provider path is useful delivery guidance only while it survives the same package and
 * frozen-oracle checks as a filename-derived choice. If it points at a wrong season, a film,
 * or a separately named sibling, fall back to ordinary eligible files; when there are none,
 * preserve an explicit veto rather than selecting every video in the swarm.
 *
 * @param {{ files?: Array<{path?: string, name?: string, length?: number}>, infoHash?: string, name?: string } | Array<{path?: string, name?: string, length?: number}> | null | undefined} manifest
 * @param {{ wantedEpisodes?: Array<number | string>, extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number | null, fileIndexHints?: Array<{ index: number, path?: string, source?: string }> }} intent
 * @param {{ target?: any, candidate?: { title?: string, infoHash?: string, isPack?: boolean } }} [opts]
 * @returns {{ selectedFileIndexes: number[], rejectedFileIndexes: number[], selectionVetoed: boolean, usedFileIndexHint: boolean, fileIndexHintStatus: string, providerHintRejected?: boolean }}
 */
export function seasonalManifestIntentFileSelection (manifest, intent, opts = {}) {
  const files = filesOf(manifest)
  if (opts.candidate) {
    opts = { ...opts, candidate: { ...opts.candidate,
      isPack: !!opts.candidate.isPack || !!releaseSeasonSpan(opts.candidate.title || '') ||
        files.filter(file => isVideoFilePath(fileName(file))).length > 1 } }
  }
  const names = files.map(fileName)
  const selectionOpts = {
    extrasTarget: !!intent?.extrasTarget && (!opts.target || seasonalTargetIsExtra(opts.target)),
    extrasKind: intent?.extrasKind || null,
    seasonHint: intent?.seasonHint,
    target: opts.target,
    targetTitles: [...titlesOf(opts.target), ...(opts.target?.rawSearchTitles || [])],
    // The torrent's own name: a film batch says so there (`{Film 1-6 Batch}`), its files may not (`seriesRunFileForFilm`).
    packName: opts.candidate?.title || manifest?.name || ''
  }
  const intentEpisodes = Array.isArray(intent?.wantedEpisodes) ? intent.wantedEpisodes : []
  // A later season in a pack numbered on from its direct prequel: its episode n is file P+n, and the local number n is the prequel's.
  // The verifier vetoes the local file; asking for the offset number here is what lets delivery find the right one.
  const continuousPack = opts.target && !selectionOpts.extrasTarget && intentEpisodes.length
    ? prequelContinuousPackMapping(opts.target, names,
      { headlines: [opts.candidate?.title, Array.isArray(manifest) ? null : manifest?.name] })
    : null
  const wantedEpisodes = continuousPack?.status === 'mapped' ? [continuousPack.packEpisode] : intentEpisodes
  const targetRequest = normalizeSeasonalTargetReference(opts?.target || intent)
  const hint = manifestFileIndexHintSelection(files, intent?.fileIndexHints)
  // The full manifest oracle on a selection of this torrent's files.
  const proveFiles = (selectedFileIndexes) => verifyBenchmarkTorrentManifest(opts.candidate, opts.target,
    Array.isArray(manifest) ? { files } : manifest, { selectedFileIndexes, wholePackFallback: false, catalogReference: opts.catalogReference })
  // A selection the filename path proved, with the files it set aside.
  const chosen = (selectedFileIndexes, rejectedFileIndexes, rest = {}) => ({ ...rest, selectedFileIndexes, rejectedFileIndexes, selectionVetoed: false,
    usedFileIndexHint: false, fileIndexHintStatus: hint.fileIndexHintStatus })
  if (!hint.usedFileIndexHint) {
    const filenameSelection = seasonalWantedFileSelection(names, wantedEpisodes, selectionOpts)
    let filenameVerified = false
    // The numbers naming the target's one key: its own, mapped, absolute or TV-slot number, or its continuous pack number.
    const keyNumbers = new Set([opts.target?.nextEpisode, opts.target?.mappedEpisode, opts.target?.absoluteEpisode,
      opts.target?.tvSlotEpisode, continuousPack?.status === 'mapped' ? continuousPack.packEpisode : null].map(Number))
    if (wantedEpisodes.length && wantedEpisodes.every((episode) => keyNumbers.has(Number(episode))) &&
      filenameSelection.selectedFileIndexes.length > 1 && opts.target && opts.candidate) {
      // A numbered interview or alternate cut can resemble the requested episode. Narrow only when exactly one file proves the entire
      // target independently; duplicate valid encodes and multi-episode requests retain their ambiguity.
      const proofs = filenameSelection.selectedFileIndexes.map(index => ({ index, proof: proveFiles([index]) }))
        .filter(({ proof }) => proof.verdict === 'verified')
      // Of the files proving it, one stating the episode alone beats one stating a range holding it (`- 01-12`: a clip or a
      // compilation), and one whose own name proves the target beats one proven only by its folder or a settle (`Hamatora -
      // 04` or `Radiant - 04`, the prequel's name, beside `Re_Hamatora - 04` or `Radiant 2 - 04`): only those are delivered.
      const single = proofs.filter(({ index }) => !releaseEpisodeSpan(names[index].split('/').pop(), selectionOpts.targetTitles) &&
        episodesFromFileName(names[index], { target: opts.target }).length === 1)
      // Nor is a file under a tenth of the largest one proving the key an episode of it (a 10 MB clip beside 900 MB episodes);
      // nor, of the rest, one named as another with words after it (`Show - 05 - Clean ED` beside `Show - 05`).
      // A twin whose words after the other's name name a kind of cut (`- 05 - Making` beside `- 05`) is that cut, whatever its size.
      const proving = single.length ? single : proofs
      const cuts = proving.filter(({ index }) => wordsNameExtraKind(twinTail(names[index], proving.map((proof) => names[proof.index]))))
      const plain = cuts.length && cuts.length < proving.length ? proving.filter((proof) => !cuts.includes(proof)) : proving
      const largest = Math.max(0, ...plain.map(({ index }) => Number(files[index]?.length) || 0))
      const sized = plain.filter(({ index }) => !(Number(files[index]?.length) * 10 < largest))
      const untailed = sized.filter(({ index }) => !plainTwinTail(names[index], sized.map((proof) => names[proof.index])))
      const ranked = untailed.length ? untailed : sized
      const named = ranked.filter(({ proof }) => [proof.selectedFiles[0]?.verification?.pathVerification,
        proof.selectedFiles[0]?.verification?.basenameVerification].some((reading) => reading?.verdict === 'verified'))
      const preferred = (named.length ? named : ranked).map(({ index }) => index)
      const proven = preferred.length < proofs.length ? preferred : proofs.map(({ index }) => index)
      if (proven.length === 1 || preferred.length < proofs.length) {
        filenameSelection.rejectedFileIndexes.push(...filenameSelection.selectedFileIndexes.filter(index => !proven.includes(index)))
        filenameSelection.selectedFileIndexes = proven
      }
    }
    if (filenameSelection.selectedFileIndexes.length && opts.target && opts.candidate) {
      const verification = proveFiles(filenameSelection.selectedFileIndexes)
      filenameVerified = verification.verdict === 'verified'
      // Only a selected file's own contradiction (`selected_file_*`, `delivery_selected_*`) rejects the choice: a torrent-level one (its
      // name, its catalog row, its hash) says nothing of which of its files is the target's, and still refuses the delivery in the
      // verifier. Path-only callers do not have file lengths yet: a missing length is no contradiction there.
      const contradicts = verification.conflicts.some(conflict => /^(?:selected_file|delivery_selected)_/.test(conflict) &&
        !(conflict === 'delivery_selected_video_has_invalid_length' && filenameSelection.selectedFileIndexes.every(index => files[index]?.length == null)))
      if (contradicts) {
        // A local episode number can point into the wrong season of an absolute batch. Remove contradicted choices before trying frozen
        // alternatives; recovery below still requires one fully verified replacement file.
        filenameSelection.rejectedFileIndexes.push(...filenameSelection.selectedFileIndexes)
        filenameSelection.selectedFileIndexes = []
      }
    }
    // Files stating the episode in several seasons (`Season 1/S01E01`, `Season 2/S02E01`) for a target with no frozen season: the
    // one file the full oracle proves on its own is the target's (its own name states the season the target is).
    if (!filenameVerified && filenameSelection.seasonTie && opts.target && opts.candidate) {
      const proven = filenameSelection.seasonTie.filter((index) => proveFiles([index]).verdict === 'verified')
      if (proven.length === 1) return chosen(proven, filenameSelection.rejectedFileIndexes.filter((index) => index !== proven[0]))
    }
    // The resolver reports the catalog episode, which need not be the number
    // printed inside a batch. Try frozen mapping alternatives only when the
    // original intent found nothing safe, and require one independently proven file.
    // An extra's key counted on past its one serial parent's run (`Show - 13`, the OVA after 12 episodes) is read as a plain number.
    const parents = selectionOpts.extrasTarget ? relatedOf(opts.target).filter((relation) => ['PREQUEL', 'PARENT'].includes(relation?.relationType) &&
      ['TV', 'TV_SHORT', 'ONA'].includes(formatOf(relation))) : []
    const parentCounted = parents.length === 1 && Number(parents[0].episodes) > 0 ? Number(parents[0].episodes) + Number(opts.target?.nextEpisode) : null
    if (!filenameVerified && opts.target && opts.candidate && (!selectionOpts.extrasTarget || parentCounted)) {
      // A folder's own numbering convention (`packNumberingOffsets`) names the file of the target's key too.
      const packEpisodes = names.filter(isVideoFilePath).flatMap((name) => (packNumberingOffsets(opts.target, names, name) || [])
        .map((offset) => Number(opts.target.nextEpisode) + offset))
        .filter((value, index, all) => all.indexOf(value) === index)
      // The key's other counts (`weeklyRelease.counted`: AniList's chain count numbered on to it, ani.zip's absolute), which the
      // oracle places by the release date; the numbers counted on (`countedOnNumbers`) stand with no schedule too.
      const alternatives = [...new Set(selectionOpts.extrasTarget ? [parentCounted] : [opts.target.mappedEpisode, opts.target.absoluteEpisode, opts.target.tvSlotEpisode,
        ...countedOnNumbers(opts.target), ...(opts.target.weeklyRelease?.counted || []).map((count) => count.number), ...packEpisodes])]
        .filter(value => Number.isInteger(value) && value > 0 && !wantedEpisodes.includes(value))
      // Each alternative is tried on its own: exactly one file, independently proven, is delivered.
      const alternativeOpts = selectionOpts.extrasTarget ? { ...selectionOpts, extrasTarget: false, extrasKind: null } : selectionOpts
      const proven = alternatives.map((value) => seasonalWantedFileSelection(names, [value], alternativeOpts))
        .filter((mapped) => mapped.selectedFileIndexes.length === 1 && proveFiles(mapped.selectedFileIndexes).verdict === 'verified')
      if (new Set(proven.map((mapped) => mapped.selectedFileIndexes[0])).size === 1) {
        return chosen(proven[0].selectedFileIndexes, [...new Set([...filenameSelection.rejectedFileIndexes, ...proven[0].rejectedFileIndexes])], proven[0])
      }
    }
    // A release naming the target by an own title's season (`[DB] Tokyo Ghoul:re 2nd Season` of `Tokyo Ghoul:re 2`, TVDB's season 3)
    // numbers its files in that season: they are read so, and exactly one file, independently proven, is delivered.
    const ownSeason = !filenameVerified && opts.target && opts.candidate && !selectionOpts.extrasTarget
      ? [opts.candidate.title, Array.isArray(manifest) ? null : manifest?.name].map((name) => ownTitleSeasonNamed(name || '', opts.target)).find((season) => season != null) : null
    if (ownSeason != null && ownSeason !== Number(selectionOpts.seasonHint)) {
      const own = seasonalWantedFileSelection(names, wantedEpisodes, { ...selectionOpts, seasonHint: ownSeason })
      if (own.selectedFileIndexes.length === 1 && proveFiles(own.selectedFileIndexes).verdict === 'verified') {
        return chosen(own.selectedFileIndexes, [...new Set([...filenameSelection.rejectedFileIndexes, ...own.rejectedFileIndexes])], own)
      }
    }
    // A one-episode extra no name proves, in its parent's extras folder numbered by place alone (`[Judas] Clannad S1/Extras/... S01OVA02`):
    // the file at its place among the parent's AniDB specials by air date (`parentSpecialPlaceFile`), when the full oracle keeps no doubt
    // but which work the parent's name there means (`parentSpecialPlaceSettles`).
    const placed = !filenameVerified && selectionOpts.extrasTarget && opts.target && opts.candidate ? parentSpecialPlaceFile(names, opts.target) : null
    if (placed != null && parentSpecialPlaceSettles(proveFiles([placed]))) {
      return chosen([placed], names.flatMap((name, index) => isVideoFilePath(name) && index !== placed ? [index] : []), { parentSpecialPlace: true })
    }
    // A multi-episode extra numbered as a run of its own (`Carnival Phantasm/[DB]Carnival Phantasm_-_01`, its specials beside it or in
    // `Extras/`): when the extra's reading proved nothing, the plain numbered selection, of which exactly one file the full oracle
    // proves alone. A one-episode extra keeps its kind's reading: a plain `- 01` beside it is its parent's episode 1; so does any extra in
    // its parent's pack (`extraParentPack`: more plain numbers than the extra has episodes).
    const root = torrentRootFolder(names)
    const parentPack = selectionOpts.extrasTarget && opts.target &&
      extraParentPack(names, (index) => root ? names[index].slice(root.length + 1) : names[index], wantedEpisodes, opts.target)
    if (!filenameVerified && selectionOpts.extrasTarget && !parentPack && Number(opts.target?.episodes) > 1 && opts.target && opts.candidate) {
      const plainSelection = seasonalWantedFileSelection(names, wantedEpisodes, { ...selectionOpts, extrasTarget: false, extrasKind: null })
      const proven = plainSelection.selectedFileIndexes.filter((index) => proveFiles([index]).verdict === 'verified')
      if (proven.length === 1) {
        return chosen(proven, [...new Set([...filenameSelection.rejectedFileIndexes, ...plainSelection.rejectedFileIndexes,
          ...plainSelection.selectedFileIndexes])].filter((index) => index !== proven[0]))
      }
    }
    // A torrent holding a single video has nothing else to deliver: when the filename reader finds no episode in it (a film, a
    // four-digit episode), reads the requested one or the file states a range holding it (`- 376-377`), it is selected whenever the
    // full manifest oracle proves it for the requested episode. Never turn an empty multi-episode selection or a multi-video pack into
    // this fallback, nor a file the reader rejected with no number or read only another episode in (`White Album 2 - 07` for episode
    // 4).
    const videoIndexes = names.flatMap((name, index) => isVideoFilePath(name) ? [index] : [])
    // A prologue key a group numbers `00` (`prologueFirstKey`), which no number asked for reads: the one video the oracle proves alone.
    // Where the number asked for read files that proved nothing (`1x01`, `Ep01`: TVDB's S01E01, the key after the prologue), only a
    // file in the prologue's slot (`1x00`, `Ep00`, `- 00`) or spelling the key's own title is tried.
    if (!filenameVerified && prologueFirstKey(opts.target) && opts.candidate && videoIndexes.length > 1) {
      const slot = filenameSelection.selectedFileIndexes.length ? videoIndexes.filter((index) => prologueSlotPath(names[index], opts.target))
        : videoIndexes.length <= MOVIE_PROOF_LIMIT ? videoIndexes : []
      const proven = slot.filter((index) => proveFiles([index]).verdict === 'verified')
      if (proven.length === 1) return chosen(proven, videoIndexes.filter((index) => index !== proven[0]))
    }
    const movie = formatOf(opts.target) === 'MOVIE'
    const onlyWork = (movie || Number(opts.target?.episodes) === 1) && Number(opts.target?.nextEpisode) === 1
    const only = names[videoIndexes[0]] || ''
    const read = episodesFromFileName(only, selectionOpts.extrasTarget ? { allowContentExtras: true } : { target: opts.target })
    const fileSpan = releaseEpisodeSpan(only.split(/[\\/]/).pop(), selectionOpts.targetTitles)
    const holds = (lo, hi) => wantedEpisodes.some((episode) => episode >= lo && episode <= hi)
    if (!filenameSelection.selectedFileIndexes.length && videoIndexes.length === 1 && wantedEpisodes.length <= 1 && opts.candidate &&
        (onlyWork || (read.length ? read.some((episode) => holds(episode, episode)) : !filenameSelection.rejectedFileIndexes.length) ||
          (fileSpan && holds(fileSpan.lo, fileSpan.hi)) || (prologueFirstKey(opts.target) && holds(1, 1))) &&
        proveFiles(videoIndexes).verdict === 'verified') return chosen(videoIndexes, [])
    const folder = (index) => names[index].slice(0, names[index].lastIndexOf('/') + 1)
    if (!filenameSelection.selectedFileIndexes.length && movie && Number(opts.target?.nextEpisode) === 1 && opts.candidate && videoIndexes.length > 1) {
      // A supplement by its folder (`Extras/`), by its own name's note (`- Documentary`, `[Menu]`, `- Trailer`) or as the feature's
      // name with words after it (`Show - Clean ED` beside `Show`) is no feature.
      const mainVideos = videoIndexes.filter(index => !pathIsDedicatedMovieSupplement(names[index]) && !extraMarkedPath(names[index], opts.target) &&
        !plainTwinTail(names[index], videoIndexes.map((other) => names[other])))
      // Of several such videos (a film beside its commercials and a special in folders of their own, or beside a related film
      // its own name sets apart), the one video the full oracle proves on its own is the feature; not one beside a video of its
      // folder no name explains (`Unrelated Movie.mkv`: a mixed pack).
      const apart = (feature) => mainVideos.every((index) => index === feature || folder(index) !== folder(feature) ||
        verifyBenchmarkCandidate({ title: names[index].split('/').pop() }, opts.target).verdict === 'contradicted')
      const proven = mainVideos.length === 1 ? mainVideos.filter((index) => proveFiles([index]).verdict === 'verified')
        : mainVideos.length <= MOVIE_PROOF_LIMIT ? mainVideos.filter((index) => proveFiles([index]).verdict === 'verified' && apart(index)) : []
      if (proven.length === 1) return chosen(proven, videoIndexes.filter(index => index !== proven[0]))
    }
    // A one-episode extra no number names in a package of many works (`Kuroko No Basket OVA/… OVA Would You Like To Chat.mkv` in a
    // franchise box): the one video whose own name the listing verifier proves the extra by, and the full oracle with it; not one
    // beside a video of its folder naming no work of the franchise (`Opaque.mkv`: a mixed pack).
    if (!filenameSelection.selectedFileIndexes.length && selectionOpts.extrasTarget && onlyWork && opts.candidate && videoIndexes.length > 1) {
      const proven = videoIndexes.filter((index) => verifyBenchmarkCandidate({ title: names[index].split('/').pop() }, opts.target).verdict === 'verified')
      if (proven.length === 1 && videoIndexes.every((index) => index === proven[0] || folder(index) !== folder(proven[0]) || namesFranchise(names[index], opts.target)) &&
          proveFiles(proven).verdict === 'verified') return chosen(proven, videoIndexes.filter(index => index !== proven[0]))
    }
    // Nothing chosen by name proves a series target: of the videos stating one of its key's numbers (its own, mapped, absolute,
    // counted-on or pack number), in a season the target is (no season stated, its frozen one, or its own: an own title's season,
    // `ownTitleSeasonNamed`, or its own part stated as one, `partSeason`: `2nd Season/GATE - 13` and `GATE S2/... S2 - 01` for `GATE
    // Part 2` key 1, which the selector's season veto set aside), the one the full oracle proves on its own is the target's file.
    // Never two proven, never a fan re-dub, credits or a supplement, never another stated season (`Rayearth 01-20/... S01E01` for
    // `Rayearth II`, TVDB's season 2: the oracle does not veto every stated season). An extra's numbers are its kind's to read (a
    // TV-slot `4` is no OVA's `- 04`), and a film keeps its feature's own proof above.
    if (!filenameVerified && opts.target && opts.candidate && !movie && !selectionOpts.extrasTarget && wantedEpisodes.length === 1 && videoIndexes.length > 1) {
      const keys = new Set([...wantedEpisodes, opts.target.nextEpisode, opts.target.mappedEpisode, opts.target.absoluteEpisode,
        continuousPack?.status === 'mapped' ? continuousPack.packEpisode : null, ...countedOnNumbers(opts.target),
        ...(opts.target.weeklyRelease?.counted || []).map((count) => count.number), ...names.filter(isVideoFilePath).flatMap((name) =>
          (packNumberingOffsets(opts.target, names, name) || []).map((offset) => Number(opts.target.nextEpisode) + offset))]
        .map(Number).filter((value) => Number.isInteger(value) && (value > 0 || (value === 0 && zeroEpisodeTarget(opts.target)))))
      const hinted = Number(selectionOpts.seasonHint)
      const published = releasePublishedAt(opts.candidate)
      const ownSeason = (segment, season) => season === hinted || ownTitleSeasonNamed(segment, opts.target) === season || partSeason(opts.target, season, published)
      const statedSeasons = (path) => filePathSegments(path).flatMap((segment, i, all) => {
        const seasons = i === all.length - 1 ? [seasonTokenFromReleaseTitle(segment.replace(/_/g, ' '))].filter(Boolean) : explicitDirectorySeasons(segment)
        return seasons.length === 1 ? [{ segment, season: seasons[0] }] : []
      })
      const inTargetSeason = (path) => !(hinted > 0) || statedSeasons(path).every(({ segment, season }) => ownSeason(segment, season))
      const keyed = videoIndexes.filter((index) => !pathIsDerivativeWork(names[index], selectionOpts.targetTitles) &&
        !pathIsDedicatedCredits(names[index], selectionOpts.targetTitles) && !pathIsSupplementaryContent(names[index], selectionOpts.targetTitles) &&
        !pathIsDedicatedNonEpisodeContent(names[index], selectionOpts.targetTitles) && inTargetSeason(names[index]) &&
        episodesFromFileName(names[index], { target: opts.target }).some((episode) => keys.has(episode)))
      const tried = keyed.length <= MOVIE_PROOF_LIMIT ? keyed : []
      const proven = tried.filter((index) => !filenameSelection.selectedFileIndexes.includes(index) || filenameSelection.selectedFileIndexes.length > 1)
        .filter((index) => proveFiles([index]).verdict === 'verified')
      if (proven.length === 1) return chosen(proven, videoIndexes.filter((index) => index !== proven[0]), { provenAlone: true })
    }
    return { ...filenameSelection, selectionVetoed: !filenameSelection.selectedFileIndexes.length && (filenameSelection.rejectedFileIndexes.length > 0 || !!targetRequest),
      usedFileIndexHint: false, fileIndexHintStatus: hint.fileIndexHintStatus }
  }

  const hintedStructural = seasonallySafeFileIndexes(names, hint.selectedFileIndexes, wantedEpisodes, selectionOpts)
  const target = opts?.target
  const candidateTitle = String(opts?.candidate?.title || '').trim()
  const infoHash = String(opts?.candidate?.infoHash || '').trim()
  const hintHasNoOracleConflict = !(hintedStructural.rejectedFileIndexes.length === 0 && target && candidateTitle) || !(verifyBenchmarkTorrentManifest(
    { title: candidateTitle, guid: opts.candidate?.guid, isPack: !!opts.candidate.isPack, ...(infoHash ? { infoHash } : {}) }, target,
    Array.isArray(manifest) ? { files } : manifest, { catalogReference: opts.catalogReference, selectedFileIndexes: hint.selectedFileIndexes,
      wholePackFallback: false, usedFileIndexHint: true, fileIndexHintStatus: hint.fileIndexHintStatus }).conflicts || []).length
  if (hintedStructural.rejectedFileIndexes.length === 0 && hintHasNoOracleConflict) {
    return { selectedFileIndexes: hintedStructural.selectedFileIndexes, rejectedFileIndexes: [], selectionVetoed: false, usedFileIndexHint: true,
      fileIndexHintStatus: hint.fileIndexHintStatus }
  }

  // Reuse the complete ordinary path, including oracle vetoes and verified mapped
  // episode/movie recovery. A rejected hint must not bypass those checks.
  // A rejected explicit provider path is positive contrary evidence even if its numbering
  // does not yield an ordinary filename candidate. Never turn that into a whole-pack grab.
  const filenameSelection = seasonalManifestIntentFileSelection(manifest, { ...intent, fileIndexHints: [] }, opts)
  return { ...filenameSelection, selectionVetoed: !filenameSelection.selectedFileIndexes.length, usedFileIndexHint: false,
    fileIndexHintStatus: 'unsafe_provider_path', providerHintRejected: true }
}

/**
 * Replay the torrent worker's selected-video set over an immutable torrent manifest.
 *
 * An empty, non-contradictory name match has the same semantics as
 * `WebTorrentClient.selectWantedFiles`: the client selects the whole torrent. The audit
 * records just its video subset (the user-facing delivery surface) plus `wholePackFallback`,
 * so a report cannot mistake that fallback for a clean single-file selection. An explicit
 * selection veto is different: it selects no video rather than broadening an unsafe choice.
 *
 * @param {import('./types.js').GrabTarget} target
 * @param {string} releaseTitle
 * @param {{ files?: Array<{path?: string, name?: string}> } | null | undefined} manifest
 * @param {{ format?: string | null, resolvedEpisode?: number | null, fileIndexHints?: Array<{ index: number, path?: string, source?: string }>, pubDate?: string | number | null, listingRow?: any }} [opts]
 * `listingRow`: the search row, for SeaDex's listing of the target's id it carries (`seadexProvenFileIndex`).
 * @returns {{ deliveryPlan: ReturnType<typeof seasonalDeliveryPlan>, selectedFileIndexes: number[], wholePackFallback: boolean, selectionVetoed?: boolean, usedFileIndexHint?: boolean, fileIndexHintStatus?: string, providerHintRejected?: boolean }}
 */
export function seasonalManifestDeliverySelection (target, releaseTitle, manifest, opts = {}) {
  const deliveryPlan = seasonalDeliveryPlan(target, releaseTitle, opts)
  if (!manifest) {
    return { deliveryPlan, selectedFileIndexes: [], wholePackFallback: false }
  }
  const names = (manifest.files || []).map(fileName)
  // Proof outside the name picks the file itself: the one the release index hash-proves as the target's episode, else the one video
  // spelling the episode's own title (`episodeTitleProof`); the verifier still judges it.
  const provenIndex = hashProvenFileIndex(target, manifest.infoHash, manifest.files || [], isVideoFilePath)
  const titled = provenIndex < 0 ? episodeTitleProofIndexes(names, target, String(releaseTitle || manifest.name || '')) : []
  if (provenIndex >= 0 || titled.length === 1) {
    return { deliveryPlan, selectedFileIndexes: [provenIndex >= 0 ? provenIndex : titled[0]], wholePackFallback: false,
      proofSelected: provenIndex >= 0 ? 'hash' : 'title' }
  }
  // The file SeaDex's listing for the target's id names as the key (`seadexProvenFileIndex`, the row's own `sourceFiles`).
  const seadexIndex = opts.listingRow ? seadexProvenFileIndex(opts.listingRow, target, manifest.files || []) : -1
  if (seadexIndex >= 0) return { deliveryPlan, selectedFileIndexes: [seadexIndex], wholePackFallback: false, proofSelected: 'seadex' }
  // An extra's file filed in its place among the parent's TVDB specials, the pack numbering them as TVDB does (`parentSlotFileIndex`).
  const slotIndex = parentSlotFileIndex(target, names, String(releaseTitle || manifest.name || ''))
  if (slotIndex >= 0) return { deliveryPlan, selectedFileIndexes: [slotIndex], wholePackFallback: false, proofSelected: 'parent_slot' }
  const intentSelection = seasonalManifestIntentFileSelection(manifest, deliveryPlan, {
    target,
    // The listing row's publication date: the verifier reads calendar facts against it.
    candidate: { title: releaseTitle, infoHash: manifest?.infoHash, guid: opts.candidateGuid, ...(opts.pubDate ? { pubDate: opts.pubDate } : {}),
      // The group's own listing rows a reading rests on (`groupListing`).
      ...(Array.isArray(opts.groupListing) ? { groupListing: opts.groupListing } : {}) },
    catalogReference: opts.catalogReference
  })
  const matches = intentSelection.selectedFileIndexes
  const selectionVetoed = intentSelection.selectionVetoed
  const videoIndexes = names.flatMap((name, index) => isVideoFilePath(name) ? [index] : [])
  return {
    deliveryPlan,
    selectedFileIndexes: matches.length ? matches : (selectionVetoed ? [] : videoIndexes),
    wholePackFallback: !selectionVetoed && matches.length === 0 && deliveryPlan.wantedEpisodes.length > 0 && videoIndexes.length > 1,
    ...(selectionVetoed ? { selectionVetoed: true } : {}),
    ...(intentSelection.parentSpecialPlace ? { parentSpecialPlace: true } : {}),
    ...(intentSelection.fileIndexHintStatus !== 'absent' ? { fileIndexHintStatus: intentSelection.fileIndexHintStatus } : {}),
    ...(intentSelection.usedFileIndexHint ? { usedFileIndexHint: true } : {}),
    ...(intentSelection.providerHintRejected ? { providerHintRejected: true } : {})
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
 * @param {{ selectedFileIndexes?: Iterable<number> | number[], infoHash?: string, catalogReferences?: Map<string, any> }} [opts]
 * `infoHash` is the worker's actual torrent hash when `manifest` is a files array;
 * it is never inferred from an intent. Catalog references are keyed by mediaId:episode.
 * @returns {{ mappings: Array<{ fileIndex: number, targetMediaId: number, targetEpisode: number }>, suppressed: Array<{ targetMediaId: number, targetEpisode: number, reason: string, fileIndexes?: number[] }> }}
 */
export function seasonalManifestTargetFileMappings (manifest, intents, opts = {}) {
  const files = filesOf(manifest)
  const selectedFileIndexes = opts?.selectedFileIndexes
  const selected = new Set(selectedFileIndexes && typeof selectedFileIndexes[Symbol.iterator] === 'function'
    ? [...selectedFileIndexes].map(Number).filter((index) => Number.isInteger(index) && index >= 0) : [])
  const rawIntents = Array.isArray(intents) ? intents : []
  const names = files.map(fileName)
  // The worker's actual torrent identity, and the manifest the runtime proofs read.
  const actualHash = normalizedInfoHash(Array.isArray(manifest) ? opts.infoHash : manifest?.infoHash)
  const runtimeManifest = { infoHash: actualHash, name: Array.isArray(manifest) ? undefined : manifest?.name, files }
  /** @type {Array<{ fileIndex: number, targetMediaId: number, targetEpisode: number }>} */
  const claims = []
  /** @type {Array<{ targetMediaId: number, targetEpisode: number, reason: string, fileIndexes?: number[] }>} */
  const suppressed = []

  for (const intent of rawIntents) {
    const target = normalizeSeasonalTargetReference(intent)
    if (!target) continue // Targetless legacy cache may still download, never certify local.
    const catalogReference = opts.catalogReferences?.get(`${target.targetMediaId}:${target.targetEpisode}`)
    const extraProof = intent?.extrasTarget ? normalizeSeasonalRuntimeProof(intent.runtimeProof, target) : null
    if (intent?.extrasTarget && (!extraProof || String(extraProof.target?.format).toUpperCase() !== 'ONA' ||
        seasonalTargetIsExtra(extraProof.target))) {
      const proof = extraProof
      const allowed = proof ? allowedSearchEpisodes(proof.target) : []
      const requested = intent.wantedEpisodes
      const validIntent = Array.isArray(requested) && requested.length > 0 &&
        requested.every(episode => Number.isInteger(episode) && episode > 0 && allowed.includes(episode)) &&
        intent.wholePackFallback !== true
      const catalogProof = proof && readCatalogReference(catalogReference, proof.candidate, proof.target, { infoHash: actualHash, files })
      const referenceMatched = catalogProof?.status === 'matched'
      const soleVideoIndex = files.flatMap((file, index) => isVideoFilePath(names[index]) ? [index] : [])
      const unnumberedStandaloneExtra = ['OVA', 'ONA'].includes(formatOf(proof?.target)) &&
        Number(proof?.target?.episodes) === 1 && Number(proof?.target?.nextEpisode) === 1 && soleVideoIndex.length === 1
      // A selector hint or candidate hash cannot stand in for the worker's actual torrent identity. Consider every video so duplicate
      // target files still veto. Filter impossible episode labels first: the full oracle walks the manifest, so running it for every
      // unrelated episode in a large pack would be quadratic. A target can allow both seasonal and absolute episode labels. The worker
      // may only claim files for the numbering actually requested by this stage intent; the other allowed label is not a duplicate of
      // the requested one.
      const catalogEpisode = catalogProof?.episodeProof
      const owned = proof && validIntent && referenceMatched && actualHash === proof.candidate.infoHash
        ? files.flatMap((file, index) => isVideoFilePath(names[index]) &&
          (proof.target.format === 'MOVIE' ||
            episodesFromFileName(names[index].replace(/\\/g, '/').split('/').at(-1), { allowContentExtras: true })
              .some(episode => requested.includes(episode) && episode > 0) ||
            (unnumberedStandaloneExtra && index === soleVideoIndex[0]) ||
            (catalogEpisode?.status === 'matched' && catalogEpisode.fileIndex === index &&
              catalogEpisode.filePath === names[index] && catalogEpisode.fileLength === file?.length)) &&
          verifySeasonalRuntimeFileMapping(proof.candidate, proof.target, runtimeManifest, index, { catalogReference }).verdict === 'verified' ? [index] : []) : []
      if (owned.length === 1 && selected.has(owned[0])) claims.push({ fileIndex: owned[0], ...target })
      else suppressed.push({ ...target, reason: owned.length > 1 ? 'multiple_explicit_target_files' : 'extra_target_requires_relation_proof',
        ...(owned.length > 1 ? { fileIndexes: owned } : {}) })
      continue
    }
    const wanted = stagedEpisodeNumbers(intent?.wantedEpisodes)
    if (!wanted.length) {
      suppressed.push({ ...target, reason: 'missing_wanted_episode' })
      continue
    }
    // `wantedEpisodeFileIndexes` has deliberate liveness fallbacks for extras. Never use a selector result alone as proof: a target
    // mapping requires an explicitly parsed episode number from this exact filename as well.
    const explicitSelected = seasonalWantedFileSelection(names, wanted, { seasonHint: intent?.seasonHint }).selectedFileIndexes
      .filter((index) => selected.has(index) && isVideoFilePath(names[index]) && episodesFromFileName(names[index]).some((episode) => wanted.includes(episode)))
    // Replay verified mapping/movie recovery with the same catalog evidence used
    // for selection, so a delivered file can become ready without a second policy.
    const proof = normalizeSeasonalRuntimeProof(intent?.runtimeProof, target)
    const continuousPack = proof ? prequelContinuousPackMapping(proof.target, names, { headlines: [proof.candidate.title, Array.isArray(manifest) ? null : manifest?.name] }) : null
    if (continuousPack?.status === 'mapped') {
      // The intent's local number names the prequel's file in this pack; only the offset
      // file can belong to the target, and only once the oracle below verifies it.
      explicitSelected.splice(0, explicitSelected.length, ...explicitSelected.filter(index =>
        episodesFromFileName(names[index]).includes(continuousPack.packEpisode)))
    }
    if (!explicitSelected.length && proof) {
      const mapped = actualHash === proof.candidate.infoHash
        ? seasonalManifestIntentFileSelection(runtimeManifest, intent, { target: proof.target, candidate: proof.candidate, catalogReference })
        : { selectedFileIndexes: [] }
      if (mapped.selectedFileIndexes.length === 1 && selected.has(mapped.selectedFileIndexes[0]) && verifyBenchmarkTorrentManifest(proof.candidate, proof.target,
        runtimeManifest, { selectedFileIndexes: mapped.selectedFileIndexes, catalogReference }).verdict === 'verified') explicitSelected.push(mapped.selectedFileIndexes[0])
    }
    // A primary ONA uses ordinary episode selection, but its worker mapping still needs the same work/season/file proof as the
    // benchmark. A filename number alone can belong to a sibling ONA in a shared pack.
    if (proof && String(proof.target?.format).toUpperCase() === 'ONA' && !seasonalTargetIsExtra(proof.target)) {
      // Unselected files the oracle would also prove for this episode still veto: a pack holding two of them does not say which one is
      // the target's. (A continuous pack's local number names the prequel's file instead.)
      const pool = continuousPack?.status === 'mapped' ? explicitSelected
        : [...new Set([...explicitSelected, ...names.flatMap((name, index) => isVideoFilePath(name) &&
          episodesFromFileName(name).some((episode) => wanted.includes(episode)) ? [index] : [])])]
      const owned = actualHash === proof.candidate.infoHash && intent.wholePackFallback !== true
        ? pool.filter(index => verifySeasonalRuntimeFileMapping(proof.candidate, proof.target, runtimeManifest, index, { catalogReference }).verdict === 'verified') : []
      explicitSelected.splice(0, explicitSelected.length, ...(owned.length === 1 && !selected.has(owned[0]) ? [] : owned))
    }
    if (explicitSelected.length === 1) claims.push({ fileIndex: explicitSelected[0], ...target })
    else suppressed.push({ ...target, reason: explicitSelected.length ? 'multiple_explicit_target_files' : 'provider_only_or_unproven_file',
      ...(explicitSelected.length ? { fileIndexes: explicitSelected } : {}) })
  }

  // An AniList target is allowed to have exactly one literal file proof. The same target can arrive through both reset and
  // mapped/absolute numbering, and those two delivery intents may resolve to different files in a pack. Picking whichever finishes
  // first would make a wrong episode look ready, so suppress the target as a whole instead.
  // Claims grouped by `key`, in first-seen order.
  const groupBy = (list, key) => list.reduce((groups, claim) => groups.set(key(claim), [...(groups.get(key(claim)) || []), claim]), new Map())
  const targetKey = (claim) => `${claim.targetMediaId}:${claim.targetEpisode}`
  const targetUniqueClaims = []
  for (const targetClaims of groupBy(claims, targetKey).values()) {
    const fileIndexes = [...new Set(targetClaims.map((claim) => claim.fileIndex))]
    const [{ targetMediaId, targetEpisode }] = targetClaims
    // Repeated equivalent intents are harmless. Keep one deterministic claim for the later cross-target/file collision check.
    if (fileIndexes.length === 1) targetUniqueClaims.push(targetClaims[0])
    else suppressed.push({ targetMediaId, targetEpisode, reason: 'multiple_files_claimed_for_target', fileIndexes })
  }
  const mappings = []
  for (const [fileIndex, fileClaims] of groupBy(targetUniqueClaims, (claim) => claim.fileIndex)) {
    if (new Set(fileClaims.map(targetKey)).size === 1) mappings.push(fileClaims[0])
    else suppressed.push(...fileClaims.map(({ targetMediaId, targetEpisode }) => ({ targetMediaId, targetEpisode, reason: 'multiple_targets_claim_same_file', fileIndexes: [fileIndex] })))
  }
  return { mappings, suppressed }
}
