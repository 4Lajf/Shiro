/**
 * The message that hands a download to the engine ("stage"), made in one place for both systems' bridges.
 *
 * The desktop bridge (electron/src/preload/preload.js) passed on which episode the download is for, the server's proven
 * files and the proof run; the Android bridge (capacitor/src/preload/preload.js) passed on none of them, so on Android the
 * engine chose a pack's files by their names alone (half-built audit 2026-11-12, HB09; named 2026-11-10 as "our own gap on
 * Android"). Both bridges now send what this returns.
 *
 * The engine does the authoritative check of every field; this only keeps what cannot be meant from crossing the bridge
 * (`null` must not become 0; a file index alone selects nothing: the engine also needs the file at it to sit under the path).
 *
 * @param {any} id @param {string} hash @param {string} [path] @param {any} [episodes]
 * @param {{ extrasTarget?: boolean, extrasKind?: string, isFilm?: boolean, filmTitles?: string[], unattended?: boolean, targetMediaId?: any, targetEpisode?: any,
 *   seasonHint?: any, seasonalProofSessionId?: any, seasonalProofRunId?: any, fileIndexHints?: any } | null} [opts]
 * @returns {Record<string, any>}
 */
export function stageMessage (id, hash, path, episodes, opts) {
  const fileIndexHints = Array.isArray(opts?.fileIndexHints)
    ? [...new Map(opts.fileIndexHints.flatMap((value) => {
        if (!value || typeof value !== 'object') return []
        const source = String(value.source || '').trim().toLowerCase()
        if (source !== 'index') return []
        const rawIndex = value.index
        if (rawIndex == null || (typeof rawIndex === 'string' && !rawIndex.trim())) return []
        const index = Number(rawIndex)
        if (!Number.isInteger(index) || index < 0) return []
        const filePath = String(value.path ?? '').trim()
        // What a file of several catalogue episodes holds: the app's own span on the hint (torrentDelivery.js
        // `servedFileIndexHints` makes it; anime/joinedFile.js `provenSpan`, which the engine applies again).
        const first = Number(value.span?.first)
        const last = Number(value.span?.last)
        const span = value.span && Number.isInteger(first) && Number.isInteger(last) && first >= 0 && last > first ? { first, last } : null
        return [[`${source}\u0000${index}\u0000${filePath.toLocaleLowerCase()}`, { index, path: filePath, source, ...(span ? { span } : {}) }]]
      })).entries()].map(([, value]) => value)
    : []
  // (As the desktop bridge had it, to the letter: this commit changes what Android sends, not what the desktop sends.)
  const targetMediaId = Number(opts?.targetMediaId)
  const targetEpisode = Number(opts?.targetEpisode)
  const hasTargetReference = Number.isInteger(targetMediaId) && targetMediaId > 0 &&
    Number.isInteger(targetEpisode) && targetEpisode >= 0
  const seasonHint = Number(opts?.seasonHint)
  const normalizeProofToken = (value) => {
    const token = String(value || '').trim()
    return /^[A-Za-z0-9._:-]{8,160}$/.test(token) ? token : ''
  }
  const seasonalProofSessionId = normalizeProofToken(opts?.seasonalProofSessionId)
  const seasonalProofRunId = normalizeProofToken(opts?.seasonalProofRunId)
  const hasProofRun = !!(seasonalProofSessionId && seasonalProofRunId)
  return {
    id,
    hash,
    path,
    episodes,
    ...(opts?.extrasTarget ? { extrasTarget: true } : {}),
    ...(opts?.extrasKind ? { extrasKind: opts.extrasKind } : {}),
    // A film, asked for as episode 1, or none (anime/filmFile.js `filmMark`).
    ...(typeof opts?.isFilm === 'boolean' ? { isFilm: opts.isFilm } : {}),
    ...(opts?.isFilm === true && opts.filmTitles?.length ? { filmTitles: opts.filmTitles } : {}),
    // Who started it: a download the app started by itself (common/modules/torrent.js `stage`).
    ...(opts?.unattended === true ? { unattended: true } : {}),
    // Nobody is at this screen, but a viewer picked it, on their phone or TV.
    ...(opts?.askedByViewer === true ? { askedByViewer: true } : {}),
    ...(hasTargetReference ? { targetMediaId, targetEpisode } : {}),
    ...(Number.isFinite(seasonHint) && seasonHint > 0 ? { seasonHint } : {}),
    ...(hasProofRun ? { seasonalProofSessionId, seasonalProofRunId } : {}),
    ...(fileIndexHints.length ? { fileIndexHints } : {})
  }
}
