import { writable } from 'simple-store-svelte'
import { SEASONAL } from '@/modules/bridgeShiru.js'
import { SUPPORTS } from '@/modules/support.js'
import { getSeasonalSettings, seasonalSettings } from '../settings.js'
import { buildGrabWorkQueue } from './workQueue.js'
import { inQuietHours, msUntilQuietEnds, groupPreferencesFor, lastGroupHold } from './grabPrefs.js'
import { servedDeliveryFor, rankedDeliveryFor, foreignOnlyMatches, servedPrivatelyAvailable } from './servedDelivery.js'
import { rankPrefsFor, picksDifferently } from './rankPrefs.js'
import { downloadFromChoice } from './orderedList.js'
import { chooseListFileDownload, hasSearchOverrides } from './listOrderRules.js'
import { DEFAULT_SEASONAL } from '../defaults.js'
import { releaseIndexSearchRows } from './releaseIndexSearch.js'
import { missingEpisodeList, runMissingSequence, withManualPicker } from './runMissing.js'
import { entireAnimeEpisodeList } from './groupEpisodes.js'
import { airingWindowState } from './airing.js'
import { enqueueCandidate, isAlreadyLocal } from './enqueue.js'
import { startStatusBridge } from './statusBridge.js'
import { afterCheck } from './pollRetry.js'
import { getSeasonalListEntries } from '../listTargets.js'
import Helper from '@/modules/providers/helper.js'
import { classifyNsfwMode } from './nsfwHosts.js'
import { rememberGroup, lastGroupFor } from './groupAffinity.js'
import { takenLineOf } from './releaseLine.js'
import { deadRetriesExhausted, giveUpReopens } from './hashRematch.js'
import { lostHashes } from './besideRace.js'
import { rowStands } from './rowAge.js'
import { settings as appSettings } from '@/modules/settings.js'
import { defaults as appDefaults } from '@/modules/util.js'
import { followShiruSource, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from './releaseIndexClient.js'
import { servedPreflight } from './servedPreflight.js'
import { usenetDownloadReady, nzbBlockedReason } from './usenetReady.js'
import { nzbJobState, failedPostsOf, withFailedPost, postOf, handedOverJobs } from './nzbJobRetry.js'
import { notThisPostsFor } from './notThisPost.js'
import { shiruSourceEnabled } from '@/modules/extensions/shiruSource.js'
import { startWaitingForRelease, onWaitedChange, catchUpWaiting, passedOver } from './waitingForRelease.js'
import { backlogPause, isBacklogPaused, minAutoEpisode, checkAndPauseBacklog, resumeBacklogLatestOnly } from './backlogGuard.js'
import { createByItself, lastEpisodeOfJustFinished } from './byItself.js'
import { CHECKED_STATUSES } from './waitingEpisodes.js'
import { adultAllowed } from './sukebei.js'
import { wrongHashesFor } from './wrongMarks.js'
import { confirmBulkGrab, needsBulkConfirm, isBulkConfirmUiMounted } from './bulkConfirm.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:grab')

const MAX_SEARCHES_PER_SWEEP = 10
const SEARCH_GAP_MS = 600

const MAX_ENQUEUES_PER_SWEEP = 8
/** Seconds from app start (or from switching AutoGrab on) to the first check. */
const FIRST_POLL_SEC = 10


/**
 * /rank answers by (show, episode, preferences), reused until the episode's file or a release event changes it, for at most
 * the episode file's own reuse time (10 min). Without it a viewer with any non-default pick setting would send every
 * target to /rank on every sweep. Kept per connected index client (a new connection starts empty).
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

/** @type {import('simple-store-svelte').Writable<{ lastPollAt: number | null, nextPollAt: number | null, quiet: boolean, running: boolean }>} */
export const grabMeta = writable({ lastPollAt: null, nextPollAt: null, quiet: false, running: false })


let pollTimer = null
let sweepPromise = null
/** Automatic checks that failed in a row (pollRetry.js). */
let failedChecks = 0
let started = false
/** The last sweep's soonest "ask again in" from a busy index, read once by the next poll's timer. @type {number | null} */
let indexRetryAfterSec = null
// The soonest a busy index's retry-after brings the next automatic poll forward to.
const INDEX_RETRY_FLOOR_SEC = 15
// How often AutoGrab looks for new episodes (fixed since the settings cut of 2026-11-10).
const POLL_INTERVAL_SEC = 300
// What a show gets by itself is decided by the automatic check alone: its next episode in order, one per show per check. The
// start's read and a server notice only report a show (byItself.js). A show given an episode is left alone until just before
// the next timed check.
const byItself = createByItself({ gapMs: POLL_INTERVAL_SEC * 1000 - 30_000 })
export const forgetByItselfRound = () => byItself.forget()
export { backlogPause }

/**
 * Continue automatic downloads in latest-only mode (older backlog episodes stay skipped for manual download).
 */
export async function resumeBacklogDownloads () {
  resumeBacklogLatestOnly()
  byItself.forget()
  return checkNow({ manual: false })
}

/**
 * Seconds until the next automatic poll: the poll interval (at least a minute), or sooner when the index answered busy and said when
 * to ask again (its "served build is loading" 503 says 30 s; never later than the interval, never under 15 s).
 * @param {unknown} intervalSec `POLL_INTERVAL_SEC` @param {unknown} [retryAfterSeconds] the sweep's `retryAfterSeconds`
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
 * @param {{ manual?: boolean }} opts
 * @param {{ matched: number, skipped: number, searched: number, enqueued: number, misses?: Array<{ anilistId: number, episode: number, reason: string }> }} stats
 */
async function processTarget (target, settings, opts, stats) {
  if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
  if (stats.enqueued >= MAX_ENQUEUES_PER_SWEEP) return

  const before = { matched: stats.matched, enqueued: stats.enqueued }
  await processTargetBody(target, settings, opts, stats)
  // A hand-asked episode that took nothing is the user's to pick (`grabShow` hands it to the
  // search modal): matched counts a release taken or already on disk, so neither moving means
  // the sweep ended at a skip or a failed delivery — whose reason the ledger row now holds.
  if (opts.manual && stats.matched === before.matched && stats.enqueued === before.enqueued) {
    const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
    ;(stats.misses ||= []).push({ anilistId: target.anilistId, episode: target.nextEpisode, reason: flags?.grabReason || 'no_match' })
  }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ manual?: boolean }} opts
 * @param {{ matched: number, skipped: number, searched: number, enqueued: number }} stats
 */
async function processTargetBody (target, settings, opts, stats) {
  // A second download beside a silent one (besideRace.js, `secondBeside` below): the episode has its download, so what holds an
  // episode that has one does not apply, and nothing is written on its record from here but the second itself (`takeBeside`).
  if (opts.beside) target = { ...target, beside: opts.beside }
  const flags = await SEASONAL.ledgerFlags({
    anilistId: target.anilistId,
    episode: target.nextEpisode
  })
  // The user deliberately deleted or dismissed this episode — never fetch it again
  // on a sweep. Only an explicit retry (which clears the decline) may override it.
  if (flags?.declined && !opts.manual) {
    debug(`skip declined ${target.anilistId}:${target.nextEpisode}`)
    if (!opts.beside) byItself.passOver(target.anilistId, target.nextEpisode)
    return
  }
  // The viewer asks for the episode by hand: it is wanted again, so automatic checks may look for it too from here on. (Before,
  // only Retry cleared the mark, and removing a download also removes the row Retry sits on.)
  if (flags?.declined && opts.manual) {
    await SEASONAL.undeclineGrab({ anilistId: target.anilistId, episode: target.nextEpisode })
    byItself.wantedAgain(target.anilistId, target.nextEpisode)
  }
  // Manual grab may retry a false "queued" that never landed in Torrents
  if (flags?.claimedEpisode && !opts.manual && !opts.beside) {
    debug(`skip claimed ${target.anilistId}:${target.nextEpisode}`)
    byItself.passOver(target.anilistId, target.nextEpisode)
    return
  }
  // Only while the row is within its age (rowAge.js, the record's own 60 days): the record stops claiming an old row each time
  // it is asked (`claimedEpisode` above), and this hold read the status alone, so in a running app an old row kept its
  // episode until the next start (audit row A38; found by the half-built audit 2026-11-12).
  const hold = ['queued', 'downloading', 'ready']
  if (hold.includes(flags?.grabStatus) && rowStands({ updatedAt: flags.grabUpdatedAt }) && !opts.manual && !opts.beside) {
    debug(`skip active ${flags.grabStatus} ${target.anilistId}:${target.nextEpisode}`)
    return
  }
  // The dead-swarm cap: its last dead pick left the row `skipped`, which no sweep may search
  // again. It waits on the pending-decisions banner; a hand grab or retry still runs.
  const givenUp = { status: flags?.grabStatus, reason: flags?.grabReason, deadRetries: flags?.deadRetries, updatedAt: flags?.grabUpdatedAt }
  if (deadRetriesExhausted(givenUp) && !opts.manual) {
    // Not for good: after a day, or when the server says there is something new for the episode, it gets its tries again.
    if (!giveUpReopens(givenUp, { event: !!opts.event })) {
      debug(`skip dead-swarm cap ${target.anilistId}:${target.nextEpisode}`)
      return
    }
    debug(`given-up ${target.anilistId}:${target.nextEpisode} is looked at again (${opts.event ? 'something new on the server' : 'a day has passed'})`)
    await SEASONAL.upsertGrab({ anilistId: target.anilistId, episode: target.nextEpisode, status: 'failed', reason: 'dead_swarm', deadRetries: 0 })
  }
  // A post handed to the viewer's Usenet download program: the program says how the job ended (nzbJobRetry.js). While it runs, and
  // once it finished, the episode stays taken and nothing is handed over again. A failed one is remembered, and the episode is
  // picked again below without that post. A hand grab asks afresh, as it may retry anything.
  let failedPosts = opts.manual ? [] : failedPostsOf(flags)
  if (flags?.grabStatus === 'queued_nzb' && !opts.manual) {
    const job = flags.grabNzbJob || null
    // (Asked once a check: a list check has just asked about every open job, `settleHandedOverJobs`.)
    const state = jobsStillRunning.has(`${target.anilistId}:${target.nextEpisode}`) ? 'running' : await nzbJobState({ job, usenet: settings.usenet, ask: (o) => SEASONAL.nzbJobOutcome(o) })
    if (state === 'running') {
      debug(`skip: with the Usenet download program ${target.anilistId}:${target.nextEpisode}`)
      return
    }
    if (state === 'done') {
      await nzbJobDone({ anilistId: target.anilistId, episode: target.nextEpisode, displayTitle: target.displayTitle, cover: target.cover }, job)
      return
    }
    failedPosts = withFailedPost(failedPosts, job?.post || '')
    debug(`the Usenet download program could not finish ${target.anilistId}:${target.nextEpisode}; picking again without that post`)
    await SEASONAL.upsertGrab({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'failed',
      reason: 'nzb_failed',
      detail: { cause: 'nzb_job_failed', transient: true },
      nzbJob: null,
      nzbFailed: failedPosts,
      displayTitle: target.displayTitle,
      cover: target.cover,
      ...airedAtField(target),
      updatedAt: Date.now()
    })
  }

  if (await isAlreadyLocal(target.anilistId, target.nextEpisode)) {
    if (opts.beside) return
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
    return
  }

  const nsfwMode = classifyNsfwMode(
    { id: target.anilistId, isAdult: target.mediaIsAdult, genres: target.mediaGenres || [] },
    { adult: appSettings.value?.adult || 'none' }
  )
  if (nsfwMode == null) {
    if (opts.beside) return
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
    return
  }

  // When the custom release index source is off, allow an enabled installed `list(query)` extension to drive AutoGrab
  // using Shiru's local `chooseExtensionListDownload` ranker; otherwise record that a release source is needed.
  if (!shiruSourceEnabled()) {
    if (typeof document !== 'undefined') {
      try {
        const [{ getExtensionListResults }, { chooseExtensionListDownload }] = await Promise.all([
          import('@/modules/extensions/handler.js'),
          import('@/modules/extensions/extensionList.js')
        ])
        const ext = await getExtensionListResults({
          media: target.media || { id: target.anilistId, title: { userPreferred: target.displayTitle || '' } },
          episode: target.nextEpisode,
          resolution: settings.resolution || '',
          fresh: !!opts.manual
        })
        if (ext?.hasListSource && ext.list) {
          if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
          stats.searched++
          const allowAdult = adultAllowed(appSettings.value)
          const groupPrefs = groupPreferencesFor(target, settings)
          const lastUsed = groupPrefs.lastPlayedGroup
            ? { group: groupPrefs.lastPlayedGroup, resolution: groupPrefs.lastPlayedLine?.resolution, bytesPerEpisode: groupPrefs.lastPlayedLine?.bytesPerEpisode, episode: lastGroupFor(target.anilistId)?.episode }
            : null
          const excludeHashes = wrongHashesFor(target.anilistId, target.nextEpisode)
          const dlBody = chooseExtensionListDownload(ext.list, {
            anilistId: target.anilistId,
            episode: target.nextEpisode,
            seasonal: settings,
            app: { ...appDefaults, ...appSettings.value },
            lastUsed,
            excludeHashes,
            seederChecks: ext.scrapedChecks || {},
            userInitiated: !!opts.manual
          })
          if (dlBody) {
            const picked = rankedDeliveryFor({ body: dlBody, answer: null, rows: [], allowAdult })
            if (picked.decision === 'take') return preflightAndTake(target, picked, stats, null, { privatelyAvailable: servedPrivatelyAvailable({ body: dlBody }) })
            return recordRefusal(target, picked, stats, { foreign: foreignOnlyMatches({ body: dlBody }), privatelyAvailable: servedPrivatelyAvailable({ body: dlBody }) })
          }
          return recordRefusal(target, { reason: 'no_result', detail: { cause: 'extension_list_empty' } }, stats)
        }
      } catch (error) {
        debug('Extension list AutoGrab failed:', error)
      }
    }
    return recordNeedsShiruSource(target, stats)
  }

  if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
  stats.searched++

  // Context-menu / Grab next / library download: user asked for this episode. Trust is a rule for every automatic
  // download; a hand pick may take untrusted rows (and still honour autoGrabSize).
  if (opts.manual) {
    target = { ...target, userInitiated: true }
  }

  // The index server picks (owner 2026-11-02 "App relies only on the index API", 2026-11-03 "Finder only in the
  // API"); the app searches, picks and walks nothing itself, and has no fallback of its own.
  // 1. The served answer, read with the episode's own file (no extra request): the unattended profile's pick, taken as served when
  //    this viewer's settings pick the same way (`picksDifferently`), the release was not tried already and continuity does not
  //    want another listed line. Its "nothing deliverable" stands.
  // 2. Otherwise POST /rank with this viewer's preferences, continuity (`lastUsed`) and the releases already tried (`excludeHashes`):
  //    its `pick` is taken (`rankedDeliveryFor`), with the served hand-off when the served answer delivered the same release.
  const indexClient = releaseIndexClient()
  if (!indexClient) return recordIndexUnavailable(target, stats, { status: 'unreachable', cause: 'no_index_connected' })
  await indexClient.prefetch(target)
  const answer = indexClient.answer(target)
  const allowAdult = adultAllowed(appSettings.value)
  const rows = releaseIndexSearchRows(target, { primary: true, allowAdult })
  // The releases this viewer already tried (the run ledger's seen hashes: a dead swarm, a failed download). A hand grab may retry them.
  /** @type {string[]} */
  const tried = []
  if (!opts.manual) {
    for (const h of new Set(rows.map((r) => String(r?.infoHash || '').toLowerCase()).filter(Boolean))) {
      // For this episode: a release that holds several episodes and was taken for another one is not left out here.
      const f = await SEASONAL.ledgerFlags({ infoHash: h, anilistId: target.anilistId, episode: target.nextEpisode })
      if (f?.seenHash) tried.push(h)
    }
    // The release whose download just moved nothing, also when the episode's rows do not list it (a /rank pick from outside them):
    // without this the same stuck release would be picked again. Likewise a pick Nyaa confirmed deleted: until the server judged
    // the episode again it stayed its pick, and every check refused it (AutoGrab leftovers, 2026-11-10).
    const stuck = ['dead_swarm', 'nyaa_deleted'].includes(flags?.grabReason) ? String(flags.grabHash || '').toLowerCase() : ''
    if (stuck && !tried.includes(stuck)) tried.push(stuck)
    // A download that lost to a second one within the last day, and the silent download a second is asked for beside.
    for (const h of [...lostHashes({ besideLost: flags?.besideLost }), String(opts.beside?.hash || '').toLowerCase()]) if (h && !tried.includes(h)) tried.push(h)
  }
  // A download the viewer marked as the wrong episode ("Wrong episode: get another download", wrongMarks.js) is never
  // taken for this episode again, by a download by hand either.
  for (const h of wrongHashesFor(target.anilistId, target.nextEpisode)) if (!tried.includes(h)) tried.push(h)
  // Continuity: the group the show was last taken in (or a multi-episode run's lock) and its line, as AutoGrab's own gate reads them.
  const groupPrefs = groupPreferencesFor(target, settings)
  const lastUsed = groupPrefs.lastPlayedGroup
    ? { group: groupPrefs.lastPlayedGroup, resolution: groupPrefs.lastPlayedLine?.resolution, bytesPerEpisode: groupPrefs.lastPlayedLine?.bytesPerEpisode,
        episode: lastGroupFor(target.anilistId)?.episode }
    : null
  const prefs = rankPrefsFor({ anilistId: target.anilistId, seasonal: settings, app: { ...appDefaults, ...appSettings.value }, userInitiated: !!target.userInitiated,
    lastUsed, excludeHashes: tried })
  prefs.usenet = usenetStateOf(prefs.usenet, settings.usenet)
  // A second download is a torrent: the app can see its bytes arrive. (A post goes to the viewer's Usenet program, which it cannot watch.)
  if (opts.beside) prefs.usenet = { ...prefs.usenet, enabled: false }
  const profile = rankPrefsFor({ anilistId: target.anilistId, seasonal: DEFAULT_SEASONAL, app: appDefaults })
  // A served Usenet post this viewer cannot download (Usenet off or no client; no key for its indexer) is not taken.
  // Nor is a post the viewer's download program already failed on (`failedPosts`): the torrent is asked for instead.
  // And a post the viewer marked "Not this Usenet post" for this episode (notThisPost.js, R471), by hand or not.
  const notThis = notThisPostsFor(target.anilistId, target.nextEpisode)
  const nzbBlocked = (/** @type {any} */ item) => (failedPosts.includes(postOf(item)) || notThis.includes(postOf(item)) ? 'nzb_failed' : nzbBlockedReason(item, settings.usenet))
  const served = picksDifferently(prefs, profile)
    ? { decision: /** @type {const} */ ('rank'), reason: 'own_preferences' }
    : servedDeliveryFor({ answer, rows, prefs: groupPrefs, excludeHashes: tried, nzbBlocked, episodeMinutes: target.duration ?? null })
  if (served.decision === 'take') {
    return preflightAndTake(target, served, stats, indexClient, { privatelyAvailable: servedPrivatelyAvailable({ answer }) })
  }
  if (served.decision === 'refuse') {
    return recordRefusal(target, served, stats, { foreign: foreignOnlyMatches({ answer }), privatelyAvailable: servedPrivatelyAvailable({ answer }) })
  }

  let ranked = await rankCached(indexClient, target, prefs, answer, rows)
  if (ranked.status === 'none') return recordRefusal(target, { reason: 'no_result', detail: { cause: 'index_no_target', ranked: true } }, stats)
  if (ranked.status !== 'ok') return recordIndexUnavailable(target, stats, { status: ranked.status, retryAfterSeconds: ranked.retryAfterSeconds ?? null, error: ranked.error ?? null })
  let picked = rankedDeliveryFor({ body: ranked.body, answer, rows, allowAdult })
  // A Usenet pick this viewer cannot download (a post on an indexer it has no key for, which its Usenet-on request
  // may still get): asked once more with Usenet off, so the server's pick is its best torrent (or its reason when there is none).
  // Only the key's presence decides this; the key never leaves the settings.
  const blocked = picked.decision === 'take' && picked.item?.kind === 'nzb' ? nzbBlocked(picked.item) : null
  if (blocked && prefs.usenet?.enabled !== false) {
    ranked = await rankCached(indexClient, target, { ...prefs, usenet: { ...(prefs.usenet || {}), enabled: false } }, answer, rows)
    if (ranked.status === 'none') return recordRefusal(target, { reason: 'no_result', detail: { cause: 'index_no_target', ranked: true } }, stats)
    if (ranked.status !== 'ok') return recordIndexUnavailable(target, stats, { status: ranked.status, retryAfterSeconds: ranked.retryAfterSeconds ?? null, error: ranked.error ?? null })
    picked = rankedDeliveryFor({ body: ranked.body, answer, rows, allowAdult })
  }
  const privatelyAvailable = servedPrivatelyAvailable({ answer, body: ranked.body })
  // The only answer is a Usenet post this viewer cannot download: the server listed it and held it back from the pick
  // (`pick.usenetHeld`), so no torrent was there to take. Recorded in plain words ("Only on Usenet, which is not set up" /
  // "Usenet download needs your key") instead of the walk's own reason, and asked again on the next check; the post stays in the
  // search modal's Usenet tab (owner 2026-11-06: "it should not impede the display of such media").
  const held = picked.decision === 'refuse' ? heldUsenetReason(ranked.body, blocked, nzbBlocked) : null
  if (held) return recordRefusal(target, { reason: held, detail: { cause: `ranked_usenet_held_${held}`, ranked: true, transient: true } }, stats, { privatelyAvailable })
  if (picked.decision === 'refuse') return recordRefusal(target, picked, stats, { foreign: foreignOnlyMatches({ body: ranked.body }), privatelyAvailable })
  // Still a post this viewer cannot download (a server that ignores `usenet.enabled: false`): never handed to enqueue, which would
  // fail it on every poll; recorded in plain words and asked again on the next check.
  const stillBlocked = picked.item?.kind === 'nzb' ? nzbBlocked(picked.item) : null
  if (stillBlocked) return recordRefusal(target, { reason: stillBlocked, detail: { cause: `ranked_nzb_${stillBlocked}`, ranked: true, transient: true } }, stats, { privatelyAvailable })
  return preflightAndTake(target, picked, stats, indexClient, { privatelyAvailable })
}

/**
 * Why AutoGrab took nothing when POST /rank held a Usenet post back from its pick (`pick.usenetHeld`, the viewer's `usenet.enabled: false`)
 * and had no torrent to pick instead: the reason that first blocked the post (`blocked`), else the listed post's own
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
 * The viewer's Usenet as AutoGrab can use it, in its POST /rank preferences: `usenet.enabled` is true only when an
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
  // Owner 2026-11-12 (p4-4-14): try the episode's published `.list.json` FIRST and run AutoGrab's choice over its stored rows
  // and proofs locally (ZERO `POST /rank` request). Only if `.list.json` is not published yet (404 during p4-4-13 rollout),
  // lacks the viewer's resolution variant, or the show uses search overrides, fall back cleanly to `POST /rank`.
  if (!hasSearchOverrides(prefs) && typeof indexClient.listFile === 'function') {
    const rawList = await indexClient.listFile(target, { fresh: !!target.userInitiated })
    if (rawList) {
      const { lastUsed: used, lastSelected: selected, excludeHashes: left, userInitiated: byHand, ...settings } = prefs || {}
      const viewer = {
        settings,
        lastUsed: used ? { group: used.group, ...(used.resolution ? { resolution: used.resolution } : {}), ...(used.bytesPerEpisode ? { bytesPerEpisode: used.bytesPerEpisode } : {}) } : null,
        lastSelected: selected?.hash ?? null,
        excludeHashes: left || [],
        seederChecks: {},
        userInitiated: byHand === true || !!target.userInitiated,
        now: Date.now()
      }
      let choice = null
      try { choice = chooseListFileDownload(rawList, viewer) } catch { choice = null }
      const body = choice ? downloadFromChoice(rawList, choice) : null
      if (body) return { status: 'ok', body, source: 'list' }
    }
  }
  // Every ask from here is for a download the app is about to start: it says so (releaseIndexClient.js `rank`).
  if (target.userInitiated) return indexClient.rank(target, prefs, { forDownload: true })
  const key = `${target.anilistId}:${target.episode ?? target.nextEpisode}:${JSON.stringify(prefs)}`
  const servedAt = `${answer?.reason ?? ''}|${answer?.pick?.winner?.hash ?? ''}|${(rows || []).map((r) => r?.infoHash).join(',')}`
  const rankAnswers = mapFor(rankAnswersByClient, indexClient)
  const hit = rankAnswers.get(key)
  if (hit && hit.servedAt === servedAt && Date.now() - hit.at < RANK_ANSWER_TTL_MS) return { status: 'ok', body: hit.body }
  const ranked = await indexClient.rank(target, prefs, { forDownload: true })
  rankAnswers.delete(key)
  if (ranked.status === 'ok') {
    rankAnswers.set(key, { body: ranked.body, at: Date.now(), servedAt })
    if (rankAnswers.size > 300) rankAnswers.delete(rankAnswers.keys().next().value)
  }
  return ranked
}

/**
 * Every AutoGrab download, served answer or /rank pick, is taken as the server picked it. The one thing looked at first is whether
 * the release is still listed on Nyaa (servedPreflight.js): the episode's own rows say so, and the server is asked only about a pick
 * they do not describe. A confirmed deletion is not taken; unknown downloads anyway. No tracker is asked for seeders: a download
 * that moves nothing is replaced by the next release (statusBridge.js).
 * @param {any} target @param {any} delivery `servedDeliveryFor` / `rankedDeliveryFor` `take` @param {any} stats
 * @param {any} indexClient @param {{ privatelyAvailable?: any[] }} extra
 */
async function preflightAndTake (target, delivery, stats, indexClient, extra) {
  const held = lastGroupHold(target, delivery, getSeasonalSettings())
  if (held) return recordRefusal(target, held, stats, { privatelyAvailable: extra.privatelyAvailable })
  const pre = await servedPreflight({ item: delivery.item, rows: indexClient.rows(target), existence: (btih) => indexClient.existence(btih) })
  if (!pre.take) return recordRefusal(target, { reason: pre.reason, detail: pre.detail }, stats, { privatelyAvailable: extra.privatelyAvailable })
  return takeServedDelivery(target, delivery, stats, extra)
}

/**
 * The server's answer stands and nothing is taken (a served or ranked "nothing deliverable", a private-only or dangerous release).
 *
 * When the server says only other-language or RAW releases matched (`foreignOnlyMatches`: the served answer's `foreign_only`, or a
 * /rank list of Other language rows and nothing else), the miss is recorded as `foreign_only` and notified once, so the poster and the
 * pending-decisions list do not say "nothing found". The episode's private-tracker-only copies the server lists are kept on the record
 * (`privatelyAvailable`, hosts only).
 * @param {any} target @param {{ reason: string, detail?: any }} refusal @param {any} stats
 * @param {{ foreign?: Array<{ hash: string | null, title: string | null, languageLabel: string | null, seeders: number | null }> | null, privatelyAvailable?: any[] }} [server]
 */
async function recordRefusal (target, refusal, stats, { foreign = null, privatelyAvailable = [] } = {}) {
  if (target.beside) return
  stats.skipped++
  const foreignOnly = !!foreign?.length
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: foreignOnly ? 'skipped' : 'failed',
    // The deleted release is kept on the record: the next check leaves it out (see `stuck` in processTarget).
    ...(!foreignOnly && refusal.reason === 'nyaa_deleted' && refusal.detail?.hash ? { hash: refusal.detail.hash } : {}),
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
}

/**
 * The index could not pick right now (owner 2026-11-01: "dont wait on any source just note the outage"): nothing is taken, the
 * episode is asked again on the next poll. No search of the app's own runs in its place.
 * @param {any} target @param {any} stats @param {Record<string, any>} detail
 */
async function recordIndexUnavailable (target, stats, detail) {
  if (target.beside) return
  console.warn(`[AutoGrab] release index unavailable for ${target.anilistId}:${target.nextEpisode} (${detail.status}), nothing picked`)
  stats.skipped++
  // Busy with a stated "ask again in": the sweep's soonest one brings the next poll forward (`nextPollDelaySec`).
  const after = Number(detail.retryAfterSeconds)
  // "Still looking" (the server is making the episode's list) shares the retry-after wait with busy,
  // but records its own reason (`index_looking`) so the poster does not say "Search service busy".
  const looking = detail.status === 'looking'
  const busy = detail.status === 'busy' || looking
  if (busy && Number.isFinite(after) && after > 0) stats.retryAfterSeconds = Math.min(stats.retryAfterSeconds ?? Infinity, after)
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: 'skipped',
    // "Still looking" and busy (429 / 504) each get their own plain words, not an outage.
    reason: looking ? 'index_looking' : busy ? 'index_busy' : 'index_unavailable',
    detail: { ...detail, transient: true },
    displayTitle: target.displayTitle,
    cover: target.cover,
    ...airedAtField(target),
    updatedAt: Date.now()
  })
}

/**
 * The Shiru source is off: AutoGrab cannot pick (the server is its only finder, owner 2026-11-03 "Finder only in the API"), so the
 * episode says so on its poster and in the log ("Shiru's own search is turned off", reasons.js), and the next check after it is turned back
 * on picks as usual. Nothing else runs: no request, no search.
 * @param {any} target @param {any} stats
 */
async function recordNeedsShiruSource (target, stats) {
  if (target.beside) return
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
}

/**
 * Enqueue the release the index server delivered for the target's episode (`servedDeliveryFor` `take`): its own row, the server's
 * hand-off (.torrent URL, plan) and the files its walk proved. The worker's unsafe-file guard still screens it. The episode's
 * private-tracker-only copies the server lists are kept on the record (`privatelyAvailable`).
 * @param {any} target @param {any} served @param {any} stats @param {{ privatelyAvailable?: any[] }} [server]
 */
async function takeServedDelivery (target, served, stats, { privatelyAvailable = [] } = {}) {
  if (target.beside) return takeBeside(target, served)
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
    // A new download of the episode starts with no second beside it and its own clock (besideRace.js).
    beside: null,
    clockFrom: null,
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
  } else if (enq.detail?.cause === 'usenet_no_video' && postOf(item)) {
    // A Usenet post that names no video (enqueue.js) will name none at the next check either. It is remembered like a post the
    // download program failed on (nzbJobRetry.js): the episode is picked again without it, and its NZB is not fetched again at
    // every check (a Usenet site counts those).
    const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
    await SEASONAL.upsertGrab({ anilistId: target.anilistId, episode: target.nextEpisode, nzbFailed: withFailedPost(failedPostsOf(flags), postOf(item)) })
  }
}

/**
 * Quiet hours hold nothing back for good (half-built audit HB07; owner 2026-11-11: nothing final in silence). A check of one
 * episode that quiet hours stopped (the server said a release appeared at 01:20, quiet until 08:00) is remembered, and when the
 * quiet hours end it is made, with the catch-up of every waited-for episode (waitingForRelease.js). Before, such a release was
 * fetched only after a restart, a reconnect or a later word from the server. Kept in memory: a restart runs the catch-up anyway.
 */
/** @type {Map<string, { anilistId: number, episode: number, statuses: string[] | null, askedMedia: any }>} */
const stoppedByQuiet = new Map()
let quietEndTimer = null
/** @param {{ start: string, end: string } | null | undefined} quietHours */
function atQuietEnd (quietHours) {
  if (quietEndTimer) return
  const ms = msUntilQuietEnds(Date.now(), quietHours)
  if (!ms) return
  // A few seconds past the minute, so the clock is surely out of the quiet hours.
  quietEndTimer = setTimeout(() => { quietEndTimer = null; quietHoursEnded().catch((e) => debug('the check after quiet hours failed', e)) }, ms + 5_000)
  quietEndTimer.unref?.()
}
/**
 * The quiet hours are over (or were switched off): the checks they stopped are made now. Still quiet (the viewer moved the
 * end): waits for the new end.
 * @returns {Promise<number>} how many stopped checks were made
 */
export async function quietHoursEnded () {
  const quietHours = getSeasonalSettings().quietHours
  if (inQuietHours(Date.now(), quietHours)) { atQuietEnd(quietHours); return 0 }
  const stopped = [...stoppedByQuiet.values()]
  stoppedByQuiet.clear()
  for (const ep of stopped) await checkEpisode({ ...ep, event: true }).catch((e) => debug('a check stopped by quiet hours failed', e))
  await catchUpWaiting().catch((e) => debug('catch-up after quiet hours failed', e))
  return stopped.length
}

/**
 * The second download of an episode whose first is silent (besideRace.js): started beside it and noted on the episode's record
 * as `beside`. The record's own download, status and reason stay as they are, and the group remembered for the series is not
 * changed (the next episode asks for the series' own group first again).
 * @param {any} target `target.beside`: `{ hash, kept, since, took }` of the silent download @param {any} served
 */
async function takeBeside (target, served) {
  const item = served.item
  const first = target.beside
  const hash = String(item?.infoHash || '').toLowerCase()
  if (!item || item.kind === 'nzb' || !hash || hash === first.hash) return
  const enq = await enqueueCandidate({ item, target, event: { group: served.group || undefined }, matchedEpisode: served.matchedEpisode, served })
  if (!enq.ok || enq.alreadyLocal) return
  // The episode's own download changed meanwhile (it finished, the viewer removed it, it was given up): no second is needed.
  const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
  if (String(flags?.grabHash || '').toLowerCase() !== first.hash || !['queued', 'downloading'].includes(flags?.grabStatus)) {
    try { (await import('@/modules/torrent.js')).untrack(hash, { destroyStore: true }) } catch (e) { debug('removing an unneeded second download failed', e) }
    return
  }
  first.took = true
  debug(`${target.anilistId}:${target.nextEpisode} nothing of the file for 3 min: a second download beside it`)
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    beside: { hash, title: item.title, group: served.group || null, link: enq.event?.link, trusted: enq.event?.trusted === true, startedAt: Date.now(), firstKept: first.kept },
    clockFrom: first.since
  })
}

/**
 * The episode's download has kept nothing of its file for three minutes (statusBridge.js): the next download is asked for with
 * this viewer's preferences, the silent one left out, and started beside it. Asked once for each silent download: the record
 * gets the second, or that none could be started (nothing else to take, the server busy, quiet hours, automatic downloads off).
 * @param {{ anilistId: number, episode: number, hash: string, kept: number, since: number }} silent
 */
export async function secondBeside ({ anilistId, episode, hash, kept, since }) {
  const beside = { hash: String(hash || '').toLowerCase(), kept: Number(kept) || 0, since: Number(since) || Date.now(), took: false }
  try {
    await checkEpisode({ anilistId, episode, beside })
  } catch (e) {
    debug('asking for a second download failed', e)
  }
  if (beside.took) return
  const flags = await SEASONAL.ledgerFlags({ anilistId, episode })
  if (String(flags?.grabHash || '').toLowerCase() !== beside.hash || !['queued', 'downloading'].includes(flags?.grabStatus)) return
  await SEASONAL.upsertGrab({ anilistId, episode, beside: { none: true, forHash: beside.hash }, clockFrom: beside.since })
}

/**
 * The Usenet app finished a job: the episode is ready (it stayed "with your Usenet app" for good before, and no "ready" note
 * came). Kept on the record, so the program is not asked again. The note only when the program has just said so: a record
 * that was marked done under the old rule becomes ready quietly.
 * @param {{ anilistId: number, episode: number, displayTitle?: string, cover?: string }} of the episode
 * @param {{ client?: string, id?: string, ended?: string } | null} job
 */
async function nzbJobDone (of, job) {
  const news = !!job && job.ended !== 'done'
  const ready = {
    anilistId: of.anilistId,
    episode: of.episode,
    status: /** @type {const} */ ('ready'),
    reason: /** @type {const} */ ('usenet_downloaded'),
    detail: { cause: 'usenet_downloaded', by: job?.client || 'sabnzbd' },
    nzbJob: job ? { ...job, ended: 'done' } : null,
    ...(of.displayTitle ? { displayTitle: of.displayTitle } : {}),
    ...(of.cover ? { cover: of.cover } : {}),
    updatedAt: Date.now()
  }
  await SEASONAL.upsertGrab(ready)
  if (news) {
    try {
      const { notifyGrabReady } = await import('./notify.js')
      await notifyGrabReady(ready, { force: true })
    } catch (_) {}
  }
}

/**
 * Every job still with the viewer's Usenet app is asked about, whatever day its show airs (half-built audit 2026-11-12,
 * HB24: a job was asked about only inside a check of its own episode, and a list check looks only at shows that air today,
 * so "ready" came days late). At most `MOST_JOBS_ASKED` a check, the longest-waiting first; one request each to the viewer's
 * own program. A finished one is ready with its note; a failed one is remembered on the record, and its episode is
 * returned to be picked again without that post.
 * @param {any} settings
 * @returns {Promise<Array<{ anilistId: number, episode: number }>>} the episodes whose job failed
 */
async function settleHandedOverJobs (settings) {
  let queue = []
  try { queue = await SEASONAL.getQueue() || [] } catch (_) { return [] }
  const failed = []
  for (const row of handedOverJobs(queue)) {
    const job = row.nzbJob
    const state = await nzbJobState({ job, usenet: settings.usenet, ask: (o) => SEASONAL.nzbJobOutcome(o) })
    if (state === 'running') { jobsStillRunning.add(`${row.anilistId}:${row.episode}`); continue }
    if (state === 'done') {
      await nzbJobDone({ anilistId: row.anilistId, episode: row.episode, displayTitle: row.displayTitle, cover: row.cover }, job)
      continue
    }
    debug(`the Usenet download program could not finish ${row.anilistId}:${row.episode}; it is picked again without that post`)
    await SEASONAL.upsertGrab({
      anilistId: row.anilistId,
      episode: row.episode,
      status: 'failed',
      reason: 'nzb_failed',
      detail: { cause: 'nzb_job_failed', transient: true },
      nzbJob: null,
      nzbFailed: withFailedPost(failedPostsOf(row), job?.post || ''),
      updatedAt: Date.now()
    })
    failed.push({ anilistId: row.anilistId, episode: row.episode })
  }
  return failed
}

/** The episodes a list check found with a failed Usenet job: each is checked on its own right after that check. */
let jobsFailed = []
/** The episodes whose job this check has asked about and found still running: not asked a second time in the same check. */
const jobsStillRunning = new Set()

/**
 * Fast local-only pre-check (no network calls) to see whether a target in a bulk sweep would
 * actually be searched and downloaded rather than immediately skipped.
 */
async function targetWouldSearch (target, { decides, everyShow, event }) {
  if (decides && !everyShow && byItself.holds(target.anilistId, target.nextEpisode)) return false
  const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
  if (flags?.declined || flags?.claimedEpisode) return false
  const hold = ['queued', 'downloading', 'ready']
  if (hold.includes(flags?.grabStatus) && rowStands({ updatedAt: flags.grabUpdatedAt })) return false
  const givenUp = { status: flags?.grabStatus, reason: flags?.grabReason, deadRetries: flags?.deadRetries, updatedAt: flags?.grabUpdatedAt }
  if (deadRetriesExhausted(givenUp) && !giveUpReopens(givenUp, { event: !!event })) return false
  if (flags?.grabStatus === 'queued_nzb' && jobsStillRunning.has(`${target.anilistId}:${target.nextEpisode}`)) return false
  if (await isAlreadyLocal(target.anilistId, target.nextEpisode)) return false
  const nsfwMode = classifyNsfwMode(
    { id: target.anilistId, isAdult: target.mediaIsAdult, genres: target.mediaGenres || [] },
    { adult: appSettings.value?.adult || 'none' }
  )
  if (nsfwMode == null) return false
  return true
}

/**
 * One work-queue sweep: search → match → enqueue.
 * @param {{ manual?: boolean, anilistId?: number, episode?: number, preferredGroup?: string }} [opts]
 */
export async function checkNow (opts = {}) {
  if (sweepPromise) return sweepPromise
  sweepPromise = runSweep(opts).finally(() => { sweepPromise = null })
  // A job the Usenet app failed, found by this check for a show that is not among today's: its episode is picked again now
  // (one after the other), not on the day the show next airs.
  sweepPromise.then(async () => {
    const again = jobsFailed.splice(0)
    for (const ep of again) await checkEpisode({ anilistId: ep.anilistId, episode: ep.episode }).catch(() => {})
  }, () => {})
  return sweepPromise
}

async function runSweep ({ manual = false, anilistId, episode, preferredGroup = '', statuses = null, askedMedia = null, event = false, eventEpisode = null, everyShow = false, beside = null } = {}) {
  const settings = getSeasonalSettings()
  const asked = !!askedMedia
  // `askedMedia` (the app's stored data of the show): one episode of a show the viewer asked for with "Download when available" (whenAvailableCore.js). The click is the
  // consent for that show: it is checked with automatic downloads off and signed out too, from the app's stored data of the show.
  if (!settings.autoGrab && !manual && !asked && !everyShow) {
    debug('skip: autoGrab off')
    return { ok: false, reason: 'disabled' }
  }
  // A TV keeps nothing (R528): no download check starts there, from any button, banner retry or server event (review of 4 Dec).
  if (SUPPORTS.isTV) {
    debug('skip: a TV keeps nothing')
    return { ok: false, reason: 'disabled' }
  }
  if (!Helper.hasList() && !asked) {
    debug('skip: not authorized')
    return { ok: false, reason: 'unauthorized' }
  }

  const quiet = inQuietHours(Date.now(), settings.quietHours)
  grabMeta.value = { ...grabMeta.value, quiet }
  if (quiet && !manual && !everyShow) {
    debug('skip: quiet hours')
    // Not lost: one episode's check is made when the quiet hours end, with the catch-up of every waited-for episode.
    if (anilistId != null && episode != null) stoppedByQuiet.set(`${anilistId}:${episode}`, { anilistId, episode, statuses, askedMedia })
    atQuietEnd(settings.quietHours)
    grabMeta.value = { ...grabMeta.value, nextPollAt: Date.now() + POLL_INTERVAL_SEC * 1000 }
    return { ok: false, reason: 'quiet_hours' }
  }

  const unattended = !manual && !asked && !everyShow && !beside
  if (unattended && isBacklogPaused()) {
    debug('skip: paused due to heavy backlog')
    return { ok: true, reason: 'backlog_paused', matched: 0, skipped: 0, searched: 0, enqueued: 0 }
  }

  grabStatus.value = 'running'
  grabMeta.value = { ...grabMeta.value, running: true, lastPollAt: Date.now() }

  /** @type {{ matched: number, skipped: number, searched: number, enqueued: number, retryAfterSeconds?: number }} */
  const stats = { matched: 0, skipped: 0, searched: 0, enqueued: 0 }
  indexRetryAfterSec = null

  try {
    let listEntries = []
    try {
      listEntries = await getSeasonalListEntries()
      /** @type {Record<number, number>} */
      const progressById = {}
      for (const { media, progress } of listEntries) {
        if (media?.id) progressById[media.id] = progress
      }
      await SEASONAL.pruneByProgress(progressById)
    } catch (e) {
      debug('prune failed', e)
    }

    if (unattended && listEntries.length) {
      const backlog = await checkAndPauseBacklog(listEntries, {
        taken: (id, ep) => passedOver(id, ep) || byItself.passedOver(id, ep),
        settings,
        notify: async (info) => {
          const { notifyBacklogPaused } = await import('./notify.js')
          await notifyBacklogPaused(info)
        }
      })
      if (backlog.paused) {
        debug('sweep paused due to heavy backlog', backlog)
        grabStatus.value = 'idle'
        grabMeta.value = { ...grabMeta.value, running: false, nextPollAt: Date.now() + POLL_INTERVAL_SEC * 1000 }
        return { ok: true, reason: 'backlog_paused', ...stats }
      }
    }

    // A list check (not one episode's own): the Usenet app is asked about every job it still has, whatever day the show airs.
    jobsStillRunning.clear()
    if (anilistId == null) jobsFailed.push(...await settleHandedOverJobs(settings))

    // One missed episode per show per check (the work queue's only mode since the settings cut of 2026-11-10).
    /** @type {{ forceEpisode?: Record<number, number>, todayOnly?: boolean, preferredGroup?: string, statuses?: string[], askedMedia?: Record<number, any>, minEpisode?: (anilistId: number) => number }} */
    const queueOpts = {}
    // Holds a multi-episode run to one group once the first episode has settled it.
    if (preferredGroup) queueOpts.preferredGroup = preferredGroup
    if (anilistId != null && episode != null) {
      queueOpts.forceEpisode = { [anilistId]: episode }
      // A waited-for episode of a show on another list than AutoGrab's own (waitingForRelease.js).
      if (statuses) queueOpts.statuses = statuses
      if (asked) queueOpts.askedMedia = { [anilistId]: askedMedia }
    } else if (!everyShow) {
      // List sweeps (auto poll + Manual Check): only shows with an episode on today's schedule, and the reported ones
      // (byItself.js); a check of one show (a reported one, looked at at once) is that show whatever day it airs.
      queueOpts.todayOnly = true
      queueOpts.alsoShows = anilistId != null ? [anilistId] : byItself.reported()
    }
    // Which episode a show gets when none is named: its next one in order, passing over what the app has (byItself.js).
    // And what a check found it must not take (deleted by hand, or claimed by a record older than the page's newest 100).
    queueOpts.taken = (id, ep) => passedOver(id, ep) || byItself.passedOver(id, ep)
    // When heavily behind, unattended checks skip older backlog episodes and only fetch from the latest episode onwards.
    if (unattended) queueOpts.minEpisode = minAutoEpisode

    let targets = await buildGrabWorkQueue(queueOpts)
    if (anilistId != null) targets = targets.filter((t) => t.anilistId === anilistId)
    // The check decides by itself (no episode named, no hand grab): one episode per show per check. Home's "Download missing
    // episodes" is the viewer pressing: no show waits its turn for it, but what it starts counts for the next timed check.
    const decides = !manual && episode == null

    if (!targets.length) {
      debug('no targets')
      grabStatus.value = 'idle'
      grabMeta.value = {
        ...grabMeta.value,
        running: false,
        nextPollAt: Date.now() + POLL_INTERVAL_SEC * 1000
      }
      await refreshGrabQueue()
      return { ok: true, ...stats }
    }

    // Before starting 5 or more downloads at once from an explicit "Download missing episodes" click (`everyShow`),
    // ask the user which episodes to download. Unattended automatic sweeps are governed by the heavy-backlog guard
    // and never pop repeating modal prompts.
    if (decides && everyShow && anilistId == null && isBulkConfirmUiMounted() && needsBulkConfirm(targets)) {
      const eligible = []
      for (const target of targets) {
        if (await targetWouldSearch(target, { decides, everyShow, event })) eligible.push(target)
      }
      if (needsBulkConfirm(eligible)) {
        const batch = eligible.slice(0, MAX_ENQUEUES_PER_SWEEP)
        const overflowCount = Math.max(0, eligible.length - batch.length)
        const confirmed = await confirmBulkGrab(batch, { overflowCount, source: 'manual' })
        if (!confirmed.length) {
          grabStatus.value = 'idle'
          grabMeta.value = {
            ...grabMeta.value,
            running: false,
            nextPollAt: Date.now() + POLL_INTERVAL_SEC * 1000
          }
          await refreshGrabQueue()
          return { ok: true, cancelled: true, ...stats }
        }
        targets = confirmed
      }
    }

    for (let i = 0; i < targets.length; i++) {
      // A show given another episode moments ago (its own reported check, or the check before) waits for the next timed check.
      if (decides && !everyShow && byItself.holds(targets[i].anilistId, targets[i].nextEpisode)) { debug(`one per check: ${targets[i].anilistId}:${targets[i].nextEpisode} waits`); continue }
      // This check has done what one check may do: the shows left are not looked at now, and a reported one stays reported.
      if (decides && (stats.searched >= MAX_SEARCHES_PER_SWEEP || stats.enqueued >= MAX_ENQUEUES_PER_SWEEP)) continue
      // Space out show searches on automatic polls so cascades don't back-to-back hammer APIs.
      if (!manual && i > 0) await sleep(SEARCH_GAP_MS)
      const startedBefore = stats.enqueued
      // "The server has something new" holds for the episode the notice named, not for whichever one the show gets.
      await processTarget(targets[i], settings, { manual, event: event && (eventEpisode == null || Number(targets[i].nextEpisode) === Number(eventEpisode)), beside }, stats)
      // A show that is still airing, was given an episode and has a later aired one is looked at again by the next timed check,
      // so it catches up at one episode per check. A finished show gets one episode per report, as before.
      if (decides) byItself.looked(targets[i].anilistId, { given: stats.enqueued > startedBefore, episode: targets[i].nextEpisode, more: !!targets[i].airing && Number(targets[i].latestAired) > Number(targets[i].nextEpisode) })
    }

    await refreshGrabQueue()
    grabStatus.value = 'idle'
    // A busy index that said when to ask again brings the next automatic poll forward.
    indexRetryAfterSec = stats.retryAfterSeconds ?? null
    grabMeta.value = {
      ...grabMeta.value,
      running: false,
      nextPollAt: Date.now() + nextPollDelaySec(POLL_INTERVAL_SEC, indexRetryAfterSec) * 1000
    }
    debug('sweep done', stats)
    return { ok: true, ...stats }
  } catch (e) {
    debug('sweep failed', e)
    grabStatus.value = 'error'
    grabMeta.value = { ...grabMeta.value, running: false }
    return { ok: false, error: e?.message || String(e), ...stats }
  }
}

function clearPollTimer () {
  if (pollTimer) {
    clearTimeout(pollTimer)
    pollTimer = null
  }
}

/** @param {number | null} [afterSec] seconds until the check, when not the usual interval */
function scheduleNextPoll (afterSec = null) {
  clearPollTimer()
  const settings = getSeasonalSettings()
  if (!settings.autoGrab) return
  const sec = afterSec ?? nextPollDelaySec(POLL_INTERVAL_SEC, indexRetryAfterSec)
  indexRetryAfterSec = null
  grabMeta.value = { ...grabMeta.value, nextPollAt: Date.now() + sec * 1000 }
  pollTimer = setTimeout(() => {
    // A failed check (at start: the list not loaded yet) is tried again soon, not a whole interval later (pollRetry.js).
    checkNow({ manual: false }).then((result) => {
      const next = afterCheck(result, failedChecks)
      failedChecks = next.failedInARow
      return next.afterSec
    }, () => null).then((afterSec) => scheduleNextPoll(afterSec))
  }, sec * 1000)
}

export function startGrabClient () {
  if (started) return
  started = true
  refreshGrabQueue()
  // A download given up because it moved nothing: its episode is looked at again at once, so the next release starts without
  // waiting for the timer (which only covers shows airing today).
  startStatusBridge({ onGaveUp: checkEpisode, onSilent: secondBeside })
  // Episodes that could not be got arrive by themselves (owner 2026-11-10, always on): checked here when automatic downloads are on.
  startWaitingForRelease({ check: (ep) => checkEpisode({ anilistId: ep.anilistId, episode: ep.episode, statuses: WAITED_STATUSES, askedMedia: ep.asked ? ep.media : null, event: true }), report: (ep) => reportShow(ep.anilistId, { eventEpisode: ep.episode }), grabQueue })

  SEASONAL.onQueueUpdated((queue) => {
    grabQueue.value = Array.isArray(queue) ? queue : []
  })

  // The store follows the whole settings object: only a change to what the timer depends on re-arms it, so an unrelated settings
  // write does not push the next poll back by a full interval.
  let pollKey = null
  let on = false
  seasonalSettings.subscribe((s) => {
    const key = `${!!s.autoGrab}`
    if (key === pollKey) return
    pollKey = key
    // At app start, and when AutoGrab is switched on, the first check comes soon: an episode released while the app was closed
    // (or while AutoGrab was off) should not wait a whole interval.
    const justOn = !on && !!s.autoGrab
    on = !!s.autoGrab
    if (on) scheduleNextPoll(justOn ? FIRST_POLL_SEC : null)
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
    followShiruSource({ enabled: shiruSourceEnabled(s), url: s?.releaseIndexUrl ?? RELEASE_INDEX_DEFAULT_URL, wake: wakeForReleaseIndexEvent, removed: stopRemovedRelease })
  })
  // The viewer said where downloads go: the episodes that waited for that answer are looked at again at once (downloadFolder.js).
  import('@/modules/downloadFolder.js').then(({ onFolderAnswer }) => onFolderAnswer(() => { checkNow().catch(() => {}) })).catch(() => {})
  // A release its site removed while the app was closed: asked about at start and once a day (removedReleaseWatch.js).
  import('./removedReleaseWatch.js').then(({ startRemovedReleaseChecks }) => startRemovedReleaseChecks(() => releaseIndexClient())).catch(() => {})
}

/** The server says a release was removed from its site: a download of it stops (removedReleaseWatch.js). @param {{ btih: string, site: string, restored: boolean }} removed */
async function stopRemovedRelease (removed) {
  const { onRemovedRelease } = await import('./removedReleaseWatch.js')
  return onRemovedRelease(removed)
}

/** The lists a waited-for episode's show may be on (Completed and Dropped never are: waitingEpisodes.js). */
const WAITED_STATUSES = CHECKED_STATUSES

/**
 * Home's "Download missing episodes": every show on the viewer's lists that has an aired episode they have not watched, whatever
 * day it aired, one episode per show per press (the automatic check's own measure, with its limits per check). The press is the
 * viewer asking: it runs with automatic downloads off and in quiet hours. It is not a hand pick of a release: an episode that is
 * already downloading, or that the viewer removed, is left as it is, and the trust rules are the automatic ones.
 * Before 2026-11-12 the button looked only at shows airing today and its result was dropped (half-built audit HB06).
 * @returns {Promise<{ ok: boolean, reason?: string, error?: string, matched?: number, skipped?: number, searched?: number, enqueued?: number }>}
 */
export async function checkMissingNow () {
  // A check already running is waited for first: `checkNow` would hand back that one, which may be today's shows only.
  for (let running = sweepPromise; running; running = sweepPromise) await running.catch(() => {})
  return checkNow({ manual: false, everyShow: true })
}
/** How many downloads one check may start (Home says "press again for more" at it). */
export const DOWNLOADS_PER_CHECK = MAX_ENQUEUES_PER_SWEEP

/**
 * Look at one episode now. A sweep already running is waited for first: `checkNow` would hand back that sweep and the episode
 * would not be looked at.
 * @param {{ anilistId: number, episode: number, statuses?: string[] | null, askedMedia?: any, event?: boolean, beside?: any }} o
 *   `beside`: the silent download a second one is asked for beside (`secondBeside`)
 */
async function checkEpisode ({ anilistId, episode, statuses = null, askedMedia = null, event = false, beside = null }) {
  while (sweepPromise) await sweepPromise.catch(() => {})
  return checkNow({ manual: false, anilistId, episode, statuses, askedMedia, event, beside })
}

/**
 * Something may be there for a show on the list (the start's read found its next episode on the server; the server said a release
 * came out). The automatic check looks at the show, at once unless it was given an episode in this round: then the next timed
 * check does (byItself.js). No episode is named here.
 * @param {number} anilistId @param {{ eventEpisode?: number | null }} [o] `eventEpisode`: the episode the server said it has
 *   something new for
 * @returns {Promise<'checked' | 'waits' | 'ignored'>}
 */
export async function reportShow (anilistId, { eventEpisode = null } = {}) {
  const said = byItself.report(anilistId)
  if (said !== 'now') return said
  while (sweepPromise) await sweepPromise.catch(() => {})
  // A check that ran meanwhile has looked at it.
  if (!byItself.isReported(anilistId)) return 'checked'
  await checkNow({ manual: false, anilistId: Number(anilistId), event: eventEpisode != null, eventEpisode })
  return 'checked'
}

/**
 * An entry of the server's change file: a new release of an episode, or (`kind: 'answer-changed'`) an episode the server could not
 * deliver that it now delivers.
 * @param {{ anilistId: number, episode: number, kind?: string }} lead
 */
async function wakeForReleaseIndexEvent ({ anilistId, episode }) {
  // The event says the server has something new for this episode: what was read before it is dropped, so the check reads again.
  releaseIndexClient()?.forget({ anilistId, nextEpisode: episode })
  const s = getSeasonalSettings()
  if (s.autoGrab && Helper.hasList()) {
    const entry = (await getSeasonalListEntries()).find((e) => Number(e.media?.id) === anilistId)
    // The notice names an episode; which one the show gets is the check's to decide (its next one in order): the show is reported.
    // Only a show that is still airing is reported (owner 2026-11-13: "only airing shows that are not yet watched"). A finished
    // show's episode goes on to the waited-for rules below: taken only when the viewer opened its downloads window and found
    // nothing, or asked for the show.
    if (entry && Number(entry.progress || 0) < episode && airingWindowState(entry.media) !== 'closed') {
      await reportShow(anilistId, { eventEpisode: episode })
      return
    }
    // The last episode of a show that turned finished lately is still taken by itself (owner 2026-11-14, R439), named, so the
    // check admits it although the show is no longer airing.
    if (entry && Number(entry.progress || 0) < episode && lastEpisodeOfJustFinished(entry.media, episode)) {
      await checkNow({ manual: false, anilistId, episode, event: true, eventEpisode: episode })
      return
    }
  }
  // Any other waited-for episode: a Planning or Paused show's episode whose window offered nothing (checked), or, with automatic
  // downloads off, one Inbox line.
  await onWaitedChange({ anilistId, episode })
}

/**
 * Manual grab for one show (bypasses quiet hours).
 *
 * When it takes nothing for the asked episode, the result carries `picker`: the episode and why,
 * for the caller to open the search modal on (`openGrabPicker`). A hand grab never falls back to
 * another group on the user's behalf — when the group it waits for is absent, the user picks.
 *
 * Signed out (owner 2026-11-13, asked "Signed out, should 'Download the best one' work?": "yes"): there is no list to find the
 * show on, so the caller hands in the app's stored data of the show (`media`) with the episode, and the one episode is checked
 * from that, the way an episode asked for with "Download when available" is. The click is the consent. Without `media` or an
 * episode a signed-out request is answered "unauthorized", as before.
 *
 * @param {{ anilistId: number, episode?: number, preferredGroup?: string, media?: any }} opts
 */
export async function grabShow ({ anilistId, episode, preferredGroup = '', media = null } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const useAskedMedia = !Helper.isAuthorized() || !Helper.hasList() || !media?.mediaListEntry
  const res = await checkNow({
    manual: true,
    anilistId,
    episode: episode != null ? episode : undefined,
    preferredGroup,
    askedMedia: useAskedMedia && episode != null && Number(media?.id) === Number(anilistId) ? media : null
  })
  return withManualPicker(res, anilistId, episode)
}

/**
 * Grab every missing aired episode from progress+1 … latestAired (capped).
 *
 * A deliberate, user-initiated download rather than a sweep: each episode goes through `grabShow` as a hand grab.
 *
 * The group is locked to whatever the first episode settles on. Downloading a season one
 * episode at a time otherwise picks each independently, and a run can easily end up as a
 * patchwork of groups with mismatched subtitle styling, naming and timing — the thing the
 * user was avoiding by asking for the whole set at once. The lock only applies to episodes
 * *after* the first, so the first is still chosen on merit.
 *
 * @param {{ anilistId: number, progress: number, latestAired: number, max?: number, media?: any }} opts
 */
export async function grabMissing ({ anilistId, progress = 0, latestAired = 0, max = 8, media = null } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const eps = missingEpisodeList(progress, latestAired, max)
  const { results, group } = await runMissingSequence(eps, (episode, { preferredGroup }) =>
    grabShow({ anilistId, episode, preferredGroup, media })
  )
  const enqueued = results.filter((r) => r?.ok && (r.enqueued > 0 || r.matched > 0)).length
  // The run's first miss opens the picker; the rest stay on the ledger for the banner.
  const picker = results.find((r) => r?.picker)?.picker
  return { ok: true, episodes: eps, results, enqueued, group, ...(picker ? { picker } : {}) }
}

/**
 * Download the best release for the entire anime (episodes 1..totalEpisodes) while staying
 * strictly within a single release group (never jumping across groups).
 * Episode 1 settles on the best group on merit (or takes a full-series batch if that wins);
 * every subsequent episode is locked to that exact group via `preferredGroup`.
 *
 * @param {{ anilistId: number, totalEpisodes: number, media?: any, preferredGroup?: string, max?: number }} opts
 */
export async function grabEntireAnime ({ anilistId, totalEpisodes = 0, media = null, preferredGroup = '', max = 100 } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const eps = entireAnimeEpisodeList(totalEpisodes, max)
  if (!eps.length) return { ok: false, reason: 'no_aired_episodes' }
  let lockedGroup = String(preferredGroup || '').trim()
  const results = []
  for (let index = 0; index < eps.length; index++) {
    const episode = eps[index]
    const res = await grabShow({ anilistId, episode, preferredGroup: lockedGroup, media })
    results.push(res)
    if (!lockedGroup && res?.group) lockedGroup = String(res.group)
    // If episode 1 (or an earlier grab) already queued a full-series batch covering every episode, stop cleanly.
    const covered = Number(res?.episodesCovered) || 0
    if (res?.ok && (res.batch === true || covered >= eps.length)) break
  }
  const enqueued = results.filter((r) => r?.ok && (r.enqueued > 0 || r.matched > 0)).length
  const picker = results.find((r) => r?.picker)?.picker
  return { ok: enqueued > 0, episodes: eps, results, enqueued, group: lockedGroup, ...(picker ? { picker } : {}) }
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
 * Decline many episodes in a single IPC call and a single ledger save (used by bulk Library deletes
 * so removing hundreds of episodes doesn't do hundreds of synchronous disk writes and store refreshes).
 * @param {Array<{ anilistId?: number, episode?: number, infoHash?: string, reason?: string }>} items
 */
export async function declineGrabs (items = []) {
  const list = Array.isArray(items) ? items.filter((item) => item && ((item.anilistId != null && item.episode != null) || item.infoHash)) : []
  if (!list.length) return 0
  if (typeof SEASONAL.declineGrabs === 'function') {
    await SEASONAL.declineGrabs(list)
  } else {
    for (const item of list) await SEASONAL.declineGrab(item)
  }
  await refreshGrabQueue()
  return list.length
}

/**
 * The viewer removed a torrent in Downloads, or stopped one of its episodes: what AutoGrab took from it is recorded as not
 * wanted, like a file deleted in the Library, so the next check does not download it again. Retry and Download best still fetch it.
 * @param {string} infoHash
 * @param {{ episode?: number | null }} [o] `episode`: only that episode of the torrent
 */
export async function declineRemovedTorrent (infoHash, { episode = null } = {}) {
  if (!infoHash) return false
  await SEASONAL.declineGrab({ infoHash, ...(episode != null ? { episode } : {}), reason: 'removed' })
  await refreshGrabQueue()
  return true
}

/**
 * Retry a skipped / failed target. An explicit retry is the one thing that clears a
 * decline — the user is asking for this episode again.
 * @param {{ anilistId: number, episode: number }} opts
 */
export async function retryGrab ({ anilistId, episode, media = null } = {}) {
  await SEASONAL.undeclineGrab({ anilistId, episode })
  await dismissGrab({ anilistId, episode })
  return grabShow({ anilistId, episode, media })
}
