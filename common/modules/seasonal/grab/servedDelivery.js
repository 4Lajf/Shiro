/**
 * AutoGrab takes the index server's answer (port audit 6 G1; owner 2026-11-02 "App relies only on the index API", 2026-11-03
 * "Finder only in the API"): the release the server's pipeline picked, walked and file-proved for the episode
 * (`answer.delivered`, `answer.handoff`, `answer.selectedFiles`, index master src/live/answer-detail.mjs / answer-verdict.mjs).
 *
 * `servedDeliveryFor` decides, without any request, between:
 * - `take`: enqueue the served release (its row from the index's own rows, its hand-off and its proven files);
 * - `refuse`: the server answered and that answer stands (no delivery, or a delivery the app must not take); nothing local runs;
 * - neither (`local`): the server has no usable answer, or continuity wants another line the answer lists. Only then does the app's
 *   own pick and walk run, until POST /rank lands (`G1-local-until-rank`).
 *
 * Rules kept here: a private-tracker-only release is never auto-downloaded (owner 2026-11-03); a dangerous file in the served
 * selection refuses the release (R32: trust never bypasses the file screens; the torrent worker's unsafe-file guard runs on every
 * torrent as well); continuity first (owner 2026-11-01): the show's last group and line win where the answer lists them.
 */
import { findDangerousTorrentFiles } from '../../torrentSafety.js'
import { foldGroupFamily } from './groupFold.js'

const HEX40 = /^[0-9a-f]{40}$/

/** The resolution a release name states (`1080p`), or null. @param {unknown} title */
function resolutionOf (title) {
  const m = /\b(2160|1080|720|576|540|480)p\b/i.exec(String(title || ''))
  return m ? Number(m[1]) : null
}

/**
 * @param {{ answer: any, rows: any[], prefs?: { lastPlayedGroup?: string, lastPlayedLine?: { resolution?: number | string | null } | null } }} o
 *   `answer`: the episode's served answer (`releaseIndexClient` `answer(target)`); `rows`: the index's rows as search items
 *   (`releaseIndexSearchRows(target, { primary: true })`); `prefs`: `groupPreferencesFor(target, settings)`.
 * @returns {{ decision: 'take', item: any, handoff: any, selectedFiles: Array<{ index: number, path: string | null }>, group: string | null,
 *   matchedEpisode: number | null } | { decision: 'refuse', reason: string, detail?: any } | { decision: 'local', reason: string }}
 */
export function servedDeliveryFor ({ answer, rows, prefs = {} }) {
  if (!answer || typeof answer !== 'object') return { decision: 'local', reason: 'no_served_answer' }
  const delivered = answer.delivered
  if (!delivered) {
    // The server walked the episode and delivered nothing: its reason is the answer (a transient one is asked again next poll).
    return { decision: 'refuse', reason: answer.failureReason || answer.reason || 'no_match',
      detail: { cause: answer.detail?.cause ?? answer.reason ?? null, message: answer.reasonInfo?.summary ?? answer.detail?.message ?? null,
        transient: !!answer.retry?.transient, served: true } }
  }
  const list = Array.isArray(rows) ? rows : []
  let item = null
  let selectedFiles = []
  if (delivered.via === 'usenet') {
    const nzb = answer.usenet?.delivered?.nzb
    const guid = nzb?.indexer && nzb?.id != null ? `nzb:${String(nzb.indexer).toLowerCase()}:${String(nzb.id)}` : ''
    item = guid ? list.find((r) => r?.kind === 'nzb' && r.guid === guid) || null : null
    selectedFiles = (answer.usenet?.delivered?.nzbSelectedFiles || []).map((f, index) => ({ index, path: typeof f === 'string' ? f : f?.path ?? f?.name ?? null }))
  } else {
    const hash = String(delivered.hash || '').toLowerCase()
    if (!HEX40.test(hash)) return { decision: 'local', reason: 'served_delivery_unnamed' }
    // A release only a private tracker serves is never taken (owner 2026-11-03), whatever else the answer says.
    if ((answer.privatelyAvailable || []).some((r) => String(r?.hash || '').toLowerCase() === hash)) {
      return { decision: 'refuse', reason: 'private_tracker_only', detail: { cause: 'served_delivery_private', served: true } }
    }
    item = list.find((r) => r?.kind !== 'nzb' && String(r?.infoHash || '').toLowerCase() === hash) || null
    selectedFiles = Array.isArray(answer.selectedFiles) ? answer.selectedFiles : []
  }
  // The served rows no longer list it (deleted on nyaa since, or a row the app cannot fetch): not an answer the app can act on.
  if (!item) return { decision: 'local', reason: 'served_row_missing' }
  const paths = selectedFiles.map((f) => f?.path).filter(Boolean)
  const dangerous = findDangerousTorrentFiles(paths)
  if (dangerous.length) return { decision: 'refuse', reason: 'unsafe_torrent', detail: { cause: 'served_selection_dangerous', dangerousFiles: dangerous, served: true } }

  const group = answer.group ?? answer.pick?.winner?.group ?? null
  // Continuity first: the show's last group (and its resolution) wins where the answer lists a release of it. The server cannot
  // rank by this user's history until /rank, so such an episode is the local path's for now.
  const lastGroup = String(prefs?.lastPlayedGroup || '').trim()
  if (lastGroup) {
    const want = foldGroupFamily(lastGroup)
    const wantRes = Number(prefs?.lastPlayedLine?.resolution) || null
    const sameGroup = group && foldGroupFamily(group) === want
    const sameLine = sameGroup && (!wantRes || resolutionOf(item.title) == null || resolutionOf(item.title) === wantRes)
    if (!sameLine) {
      const offered = [...(answer.pick?.ranked || []), ...list.map((r) => ({ group: r?.releaseGroup ?? null, title: r?.title }))]
        .some((r) => r?.group && foldGroupFamily(r.group) === want && (!wantRes || resolutionOf(r.title) == null || resolutionOf(r.title) === wantRes))
      if (offered) return { decision: 'local', reason: 'continuity_elsewhere' }
    }
  }
  return {
    decision: 'take',
    item,
    handoff: answer.handoff || null,
    selectedFiles,
    group,
    matchedEpisode: Number.isFinite(Number(answer.pick?.winner?.matchedEpisode)) ? Number(answer.pick.winner.matchedEpisode) : null
  }
}
