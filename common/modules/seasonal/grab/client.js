import { writable } from 'simple-store-svelte'
import { SEASONAL } from '@/modules/bridge.js'
import { getSeasonalSettings, seasonalSettings } from '../settings.js'
import { buildGrabWorkQueue, pickAcceptableRelease, inQuietHours, parseReleaseTitle, acceptCandidate, releaseMatchesTargetTitles } from './index.js'
import { enqueueCandidate, isAlreadyLocal } from './enqueue.js'
import { startStatusBridge } from './statusBridge.js'
import { ensureRelations, mapEpisode } from './relations.js'
import { ensureTitleOverrides, overrideTitlesFor } from './titleOverrides.js'
import { getSeasonalListEntries } from '../listTargets.js'
import Helper from '@/modules/providers/helper.js'
import { tryPriorEpisodeProbe } from './priorProbe.js'
import { buildSearchQueries } from './searchQueries.js'
import Debug from 'debug'

const debug = Debug('ui:seasonal:grab')

const MAX_SEARCHES_PER_SWEEP = 20
const SEARCH_GAP_MS = 450

export { buildSearchQueries }
const MAX_ENQUEUES_PER_SWEEP = 8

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
let unsubSettings = null
let unsubQueue = null
let started = false
/** @type {null | any[]} */
let activeDebugTargets = null

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function syncSettingsToMain (settings = getSeasonalSettings()) {
  try {
    SEASONAL.settingsUpdated(settings)
  } catch (e) {
    debug('settings sync failed', e)
  }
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
 * @param {import('./types.js').NyaaItem[]} a
 * @param {import('./types.js').NyaaItem[]} b
 */
function mergeItems (a, b) {
  const map = new Map()
  for (const it of [...a, ...b]) {
    const key = it.infoHash || it.guid || it.link || it.title
    if (!map.has(key)) map.set(key, it)
  }
  return [...map.values()]
}

/**
 * @param {import('./types.js').GrabEvent[]} skips
 */
function tallySkips (skips = []) {
  /** @type {Record<string, number>} */
  const reasons = {}
  /** @type {Array<{ reason: string, title?: string, group?: string, hash?: string }>} */
  const all = []
  for (const s of skips) {
    const r = s.reason || 'unknown'
    reasons[r] = (reasons[r] || 0) + 1
    all.push({ reason: r, title: s.title, group: s.group, hash: s.hash })
  }
  const dominant = Object.entries(reasons).sort((a, b) => b[1] - a[1])[0]?.[0] || null
  return { reasons, samples: all.slice(0, 6), all, dominant }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} settings
 * @param {{ manual?: boolean, debug?: boolean }} opts
 * @param {{ matched: number, skipped: number, searched: number, enqueued: number }} stats
 */
async function processTarget (target, settings, opts, stats) {
  if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
  if (stats.enqueued >= MAX_ENQUEUES_PER_SWEEP) return

  grabSearching.value = { anilistId: target.anilistId, episode: target.nextEpisode }
  try {
    await processTargetBody(target, settings, opts, stats)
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
 * @param {{ manual?: boolean, debug?: boolean }} opts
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

  // Merge per-show / global override titles into search set
  const extra = await overrideTitlesFor(target.anilistId)
  if (extra.length) {
    target = {
      ...target,
      titles: [...new Set([...target.titles, ...extra])],
      searchQueries: [...new Set([...(target.searchQueries || []), ...extra])]
    }
  }

  // Relations: if continuous numbering maps our nextEpisode elsewhere, still search local ep
  await mapEpisode(target.anilistId, target.nextEpisode)

  /**
   * @param {import('./types.js').GrabTarget} t
   * @param {string} [phase]
   */
  async function runSearchPass (t, phase = 'primary') {
    const querySpecs = buildSearchQueries(t, settings)
    /** @type {import('./types.js').NyaaItem[]} */
    let items = []
    for (const spec of querySpecs) {
      const q = typeof spec === 'string' ? spec : spec.q
      if (stats.searched >= MAX_SEARCHES_PER_SWEEP) break
      stats.searched++
      const res = await SEASONAL.searchNyaa(q, { trustedOnly: false })
      if (dbg) {
        dbg.queries.push({
          q,
          ok: !!res?.ok,
          count: res?.items?.length || 0,
          error: res?.ok ? undefined : (res?.error || 'search_failed'),
          phase,
          role: typeof spec === 'string' ? undefined : spec.role,
          label: typeof spec === 'string' ? undefined : spec.label,
          episode: typeof spec === 'string' ? undefined : spec.episode,
          groupHint: typeof spec === 'string' ? undefined : spec.groupHint
        })
      }
      if (res?.ok && res.items?.length) items = mergeItems(items, res.items)
      await sleep(SEARCH_GAP_MS)
    }

    if (dbg && phase === 'primary') {
      dbg.itemCount = items.length
      dbg.sampleTitles = items.slice(0, 8).map((it) => it.title)
      dbg.allTitles = items.map((it) => it.title).filter(Boolean)
      dbg.preferredGroups = (settings.groups || []).slice()
      dbg.targetEpisode = t.nextEpisode
      dbg.absoluteEpisode = t.absoluteEpisode
      dbg.episodeNumbering = t.episodeNumbering || null
    } else if (dbg) {
      dbg.probeItemCount = items.length
      dbg.probeSampleTitles = items.slice(0, 6).map((it) => it.title)
    }

    if (!items.length) {
      return { ok: false, reason: 'no_result', items, result: null, skips: [] }
    }

    const seenSet = new Set()
    for (const it of items) {
      if (!it.infoHash) continue
      const f = await SEASONAL.ledgerFlags({ infoHash: it.infoHash })
      if (f?.seenHash) seenSet.add(it.infoHash)
    }

    const result = await pickAcceptableRelease(items, t, settings, {
      isSeenHash: (h) => (opts.manual ? false : seenSet.has(h)),
      isClaimed: () => (opts.manual ? false : !!flags?.claimedEpisode)
    })

    if (dbg && result?.pick) dbg.pick = result.pick

    if (!result.ok || !result.item) {
      const lastSkip = result.skips?.[result.skips.length - 1]
      const { dominant } = tallySkips(result.skips)
      const reason = dominant || result.reason || lastSkip?.reason || 'no_match'
      return { ok: false, reason, items, result, skips: result.skips || [] }
    }
    return { ok: true, reason: null, items, result, skips: result.skips || [] }
  }

  let pass = await runSearchPass(target, 'primary')
  let activeTarget = target

  const missReasons = new Set(['no_result', 'no_match', 'wrong_episode', 'parse_failed'])
  if (!pass.ok && missReasons.has(pass.reason) && target.nextEpisode > 1 && stats.searched < MAX_SEARCHES_PER_SWEEP) {
    const probe = await tryPriorEpisodeProbe(target, settings, {
      searchNyaa: async (q) => {
        if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return { ok: false, items: [], error: 'budget' }
        stats.searched++
        return SEASONAL.searchNyaa(q, { trustedOnly: false })
      },
      sleep,
      searchGapMs: SEARCH_GAP_MS
    })
    if (dbg) {
      dbg.probe = {
        ok: !!probe.ok,
        reason: probe.reason,
        queries: probe.probeQueries || [],
        inferred: probe.inferred || null
      }
    }
    if (probe.ok && probe.target) {
      activeTarget = probe.target
      pass = await runSearchPass(activeTarget, 'probe-retry')
      if (dbg && pass.ok) dbg.probeRecovered = true
    }
  }

  if (!pass.ok || !pass.result?.item) {
    stats.skipped++
    const lastSkip = pass.skips?.[pass.skips.length - 1]
    const { reasons, samples, all, dominant } = tallySkips(pass.skips)
    const reason = dominant || pass.reason || lastSkip?.reason || 'no_match'
    await SEASONAL.upsertGrab({
      anilistId: target.anilistId,
      episode: target.nextEpisode,
      status: 'skipped',
      reason,
      title: lastSkip?.title,
      group: lastSkip?.group,
      displayTitle: target.displayTitle,
      cover: target.cover,
      updatedAt: Date.now()
    })
    if (dbg) {
      dbg.outcome = reason === 'no_result' ? 'no_result' : 'filtered'
      dbg.reason = reason === 'no_result' ? 'Nyaa returned 0 items for all queries' : reason
      if (Object.keys(reasons).length) {
        dbg.skipReasons = reasons
        dbg.skipSamples = samples
        dbg.skips = all
      }
      activeDebugTargets?.push(dbg)
    }
    return
  }

  const result = pass.result
  stats.matched++
  await SEASONAL.upsertGrab(result.event)
  if (dbg) {
    if (result.pick) dbg.pick = result.pick
    const skipInfo = tallySkips(result.skips || pass.skips || [])
    if (Object.keys(skipInfo.reasons).length) {
      dbg.skipReasons = skipInfo.reasons
      dbg.skipSamples = skipInfo.samples
      dbg.skips = skipInfo.all
    }
    dbg.matches = [{
      title: result.item?.title,
      group: result.event?.group,
      hash: result.item?.infoHash,
      link: result.item?.link,
      parsedEpisode: result.pick?.winner?.parsedEpisode,
      matchedEpisode: result.pick?.winner?.matchedEpisode,
      resolution: result.pick?.winner?.resolution,
      preferredSlot: result.pick?.winner?.preferredSlot
    }]
  }
  const enq = await enqueueCandidate({ item: result.item, target: activeTarget, event: result.event })
  if (enq.ok) stats.enqueued++
  if (dbg) {
    dbg.outcome = enq.ok ? (enq.alreadyLocal ? 'already_local' : 'enqueued') : 'enqueue_failed'
    dbg.reason = enq.ok
      ? result.event?.title
      : (enq.detail?.message || enq.reason || 'enqueue_failed')
    dbg.pickedTitle = result.item?.title
    dbg.pickedHash = result.item?.infoHash
    dbg.pickedGroup = result.event?.group
    dbg.enqueue = enq.ok
      ? { ok: true, alreadyLocal: !!enq.alreadyLocal }
      : { ok: false, reason: enq.reason, ...(enq.detail || {}) }
    activeDebugTargets?.push(dbg)
  }
}

async function skimGlobalRss (targets, settings, stats) {
  if (stats.enqueued >= MAX_ENQUEUES_PER_SWEEP) return
  if (stats.searched >= MAX_SEARCHES_PER_SWEEP) return
  stats.searched++
  const res = await SEASONAL.fetchNyaaRss({ trustedOnly: false })
  if (!res?.ok || !res.items?.length) return

  const byId = new Map(targets.map((t) => [t.anilistId, t]))
  for (const item of res.items) {
    if (stats.enqueued >= MAX_ENQUEUES_PER_SWEEP) break
    let parsed
    try {
      parsed = await parseReleaseTitle(item.title)
    } catch {
      continue
    }
    const ep = Number(parsed.episodeNumber)
    if (!Number.isFinite(ep)) continue

    for (const target of targets) {
      if (ep !== Number(target.nextEpisode)) continue
      if (!releaseMatchesTargetTitles(parsed.animeTitle || item.title, target.titles)) continue

      const flags = await SEASONAL.ledgerFlags({
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        infoHash: item.infoHash
      })
      if (flags?.claimedEpisode || flags?.seenHash) continue
      if (['queued', 'downloading', 'ready'].includes(flags?.grabStatus)) continue

      const verdict = acceptCandidate(item, parsed, target, settings, {
        seenHash: !!flags?.seenHash,
        claimedEpisode: !!flags?.claimedEpisode
      })
      if (!verdict.ok) continue

      const event = {
        anilistId: target.anilistId,
        episode: target.nextEpisode,
        status: /** @type {const} */ ('matched'),
        group: parsed.releaseGroup,
        hash: item.infoHash,
        title: item.title,
        link: item.link,
        displayTitle: target.displayTitle,
        cover: target.cover,
        updatedAt: Date.now()
      }
      await SEASONAL.upsertGrab(event)
      const enq = await enqueueCandidate({ item, target, event })
      if (enq.ok) {
        stats.matched++
        stats.enqueued++
        byId.delete(target.anilistId)
      }
      break
    }
  }
}

/**
 * One work-queue sweep: search → match → enqueue.
 * @param {{ manual?: boolean, anilistId?: number, episode?: number, skimRss?: boolean, debug?: boolean }} [opts]
 */
export async function checkNow (opts = {}) {
  if (sweepPromise) return sweepPromise
  sweepPromise = runSweep(opts).finally(() => { sweepPromise = null })
  return sweepPromise
}

async function runSweep ({ manual = false, anilistId, episode, skimRss = true, debug: debugMode = false } = {}) {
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

  /** @type {{ matched: number, skipped: number, searched: number, enqueued: number }} */
  const stats = { matched: 0, skipped: 0, searched: 0, enqueued: 0 }

  try {
    await Promise.all([ensureRelations(), ensureTitleOverrides()])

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

    /** @type {{ forceEpisode?: Record<number, number>, backfillMax?: number }} */
    const queueOpts = {
      backfillMax: Math.max(1, Number(settings.backfillMax) || 1)
    }
    if (anilistId != null && episode != null) {
      queueOpts.forceEpisode = { [anilistId]: episode }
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

    for (const target of targets) {
      await processTarget(target, settings, { manual, debug: debugMode }, stats)
    }

    if (skimRss && settings.skimRss !== false && !anilistId) {
      await skimGlobalRss(targets, settings, stats)
    }

    await refreshGrabQueue()
    grabStatus.value = 'idle'
    grabMeta.value = {
      ...grabMeta.value,
      running: false,
      nextPollAt: Date.now() + (settings.pollIntervalSec || 300) * 1000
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
  const sec = Math.max(60, Number(settings.pollIntervalSec) || 300)
  grabMeta.value = { ...grabMeta.value, nextPollAt: Date.now() + sec * 1000 }
  pollTimer = setTimeout(() => {
    checkNow({ manual: false }).finally(() => scheduleNextPoll())
  }, sec * 1000)
}

export function startGrabClient () {
  if (started) return
  started = true
  syncSettingsToMain()
  refreshGrabQueue()
  startStatusBridge()

  unsubQueue = SEASONAL.onQueueUpdated((queue) => {
    grabQueue.value = Array.isArray(queue) ? queue : []
  })

  unsubSettings = seasonalSettings.subscribe((s) => {
    syncSettingsToMain(s)
    if (s.autoGrab && s.enabled) scheduleNextPoll()
    else {
      clearPollTimer()
      grabMeta.value = { ...grabMeta.value, nextPollAt: null, running: false }
    }
  })
}

export function stopGrabClient () {
  clearPollTimer()
  unsubSettings?.()
  unsubQueue?.()
  unsubSettings = null
  unsubQueue = null
  started = false
}

/**
 * Manual grab for one show (bypasses quiet hours).
 * @param {{ anilistId: number, episode?: number }} opts
 */
export async function grabShow ({ anilistId, episode, debug = false } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  return checkNow({
    manual: true,
    anilistId,
    episode: episode != null ? episode : undefined,
    skimRss: false,
    debug
  })
}

/**
 * Grab every missing aired episode from progress+1 … latestAired (capped).
 * @param {{ anilistId: number, progress: number, latestAired: number, max?: number, debug?: boolean }} opts
 */
export async function grabMissing ({ anilistId, progress = 0, latestAired = 0, max = 8, debug = false } = {}) {
  if (anilistId == null) return { ok: false, reason: 'bad_args' }
  const start = Math.max(1, Number(progress) + 1)
  const end = Math.max(start, Number(latestAired) || start)
  const eps = []
  for (let ep = start; ep <= end && eps.length < max; ep++) eps.push(ep)
  /** @type {any[]} */
  const results = []
  for (let i = 0; i < eps.length; i++) {
    results.push(await grabShow({ anilistId, episode: eps[i], debug: debug && i === 0 }))
  }
  const enqueued = results.filter((r) => r?.ok && (r.enqueued > 0 || r.matched > 0)).length
  return { ok: true, episodes: eps, results, enqueued, debug: results[0]?.debug }
}

/**
 * Grab the latest aired episode for a show.
 * @param {{ anilistId: number, latestAired: number, debug?: boolean }} opts
 */
export async function grabLatest ({ anilistId, latestAired, debug = false } = {}) {
  if (anilistId == null || !latestAired) return { ok: false, reason: 'bad_args' }
  return grabShow({ anilistId, episode: latestAired, debug })
}

/**
 * All ledger events for one AniList id (newest first).
 * @param {number} anilistId
 */
export function grabEventsForShow (anilistId) {
  return (grabQueue.value || [])
    .filter((ev) => ev?.anilistId === anilistId)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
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
 * Retry a skipped / failed target.
 * @param {{ anilistId: number, episode: number }} opts
 */
export async function retryGrab ({ anilistId, episode } = {}) {
  await dismissGrab({ anilistId, episode })
  return grabShow({ anilistId, episode })
}
