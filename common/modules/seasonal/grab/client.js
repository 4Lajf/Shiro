import { writable } from 'simple-store-svelte'
import { SEASONAL, TORRENT } from '@/modules/bridge.js'
import { getSeasonalSettings, seasonalSettings } from '../settings.js'
import { buildGrabWorkQueue } from './workQueue.js'
import { inQuietHours, groupPreferencesFor } from './grabPrefs.js'
import { servedDeliveryFor, rankedDeliveryFor, foreignOnlyMatches, servedPrivatelyAvailable } from './servedDelivery.js'
import { rankPrefsFor, picksDifferently } from './rankPrefs.js'
import { DEFAULT_SEASONAL } from '../defaults.js'
import { releaseIndexSearchRows } from './releaseIndexSearch.js'
import { missingEpisodeList, runMissingSequence, withManualPicker } from './runMissing.js'
import { enqueueCandidate, isAlreadyLocal } from './enqueue.js'
import { startStatusBridge } from './statusBridge.js'
import { getSeasonalListEntries } from '../listTargets.js'
import Helper from '@/modules/providers/helper.js'
import { classifyNsfwMode } from './nsfwHosts.js'
import { rememberGroup, lastGroupFor } from './groupAffinity.js'
import { takenLineOf } from './releaseLine.js'
import { deadRetriesExhausted } from './hashRematch.js'
import { settings as appSettings } from '@/modules/settings.js'
import { defaults as appDefaults } from '@/modules/util.js'
import { followShiruSource, releaseIndexClient, shareMeasuredSeeders, RELEASE_INDEX_DEFAULT_URL } from './releaseIndexClient.js'
import { servedPreflight } from './servedPreflight.js'
import { usenetDownloadReady, nzbBlockedReason } from './usenetReady.js'
import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:grab')

const MAX_SEARCHES_PER_SWEEP = 10
const SEARCH_GAP_MS = 600

const MAX_ENQUEUES_PER_SWEEP = 8

/** Preflight refusals by info hash (preflightAndTake): 0 seeders asked again after 30 min, gone from Nyaa after a day. */
const PREFLIGHT_REFUSAL_MEMO_MS = 30 * 60_000
const PREFLIGHT_DELETED_MEMO_MS = 24 * 60 * 60_000
/** Per connected index client (a new connection starts empty). @type {WeakMap<object, Map<string, { pre: any, until: number }>>} */
const preflightRefusalsByClient = new WeakMap()

/**
 * /rank answers by (show, episode, preferences), reused until the episode's file or a release event changes it (B11 of the
 * 2026-11-06 waste audit): a viewer with any non-default pick setting would otherwise send every target to /rank on every sweep.
 * Kept per connected index client (a new connection starts empty), for the episode file's own reuse time (10 min).
 * @type {WeakMap<object, Map<string, { body: any, at: number, servedAt: string | null }>>}
 */
const rankAnswersByClient = new WeakMap()
const RANK_ANSWER_TTL_MS = 10 * 60_000
/** @template V @param {WeakMap<object, Map<string, V>>} byClient @param {object} client @returns {Map<string, V>} */
const mapFor = (byClient, client) => { let m = byClient.get(client); if (!m) { m = new Map(); byClient.set(client, m) } return m }

/** @type {import('simple-store-svelte').Writable<import('./types.js').GrabEvent[]>} */
export const grabQueue = writable([])

/** @type {import('simple-store-svelte').Writable<'idle' | 'running' | 'error'>} */
export const grabStatus = writable('idle')

/** @type {import('simple-store-svelte').Writable<string | null>} */
export const grabError = writable(null)

/** Show currently searched on seasonal home poster cards. */
/** @type {import('simple-store-svelte').Writable<{ anilistId: number, episode: number } | null>} */
export const grabSearching = writable(null)

/** @type {import('simple-store-svelte').Writable<{ lastPollAt: number | null, nextPollAt: number | null, quiet: boolean, running: boolean }>} */
export const grabMeta = writable({ lastPollAt: null, nextPollAt: null, quiet: false, running: false })

/**
 * Last sweep debug log (Shift+Grab). Per-target queries, hit counts, skip tallies.
 * @type {import('simple-store-svelte').Writable<null | {
 *   at: number,
 *   stats: { matched: number, skipped: number, searched: number, enqueued: number },
 *   targets: Array<{
 *     anilistId: number,
 *     displayTitle: string,
 *     episode: number,
 *     queries: Array<{ q: string, ok: boolean, count: number, error?: string }>,
 *     itemCount: number,
 *     sampleTitles: string[],
 *     outcome: string,
 *     reason?: string,
 *     skipReasons?: Record<string, number>,
 *     skipSamples?: Array<{ reason: string, title?: string, group?: string }>
 *   }>
 * }>}
 */
export const grabDebugLog = writable(null)

/** Centered AutoGrab debug modal visibility (Shift+Grab / Shift+AutoGrab info). */
export const grabDebugOpen = writable(false)

/** Optional AniList id to focus when opening the debug modal from a poster. */
export const grabDebugFocusId = writable(/** @type {number | null} */ (null))

/**
 * Open the centered AutoGrab debug modal.
 * @param {{ anilistId?: number | null }} [opts]
 */
export function openGrabDebug ({ anilistId = null } = {}) {
  grabDebugFocusId.value = anilistId != null ? Number(anilistId) : null
  grabDebugOpen.value = true
}

let pollTimer = null
let sweepPromise = null
let started = false
/** @type {null | any[]} */
let activeDebugTargets = null
/** The last sweep's soonest "ask again in" from a busy index (port audit 9 G7), read once by the next poll's timer. @type {number | null} */
let indexRetryAfterSec = null
// The soonest a busy index's retry-after brings the next automatic poll forward to.
const INDEX_RETRY_FLOOR_SEC = 15

/**
 * Seconds until the next automatic poll: the poll interval (at least a minute), or sooner when the index answered busy and said when
 * to ask again (port audit 9 G7: its "served build is loading" 503 says 30 s; never later than the interval, never under 15 s).
 * @param {unknown} intervalSec `settings.pollIntervalSec` @param {unknown} [retryAfterSeconds] the sweep's `retryAfterSeconds`
 */
export function nextPollDelaySec (intervalSec, retryAfterSeconds = null) {
  const sec = Math.max(60, Number(intervalSec) || 300)
  const after = Number(retryAfterSeconds)
  return Number.isFinite(after) && after > 0 ? Math.min(sec, Math.max(INDEX_RETRY_FLOOR_SEC, Math.ceil(after))) : sec
}

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The episode's AniList airing time, for a ledger row this sweep writes. The pending-decisions
 * banner fires 24 hours after it (`decisionClock`), and the cached media the banner reads often
 * has no schedule node, while the target was built with one.
 * @param {import('./types.js').GrabTarget} target
 */
function airedAtField (target) {
  const at = Number(target?.airedAt)
  return Number.isFinite(at) && at > 0 ? { airedAt: at } : {}
}

export async function refreshGrabQueue () {
  try {
    const queue = await SEASONAL.getQueue()
    grabQueue.value = Array.isArray(queue) ? queue : []
  } catch (e) {
    debug('getQueue failed', e)
  }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ manual?: boolean, debug?: boolean, thorough?: boolean }} opts
 * @param {{ matched: number, skipped: number, searched: number, enqueued: number, misses?: Array<{ anilistId: number, episode: number, reason: string }> }} stats
 */
async function processTarget (target, settings, opts, stats) {
  if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
  if (stats.enqueued >= MAX_ENQUEUES_PER_SWEEP) return

  grabSearching.value = { anilistId: target.anilistId, episode: target.nextEpisode }
  const before = { matched: stats.matched, enqueued: stats.enqueued }
  try {
    await processTargetBody(target, settings, opts, stats)
    // A hand-asked episode that took nothing is the user's to pick (`grabShow` hands it to the
    // search modal): matched counts a release taken or already on disk, so neither moving means
    // the sweep ended at a skip or a failed delivery — whose reason the ledger row now holds.
    if (opts.manual && stats.matched === before.matched && stats.enqueued === before.enqueued) {
      const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
      ;(stats.misses ||= []).push({ anilistId: target.anilistId, episode: target.nextEpisode, reason: flags?.grabReason || 'no_match' })
    }
  } finally {
    const cur = grabSearching.value
    if (cur?.anilistId === target.anilistId && cur?.episode === target.nextEpisode) {
      grabSearching.value = null
    }
  }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ manual?: boolean, debug?: boolean, thorough?: boolean }} opts
 * @param {{ matched: number, skipped: number, searched: number, enqueued: number }} stats
 */
async function processTargetBody (target, settings, opts, stats) {
  /** @type {any} */
  const dbg = opts.debug
    ? {
        anilistId: target.anilistId,
        displayTitle: target.displayTitle,
        episode: target.nextEpisode,
        queries: [],
        itemCount: 0,
        sampleTitles: [],
        outcome: 'pending'
      }
    : null

  const flags = await SEASONAL.ledgerFlags({
    anilistId: target.anilistId,
    episode: target.nextEpisode
  })
  // The user deliberately deleted or dismissed this episode — never fetch it again
  // on a sweep. Only an explicit retry (which clears the decline) may override it.
  if (flags?.declined && !opts.manual) {
    debug(`skip declined ${target.anilistId}:${target.nextEpisode}`)
    if (dbg) {
      dbg.outcome = 'skipped_declined'
      dbg.reason = 'declined'
      activeDebugTargets?.push(dbg)
    }
    return
  }
  // Manual grab may retry a false "queued" that never landed in Torrents
  if (flags?.claimedEpisode && !opts.manual) {
    debug(`skip claimed ${target.anilistId}:${target.nextEpisode}`)
    if (dbg) {
      dbg.outcome = 'skipped_claimed'
      dbg.reason = 'claimed'
      activeDebugTargets?.push(dbg)
    }
    return
  }
  const hold = ['queued', 'downloading', 'ready']
  if (hold.includes(flags?.grabStatus) && !opts.manual) {
    debug(`skip active ${flags.grabStatus} ${target.anilistId}:${target.nextEpisode}`)
    if (dbg) {
      dbg.outcome = 'skipped_active'
      dbg.reason = flags.grabStatus
      activeDebugTargets?.push(dbg)
    }
    return
  }
  // The dead-swarm cap: its last dead pick left the row `skipped`, which no sweep may search
  // again. It waits on the pending-decisions banner; a hand grab or retry still runs.
  if (deadRetriesExhausted({ status: flags?.grabStatus, reason: flags?.grabReason, deadRetries: flags?.deadRetries }) && !opts.manual) {
    debug(`skip dead-swarm cap ${target.anilistId}:${target.nextEpisode}`)
    if (dbg) {
      dbg.outcome = 'skipped_dead_swarm_cap'
      dbg.reason = 'dead_swarm'
      activeDebugTargets?.push(dbg)
    }
    return
  }

  if (await isAlreadyLocal(target.anilistId, target.nextEpisode)) {
    await SEASONAL.upsertGrab({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'ready',
      reason: 'already_local',
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
    stats.matched++
    if (dbg) {
      dbg.outcome = 'already_local'
      activeDebugTargets?.push(dbg)
    }
    return
  }

  const nsfwMode = classifyNsfwMode(
    { id: target.anilistId, isAdult: target.mediaIsAdult, genres: target.mediaGenres || [] },
    { adult: appSettings.value?.adult || 'none' }
  )
  if (nsfwMode == null) {
    stats.skipped++
    await SEASONAL.upsertGrab({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'skipped',
      reason: 'adult_blocked',
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
    if (dbg) {
      dbg.outcome = 'adult_blocked'
      dbg.reason = 'settings.adult blocks this media'
      activeDebugTargets?.push(dbg)
    }
    return
  }

  // AutoGrab picks from the Shiru source alone; with it turned off it records that and asks nothing (owner 2026-11-04 15:45).
  if (!shiruSourceEnabled()) return recordNeedsShiruSource(target, stats, dbg)

  if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
  stats.searched++

  // Context-menu / Grab next / library download: user asked for this episode. Trust is a
  // rule for every automatic download, airing or finished; a hand pick may take untrusted rows (and
  // still honour autoGrabSize). Automatic polls leave `userInitiated` unset.
  if (opts.manual) {
    target = { ...target, userInitiated: true }
  }

  // The index server picks (port audit G1; owner 2026-11-02 "App relies only on the index API", 2026-11-03 "Finder only in the
  // API"); the app searches, picks and walks nothing itself, and has no fallback of its own.
  // 1. The served answer, read with the episode's own file (no extra request): the unattended profile's pick, taken as served when
  //    this viewer's settings pick the same way (`picksDifferently`), the release was not tried already and continuity does not
  //    want another listed line. Its "nothing deliverable" stands.
  // 2. Otherwise POST /rank with this viewer's preferences, continuity (`lastUsed`) and the releases already tried (`excludeHashes`):
  //    its `pick` is taken (`rankedDeliveryFor`), with the served hand-off when the served answer delivered the same release.
  const indexClient = releaseIndexClient()
  if (!indexClient) return recordIndexUnavailable(target, stats, dbg, { status: 'unreachable', cause: 'no_index_connected' })
  await indexClient.prefetch(target)
  const answer = indexClient.answer(target)
  const rows = releaseIndexSearchRows(target, { primary: true })
  // The releases this viewer already tried (the run ledger's seen hashes: a dead swarm, a failed download). A hand grab may retry them.
  /** @type {string[]} */
  const tried = []
  if (!opts.manual) {
    for (const h of new Set(rows.map((r) => String(r?.infoHash || '').toLowerCase()).filter(Boolean))) {
      const f = await SEASONAL.ledgerFlags({ infoHash: h })
      if (f?.seenHash) tried.push(h)
    }
  }
  // Continuity: the group the show was last taken in (or a multi-episode run's lock) and its line, as AutoGrab's own gate reads them.
  const groupPrefs = groupPreferencesFor(target, settings)
  const lastUsed = groupPrefs.lastPlayedGroup
    ? { group: groupPrefs.lastPlayedGroup, resolution: groupPrefs.lastPlayedLine?.resolution, bytesPerEpisode: groupPrefs.lastPlayedLine?.bytesPerEpisode,
        episode: lastGroupFor(target.anilistId)?.episode }
    : null
  const prefs = rankPrefsFor({ anilistId: target.anilistId, seasonal: settings, app: { ...appDefaults, ...appSettings.value }, userInitiated: !!target.userInitiated,
    lastUsed, excludeHashes: tried })
  prefs.usenet = usenetStateOf(prefs.usenet, settings.usenet)
  const profile = rankPrefsFor({ anilistId: target.anilistId, seasonal: DEFAULT_SEASONAL, app: appDefaults })
  // Port audit 9 G1/G3: a served Usenet post this viewer cannot download (Usenet off or no client; no key for its indexer) is not taken.
  const nzbBlocked = (/** @type {any} */ item) => nzbBlockedReason(item, settings.usenet)
  const served = picksDifferently(prefs, profile)
    ? { decision: /** @type {const} */ ('rank'), reason: 'own_preferences' }
    : servedDeliveryFor({ answer, rows, prefs: groupPrefs, excludeHashes: tried, nzbBlocked, episodeMinutes: target.duration ?? null })
  if (dbg) dbg.served = served.decision === 'take' ? { decision: 'take', hash: served.item.infoHash, title: served.item.title } : served
  if (served.decision === 'take') {
    return preflightAndTake(target, served, stats, dbg, indexClient, { privatelyAvailable: servedPrivatelyAvailable({ answer }) })
  }
  if (served.decision === 'refuse') {
    return recordRefusal(target, served, stats, dbg, { foreign: foreignOnlyMatches({ answer }), privatelyAvailable: servedPrivatelyAvailable({ answer }) })
  }

  let ranked = await rankCached(indexClient, target, prefs, answer, rows)
  if (dbg) dbg.rank = { status: ranked.status, reason: served.reason, ...(ranked.status === 'ok' ? { pick: ranked.body?.pick?.btih ?? null, pickReason: ranked.body?.pick?.reason ?? null } : {}) }
  if (ranked.status === 'none') return recordRefusal(target, { reason: 'no_result', detail: { cause: 'index_no_target', ranked: true } }, stats, dbg)
  if (ranked.status !== 'ok') return recordIndexUnavailable(target, stats, dbg, { status: ranked.status, retryAfterSeconds: ranked.retryAfterSeconds ?? null, error: ranked.error ?? null })
  let picked = rankedDeliveryFor({ body: ranked.body, answer, rows })
  // A Usenet pick this viewer cannot download (port audit 9 G3: a post on an indexer it has no key for, which its Usenet-on request
  // may still get): asked once more with Usenet off, so the server's pick is its best torrent (or its reason when there is none).
  // Only the key's presence decides this; the key never leaves the settings.
  const blocked = picked.decision === 'take' && picked.item?.kind === 'nzb' ? nzbBlocked(picked.item) : null
  if (blocked && prefs.usenet?.enabled !== false) {
    ranked = await rankCached(indexClient, target, { ...prefs, usenet: { ...(prefs.usenet || {}), enabled: false } }, answer, rows)
    if (dbg) dbg.rankWithoutUsenet = { status: ranked.status, because: blocked, ...(ranked.status === 'ok' ? { pick: ranked.body?.pick?.btih ?? null, pickReason: ranked.body?.pick?.reason ?? null } : {}) }
    if (ranked.status === 'none') return recordRefusal(target, { reason: 'no_result', detail: { cause: 'index_no_target', ranked: true } }, stats, dbg)
    if (ranked.status !== 'ok') return recordIndexUnavailable(target, stats, dbg, { status: ranked.status, retryAfterSeconds: ranked.retryAfterSeconds ?? null, error: ranked.error ?? null })
    picked = rankedDeliveryFor({ body: ranked.body, answer, rows })
  }
  const privatelyAvailable = servedPrivatelyAvailable({ answer, body: ranked.body })
  // The only answer is a Usenet post this viewer cannot download (owner 2026-11-06: "Usenet should still answer but the app failing every
  // check is a bug becuase that cant be downloaded without creds and app should know about it but it should not impede the display of
  // such media"): the server listed it and held it back from the pick (`pick.usenetHeld`), so no torrent was there to take. Recorded in
  // plain words ("Only on Usenet, which is not set up" / "Usenet copy needs your key") instead of the walk's own reason, and asked again
  // on the next check; the post stays in the search modal's Usenet tab.
  const held = picked.decision === 'refuse' ? heldUsenetReason(ranked.body, blocked, nzbBlocked) : null
  if (held) return recordRefusal(target, { reason: held, detail: { cause: `ranked_usenet_held_${held}`, ranked: true, transient: true } }, stats, dbg, { privatelyAvailable })
  if (picked.decision === 'refuse') return recordRefusal(target, picked, stats, dbg, { foreign: foreignOnlyMatches({ body: ranked.body }), privatelyAvailable })
  // Still a post this viewer cannot download (a server that ignores `usenet.enabled: false`): never handed to enqueue, which would
  // fail it on every poll; recorded in plain words and asked again on the next check.
  const stillBlocked = picked.item?.kind === 'nzb' ? nzbBlocked(picked.item) : null
  if (stillBlocked) return recordRefusal(target, { reason: stillBlocked, detail: { cause: `ranked_nzb_${stillBlocked}`, ranked: true, transient: true } }, stats, dbg, { privatelyAvailable })
  return preflightAndTake(target, picked, stats, dbg, indexClient, { privatelyAvailable })
}

/**
 * Why AutoGrab took nothing when POST /rank held a Usenet post back from its pick (`pick.usenetHeld`, the viewer's `usenet.enabled: false`)
 * and had no torrent to pick instead: the reason that first blocked the post (`blocked`, port audit 9 G3), else the listed post's own
 * (`nzbBlocked` on the Usenet section's first NZB row), else `usenet_not_ready`. null when nothing was held.
 * @param {any} body the /rank response @param {string | null} blocked @param {(item: any) => string | null} nzbBlocked
 * @returns {string | null}
 */
export function heldUsenetReason (body, blocked, nzbBlocked) {
  if (body?.pick?.usenetHeld !== true) return null
  const post = (Array.isArray(body?.sections?.usenet) ? body.sections.usenet : []).find((r) => r?.kind === 'nzb') || null
  // A served row: judged by the link the app builds for its post, never its own (nzbDelivery.js `nzbDownloadUrl`).
  return blocked || (post ? nzbBlocked({ nzb: post.nzb ?? null, releaseIndex: true }) : null) || 'usenet_not_ready'
}

/**
 * The viewer's Usenet as AutoGrab can use it, in its POST /rank preferences (port audit 9 G1): `usenet.enabled` is true only when an
 * NZB can actually be downloaded (`usenetDownloadReady`: Usenet on and a download client set up), so the server, which picks no Usenet
 * post for `enabled: false` (it still lists it, owner 2026-11-06), never picks a post the enqueue would fail. Nothing else of the Usenet
 * settings is sent.
 * @param {Record<string, any> | undefined} pref `rankPrefsFor(...).usenet` @param {any} usenet `settings.seasonal.usenet`
 */
export function usenetStateOf (pref, usenet) {
  return { ...(pref || {}), enabled: usenetDownloadReady(usenet) }
}

/**
 * POST /rank, reusing an earlier `ok` answer for the same show, episode and preferences while the episode's served file is the same
 * one (its verdict, winner and served releases) and it is under RANK_ANSWER_TTL_MS old. A viewer's own grab always asks afresh.
 * @param {any} indexClient @param {any} target @param {Record<string, any>} prefs @param {any} answer the episode file's answer
 * @param {any[]} rows the episode file's served rows
 */
async function rankCached (indexClient, target, prefs, answer, rows) {
  if (target.userInitiated) return indexClient.rank(target, prefs)
  const key = `${target.anilistId}:${target.episode ?? target.nextEpisode}:${JSON.stringify(prefs)}`
  const servedAt = `${answer?.reason ?? ''}|${answer?.pick?.winner?.hash ?? ''}|${(rows || []).map((r) => r?.infoHash).join(',')}`
  const rankAnswers = mapFor(rankAnswersByClient, indexClient)
  const hit = rankAnswers.get(key)
  if (hit && hit.servedAt === servedAt && Date.now() - hit.at < RANK_ANSWER_TTL_MS) return { status: 'ok', body: hit.body }
  const ranked = await indexClient.rank(target, prefs)
  rankAnswers.delete(key)
  if (ranked.status === 'ok') {
    rankAnswers.set(key, { body: ranked.body, at: Date.now(), servedAt })
    if (rankAnswers.size > 300) rankAnswers.delete(rankAnswers.keys().next().value)
  }
  return ranked
}

/**
 * Every AutoGrab download, served answer or /rank pick (port audit 8 N2), passes the app's own checks first: the server judged the
 * release earlier and its swarm may have died since, so the app scrapes the trackers itself (a session safety check, R57; not an
 * owner rule) and asks the server whether the upload is still on Nyaa (port audit G3);
 * servedPreflight.js. Never a wait past the check; an unknown answer never blocks.
 * @param {any} target @param {any} delivery `servedDeliveryFor` / `rankedDeliveryFor` `take` @param {any} stats @param {any} dbg
 * @param {any} indexClient @param {{ privatelyAvailable?: any[] }} extra
 */
async function preflightAndTake (target, delivery, stats, dbg, indexClient, extra) {
  // An automatic sweep that finds the same release it refused a little earlier (0 seeders, gone from Nyaa) reuses that answer instead of
  // scraping its trackers and asking the server again every 5 minutes; a viewer's own grab always checks afresh.
  const memoKey = String(delivery.item?.infoHash || '').toLowerCase()
  const preflightRefusals = mapFor(preflightRefusalsByClient, indexClient)
  const remembered = !target.userInitiated && memoKey ? preflightRefusals.get(memoKey) : null
  const pre = remembered && remembered.until > Date.now()
    ? { ...remembered.pre, detail: { ...remembered.pre.detail, remembered: true } }
    : await servedPreflight({ item: delivery.item, scrape: (id, hashes) => TORRENT.scrape(id, hashes), existence: (btih) => indexClient.existence(btih) })
  if (!remembered && !pre.take && memoKey) {
    preflightRefusals.set(memoKey, { pre, until: Date.now() + (pre.reason === 'nyaa_deleted' ? PREFLIGHT_DELETED_MEMO_MS : PREFLIGHT_REFUSAL_MEMO_MS) })
    if (preflightRefusals.size > 500) preflightRefusals.delete(preflightRefusals.keys().next().value)
  } else if (remembered && remembered.until <= Date.now()) preflightRefusals.delete(memoKey)
  if (dbg) dbg.preflight = pre
  if (!pre.take) return recordRefusal(target, { reason: pre.reason, detail: pre.detail }, stats, dbg, { privatelyAvailable: extra.privatelyAvailable })
  if (pre.seeders != null) shareMeasuredSeeders(delivery.item.infoHash, pre.seeders)
  return takeServedDelivery(target, delivery, stats, dbg, extra)
}

/**
 * The server's answer stands and nothing is taken (a served or ranked "nothing deliverable", a private-only or dangerous release).
 *
 * When the server says only other-language or RAW releases matched (`foreignOnlyMatches`: the served answer's `foreign_only`, or a
 * /rank list of Other language rows and nothing else), the miss is recorded as `foreign_only` and notified once, so the poster and the
 * debug panel do not say "nothing found" (the app's own rule until 7204aa49, now read off the server's answer). The episode's
 * private-tracker-only copies the server lists are kept on the record (`privatelyAvailable`, hosts only).
 * @param {any} target @param {{ reason: string, detail?: any }} refusal @param {any} stats @param {any} dbg
 * @param {{ foreign?: Array<{ hash: string | null, title: string | null, languageLabel: string | null, seeders: number | null }> | null, privatelyAvailable?: any[] }} [server]
 */
async function recordRefusal (target, refusal, stats, dbg, { foreign = null, privatelyAvailable = [] } = {}) {
  stats.skipped++
  const foreignOnly = !!foreign?.length
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: foreignOnly ? 'skipped' : 'failed',
    reason: foreignOnly ? 'foreign_only' : refusal.reason,
    ...(foreignOnly && foreign[0].title ? { title: foreign[0].title } : {}),
    detail: refusal.detail || { served: true },
    displayTitle: target.displayTitle,
    cover: target.cover,
    ...(privatelyAvailable?.length ? { privatelyAvailable } : {}),
    ...airedAtField(target),
    updatedAt: Date.now()
  })
  if (foreignOnly) {
    try {
      const { notifyForeignOnly } = await import('./notify.js')
      await notifyForeignOnly({
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        displayTitle: target.displayTitle,
        cover: target.cover,
        languageLabel: foreign[0].languageLabel || undefined,
        sampleTitle: foreign[0].title || undefined,
        count: foreign.length
      })
    } catch (e) {
      debug('foreign notify failed', e)
    }
  }
  if (dbg) {
    dbg.outcome = foreignOnly ? 'foreign_only' : refusal.reason
    dbg.reason = foreignOnly ? `Only non-English / RAW match(es): ${foreign.map((m) => m.languageLabel || 'Non-English / RAW').join(', ')}` : refusal.reason
    if (foreignOnly) dbg.foreignOnly = foreign.map((m) => ({ title: m.title, languageLabel: m.languageLabel, seeders: m.seeders }))
    activeDebugTargets?.push(dbg)
  }
}

/**
 * The index could not pick right now (owner 2026-11-01: "dont wait on any source just note the outage"): nothing is taken, the
 * episode is asked again on the next poll. No search of the app's own runs in its place.
 * @param {any} target @param {any} stats @param {any} dbg @param {Record<string, any>} detail
 */
async function recordIndexUnavailable (target, stats, dbg, detail) {
  console.warn(`[AutoGrab] release index unavailable for ${target.anilistId}:${target.nextEpisode} (${detail.status}), nothing picked`)
  stats.skipped++
  // Busy with a stated "ask again in" (port audit 9 G7): the sweep's soonest one brings the next poll forward (`nextPollDelaySec`).
  const after = Number(detail.retryAfterSeconds)
  if (detail.status === 'busy' && Number.isFinite(after) && after > 0) stats.retryAfterSeconds = Math.min(stats.retryAfterSeconds ?? Infinity, after)
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: 'skipped',
    // Busy (429 / 504) is the server's "come back shortly", not an outage (port audit 8 N6): its own plain words.
    reason: detail.status === 'busy' ? 'index_busy' : 'index_unavailable',
    detail: { ...detail, transient: true },
    displayTitle: target.displayTitle,
    cover: target.cover,
    ...airedAtField(target),
    updatedAt: Date.now()
  })
  if (dbg) {
    dbg.outcome = detail.status === 'busy' ? 'index_busy' : 'index_unavailable'
    dbg.reason = `index ${detail.status}`
    activeDebugTargets?.push(dbg)
  }
}

/**
 * The Shiru source is off: AutoGrab cannot pick (the server is its only finder, owner 2026-11-03 "Finder only in the API"), so the
 * episode says so on its poster and in the log ("Needs the Shiru source", reasons.js), and the next check after it is turned back
 * on picks as usual. Nothing else runs: no request, no search.
 * @param {any} target @param {any} stats @param {any} dbg
 */
async function recordNeedsShiruSource (target, stats, dbg) {
  stats.skipped++
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: 'skipped',
    reason: 'needs_shiru_source',
    displayTitle: target.displayTitle,
    cover: target.cover,
    ...airedAtField(target),
    updatedAt: Date.now()
  })
  if (dbg) {
    dbg.outcome = 'needs_shiru_source'
    dbg.reason = 'the Shiru source is turned off'
    activeDebugTargets?.push(dbg)
  }
}

/**
 * Enqueue the release the index server delivered for the target's episode (`servedDeliveryFor` `take`): its own row, the server's
 * hand-off (.torrent URL, plan) and the files its walk proved. The worker's unsafe-file guard still screens it. The episode's
 * private-tracker-only copies the server lists are kept on the record (`privatelyAvailable`).
 * @param {any} target @param {any} served @param {any} stats @param {any} dbg @param {{ privatelyAvailable?: any[] }} [server]
 */
async function takeServedDelivery (target, served, stats, dbg, { privatelyAvailable = [] } = {}) {
  const item = served.item
  stats.matched++
  const event = {
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: 'queued',
    title: item.title,
    hash: item.infoHash || undefined,
    group: served.group || undefined,
    displayTitle: target.displayTitle,
    cover: target.cover,
    ...(privatelyAvailable?.length ? { privatelyAvailable } : {}),
    ...airedAtField(target),
    updatedAt: Date.now()
  }
  await SEASONAL.upsertGrab(event)
  const enq = await enqueueCandidate({ item, target, event, matchedEpisode: served.matchedEpisode, served })
  if (enq.ok) {
    stats.enqueued++
    if (served.group) {
      stats.group = served.group
      // The line it was taken in, for the next episode's continuity: its resolution, and its size per episode when the episodes it
      // covers are known (its /rank row's span, or the served answer's own line); an unknown size is left out, never the whole pack's.
      rememberGroup(target.anilistId, served.group, target.nextEpisode, takenLineOf(item, served))
    }
  }
  if (dbg) {
    dbg.outcome = enq.ok ? (enq.alreadyLocal ? 'already_local' : (enq.queuedNzb ? 'queued_nzb' : 'enqueued')) : 'enqueue_failed'
    dbg.reason = enq.ok ? item.title : (enq.detail?.message || enq.reason || 'enqueue_failed')
    dbg.pickedTitle = item.title
    dbg.pickedHash = item.infoHash
    dbg.pickedGroup = served.group
    dbg.enqueue = enq.ok ? { ok: true, alreadyLocal: !!enq.alreadyLocal, queuedNzb: !!enq.queuedNzb, served: true } : { ok: false, reason: enq.reason, ...(enq.detail || {}) }
    activeDebugTargets?.push(dbg)
  }
}

/**
 * One work-queue sweep: search → match → enqueue.
 * @param {{ manual?: boolean, anilistId?: number, episode?: number, debug?: boolean, thorough?: boolean, preferredGroup?: string }} [opts]
 */
export async function checkNow (opts = {}) {
  if (sweepPromise) return sweepPromise
  sweepPromise = runSweep(opts).finally(() => { sweepPromise = null })
  return sweepPromise
}

async function runSweep ({ manual = false, anilistId, episode, debug: debugMode = false, thorough = false, preferredGroup = '' } = {}) {
  const settings = getSeasonalSettings()
  if (!settings.autoGrab && !manual) {
    debug('skip: autoGrab off')
    return { ok: false, reason: 'disabled' }
  }
  if (!Helper.isAuthorized()) {
    debug('skip: not authorized')
    return { ok: false, reason: 'unauthorized' }
  }

  const quiet = inQuietHours(Date.now(), settings.quietHours)
  grabMeta.value = { ...grabMeta.value, quiet }
  if (quiet && !manual) {
    debug('skip: quiet hours')
    grabMeta.value = { ...grabMeta.value, nextPollAt: Date.now() + (settings.pollIntervalSec || 300) * 1000 }
    return { ok: false, reason: 'quiet_hours' }
  }

  grabStatus.value = 'running'
  grabError.value = null
  grabMeta.value = { ...grabMeta.value, running: true, lastPollAt: Date.now() }
  activeDebugTargets = debugMode ? [] : null

  /** @type {{ matched: number, skipped: number, searched: number, enqueued: number, retryAfterSeconds?: number }} */
  const stats = { matched: 0, skipped: 0, searched: 0, enqueued: 0 }
  indexRetryAfterSec = null

  try {
    try {
      const entries = await getSeasonalListEntries()
      /** @type {Record<number, number>} */
      const progressById = {}
      for (const { media, progress } of entries) {
        if (media?.id) progressById[media.id] = progress
      }
      await SEASONAL.pruneByProgress(progressById)
    } catch (e) {
      debug('prune failed', e)
    }

    /** @type {{ forceEpisode?: Record<number, number>, backfillMax?: number, todayOnly?: boolean, preferredGroup?: string }} */
    const queueOpts = {
      backfillMax: Math.max(1, Number(settings.backfillMax) || 1)
    }
    // Holds a multi-episode run to one group once the first episode has settled it.
    if (preferredGroup) queueOpts.preferredGroup = preferredGroup
    if (anilistId != null && episode != null) {
      queueOpts.forceEpisode = { [anilistId]: episode }
    } else {
      // List sweeps (auto poll + Manual Check): only shows with an episode on today's schedule.
      queueOpts.todayOnly = true
    }

    let targets = await buildGrabWorkQueue(queueOpts)
    if (anilistId != null) targets = targets.filter((t) => t.anilistId === anilistId)

    if (!targets.length) {
      debug('no targets')
      grabStatus.value = 'idle'
      grabMeta.value = {
        ...grabMeta.value,
        running: false,
        nextPollAt: Date.now() + (settings.pollIntervalSec || 300) * 1000
      }
      if (debugMode) {
        grabDebugLog.value = { at: Date.now(), stats, targets: [], note: 'no work-queue targets' }
      }
      await refreshGrabQueue()
      return { ok: true, ...stats }
    }

    for (let i = 0; i < targets.length; i++) {
      // Space out show searches on automatic polls so cascades don't back-to-back hammer APIs.
      if (!manual && i > 0) await sleep(SEARCH_GAP_MS)
      await processTarget(targets[i], settings, { manual, debug: debugMode, thorough }, stats)
    }

    await refreshGrabQueue()
    grabStatus.value = 'idle'
    // A busy index that said when to ask again (port audit 9 G7) brings the next automatic poll forward.
    indexRetryAfterSec = stats.retryAfterSeconds ?? null
    grabMeta.value = {
      ...grabMeta.value,
      running: false,
      nextPollAt: Date.now() + nextPollDelaySec(settings.pollIntervalSec, indexRetryAfterSec) * 1000
    }
    if (debugMode) {
      grabDebugLog.value = {
        at: Date.now(),
        stats: { ...stats },
        targets: activeDebugTargets || []
      }
      debug('sweep debug', grabDebugLog.value)
    }
    activeDebugTargets = null
    debug('sweep done', stats)
    return { ok: true, ...stats, debug: debugMode ? grabDebugLog.value : undefined }
  } catch (e) {
    debug('sweep failed', e)
    grabStatus.value = 'error'
    grabError.value = e?.message || String(e)
    grabMeta.value = { ...grabMeta.value, running: false }
    grabSearching.value = null
    if (debugMode) {
      grabDebugLog.value = {
        at: Date.now(),
        stats: { ...stats },
        targets: activeDebugTargets || [],
        error: grabError.value
      }
    }
    activeDebugTargets = null
    return { ok: false, error: grabError.value, ...stats }
  }
}

function clearPollTimer () {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

function scheduleNextPoll () {
  clearPollTimer()
  const settings = getSeasonalSettings()
  if (!settings.autoGrab || !settings.enabled) return
  const sec = nextPollDelaySec(settings.pollIntervalSec, indexRetryAfterSec)
  indexRetryAfterSec = null
  grabMeta.value = { ...grabMeta.value, nextPollAt: Date.now() + sec * 1000 }
  pollTimer = setTimeout(() => {
    checkNow({ manual: false }).finally(() => scheduleNextPoll())
  }, sec * 1000)
}

export function startGrabClient () {
  if (started) return
  started = true
  refreshGrabQueue()
  startStatusBridge()

  SEASONAL.onQueueUpdated((queue) => {
    grabQueue.value = Array.isArray(queue) ? queue : []
  })

  // The store follows the whole settings object: only a change to what the timer depends on re-arms it, so an unrelated settings
  // write does not push the next poll back by a full interval.
  let pollKey = null
  seasonalSettings.subscribe((s) => {
    const key = `${!!(s.autoGrab && s.enabled)}:${s.pollIntervalSec}`
    if (key === pollKey) return
    pollKey = key
    if (s.autoGrab && s.enabled) scheduleNextPoll()
    else {
      clearPollTimer()
      grabMeta.value = { ...grabMeta.value, nextPollAt: null, running: false }
    }
  })
  connectReleaseIndexEventStream()
}

/**
 * The hosted release index (`releaseIndexClient.js`): its answers asked first by every search, its stored rows while nyaa is down,
 * the shared seeder counts, and its instant events (each a lead of its episode; an event of a show on the list whose episode is not
 * watched yet asks AutoGrab to look at that episode now). The base URL is `releaseIndexUrl` (default RELEASE_INDEX_DEFAULT_URL:
 * the index server). Only while the built-in Shiru source is on (owner 2026-11-04 15:45): turning it on connects, turning it off
 * disconnects, and with it off the app asks the server nothing.
 */
function connectReleaseIndexEventStream () {
  appSettings.subscribe((s) => {
    followShiruSource({ enabled: shiruSourceEnabled(s), url: s?.releaseIndexUrl ?? RELEASE_INDEX_DEFAULT_URL, wake: wakeForReleaseIndexEvent })
  })
}

/** @param {{ anilistId: number, episode: number }} lead */
async function wakeForReleaseIndexEvent ({ anilistId, episode }) {
  const s = getSeasonalSettings()
  if (!s.enabled || !s.autoGrab || !Helper.isAuthorized()) return
  const entry = (await getSeasonalListEntries()).find((e) => Number(e.media?.id) === anilistId)
  if (!entry || Number(entry.progress || 0) >= episode) return
  await checkNow({ manual: false, anilistId, episode })
}

/**
 * Manual grab for one show (bypasses quiet hours).
 *
 * When it takes nothing for the asked episode, the result carries `picker`: the episode and why,
 * for the caller to open the search modal on (`openGrabPicker`). A hand grab never falls back to
 * another group on the user's behalf — when the group it waits for is absent, the user picks.
 *
 * @param {{ anilistId: number, episode?: number }} opts
 */
export async function grabShow ({ anilistId, episode, debug = false, thorough = false, preferredGroup = '' } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const res = await checkNow({
    manual: true,
    anilistId,
    episode: episode != null ? episode : undefined,
    debug,
    thorough,
    preferredGroup
  })
  return withManualPicker(res, anilistId, episode)
}

/**
 * Grab every missing aired episode from progress+1 … latestAired (capped).
 *
 * A deliberate, user-initiated download rather than a sweep, so it searches the way the
 * torrent modal does: every host asked in parallel and waited on, with the extended mirrors
 * tried automatically when the anime-native hosts come back with nothing.
 *
 * The group is locked to whatever the first episode settles on. Downloading a season one
 * episode at a time otherwise picks each independently, and a run can easily end up as a
 * patchwork of groups with mismatched subtitle styling, naming and timing — the thing the
 * user was avoiding by asking for the whole set at once. The lock only applies to episodes
 * *after* the first, so the first is still chosen on merit.
 *
 * @param {{ anilistId: number, progress: number, latestAired: number, max?: number, debug?: boolean }} opts
 */
export async function grabMissing ({ anilistId, progress = 0, latestAired = 0, max = 8, debug = false } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const eps = missingEpisodeList(progress, latestAired, max)
  const { results, group } = await runMissingSequence(eps, (episode, { preferredGroup, index }) =>
    grabShow({ anilistId, episode, debug: debug && index === 0, thorough: true, preferredGroup })
  )
  const enqueued = results.filter((r) => r?.ok && (r.enqueued > 0 || r.matched > 0)).length
  // The run's first miss opens the picker; the rest stay on the ledger for the banner.
  const picker = results.find((r) => r?.picker)?.picker
  return { ok: true, episodes: eps, results, enqueued, group, debug: results[0]?.debug, ...(picker ? { picker } : {}) }
}

/**
 * Dismiss a grab event from the ledger / Incoming list.
 * @param {{ anilistId: number, episode: number }} opts
 */
export async function dismissGrab ({ anilistId, episode } = {}) {
  if (anilistId == null || episode == null) return false
  await SEASONAL.dismissGrab({ anilistId, episode })
  await refreshGrabQueue()
  return true
}

/**
 * Record that the user does not want this episode fetched — deleting the downloaded
 * file, or dismissing it from Incoming. Survives ledger housekeeping and list-progress
 * pruning, so AutoGrab will not silently re-download it on the next sweep.
 * @param {{ anilistId: number, episode: number, reason?: string }} opts
 */
export async function declineGrab ({ anilistId, episode, reason = 'user' } = {}) {
  if (anilistId == null || episode == null) return false
  await SEASONAL.declineGrab({ anilistId, episode, reason })
  await refreshGrabQueue()
  return true
}

/**
 * Retry a skipped / failed target. An explicit retry is the one thing that clears a
 * decline — the user is asking for this episode again.
 * @param {{ anilistId: number, episode: number }} opts
 */
export async function retryGrab ({ anilistId, episode } = {}) {
  await SEASONAL.undeclineGrab({ anilistId, episode })
  await dismissGrab({ anilistId, episode })
  return grabShow({ anilistId, episode })
}
