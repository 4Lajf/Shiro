/**
 * The torrent modal's list from the index server (port audit G2; owner 2026-11-02 "App relies only on the index API", 2026-11-03
 * "Finder only in the API"): the built-in Shiru source's rows, sections, order, crowns and autoplay row are `POST /rank`'s
 * (index master: docs/api-schema.json `RankResponse`). The app ranks nothing: it maps each served row onto the fields the modal's
 * card reads and keeps the server's order. There is no fallback to a list of the app's own: an outage is the modal's empty state.
 *
 * A served row keeps its stable key (`key`), and an uncounted copy sits right under its release (`copyKey`). What the card says
 * (the cleaned name, labels, terms, size per episode, seeder badge, score peek) is the server's, under `served`.
 */
import { rankPrefsFor } from './rankPrefs.js'
import { unmeasuredProven, applySeederCheck } from './modalView.js'

/** The modal's plain words for a list the server could not give (no technical detail: owner, no technical tooltips). */
export const RANK_OUTAGE_MESSAGES = Object.freeze({
  refused: 'The release list is unavailable right now. Try again later.',
  busy: 'The release list is busy right now. Try again in a moment.',
  unreachable: "Shiru couldn't reach the release list. Check your connection and try again."
})

const HEX40 = /^[0-9a-f]{40}$/
const str = (v) => (typeof v === 'string' ? v : '')

/**
 * One served `Row` as the modal's card reads it.
 * @param {any} row docs/api-schema.json `Row`
 * @param {{ episode?: number | null }} [ctx] the episode the modal lists
 */
export function modalRowOf (row, { episode = null } = {}) {
  const hash = str(row?.hash).toLowerCase()
  const covered = Number(row?.episodesCovered)
  const pack = Number.isFinite(covered) && covered > 1
  const uploaded = Date.parse(str(row?.uploaded))
  return {
    key: str(row?.key),
    copyKey: str(row?.copyKey) || null,
    title: str(row?.title),
    hash: HEX40.test(hash) ? hash : '',
    infoHash: HEX40.test(hash) ? hash : '',
    kind: row?.kind === 'nzb' ? 'nzb' : 'torrent',
    link: str(row?.link),
    nzbUrl: str(row?.nzbUrl),
    nzb: row?.nzb && typeof row.nzb === 'object' ? row.nzb : null,
    pageUrl: str(row?.pageUrl),
    toshoUrl: str(row?.toshoUrl),
    // The Mirrors dialog lists these as served; the app looks no mirror up itself (port audit 6 G3).
    mirrors: Array.isArray(row?.mirrors) ? row.mirrors.filter((m) => m && typeof m.url === 'string') : [],
    host: str(row?.host),
    // Unknown values are null: the card shows "–" for them, never 0.
    size: Number(row?.size) > 0 ? Number(row.size) : null,
    sizeIsPerFile: row?.sizeIsPerFile === true,
    episodesCovered: Number.isFinite(covered) && covered > 0 ? covered : null,
    batch: pack,
    seeders: Number.isSafeInteger(row?.seeders) ? row.seeders : null,
    seedersAt: str(row?.seedersAt) || null,
    downloads: Number.isSafeInteger(row?.downloads) ? row.downloads : null,
    date: Number.isFinite(uploaded) ? new Date(uploaded) : null,
    dateKnown: Number.isFinite(uploaded),
    // What play, queue and the continuity record read: the group the server parsed, the name, and whether it is one episode.
    parseObject: { release_group: str(row?.group), file_name: str(row?.title), ...(pack || episode == null ? {} : { episode_number: episode }) },
    type: row?.type ?? null,
    ladderSection: row?.ladderSection ?? null,
    seadex: row?.seadex === true,
    seadexBest: row?.seadexBest === true,
    trusted: row?.trusted === true,
    trustedBy: row?.trustedBy ?? null,
    remake: row?.remake === true,
    rawDisc: row?.rawDisc === true,
    usenetUnconfigured: row?.usenetUnconfigured === true,
    verifiedUnmeasured: row?.verifiedUnmeasured === true,
    proof: row?.proof ?? null,
    possibleMatch: !!row?.possibleReason,
    rejectReason: row?.possibleReason ?? null,
    stale: row?.stale === true,
    lastSeenAt: row?.lastSeenAt ?? null,
    fallbackLanguage: row?.language?.foreign === true,
    languageLabel: row?.language?.label ?? null,
    dangerousFiles: Array.isArray(row?.dangerousFiles) ? row.dangerousFiles : null,
    served: {
      cardType: row?.cardType === 'best' ? 'best' : 'default',
      crown: row?.crown ?? null,
      groupName: str(row?.groupName),
      displayName: str(row?.displayName) || str(row?.title),
      labels: Array.isArray(row?.labels) ? row.labels.filter((l) => l && typeof l.text === 'string') : [],
      terms: Array.isArray(row?.terms) ? row.terms.filter((t) => t && typeof t.text === 'string') : [],
      packSize: row?.packSize && typeof row.packSize === 'object' ? row.packSize : null,
      seedTier: row?.seedTier ?? null,
      showSeeders: row?.showSeeders === true,
      sectionLabel: row?.sectionLabel ?? null,
      scoreBreakdown: row?.scoreBreakdown && Array.isArray(row.scoreBreakdown.rows) ? row.scoreBreakdown : { rows: [], total: 0 },
      tried: row?.tried === true
    }
  }
}

/**
 * A served `PrivateRow` (owner 2026-11-03: only a private tracker has it): shown, never downloaded (`privateTracker` keeps the card
 * from acting). Only the tracker's domain is served.
 * @param {any} row
 */
export function privateModalRowOf (row) {
  const hash = str(row?.hash).toLowerCase()
  const title = str(row?.title)
  return {
    key: str(row?.key) || `private:${hash}`,
    copyKey: null,
    title,
    hash: HEX40.test(hash) ? hash : '',
    infoHash: HEX40.test(hash) ? hash : '',
    kind: 'torrent',
    link: '',
    nzbUrl: '',
    pageUrl: str(row?.pageUrl),
    size: Number(row?.size) > 0 ? Number(row.size) : null,
    seeders: null,
    date: null,
    dateKnown: false,
    privateTracker: (Array.isArray(row?.trackerHosts) && str(row.trackerHosts[0])) || '–',
    parseObject: { release_group: '', file_name: title },
    served: { cardType: 'default', crown: null, groupName: '', displayName: title || '–', labels: [], terms: [], packSize: null, seedTier: null, showSeeders: false, sectionLabel: null, scoreBreakdown: { rows: [], total: 0 }, tried: false }
  }
}

/**
 * Each uncounted copy right under its release (`copyKey`), a copy whose release is not listed last. A place, not a rank.
 * @template {{ copyKey?: string | null }} T @param {T[]} rows @param {T[]} copies
 */
export function underTheirRelease (rows, copies) {
  if (!copies?.length) return rows
  const out = rows.slice()
  for (const copy of copies) {
    let at = -1
    if (copy.copyKey) for (let i = out.length - 1; i >= 0; i--) if (out[i].copyKey === copy.copyKey) { at = i; break }
    if (at < 0) out.push(copy)
    else out.splice(at + 1, 0, copy)
  }
  return out
}

/**
 * The modal's view of a `RankResponse`: its sections in the server's order, one card object per row key (a row in two lists is the
 * same object, so a seeder check shows in both), and the autoplay row.
 * - `results` / `unmeasuredResults`: Recommended, split where the server appended the proven rows nobody could count ("Seeders not
 *   confirmed"), with the uncounted copies under their release;
 * - `usenetResults`, `privateResults`, `foreignResults`, `possibleResults` (stale rows first, as served), `deadResults` (Unseeded),
 *   `rawResults` (every row once);
 * - `autoplay`: the row the player starts on (`autoplay` key), or null.
 * `checks`: the viewer's own recent seeder checks (`readSeederChecks`), shown on rows with no count of their own.
 * @param {any} body docs/api-schema.json `RankResponse`
 * @param {{ episode?: number | null, checks?: Record<string, { seeders: number, at: number }>, now?: number }} [o]
 */
export function rankedModalView (body, { episode = null, checks = {}, now = Date.now() } = {}) {
  const s = body?.sections || {}
  /** @type {Map<string, any>} */
  const byKey = new Map()
  const card = (/** @type {any} */ r) => {
    const key = str(r?.key)
    if (key && byKey.has(key)) return byKey.get(key)
    const row = modalRowOf(r, { episode })
    if (key) byKey.set(key, row)
    return row
  }
  const list = (v) => (Array.isArray(v) ? v.map(card) : [])
  const recommended = list(s.recommended)
  let cut = recommended.length
  while (cut > 0 && unmeasuredProven(recommended[cut - 1])) cut--
  const view = {
    results: underTheirRelease(recommended.slice(0, cut), list(s.unconfirmed)),
    unmeasuredResults: recommended.slice(cut),
    usenetResults: list(s.usenet),
    privateResults: Array.isArray(s.private) ? s.private.map(privateModalRowOf) : [],
    foreignResults: list(s.foreign),
    possibleResults: list(s.possible),
    deadResults: list(s.unseeded),
    rawResults: list(s.raw),
    hiddenRevisions: Number(body?.hiddenRevisions) || 0,
    resolution: body?.resolution && typeof body.resolution === 'object'
      ? { relaxed: body.resolution.relaxed === true, matched: Number(body.resolution.matched) || 0, wanted: str(body.resolution.wanted) }
      : null,
    autoplay: (body?.autoplay && byKey.get(String(body.autoplay))) || null
  }
  for (const row of byKey.values()) applySeederCheck(row, checks, now)
  return view
}

/** Whether a view lists any release at all. @param {ReturnType<typeof rankedModalView> | null | undefined} view */
export function rankedViewIsEmpty (view) {
  return !view || !['results', 'unmeasuredResults', 'usenetResults', 'privateResults', 'foreignResults', 'possibleResults', 'deadResults', 'rawResults']
    .some((k) => /** @type {any} */ (view)[k]?.length)
}

/**
 * Ask the server for the modal's list of one episode with this viewer's preferences.
 * @param {{ client: { rank: Function } | null, anilistId: number, episode: number, resolution?: string | null, seasonal?: any, app?: any,
 *   lastUsed?: any, lastSelected?: string | null, checks?: Record<string, any> }} o
 * @returns {Promise<{ status: 'ok', view: ReturnType<typeof rankedModalView> } | { status: 'none' | 'refused' | 'busy' | 'unreachable', message: string | null, retryAfterSeconds?: number }>}
 */
export async function loadRankedModal ({ client, anilistId, episode, resolution = null, seasonal = {}, app = {}, lastUsed = null, lastSelected = null, checks = {} }) {
  if (!client) return { status: 'unreachable', message: RANK_OUTAGE_MESSAGES.unreachable }
  const prefs = rankPrefsFor({ anilistId, seasonal, app, resolution, lastUsed, lastSelected })
  const got = await client.rank({ anilistId, episode }, prefs)
  if (got?.status === 'ok') return { status: 'ok', view: rankedModalView(got.body, { episode, checks }) }
  const status = got?.status === 'none' || got?.status === 'refused' || got?.status === 'busy' ? got.status : 'unreachable'
  return { status, message: status === 'none' ? null : RANK_OUTAGE_MESSAGES[status], ...(got?.retryAfterSeconds ? { retryAfterSeconds: got.retryAfterSeconds } : {}) }
}
