/**
 * The torrent modal's list from the index server (owner 2026-11-02 "App relies only on the index API"): the releases, their
 * facts and proofs are the server's `RankResponse`, and each served row is mapped here onto the fields
 * the modal's card reads. Owner 2026-11-12: "do re-ordering on the client": the app is to order and filter the episode's one
 * published list for the viewer's settings itself. Until that is in, a list for settings other than the published file's is
 * still asked from the server (`POST /rank`) and shown in the order it came. An outage is the modal's empty state.
 *
 * A served row keeps its stable key (`key`), and an uncounted copy sits right under its release (`copyKey`). What the card says
 * (the cleaned name, labels, terms, size per episode, seeder badge, score peek) is the server's, under `served`.
 */
import { rankPrefsFor } from './rankPrefs.js'
import { unmeasuredProven, applySeederCheck } from './modalView.js'
import { isAdultRow, isSukebeiUrl, adultAllowed } from './sukebei.js'
import { servedNzbIdentity } from './usenetIndexers.js'
import { listInOrder } from './orderedList.js'
import { orderListFile, hasSearchOverrides } from './listOrderRules.js'
import { detectResolution } from './releaseQuality.js'
import { inferOwnSeason, isClearlyElsewhere } from './possiblyInaccurate.js'
import { HEX40 } from '../../lib/hash.js'

/** The modal's plain words for a list the server could not give (no technical detail: owner, no technical tooltips). */
export const RANK_OUTAGE_MESSAGES = Object.freeze({
  refused: 'Shiro cannot look for episodes right now because the search service is unavailable. Try again later.',
  busy: "Shiro's search service is busy right now. Try again in a moment.",
  unreachable: 'Shiro could not connect to the search service. Check your internet connection and try again.',
  // Still no list after every ask (below): the line, and what to do.
  looking: 'Shiro is still looking for downloads of this episode. Try again in a moment.'
})

/** Shown in the window while the server is still making the episode's list and the app is waiting to ask again. */
export const RANK_LOOKING_LINE = 'Shiro is still looking for downloads of this episode.'
/**
 * The episode's place in the search service's queue, under the looking line (R224 "return the queue information instantly"; the
 * words are a chat's, R458, listed for the owner to correct). `ahead`: the episodes before it (0: next); `waitSeconds`: the
 * service's estimate, or null. Null when there is no place to show.
 * @param {{ ahead: number, waitSeconds: number | null } | null | undefined} place
 */
export function rankQueueLine (place) {
  const ahead = Number(place?.ahead)
  if (!Number.isSafeInteger(ahead) || ahead < 0) return null
  const where = ahead === 0 ? 'Your episode is next in line at Shiro\'s search service.' : `${ahead} ${ahead === 1 ? 'episode is' : 'episodes are'} ahead of yours at Shiro's search service.`
  const seconds = Number(place?.waitSeconds)
  if (!Number.isFinite(seconds) || seconds <= 0) return where
  const minutes = Math.round(seconds / 60)
  return `${where} ${seconds < 60 ? 'Less than a minute' : minutes <= 1 ? 'About 1 minute' : `About ${minutes} minutes`} to go.`
}
/** How often the list is asked for in all while the server says "still looking" (20 s apart as it states: about 3 minutes). */
export const LOOKING_MAX_ASKS = 10
/** The wait the server states is kept within these (seconds). */
export const LOOKING_WAIT_SECONDS = Object.freeze({ min: 5, max: 60, stated: 20 })

const str = (v) => (typeof v === 'string' ? v : '')

/**
 * One served `Row` as the modal's card reads it.
 * @param {any} row served `Row`
 * @param {{ episode?: number | null }} [ctx] the episode the modal lists
 */
export function modalRowOf (row, { episode = null } = {}) {
  const hash = str(row?.hash).toLowerCase()
  const covered = Number(row?.episodesCovered)
  const pack = Number.isFinite(covered) && covered > 1
  const uploaded = Date.parse(str(row?.uploaded))
  const post = row?.kind === 'nzb' ? servedNzbIdentity(row?.nzb) : null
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
    // The post's name (`nzb:<site>:<id>`, as servedDelivery.js names it): the row's "Not this Usenet post" entry reads it
    // (nzbJobRetry.js `postOf`). Empty for a torrent or a post the app's Usenet rule does not take.
    guid: post ? `nzb:${post.indexer}:${post.id}` : '',
    pageUrl: str(row?.pageUrl),
    toshoUrl: str(row?.toshoUrl),
    // The Mirrors dialog lists these as served; the app looks no mirror up itself.
    mirrors: Array.isArray(row?.mirrors) ? row.mirrors.filter((m) => m && typeof m.url === 'string') : [],
    // How many website links are known for the release (its `mirrorCount`; null when unknown): the row's
    // "Website links" button shows from this count before expanding.
    mirrorCount: Number.isSafeInteger(row?.mirrorCount) && row.mirrorCount >= 0 ? row.mirrorCount : null,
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
    parseObject: {
      release_group: str(row?.group),
      file_name: str(row?.title),
      ...(row?.resolution ? { video_resolution: str(row.resolution) } : (row?.parseObject?.video_resolution ? { video_resolution: str(row.parseObject.video_resolution) } : {})),
      ...(pack || episode == null ? {} : { episode_number: episode })
    },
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
    // The files the server proved for this episode; a hand queue or play passes them on (torrentDelivery.js
    // `rowDeliveryStage`). Null for an NZB, a row without a file list, or past the server's first rows.
    delivery: row?.delivery && typeof row.delivery === 'object' ? row.delivery : null,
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
 * @param {any} body served `RankResponse`
 * @param {{ episode?: number | null, checks?: Record<string, { seeders: number, at: number }>, now?: number }} [o]
 */
export function rankedModalView (body, { episode = null, anilistId = null, totalEpisodes = null, checks = {}, now = Date.now(), allowAdult = false, titles = [] } = {}) {
  const s = body?.sections || {}
  const cleanTitles = Array.isArray(titles) ? titles.filter(Boolean) : []
  const ownSeason = inferOwnSeason(s, cleanTitles)
  const resolvedId = Number(anilistId ?? body?.anilistId) || null
  const resolvedEp = Number(episode ?? body?.episode) || null
  const resolvedTotal = Number(totalEpisodes ?? body?.episodes) || null
  // Adult content off: no adult row (the server's `adult: true`, or a Sukebei listing) is shown, in any section, and no Sukebei
  // mirror of another row (sukebei.js).
  const shown = (/** @type {any} */ r) => allowAdult || !isAdultRow(r)
  const keepNotElsewhere = (/** @type {any} */ r) => shown(r) && !isClearlyElsewhere(r, {
    ownSeason,
    titles: cleanTitles,
    anilistId: resolvedId,
    episode: resolvedEp,
    totalEpisodes: resolvedTotal
  })
  /** @type {Map<string, any>} */
  const byKey = new Map()
  const card = (/** @type {any} */ r) => {
    const key = str(r?.key)
    if (key && byKey.has(key)) return byKey.get(key)
    const row = modalRowOf(r, { episode })
    if (!allowAdult) row.mirrors = row.mirrors.filter((m) => !isSukebeiUrl(m.url) && String(m.host || '').toLowerCase() !== 'sukebei')
    if (key) byKey.set(key, row)
    return row
  }
  const list = (v, pred = shown) => (Array.isArray(v) ? v.filter(pred).map(card) : [])
  // Keep every Usenet (NZB) row strictly inside the dedicated Usenet section so torrent tabs
  // (Recommended, Other language, Unconfirmed, Unseeded) are never cluttered by Usenet duplicates.
  const usenetSeen = new Set()
  const usenetAll = []
  const pushUsenet = (row) => {
    if (!row) return
    const k = row.key || `${row.hash}:${row.title}`
    if (usenetSeen.has(k)) return
    usenetSeen.add(k)
    usenetAll.push(row)
  }
  const splitUsenet = (rows) => {
    const out = []
    for (const r of rows) {
      if (r?.kind === 'nzb') pushUsenet(r)
      else out.push(r)
    }
    return out
  }
  for (const r of list(s.usenet)) pushUsenet(r)
  const recommended = splitUsenet(list(s.recommended))
  const unconfirmed = splitUsenet(list(s.unconfirmed))
  const foreign = splitUsenet(list(s.foreign))
  const possible = splitUsenet(list(s.possible, keepNotElsewhere))
  const unseeded = splitUsenet(list(s.unseeded))
  let cut = recommended.length
  while (cut > 0 && unmeasuredProven(recommended[cut - 1])) cut--
  const view = {
    results: underTheirRelease(recommended.slice(0, cut), unconfirmed),
    unmeasuredResults: recommended.slice(cut),
    usenetResults: usenetAll,
    privateResults: Array.isArray(s.private) ? s.private.filter(shown).map(privateModalRowOf) : [],
    foreignResults: foreign,
    possibleResults: possible,
    deadResults: unseeded,
    rawResults: list(s.raw, keepNotElsewhere),
    hiddenRevisions: Number(body?.hiddenRevisions) || 0,
    resolution: body?.resolution && typeof body.resolution === 'object'
      ? { relaxed: body.resolution.relaxed === true, matched: Number(body.resolution.matched) || 0, wanted: str(body.resolution.wanted) }
      : null,
    autoplay: (body?.autoplay && byKey.get(String(body.autoplay))) || null,
    // The server's pick with these preferences: a Usenet post queued by hand downloads the files the pick proved for it, as AutoGrab
    // does (nzbDelivery.js `handQueueNzbSelection`). Not shown, never reordered.
    pick: body?.pick && typeof body.pick === 'object' ? body.pick : null
  }
  for (const row of byKey.values()) applySeederCheck(row, checks, now)
  return view
}

/** The view's row lists, every one an array. */
const VIEW_LISTS = ['results', 'unmeasuredResults', 'usenetResults', 'privateResults', 'foreignResults', 'possibleResults', 'deadResults', 'rawResults']

/**
 * The viewer's own copies of this episode (the "Local (Completed / Seeding / Staging / Now Playing)" rows, built from the
 * torrent client's lists as the extension view builds them) in the server's view: a local copy of a listed release keeps the
 * server's row, which says it is local (`source`, the card's drive icon, in every section that lists it); a copy the server does
 * not list leads Recommended, in the order given. Nothing else moves: the server's order, sections and autoplay row stay as
 * served. With no view (nothing found, or the list unavailable), the local copies are the whole list.
 * @template {{ hash?: string, source?: any }} L
 * @param {ReturnType<typeof rankedModalView> | null | undefined} view @param {L[] | null | undefined} localRows
 */
export function withLocalRows (view, localRows) {
  const base = view || rankedModalView(null)
  if (!localRows?.length) return base
  /** @type {Map<string, any[]>} */
  const listed = new Map()
  for (const k of VIEW_LISTS) {
    for (const row of /** @type {any} */ (base)[k] || []) {
      if (!row?.hash) continue
      const rows = listed.get(row.hash) || []
      if (!rows.includes(row)) rows.push(row)
      listed.set(row.hash, rows)
    }
  }
  const seen = new Set()
  const extra = []
  for (const local of localRows) {
    const hash = str(local?.hash).toLowerCase()
    if (!HEX40.test(hash) || seen.has(hash)) continue
    seen.add(hash)
    const served = listed.get(hash)
    if (served) for (const row of served) row.source = local.source
    else extra.push(local)
  }
  return extra.length ? { ...base, results: [...extra, ...base.results] } : base
}

/**
 * "Reset group" on the open list (owner 2026-11-05: "never jump mid-action"): every
 * row stays in its place and section, in the same order, and only stops saying "Last used". A row the last-used rung placed says
 * its section ("Recent") in that chip's place instead, as a card with no last-used group does (modalCard.js `releaseCardFacts`).
 * A "Pinned" group is configuration and stays. The order without the group comes with the next request (reopening the modal,
 * another episode or resolution, Refresh). Rows are changed in place; returns how many changed (the caller redraws the cards).
 * @param {ReturnType<typeof rankedModalView> | null | undefined} view
 */
export function forgetLastUsedInPlace (view) {
  if (!view) return 0
  const seen = new Set()
  let changed = 0
  for (const k of VIEW_LISTS) {
    for (const row of /** @type {any} */ (view)[k] || []) {
      if (!row?.served || seen.has(row)) continue
      seen.add(row)
      const labels = row.served.labels || []
      const at = labels.findIndex((l) => l?.text === 'Last used')
      if (at < 0) continue
      const cls = `section-${row.ladderSection}`
      const section = row.ladderSection === 'recent' && row.served.sectionLabel && !labels.some((l) => l?.cls === cls)
        ? [{ text: row.served.sectionLabel, cls }]
        : []
      row.served.labels = [...labels.slice(0, at), ...section, ...labels.slice(at + 1)]
      changed++
    }
  }
  return changed
}

/** Whether a view lists any release at all. @param {ReturnType<typeof rankedModalView> | null | undefined} view */
export function rankedViewIsEmpty (view) {
  return !view || !VIEW_LISTS.some((k) => /** @type {any} */ (view)[k]?.length)
}

/**
 * Whether a viewer's `/rank` preferences are the ones a prebuilt list was made with (`profile`): the same keys and values, objects
 * compared whatever their key order, lists in order. A key absent on one side and present on the other is a difference: a hand pick
 * (`userInitiated`, which may take untrusted rows) and skipped releases (`excludeHashes`, which change the pick) always ask /rank.
 * @param {Record<string, any>} prefs @param {Record<string, any> | null | undefined} profile
 */
export function sameRankProfile (prefs, profile) {
  if (!profile || typeof profile !== 'object') return false
  const norm = (o) => JSON.stringify(Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined)),
    (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x))
  return norm(prefs) === norm(profile)
}

/**
 * How long a list asked from the server is kept (below). The same ten minutes AutoGrab keeps its own pick's reply for
 * (client.js RANK_ANSWER_TTL_MS): long enough that looking at a list again, going to the next episode and back, or reopening the
 * window asks nothing; short enough that the seeder counts on the rows are never older than that.
 */
export const LIST_REPLY_KEPT_MS = 10 * 60_000
/** How many lists are kept at once (the oldest goes first). */
const LIST_REPLIES_KEPT = 60
/** @type {WeakMap<object, Map<string, { body: any, at: number, version: string }>>} the kept replies, per server client */
const keptByClient = new WeakMap()
const keptFor = (client) => { let m = keptByClient.get(client); if (!m) { m = new Map(); keptByClient.set(client, m) } return m }
/** @type {WeakMap<object, Map<string, Promise<{ got: any, version: string }>>>} concurrent `POST /rank` requests per server client */
const inFlightByClient = new WeakMap()
const inFlightFor = (client) => { let m = inFlightByClient.get(client); if (!m) { m = new Map(); inFlightByClient.set(client, m) } return m }
/** The preferences as one text, whatever their key order. */
const prefsKey = (prefs) => JSON.stringify(prefs || {}, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x))

/**
 * Whether `prefs` definitely differs from the server's single prebuilt `.rank.json` profile (remembered group, hand-picked hash,
 * skipped releases, hand-pick mode, show override, or non-default resolution/language/size/Usenet). When true and no fresh kept
 * reply exists yet, `.rank.json` (only needed for its `builtAt` version) runs concurrently with `POST /rank` instead of adding a
 * sequential round-trip before `POST /rank` starts.
 * @param {Record<string, any>} prefs
 */
export function cannotMatchDefaultRankFile (prefs) {
  if (!prefs || typeof prefs !== 'object') return false
  if (prefs.lastUsed || prefs.lastSelected || prefs.excludeHashes?.length || prefs.userInitiated || prefs.show) return true
  if (prefs.resolution && prefs.resolution !== '1080') return true
  if (prefs.preferDubs === true || prefs.usenet?.enabled === true) return true
  if (prefs.audioLanguage && prefs.audioLanguage !== 'jpn') return true
  if (prefs.subtitleLanguage && prefs.subtitleLanguage !== 'eng') return true
  if (prefs.size && prefs.size !== 'standard') return true
  if (prefs.untrustedDownloads && prefs.untrustedDownloads !== 'last') return true
  return false
}

/**
 * Ask the server for the modal's list of one episode with this viewer's preferences.
 *
 * A list asked from the server (the viewer's preferences are not the published file's: a remembered group, another
 * resolution, own trusted groups) is KEPT: opening the same list again asks nothing while the viewer's preferences are the
 * same, the episode's ready-made file is the same one (its `builtAt`: the server makes a new file when anything about the
 * episode changed) and the reply is under ten minutes old. Before, every opening of a list by a viewer who remembers a group
 * was a request the server answered one at a time. A stopgap: it goes, with the request itself, when the app orders the
 * published list (above). The window's Refresh asks afresh (`fresh`).
 * @param {{ client: { rank: Function } | null, anilistId: number, episode: number, resolution?: string | null, seasonal?: any, app?: any,
 *   lastUsed?: any, lastSelected?: string | null, excludeHashes?: string[], checks?: Record<string, any>,
 *   onLooking?: (seconds: number) => void, stillWanted?: () => boolean, wait?: (ms: number) => Promise<void>, fresh?: boolean, now?: number }} o
 *   `onLooking`: the server is still making the list and the app waits `seconds` before it asks again; `stillWanted`: false once
 *   the window moved on (no further ask is made); `fresh`: the viewer asked for the list again (Refresh): the kept reply is not used
 * @returns {Promise<{ status: 'ok', view: ReturnType<typeof rankedModalView> } | { status: 'none' | 'refused' | 'busy' | 'looking' | 'unreachable', message: string | null, retryAfterSeconds?: number }>}
 */
export function applyStrictResolutionToView (view, resolution, strictResolution) {
  const want = String(resolution || '').replace(/p$/i, '').trim()
  if (!strictResolution || !want || !view) return view
  const matches = (row) => detectResolution(String(row?.title || row?.served?.displayName || ''), row?.parseObject) === want
  const results = Array.isArray(view.results) ? view.results.filter(matches) : view.results
  const unmeasuredResults = Array.isArray(view.unmeasuredResults) ? view.unmeasuredResults.filter(matches) : view.unmeasuredResults
  const usenetResults = Array.isArray(view.usenetResults) ? view.usenetResults.filter(matches) : view.usenetResults
  const foreignResults = Array.isArray(view.foreignResults) ? view.foreignResults.filter(matches) : view.foreignResults
  const possibleResults = Array.isArray(view.possibleResults) ? view.possibleResults.filter(matches) : view.possibleResults
  const deadResults = Array.isArray(view.deadResults) ? view.deadResults.filter(matches) : view.deadResults
  const privateResults = Array.isArray(view.privateResults) ? view.privateResults.filter(matches) : view.privateResults
  const rawResults = Array.isArray(view.rawResults) ? view.rawResults.filter(matches) : view.rawResults
  const autoplay = view.autoplay && matches(view.autoplay) ? view.autoplay : (results?.[0] || null)
  return {
    ...view,
    results,
    unmeasuredResults,
    usenetResults,
    foreignResults,
    possibleResults,
    deadResults,
    privateResults,
    rawResults,
    autoplay,
    resolution: view.resolution ? { ...view.resolution, relaxed: false, matched: results?.length || 0, wanted: want } : view.resolution
  }
}

export async function loadRankedModal ({ client, anilistId, episode, totalEpisodes = null, titles = [], resolution = null, strictResolution = false, seasonal = {}, app = {}, lastUsed = null, lastSelected = null, excludeHashes = [], checks = {}, onLooking = null, stillWanted = () => true, maxAsks = LOOKING_MAX_ASKS, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), fresh = false, now = Date.now() }) {
  if (!client) return { status: 'unreachable', message: RANK_OUTAGE_MESSAGES.unreachable }
  const prefs = rankPrefsFor({ anilistId, seasonal, app, resolution, lastUsed, lastSelected, excludeHashes })
  const allowAdult = adultAllowed(app)
  // Owner 2026-11-12 (p4-4-14): try the episode's ONE published `.list.json` FIRST and order/filter it locally for this viewer's
  // settings (ZERO POST /rank call, instant re-sorting on preference/resolution changes). Only if `.list.json` returns 404 (not
  // yet converted on the server during p4-4-13 rollout) or the viewer set show-level search overrides, fall back cleanly to
  // `.rank.json` / `POST /rank`.
  if (!hasSearchOverrides(prefs) && typeof client.listFile === 'function') {
    const rawList = await client.listFile({ anilistId, episode }, { fresh })
    if (rawList) {
      const { lastUsed: used, lastSelected: selected, excludeHashes: left, userInitiated: byHand, ...settings } = prefs
      const viewer = {
        settings,
        lastUsed: used ? { group: used.group, ...(used.resolution ? { resolution: used.resolution } : {}), ...(used.bytesPerEpisode ? { bytesPerEpisode: used.bytesPerEpisode } : {}), ...(used.episode != null ? { episode: used.episode } : {}) } : null,
        lastSelected: selected?.hash ?? null,
        excludeHashes: left || [],
        seederChecks: checks && typeof checks === 'object' ? checks : {},
        userInitiated: byHand === true,
        strictResolution: Boolean(strictResolution),
        now
      }
      let made = null
      try { made = orderListFile(rawList, viewer) } catch { made = null }
      const ordered = made ? listInOrder(rawList, made) : null
      if (ordered) return { status: 'ok', view: applyStrictResolutionToView(rankedModalView(ordered, { episode, anilistId, totalEpisodes, checks, allowAdult, titles }), prefs.resolution, Boolean(strictResolution)), source: 'list' }
    }
  }
  const kept = keptFor(client)
  const keptKey = `${anilistId}:${episode}:${strictResolution ? 'strict:' : ''}${prefsKey(prefs)}`
  const hit = kept.get(keptKey)
  const hitFresh = Boolean(hit && !fresh && now - hit.at >= 0 && now - hit.at < LIST_REPLY_KEPT_MS)
  const inFlight = inFlightFor(client)
  let version = ''
  let got = null

  if (!fresh && inFlight.has(keptKey)) {
    const shared = await inFlight.get(keptKey)
    got = shared.got
    version = shared.version
  } else if (!hitFresh && cannotMatchDefaultRankFile(prefs)) {
    // `.rank.json` cannot match non-default preferences, so kick off `.rank.json` (for its `builtAt` version) and `POST /rank`
    // concurrently instead of waiting an extra round-trip before `POST /rank` starts.
    kept.delete(keptKey)
    const run = (async () => {
      const filePromise = typeof client.rankFile === 'function' ? client.rankFile({ anilistId, episode }) : Promise.resolve(null)
      const rankPromise = client.rank({ anilistId, episode }, prefs)
      const [file, res] = await Promise.all([filePromise, rankPromise])
      return { got: res, version: String(file?.builtAt ?? '') }
    })()
    if (!fresh) {
      inFlight.set(keptKey, run)
      run.finally(() => { if (inFlight.get(keptKey) === run) inFlight.delete(keptKey) })
    }
    const res = await run
    got = res.got
    version = res.version
  } else {
    // Graceful fallback during rollout (`p4-4-13`): prebuilt `.rank.json` when profile matches, else kept reply or `POST /rank`.
    const file = typeof client.rankFile === 'function' ? await client.rankFile({ anilistId, episode }) : null
    if (file && sameRankProfile(prefs, file.profile)) return { status: 'ok', view: applyStrictResolutionToView(rankedModalView(file, { episode, anilistId, totalEpisodes, checks, allowAdult, titles }), prefs.resolution, strictResolution), source: 'file' }
    version = String(file?.builtAt ?? '')
    if (hitFresh && hit.version === version) {
      return { status: 'ok', view: applyStrictResolutionToView(rankedModalView(hit.body, { episode, anilistId, totalEpisodes, checks, allowAdult, titles }), prefs.resolution, strictResolution), source: 'kept' }
    }
    kept.delete(keptKey)
    const run = (async () => ({ got: await client.rank({ anilistId, episode }, prefs), version }))()
    if (!fresh) {
      inFlight.set(keptKey, run)
      run.finally(() => { if (inFlight.get(keptKey) === run) inFlight.delete(keptKey) })
    }
    got = (await run).got
  }

  // "Still looking": asked again by itself after the seconds the server states, while the window still wants this list.
  const askLimit = Math.max(1, Number(maxAsks) || LOOKING_MAX_ASKS)
  for (let asks = 1; got?.status === 'looking' && asks < askLimit && stillWanted(); asks++) {
    const stated = Number(got.retryAfterSeconds)
    const seconds = Math.min(LOOKING_WAIT_SECONDS.max, Math.max(LOOKING_WAIT_SECONDS.min, Number.isFinite(stated) && stated > 0 ? stated : LOOKING_WAIT_SECONDS.stated))
    onLooking?.(seconds)
    await wait(seconds * 1000)
    if (!stillWanted()) break
    got = await client.rank({ anilistId, episode }, prefs)
  }
  if (got?.status === 'ok') {
    kept.set(keptKey, { body: got.body, at: now, version })
    if (kept.size > LIST_REPLIES_KEPT) kept.delete(kept.keys().next().value)
    return { status: 'ok', view: applyStrictResolutionToView(rankedModalView(got.body, { episode, anilistId, totalEpisodes, checks, allowAdult, titles }), prefs.resolution, strictResolution), source: 'rank' }
  }
  const status = got?.status === 'none' || got?.status === 'refused' || got?.status === 'busy' || got?.status === 'looking' ? got.status : 'unreachable'
  return { status, message: status === 'none' ? null : RANK_OUTAGE_MESSAGES[status], ...(got?.retryAfterSeconds ? { retryAfterSeconds: got.retryAfterSeconds } : {}), ...(typeof got?.error === 'string' ? { error: got.error } : {}) }
}

/**
 * Warm an episode's release list in the background before the user clicks it:
 * - `full: false` (episode-row hover): only fetches the cheap static `.list.json` (zero server `/rank` work; if 404, records the
 *   miss briefly so clicking skips the 404 round-trip).
 * - `full: true` (show Details open for the next unwatched episode): runs one `loadRankedModal` pass (never loops on `looking`)
 *   so clicking the episode right away hits cache or shares the in-flight request.
 * Never rejects.
 */
export function warmEpisodeReleases ({ client, anilistId, episode, resolution = null, seasonal = {}, app = {}, lastUsed = null, lastSelected = null, checks = {}, full = false } = {}) {
  if (!client || !Number.isSafeInteger(Number(anilistId)) || Number(anilistId) <= 0 || !Number.isSafeInteger(Number(episode)) || Number(episode) < 0) return Promise.resolve()
  if (!full) {
    return typeof client.listFile === 'function' ? Promise.resolve(client.listFile({ anilistId: Number(anilistId), episode: Number(episode) })).then(() => {}, () => {}) : Promise.resolve()
  }
  return loadRankedModal({
    client,
    anilistId: Number(anilistId),
    episode: Number(episode),
    resolution,
    seasonal,
    app,
    lastUsed,
    lastSelected,
    checks,
    stillWanted: () => false
  }).then(() => {}, () => {})
}
