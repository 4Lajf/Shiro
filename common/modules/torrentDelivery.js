/**
 * Which files of a staged torrent download, and which of them a seasonal target may claim as its episode.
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
import { boundedTitles, filmFiles } from './anime/filmFile.js'
import { isVideoFilePath } from './anime/videoFiles.js'
import { provenSpan, spanHolds, catalogueSpan } from './anime/joinedFile.js'
import { HEX40 } from './lib/hash.js'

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
 * @returns {Array<{ index: number, path: string, source: 'index', span?: { first: number, last: number } }>}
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
    // What a joined file holds, in catalogue episodes (the app's own `span`, made by `servedFileIndexHints`), travels with its
    // hint, so the proof can keep it.
    const span = provenSpan(raw.span)
    if (!seen.has(key)) seen.set(key, { index, path, source: SERVED_FILE_HINT_SOURCE, ...(span ? { span } : {}) })
    else if (span && !seen.get(key).span) seen.get(key).span = span
  }
  return [...seen.values()]
}

/**
 * The served hand-off's files as stage hints (`servedDelivery.js` `selectedFiles`: `{ index, path }`, and `joined` on a file
 * that holds several episodes). The ONE place the server's `joined` is read: with the catalogue episode that was asked it
 * gives the file's span in catalogue episodes (joinedFile.js `catalogueSpan`), which travels on as the hint's `span`. Without
 * an asked episode (a release played or queued by hand, which claims no file for anything) no span is made.
 * @param {Array<{ index: number, path?: string | null, joined?: { place?: number, episodes?: number } | null }> | null | undefined} selectedFiles
 * @param {number | null} [askedEpisode] the catalogue episode the files were proved for
 */
export function servedFileIndexHints (selectedFiles, askedEpisode = null) {
  return normalizeFileIndexHints((selectedFiles || []).map((f) => ({ index: f?.index, path: f?.path ?? '', source: SERVED_FILE_HINT_SOURCE, span: catalogueSpan(f?.joined, askedEpisode) })))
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

/**
 * A delivery intent as the torrent cache stores it: without the live proof binding, and with no true/false in it, which the cache's
 * format doesn't have (encoding one logs a data corruption warning). `extrasTarget` is read back as a truth value, so 1 or absent says the
 * same; `isFilm` is 1 or 0, and absent only where the request did not say.
 * @param {any} intent
 */
export function storedDeliveryIntent ({ _seasonalProofBinding, extrasTarget, isFilm, ...stored }) {
  return { ...stored, ...(extrasTarget ? { extrasTarget: 1 } : {}), ...(isFilm == null ? {} : { isFilm: isFilm ? 1 : 0 }) }
}

/** What a request says of a film (anime/filmFile.js `filmMark`), as it is kept: only what is known. @param {any} said @returns {{ isFilm?: boolean, filmTitles?: string[] }} */
export function saidOfFilm (said) {
  if (said?.isFilm == null) return {}
  const filmTitles = said.isFilm ? boundedTitles(said.filmTitles) : []
  return { isFilm: !!said.isFilm, ...(filmTitles.length ? { filmTitles } : {}) }
}

/**
 * Whether two requests for one episode number can be for the same work. A film is asked for as episode 1, and so is the series in the same
 * pack: only one that does not say (saved by an older version) can be either. @param {any} a @param {any} b
 */
export const isSameWork = (a, b) => a?.isFilm == null || b?.isFilm == null || !!a.isFilm === !!b.isFilm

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
 * The files one stage intent downloads: the server's proven ones, else a film's own file (`isFilm`, anime/filmFile.js), else the episodes by
 * file name.
 * @param {any[]} files the torrent's files
 * @param {{ wantedEpisodes?: number[], fileIndexHints?: Array<{ index: number, path: string }>, extrasTarget?: boolean, extrasKind?: string | null, seasonHint?: number, isFilm?: boolean, filmTitles?: string[] }} intent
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
  const own = intent?.isFilm && !intent.extrasTarget ? filmFiles(Array.isArray(files) ? files : [], selectedFileIndexes, intent.filmTitles) : selectedFileIndexes
  return { selectedFileIndexes: own, usedFileIndexHint: false, fileIndexHintStatus: served.status }
}

/**
 * The files a stage's targets may claim as their episode: only a served file (`servedHintIndexes` `used`) that is selected. One
 * served video is the target's; of several, the one whose name states the target's episode, when exactly one does. Anything else
 * claims nothing (it still downloads).
 *
 * A file that holds several catalogue episodes carries what it holds (its hint's `span`, joinedFile.js) when the server stated it and the
 * target's episode lies inside: its name's number is then the file's, not an episode's, and is not read. Of several served files
 * the one whose span holds the target's episode is the target's, when exactly one does.
 * @param {any[]} files
 * @param {any[]} intents
 * @param {Iterable<number>} selected
 * @returns {Array<{ fileIndex: number, targetMediaId: number, targetEpisode: number, span?: { first: number, last: number } }>}
 */
export function servedTargetFileMappings (files, intents, selected) {
  const chosen = new Set([...(selected || [])].map(Number))
  const out = []
  for (const intent of Array.isArray(intents) ? intents : []) {
    const target = normalizeSeasonalTargetReference(intent)
    if (!target) continue
    const hints = normalizeFileIndexHints(intent?.fileIndexHints)
    const served = servedHintIndexes(files, hints)
    if (served.status !== 'used') continue
    const spanAt = (index) => hints.find((hint) => hint.index === index)?.span ?? null
    const live = served.indexes.filter((index) => chosen.has(index))
    let owned = live.length === 1 ? live : []
    if (live.length > 1) {
      const holding = live.filter((index) => spanHolds(spanAt(index), target.targetEpisode))
      owned = holding.length === 1
        ? holding
        : live.filter((index) => !spanAt(index) && episodesFromFileName(filePath(files[index]).split('/').at(-1) || '').includes(target.targetEpisode))
    }
    if (owned.length !== 1) continue
    const span = spanAt(owned[0])
    out.push({ fileIndex: owned[0], ...target, ...(spanHolds(span, target.targetEpisode) ? { span } : {}) })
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

/**
 * A release queued or played by hand from the search modal, with the delivery its /rank row carries (`row.delivery`:
 * Shiro's inspection of the row's file list against the episode, in answer.handoff's field names). Without it the
 * worker would pick a pack's files by name. Returns the stage's wanted episodes and options (the proven files as `fileIndexHints`, the
 * season and extras hints), and `paths` for playback (`servedPlaybackFile`); null when the row has no proven file.
 *
 * `target` (the show and episode of the window the row was picked in): the row's proven file is the server's statement for
 * exactly that show and episode, so the stage names them (`targetMediaId` / `targetEpisode`) and the engine writes the proof
 * when the file is done, as for an automatic download; a file that holds several episodes carries its span
 * (coordinator's ruling 2026-11-12: "it is the server's statement, not the viewer's claim"). Without `target`, and for a
 * row with no proven file (null here), nothing is named: a hand stage claims no file by itself.
 * @param {any} delivery
 * @param {{ mediaId?: number, episode?: number } | null} [target]
 * @returns {{ episodes: number[] | undefined, opts: Record<string, any>, paths: string[] } | null}
 */
export function rowDeliveryStage (delivery, target = null) {
  if (!delivery || typeof delivery !== 'object') return null
  const claim = normalizeSeasonalTargetReference(target)
  // (Index, path and source only: a span is made from the server's `joined` in `servedFileIndexHints` and nowhere else.)
  const own = normalizeFileIndexHints((Array.isArray(delivery.fileIndexHints) ? delivery.fileIndexHints : []).map((h) => ({ index: h?.index, path: h?.path, source: h?.source })))
  const proven = servedFileIndexHints(Array.isArray(delivery.selectedFiles) ? delivery.selectedFiles : [], claim?.targetEpisode ?? null)
  // The row's own hints keep their place; what a proven file holds is added to the hint of the same file.
  const spanAt = new Map(proven.filter((h) => h.span).map((h) => [h.index, h.span]))
  const fileIndexHints = (own.length ? own : proven).map((h) => (!h.span && spanAt.has(h.index) ? { ...h, span: spanAt.get(h.index) } : h))
  if (!fileIndexHints.length) return null
  const wanted = Array.isArray(delivery.wantedEpisodes) ? delivery.wantedEpisodes : delivery.deliveryPlan?.wantedEpisodes
  const episodes = (Array.isArray(wanted) ? wanted : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0)
  const seasonHint = Number(delivery.seasonHint)
  return {
    episodes: episodes.length ? episodes : undefined,
    opts: {
      fileIndexHints,
      ...(claim || {}),
      ...(Number.isInteger(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
      ...(delivery.extrasTarget === true ? { extrasTarget: true, extrasKind: delivery.extrasKind ?? null } : {})
    },
    paths: fileIndexHints.map((h) => h.path).filter(Boolean)
  }
}

/**
 * The delivery object for a torrent row queued by hand from the search modal when the row itself did not carry
 * `result.delivery`: checks the modal's `/rank` pick (`pick.btih` + `pick.selectedFiles`), then the episode's
 * served answer (`answer.delivered.hash` + `answer.selectedFiles` / `answer.handoff`), mirroring
 * `handQueueNzbSelection` for Usenet posts (item 11.26). Never invents file hints: returns null when neither
 * the row, the pick, nor the served answer proves files for this exact torrent hash.
 * @param {{ result?: any, pick?: any, answer?: any, episode?: unknown }} o
 */
export function handQueueTorrentDelivery ({ result, pick = null, answer = null, episode = null } = {}) {
  if (result?.delivery && rowDeliveryStage(result.delivery)) return result.delivery
  const hash = String(result?.hash || result?.infoHash || '').trim().toLowerCase()
  if (!HEX40.test(hash)) return null
  const ep = episode == null || episode === '' ? NaN : Number(episode)
  const wantedEpisodes = Number.isInteger(ep) && ep >= 0 ? [ep] : []
  if (pick && pick.via !== 'usenet' && pick.kind !== 'nzb' && String(pick.btih || '').trim().toLowerCase() === hash) {
    if (Array.isArray(pick.selectedFiles) && pick.selectedFiles.length) {
      return {
        selectedFiles: pick.selectedFiles,
        ...(wantedEpisodes.length ? { wantedEpisodes } : {})
      }
    }
  }
  if (answer?.delivered && answer.delivered.via !== 'usenet' && String(answer.delivered.hash || '').trim().toLowerCase() === hash) {
    if (Array.isArray(answer.selectedFiles) && answer.selectedFiles.length) {
      const handoff = answer.handoff && typeof answer.handoff === 'object' ? answer.handoff : {}
      return {
        ...handoff,
        selectedFiles: answer.selectedFiles,
        ...(handoff.wantedEpisodes || handoff.deliveryPlan?.wantedEpisodes || !wantedEpisodes.length ? {} : { wantedEpisodes })
      }
    }
  }
  return null
}

/**
 * The one video file a hand-played release's proven path names (`rowDeliveryStage` `paths`), or null: only when exactly one path is
 * served and exactly one file's path ends with it (a torrent's paths may carry its root folder). Anything else leaves playback to the
 * episode match it always used.
 * @param {Array<{ path?: string, name?: string }>} files @param {string[] | null | undefined} paths
 */
export function servedPlaybackFile (files, paths) {
  if (!Array.isArray(files) || !Array.isArray(paths) || paths.length !== 1) return null
  const want = normalizedPath(paths[0])
  if (!want) return null
  const hits = files.filter((f) => {
    const have = normalizedPath(f?.path || f?.name)
    return have === want || have.endsWith(`/${want}`)
  })
  return hits.length === 1 ? hits[0] : null
}

/**
 * Overlay the server's proven show/episode identity onto the unique playback file matched by `servedPlaybackFile`
 * (`MediaHandler.svelte#handleFiles`, item 11.42). Runs before `AnimeResolver` so a server-proven file skips
 * filename resolution and never sets `failed: true` (which would trigger PlayerPage's "could not tell which show"
 * prompt). Clears any stale `failed` flag from a prior cached guess or `parseObject`.
 * @param {any} file
 * @param {{ media?: any, episode?: number | null, span?: { first: number, last: number } | null }} proof
 * @returns {boolean}
 */
export function applyServedPlaybackProof (file, { media, episode = null, span = null } = {}) {
  if (!file || !media?.id) return false
  const validSpan = provenSpan(span)
  const ep = episode != null && episode !== '' && Number.isFinite(Number(episode)) ? Number(episode) : null
  const existingParse = file.media?.parseObject
  const parseObject = existingParse && typeof existingParse === 'object' ? { ...existingParse, failed: false } : undefined
  file.media = {
    ...(file.media || {}),
    media,
    ...(ep != null ? { episode: ep } : {}),
    ...(validSpan ? { episodeRange: validSpan } : {}),
    ...(parseObject ? { parseObject } : {}),
    seasonalRuntimeVerified: true,
    failed: false
  }
  if (file.failed) file.failed = false
  if (file.parseObject && typeof file.parseObject === 'object' && file.parseObject.failed) {
    file.parseObject = { ...file.parseObject, failed: false }
  }
  return true
}
