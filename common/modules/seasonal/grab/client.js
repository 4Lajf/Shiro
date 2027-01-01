import { writable } from 'simple-store-svelte'
import { cache } from '@/modules/cache.js'
import { status as networkStatus } from '@/modules/networking.js'
import { COMMON } from '@/modules/bridge.js'
import { SEASONAL } from '@/modules/bridgeShiro.js'
import { SUPPORTS } from '@/modules/support.js'
import { getSeasonalSettings, seasonalSettings } from '../settings.js'
import { buildGrabWorkQueue } from './workQueue.js'
import { inQuietHours, msUntilQuietEnds, groupPreferencesFor, lastGroupHold } from './grabPrefs.js'
import { servedDeliveryFor, rankedDeliveryFor, foreignOnlyMatches, servedPrivatelyAvailable, packEpisodes } from './servedDelivery.js'
import { rankPrefsFor, picksDifferently } from './rankPrefs.js'
import { downloadFromChoice } from './orderedList.js'
import { chooseListFileDownload, hasSearchOverrides } from './listOrderRules.js'
import { DEFAULT_SEASONAL } from '../defaults.js'
import { releaseIndexSearchRows } from './releaseIndexSearch.js'
import { missingEpisodeList, runMissingSequence, withManualPicker } from './runMissing.js'
import { entireAnimeEpisodeList } from './groupEpisodes.js'
import { airingWindowState } from './airing.js'
import { enqueueCandidate, isAlreadyLocal } from './enqueue.js'
import { usenetJobOf, whenUsenetPostFails } from './usenetJobs.js'
import { waitsAfterRefusal } from './refusedReleases.js'
import { startStatusBridge, dropLoser, isAtWork, onPowerSuspend as bridgePowerSuspend, onPowerResume as bridgePowerResume } from './statusBridge.js'
import { afterCheck } from './pollRetry.js'
import { getSeasonalListEntries } from '../listTargets.js'
import Helper from '@/modules/providers/helper.js'
import { classifyNsfwMode } from './nsfwHosts.js'
import { rememberGroup, lastGroupFor } from './groupAffinity.js'
import { takenLineOf } from './releaseLine.js'
import { deadRetriesExhausted, giveUpReopens } from './hashRematch.js'
import { lostHashes, withLost } from './besideRace.js'
import { rowStands } from './rowAge.js'
import { settings as appSettings } from '@/modules/settings.js'
import { defaults as appDefaults } from '@/modules/util.js'
import { followShiroSource, releaseIndexClient, RELEASE_INDEX_DEFAULT_URL } from './releaseIndexClient.js'
import { servedPreflight } from './servedPreflight.js'
import { usenetDownloadReady, nzbBlockedReason } from './usenetReady.js'
import { nzbJobState, failedPostsOf, withFailedPost, postOf, postsAside, handedOverJobs } from './nzbJobRetry.js'
import { notThisPostsFor } from './notThisPost.js'
import { shiroSourceEnabled } from '@/modules/extensions/shiroSource.js'
import { startWaitingForRelease, onWaitedChange, catchUpWaiting, passedOver } from './waitingForRelease.js'
import { backlogPause, isBacklogPaused, minAutoEpisode, checkAndPauseBacklog, resumeBacklogLatestOnly } from './backlogGuard.js'
import { createByItself, lastEpisodeOfJustFinished } from './byItself.js'
import { fileEpisode } from '@/modules/anime/nextEpisode.js'
import { knowNumbers, hasRecords, numbersSettled, startOwnNumbers } from './ownNumbers.js'
import { CHECKED_STATUSES } from './waitingEpisodes.js'
import { adultAllowed } from './sukebei.js'
import { wrongHashesFor } from './wrongMarks.js'
import { confirmBulkGrab, needsBulkConfirm, isBulkConfirmUiMounted } from './bulkConfirm.js'
import { gatherDownloadContext, resumePendingBulkJobs } from './bulkQueue.js'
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
let sweepQueue = Promise.resolve()
let activeSweepGeneric = false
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
  if (opts.manual && !stats.cancelled && stats.matched === before.matched && stats.enqueued === before.enqueued) {
    const flags = await SEASONAL.ledgerFlags({ anilistId: target.anilistId, episode: target.nextEpisode })
    if (!stats.misses) stats.misses = []
    stats.misses.push({ anilistId: target.anilistId, episode: target.nextEpisode, reason: flags?.grabReason || 'no_match' })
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
  // The built-in Usenet downloader is at it (one the viewer started in the release window has no record): asked for by hand, the
  // answer is that it is under way.
  if (!opts.beside && usenetJobOf(target.anilistId, target.nextEpisode)) {
    debug(`skip: downloading over Usenet ${target.anilistId}:${target.nextEpisode}`)
    if (opts.manual) { stats.matched++; stats.enqueued++ }
    return
  }
  const flags = await SEASONAL.ledgerFlags({
    anilistId: target.anilistId,
    episode: target.nextEpisode
  })
  // What is recorded of the episode, also "not wanted", could not be read just now: the next check looks at it.
  if (flags?.unread && !opts.manual) {
    debug(`skip: the record could not be read ${target.anilistId}:${target.nextEpisode}`)
    return
  }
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
  // One the viewer started by hand and that still downloads: it has no record either. A paused one holds nothing back.
  if (!opts.manual && !opts.beside && (await handDownloads()).has(`${target.anilistId}:${target.nextEpisode}`)) {
    debug(`skip: a download of it runs already ${target.anilistId}:${target.nextEpisode}`)
    return
  }
  if (waitsAfterRefusal(flags) && !opts.manual) {
    debug(`skip: the download server takes nothing now ${target.anilistId}:${target.nextEpisode}`)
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
      byHand: null,
      updatedAt: Date.now()
    })
    // The viewer chose that post: no other one is taken in its place on the spot. The next check looks at the episode as at any other.
    if (flags.grabByHand) return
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

  // Context-menu / Grab next / library download: user asked for this episode. Trust is a rule for every automatic
  // download; a hand pick may take untrusted rows (and still honour autoGrabSize). Set before BOTH extension and
  // custom-index branches so manual extension grabs are never held by `lastGroupHold` or automatic trust rules.
  if (opts.manual) {
    target = { ...target, userInitiated: true }
  }
  if (opts.isWanted) target = { ...target, isWanted: opts.isWanted }
  if (opts.strictGroup) {
    target = { ...target, strictGroup: true }
  }
  if (Array.isArray(opts.wantedEpisodes) && opts.wantedEpisodes.length) {
    target = { ...target, wantedEpisodes: opts.wantedEpisodes }
  }
  const effectiveSettings = opts.sizeOverride != null ? { ...settings, autoGrabSize: opts.sizeOverride } : settings

  // Shared exclusions, group continuity, and Usenet readiness used by both extension-list and release-index paths.
  /** @type {string[]} */
  const baseTried = []
  if (!opts.manual) {
    const stuck = ['dead_swarm', 'nyaa_deleted'].includes(flags?.grabReason) ? String(flags.grabHash || '').toLowerCase() : ''
    if (stuck && !baseTried.includes(stuck)) baseTried.push(stuck)
    for (const h of [...lostHashes({ besideLost: flags?.besideLost }), String(opts.beside?.hash || '').toLowerCase()]) {
      if (h && !baseTried.includes(h)) baseTried.push(h)
    }
    // A download that finished without the episode in it: left out for a day, as one that lost to a second is, so that the others get
    // their turn. Noted on the record, which says something else after this check.
    const unproven = flags?.grabReason === 'delivery_unverified' ? String(flags.grabHash || '').toLowerCase() : ''
    if (unproven && !baseTried.includes(unproven)) {
      baseTried.push(unproven)
      if (!opts.beside) await SEASONAL.upsertGrab({ anilistId: target.anilistId, episode: target.nextEpisode, reason: 'delivery_unverified', besideLost: withLost(flags, unproven, Date.now()) })
    }
  }
  for (const h of wrongHashesFor(target.anilistId, target.nextEpisode)) if (!baseTried.includes(h)) baseTried.push(h)

  const allowAdult = adultAllowed(appSettings.value)
  const groupPrefs = groupPreferencesFor(target, effectiveSettings)
  const lastUsed = groupPrefs.lastPlayedGroup
    ? {
        group: groupPrefs.lastPlayedGroup,
        resolution: groupPrefs.lastPlayedLine?.resolution,
        bytesPerEpisode: groupPrefs.lastPlayedLine?.bytesPerEpisode,
        episode: lastGroupFor(target.anilistId)?.episode
      }
    : null
  // (Those their Usenet site did not give are left out for some hours.)
  const notThis = [...notThisPostsFor(target.anilistId, target.nextEpisode), ...(opts.manual ? [] : postsAside(flags))]
  const nzbBlocked = (/** @type {any} */ item) => (failedPosts.includes(postOf(item)) || notThis.includes(postOf(item)) ? 'nzb_failed' : nzbBlockedReason(item, effectiveSettings.usenet))
  const excludedNzbPosts = [...new Set([...failedPosts, ...notThis].filter(Boolean))]
  target = { ...target, excludeNzbPosts: excludedNzbPosts }

  // When the custom release index source is off, allow an enabled installed `list(query)` extension to drive AutoGrab
  // using Shiro's local `chooseExtensionListDownload` ranker; otherwise record that a release source is needed.
  if (!shiroSourceEnabled()) {
    if (typeof document !== 'undefined') {
      try {
        const [{ getExtensionListResults }, { chooseExtensionListDownload }] = await Promise.all([
          import('@/modules/extensions/handler.js'),
          import('@/modules/extensions/extensionList.js')
        ])
        const fullMedia = target.media?.id
          ? target.media
          : (cache.getMedia(target.anilistId) || { id: target.anilistId, title: { userPreferred: target.displayTitle || '' } })
        const perShow = effectiveSettings.perShow?.[target.anilistId] || {}
        const ext = await getExtensionListResults({
          media: fullMedia,
          episode: target.nextEpisode,
          resolution: effectiveSettings.resolution || '',
          fresh: !!opts.manual,
          titleOverrides: perShow.titleOverrides || null,
          episodeNumbering: perShow.episodeNumbering || null,
          episodeOffset: perShow.episodeOffset ?? null
        })
        if (ext?.hasListSource) {
          if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
          stats.searched++
          // It did not answer (an outage: asked again at the next check), or it answered that it has nothing.
          if (!ext.list) {
            return ext.errors?.length
              ? await recordIndexUnavailable(target, stats, { status: 'unreachable', cause: 'extension_no_answer', error: String(ext.errors[0]?.message || '').slice(0, 180) })
              : await recordRefusal(target, { reason: 'no_result', detail: { cause: 'extension_list_empty' } }, stats)
          }
          const extTried = [...baseTried]
          if (!opts.manual && Array.isArray(ext.list?.releases)) {
            const hashes = new Set(ext.list.releases.map((r) => String(r?.hash || r?.infoHash || '').toLowerCase()).filter(Boolean))
            for (const h of hashes) {
              const f = await SEASONAL.ledgerFlags({ infoHash: h, anilistId: target.anilistId, episode: target.nextEpisode })
              if (f?.seenHash && !extTried.includes(h)) extTried.push(h)
            }
          }
          const usenetPref = usenetStateOf(effectiveSettings.usenet, effectiveSettings.usenet)
          const usenetOverride = opts.beside ? { ...usenetPref, enabled: false } : usenetPref
          const pickOpts = {
            anilistId: target.anilistId,
            episode: target.nextEpisode,
            seasonal: effectiveSettings,
            app: { ...appDefaults, ...appSettings.value },
            lastUsed,
            excludeHashes: extTried,
            excludeNzbPosts: excludedNzbPosts,
            seederChecks: ext.scrapedChecks || {},
            userInitiated: !!target.userInitiated,
            strictGroup: !!target.strictGroup,
            airedAt: target.airedAt ?? null,
            usenetOverride
          }
          let dlBody = chooseExtensionListDownload(ext.list, pickOpts)
          if (dlBody) {
            let picked = rankedDeliveryFor({ body: dlBody, answer: null, rows: [], allowAdult })
            const blocked = picked.decision === 'take' && picked.item?.kind === 'nzb' ? nzbBlocked(picked.item) : null
            if (blocked && usenetOverride.enabled !== false) {
              const badPost = postOf(picked.item)
              const nextExcl = badPost && !excludedNzbPosts.includes(badPost) ? [...excludedNzbPosts, badPost] : excludedNzbPosts
              // First try another unblocked Usenet post; if still blocked, fall back to torrents.
              let retryBody = chooseExtensionListDownload(ext.list, { ...pickOpts, excludeNzbPosts: nextExcl })
              let retryPicked = retryBody ? rankedDeliveryFor({ body: retryBody, answer: null, rows: [], allowAdult }) : null
              if (!retryPicked || (retryPicked.decision === 'take' && retryPicked.item?.kind === 'nzb' && nzbBlocked(retryPicked.item))) {
                retryBody = chooseExtensionListDownload(ext.list, { ...pickOpts, excludeNzbPosts: nextExcl, usenetOverride: { ...usenetOverride, enabled: false } })
                retryPicked = retryBody ? rankedDeliveryFor({ body: retryBody, answer: null, rows: [], allowAdult }) : null
              }
              if (retryBody && retryPicked) {
                dlBody = retryBody
                picked = retryPicked
              }
            }
            const privatelyAvailable = servedPrivatelyAvailable({ body: dlBody })
            const held = picked.decision === 'refuse' ? heldUsenetReason(dlBody, blocked, nzbBlocked) : null
            if (held) return await recordRefusal(target, { reason: held, detail: { cause: `ranked_usenet_held_${held}`, ranked: true, transient: true } }, stats, { privatelyAvailable })
            if (picked.decision === 'refuse') return await recordRefusal(target, picked, stats, { foreign: foreignOnlyMatches({ body: dlBody }), privatelyAvailable })
            const stillBlocked = picked.item?.kind === 'nzb' ? nzbBlocked(picked.item) : null
            if (stillBlocked) return await recordRefusal(target, { reason: stillBlocked, detail: { cause: `ranked_nzb_${stillBlocked}`, ranked: true, transient: true } }, stats, { privatelyAvailable })
            return await preflightAndTake(target, picked, stats, null, { privatelyAvailable })
          }
          return await recordRefusal(target, { reason: 'no_result', detail: { cause: 'extension_list_empty' } }, stats)
        }
      } catch (error) {
        debug('Extension list AutoGrab failed:', error)
        return recordIndexUnavailable(target, stats, { status: 'unreachable', cause: 'extension_failed', error: String(error?.message || error).slice(0, 180) })
      }
    }
    return recordNeedsShiroSource(target, stats)
  }

  if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
  stats.searched++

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
  const rows = releaseIndexSearchRows(target, { primary: true, allowAdult })
  // The releases this viewer already tried (the run ledger's seen hashes: a dead swarm, a failed download). A hand grab may retry them.
  const tried = []
  if (!opts.manual) {
    for (const h of new Set(rows.map((r) => String(r?.infoHash || '').toLowerCase()).filter(Boolean))) {
      // For this episode: a release that holds several episodes and was taken for another one is not left out here.
      const f = await SEASONAL.ledgerFlags({ infoHash: h, anilistId: target.anilistId, episode: target.nextEpisode })
      if (f?.seenHash) tried.push(h)
    }
  }
  for (const h of baseTried) if (!tried.includes(h)) tried.push(h)
  const prefs = rankPrefsFor({ anilistId: target.anilistId, seasonal: effectiveSettings, app: { ...appDefaults, ...appSettings.value }, userInitiated: !!target.userInitiated,
    lastUsed, excludeHashes: tried })
  prefs.usenet = usenetStateOf(prefs.usenet, effectiveSettings.usenet)
  // A second download is a torrent: the app can see its bytes arrive. (A post goes to the viewer's Usenet program, which it cannot watch.)
  if (opts.beside) prefs.usenet = { ...prefs.usenet, enabled: false }
  const profile = rankPrefsFor({ anilistId: target.anilistId, seasonal: DEFAULT_SEASONAL, app: appDefaults })
  const served = (picksDifferently(prefs, profile) || target.strictGroup)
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
        excludeNzbPosts: target.excludeNzbPosts || [],
        seederChecks: {},
        userInitiated: byHand === true || !!target.userInitiated,
        strictGroup: !!target.strictGroup,
        ...(Number(target.airedAt) > 0 ? { airedAt: Number(target.airedAt) } : {}),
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
  if (indexClient) {
    const pre = await servedPreflight({ item: delivery.item, rows: indexClient.rows(target), existence: (btih) => indexClient.existence(btih) })
    if (!pre.take) return recordRefusal(target, { reason: pre.reason, detail: pre.detail }, stats, { privatelyAvailable: extra.privatelyAvailable })
  }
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
 * The Shiro source is off: AutoGrab cannot pick (the server is its only finder, owner 2026-11-03 "Finder only in the API"), so the
 * episode says so on its poster and in the log ("Shiro's own search is turned off", reasons.js), and the next check after it is turned back
 * on picks as usual. Nothing else runs: no request, no search.
 * @param {any} target @param {any} stats
 */
async function recordNeedsShiroSource (target, stats) {
  if (target.beside) return
  stats.skipped++
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: 'skipped',
    reason: 'needs_shiro_source',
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
  if (target.isWanted) {
    // Switched off while it was looked for: nothing starts. Switched off later, before the download starts, enqueue.js puts the
    // episode's record back as it was.
    if (!target.isWanted()) return
    const { anilistId, nextEpisode: episode } = target
    const before = (await SEASONAL.getQueue() || []).find((ev) => Number(ev?.anilistId) === Number(anilistId) && Number(ev?.episode) === Number(episode))
    target = {
      ...target,
      takeBack: async () => {
        await SEASONAL.dismissGrab({ anilistId, episode })
        if (before) await SEASONAL.upsertGrab(before)
      }
    }
  }
  const item = served.item
  stats.tried = (stats.tried || 0) + 1
  const event = {
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    status: 'queued',
    title: item.title,
    // (A Usenet post's is its source torrent's, which is not downloading: the torrent lists would say that it is gone.)
    hash: item.kind === 'nzb' ? undefined : item.infoHash || undefined,
    group: served.group || undefined,
    displayTitle: target.displayTitle,
    cover: target.cover,
    // A new download of the episode starts with no second beside it and its own clock (besideRace.js).
    beside: null,
    clockFrom: null,
    usenetJob: null,
    byHand: null,
    // What was noted of an earlier release of the episode is not true of this one.
    detail: undefined,
    ...(privatelyAvailable?.length ? { privatelyAvailable } : {}),
    ...airedAtField(target),
    updatedAt: Date.now()
  }
  // When a multi-episode caller (`grabEntireAnime` / bulk queue) requested several episodes and the picked release
  // is a batch pack covering multiple episodes, expand `wantedEpisodes` so the pack stages all requested episodes in
  // one pass instead of re-searching episode by episode.
  const episodesCovered = Number(served.episodesCovered || item.episodesCovered) || 1
  const isBatch = episodesCovered > 1
  // Torrents only: a Usenet hand-over is one episode, with that episode's proven files, one path and one record. The run's other
  // episodes stay wanted, and each is taken from the same post in its turn.
  const inPack = isBatch && item.kind !== 'nzb' && Array.isArray(target.wantedEpisodes) && target.wantedEpisodes.length > 1
    ? packEpisodes(served, target.nextEpisode, target.wantedEpisodes)
    : null
  let effectiveServed = served
  if (inPack) {
    effectiveServed = {
      ...served,
      handoff: {
        ...(served.handoff || {}),
        wantedEpisodes: inPack
      },
      // Let the worker select all wanted episodes by filename rather than pinning only episode 1's single fileIndexHint.
      selectedFiles: []
    }
  }
  await SEASONAL.upsertGrab(event)
  const enq = await enqueueCandidate({ item, target, event, matchedEpisode: served.matchedEpisode, served: effectiveServed })
  if (enq.ok) {
    stats.matched++
    stats.enqueued++
    stats.hash = item.infoHash || undefined
    stats.episodesCovered = episodesCovered
    // Only a pack asked for the whole run, up to its last episode, stands for the run (bulkQueue.js ends the run at it).
    stats.batch = !!inPack && episodesCovered >= Math.max(...inPack)
    if (served.group) {
      stats.group = served.group
      // The line it was taken in, for the next episode's continuity: its resolution, and its size per episode when the episodes it
      // covers are known (its /rank row's span, or the served answer's own line); an unknown size is left out, never the whole pack's.
      rememberGroup(target.anilistId, served.group, target.nextEpisode, takenLineOf(item, served))
    }
  } else if (enq.cancelled) {
    // The viewer closed the question about where downloads go: their answer, not an episode to pick by hand.
    stats.cancelled = true
  } else if (enq.detail?.cause === 'webtorrent_unavailable') {
    // Says nothing of the release: a run of episodes waits for the download engine (bulkQueue.js).
    stats.engineAway = true
  } else if (['usenet_no_video', 'usenet_post_unusable'].includes(enq.detail?.cause) && postOf(item)) {
    // A Usenet post that names no video, or cannot be read (enqueue.js), will be no better at the next check. It is remembered like a post the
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
    try { await dropLoser(hash, { anilistId: target.anilistId, episode: target.nextEpisode }, await SEASONAL.getQueue()) } catch (e) { debug('removing an unneeded second download failed', e) }
    return
  }
  first.took = true
  debug(`${target.anilistId}:${target.nextEpisode} nothing of the file for 3 min: a second download beside it`)
  await SEASONAL.upsertGrab({
    anilistId: target.anilistId,
    episode: target.nextEpisode,
    beside: { hash, title: item.title, group: served.group || null, link: enq.event?.link, trusted: enq.event?.trusted === true, startedAt: Date.now(), firstKept: first.kept, ...(first.forTrickle ? { forTrickle: true } : {}) },
    clockFrom: first.since
  })
}

/**
 * The episode's download has kept nothing of its file for three minutes (statusBridge.js): the next download is asked for with
 * this viewer's preferences, the silent one left out, and started beside it. Asked once for each silent download: the record
 * gets the second, or that none could be started (nothing else to take, the server busy, quiet hours, automatic downloads off).
 * @param {{ anilistId: number, episode: number, hash: string, kept: number, since: number, forTrickle?: boolean }} silent
 *   `forTrickle`: it is not silent but far too slow, and the two are raced by that measure (besideRace.js `raceVerdict`)
 */
export async function secondBeside ({ anilistId, episode, hash, kept, since, forTrickle = false }) {
  const beside = { hash: String(hash || '').toLowerCase(), kept: Number(kept) || 0, since: Number(since) || Date.now(), forTrickle, took: false }
  try {
    await checkEpisode({ anilistId, episode, beside, statuses: WAITED_STATUSES, askedMedia: cache.getMedia(anilistId) || null, recovery: true })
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
      byHand: null,
      updatedAt: Date.now()
    })
    // (Not in place of a post the viewer chose: the next check looks at that episode as at any other.)
    if (!row.byHand) failed.push({ anilistId: row.anilistId, episode: row.episode })
  }
  return failed
}

/**
 * A list check held back by the backlog pause still asks about the jobs handed over before it or by hand: a finished one is ready
 * with its note, a failed one says so on its episode. Nothing is picked in a failed one's place: paused, nothing downloads by itself.
 * @param {any} settings
 */
async function settleJobsWhilePaused (settings) {
  jobsStillRunning.clear()
  try { await settleHandedOverJobs(settings) } catch (e) { debug('asking about Usenet jobs while paused failed', e) }
}

/** The episodes a list check found with a failed Usenet job: each is checked on its own right after that check. */
let jobsFailed = []
/** The episodes whose job this check has asked about and found still running: not asked a second time in the same check. */
const jobsStillRunning = new Set()

/**
 * The episodes a torrent the app was asked for is downloading now, as "show:episode": also one from the release window or from a phone,
 * which has no record of its own.
 * @returns {Promise<Set<string>>}
 */
async function handDownloads () {
  const keys = new Set()
  try {
    const { stagingTorrents, loadedTorrent, stagedTargetMemory } = await import('@/modules/torrent.js')
    for (const torrent of [loadedTorrent.value, ...(stagingTorrents.value || [])]) {
      if (!isAtWork(torrent)) continue
      const of = stagedTargetMemory.recall(torrent.infoHash)
      if (of?.episode != null) keys.add(`${of.mediaId}:${of.episode}`)
    }
  } catch (e) { debug('the running downloads could not be read', e) }
  return keys
}

/**
 * Fast local-only pre-check (no network calls) to see whether a target in a bulk sweep would
 * actually be searched and downloaded rather than immediately skipped.
 */
async function targetWouldSearch (target, { decides, everyShow, event }) {
  if (decides && !everyShow && byItself.holds(target.anilistId, target.nextEpisode)) return false
  if (usenetJobOf(target.anilistId, target.nextEpisode) || (await handDownloads()).has(`${target.anilistId}:${target.nextEpisode}`)) return false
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
 * Generic periodic polls coalesce if one is already running; targeted, manual, recovery, and event sweeps are
 * serialized in a FIFO queue so user actions and retries are never silently dropped behind a background sweep.
 * @param {{ manual?: boolean, anilistId?: number, episode?: number, preferredGroup?: string, statuses?: string[] | null, askedMedia?: any, event?: boolean, eventEpisode?: number | null, everyShow?: boolean, beside?: any, recovery?: boolean, strictGroup?: boolean, sizeOverride?: string | null, wantedEpisodes?: number[] | null }} [opts]
 */
export async function checkNow (opts = {}) {
  const isGenericPoll = !opts.manual && !opts.everyShow && opts.anilistId == null && opts.episode == null && !opts.beside && !opts.askedMedia && !opts.recovery
  if (isGenericPoll && sweepPromise && activeSweepGeneric) return sweepPromise
  const run = async () => {
    activeSweepGeneric = isGenericPoll
    const current = runSweep(opts).finally(() => {
      if (sweepPromise === current) {
        sweepPromise = null
        activeSweepGeneric = false
      }
    })
    sweepPromise = current
    // A job the Usenet app failed, found by this check for a show that is not among today's: its episode is picked again now
    // (one after the other), not on the day the show next airs.
    current.then(async () => {
      const again = jobsFailed.splice(0)
      for (const ep of again) await checkEpisode({ anilistId: ep.anilistId, episode: ep.episode }).catch(() => {})
    }, () => {})
    return current
  }
  const queued = sweepQueue.then(run, run)
  sweepQueue = queued.then(() => {}, () => {})
  return queued
}

async function runSweep ({ manual = false, anilistId, episode, preferredGroup = '', statuses = null, askedMedia = null, event = false, eventEpisode = null, everyShow = false, beside = null, recovery = false, strictGroup = false, sizeOverride = null, wantedEpisodes = null } = {}) {
  const settings = getSeasonalSettings()
  const asked = !!askedMedia
  // `askedMedia` (the app's stored data of the show): one episode of a show the viewer asked for with "Download when available" (whenAvailableCore.js). The click is the
  // consent for that show: it is checked with automatic downloads off and signed out too, from the app's stored data of the show.
  // `recovery` (3-min besideRace or 12-min dead_swarm fallback for an already-started download): also runs when autoGrab is off.
  if (!settings.autoGrab && !manual && !asked && !everyShow && !recovery) {
    debug('skip: autoGrab off')
    return { ok: false, reason: 'disabled' }
  }
  // A TV keeps nothing (R528): no download check starts there, from any button, banner retry or server event (review of 4 Dec).
  if (SUPPORTS.isTV) {
    debug('skip: a TV keeps nothing')
    return { ok: false, reason: 'disabled' }
  }
  if (!Helper.hasList() && !asked && !recovery) {
    debug('skip: not authorized')
    return { ok: false, reason: 'unauthorized' }
  }

  const quiet = inQuietHours(Date.now(), settings.quietHours)
  grabMeta.value = { ...grabMeta.value, quiet }
  if (quiet && !manual && !everyShow && !recovery) {
    debug('skip: quiet hours')
    // Not lost: one episode's check is made when the quiet hours end, with the catch-up of every waited-for episode.
    if (anilistId != null && episode != null) stoppedByQuiet.set(`${anilistId}:${episode}`, { anilistId, episode, statuses, askedMedia })
    atQuietEnd(settings.quietHours)
    grabMeta.value = { ...grabMeta.value, nextPollAt: Date.now() + POLL_INTERVAL_SEC * 1000 }
    return { ok: false, reason: 'quiet_hours' }
  }

  const unattended = !manual && !asked && !everyShow && !beside && !recovery
  if (unattended && isBacklogPaused()) {
    debug('skip: paused due to heavy backlog')
    if (anilistId == null) await settleJobsWhilePaused(settings)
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
      await knowNumbers([...listEntries.map(({ media }) => media), ...(askedMedia ? [askedMedia] : [])], { waitMs: 10_000 })
      /** @type {Record<number, number>} */
      const progressById = {}
      for (const { media, progress } of listEntries) {
        if (media?.id) progressById[media.id] = fileEpisode(progress, media.id)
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
        if (anilistId == null) await settleJobsWhilePaused(settings)
        grabStatus.value = 'idle'
        grabMeta.value = { ...grabMeta.value, running: false, nextPollAt: Date.now() + POLL_INTERVAL_SEC * 1000 }
        return { ok: true, reason: 'backlog_paused', ...stats }
      }
    }

    // A list check (not one episode's own): the Usenet app is asked about every job it still has, whatever day the show airs.
    jobsStillRunning.clear()
    if (anilistId == null) jobsFailed.push(...await settleHandedOverJobs(settings))

    // One missed episode per show per check (the work queue's only mode since the settings cut of 2026-11-10).
    /** @type {{ forceEpisode?: Record<number, number>, todayOnly?: boolean, preferredGroup?: string, statuses?: string[], askedMedia?: Record<number, any>, byHand?: boolean, minEpisode?: (anilistId: number) => number }} */
    const queueOpts = {}
    if (manual) queueOpts.byHand = true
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
    const downloading = await handDownloads()
    queueOpts.taken = (id, ep) => passedOver(id, ep) || byItself.passedOver(id, ep) || !!usenetJobOf(id, ep) || downloading.has(`${id}:${ep}`)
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
    if (decides && everyShow && anilistId == null && isBulkConfirmUiMounted()) {
      const eligible = []
      for (const target of targets) {
        if (await targetWouldSearch(target, { decides, everyShow, event })) eligible.push(target)
      }
      if (eligible.length) {
        const ctx = await gatherDownloadContext().catch(() => ({}))
        const lowSpace = ctx.diskSpace?.free != null && ctx.diskSpace.free < 10 * 1024 * 1024 * 1024
        if (needsBulkConfirm(eligible) || (lowSpace && eligible.length >= 2)) {
          const batch = eligible.slice(0, MAX_ENQUEUES_PER_SWEEP)
          const overflowCount = Math.max(0, eligible.length - batch.length)
          const confirmed = await confirmBulkGrab(batch, {
            overflowCount,
            source: 'manual',
            forcePrompt: lowSpace && !needsBulkConfirm(eligible),
            ...ctx
          })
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
          if (confirmed.sizeOverride != null) sizeOverride = confirmed.sizeOverride
          targets = confirmed
        }
      }
    }

    // Automatic downloads, or this show's, can be switched off while the check runs (it takes minutes): nothing more starts then.
    // What the viewer asked for goes on, and so does replacing a download that had started.
    const isWanted = (/** @type {number} */ id) => {
      const current = getSeasonalSettings()
      return (everyShow || !!current.autoGrab) && current.perShow?.[id]?.enabled !== false
    }
    const canStop = !manual && !asked && !recovery
    for (let i = 0; i < targets.length; i++) {
      if (canStop && !isWanted(targets[i].anilistId)) continue
      // A show given another episode moments ago (its own reported check, or the check before) waits for the next timed check.
      if (decides && !everyShow && byItself.holds(targets[i].anilistId, targets[i].nextEpisode)) { debug(`one per check: ${targets[i].anilistId}:${targets[i].nextEpisode} waits`); continue }
      // This check has done what one check may do: the shows left are not looked at now, and a reported one stays reported.
      if (decides && (stats.searched >= MAX_SEARCHES_PER_SWEEP || stats.enqueued >= MAX_ENQUEUES_PER_SWEEP)) continue
      // Space out show searches on automatic polls so cascades don't back-to-back hammer APIs.
      if (!manual && i > 0) {
        await sleep(SEARCH_GAP_MS)
        if (canStop && !isWanted(targets[i].anilistId)) continue
      }
      const matchedBefore = stats.matched
      const triedBefore = stats.tried || 0
      // "The server has something new" holds for the episode the notice named, not for whichever one the show gets.
      await processTarget(targets[i], settings, { manual, event: event && (eventEpisode == null || Number(targets[i].nextEpisode) === Number(eventEpisode)), beside, strictGroup, sizeOverride, wantedEpisodes, ...(canStop ? { isWanted: () => isWanted(targets[i].anilistId) } : {}) }, stats)
      // A show that is still airing, was given an episode (also one whose download could not start, or that was already here) and has a later aired one is looked at
      // again by the next timed check, so it catches up at one episode per check.
      if (decides) byItself.looked(targets[i].anilistId, { given: (stats.tried || 0) > triedBefore || stats.matched > matchedBefore, episode: targets[i].nextEpisode, more: !!targets[i].airing && fileEpisode(targets[i].latestAired, targets[i].anilistId) > Number(targets[i].nextEpisode) })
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
  startOwnNumbers()
  refreshGrabQueue()
  // A download given up because it moved nothing: its episode is looked at again at once, so the next release starts without
  // waiting for the timer (which only covers shows airing today). Pass `askedMedia` + `recovery: true` so manual grabs and
  // signed-out/non-Watching downloads recover cleanly too.
  startStatusBridge({
    onGaveUp: (ep) => checkEpisode({ anilistId: ep.anilistId, episode: ep.episode, statuses: WAITED_STATUSES, askedMedia: cache.getMedia(ep.anilistId) || null, recovery: true }),
    onSilent: secondBeside,
    settled: numbersSettled
  })
  // A Usenet post that turned out unusable: another copy is looked for at once, as after a job the viewer's Usenet app failed.
  const lookAgain = (ep) => checkEpisode({ anilistId: ep.anilistId, episode: ep.episode, statuses: WAITED_STATUSES, askedMedia: cache.getMedia(ep.anilistId) || null, recovery: true })
  whenUsenetPostFails(lookAgain)
  // Cut off when the app was closed (the main process writes it on the record, ledger.js): looked for again, once the list is there.
  setTimeout(async () => {
    try {
      for (const ev of await SEASONAL.getQueue() || []) if (ev?.status === 'failed' && ev.detail?.cause === 'usenet_interrupted') await lookAgain(ev)
    } catch (e) { debug('looking again for what was cut off failed', e) }
  }, (FIRST_POLL_SEC + 2) * 1000).unref?.()
  // Episodes that could not be got arrive by themselves (owner 2026-11-10, always on): checked here when automatic downloads are on.
  startWaitingForRelease({ check: (ep) => checkEpisode({ anilistId: ep.anilistId, episode: ep.episode, statuses: WAITED_STATUSES, askedMedia: ep.asked ? ep.media : null, event: true }), report: (ep) => reportShow(ep.anilistId, { eventEpisode: ep.episode }), grabQueue })

  SEASONAL.onQueueUpdated((queue) => {
    grabQueue.value = Array.isArray(queue) ? queue : []
  })

  // Trigger a prompt catch-up sweep when returning from offline -> online instead of waiting up to 5 minutes.
  let wasOnline = null
  networkStatus.subscribe((value) => {
    const online = value !== 'offline'
    if (online && wasOnline === false && getSeasonalSettings().autoGrab) {
      setTimeout(() => {
        if (getSeasonalSettings().autoGrab && networkStatus.value !== 'offline') {
          checkNow({ manual: false }).catch((e) => debug('reconnect sweep failed', e))
        }
      }, 3_000)
    }
    wasOnline = online
  })

  // Protect active downloads across PC sleep/wake and trigger wake catch-up.
  COMMON.onPowerSuspend?.(() => {
    bridgePowerSuspend()
  })
  COMMON.onPowerResume?.(() => {
    bridgePowerResume()
    setTimeout(() => {
      catchUpWaiting({ force: true }).catch((e) => debug('wake catch-up failed', e))
      if (getSeasonalSettings().autoGrab && networkStatus.value !== 'offline') {
        checkNow({ manual: false }).catch((e) => debug('wake sweep failed', e))
      }
    }, 5_000)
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
  // Resume any multi-episode bulk download jobs interrupted by app close/crash.
  setTimeout(() => { resumePendingBulkJobs() }, 4_000)
}

/**
 * Optional custom release index (`releaseIndexClient.js`): connects to the viewer-configured `releaseIndexUrl`
 * (empty by default) for served answers and instant events. Turning the Shiro source off disconnects it,
 * stops its background timers, and sends nothing.
 */
function connectReleaseIndexEventStream () {
  let watchModule = null
  appSettings.subscribe((s) => {
    const connected = followShiroSource({ enabled: shiroSourceEnabled(s), url: s?.releaseIndexUrl ?? RELEASE_INDEX_DEFAULT_URL, wake: wakeForReleaseIndexEvent, removed: stopRemovedRelease })
    if (connected) {
      // A release its site removed while the app was closed: asked about at start and once a day (removedReleaseWatch.js).
      import('./removedReleaseWatch.js').then((mod) => {
        watchModule = mod
        if (releaseIndexClient()) mod.startRemovedReleaseChecks(() => releaseIndexClient())
      }).catch(() => {})
    } else {
      watchModule?.stopRemovedReleaseChecks?.()
    }
  })
  // The viewer said where downloads go: the episodes that waited for that answer are looked at again at once (downloadFolder.js).
  import('@/modules/downloadFolder.js').then(({ onFolderAnswer }) => onFolderAnswer(() => { checkNow().catch(() => {}) })).catch(() => {})
}

/** The server says a release was removed from its site: a download of it stops (removedReleaseWatch.js). @param {{ btih: string, site: string, restored: boolean }} removed */
async function stopRemovedRelease (removed) {
  const { onRemovedRelease } = await import('./removedReleaseWatch.js')
  return onRemovedRelease(removed)
}

/** The lists a waited-for episode's show may be on (Completed and Dropped never are: waitingEpisodes.js). */
const WAITED_STATUSES = CHECKED_STATUSES
/** Every list: where a hand-asked episode's show is looked for when the app holds no data of it. */
const ALL_STATUSES = [...CHECKED_STATUSES, 'COMPLETED', 'DROPPED']

/**
 * Home's "Download missing episodes": every show on the viewer's lists that has an aired episode they have not watched, whatever
 * day it aired, one episode per show per press (the automatic check's own measure, with its limits per check). The press is the
 * viewer asking: it runs with automatic downloads off and in quiet hours. It is not a hand pick of a release: an episode that is
 * already downloading, or that the viewer removed, is left as it is, and the trust rules are the automatic ones.
 * Before 2026-11-12 the button looked only at shows airing today and its result was dropped (half-built audit HB06).
 * @returns {Promise<{ ok: boolean, reason?: string, error?: string, matched?: number, skipped?: number, searched?: number, enqueued?: number }>}
 */
export async function checkMissingNow () {
  return checkNow({ manual: false, everyShow: true })
}
/** How many downloads one check may start (Home says "press again for more" at it). */
export const DOWNLOADS_PER_CHECK = MAX_ENQUEUES_PER_SWEEP

/**
 * Look at one episode now (serialized via `checkNow` FIFO queue so concurrent requests never drop).
 * @param {{ anilistId: number, episode: number, statuses?: string[] | null, askedMedia?: any, event?: boolean, beside?: any, recovery?: boolean }} o
 *   `beside`: the silent download a second one is asked for beside (`secondBeside`)
 */
async function checkEpisode ({ anilistId, episode, statuses = null, askedMedia = null, event = false, beside = null, recovery = false }) {
  return checkNow({ manual: false, anilistId, episode, statuses, askedMedia, event, beside, recovery })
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
  await checkNow({ manual: false, anilistId: Number(anilistId), event: eventEpisode != null, eventEpisode })
  return 'checked'
}

/**
 * An entry of the server's change file: a new release of an episode, or (`kind: 'answer-changed'`) an episode the server could not
 * deliver that it now delivers.
 * @param {{ anilistId: number, episode: number, kind?: string }} lead `episode`: as the server numbers it
 */
async function wakeForReleaseIndexEvent ({ anilistId, episode: served }) {
  // The event says the server has something new for this episode: what was read before it is dropped, so the check reads again.
  releaseIndexClient()?.forget({ anilistId, nextEpisode: fileEpisode(served, anilistId) })
  const s = getSeasonalSettings()
  const entry = Helper.hasList() ? (await getSeasonalListEntries()).find((e) => Number(e.media?.id) === anilistId) : null
  // Also a show that is on no list but was asked for. Not every show the server has news of: those are hundreds of lookups at a start.
  if (entry || hasRecords(anilistId)) await knowNumbers([entry?.media || cache.getMedia(anilistId) || { id: anilistId }], { waitMs: 10_000 })
  const episode = fileEpisode(served, anilistId)
  if (entry && s.autoGrab) {
    // The notice names an episode; which one the show gets is the check's to decide (its next one in order): the show is reported.
    // Only a show that is still airing is reported (owner 2026-11-13: "only airing shows that are not yet watched"). A finished
    // show's episode goes on to the waited-for rules below: taken only when the viewer opened its downloads window and found
    // nothing, or asked for the show.
    if (fileEpisode(entry.progress || 0, anilistId) < episode && airingWindowState(entry.media) !== 'closed') {
      await reportShow(anilistId, { eventEpisode: episode })
      return
    }
    // The last episode of a show that turned finished lately is still taken by itself (owner 2026-11-14, R439), named, so the
    // check admits it although the show is no longer airing.
    if (fileEpisode(entry.progress || 0, anilistId) < episode && lastEpisodeOfJustFinished(entry.media, episode)) {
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
 * episode a signed-out request is answered "unauthorized", as before. Signed in it is the same for a show on any list (Planning,
 * Completed) or with its automatic downloads switched off: those settings are for the checks the app makes by itself.
 *
 * @param {{ anilistId: number, episode?: number, preferredGroup?: string, media?: any }} opts
 */
export async function grabShow ({ anilistId, episode, preferredGroup = '', media = null, strictGroup = false, sizeOverride = null, wantedEpisodes = null } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const resolvedMedia = media?.id ? media : cache.getMedia(anilistId)
  const askedMedia = episode != null && Number(resolvedMedia?.id) === Number(anilistId) ? resolvedMedia : null
  const res = withManualPicker(await checkNow({
    manual: true,
    anilistId,
    episode: episode != null ? episode : undefined,
    preferredGroup,
    strictGroup,
    sizeOverride,
    wantedEpisodes,
    askedMedia,
    // The app holds no data of the show: it is looked for on every list.
    statuses: askedMedia ? null : ALL_STATUSES
  }), anilistId, episode)
  // Nothing was even looked at (the show is on no list and the app holds no data of it): never answered as a download.
  if (episode != null && res?.ok && !res.picker && !res.cancelled && !(res.enqueued > 0 || res.matched > 0)) {
    return { ...res, reason: 'no_match', picker: { anilistId, episode, reason: 'no_match' } }
  }
  return res
}

/**
 * Grab missing aired episodes from progress+1 … latestAired (or an explicit episode list).
 *
 * A deliberate, user-initiated download rather than a sweep: each episode goes through `grabShow` as a hand grab.
 * The group is strictly locked to whatever the first episode settles on.
 *
 * @param {{ anilistId: number, progress?: number, latestAired?: number, max?: number, episodes?: number[], media?: any, sizeOverride?: string | null, signal?: AbortSignal | null, onProgress?: ((p: { done: number, total: number, episode: number, enqueued: number, group: string }) => void) | null }} opts
 */
export async function grabMissing ({ anilistId, progress = 0, latestAired = 0, max = 8, episodes = null, media = null, sizeOverride = null, signal = null, onProgress = null } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const eps = Array.isArray(episodes) && episodes.length
    ? episodes.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
    : missingEpisodeList(progress, latestAired, max).map((count) => fileEpisode(count, anilistId))
  if (!eps.length) return { ok: false, reason: 'no_aired_episodes', episodes: [], results: [], enqueued: 0, group: '' }
  let lockedGroup = ''
  const results = []
  let enqueued = 0
  let cancelled = false
  for (let index = 0; index < eps.length; index++) {
    if (signal?.aborted) break
    const episode = eps[index]
    const remaining = eps.slice(index)
    const res = await grabShow({
      anilistId,
      episode,
      preferredGroup: lockedGroup,
      strictGroup: !!lockedGroup,
      sizeOverride,
      wantedEpisodes: remaining.length > 1 ? remaining : null,
      media
    })
    results.push(res)
    // The viewer closed a question about the download: their answer for the whole run.
    if (res?.cancelled) { cancelled = true; break }
    if (!lockedGroup && res?.group) lockedGroup = String(res.group)
    if (res?.ok && (res.enqueued > 0 || res.matched > 0)) enqueued++
    onProgress?.({ done: index + 1, total: eps.length, episode, enqueued, group: lockedGroup })
    const covered = Number(res?.episodesCovered) || 0
    const maxRemaining = remaining.length ? Math.max(...remaining) : 0
    if (res?.ok && res.enqueued > 0 && res.batch === true && remaining[0] <= 1 && covered >= maxRemaining) {
      enqueued = eps.length
      break
    }
  }
  const picker = results.find((r) => r?.picker)?.picker
  return { ok: enqueued > 0, cancelled: cancelled || !!signal?.aborted, episodes: eps, results, enqueued, group: lockedGroup, ...(picker ? { picker } : {}) }
}

/**
 * Download the best release for the entire anime (episodes 1..totalEpisodes or explicit `episodes`) while staying
 * strictly within a single release group (never jumping across groups).
 * Episode 1 settles on the best group on merit (or takes a full-series batch covering all requested episodes);
 * every subsequent episode is locked to that exact group via `preferredGroup` + `strictGroup: true`.
 *
 * @param {{ anilistId: number, totalEpisodes?: number, episodes?: number[], media?: any, preferredGroup?: string, max?: number, sizeOverride?: string | null, signal?: AbortSignal | null, onProgress?: ((p: { done: number, total: number, episode: number, enqueued: number, group: string }) => void) | null }} opts
 */
export async function grabEntireAnime ({ anilistId, totalEpisodes = 0, episodes = null, media = null, preferredGroup = '', max = 100, sizeOverride = null, signal = null, onProgress = null } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const eps = Array.isArray(episodes) && episodes.length
    ? episodes.map(Number).filter((n) => Number.isFinite(n) && n >= 0)
    : entireAnimeEpisodeList(totalEpisodes, max).map((count) => fileEpisode(count, anilistId))
  if (!eps.length) return { ok: false, reason: 'no_aired_episodes' }
  let lockedGroup = String(preferredGroup || '').trim()
  const results = []
  let enqueued = 0
  let cancelled = false
  for (let index = 0; index < eps.length; index++) {
    if (signal?.aborted) break
    const episode = eps[index]
    const remaining = eps.slice(index)
    const res = await grabShow({
      anilistId,
      episode,
      preferredGroup: lockedGroup,
      strictGroup: !!lockedGroup,
      sizeOverride,
      wantedEpisodes: remaining.length > 1 ? remaining : null,
      media
    })
    results.push(res)
    // The viewer closed a question about the download: their answer for the whole run.
    if (res?.cancelled) { cancelled = true; break }
    if (!lockedGroup && res?.group) lockedGroup = String(res.group)
    if (res?.ok && (res.enqueued > 0 || res.matched > 0)) enqueued++
    onProgress?.({ done: index + 1, total: eps.length, episode, enqueued, group: lockedGroup })
    // If episode 1 (or an earlier grab) already queued a full-series batch covering every remaining episode, stop cleanly.
    const covered = Number(res?.episodesCovered) || 0
    const maxRemaining = remaining.length ? Math.max(...remaining) : 0
    if (res?.ok && res.enqueued > 0 && res.batch === true && remaining[0] <= 1 && covered >= maxRemaining) {
      enqueued = eps.length
      break
    }
  }
  const picker = results.find((r) => r?.picker)?.picker
  return { ok: enqueued > 0, cancelled: cancelled || !!signal?.aborted, episodes: eps, results, enqueued, group: lockedGroup, ...(picker ? { picker } : {}) }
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
  // Its record stays while the built-in Usenet downloader is at it.
  if (usenetJobOf(anilistId, episode)) return { ok: true, matched: 1, enqueued: 1 }
  const rowNow = () => (grabQueue.value || []).find((row) => Number(row?.anilistId) === Number(anilistId) && Number(row?.episode) === Number(episode))
  const before = rowNow()
  await SEASONAL.undeclineGrab({ anilistId, episode })
  await dismissGrab({ anilistId, episode })
  const res = await grabShow({ anilistId, episode, media })
  // Still without a download: it stays among the failed ones, and has been since its first try. Counted from now, it was gone from there for a day.
  const row = rowNow()
  if (before && (row ? ['skipped', 'failed'].includes(row.status) : !(res?.ok && (res.enqueued > 0 || res.matched > 0)))) {
    await SEASONAL.upsertGrab({ ...(row ? { anilistId, episode, reason: row.reason } : before), firstAttemptAt: before.firstAttemptAt })
    await refreshGrabQueue()
  }
  return res
}
