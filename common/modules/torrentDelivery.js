/**
 * Which files of a staged torrent download, and which of them a seasonal target may claim as its episode (port audit 6 N8).
 *
 * The app selects nothing on proof of its own (owner 2026-11-03 "Finder only in the API"). An AutoGrab stage carries the index
 * server's hand-off: the files its walk proved (`answer.selectedFiles`, `{ index, path }` in the torrent's own file order), passed as
 * `fileIndexHints` with `source: 'index'`. The worker takes exactly those files when each still sits at its index under the same
 * path, and only such a file, once done, is recorded as the target's episode. Without served files (a release queued by hand from
 * the search modal, or a hint the manifest contradicts) the wanted episodes are read off the file names (`wantedEpisodeFileIndexes`),
 * the way a pack has always been narrowed for playback; nothing selected that way is ever claimed for a target.
 *
 * Pure (no worker, no renderer state), so the worker, `stage()` and the selftests read the same rules.
 */
import { wantedEpisodeFileIndexes, episodesFromFileName } from './anime/episodeFromName.js'
import { isVideoFilePath } from './anime/videoFiles.js'

/** The one hint source the worker acts on: the index server's proven files. */
export const SERVED_FILE_HINT_SOURCE = 'index'

/** Fields only a delivery-aware caller (AutoGrab's served hand-off) sets; a hand stage derives the rest (`manualDeliveryOpts`). */
const CALLER_DELIVERY_FIELDS = ['extrasTarget', 'extrasKind', 'seasonHint', 'targetMediaId', 'targetEpisode', 'fileIndexHints']

/** @param {any} opts */
export function callerSetDeliveryOpts (opts) {
  return !!opts && typeof opts === 'object' && CALLER_DELIVERY_FIELDS.some((field) => opts[field] !== undefined)
}

const normalizedPath = (value) => String(value || '').replace(/\\/g, '/').replace(/^\/+/, '').trim().toLocaleLowerCase()

/**
 * The served file hints a stage may carry: `{ index, path, source: 'index' }`, deduplicated. Anything else (another source, a bare
 * number, a negative or fractional index) is dropped: a numeric index alone never selects a file.
 * @param {unknown} values
 * @returns {Array<{ index: number, path: string, source: 'index' }>}
 */
export function normalizeFileIndexHints (values) {
  if (!Array.isArray(values)) return []
  const seen = new Map()
  for (const raw of values) {
    if (!raw || typeof raw !== 'object') continue
    if (String(raw.source || '').trim().toLowerCase() !== SERVED_FILE_HINT_SOURCE) continue
    if (raw.index == null || (typeof raw.index === 'string' && !raw.index.trim())) continue
    const index = Number(raw.index)
    if (!Number.isInteger(index) || index < 0) continue
    const path = String(raw.path ?? '').trim()
    const key = `${index}\u0000${normalizedPath(path)}`
    if (!seen.has(key)) seen.set(key, { index, path, source: SERVED_FILE_HINT_SOURCE })
  }
  return [...seen.values()]
}

/**
 * The served hand-off's files as stage hints (`servedDelivery.js` `selectedFiles`: `{ index, path }`).
 * @param {Array<{ index: number, path?: string | null }> | null | undefined} selectedFiles
 */
export function servedFileIndexHints (selectedFiles) {
  return normalizeFileIndexHints((selectedFiles || []).map((f) => ({ index: f?.index, path: f?.path ?? '', source: SERVED_FILE_HINT_SOURCE })))
}

/**
 * The AutoGrab target a stage names (`targetMediaId` / `targetEpisode`), or null.
 * @param {any} value
 * @returns {{ targetMediaId: number, targetEpisode: number } | null}
 */
export function normalizeSeasonalTargetReference (value) {
  const mediaId = Number(value?.targetMediaId ?? value?.mediaId ?? value?.anilistId)
  const episode = Number(value?.targetEpisode ?? value?.episode ?? value?.nextEpisode)
  if (!Number.isInteger(mediaId) || mediaId <= 0 || !Number.isInteger(episode) || episode < 0) return null
  return { targetMediaId: mediaId, targetEpisode: episode }
}

/** @param {any} file */
const filePath = (file) => String(file?.path || file?.name || '')

/**
 * The served hints that still name this manifest: each hint's file exists at its index, is a video, and (when the hint states a
 * path) sits under that same path. All or nothing: one hint the manifest contradicts sets every hint aside.
 * @param {any[]} files the torrent's files, in its own order
 * @param {Array<{ index: number, path: string }>} hints
 * @returns {{ status: 'absent' | 'used' | 'path_mismatch', indexes: number[] }}
 */
export function servedHintIndexes (files, hints) {
  if (!hints?.length) return { status: 'absent', indexes: [] }
  const list = Array.isArray(files) ? files : []
  const indexes = []
  for (const hint of hints) {
    const file = list[hint.index]
    const path = filePath(file)
    if (!file || !isVideoFilePath(path)) return { status: 'path_mismatch', indexes: [] }
    if (hint.path && normalizedPath(hint.path) !== normalizedPath(path)) return { status: 'path_mismatch', indexes: [] }
    indexes.push(hint.index)
  }
  return { status: 'used', indexes: [...new Set(indexes)] }
}

/**
 * The files one stage intent downloads.
 * @param {any[]} files the torrent's files
 * @param {{ wantedEpisodes?: number[], fileIndexHints?: Array<{ index: number, path: string }>, extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number }} intent
 * @returns {{ selectedFileIndexes: number[], usedFileIndexHint: boolean, fileIndexHintStatus: 'absent' | 'used' | 'path_mismatch' }}
 */
export function intentFileSelection (files, intent) {
  const served = servedHintIndexes(files, normalizeFileIndexHints(intent?.fileIndexHints))
  if (served.status === 'used') return { selectedFileIndexes: served.indexes, usedFileIndexHint: true, fileIndexHintStatus: 'used' }
  const names = (Array.isArray(files) ? files : []).map(filePath)
  const selectedFileIndexes = wantedEpisodeFileIndexes(names, intent?.wantedEpisodes || [], {
    extrasTarget: !!intent?.extrasTarget,
    extrasKind: intent?.extrasKind || null,
    seasonHint: Number(intent?.seasonHint) > 0 ? Number(intent.seasonHint) : null
  })
  return { selectedFileIndexes, usedFileIndexHint: false, fileIndexHintStatus: served.status }
}

/**
 * The files a stage's targets may claim as their episode: only a served file (`servedHintIndexes` `used`) that is selected. One
 * served video is the target's; of several, the one whose name states the target's episode, when exactly one does. Anything else
 * claims nothing (it still downloads).
 * @param {any[]} files
 * @param {any[]} intents
 * @param {Iterable<number>} selected
 * @returns {Array<{ fileIndex: number, targetMediaId: number, targetEpisode: number }>}
 */
export function servedTargetFileMappings (files, intents, selected) {
  const chosen = new Set([...(selected || [])].map(Number))
  const out = []
  for (const intent of Array.isArray(intents) ? intents : []) {
    const target = normalizeSeasonalTargetReference(intent)
    if (!target) continue
    const served = servedHintIndexes(files, normalizeFileIndexHints(intent?.fileIndexHints))
    if (served.status !== 'used') continue
    const live = served.indexes.filter((index) => chosen.has(index))
    let owned = live.length === 1 ? live : []
    if (live.length > 1) {
      owned = live.filter((index) => episodesFromFileName(filePath(files[index]).split('/').at(-1) || '').includes(target.targetEpisode))
    }
    if (owned.length === 1) out.push({ fileIndex: owned[0], ...target })
  }
  return out
}

/** A season a title states (`Season 2`, `2nd Season`, `S2`), else null. @param {string} title */
function statedSeason (title) {
  const s = String(title || '')
  const m = s.match(/\bseason\s*0*(\d{1,2})\b/i) || s.match(/\b0*(\d{1,2})(?:st|nd|rd|th)\s+season\b/i) || s.match(/\bS0*(\d{1,2})\s*$/)
  const n = m ? Number(m[1]) : NaN
  return Number.isInteger(n) && n > 1 ? n : null
}

/** The extra kind a title ends in (`... OAD`, `... Special`), else the format's. @param {any} media */
function extrasKindOf (media) {
  for (const title of [media?.title?.romaji, media?.title?.english, ...(media?.synonyms || [])]) {
    const s = String(title || '')
    if (/[\s:_-]+mini(?:\s+anime)?\s*$/i.test(s)) return 'mini'
    if (/[\s:_-]+OADs?\s*$/i.test(s)) return 'oad'
    if (/[\s:_-]+ONAs?\s*$/i.test(s)) return 'ona'
    if (/[\s:_-]+OVAs?\s*$/i.test(s)) return 'ova'
    if (/[\s:_-]+specials?\s*$/i.test(s)) return 'special'
  }
  const format = String(media?.format || '').toUpperCase()
  return format === 'SPECIAL' ? 'special' : format === 'ONA' ? 'ona' : 'ova'
}

/**
 * `opts` for a release queued by hand (the search modal's "queue"): the extras and season hints the file-name selection reads, from
 * the AniList media alone, so a parent pack queued for an OVA picks the OVA's file and a two-season pack the stated season's. A caller
 * that set any delivery field (AutoGrab's served hand-off) is left exactly as it was. Never adds `targetMediaId` / `targetEpisode`:
 * a hand stage never claims a file for a target.
 * @param {{ media?: any, episode?: unknown } | null | undefined} search
 * @param {any} [opts]
 */
export function manualDeliveryOpts (search, opts) {
  if (callerSetDeliveryOpts(opts)) return opts
  const media = search?.media
  const format = String(media?.format || '').toUpperCase()
  if (!format) return opts
  const episodes = Number(media?.episodes)
  const parent = (media?.relations?.edges || []).some((e) => e?.relationType === 'PARENT')
  const extrasTarget = format === 'OVA' || format === 'SPECIAL' || (format === 'ONA' && (!(episodes >= 2) || parent))
  const season = extrasTarget ? null : [media?.title?.romaji, media?.title?.english].map(statedSeason).find((n) => n != null) ?? null
  const derived = {
    ...(extrasTarget ? { extrasTarget: true, extrasKind: extrasKindOf(media) } : {}),
    ...(season ? { seasonHint: season } : {})
  }
  return Object.keys(derived).length ? { ...(opts || {}), ...derived } : opts
}
