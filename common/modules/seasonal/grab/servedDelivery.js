/**
 * AutoGrab takes the index server's pick (owner 2026-11-02 "App relies only on the index API", 2026-11-03 "Finder only
 * in the API"). Two answers, both the server's; the app picks, walks and proves nothing itself:
 *
 * 1. The served answer (no request: the episode's answer in the episode file AutoGrab already read; the release index's
 *    src/live/answer-detail.mjs / answer-verdict.mjs): the release the server's pipeline picked, walked and file-proved with the
 *    unattended profile. `servedDeliveryFor` decides between
 *    - `take`: enqueue the served release (its row from the index's own rows, its hand-off and its proven files);
 *    - `refuse`: the server answered and that answer stands (no delivery, or a delivery the app must not take);
 *    - `rank`: the served answer is not this viewer's pick: there is none, its release is no longer listed or was already tried, or
 *      continuity wants another line the answer lists. The caller then asks POST /rank.
 * 2. POST /rank with the viewer's preferences (rankPrefs.js: settings, the show's rules, continuity, the hashes already tried):
 *    `rankedDeliveryFor` reads its `pick` (`btih`, `via`) and takes the release's row from the served rows, else from the list's own
 *    sections; the hand-off (.torrent URL, delivery plan, runtime proof) is the served answer's when it delivered the same hash.
 *
 * Rules kept on both: a private-tracker-only release is never auto-downloaded (a safety addition to the owner's 2026-11-03
 * own-section rule); a dangerous file in the delivered selection refuses the release (trust never bypasses the file screens; the
 * torrent worker's unsafe-file guard runs on every torrent as well); continuity first (owner 2026-11-01): the show's last group and
 * line win where the answer lists them; a stale row is never taken (a rule alongside the Stale section).
 */
import { findDangerousTorrentFiles } from '../../torrentSafety.js'
import { foldGroupFamily } from './groupFold.js'
import { servedNzbIdentity } from './usenetIndexers.js'
import { lineContinuityRank, takenLineOf } from './releaseLine.js'
import { sukebeiIdOf, sukebeiLinks, isAdultRow } from './sukebei.js'
import { HEX40 } from '../../lib/hash.js'
import { isVideoFilePath } from '../../anime/videoFiles.js'
import { episodesFromFileName } from '../../anime/episodeFromName.js'

/** A selection's file paths, screened. @param {Array<{ path?: string | null } | string>} files @param {unknown} [extra] */
function dangerousIn (files, extra = null) {
  const paths = (files || []).map((f) => (typeof f === 'string' ? f : f?.path)).filter(Boolean)
  if (typeof extra === 'string' && extra && !paths.includes(extra)) paths.push(extra)
  return findDangerousTorrentFiles(paths)
}

/**
 * @param {{ answer: any, rows: any[], prefs?: { lastPlayedGroup?: string, lastPlayedLine?: { resolution?: number | string | null, bytesPerEpisode?: number | null } | null },
 *   excludeHashes?: string[], nzbBlocked?: ((item: any) => string | null) | null, episodeMinutes?: number | null }} o
 *   `answer`: the episode's served answer (`releaseIndexClient` `answer(target)`); `rows`: the index's rows as search items
 *   (`releaseIndexSearchRows(target, { primary: true })`); `prefs`: `groupPreferencesFor(target, settings)`; `excludeHashes`: the
 *   releases this viewer already tried (the run ledger's seen hashes); `nzbBlocked`: why this viewer cannot download a served
 *   Usenet post (`usenetReady.js` `nzbBlockedReason`), null when it can; `episodeMinutes`: the show's runtime (`target.duration`),
 *   which scales the size bands as everywhere else.
 * @returns {{ decision: 'take', item: any, handoff: any, selectedFiles: Array<{ index: number, path: string | null }>, group: string | null,
 *   matchedEpisode: number | null, episodesCovered: number | null, releaseLine: import('./releaseLine.js').ReleaseLine | null }
 *   | { decision: 'refuse', reason: string, detail?: any } | { decision: 'rank', reason: string }}
 */
/**
 * A Usenet post's proven files as the app hands them on: `{ index, path }`, and the server's note of what a file holds when it
 * gives one (`joined`, a file of several episodes; 5.28), as a torrent's proven file keeps it.
 * @param {any} files the served `nzbSelectedFiles`
 * @returns {Array<{ index: number, path: string | null, joined?: any }>}
 */
function usenetProvenFiles (files) {
  return (Array.isArray(files) ? files : []).map((f, index) => ({ index, path: typeof f === 'string' ? f : f?.path ?? f?.name ?? null,
    ...(f && typeof f === 'object' && f.joined && typeof f.joined === 'object' ? { joined: f.joined } : {}) }))
}

/**
 * The server's own words for "nothing was taken", the ONE reader of them: its sentence (`message`: which groups are waited
 * for, the private tracker), the groups by name (`waitingFor`) and when the wait ends (`heldUntil`, as a time in ms). The
 * episode's own file carries them in `answer.detail`, a list's pick in `pick.detail` (server round 12; half-built audit HB16:
 * before, the pick's words were dropped and no path kept the end of the wait, which pendingDecisions.js reads). Only what the
 * server stated is returned; a missing field is left out, never made up.
 * @param {any} detail the server's `detail` object
 * @returns {{ message?: string, waitingFor?: string, heldUntil?: number }}
 */
export function serverWords (detail) {
  if (!detail || typeof detail !== 'object') return {}
  /** @type {{ message?: string, waitingFor?: string, heldUntil?: number }} */
  const out = {}
  if (typeof detail.message === 'string' && detail.message.trim()) out.message = detail.message.trim()
  const groups = Array.isArray(detail.waitingFor) ? detail.waitingFor.filter((g) => typeof g === 'string' && g.trim()).join(', ') : typeof detail.waitingFor === 'string' ? detail.waitingFor.trim() : ''
  if (groups) out.waitingFor = groups
  const until = typeof detail.heldUntil === 'string' ? Date.parse(detail.heldUntil) : Number(detail.heldUntil)
  if (Number.isFinite(until) && until > 0) out.heldUntil = until
  return out
}

export function servedDeliveryFor ({ answer, rows, prefs = {}, excludeHashes = [], nzbBlocked = null, episodeMinutes = null }) {
  if (!answer || typeof answer !== 'object') return { decision: 'rank', reason: 'no_served_answer' }
  const delivered = answer.delivered
  if (!delivered) {
    // The server walked the episode and delivered nothing: its reason is the answer (a transient one is asked again next poll).
    // The poster hover words it with the app's own reasons.js text for that code; the server's `reasonInfo.summary` (its copy of
    // reasons.js, which can lag the app's plain-words pass: "its swarm is measured dead") is never shown (owner 2026-11-05: "remove
    // other too technical terms from the app"). Only `detail.message` passes: the groups being waited for, the private tracker.
    const detail = {
      cause: answer.detail?.cause ?? answer.reason ?? null,
      message: null,
      ...serverWords(answer.detail),
      transient: !!answer.retry?.transient,
      served: true
    }
    return { decision: 'refuse', reason: answer.failureReason || answer.reason || 'no_match', detail }
  }
  const list = Array.isArray(rows) ? rows : []
  let item = null
  let selectedFiles = []
  if (delivered.via === 'usenet') {
    // `{ indexer, id }`; a post it does not name (the old 40-hex fingerprint) is not an answer the app can take.
    const nzb = servedNzbIdentity(answer.usenet?.delivered?.nzb)
    if (!nzb) return { decision: 'rank', reason: 'served_usenet_unnamed' }
    const guid = `nzb:${nzb.indexer}:${nzb.id}`
    const listed = list.find((r) => r?.kind === 'nzb' && r.guid === guid) || null
    // The served answer is the unattended profile's, which takes Usenet; a viewer who cannot download this post
    // (Usenet off or no client, or no key for its indexer) would fail it on every poll and lose the torrent it replaced. Not this
    // viewer's pick: POST /rank with the viewer's Usenet state picks again (the server runs no Usenet fallback for `usenet.enabled: false`).
    const blocked = listed && typeof nzbBlocked === 'function' ? nzbBlocked(listed) : null
    if (blocked) return { decision: 'rank', reason: `served_${blocked}` }
    item = listed
    selectedFiles = usenetProvenFiles(answer.usenet?.delivered?.nzbSelectedFiles)
  } else {
    const hash = String(delivered.hash || '').toLowerCase()
    if (!HEX40.test(hash)) return { decision: 'rank', reason: 'served_delivery_unnamed' }
    // A release only a private tracker serves is never taken, whatever else the answer says.
    if ((answer.privatelyAvailable || []).some((r) => String(r?.hash || '').toLowerCase() === hash)) {
      return { decision: 'refuse', reason: 'private_tracker_only', detail: { cause: 'served_delivery_private', served: true } }
    }
    // Tried already (a dead swarm, a failed download): the server's list with that release excluded picks the next one.
    if (excludeHashes.some((h) => String(h || '').toLowerCase() === hash)) return { decision: 'rank', reason: 'served_delivery_tried' }
    item = list.find((r) => r?.kind !== 'nzb' && String(r?.infoHash || '').toLowerCase() === hash) || null
    selectedFiles = Array.isArray(answer.selectedFiles) ? answer.selectedFiles : []
  }
  // The served rows no longer list it (deleted on nyaa since, or a row the app cannot fetch): not an answer the app can act on.
  if (!item) return { decision: 'rank', reason: 'served_row_missing' }
  const dangerous = dangerousIn(selectedFiles)
  if (dangerous.length) return { decision: 'refuse', reason: 'unsafe_torrent', detail: { cause: 'served_selection_dangerous', dangerousFiles: dangerous, served: true } }

  const group = answer.group ?? answer.pick?.winner?.group ?? null
  const releaseLine = delivered.via === 'usenet' ? null : servedLineOf(answer.releaseLine)
  // Continuity first (owner 2026-11-01: "the same sub group size preferences etc"): the show's last group, in the resolution and
  // size band per episode it was last taken in, wins where the answer lists a release of it. The line is read exactly as the modal's
  // `lineContinuityRank` reads it: another resolution or another size band is another line; a size or resolution
  // that is not known is no difference. The served answer ranks without this viewer's history, so such an episode is POST /rank's
  // (its `lastUsed`).
  const lastGroup = String(prefs?.lastPlayedGroup || '').trim()
  if (lastGroup) {
    const want = foldGroupFamily(lastGroup)
    const line = lineOfPrefs(prefs?.lastPlayedLine)
    const sameGroup = group && foldGroupFamily(group) === want
    // The served release's size per episode as AutoGrab would remember it (`takenLineOf`): its own span, else the served line.
    const taken = takenLineOf(item, { releaseLine })
    const sameLine = sameGroup && lineContinuityRank({ title: item.title, parseObject: item.parseObject, size: taken.bytesPerEpisode || 0, sizeIsPerFile: true },
      line, episodeMinutes) === 0
    if (!sameLine) {
      const takenHash = String(item.infoHash || '').toLowerCase()
      const offered = [
        ...(answer.pick?.ranked || []).filter((r) => !takenHash || String(r?.hash || '').toLowerCase() !== takenHash),
        ...list.filter((r) => r !== item).map((r) => ({ ...r, group: r?.releaseGroup ?? null }))
      ].some((r) => r?.group && foldGroupFamily(r.group) === want && lineContinuityRank(r, line, episodeMinutes) === 0)
      if (offered) return { decision: 'rank', reason: 'continuity_elsewhere' }
    }
  }
  return {
    decision: 'take',
    item,
    handoff: answer.handoff || null,
    selectedFiles,
    group,
    matchedEpisode: Number.isFinite(Number(answer.pick?.winner?.matchedEpisode)) ? Number(answer.pick.winner.matchedEpisode) : null,
    episodesCovered: null,
    // The line the server took it in (answer-verdict.mjs: `releaseLineOf` over the episodes the release covers): a torrent's only;
    // the usenet delivery's answer serves none.
    releaseLine
  }
}

/**
 * The remembered line (`groupPreferencesFor` `lastPlayedLine`) in the form `lineContinuityRank` compares: the resolution as
 * `detectResolution` states it (`'1080'`), the size per episode when one was measured. Null when it states neither.
 * @param {any} line @returns {import('./releaseLine.js').ReleaseLine | null}
 */
function lineOfPrefs (line) {
  const m = /^(\d{3,4})p?$/i.exec(String(line?.resolution ?? '').trim())
  const bytes = Number(line?.bytesPerEpisode)
  const out = { ...(m ? { resolution: m[1] } : {}), ...(Number.isFinite(bytes) && bytes > 0 ? { bytesPerEpisode: bytes } : {}) }
  return Object.keys(out).length ? out : null
}

/**
 * A served `releaseLine` ({ resolution, bytesPerEpisode }) with only well-formed facts kept, or null when it states none.
 * @param {any} line @returns {import('./releaseLine.js').ReleaseLine | null}
 */
function servedLineOf (line) {
  const resolution = typeof line?.resolution === 'string' && /^\d{3,4}p?$/i.test(line.resolution.trim()) ? line.resolution.trim() : null
  const bytes = Number(line?.bytesPerEpisode)
  const out = { ...(resolution ? { resolution } : {}), ...(Number.isFinite(bytes) && bytes > 0 ? { bytesPerEpisode: Math.round(bytes) } : {}) }
  return Object.keys(out).length ? out : null
}

/** Every row of a `RankResponse`'s sections (Private apart), once by key. @param {any} body */
function rankRows (body) {
  const s = body?.sections || {}
  const seen = new Set()
  const out = []
  for (const k of ['recommended', 'usenet', 'foreign', 'possible', 'unseeded', 'unconfirmed', 'raw']) {
    for (const r of Array.isArray(s[k]) ? s[k] : []) {
      const key = String(r?.key || '')
      if (key && seen.has(key)) continue
      if (key) seen.add(key)
      out.push(r)
    }
  }
  return out
}

/**
 * The name AutoGrab records and shows for a pick (download list, history, the Usenet job name; nothing here matches on it). A pick the
 * store names by one of its files reads the server's `displayName`, Nyaa's own title (live 15565 ep 1: "Information - 01.mkv" for a
 * [KH] Maken-ki! pack). Any other pick keeps its full `name`: its `displayName` is the card's short name, without the group
 * (live 198706 ep 46: "The Great Ruler - Episode 98 - ..." for "[LeoSubs] The Great Ruler ...").
 * @param {{ name?: string, displayName?: string | null }} pick
 */
export function pickTitle (pick) {
  const name = String(pick?.name || '')
  const shown = typeof pick?.displayName === 'string' ? pick.displayName.trim() : ''
  return shown && /\.(?:mkv|mp4|avi|m4v|webm|ts|mov|wmv|flv)\s*$/i.test(name) ? shown : name
}

/**
 * A served `Row` of POST /rank as the item AutoGrab enqueues (the shape `releaseIndexSearchRows` gives), for a release the episode's
 * served rows do not list. @param {any} row
 */
export function itemOfRankRow (row) {
  const hash = String(row?.hash || '').toLowerCase()
  if (row?.kind === 'nzb') {
    // The served post: the site and its id; the link is built from them at download (`servedNzbUrl`), never the
    // row's own `link` / `nzbUrl`.
    const post = servedNzbIdentity(row?.nzb)
    return {
      title: String(row?.title || ''),
      kind: 'nzb',
      host: post?.indexer || '',
      guid: post ? `nzb:${post.indexer}:${post.id}` : '',
      link: '',
      nzbUrl: '',
      nzb: post,
      infoHash: HEX40.test(hash) ? hash : '',
      size: Number(row?.size) > 0 ? Number(row.size) : '',
      trusted: !!row?.trusted,
      ...(row?.trustedBy !== undefined ? { trustedBy: row.trustedBy } : {}),
      ...(row?.seadex === true ? { seadex: true } : {}),
      remake: !!row?.remake,
      seeders: null,
      releaseIndex: true
    }
  }
  const page = typeof row?.pageUrl === 'string' ? row.pageUrl : ''
  return { title: String(row?.title || ''), kind: 'torrent', infoHash: HEX40.test(hash) ? hash : '', link: String(row?.link || (HEX40.test(hash) ? `magnet:?xt=urn:btih:${hash}` : '')),
    guid: page || String(row?.link || ''), ...(/nyaa\.si\/view\//.test(page) ? { nyaaUrl: page } : {}), host: String(row?.host || ''),
    size: Number(row?.size) > 0 ? Number(row.size) : '', seeders: Number.isSafeInteger(row?.seeders) ? row.seeders : null,
    trusted: !!row?.trusted, remake: !!row?.remake, releaseGroup: row?.group || null, episodesCovered: Number(row?.episodesCovered) > 0 ? Number(row.episodesCovered) : null, releaseIndex: true }
}

/**
 * AutoGrab's release from a POST /rank answer (`pick`), with the served rows and the served answer for the hand-off.
 * @param {{ body: any, answer?: any, rows?: any[] }} o `body`: the RankResponse; `answer`: the served answer (`answer(target)`);
 *   `rows`: `releaseIndexSearchRows(target, { primary: true })`
 * @returns {{ decision: 'take', item: any, handoff: any, selectedFiles: Array<{ index: number, path: string | null }>, group: string | null,
 *   matchedEpisode: number | null, episodesCovered: number | null, releaseLine: import('./releaseLine.js').ReleaseLine | null }
 *   | { decision: 'refuse', reason: string, detail?: any }}
 */
export function rankedDeliveryFor ({ body, answer = null, rows = [], allowAdult = false }) {
  const pick = body?.pick || null
  const list = Array.isArray(rows) ? rows : []
  const sectionRows = rankRows(body)
  const hash = String(pick?.btih || '').toLowerCase()
  const usenet = pick?.via === 'usenet' || pick?.kind === 'nzb'
  const nzbId = servedNzbIdentity(pick?.nzb)
  // A Usenet pick the app cannot name (no post id, or a bare fingerprint) is never taken as a torrent: its `btih` may be the dead
  // torrent it replaced. Recorded and asked again on the next check.
  if (usenet && !nzbId && (HEX40.test(hash) || pick?.nzb)) {
    return { decision: 'refuse', reason: 'usenet_unnamed', detail: { cause: 'ranked_usenet_unnamed', ranked: true, transient: true } }
  }
  if (!HEX40.test(hash) && !(usenet && nzbId)) {
    // The server's pipeline delivered nothing with these preferences: its reason stands (Shiro's code).
    // With the server's own words for it when the pick carries them (`serverWords`): shown as the episode's own file's are.
    return { decision: 'refuse', reason: pick?.reason || 'no_match', detail: { cause: pick?.reason ?? null, ...serverWords(pick?.detail), ranked: true } }
  }
  let item = null
  let selectedFiles = []
  let row = null
  if (usenet && nzbId) {
    const guid = `nzb:${nzbId.indexer}:${nzbId.id}`
    row = sectionRows.find((r) => { const post = r?.kind === 'nzb' ? servedNzbIdentity(r?.nzb) : null; return !!post && post.indexer === nzbId.indexer && post.id === nzbId.id }) || null
    const listed = list.find((r) => r?.kind === 'nzb' && r.guid === guid) || null
    item = listed || (row ? itemOfRankRow(row) : null)
    // The pick's `btih` is the post's source torrent (index pipeline.mjs usenetRow), which the preflight's Nyaa check reads.
    if (!item && pick?.name) item = itemOfRankRow({ kind: 'nzb', title: pickTitle(pick), nzb: nzbId, size: pick.size, hash })
    selectedFiles = usenetProvenFiles(pick.nzbSelectedFiles || pick.files)
  } else {
    // A release only a private tracker has is never auto-downloaded.
    const privateOnly = [...(Array.isArray(body?.sections?.private) ? body.sections.private : []), ...(answer?.privatelyAvailable || [])]
      .some((r) => String(r?.hash || '').toLowerCase() === hash)
    if (privateOnly) return { decision: 'refuse', reason: 'private_tracker_only', detail: { cause: 'ranked_pick_private', ranked: true } }
    row = sectionRows.find((r) => r?.kind !== 'nzb' && String(r?.hash || '').toLowerCase() === hash) || null
    // A stale row (an earlier run's, no longer found) is never taken.
    if (row?.stale) return { decision: 'refuse', reason: 'no_match', detail: { cause: 'ranked_pick_stale', ranked: true } }
    item = list.find((r) => r?.kind !== 'nzb' && String(r?.infoHash || '').toLowerCase() === hash) || (row ? itemOfRankRow(row) : null)
    if (!item && pick?.name) {
      item = itemOfRankRow({
        kind: 'torrent',
        hash,
        title: pickTitle(pick),
        size: pick.size,
        // A Sukebei listing is named by its own field (sukebei.js); its number is never read as a nyaa.si one.
        pageUrl: sukebeiIdOf(pick) != null ? sukebeiLinks(sukebeiIdOf(pick)).pageUrl : pick.nyaa ? `https://nyaa.si/view/${pick.nyaa}` : '',
        link: sukebeiIdOf(pick) != null ? sukebeiLinks(sukebeiIdOf(pick)).link : pick.nyaa ? `https://nyaa.si/download/${pick.nyaa}.torrent` : '',
        ...(sukebeiIdOf(pick) != null ? { host: 'sukebei' } : {})
      })
    }
    // Adult content off: an adult release (flagged so by the server, or listed on Sukebei) is never taken (owner rule; sukebei.js).
    if (!allowAdult && (isAdultRow(pick) || isAdultRow(row) || isAdultRow(item))) {
      return { decision: 'refuse', reason: 'adult_blocked', detail: { cause: 'ranked_pick_sukebei', ranked: true } }
    }
    selectedFiles = Array.isArray(pick.selectedFiles) ? pick.selectedFiles : []
  }
  if (!item) return { decision: 'refuse', reason: 'no_match', detail: { cause: 'ranked_pick_unlisted', ranked: true } }
  // A listed pick's row carries the store's name too (live 15565 ep 1: row title "Information - 01"), so the title is settled here for both.
  if (pick?.name && pickTitle(pick) !== pick.name) item = { ...item, title: pickTitle(pick) }
  // The served answer's hand-off belongs to the release it delivered; it is used only for that same release.
  const servedSame = !usenet && HEX40.test(hash) && String(answer?.delivered?.hash || '').toLowerCase() === hash
  if (servedSame && Array.isArray(answer?.selectedFiles) && answer.selectedFiles.length) selectedFiles = answer.selectedFiles
  const dangerous = dangerousIn(selectedFiles, usenet ? null : pick.file)
  if (dangerous.length) return { decision: 'refuse', reason: 'unsafe_torrent', detail: { cause: 'ranked_selection_dangerous', dangerousFiles: dangerous, ranked: true } }
  const matched = Number(answer?.pick?.winner?.matchedEpisode)
  const rowDelivery = !servedSame && row?.delivery && typeof row.delivery === 'object' ? row.delivery : null
  const fallbackHandoff = rowDelivery
    ? {
        deliveryPlan: rowDelivery,
        ...(Array.isArray(rowDelivery.wantedEpisodes) ? { wantedEpisodes: rowDelivery.wantedEpisodes } : {}),
        ...(rowDelivery.seasonHint != null ? { seasonHint: rowDelivery.seasonHint } : {}),
        ...(rowDelivery.extrasTarget ? { extrasTarget: true, extrasKind: rowDelivery.extrasKind ?? null } : {})
      }
    : null
  return {
    decision: 'take',
    item,
    handoff: servedSame ? answer.handoff || null : fallbackHandoff,
    selectedFiles,
    group: row?.group || item.releaseGroup || (servedSame ? answer.group ?? answer.pick?.winner?.group ?? null : null),
    matchedEpisode: servedSame && Number.isFinite(matched) ? matched : null,
    // The episodes the release covers as its /rank row states them (the server's `modalPackSpan`: the stated range, an unranged
    // batch's episode count, else 1), for the size per episode AutoGrab's continuity remembers. The item found in the served rows
    // does not carry it, so it is passed beside the item.
    episodesCovered: Number(row?.episodesCovered) > 0 ? Number(row.episodesCovered) : null,
    releaseLine: servedSame ? servedLineOf(answer.releaseLine) : null
  }
}

/**
 * The episodes `wanted` of a run of several (the show's own numbers) in the numbers the files of the picked pack carry, or null when
 * those cannot be told: then only the picked episode is taken. A sequel's pack can count on from the season before (its episode 1 is
 * file 13 of 01-24), and asking that pack for 1 to 12 takes the season before. The picked episode's proven file and the hand-off
 * each say its number in the pack; where they disagree, or a file holds several episodes, nothing is made up.
 * @param {{ handoff?: any, selectedFiles?: Array<{ path?: string | null, joined?: any }>, matchedEpisode?: number | null }} served
 * @param {number} episode the picked episode @param {number[]} wanted
 * @returns {number[] | null}
 */
export function packEpisodes (served, episode, wanted) {
  const videos = (served?.selectedFiles || []).filter((f) => isVideoFilePath(String(f?.path || '')))
  if (videos.some((f) => f.joined)) return null
  const only = (/** @type {any} */ list) => (Array.isArray(list) && list.length === 1 && Number.isInteger(Number(list[0])) ? Number(list[0]) : null)
  const named = videos.length === 1 ? only(episodesFromFileName(String(videos[0].path))) : null
  const handed = only(served?.handoff?.wantedEpisodes ?? served?.handoff?.deliveryPlan?.wantedEpisodes)
  if (named != null && handed != null && named !== handed) return null
  const shift = (named ?? handed ?? served?.matchedEpisode ?? Number(episode)) - Number(episode)
  return wanted.map((n) => Number(n) + shift)
}

/** No pick for these reasons: an episode whose only matches are other-language or RAW rows reads as `foreign_only`. */
const FOREIGN_ONLY_FROM = new Set(['no_result', 'no_match', 'no_seeders', 'foreign_only'])

/**
 * The server's word that AutoGrab took nothing because only other-language / RAW releases matched (the old client's `foreign_only`):
 * the served answer's `failureReason: 'foreign_only'` with its `foreign[]` ({ hash, title, languageLabel, seeders },
 * release-index server), else a /rank answer with no pick whose only listed rows are Other language
 * (`sections.foreign`). The matches (most first, as served), or null.
 * @param {{ answer?: any, body?: any }} o
 * @returns {Array<{ hash: string | null, title: string | null, languageLabel: string | null, seeders: number | null }> | null}
 */
export function foreignOnlyMatches ({ answer = null, body = null } = {}) {
  const row = (r) => ({ hash: HEX40.test(String(r?.hash || '').toLowerCase()) ? String(r.hash).toLowerCase() : null, title: typeof r?.title === 'string' ? r.title : null,
    languageLabel: typeof r?.languageLabel === 'string' ? r.languageLabel : typeof r?.language?.label === 'string' ? r.language.label : null,
    seeders: Number.isSafeInteger(r?.seeders) ? r.seeders : null })
  if (body && typeof body === 'object') {
    const pick = body.pick || {}
    const s = body.sections || {}
    const foreign = Array.isArray(s.foreign) ? s.foreign : []
    const nothingElse = !['recommended', 'usenet', 'unconfirmed'].some((k) => Array.isArray(s[k]) && s[k].length)
    if (!pick.btih && foreign.length && (pick.reason === 'foreign_only' || (nothingElse && FOREIGN_ONLY_FROM.has(pick.reason ?? 'no_match')))) return foreign.map(row)
    return null
  }
  if (answer && typeof answer === 'object' && !answer.delivered && answer.failureReason === 'foreign_only' && Array.isArray(answer.foreign) && answer.foreign.length) {
    return answer.foreign.map(row)
  }
  return null
}

/**
 * The episode's private-tracker-only releases as the grab record keeps them (`privateAvailability.js` records: hosts only, never an
 * announce URL), from the server: /rank's `sections.private` and the served answer's `privatelyAvailable` (both `PrivateRow`s). Read
 * by the poster's and the modal's "Also on <tracker> (private)" note and the private_tracker_only reason text.
 * @param {{ answer?: any, body?: any }} o
 */
export function servedPrivatelyAvailable ({ answer = null, body = null } = {}) {
  const rows = [...(Array.isArray(body?.sections?.private) ? body.sections.private : []), ...(Array.isArray(answer?.privatelyAvailable) ? answer.privatelyAvailable : [])]
  const seen = new Set()
  const out = []
  for (const r of rows) {
    const infoHash = String(r?.hash || '').toLowerCase()
    if (!HEX40.test(infoHash) || seen.has(infoHash)) continue
    seen.add(infoHash)
    out.push({ infoHash, trackerHosts: Array.isArray(r?.trackerHosts) ? r.trackerHosts : [], totalBytes: Number(r?.size) >= 0 ? Number(r.size) : null,
      episodes: Array.isArray(r?.episodes) ? r.episodes : [], seenAt: typeof r?.seenAt === 'string' ? r.seenAt : null, source: typeof r?.source === 'string' ? r.source : null })
  }
  return out
}
