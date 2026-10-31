/**
 * Multi-host cascade: Wave A (ID-addressed) → C (trackers) → E (extended) → rank once.
 * The modal fans every host out in parallel; AutoGrab walks the waves and stops at the
 * first acceptable release. Wave E (TsukiHime) is opt-in in the modal and a last resort
 * for AutoGrab.
 */
import { SEASONAL } from '@/modules/bridge.js'
import { settings as appSettings } from '@/modules/settings.js'
import { fetchSeadexTorrents } from '@/modules/anime/seadex.js'
import { explicitEpisodeFromTitle, isReleaseExtraTitle } from '@/modules/anime/anitomyParse.js'
import { releaseLanguageLabel, detectReleaseLanguage, sourceBucketLanguageLabel, statedReleaseLanguage } from '@/modules/anime/releaseLanguage.js'
import { classifyNsfwMode, hostsFor, hostsInWave } from './nsfwHosts.js'
import { buildSearchQueries } from './searchQueries.js'
import { pickAcceptableRelease, hasAcceptableRelease } from './pick.js'
import { mayBeTrusted } from './listedTrust.js'
import { groupLadder } from './filters.js'
import { allowedSearchEpisodes, preferredSearchEpisode } from './episodeMapping.js'
import { collectDeadTorrentHashes } from './hashRematch.js'
import { fansubGroupsForShow, isFansubGroup } from './fansubTier.js'
import { buildLanguageFallbackQueries } from './baselineOrSearch.js'
import { parentSearchStems } from './titleNormalize.js'
import { torrentSizeFromSeadexFiles } from './curatedSize.js'
import { usenetDownloadReady } from './usenetReady.js'
import { hashIndexers, indexerApiKey, indexerHashRows, INDEXER_DAILY_LIMIT } from './usenetIndexers.js'
import { mergeByHash, mergeSeeders } from './mergeByHash.js'
import { animetoshoTorznabRequest } from './nyaaCache.js'
import { releaseIndexSearchRows } from './releaseIndexSearch.js'
import { NYAA_UNAVAILABLE_REASON } from './nyaaRetry.js'
import Debug from 'debug'

export { mergeByHash, mergeSeeders }

const debug = Debug('ui:seasonal:cascade')

/** Unpaced interactive search cap; background AutoGrab uses two paced workers. */
const NYAA_BREADTH_CONCURRENCY = 8

/**
 * Don't start a seeder-sorted escalation with less than this left on the host clock.
 * Measured, the HTML listing takes 4.6–7.2s where the same query over RSS takes under a
 * second — it is a rendered page, not a feed.
 */
const NYAA_TOP_MIN_BUDGET_MS = 5000

/**
 * How long phase 1 may wait for the fast hosts before reporting what it has.
 *
 * They normally answer in 50–450ms, so this never fires on a healthy search. It exists
 * for the case where one of them hangs: KINO had SeaDex at 16ms and AnimeTosho at 302ms
 * while Torrentio ran to its full 5s budget, and phase 1 reported at 5094ms — five
 * seconds of empty screen with 75 usable rows already in memory. A straggler is not
 * dropped; it keeps running and its rows land with phase 2.
 */
const PHASE_ONE_MAX_MS = 1200

/**
 * Run `fn` over `list` with at most `limit` in flight. Order of completion does not
 * matter here — every result is merged into the same pool.
 * @template T
 * @param {T[]} list
 * @param {number} limit
 * @param {(item: T) => Promise<any>} fn
 * @param {number} [gapMs] Minimum interval between request starts across the pool.
 * @param {PacingClock} [pacing] The clock the gap is kept on (the wall clock unless a strict
 *   benchmark cascade was handed another, `cascadeSearch` `opts.pacing`).
 */
export async function runPooled (list, limit, fn, gapMs = 0, pacing = WALL_PACING) {
  let cursor = 0
  let lastStart = 0
  let startQueue = Promise.resolve()
  const paceStart = () => {
    const slot = startQueue.then(async () => {
      // Pace request starts, not response completions. Two slow responses may
      // overlap without turning the configured gap into a burst of requests.
      while (pacing.now() < lastStart + gapMs) await pacing.sleep(lastStart + gapMs - pacing.now())
      lastStart = pacing.now()
    })
    startQueue = slot
    return slot
  }
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const item = list[cursor++]
      if (gapMs > 0) await paceStart()
      await fn(item)
    }
  })
  await Promise.all(workers)
}

/**
 * Base budget for hosts that issue a *single* request.
 *
 * Deliberately short, and not a latency target: SeaDex and Torrentio normally answer fast,
 * so five seconds bounds a dead host. AnimeTosho has a separate 15-second floor below: its
 * public feed can take longer under load even though it is one logical host operation.
 */
export const DEFAULT_HOST_TIMEOUT_MS = 5000

/** AnimeTosho's public feed gets the same bounded headroom as the Nyaa ladder. */
export const ANIMETOSHO_HOST_TIMEOUT_MS = 15000

/**
 * Budget for hosts that run a query *ladder* rather than a single request.
 *
 * The two shapes are not comparable and one number cannot serve both. SeaDex, AnimeTosho
 * and Torrentio each answer in 50–450ms, so 5s is already ten times more than they need —
 * for them the timeout only exists to bound a hang, and raising it would just make a dead
 * host hang longer. Nyaa issues 4–8 requests per search, and measured across 12 shows
 * (twice) the whole ladder runs 2.5–4s for two thirds of them and 6–10s for the rest,
 * driven by how many title phrases the OR query carries.
 *
 * At 5s that meant the hardest shows — the ones with the most spellings to try, which is
 * to say the ones that need the search most — were cut off mid-ladder every time. This
 * covers the measured p90 with headroom. It is not a licence to be slow: the median
 * search still finishes in well under half of it, and anything that does overrun now
 * keeps its partial rows instead of returning empty.
 *
 * Raised to 15s once the saturation escalation landed: a query that hits the 75-row cap
 * is re-read over the HTML listing, which is 5–10× slower than the feed, so a show with
 * two saturated specs needs ~7s of escalation on top of a ~2.5s ladder. At 10s those
 * searches were cutting the escalation off exactly when it had the most to add.
 */
export const LADDER_HOST_TIMEOUT_MS = 15000

/** Hosts whose "one fetch" is really a serial ladder of queries. */
const LADDER_HOSTS = new Set(['nyaa', 'sukebei'])

/**
 * Per-host circuit breaker.
 *
 * A host that is down still costs its full budget on every search, and because the modal
 * waits for all of them that cost is the floor for the whole search. Measured across 11
 * shows while Torrentio was degraded: the Nyaa ladder finished in 1.5–3.5s and every
 * single search still took ~5050ms, because Torrentio sat on its 5s budget every time.
 *
 * So after a few consecutive timeouts a host is skipped rather than waited on, and
 * re-tested once the cooldown lapses. Skipping is reported in `debug.hostsSkipped` so the
 * UI can say the source was left out rather than silently returning less.
 */
const HOST_BREAKER = new Map()
const HOST_BREAKER_THRESHOLD = 3
const HOST_BREAKER_COOLDOWN_MS = 3 * 60 * 1000

/** @param {string} host */
function hostIsTripped (host) {
  const s = HOST_BREAKER.get(host)
  if (!s || s.failures < HOST_BREAKER_THRESHOLD) return false
  if (Date.now() - s.trippedAt >= HOST_BREAKER_COOLDOWN_MS) {
    // Cooldown lapsed — let one search through to find out if it recovered.
    s.failures = 0
    return false
  }
  return true
}

/** @param {string} host @param {boolean} timedOut */
function noteHostResult (host, timedOut) {
  const s = HOST_BREAKER.get(host) || { failures: 0, trippedAt: 0 }
  if (!timedOut) {
    if (s.failures) debug(`${host} responded again — breaker reset`)
    s.failures = 0
  } else {
    s.failures++
    if (s.failures === HOST_BREAKER_THRESHOLD) {
      s.trippedAt = Date.now()
      console.warn(`[cascade] ${host} timed out ${s.failures}× — skipping it for ${HOST_BREAKER_COOLDOWN_MS / 60000}min`)
    }
  }
  HOST_BREAKER.set(host, s)
}

/** Test seam — a breaker that survives between tests makes them order-dependent. */
export function resetHostBreakers () { HOST_BREAKER.clear() }

/** Test seam: is this host currently being skipped? */
export function hostIsTrippedForTest (host) { return hostIsTripped(host) }

/**
 * @param {import('./nsfwHosts.js').HostId | string} host
 * @param {number} baseTimeoutMs
 */
function hostBudget (host, baseTimeoutMs) {
  const hostId = String(host)
  if (hostId === 'animetosho') return Math.max(baseTimeoutMs, ANIMETOSHO_HOST_TIMEOUT_MS)
  if (!LADDER_HOSTS.has(hostId)) return baseTimeoutMs
  // Never shrink an explicitly raised budget (the retry path passes a longer one).
  return Math.max(baseTimeoutMs, LADDER_HOST_TIMEOUT_MS)
}
/** Test seam: expose the effective per-host budget without waiting for a real timeout. */
export function hostBudgetForTest (host, baseTimeoutMs) { return hostBudget(host, baseTimeoutMs) }
/** Selftest seam: one host's fetch exactly as a cascade wave runs it (route order, fallbacks). */
export function fetchHostForTest (host, target, ctx = {}) { return fetchHost(host, target, ctx) }
export function nyaaHealthForTest () { return createNyaaHealth() }
export function settleNyaaSearchesForTest (health, maxMs) { return settleNyaaSearches(health, maxMs) }
/** Longer wait when the user retries after timeouts. */
export const LONG_HOST_TIMEOUT_MS = 15000
/** Gap between serial API calls during automatic AutoGrab polls (ms). */
export const SERIAL_REQUEST_GAP_MS = 600

export { collectDeadTorrentHashes } from './hashRematch.js'

function sleep (ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * The clock request pacing (the serial start gaps below) waits on.
 * @typedef {{ now: () => number, sleep: (ms: number) => Promise<void> }} PacingClock
 */

/** The wall clock: what the app, and every live benchmark probe, paces on. */
const WALL_PACING = Object.freeze({ now: () => Date.now(), sleep })

/**
 * A strict benchmark cascade's own pacing clock (`cascadeSearch` `opts.pacing`, answer-driven
 * only). The strict report's offline re-execution hands it a virtual one
 * (scripts/strict-replay.mjs `createReplayPacingClock`): every answer comes from the row's
 * recording, so a start gap there only costs wall time. The requests still start in the same
 * order, at the same paced points; only the waiting between them is gone.
 * @param {any} value
 * @returns {value is PacingClock}
 */
function isPacingClock (value) {
  return !!value && typeof value.now === 'function' && typeof value.sleep === 'function'
}

/** The pacing clock of a host context: its cascade's own one, else the wall clock. @param {any} ctx @returns {PacingClock} */
function pacingOf (ctx) {
  return isPacingClock(ctx?.pacing) ? ctx.pacing : WALL_PACING
}

// Extended hosts have independent inputs. Keep their request starts paced and
// the in-flight count bounded, but do not make one mirror wait for the other's
// full response. Promise.all preserves source order for merging and ranking.
export async function runPacedExtendedHosts (hosts, { serial, requestGapMs, launch, pacing = WALL_PACING }) {
  const jobs = []
  for (let i = 0; i < hosts.length; i++) {
    if (i >= 2) await jobs[i - 2]
    if (serial && i > 0 && requestGapMs) await pacing.sleep(requestGapMs)
    jobs.push(Promise.resolve().then(() => launch(hosts[i])))
  }
  return Promise.all(jobs)
}

/**
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} host
 * @returns {Promise<T>}
 * @template T
 */
function withHostTimeout (promise, ms, host) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const err = new Error(`${host} timed out after ${ms}ms`)
      err.code = 'HOST_TIMEOUT'
      err.host = host
      err.timeoutMs = ms
      reject(err)
    }, ms)
    timer.unref?.()
    promise.then(
      (v) => { clearTimeout(timer); resolve(v) },
      (e) => { clearTimeout(timer); reject(e) }
    )
  })
}

/**
 * @param {import('./nsfwHosts.js').HostId | string} host
 * @param {(partial: import('./types.js').NyaaItem[], deadlineAt: number) => Promise<import('./types.js').NyaaItem[]>} fn
 * @param {number} baseTimeoutMs
 */
export async function timedFetchHost (host, fn, baseTimeoutMs, { answerDriven = false } = {}) {
  if (answerDriven) return answerDrivenFetchHost(host, fn)
  const timeoutMs = hostBudget(host, baseTimeoutMs)
  const started = Date.now()
  // Hosts that run a query *ladder* (Nyaa) have usable rows in hand long before the
  // ladder finishes. Throwing those away on timeout is a pure loss — the requests were
  // already paid for, and the alternative is showing the user nothing from that host.
  // The sink lets a slow host keep whatever it had when the clock ran out.
  /** @type {import('./types.js').NyaaItem[]} */
  const partial = []
  // Handed to the fetcher so an optional, expensive sub-request can check whether it has
  // time to finish rather than starting and being abandoned mid-flight.
  const deadlineAt = started + timeoutMs
  try {
    const items = await withHostTimeout(fn(partial, deadlineAt), timeoutMs, host)
    const ms = Date.now() - started
    noteHostResult(host, false)
    console.log(`[cascade] ${host} ${ms}ms → ${items.length} item${items.length === 1 ? '' : 's'}`)
    return { host, ok: true, timedOut: false, count: items.length, items, ms }
  } catch (e) {
    const ms = Date.now() - started
    const timedOut = e?.code === 'HOST_TIMEOUT' || e?.code === 'HOST_DEADLINE_ABORTED'
    noteHostResult(host, timedOut)
    const salvaged = timedOut ? partial.slice() : []
    console.warn(
      `[cascade] ${host} ${timedOut ? 'TIMEOUT' : 'failed'} after ${ms}ms` +
      `${salvaged.length ? ` — kept ${salvaged.length} partial item(s)` : ''}`,
      e?.message || e
    )
    debug(`${host} failed`, e)
    return {
      host,
      ok: salvaged.length > 0,
      timedOut,
      count: salvaged.length,
      items: salvaged,
      error: e?.message || String(e),
      ms
    }
  }
}

/**
 * `timedFetchHost` for an answer-driven cascade (`cascadeSearch(..., { answerDriven: true })`,
 * the strict benchmark only). No host budget, no `withHostTimeout`, no deadline handed to the
 * fetcher, no partial salvage and no breaker bookkeeping: the host's ladder runs to completion
 * as its answers dictate, and its transport owns every timeout (retrying until served). The
 * result has the shape `timedFetchHost` returns, so the waves record it unchanged.
 *
 * @param {import('./nsfwHosts.js').HostId | string} host
 * @param {(partial: import('./types.js').NyaaItem[], deadlineAt: number | undefined) => Promise<import('./types.js').NyaaItem[]>} fn
 */
async function answerDrivenFetchHost (host, fn) {
  const started = Date.now()
  try {
    const items = await fn(undefined, undefined)
    const ms = Date.now() - started
    console.log(`[cascade] ${host} ${ms}ms → ${items.length} item${items.length === 1 ? '' : 's'} (answer-driven)`)
    return { host, ok: true, timedOut: false, count: items.length, items, ms }
  } catch (e) {
    const ms = Date.now() - started
    console.warn(`[cascade] ${host} failed after ${ms}ms (answer-driven)`, e?.message || e)
    debug(`${host} failed`, e)
    return { host, ok: false, timedOut: false, count: 0, items: [], error: e?.message || String(e), ms }
  }
}

/**
 * Failed nyaa searches of one cascade.
 *
 * nyaa.si alone answers a nyaa search (there is no mirror fallback), and the Electron client
 * already retried a failing one with backoff before it reports `{ ok: false }`. A search that
 * still failed leaves the pool without rows nyaa would have returned. AutoGrab must not pick
 * from such a pool (a partial AnimeTosho / SeaDex pool, the oversized tier, or "no release
 * exists"): the cascade returns `NYAA_UNAVAILABLE_REASON` and the show waits for the next poll.
 *
 * Not failures, as before: a search the ladder never sent because its host deadline had passed,
 * one whose only failed attempt was cut short by that deadline (both `host_deadline_aborted`,
 * nyaaRetry.js), and an answer that arrived after the deadline. That is the ladder's own budget
 * running out (its later queries go unasked the same way), not nyaa failing.
 *
 * `pending` holds the searches still open. A ladder host can time out with one in flight; the
 * cascade waits for those to settle (`settleNyaaSearches`) before it decides, so a search
 * that fails just after its host's budget still counts.
 *
 * @returns {{ failures: Array<{ host: string, role: string, q?: string, error: string }>, pending: Set<Promise<void>> }}
 */
function createNyaaHealth () {
  return { failures: [], pending: new Set() }
}

/** Longest wait for open nyaa searches once their host's budget is spent (each is bounded by its own timeout). */
const NYAA_SETTLE_MAX_MS = 20_000

/**
 * @param {any} ctx
 * @param {{ host: string, role: string, q?: string, error: string }} failure
 */
function noteNyaaFailure (ctx, failure) {
  if (Array.isArray(ctx?.nyaaHealth?.failures)) ctx.nyaaHealth.failures.push(failure)
}

/**
 * Wait for the cascade's open nyaa searches. One still open after `maxMs` never answered
 * and counts as failed.
 * @param {ReturnType<typeof createNyaaHealth>} health
 * @param {number} [maxMs]
 */
async function settleNyaaSearches (health, maxMs = NYAA_SETTLE_MAX_MS) {
  if (!health?.pending?.size) return
  const open = [...health.pending]
  let timer
  const settled = await Promise.race([
    Promise.allSettled(open).then(() => true),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), maxMs); timer.unref?.() })
  ])
  clearTimeout(timer)
  if (!settled) {
    for (const p of open) {
      if (health.pending.has(p)) health.failures.push({ host: 'nyaa', role: 'unsettled', error: `no answer within ${maxMs}ms of the host deadline` })
    }
  }
}

/**
 * Whether a nyaa search of this cascade has failed after its retries: no ladder sends another.
 * @param {any} ctx
 */
function nyaaFailed (ctx) {
  return Number(ctx?.nyaaHealth?.failures?.length) > 0
}

/**
 * One nyaa search through the IPC surface, recorded in the cascade's nyaa health.
 *
 * @param {any} ctx cascade host context (`nyaaHealth` optional)
 * @param {'searchNyaa' | 'searchNyaaTop'} method
 * @param {string} q
 * @param {any} opts
 * @param {string} role
 * @param {() => boolean} deadlineExpired
 * @returns {Promise<import('./types.js').NyaaItem[] | null>} rows, or null when the search failed
 *   (after the client's retries), was not sent, or answered after the deadline
 */
async function askNyaa (ctx, method, q, opts, role, deadlineExpired) {
  const health = ctx?.nyaaHealth
  const host = String(opts?.domain || '').includes('sukebei') ? 'sukebei' : 'nyaa'
  /** @type {any} */
  let answer
  const work = (async () => {
    try {
      answer = await SEASONAL[method](q, opts)
    } catch (e) {
      answer = { ok: false, error: e?.message || String(e) }
    }
    if (!Array.isArray(answer) && answer?.ok === false) {
      const error = String(answer.error || `${method} failed`)
      debug(`${method} failed`, role, error)
      // The ladder's own budget, not nyaa: sent past the host deadline, or only ever cut short
      // by it (nyaaRetry.js), or aborted when the whole cascade's budget ended (the strict
      // benchmark transport's `cascade_deadline_aborted`).
      if (!/^(?:host|cascade)_deadline_aborted\b/.test(error)) noteNyaaFailure(ctx, { host, role, q, error })
    }
  })()
  health?.pending?.add(work)
  try {
    await work
  } finally {
    health?.pending?.delete(work)
  }
  if (!Array.isArray(answer) && answer?.ok === false) return null
  if (deadlineExpired()) return null
  return Array.isArray(answer) ? answer : (answer?.items || [])
}

/**
 * Tag every non-English row so the UI can fold it into its own labelled section.
 *
 * Primary Nyaa search stays English (`1_2`). Non-English / RAW arrives via (1) Nyaa
 * `1_0` language fallback and (2) ID-addressed hosts — Torrentio for `kitsu:3148:1`
 * returns whatever exists, including Italian or Polish. Those rows must never be mistaken for English.
 *
 * @param {import('./types.js').NyaaItem[]} list
 */
export function tagForeignReleases (list) {
  return (list || []).map((it) => {
    if (it.fallbackLanguage) return it
    // null means English or untagged; a RAW is not English either, so it is tagged too.
    const lang = detectReleaseLanguage(it.title)
    if (!lang) return it
    return { ...it, fallbackLanguage: true, languageLabel: releaseLanguageLabel(it.title) }
  })
}

/**
 * Tag rows that arrived through a non-English *source bucket* — Nyaa's all-anime `1_0`
 * fallback — where the bucket alone used to decide.
 *
 * The bucket is a search scope, not a property of the release: the `1_0` fallback returns
 * English-translated rows the `1_2` ladder missed, and those must compete as English rather
 * than lose to an unseeded raw (Comic Party Revolution, Bakuten Shoot Beyblade 2002). Each
 * row is judged on Nyaa's own category where the feed states it (`1_2` English, anything else
 * not), and only without one on explicit in-title English evidence or a known English fansub
 * group (see `sourceBucketLanguageLabel`). A title naming another language stays foreign —
 * in `1_2` only when it names nothing English beside it (English in a sub list, a multi-sub
 * pack), the reading the `1_2` ladder's own rows get.
 *
 * A tag that rests on the row's own classification — a known Nyaa category other than `1_2`
 * or a language named in the title — also carries
 * `languageStated`, so `mergeByHash` can tell it from the bare bucket guess (unknown category,
 * no evidence either way) and never let a duplicate's English marker overturn it.
 *
 * @param {import('./types.js').NyaaItem[]} list
 */
export function tagSourceBucket (list) {
  return (list || []).map((it) => {
    if (it.fallbackLanguage) return it
    const category = String(/** @type {any} */ (it).category || '')
    const label = sourceBucketLanguageLabel(it.title, {
      category,
      isEnglishGroup: isFansubGroup
    })
    if (!label) return it
    const stated = (!!category && category !== '1_2') || !!statedReleaseLanguage(it.title, { category })
    return { ...it, fallbackLanguage: true, languageLabel: label, ...(stated ? { languageStated: true } : {}) }
  })
}

/** English rows only — used to decide whether Wave E is worth the cost. */
const englishOnly = (list) => (list || []).filter((it) => !it.fallbackLanguage)

/**
 * The Wave E gate asks the final picker whether the primary English pool can actually
 * produce a delivery. `pickAcceptableRelease` hydrates curated sizes in place, so replay
 * shallow copies of rows here: probing must not alter the pool that the real final pick
 * later receives. Nested provenance is copied too because merge / file-hint evidence is
 * part of the candidate identity retained for debug and delivery verification.
 *
 * This is intentionally a read-only preflight: it never enqueues, remembers a group, or
 * marks a ledger entry. Network reads made by the picker (size / swarm hydration) are the
 * same evidence it needs to make its final decision.
 *
 * @param {import('./types.js').NyaaItem[]} items
 */
function cloneItemsForPickPreflight (items) {
  return (items || []).map((item) => ({
    ...item,
    ...(Array.isArray(item?.sourceFiles) ? { sourceFiles: item.sourceFiles.slice() } : {}),
    ...(Array.isArray(item?.fileIdxConflict)
      ? { fileIdxConflict: item.fileIdxConflict.map((hint) => ({ ...hint })) }
      : {}),
    ...(item?._queryRoles instanceof Set ? { _queryRoles: new Set(item._queryRoles) } : {})
  }))
}

/**
 * Compact, serialisable provenance for why Wave E ran or was skipped.
 * @param {any} pick
 * @param {number} primaryEnglishCount
 */
function waveEGateEvidence (pick, primaryEnglishCount) {
  const item = pick?.item || null
  return {
    policy: 'english_primary_final_picker_v1',
    primaryEnglishCount,
    pickable: !!(pick?.ok && item),
    reason: pick?.ok ? null : (pick?.reason || 'no_result'),
    candidate: item
      ? {
          title: item.title || null,
          host: item.host || null,
          kind: item.kind || 'torrent',
          infoHash: item.infoHash || null
        }
      : null
  }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} seasonalSettings
 */
function mediaStub (target) {
  return {
    id: target.anilistId,
    isAdult: !!target.mediaIsAdult,
    genres: target.mediaGenres || []
  }
}

/**
 * @param {import('./types.js').GrabTarget} target
 * @param {import('../types.js').SeasonalSettings} seasonalSettings
 * @param {{
 *   ledger?: { isSeenHash?: Function, isClaimed?: Function },
 *   debug?: boolean,
 *   modal?: boolean,
 *   hostTimeoutMs?: number,
 *   includeExtended?: boolean,
 *   extendedOnly?: boolean,
 *   retryHosts?: string[],
 *   serial?: boolean,
 *   requestGapMs?: number,
 *   answerDriven?: boolean,
 *   pacing?: PacingClock
 * }} [opts]  `modal: true` fetches hosts in parallel (excl. extended mirrors).
 *   `answerDriven: true` (strict benchmark only; ignored by the modal) makes the AutoGrab
 *   pool a function of the hosts' answers alone: no host budget, deadline or partial salvage
 *   decides which requests are sent or which answers are used, no NyaaCacheV2 fallback is
 *   asked, no breaker state is kept, and a paced breadth pass merges in query order rather
 *   than completion order. Its transport is expected to retry every request until served.
 *   `pacing` (answer-driven only, ignored otherwise): the clock the serial start gaps are kept
 *   on instead of the wall clock. The gaps themselves (and so concurrency) are unchanged.
 *   `extendedOnly` = top-up pass: extended mirrors + AnimeTosho + whatever `retryHosts`
 *   names (the hosts that timed out first time round). Never re-runs the Nyaa ladder.
 *   `serial: true` (automatic polls) preserves per-host query pacing while overlapping
 *   at most two independent hosts in each wave.
 */
export async function cascadeSearch (target, seasonalSettings, opts = {}) {
  const globalSettings = appSettings.value || {}
  const usenet = seasonalSettings.usenet || globalSettings.usenet || {}
  const preferDelivery = usenet.preferDelivery || 'auto'
  const modal = !!opts.modal
  // Modal may list NZBs for browsing. Unattended AutoGrab only schedules Newznab when
  // a download client or NNTP provider can actually take them — otherwise NZB rows enter
  // the pool, lose at enqueue, and waste the pick. Default `enabled: false` keeps them
  // out for everyone who never opted in; this also covers profiles that still have the
  // old default `enabled: true` saved with no client configured.
  const usenetOn = modal ? !!usenet.enabled : usenetDownloadReady(usenet)
  const extendedOnly = !!opts.extendedOnly
  const includeExtended = !!opts.includeExtended || extendedOnly
  const answerDriven = !modal && opts.answerDriven === true
  // Only answer-driven runs pass a fourth argument; every other call is exactly as before.
  const hostTiming = answerDriven ? [{ answerDriven: true }] : []
  // Only an answer-driven run may pace on its own clock; every other run paces on the wall clock.
  const pacing = answerDriven && isPacingClock(opts.pacing) ? opts.pacing : null
  // Automatic polls retain paced queries and bounded host concurrency.
  const serial = !modal && !!opts.serial
  const requestGapMs = serial
    ? Math.max(0, Number(opts.requestGapMs) || SERIAL_REQUEST_GAP_MS)
    : 0
  const hostTimeoutMs = Math.max(
    1000,
    Number(opts.hostTimeoutMs) || Number(seasonalSettings.hostTimeoutMs) || DEFAULT_HOST_TIMEOUT_MS
  )

  const nsfwMode = classifyNsfwMode(mediaStub(target), { adult: globalSettings.adult || 'none' })
  if (nsfwMode == null) {
    return {
      ok: false,
      reason: /** @type {const} */ ('adult_blocked'),
      items: [],
      debug: {
        nsfwMode: null,
        hostsScheduled: [],
        hostsSkipped: [{ host: 'all', reason: 'adult_blocked' }],
        waves: [],
        timedOutHosts: [],
        timings: [],
        hostTimeoutMs
      }
    }
  }

  const { hosts, skipped } = hostsFor({
    nsfwMode,
    anilistId: target.anilistId,
    anidbAid: target.anidbAid,
    anidbEid: target.anidbEid,
    usenetOn,
    amenzbKey: usenet.amenzbApiKey || '',
    aninzbOn: usenet.aninzb !== false,
    kitsuId: target.kitsuId,
    imdbId: target.imdbId
  })

  /** @type {import('./types.js').NyaaItem[]} */
  let items = []
  /** @type {any[]} */
  const waves = []
  /** @type {{ host: string, ms: number, ok: boolean, timedOut?: boolean, count: number }[]} */
  const timings = []
  /** @type {string[]} */
  const timedOutHosts = []
  const ladder = groupLadder(target, seasonalSettings)
  const ep = preferredSearchEpisode(target) || target.nextEpisode
  /** @type {Array<{ q: string, role: string, count: number }>} */
  const queryHitLog = []
  const nyaaHealth = createNyaaHealth()
  // An answer-driven run waits for its open nyaa searches without a clock of its own: whether
  // one counts as failed depends on its answer, never on when it came (R3).
  const settleNyaa = () => answerDriven
    ? Promise.allSettled([...nyaaHealth.pending]).then(() => {})
    : settleNyaaSearches(nyaaHealth)
  const hostCtx = {
    nsfwMode,
    usenet,
    ep,
    seasonalSettings,
    hostTimeoutMs,
    // Merge every OR query before ranking; expand to fallback queries only on a miss.
    mergeAllQueries: true,
    // Interactive lists also request the second ordering for saturated query results.
    listAll: modal,
    // Failed nyaa searches (`createNyaaHealth`): AutoGrab picks nothing while one stands, and
    // no mirror answers one (neither the app nor the strict benchmark asks NyaaCacheV2). In an
    // answer-driven run a failed search is one its transport could not get served; the row is
    // deferred, never decided.
    nyaaHealth,
    ...(answerDriven ? { answerDriven: true } : {}),
    // AutoGrab wants the best release, not the first acceptable one — so its ladder runs
    // to completion as well, and only the ranking decides.
    pickBest: !modal,
    queryHitLog,
    serial,
    requestGapMs,
    ...(pacing ? { pacing } : {}),
    // Answer-driven: the picker's curated-size reads start no timer of their own (curatedSize.js).
    ledger: answerDriven ? { ...(opts.ledger || {}), answerDriven: true } : (opts.ledger || {})
  }

  const recordWave = (wave, v) => {
    timings.push({
      host: v.host,
      ms: v.ms ?? 0,
      ok: !!v.ok,
      timedOut: !!v.timedOut,
      count: v.count || 0
    })
    if (v.timedOut) timedOutHosts.push(v.host)
    waves.push({
      wave,
      host: v.host,
      ok: v.ok,
      timedOut: !!v.timedOut,
      count: v.count,
      error: v.error,
      ms: v.ms
    })
    items = mergeByHash(
      items,
      (v.items || []).map((it) => (it.host ? it : { ...it, host: v.host }))
    )
  }

  // Modal UI: hit every fast host in parallel (TsukiHime is extended-only).
  // Usenet indexers are in `hosts` only when the user configured them, and the modal has
  // its own section for what they return, so they fan out here like any other host. They
  // used to be excluded, which left that section fed only by the NZB variants that ride
  // along on AnimeTosho/TsukiHime rows — never by ameNZB or aninzb themselves.
  if (modal) {
    // Wave E hosts are slower mirrors. They are an escalation, not part of
    // the fan-out: run them only when the fast hosts failed to produce an acceptable
    // *English* release, or when the user explicitly asked for an extended search.
    const extendedHosts = hostsInWave(hosts, 'E')
    const isExtended = (h) => extendedHosts.includes(h)

    // Extended search is a *top-up*, not a redo. The first search already exhausted the
    // fast hosts and the whole Nyaa ladder; asking them again costs seconds and returns
    // the same rows, because nothing about the index changed in the ten seconds since.
    // What is worth asking again is narrow and specific:
    //   - the extended mirrors, which were never asked (TsukiHime, Torrentio)
    //   - hosts that timed out, which answered nothing and might now
    // AnimeTosho is deliberately *not* here: it answers in ~300ms and already ran in the
    // main search alongside SeaDex and Nyaa, so re-asking it is the same wasted round trip
    // as re-asking them. The caller keeps its existing results and merges these in.
    const retryHosts = new Set((opts.retryHosts || []).filter(Boolean))
    const modalHosts = (extendedOnly
      ? hosts.filter((h) => isExtended(h) || retryHosts.has(h))
      // A host the breaker has tripped is skipped rather than waited on — otherwise a
      // dead source sets the floor for every search. An explicit extended search still
      // asks it, since that is the user deliberately choosing to wait.
      : hosts.filter((h) => !isExtended(h) && !hostIsTripped(h)))
    for (const h of hosts) {
      if (!extendedOnly && !isExtended(h) && hostIsTripped(h)) skipped.push({ host: h, reason: 'not_responding' })
    }
    const waveLabel = extendedOnly ? 'extended top-up' : (includeExtended ? 'modal+extended' : 'modal')
    console.log(`[cascade] ${waveLabel} search timeout=${hostTimeoutMs}ms hosts=${modalHosts.join(',') || '(none)'}`)

    // Two phases, because the hosts are two different animals. SeaDex, AnimeTosho and
    // Torrentio each answer in 50–450ms; the Nyaa ladder measured 2.5–10s. Waiting on the
    // slow one before showing anything means every search feels like its worst host, even
    // though most of the good rows were ready almost immediately.
    //
    // `onPhase` is optional — without it this collapses back to a single await and behaves
    // exactly as before, so AutoGrab and the audit harness are unaffected.
    const onPhase = typeof opts.onPhase === 'function' ? opts.onPhase : null
    const fastHosts = modalHosts.filter((h) => !LADDER_HOSTS.has(h))
    const slowHosts = modalHosts.filter((h) => LADDER_HOSTS.has(h))

    const launch = (host) => timedFetchHost(
      host,
      (partial, deadlineAt) => fetchHost(host, target, { ...hostCtx, partial, deadlineAt }),
      hostTimeoutMs
    )
    // Each host records itself the moment it lands, rather than the whole batch being
    // recorded together at the end. That is what lets phase 1 report partial results:
    // `items` fills incrementally instead of all at once.
    const settleOne = (host) => (v) => {
      recordWave(extendedOnly ? 'E' : 'modal', v && v.host ? v : { host, ok: false, timedOut: false, count: 0, items: [], error: String(v), ms: 0 })
    }
    const launchAndRecord = (host) => launch(host).then(settleOne(host), settleOne(host))

    // Both phases start together — phase 2 is not *delayed*, it is only reported later.
    const slowJobs = slowHosts.map(launchAndRecord)
    const fastJobs = fastHosts.map(launchAndRecord)
    const fastSettled = Promise.all(fastJobs)

    // Phase 1 must not wait for the slowest *fast* host. Measured on KINO: SeaDex
    // answered in 16ms and AnimeTosho in 302ms, but Torrentio hung to its full 5s budget
    // and phase 1 reported at 5094ms — five seconds of spinner with 75 rows already in
    // hand. Report whatever has landed by the cap; a straggler is not lost, it keeps
    // running and its rows arrive with phase 2.
    if (onPhase && slowJobs.length) {
      let capped = false
      await Promise.race([
        fastSettled,
        new Promise((r) => { const t = setTimeout(() => { capped = true; r(undefined) }, PHASE_ONE_MAX_MS); t.unref?.() })
      ])
      const landed = tagForeignReleases(items)
      items = landed
      if (capped) console.log(`[cascade] phase 1 capped at ${PHASE_ONE_MAX_MS}ms — reporting ${items.length} row(s) so far`)
      try {
        await onPhase({
          phase: 1,
          of: 2,
          done: false,
          hosts: fastHosts,
          pending: slowHosts,
          items: items.slice()
        })
      } catch (e) { debug('onPhase(1) threw', e) }
    }
    await fastSettled
    await Promise.all(slowJobs)
    items = tagForeignReleases(items)

    // Strictly opt-in. Both extended hosts can add substantial search time, so neither may be
    // spent on the user's behalf. Even "we found nothing in English" is not enough: that
    // is a good reason to *offer* an extended search, not to silently pay 5–15s for one.
    // AutoGrab still escalates into wave E on its own; nobody is waiting on that.
    // In `extendedOnly` the extended hosts are already in `modalHosts` above, so this
    // second pass would run them twice.
    const runExtended = (includeExtended && !extendedOnly) ? extendedHosts : []
    if (runExtended.length) {
      console.log(`[cascade] modal extended search → ${runExtended.join(',')} (user-requested)`)
      const extendedResults = await Promise.allSettled(runExtended.map((host) =>
        timedFetchHost(host, (partial, deadlineAt) => fetchHost(host, target, { ...hostCtx, partial, deadlineAt }), hostTimeoutMs)
      ))
      for (const r of extendedResults) {
        const v = r.status === 'fulfilled'
          ? r.value
          : { host: '?', ok: false, timedOut: false, count: 0, items: [], error: String(r.reason), ms: 0 }
        recordWave('E', v)
      }
      items = tagForeignReleases(items)
    } else if (extendedHosts.length) {
      waves.push({ wave: 'E', host: extendedHosts.join('|'), ok: true, count: 0, skipped: 'not_requested' })
    }

    /**
     * Wave F on the modal path too — this is the path that most needs it.
     *
     * The reserved fansub slot lives in `diversifyTop`, which arranges the *displayed* head,
     * so a tier the modal never filled is a slot the user never sees used. Running the
     * follow-up only on the AutoGrab path left the display exactly as it was.
     *
     * In the modal: costs nothing when every known group's release of the episode is already in
     * the pool, otherwise one query per missing group, capped (`fansubGroupsToQuery`). AutoGrab
     * asks once, only when no fansub row came back (`fetchFansubFollowUp`).
     */
    if (hosts.includes('nyaa')) {
      const beforeF = items.length
      const fansub = await fetchFansubFollowUp(items, target, { ...hostCtx })
      if (fansub.timedOut && !timedOutHosts.includes('nyaa')) timedOutHosts.push('nyaa')
      if (fansub.specs.length) {
        if (fansub.items.length) items = tagForeignReleases(mergeByHash(items, fansub.items))
        waves.push({
          wave: 'F',
          host: 'nyaa',
          ok: !fansub.timedOut || fansub.items.length > 0,
          timedOut: !!fansub.timedOut,
          ms: fansub.ms,
          count: fansub.items.length,
          added: items.length - beforeF,
          queries: fansub.specs.map((s) => s.q),
          groups: fansub.specs.flatMap((s) => s.groups)
        })
        for (const spec of fansub.specs) {
          queryHitLog.push({ q: spec.q, role: 'fansub-followup', count: fansub.items.length })
        }
      } else if (fansub.skipped) {
        waves.push({ wave: 'F', host: 'nyaa', ok: true, count: 0, skipped: fansub.skipped })
      }
    }

    /**
     * The modal does not use a pick, so one is not computed.
     *
     * This used to run `pickAcceptableRelease` over every candidate — parse, resolve, accept
     * and a full ranking pass — and then throw the answer away: `torrentSearch.js` reads only
     * `items` and `debug`. The modal builds its own rows through `judgeModalResults`, which
     * applies the same comparator with the modal's own policy.
     *
     * The shape is kept so the return contract does not fork between the two branches.
     */
    const pick = { ok: false, item: null, event: null, skips: [], reason: 'modal_no_pick' }
    // Listed, never picked; a thorough AutoGrab reads `nyaaFailures` and defers (client.js).
    await settleNyaaSearches(nyaaHealth)

    if (timedOutHosts.length) {
      console.warn(`[cascade] timed out: ${timedOutHosts.map((h) => `${h}@${hostBudget(h, hostTimeoutMs)}ms`).join(', ')}`)
    }

    return {
      ...pick,
      items,
      ...(nyaaHealth.failures.length ? { nyaaFailures: nyaaHealth.failures.slice() } : {}),
      debug: {
        nsfwMode,
        hostsScheduled: modalHosts,
        hostsSkipped: skipped,
        waves,
        timings,
        timedOutHosts: [...new Set(timedOutHosts)],
        hostTimeoutMs,
        itemCount: items.length,
        ladder,
        preferDelivery,
        pickKind: pick.ok ? (pick.kind || pick.pick?.winner?.kind || 'torrent') : null,
        modal: true,
        extended: includeExtended,
        extendedOnly,
        queryHits: queryHitLog.slice(),
        missingAnidbEid: !target.anidbEid && !!target.anilistId,
        ...(nyaaHealth.failures.length ? { nyaaFailures: nyaaHealth.failures.slice() } : {})
      }
    }
  }

  /**
   * A nyaa search failed after its retries: nothing is picked from what is left (see
   * `createNyaaHealth`). The show is retried on the next poll. `pick` and `waveEGate` keep the
   * shape of a picked-nothing result; neither ran.
   * @param {any} [waveEGate]
   */
  const nyaaDeferred = (waveEGate = null) => {
    const failures = nyaaHealth.failures.slice()
    console.warn(`[cascade] nyaa unavailable (${failures.length} failed search${failures.length === 1 ? '' : 'es'}) — nothing picked, retrying next poll`)
    if (timedOutHosts.length) {
      console.warn(`[cascade] timed out: ${timedOutHosts.map((h) => `${h}@${hostBudget(h, hostTimeoutMs)}ms`).join(', ')}`)
    }
    return {
      ok: false,
      item: null,
      event: null,
      skips: [],
      reason: NYAA_UNAVAILABLE_REASON,
      pick: { deferred: NYAA_UNAVAILABLE_REASON, preferredGroups: [], attempts: [] },
      nyaaFailures: failures,
      items,
      debug: {
        nsfwMode,
        hostsScheduled: hosts,
        hostsSkipped: skipped,
        waves,
        timings,
        timedOutHosts: [...new Set(timedOutHosts)],
        hostTimeoutMs,
        itemCount: items.length,
        ladder,
        preferDelivery,
        pickKind: null,
        queryHits: queryHitLog.slice(),
        missingAnidbEid: !target.anidbEid && !!target.anilistId,
        waveEGate: waveEGate || { policy: 'english_primary_final_picker_v1', applicable: hostsInWave(hosts, 'E').length > 0,
          primaryEnglishCount: null, pickable: null, reason: NYAA_UNAVAILABLE_REASON, candidate: null },
        serial,
        nyaaFailures: failures,
        deferred: NYAA_UNAVAILABLE_REASON,
        ...(answerDriven ? { answerDriven: true } : {})
      }
    }
  }

  // —— Primary hosts: ID-addressed (SeaDex / AnimeTosho / Usenet) and trackers ——
  // AutoGrab used to gate the trackers behind Wave A finding something acceptable,
  // which meant Nyaa was never asked whenever SeaDex had any match. That made the
  // result depend on which source answered first rather than which had the best
  // release, so both run together and one ranking pass decides.
  const primary = [...hostsInWave(hosts, 'A'), ...hostsInWave(hosts, 'C')]
  if (serial) {
    const results = new Map()
    const runHost = async host => {
      results.set(host, await timedFetchHost(
        host,
        (partial, deadlineAt) => fetchHost(host, target, { ...hostCtx, mergeAllQueries: true, partial, deadlineAt }),
        hostTimeoutMs,
        ...hostTiming
      ))
    }
    // Newznab may use the AniDB identity discovered by AnimeTosho's title route.
    // Finish that dependency first; independent providers retain their own pacing.
    if (!target.anidbAid && primary.includes('animetosho') &&
        primary.some(host => host === 'amenzb' || host === 'aninzb')) {
      await runHost('animetosho')
    }
    await runPooled(primary.filter(host => !results.has(host)), 2, runHost)
    // Completion order cannot change duplicate resolution or the final picker input.
    for (const host of primary) {
      recordWave(hostsInWave(hosts, 'C').includes(host) ? 'C' : 'A', results.get(host))
    }
  } else {
    const jobs = primary.map((host) =>
      timedFetchHost(
        host,
        (partial, deadlineAt) => fetchHost(host, target, { ...hostCtx, mergeAllQueries: true, partial, deadlineAt }),
        hostTimeoutMs,
        ...hostTiming
      )
    )
    const results = await Promise.allSettled(jobs)
    for (const [index, r] of results.entries()) {
      const v = r.status === 'fulfilled'
        ? r.value
        : { host: primary[index] || '?', ok: false, count: 0, items: [], error: String(r.reason), ms: 0 }
      recordWave(hostsInWave(hosts, 'C').includes(v.host) ? 'C' : 'A', v)
    }
  }
  // A failed nyaa search: no partial-pool pick, no extended or fansub waves for it either.
  await settleNyaa()
  if (nyaaHealth.failures.length) return nyaaDeferred()

  const ledgerOpts = {
    ...opts.ledger,
    preferDelivery,
    ...(answerDriven ? { answerDriven: true } : {})
  }

  // Revive dead torrents via Newznab info_hash= (same release as NZB). One pass now
  // covers both host families, since they no longer run in separate waves.
  items = await rematchDeadHashes(items, hosts, usenet, waves, 'A', { serial, requestGapMs, pacing: pacingOf(hostCtx) })
  items = tagForeignReleases(items)
  const waveE = hostsInWave(hosts, 'E')
  const primaryEnglish = englishOnly(items)
  let waveEGate = {
    policy: 'english_primary_final_picker_v1',
    applicable: waveE.length > 0,
    primaryEnglishCount: primaryEnglish.length,
    pickable: null,
    reason: waveE.length ? null : 'no_extended_hosts',
    candidate: null
  }

  // Only skip extended hosts when the *same final picker* can turn an English primary
  // row into a delivery. The former cheap acceptance probe missed final-only rejections
  // such as raw discs and auto-grab size bands, which left the search empty after E was
  // incorrectly skipped.
  //
  // The preflight keeps the strict size refusal (`oversizeFallback: false`): an oversize-only
  // primary pool is not "deliverable" for this question, so the extended hosts still get a
  // chance to supply an in-band copy. The final pick below may then fall back to the
  // oversized tier (the smallest healthy release, or a far healthier or curated one at most
  // 1.25x its size) if none arrived.
  if (waveE.length) {
    // Nor does it re-measure an all-zero pool (`confirmListingZeros`): a dead primary pool asks
    // the extended hosts as before, and the final pick below scrapes those zeros once.
    const preflight = await pickAcceptableRelease(
      cloneItemsForPickPreflight(primaryEnglish),
      target,
      seasonalSettings,
      // Nor does a pack above the ceiling count as deliverable before its files are measured.
      { ...ledgerOpts, oversizeFallback: false, confirmListingZeros: false, confirmListingZerosPublic: false, packSizeBySelectedFiles: false }
    )
    waveEGate = {
      ...waveEGate,
      ...waveEGateEvidence(preflight, primaryEnglish.length),
      ...(preflight.pick?.seederScrapes ? { seederScrapes: preflight.pick.seederScrapes } : {})
    }
    // Stop only on a deliverable release (`stopOnDeliverable`): a primary pick that is untrusted or below the preferred
    // resolution does not skip the extended hosts, which may carry a trusted or full-resolution copy.
    if (ledgerOpts.stopOnDeliverable === true && waveEGate.pickable &&
        (!mayBeTrusted(preflight.item) || preflight.event?.resolutionFallback === true)) {
      waveEGate = { ...waveEGate, pickable: false, reason: 'not_deliverable_yet' }
    }
  }

  // —— Wave E (extended / TsukiHime) — unless the primary final pick is deliverable ——
  if (waveE.length && !waveEGate.pickable) {
    const results = await runPacedExtendedHosts(waveE, {
      serial, requestGapMs, pacing: pacingOf(hostCtx),
      launch: host => timedFetchHost(host,
        (partial, deadlineAt) => fetchHost(host, target, { ...hostCtx, partial, deadlineAt }), hostTimeoutMs, ...hostTiming)
    })
    for (const result of results) recordWave('E', result)
  } else if (waveE.length) {
    waves.push({
      wave: 'E',
      host: waveE.join('|'),
      ok: true,
      count: 0,
      skipped: 'primary_final_pickable',
      gate: waveEGate.policy
    })
  }

  // —— Wave F (fansub top-up) — modal: per missing group; AutoGrab: once, when no fansub came back ——
  if (hosts.includes('nyaa')) {
    const before = items.length
    const fansub = await fetchFansubFollowUp(items, target, { ...hostCtx })
    if (fansub.timedOut && !timedOutHosts.includes('nyaa')) timedOutHosts.push('nyaa')
    if (fansub.specs.length) {
      if (fansub.items.length) items = mergeByHash(items, fansub.items)
      waves.push({
        wave: 'F',
        host: 'nyaa',
        ok: !fansub.timedOut || fansub.items.length > 0,
        timedOut: !!fansub.timedOut,
        ms: fansub.ms,
        count: fansub.items.length,
        added: items.length - before,
        queries: fansub.specs.map((s) => s.q),
        groups: fansub.specs.flatMap((s) => s.groups)
      })
      for (const spec of fansub.specs) {
        queryHitLog.push({ q: spec.q, role: 'fansub-followup', count: fansub.items.length })
      }
    } else if (fansub.skipped) {
      waves.push({ wave: 'F', host: 'nyaa', ok: true, count: 0, skipped: fansub.skipped })
    }
  }
  await settleNyaa()
  if (nyaaHealth.failures.length) return nyaaDeferred(waveEGate)

  // The release index's answers for this episode, asked by id (`releaseIndexSearch.js`; nothing until the API is connected), once
  // every wave has answered: only torrents no host returned, so a host's copy keeps its own row (link, existence route) untouched,
  // each a lead the picker takes from only once the listed rows give nothing (`idLead`). The name stage and the walk's file proof
  // decide them.
  const listed = new Set(items.map((row) => String(row.infoHash || '').toLowerCase()).filter(Boolean))
  const indexRows = releaseIndexSearchRows(target).filter((row) => !listed.has(row.infoHash))
  if (indexRows.length) {
    items = [...items, ...indexRows]
    waves.push({ wave: 'I', host: 'releaseindex', ok: true, count: indexRows.length, added: indexRows.length })
  }

  // Single final rank/pick after all scheduled waves (+ rematch). Prefer English;
  // when that pool is empty, pickAcceptableRelease may approve RAW / any language
  // from the 1_0 fallback rows still sitting in `items`.
  items = tagForeignReleases(items)
  const pick = await pickAcceptableRelease(items, target, seasonalSettings, ledgerOpts)

  if (timedOutHosts.length) {
    console.warn(`[cascade] timed out: ${timedOutHosts.map((h) => `${h}@${hostBudget(h, hostTimeoutMs)}ms`).join(', ')}`)
  }

  const missingAnidbEid = !target.anidbEid && !!target.anilistId
  const idPrimarySkipped = skipped.filter((s) =>
    (s.host === 'animetosho' && s.reason === 'missing_eid') ||
    (s.host === 'seadex' && s.reason === 'missing_alid')
  )

  return {
    ...pick,
    items,
    debug: {
      nsfwMode,
      hostsScheduled: hosts,
      hostsSkipped: skipped,
      waves,
      timings,
      timedOutHosts: [...new Set(timedOutHosts)],
      hostTimeoutMs,
      itemCount: items.length,
      ladder,
      preferDelivery,
      pickKind: pick.ok ? (pick.kind || pick.pick?.winner?.kind || 'torrent') : null,
      queryHits: queryHitLog.slice(),
      missingAnidbEid,
      idPrimarySkipped,
      waveEGate,
      serial,
      ...(answerDriven ? { answerDriven: true } : {})
    }
  }
}

/**
 * One indexer's NZBs of one torrent (`info_hash=`), with the user's key for that indexer only (usenetIndexers.js). Only rows the
 * indexer states that hash for are kept, and each carries the torrent's own trust (`indexerHashRows`). Never throws.
 * @param {string} hash
 * @param {'amenzb'|'aninzb'} indexer
 * @param {any} usenet `settings.seasonal.usenet`
 * @param {any[]} [pool] the rows the torrent came in
 * @returns {Promise<{ ok: boolean, rows: any[], error?: string }>}
 */
export async function searchIndexerHash (hash, indexer, usenet, pool = []) {
  try {
    const res = await SEASONAL.searchNewznab({ indexer, apikey: indexerApiKey(usenet, indexer) || undefined, infoHash: hash })
    if (res?.code === 100) return { ok: false, rows: [], error: res.error || 'error 100' }
    if (res && res.ok === false) return { ok: false, rows: [], error: res.error || 'newznab failed' }
    return { ok: true, rows: indexerHashRows(res?.items || [], hash, indexer, pool) }
  } catch (e) {
    return { ok: false, rows: [], error: e?.message || String(e) }
  }
}

/**
 * Query Newznab with info_hash= for dead torrent hashes not yet covered by an NZB candidate.
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./nsfwHosts.js').HostId[]} hosts
 * @param {any} usenet
 * @param {any[]} waves
 * @param {string} phase
 * @param {{ serial?: boolean, requestGapMs?: number, pacing?: PacingClock }} [opts]
 */
async function rematchDeadHashes (items, hosts, usenet, waves, phase, opts = {}) {
  // Only an indexer that states torrent hashes is asked by one (`statesInfoHash`; ameNZB does not): every other request would
  // spend the day's budget for nothing.
  const indexers = hashIndexers(usenet).filter((indexer) => hosts.includes(indexer))
  if (!indexers.length) return items

  const hashes = collectDeadTorrentHashes(items)
  if (!hashes.length) {
    waves.push({ wave: 'rematch', phase, host: 'newznab', ok: true, count: 0, skipped: 'no_dead_hashes' })
    return items
  }

  /** @type {import('./types.js').NyaaItem[]} */
  let merged = items
  let total = 0
  const serial = !!opts.serial
  const requestGapMs = Math.max(0, Number(opts.requestGapMs) || 0)

  /** @param {string} hash @param {'amenzb'|'aninzb'} indexer */
  async function lookupOne (hash, indexer) {
    const v = await searchIndexerHash(hash, indexer, usenet, items)
    return { indexer, hash, ok: v.ok, count: v.rows.length, items: v.rows, ...(v.error ? { error: v.error } : {}) }
  }

  if (serial) {
    let first = true
    for (const hash of hashes) {
      for (const indexer of indexers) {
        if (!first && requestGapMs) await pacingOf(opts).sleep(requestGapMs)
        first = false
        const v = await lookupOne(hash, indexer)
        total += v.count || 0
        merged = mergeByHash(merged, v.items || [])
      }
    }
  } else {
    const jobs = hashes.flatMap((hash) =>
      indexers.map((indexer) => lookupOne(hash, indexer))
    )
    const results = await Promise.allSettled(jobs)
    for (const r of results) {
      const v = r.status === 'fulfilled'
        ? r.value
        : { indexer: '?', hash: '?', ok: false, count: 0, items: [], error: String(r.reason) }
      total += v.count || 0
      merged = mergeByHash(merged, v.items || [])
    }
  }

  waves.push({
    wave: 'rematch',
    phase,
    host: indexers.join('|'),
    ok: true,
    count: total,
    hashes: hashes.length
  })
  debug(`info_hash rematch phase=${phase} hashes=${hashes.length} nzb=${total}`)
  return merged
}

/**
 * Flag the series-wide rows that the index itself pinned to the wanted episode.
 *
 * A `?aid=` response covers every episode, so its rows get no episode tolerance by
 * default. Some of them, though, carry the AniDB episode id or AniDB's own absolute
 * episode number — evidence from the index, not from the file name — and those deserve the
 * same treatment as a row fetched through `?eid=`.
 *
 * This doubles as the cheap half of eid recovery: when ani.zip has no episode id for the
 * target, matching on `anidbEpisodeNumber` still identifies the right rows, and it costs
 * nothing because the response is already in hand. Batches are never marked — they report
 * a null episode number precisely because they span several.
 *
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {number} [episode]
 */
export function markEpisodeAddressed (items, target, episode) {
  const wantEid = Number(target?.anidbEid) || null
  const wantEp = Number(episode)
  if (!wantEid && !Number.isFinite(wantEp)) return items
  return items.map((it) => {
    const sameEid = wantEid && Number(it.anidbEid) === wantEid
    // Absolute AniDB numbering. Only trusted when no eid is available to say it better,
    // since a series that renumbers across seasons would make this the weaker signal.
    const sameEp = !wantEid && Number.isFinite(wantEp) && Number(it.anidbEpisodeNumber) === wantEp
    return sameEid || sameEp ? { ...it, episodeAddressed: true } : it
  })
}

// The Torznab request (MAL id route) is pure and shared with the benchmark report, which ties
// every recorded Torznab request to the target it was made for.
export { animetoshoTorznabRequest }

/**
 * AnimeTosho's title route, asked once both id routes came back empty.
 *
 * The first request names the episode, the way it always has. When that finds nothing, one
 * more asks for the title alone. A finished show's releases are mostly batches that carry no
 * episode number, and AnimeTosho sometimes files them under a related entry's AniDB id —
 * the Comic Party Revolution TV batches sit under the 2003 OVA's aid 1225, not the TV
 * series' 3068 — so neither our own id nor `title 01` reaches them, while the bare title
 * does, and resolves through that other id's listing. Those rows are leads like any other
 * title-search row: nothing marks them episode-addressed, and the usual identity checks
 * decide them.
 *
 * Only the episode-qualified answer may teach the target an AniDB id. A series-wide title
 * search is exactly where a related entry's id wins the vote, and writing that into the
 * target would send every id-addressed host after the wrong work.
 *
 * @param {import('./types.js').GrabTarget} target
 * @param {number | undefined} ep
 * @param {{ deadlineAt?: number, onResponse?: (response: any) => any }} [opts]
 * @returns {Promise<import('./types.js').NyaaItem[]>}
 */
export async function fetchAnimetoshoTitleRoute (target, ep, opts = {}) {
  const deadlineExpired = () => Number.isFinite(opts.deadlineAt) && Date.now() >= opts.deadlineAt
  const settle = opts.onResponse || ((response) => response)
  const title = titleQueries(target)[0]
  if (!title) return []
  const byTitle = await SEASONAL.searchAnimetosho({ title, episode: ep, deadlineAt: opts.deadlineAt }).then(settle)
  // The title search reads the AniDB anime id off its own results and answers through
  // the id path. Recording it means the hosts that were skipped for want of an aid can
  // use it, rather than each rediscovering the mapping ani.zip did not have.
  if (byTitle?.anidbAid && !target.anidbAid) target.anidbAid = byTitle.anidbAid
  if (byTitle?.items?.length) return byTitle.items
  if (ep == null || deadlineExpired()) return []
  const seriesWide = await SEASONAL.searchAnimetosho({ title, deadlineAt: opts.deadlineAt }).then(settle)
  if (deadlineExpired()) return []
  return seriesWide?.items || []
}

/**
 * @param {import('./nsfwHosts.js').HostId} host
 * @param {import('./types.js').GrabTarget} target
 * @param {any} ctx
 */
async function fetchHost (host, target, ctx) {
  const deadlineExpired = () => Number.isFinite(ctx.deadlineAt) && Date.now() >= ctx.deadlineAt
  switch (host) {
    case 'seadex':
      return fetchSeadexAsItems(target)
    case 'animetosho': {
      const ep = ctx.ep || target.nextEpisode
      const completed = {}
      const routeFailure = error => {
        if (error?.code === 'HOST_DEADLINE_ABORTED') throw error
        return null
      }
      /**
       * Every row the finished routes have produced, in the order they merge: Torznab first,
       * then eid, then aid, so `mergeByHash` lets the JSON API's richer copy of a shared
       * release (mirrors and their trust level, group, resolution, batch flag) win while
       * keeping the higher trust of the two.
       */
      const routeRows = () => mergeByHash(mergeByHash(
        mergeByHash(completed.torznab?.items || [], completed.eid?.items || []),
        markEpisodeAddressed(completed.aid?.items || [], target, ep)
      ), parentRows())
      // Keep each finished route while its peers are still in flight. The aid route
      // can answer in 100ms while eid exhausts the host budget; those rows remain
      // useful to production, with the host still explicitly marked timed out.
      const keepPartial = route => response => {
        if (response?.ok === false && response.error === 'host_deadline_aborted') {
          const error = new Error('host_deadline_aborted')
          error.code = 'HOST_DEADLINE_ABORTED'
          throw error
        }
        completed[route] = response
        if (Array.isArray(ctx.partial) && !deadlineExpired()) {
          const rows = route === 'title'
            ? mergeByHash(mergeByHash(completed.torznab?.items || [], completed.title?.items || []), parentRows())
            : routeRows()
          ctx.partial.splice(0, ctx.partial.length, ...rows)
        }
        return response
      }
      /**
       * Anime Tosho NEW's Torznab API, addressed by MyAnimeList id, is asked first: every
       * library entry and AniList media carries a MAL id, so it reaches a show's releases even
       * where ani.zip has no AniDB mapping. It is an EXTRA route, never a replacement: an
       * episode-scoped `t=tvsearch&malid=&ep=` answer carries no season batches (those live on
       * the aid route) and none of the JSON API's mirror/trust evidence, so the AniDB routes
       * below always run too and everything merges by hash. Its rows are candidates like any
       * index row (AT's AniDB tagging is imperfect), so nothing marks them episode-addressed.
       *
       * It is sent together with eid and aid, never ahead of them: awaited on its own, a
       * stalled `/api` spent the whole host budget and the id routes were never asked. "First"
       * is merge precedence only (`routeRows` merges Torznab, then eid, then aid), and the
       * Torznab request is one attempt with its own short timeout, so a stalled endpoint costs
       * at most that and the JSON routes' rows still come back.
       */
      const torznab = animetoshoTorznabRequest(target, ep)
      /**
       * An extra AniDB keeps as its parent's S-episode has no id of its own, so its releases (and the parent's packs that hold it)
       * sit under the parent's id: `C³ Special` <- `C3 - Cube x Cursed x Curious (BD)`, `Kobayashi-san Chi no ○○ Dragon` <-
       * `[RH] Kobayashi-san Chi no OO Dragon`, neither reachable by the extra's MAL id or title. Those rows are the parent's
       * series, so nothing marks them episode-addressed: the name stage refuses the parent's own episodes and the walk's file
       * proof decides a pack, as for any row. They merge last, and they never stand in for the title route (asked only when the
       * extra's own id routes are empty, which they always are here).
       */
      const parentAid = !target.anidbAid && Number(target.extrasParentAnidbAid) > 0 ? Number(target.extrasParentAnidbAid) : null
      /** The parent route's rows, each a lead the picker takes after every row the target's own routes and hosts return (`idLead`). */
      const parentRows = () => (completed.parent?.items || []).map((row) => ({ ...row, idLead: true }))
      /**
       * The episode and series endpoints return disjoint sets, so both are asked every
       * time rather than one falling back to the other.
       *
       * `?eid=` lists releases tied to a single episode and never batches; `?aid=` is
       * where the batches live. Treating aid as a fallback for an empty eid would still be
       * wrong for a currently-airing show, where the eid is well populated but the season
       * Blu-ray batch — often the best release available — only exists on the aid side.
       */
      await Promise.all([
        torznab
          ? SEASONAL.searchAnimetosho({ ...torznab, deadlineAt: ctx.deadlineAt }).then(keepPartial('torznab')).catch(routeFailure)
          : null,
        target.anidbEid
          ? SEASONAL.searchAnimetosho({ eid: target.anidbEid, deadlineAt: ctx.deadlineAt }).then(keepPartial('eid')).catch(routeFailure)
          : null,
        target.anidbAid
          ? SEASONAL.searchAnimetosho({ aid: target.anidbAid, limit: 100, deadlineAt: ctx.deadlineAt }).then(keepPartial('aid')).catch(routeFailure)
          : null,
        parentAid
          ? SEASONAL.searchAnimetosho({ aid: parentAid, limit: 100, deadlineAt: ctx.deadlineAt }).then(keepPartial('parent')).catch(routeFailure)
          : null
      ])
      const torznabItems = completed.torznab?.items || []
      if ((completed.eid?.items?.length || 0) + (completed.aid?.items?.length || 0)) return routeRows()
      if (deadlineExpired()) return []

      // Only when both id routes came back empty is there anything left for a title search
      // to add. Reached when the show has no AniDB mapping at all, or when AnimeTosho filed
      // its releases under a different anime id than ours. Torznab rows (episode-scoped, no
      // batches) do not stand in for it: the title route is also what teaches the target its
      // AniDB id and reaches the series-wide shelf.
      const titled = await fetchAnimetoshoTitleRoute(target, ep, {
        deadlineAt: ctx.deadlineAt,
        onResponse: keepPartial('title')
      })
      if (deadlineExpired()) return []
      return mergeByHash(mergeByHash(torznabItems, titled), parentRows())
    }
    case 'torrentio': {
      const ep = ctx.ep || target.nextEpisode
      const res = await SEASONAL.searchTorrentio({
        kitsuId: target.kitsuId,
        imdbId: target.imdbId,
        episode: ep,
        // IMDb numbers a season straight through; Kitsu restarts each part at 1. See
        // torrentioUrl for the probe that pins this down.
        mappedEpisode: ctx.ep ? undefined : target.mappedEpisode,
        season: target.seasonHint,
        movie: Number(target.latestAired) === 1 && Number(target.nextEpisode) === 1
      })
      return res?.items || []
    }
    case 'tsukihime': {
      /** @type {any} */
      let res = null
      for (const payload of tsukihimeRequestLadder(target, ctx)) {
        if (deadlineExpired()) break
        res = await SEASONAL.searchTsukihime(payload)
        if (res?.items?.length) break
      }
      return res?.items || []
    }
    case 'nyaa':
      // 1_2 = English-translated anime first. Raw / non-English rows are fetched later
      // via `buildLanguageFallbackQueries` + category `1_0` when English finds nothing
      // acceptable — including them in the primary feed only burns the 75-row cap.
      return fetchTracker(target, ctx, { domain: 'nyaa.si', category: '1_2' })
    case 'sukebei':
      return fetchTracker(target, ctx, { domain: 'sukebei.nyaa.si', category: '1_1' })
    case 'amenzb':
    case 'aninzb':
      return fetchNewznab(host, target, ctx)
    default:
      return []
  }
}

async function fetchSeadexAsItems (target) {
  try {
    const torrents = await fetchSeadexTorrents(Number(target.anilistId))
    const episodes = allowedSearchEpisodes(target)
    return (torrents || []).map((t) => {
      const picked = pickSeadexFile(t.files, episodes)
      const title = picked?.name || `${t.releaseGroup || 'SeaDex'} ${t.infoHash}`
      // Sized to match that title, never to the whole torrent behind it.
      const sizeBytes = seadexRowSize(t.files, picked)
      return {
        title,
        link: t.url || (t.infoHash ? `magnet:?xt=urn:btih:${t.infoHash}` : ''),
        guid: t.infoHash || t.url,
        pubDate: t.created || '',
        // Curated index only — no swarm stats. Null (not 0) so aliveRank /
        // hydrate treat SeaDex-only rows as unmeasured until Nyaa merges or scrape.
        seeders: null,
        trusted: true,
        remake: false,
        infoHash: String(t.infoHash || '').toLowerCase(),
        size: sizeBytes > 0 ? sizeBytes : '',
        kind: 'torrent',
        host: 'seadex',
        seadex: true,
        seadexBest: !!t.isBest,
        // SeaDex is queried by AniList identity rather than by title. Keep that exact
        // request identity on every resulting row so an independent benchmark can verify
        // that a curated candidate came from the target-specific lookup it claims.
        sourceAnilistId: Number(t.sourceAnilistId),
        // Every torrent SeaDex lists under that id, by its video files (`seadexKeyFiles` reads which file is the key from it).
        ...(t.listing?.length ? { sourceFiles: t.listing } : {}),
        releaseGroup: t.releaseGroup || ''
      }
    })
  } catch (e) {
    debug('seadex failed', e)
    return []
  }
}

/**
 * Prefer a file whose name contains the target episode; else first file / batch name.
 *
 * Returns the file rather than its name because the caller needs both halves together —
 * a row titled after one file of a season pack must be sized as that file, not as the
 * pack. See `seadexRowSize`.
 *
 * @param {{ name: string, length: number }[]} files
 * @param {number[]} episodes
 * @returns {{ name: string, length: number } | null}
 */
function pickSeadexFile (files, episodes) {
  const list = Array.isArray(files) ? files : []
  if (!list.length) return null
  const allowed = new Set((episodes || []).map(Number).filter(Number.isFinite))
  const hit = list.find((file) => {
    if (isReleaseExtraTitle(file?.name)) return false
    const explicit = explicitEpisodeFromTitle(file?.name)
    return explicit && allowed.has(explicit.episode)
  })
  if (hit?.name) return hit
  return list[0]?.name ? list[0] : null
}

/**
 * Bytes the row's *title* stands for.
 *
 * SeaDex publishes per-file lengths for the whole torrent, and `pickSeadexFile` names the
 * row after one file inside it. Summing every file then contradicted that title: the row
 * parses as a single episode (`episodesCovered: 1`), so the size gate divided a whole
 * season's bytes by one and banded a 1.4 GB WEB episode as an 86 GiB remux — measured on
 * `[LostYears] Frieren - S01E04`, `[sam] Hunter x Hunter - NCED 01v2` (68 GiB for an ED)
 * and six more rows in the same probe. Every one of them was then demoted for a size it
 * did not have.
 *
 * Per-episode bytes is the metric the whole pipeline uses, so the picked file's own length
 * is the honest figure. Sum only when the title covers the torrent — one file, or none
 * picked at all. A named file with no published length is left unknown rather than
 * guessed; `curatedSize.js` can still read it out of the `.torrent`.
 *
 * @param {{ name: string, length: number }[]} files
 * @param {{ name: string, length: number } | null} picked
 * @returns {number}
 */
export function seadexRowSize (files, picked) {
  const list = Array.isArray(files) ? files : []
  if (list.length > 1 && picked) {
    const bytes = Number(picked.length)
    return Number.isFinite(bytes) && bytes > 0 ? bytes : 0
  }
  return torrentSizeFromSeadexFiles(list)
}

/** How many spellings a Newznab miss is worth. Escalation only — 1 request when the
 * first answer is usable, which is the normal case. */
const MAX_NEWZNAB_TITLES = 3

/**
 * Distinct title spellings, best first.
 * @param {import('./types.js').GrabTarget} target
 * @returns {string[]}
 */
/**
 * The TsukiHime requests to try, in order, until one returns something.
 *
 * Its id endpoints answer 404 for anything it has not mapped — and an obscure entry is
 * exactly the kind it has not mapped, which is also exactly the kind this host is being
 * asked about, since it only runs once the anime-native hosts have come back empty. So
 * the id ladder alone silently contributes nothing on the entries it was escalated to
 * for: `Gintama: Dai Hanseikai` and `Lupin III 3DCG` both audited as "nothing exists on
 * any index" while sitting in TsukiHime's own text search the whole time. The IPC handler
 * already accepted a `q`; nothing ever passed one.
 *
 * Pure, and exported, so the ordering is testable without a bridge — the id lookups must
 * still go first, because a text query cannot tell two entries of a franchise apart.
 *
 * @param {import('./types.js').GrabTarget} target
 * @param {{ ep?: number, nsfwMode?: string }} ctx
 * @returns {Array<Record<string, any>>}
 */
export function tsukihimeRequestLadder (target, ctx = {}) {
  // Genre-Hentai only — adult-non-hentai (Redo of Healer) is still SFW-index content.
  const adult = ctx.nsfwMode === 'hentai'
  const episode = ctx.ep || target?.nextEpisode
  /** @type {Array<Record<string, any>>} */
  const out = []
  if (target?.anilistId) out.push({ anilistId: target.anilistId, episode, adult })
  if (target?.anidbAid) out.push({ anidbAid: target.anidbAid, episode, adult })
  const q = titleQueries(target)[0]
  if (q) out.push({ q, adult })
  return out
}

export function titleQueries (target) {
  const seen = new Set()
  /** @type {string[]} */
  const out = []
  for (const raw of [
    target.title,
    target.english,
    target.displayTitle,
    ...(target.rawSearchTitles || []),
    ...(target.searchQueries || []),
    ...(target.titles || []),
    target.displayTitle
  ]) {
    const t = String(raw || '').trim()
    if (!t) continue
    const key = t.toLowerCase().replace(/[^a-z0-9]+/g, '')
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(t)
    if (out.length >= MAX_NEWZNAB_TITLES) break
  }
  return out
}

/**
 * Alternatives allowed in one alternation. The archive's busiest show has ten groups and
 * only two shows exceed eight, so this loses nothing while still bounding a query that
 * competes against nyaa's 75-row cap.
 */
const MAX_FOLLOWUP_GROUPS = 10

/** Extra single-group phrase queries per show, for names an alternation cannot carry. */
const MAX_PHRASE_QUERIES = 8

/**
 * Formats worth re-asking the adult tracker about when every SFW host came back empty.
 * Adult work that AniList failed to flag is almost entirely short-form: a TV series is
 * seen by enough people that the flag gets fixed, a one-off OVA is not.
 */
const SUKEBEI_ESCALATION_FORMATS = new Set(['OVA', 'ONA', 'SPECIAL', 'MOVIE'])
/** The escalation is a long shot; it may not cost more than the search it follows. */
const SUKEBEI_ESCALATION_MAX_QUERIES = 2
/** Same reasoning for the parent-stem retry — two questions, then give up. */
const MAX_PARENT_STEM_QUERIES = 2

/**
 * A group name that can go into a nyaa alternation unquoted.
 *
 * Internal hyphens are fine — a hyphen with no spaces around it sits inside the token — so
 * `Kaleido-subs` and `Tortoise-Commie` survive, and prefix matching makes `Vodes` reach
 * `Vodes-Raws` for free.
 *
 * Anything else must not go in. Measured against live nyaa, `(Commie|Steins;Sub)` does not
 * return zero rows as one might hope; it *poisons* the query, returning 75 unrelated rows
 * (Trix, Judas, ATS) that would then be ranked as if they were results for this show. A
 * silent 0 is recoverable, 75 wrong rows are not.
 */
const followUpGroupSafe = (name) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(String(name || ''))

/**
 * Is this name worth its own request?
 *
 * A one-word phrase degrades into a prefix search on nyaa, so a two-character scrape
 * artefact like `:v` would match on its initial letters and return noise. Three alphanumeric
 * characters is the floor where the phrase identifies something.
 */
const worthPhraseQuery = (name) => (String(name || '').match(/[a-z0-9]/gi) || []).length >= 3

/**
 * Queries that reach the groups which subbed this show.
 *
 * Two shapes, because one cannot carry every name. Safe names ride a single alternation.
 * Names an alternation would corrupt get their own AND'd phrase pair — verified live,
 * `"Steins;Gate" "Steins;Sub"` returns 75 rows *all* from Steins;Sub, so the group is fully
 * recoverable and simply costs one extra request.
 *
 * This matters more than the count suggests: 81 of 794 archived groups cannot be quoted
 * unquoted, they touch 136 shows, and on 71 of those shows *every* group is such a name.
 * Dropping them outright would have meant no follow-up at all for those 71.
 *
 * @param {string} title
 * @param {string[]} groups
 * @returns {Array<{ q: string, groups: string[] }>}
 */
export function fansubFollowUpQueries (title, groups) {
  const phrase = (s) => String(s).replace(/["()|]/g, ' ').replace(/\s+/g, ' ').trim()
  const safeTitle = phrase(title)
  if (!safeTitle) return []
  const safe = groups.filter(followUpGroupSafe).slice(0, MAX_FOLLOWUP_GROUPS)
  const unquotable = groups.filter((g) => !followUpGroupSafe(g) && worthPhraseQuery(g))

  /** @type {Array<{ q: string, groups: string[] }>} */
  const specs = []
  // A quoted phrase alone returns nothing on nyaa; the trailing group is what makes it run.
  if (safe.length) specs.push({ q: `("${safeTitle}") (${safe.join('|')})`, groups: safe })
  for (const g of unquotable.slice(0, MAX_PHRASE_QUERIES)) {
    const safeGroup = phrase(g)
    if (safeGroup) specs.push({ q: `"${safeTitle}" "${safeGroup}"`, groups: [g] })
  }
  return specs
}

/**
 * Release group of a row, without waiting on anitomy.
 *
 * Wave F runs before the ranking pass, so rows are still raw host results and carry no
 * `parseObject` — reading only the parsed fields returned `''` for every row, which made the
 * "is the tier already filled?" test always say no and fired a redundant follow-up on every
 * single search. The leading bracket is the convention fansub releases actually follow, and
 * fansub releases are the only thing this needs to recognise.
 */
const releaseGroupOf = (item) => {
  const parsed = item?.parseObject?.release_group ?? item?.parsed?.releaseGroup ?? item?.releaseGroup
  if (parsed) return String(parsed)
  return String(item?.title || '').match(/^\s*[[(]\s*([^\])]+?)\s*[\])]/)?.[1] || ''
}

/**
 * Most groups one search asks for by name. Each costs one nyaa request; the archive's
 * busiest show lists ten groups, and the first ones in the list are the ones kept.
 */
export const MAX_FANSUB_FOLLOWUP_GROUPS = 6

const foldGroupKey = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '')

/**
 * A batch range: `[01-12]`, `- 01~24`, `(001-100)`, `01 to 12`. An unspaced hyphen only —
 * a spaced one is the episode separator (`Steins;Gate 0 - 04` is episode 4, not 0 to 4).
 */
const EPISODE_RANGE_RE = /(?:^|[\s[(_])(\d{1,4})(?:v\d+)?(?:-|\s*~\s*|\s+to\s+)(\d{1,4})(?:v\d+)?(?=$|[\s\])_.[(])/gi

/**
 * Does this row carry one of the wanted episodes?
 *
 * Read from the raw title, as `releaseGroupOf` is: Wave F runs before anitomy. A stated
 * single episode covers only itself; a stated range covers what it spans; a row that states
 * no episode at all (a batch, a movie) is taken to cover it — it is that group's release of
 * the show, and asking again would return the same row.
 *
 * @param {string} title
 * @param {number[]} wanted
 */
function rowCoversEpisode (title, wanted) {
  if (!wanted.length) return true
  const text = String(title || '')
  const explicit = explicitEpisodeFromTitle(text)
  if (explicit) return wanted.includes(explicit.episode)
  let sawRange = false
  for (const m of text.matchAll(EPISODE_RANGE_RE)) {
    const lo = Number(m[1])
    const hi = Number(m[2])
    // Years (`2010-2015`) are not episode ranges.
    if (!(hi > lo) || lo >= 1900 || hi - lo > 2000) continue
    sawRange = true
    if (wanted.some((ep) => ep >= lo && ep <= hi)) return true
  }
  return !sawRange
}

/**
 * Which known groups the targeted follow-up asks for.
 *
 * Owner rule (C2): fire the targeted follow-up for each known group whose episode is
 * missing. So: every group fansubdb lists for this show (`fansubGroupsForShow`, in its
 * order), minus each group whose release of a wanted episode is already among the results,
 * minus names no nyaa query can carry, deduped by folded name, capped at `cap`.
 *
 * A group that is in the pool only with *other* episodes is still asked for — the episode is
 * what is missing, not the group.
 *
 * @param {Array<string | null | undefined>} titles
 * @param {Array<{ title?: string }>} items
 * @param {number | number[] | null | undefined} episodes
 * @param {{ cap?: number }} [opts]
 * @returns {string[]}
 */
export function fansubGroupsToQuery (titles, items, episodes, opts = {}) {
  const cap = Math.max(0, Number(opts.cap ?? MAX_FANSUB_FOLLOWUP_GROUPS) || 0)
  const wanted = (Array.isArray(episodes) ? episodes : [episodes])
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0)
  /** Folded names of groups whose wanted episode is already in the pool. */
  const present = new Set()
  for (const it of items || []) {
    const key = foldGroupKey(releaseGroupOf(it))
    if (key && !present.has(key) && rowCoversEpisode(it?.title, wanted)) present.add(key)
  }
  /** @type {string[]} */
  const out = []
  const seen = new Set()
  for (const g of fansubGroupsForShow(titles)) {
    if (out.length >= cap) break
    const key = foldGroupKey(g)
    if (!key || seen.has(key)) continue
    seen.add(key)
    if (present.has(key)) continue
    if (!followUpGroupSafe(g) && !worthPhraseQuery(g)) continue
    out.push(g)
  }
  return out
}

/**
 * Wave F — ask nyaa directly for the groups that fansubbed this show.
 *
 * The reserved head slot can only promote a fansub release that some earlier wave happened
 * to return. Title queries are ordered newest-first against a 75-row cap, so on a show with
 * many re-encodes the fansub rows are exactly the ones pushed out — the tier then sits empty
 * not because no fansub exists but because nobody asked for it by name.
 *
 * Two shapes, by who is asking:
 *
 * - The search modal (`groupScope: 'modal'`), owner rule C2: one targeted query per known
 *   group whose release of the requested episode is not already among the results
 *   (`fansubGroupsToQuery`) — bounded by `MAX_FANSUB_FOLLOWUP_GROUPS`, in fansubdb's order. A
 *   person choosing between fansubs should see every group that subbed the episode.
 * - AutoGrab (everything else): once, and only when no fansub row came back at all — one
 *   combined query across the known groups. nyaa is the live bottleneck and the stop-early rule
 *   says not to keep querying once a fully preferred release is in hand; the per-group form
 *   measured 537 of 9,262 replayed shows asking nyaa something new (bacc5a12 affected-ids replay).
 *
 * @param {import('./types.js').NyaaItem[]} items
 * @param {import('./types.js').GrabTarget} target
 * @param {any} ctx
 * @returns {Promise<{ items: import('./types.js').NyaaItem[], specs: Array<{ q: string, groups: string[] }>, skipped?: string }>}
 */
export async function fetchFansubFollowUp (items, target, ctx) {
  const perGroup = target?.groupScope === 'modal'
  if (!perGroup && items.some((it) => isFansubGroup(releaseGroupOf(it)))) {
    return { items: [], specs: [], skipped: 'tier_filled' }
  }
  const titles = [target.displayTitle, ...(target.titles || [])]
  const known = fansubGroupsForShow(titles)
  if (!known.length) return { items: [], specs: [], skipped: 'no_known_groups' }

  let missing = known
  if (perGroup) {
    const allowed = allowedSearchEpisodes(target)
    const episodes = allowed.length ? allowed : [Number(target.nextEpisode)]
    missing = fansubGroupsToQuery(titles, items, episodes)
    if (!missing.length) return { items: [], specs: [], skipped: 'tier_filled' }
  }

  const title = titleQueries(target)[0]
  if (!title) return { items: [], specs: [], skipped: 'no_title' }

  // The modal asks one query per group, so each gets nyaa's whole 75-row page to itself;
  // AutoGrab asks the known groups together, as before.
  const specs = perGroup
    ? missing.flatMap((g) => fansubFollowUpQueries(title, [g]))
    : fansubFollowUpQueries(title, known)
  if (!specs.length) return { items: [], specs: [], skipped: 'no_usable_query' }

  const gap = Math.max(0, Number(ctx?.requestGapMs) || 0)
  const started = Date.now()
  if (ctx?.answerDriven === true) {
    // Answer-driven (strict benchmark): every spec is asked and every answer used, in order.
    // No deadline rides on the requests and none cuts the loop. A search its transport could
    // not get served lands in the cascade's `nyaaHealth` and ends the follow-up, as in the app.
    /** @type {import('./types.js').NyaaItem[]} */
    let answered = []
    for (const [i, spec] of specs.entries()) {
      if (i > 0 && gap) await pacingOf(ctx).sleep(gap)
      if (nyaaFailed(ctx)) break
      const hit = await askNyaa(ctx, 'searchNyaa', spec.q, { domain: 'nyaa.si', category: '1_2' }, 'fansub-followup', () => false)
      if (hit == null) {
        debug('fansub follow-up failed', spec.groups)
        continue
      }
      console.log(`[cascade] fansub follow-up groups=${spec.groups.join(',')} → ${hit.length}`)
      if (hit.length) answered = mergeByHash(answered, hit)
    }
    return { items: answered.slice(), specs, timedOut: false, ms: Date.now() - started }
  }
  const deadlineAt = ctx?.deadlineAt ?? started + hostBudget('nyaa',
    Number(ctx?.hostTimeoutMs) || Number(ctx?.seasonalSettings?.hostTimeoutMs) || DEFAULT_HOST_TIMEOUT_MS)
  const deadlineExpired = () => Date.now() >= deadlineAt
  /** @type {import('./types.js').NyaaItem[]} */
  let found = []
  const runQueries = async () => {
    for (const [i, spec] of specs.entries()) {
      if (i > 0 && gap) await pacingOf(ctx).sleep(gap)
      // A failed nyaa search ends the follow-up: the show is deferred anyway.
      if (deadlineExpired() || nyaaFailed(ctx)) break
      // The deadline bounds the client's retries (nyaaRetry.js); a failure lands in the
      // cascade's `nyaaHealth`, and one still open at the deadline is settled there.
      const hit = await askNyaa(ctx, 'searchNyaa', spec.q, { domain: 'nyaa.si', category: '1_2', deadlineAt },
        'fansub-followup', deadlineExpired)
      if (hit == null) {
        debug('fansub follow-up failed', spec.groups)
        continue
      }
      console.log(`[cascade] fansub follow-up groups=${spec.groups.join(',')} → ${hit.length}`)
      if (hit.length) found = mergeByHash(found, hit)
    }
  }
  let timedOut = false
  try {
    await withHostTimeout(runQueries(), Math.max(1, deadlineAt - started), 'nyaa')
    timedOut = deadlineExpired()
  } catch (e) {
    if (e?.code !== 'HOST_TIMEOUT') throw e
    timedOut = true
  }
  return { items: found.slice(), specs, timedOut, ms: Date.now() - started }
}

/**
 * Newznab (ameNZB / aninzb) with a title escalation.
 *
 * The two indexers answer the same request very differently, and neither is wrong to
 * ask this way: ameNZB honours `anime_id` (a bogus id returns nothing, a real one
 * returns exactly that show), while aninzb ignores it outright and serves its latest
 * rows, so there `q` is the entire query. Sending one title therefore covers ameNZB
 * fully but leaves aninzb depending on whether the first spelling happens to be the one
 * the release used. Retrying with the next spelling on an empty answer fixes that for
 * whichever indexer needed it, without either being named here.
 *
 * @param {'amenzb' | 'aninzb'} indexer
 * @param {import('./types.js').GrabTarget} target
 * @param {any} ctx
 */
async function fetchNewznab (indexer, target, ctx) {
  // ameNZB Hentai cat is for genre-Hentai only — adult TV on Nyaa must not be forced here.
  const cat = ctx.nsfwMode === 'hentai' ? 'Hentai' : undefined
  // Each indexer gets its own key only.
  const apikey = indexerApiKey(ctx.usenet, indexer) || undefined
  const queries = titleQueries(target)
  const gap = Math.max(0, Number(ctx.requestGapMs) || 0)

  for (let i = 0; i < Math.max(1, queries.length); i++) {
    if (i > 0 && gap) await pacingOf(ctx).sleep(gap)
    if (Number.isFinite(ctx.deadlineAt) && Date.now() >= ctx.deadlineAt) break
    const res = await SEASONAL.searchNewznab({
      indexer,
      apikey,
      animeId: target.anidbAid,
      q: queries[i] || '',
      cat
    })
    if (res?.code === 100 || /error 100|IP not pinned/i.test(res?.error || '')) {
      const err = new Error(res.error || 'ameNZB API key invalid or IP not pinned')
      err.code = 100
      throw err
    }
    // The day's budget for this indexer is spent (usenetIndexers.js): a failed host for this search, asked again after 00:00 UTC.
    if (res?.code === INDEXER_DAILY_LIMIT) throw Object.assign(new Error(res.error || INDEXER_DAILY_LIMIT), { code: INDEXER_DAILY_LIMIT })
    const items = res?.items || []
    if (items.length) return items
  }
  return []
}

/**
 * Nyaa/Sukebei: baseline-style title OR (1–2 HTTP), then filter with anitomy.
 * Dashed-ep OR first; bare titles if nothing acceptable; absolute dashed when mapped.
 * @param {import('./types.js').GrabTarget} target
 * @param {any} ctx
 * @param {{ domain: string, category: string }} trackerOpts
 * @returns {Promise<import('./types.js').NyaaItem[]>}
 */
async function fetchTracker (target, ctx, trackerOpts) {
  const querySettings = ctx.seasonalSettings || {}
  const specs = buildSearchQueries(target, querySettings, { wave: 'or' })
  const mergeAll = ctx.mergeAllQueries !== false
  const gap = Math.max(0, Number(ctx.requestGapMs) || 0)
  const deadlineExpired = () => Number.isFinite(ctx.deadlineAt) && Date.now() >= ctx.deadlineAt
  /**
   * The host deadline rides on every search: it bounds the client's retries with backoff
   * (nyaaRetry.js `nyaaSearchWithRetry`), so a failing nyaa.si gives up in time for this ladder
   * to report it. A search that still fails is recorded (`askNyaa`), never read as "no rows".
   */
  const rssOpts = {
    ...trackerOpts,
    ...(Number.isFinite(ctx.deadlineAt) ? { deadlineAt: ctx.deadlineAt } : {})
  }
  /** @param {'searchNyaa' | 'searchNyaaTop'} method @param {string} q @param {any} opts @param {string} role */
  const ask = (method, q, opts, role) => askNyaa(ctx, method, q, opts, role, deadlineExpired)
  /**
   * Every ladder stops once any nyaa search has failed after its retries. AutoGrab defers the
   * show to the next poll anyway (`createNyaaHealth`), and the modal lists what it has: further
   * queries would each retry a nyaa that is already failing (the Electron host gate also fails
   * them at once for a while, nyaaRetry.js `createNyaaHostGate`).
   */
  const halted = () => deadlineExpired() || nyaaFailed(ctx)

  /** @type {Array<{ q: string, role: string, count: number }>} */
  const queryHits = []
  /** @type {import('./types.js').NyaaItem[]} */
  let merged = []

  /**
   * Mirror everything merged so far into the caller's sink. This host runs a serial
   * ladder that can outlive its timeout, and without this the rows already fetched are
   * discarded — the requests are paid for either way, so dropping them buys nothing.
   */
  const publishPartial = () => {
    if (!Array.isArray(ctx.partial)) return
    ctx.partial.length = 0
    ctx.partial.push(...merged)
  }

  /**
   * A response of exactly this many rows is nyaa telling us it truncated: the feed cap
   * is applied after ordering, so the rows beyond it are unreachable over RSS at any
   * query length. It is the only truncation signal the endpoint gives.
   */
  const NYAA_FEED_CAP = 75

  /** Specs that came back truncated, drained as their own pooled pass. */
  /** @type {Array<{ q: string, role: string }>} */
  const saturatedSpecs = []

  /**
   * Re-run a saturated query seeder-sorted over the HTML listing. RSS is newest-first
   * and ignores `s=`, so on a saturated query the two orderings expose disjoint slices
   * of the same result set — the merge is a strict superset of either. Only saturated
   * queries are worth the second request; anything shorter already returned everything.
   * @param {{ q: string, role: string }} spec
   */
  const escalateSaturated = async (spec) => {
    if (halted()) return 0
    if (typeof SEASONAL.searchNyaaTop !== 'function') return 0
    try {
      const hit = await ask('searchNyaaTop', spec.q, rssOpts, `top_${spec.role}`)
      if (!hit?.length) return 0
      const before = merged.length
      merged = mergeByHash(merged, hit)
      const added = merged.length - before
      console.log(`[cascade] nyaa top-seeded role=${spec.role} → ${hit.length} rows, +${added} new`)
      return added
    } catch (e) {
      debug('searchNyaaTop failed', spec.role, e)
      return 0
    }
  }

  /**
   * @param {{ q: string, role: string, wave?: string }} spec
   */
  const runOne = async (spec) => {
    if (halted()) return 0
    try {
      const hit = await ask('searchNyaa', spec.q, rssOpts, spec.role)
      if (deadlineExpired()) return 0
      const count = hit?.length || 0
      if (count) {
        const preview = spec.q.length > 80 ? `${spec.q.slice(0, 80)}…` : spec.q
        console.log(`[cascade] nyaa hit q="${preview}" role=${spec.role} → ${count}`)
      } else {
        debug(`nyaa miss role=${spec.role}`)
      }
      queryHits.push({ q: spec.q, role: spec.role, count })
      if (hit?.length) merged = mergeByHash(merged, hit)
      // Breadth mode pays for the second ordering on every truncated query — the user
      // is reading a list and every extra group is a real choice. AutoGrab holds off
      // until the pool is genuinely unusable, so the common case stays one request.
      //
      // Queued, not awaited: escalating inline makes a saturated spec cost its worker two
      // serial round-trips, so one slow spec stalls a quarter of the pool. Collected here
      // and drained as its own pooled pass, the escalations overlap each other instead.
      if (count >= NYAA_FEED_CAP && ctx.listAll) saturatedSpecs.push(spec)
      publishPartial()
      return count
    } catch (e) {
      debug('searchNyaa failed', spec.role, e)
      queryHits.push({ q: spec.q, role: spec.role, count: 0 })
      return 0
    }
  }

  /**
   * `runOne`'s bookkeeping for an answer already in hand (answer-driven breadth only), with
   * no deadline check: the answer was asked for, so it is used. A search its transport could
   * not get served is recorded in the cascade's `nyaaHealth` (in query order), as `askNyaa`
   * records it.
   * @param {{ q: string, role: string }} spec
   * @param {{ r?: any, e?: any } | undefined} answer
   */
  const settleAnswer = (spec, answer) => {
    const r = answer?.r
    if (!answer || Object.hasOwn(answer, 'e') || (!Array.isArray(r) && r?.ok === false)) {
      const error = String(answer?.e?.message || answer?.e || r?.error || 'searchNyaa failed')
      debug('searchNyaa failed', spec.role, error)
      if (!/^(?:host|cascade)_deadline_aborted\b/.test(error)) {
        noteNyaaFailure(ctx, { host: String(rssOpts.domain || '').includes('sukebei') ? 'sukebei' : 'nyaa', role: spec.role, q: spec.q, error })
      }
      queryHits.push({ q: spec.q, role: spec.role, count: 0 })
      return 0
    }
    const hit = Array.isArray(r) ? r : (r?.items || null)
    const count = hit?.length || 0
    if (count) {
      const preview = spec.q.length > 80 ? `${spec.q.slice(0, 80)}…` : spec.q
      console.log(`[cascade] nyaa hit q="${preview}" role=${spec.role} → ${count}`)
    } else {
      debug(`nyaa miss role=${spec.role}`)
    }
    queryHits.push({ q: spec.q, role: spec.role, count })
    if (hit?.length) merged = mergeByHash(merged, hit)
    if (count >= NYAA_FEED_CAP && ctx.listAll) saturatedSpecs.push(spec)
    publishPartial()
    return count
  }

  if (!specs.length) {
    if (ctx.queryHitLog && Array.isArray(ctx.queryHitLog)) ctx.queryHitLog.push(...queryHits)
    return merged
  }

  if (!mergeAll) {
    for (let i = 0; i < specs.length; i++) {
      if (i > 0 && gap) await pacingOf(ctx).sleep(gap)
      if (halted()) break
      await runOne(specs[i])
      if (merged.length) {
        if (ctx.queryHitLog && Array.isArray(ctx.queryHitLog)) ctx.queryHitLog.push(...queryHits)
        return merged
      }
    }
    if (ctx.queryHitLog && Array.isArray(ctx.queryHitLog)) ctx.queryHitLog.push(...queryHits)
    return merged
  }

  const ledgerOpts = { ...(ctx.ledger || {}) }
  // Not the `rankingSettings` relaxation — this one only waives trust, and only to answer
  // "is there anything here at all?" when deciding whether to escalate the ladder. Named
  // apart from `acceptSettings` because "soft settings" already meant two different things
  // in this pipeline and a reader had no way to tell which one this was.
  const ladderProbeSettings = {
    ...(ctx.seasonalSettings || {}),
    allowUntrustedDownloads: true
  }
  // `stopOnDeliverable` (pick.js `hasAcceptableRelease`): the ladder stops only on a release the user's own settings accept.
  if (ledgerOpts.stopOnDeliverable === true) ledgerOpts.userSettings = ctx.seasonalSettings || {}

  // Episode, title-only pack, and alternate-head queries contribute different releases.
  // Complete the OR set for AutoGrab as well: the first response is not necessarily the
  // best pick. The shared host deadline bounds the whole search, including fallbacks.
  const listAll = !!ctx.listAll || !!ctx.pickBest
  // Stop the ladder on an actual episode, not on anything that merely satisfies the
  // target. A batch does satisfy it — packs are eligible everywhere now — but stopping
  // there strands the later specs, and those are exactly the ones that reach a single:
  // `or_episode_head` carries the unmarked sequel spelling scene groups actually use
  // ("Psycho-Pass 2 - 01"), which `or_episode` drops in favour of "2nd Season"/"S2".
  const stillSearching = { requireSingle: true }
  debug('nyaa OR wave', specs.map((s) => s.role))
  let acceptable = false

  if (listAll && specs.length > 1) {
    // AutoGrab needs all query shapes to rank the pool. Preserve its pacing while
    // overlapping at most two requests; adding a gap AFTER every response routinely
    // exhausted the 15-second host budget on healthy 2–4 second RSS requests.
    const concurrency = gap ? 2 : NYAA_BREADTH_CONCURRENCY
    console.log(`[cascade] nyaa OR breadth ×${specs.length}, concurrency=${concurrency}, start-gap=${gap}ms → ${specs.map((s) => s.role).join(',')}`)
    if (ctx.answerDriven === true) {
      // Answer-driven: the same paced requests, merged in query order rather than completion
      // order, so two runs over the same answers build the same pool even when the two
      // in-flight requests finish the other way round.
      /** @type {Array<{ r?: any, e?: any }>} */
      const answers = new Array(specs.length)
      await runPooled(specs.map((_, index) => index), concurrency, async (index) => {
        try {
          answers[index] = { r: await SEASONAL.searchNyaa(specs[index].q, rssOpts) }
        } catch (e) {
          answers[index] = { e }
        }
      }, gap, pacingOf(ctx))
      for (const [index, spec] of specs.entries()) settleAnswer(spec, answers[index])
    } else {
      await runPooled(specs, concurrency, runOne, gap, pacingOf(ctx))
    }
    if (saturatedSpecs.length) {
      // The HTML listing is 5–10× slower than RSS — measured 4.6s and 7.2s against
      // 124–633ms for the same queries over the feed. Nyaa renders a full page where the
      // feed is a compact XML blob. That makes escalation worth starting only when there
      // is time to finish it: firing a 7s request into 1s of remaining budget spends the
      // request, blows the host deadline, and returns nothing the merge can use.
      const left = typeof ctx.deadlineAt === 'number' ? ctx.deadlineAt - Date.now() : Infinity
      if (left < NYAA_TOP_MIN_BUDGET_MS) {
        console.log(`[cascade] nyaa top-seeded pass skipped — ${Math.max(0, left)}ms left, needs ~${NYAA_TOP_MIN_BUDGET_MS}ms`)
      } else {
        console.log(`[cascade] nyaa top-seeded pass ×${saturatedSpecs.length} → ${saturatedSpecs.map((s) => s.role).join(',')}`)
        await runPooled(saturatedSpecs.splice(0), concurrency, async (spec) => {
          if (typeof ctx.deadlineAt === 'number' && Date.now() > ctx.deadlineAt) return
          await escalateSaturated(spec)
          publishPartial()
        }, gap, pacingOf(ctx))
      }
    }
  } else {
    await runOne(specs[0])
    acceptable = !listAll &&
      await hasAcceptableRelease(merged, target, ladderProbeSettings, ledgerOpts, stillSearching)

    for (let i = 1; i < specs.length && !acceptable; i++) {
      if (gap) await pacingOf(ctx).sleep(gap)
      if (halted()) break
      console.log(`[cascade] nyaa OR ${listAll ? 'breadth' : 'escalate'} → ${specs[i].role}`)
      await runOne(specs[i])
      acceptable = !listAll &&
        await hasAcceptableRelease(merged, target, ladderProbeSettings, ledgerOpts, stillSearching)
    }
  }

  // Hybrid miss-fallback: 2–3 serial cheap stems when OR found nothing acceptable.
  // Breadth mode still only pays for these on a genuine miss. The hybrid gate is the
  // plain question — a pack in hand is enough to skip a second family of queries.
  if (halted()) return merged
  acceptable = await hasAcceptableRelease(merged, target, ladderProbeSettings, ledgerOpts)

  // Before spending a new family of queries, drain the ones we already know were
  // truncated. A saturated query that produced nothing acceptable is the strongest
  // evidence we have that the match is real but sat below the cap — re-reading it
  // seeder-first is cheaper than the hybrid stems and hits a different failure mode.
  if (!acceptable && !ctx.listAll) {
    for (const hitLog of queryHits.filter((h) => h.count >= NYAA_FEED_CAP)) {
      if (gap) await pacingOf(ctx).sleep(gap)
      if (halted()) break
      await escalateSaturated(hitLog)
      publishPartial()
      acceptable = await hasAcceptableRelease(merged, target, ladderProbeSettings, ledgerOpts)
      if (acceptable) break
    }
  }

  if (!acceptable && !halted()) {
    const hybrid = buildSearchQueries(target, querySettings, { wave: 'hybrid' })
      .filter((s) => s?.q && !specs.some((o) => o.q === s.q))
    if (hybrid.length) {
      console.log(`[cascade] nyaa hybrid fallback → ${hybrid.map((s) => s.role).join(',')}`)
      for (const spec of hybrid) {
        if (gap) await pacingOf(ctx).sleep(gap)
        if (halted()) break
        await runOne({ q: spec.q, role: `hybrid_${spec.role}`, wave: 'hybrid' })
        acceptable = await hasAcceptableRelease(merged, target, ladderProbeSettings, ledgerOpts)
        if (acceptable) break
      }
    }
  }


  // Absolute last resort: retry against the all-anime category when English-translated
  // found nothing. Query ladder is shared with the audit harness
  // (`buildLanguageFallbackQueries`) so coverage numbers match what AutoGrab can grab.
  if (!acceptable && trackerOpts.category === '1_2') {
    for (const { q, role } of buildLanguageFallbackQueries(target, specs)) {
      if (gap) await pacingOf(ctx).sleep(gap)
      if (halted()) break
      try {
        const rows = await ask('searchNyaa', q, { ...rssOpts, category: '1_0' }, role)
        const seen = new Set(merged.map((it) => it.infoHash || it.guid || it.title))
        const fresh = tagSourceBucket(
          (rows || []).filter((it) => !seen.has(it.infoHash || it.guid || it.title))
        )
        if (fresh.length) {
          const foreignCount = fresh.filter((it) => it.fallbackLanguage).length
          console.log(
            `[cascade] nyaa language fallback → ${foreignCount} non-English row(s)` +
            (fresh.length > foreignCount ? `, ${fresh.length - foreignCount} English` : '')
          )
          queryHits.push({ q, role, count: fresh.length })
          merged = mergeByHash(merged, fresh)
          publishPartial()
          break
        }
      } catch (e) {
        debug('language fallback failed', e)
      }
    }
  }

  // Parent-stem last resort. Only on a *completely* empty result — not merely "nothing
  // acceptable" — because a reduced stem is a lead rather than a hit: `Douluo Dalu` finds
  // the main series, which may or may not hold the special the target wants. When rows did
  // come back, dragging the franchise in on top of them buys noise. When none did, the
  // AniList title is simply longer than anything the scene ever typed, and this is the
  // only question left to ask.
  if (merged.length === 0) {
    const stems = parentSearchStems(target.titles || []).slice(0, MAX_PARENT_STEM_QUERIES)
    for (const stem of stems) {
      if (gap) await pacingOf(ctx).sleep(gap)
      if (halted()) break
      try {
        // Unparenthesised phrase, the `or_bare` shape. The parentheses are not optional
        // styling: nyaa returns zero rows for a parenthesised group of phrases with
        // nothing AND'd after it, so `("stem")` would silently find nothing.
        const q = `"${stem.replace(/"/g, '')}"`
        const rows = await ask('searchNyaa', q, rssOpts, 'or_parent_stem')
        if (!rows?.length) continue
        console.log(`[cascade] nyaa parent-stem "${stem}" → ${rows.length} row(s)`)
        queryHits.push({ q, role: 'or_parent_stem', count: rows.length })
        merged = mergeByHash(merged, rows)
        break
      } catch (e) {
        debug('parent-stem fallback failed', stem, e)
      }
    }
    publishPartial()
  }

  // Sukebei escalation. Host routing sends a show to the adult tracker only when AniList
  // flags it `isAdult` or tags it Hentai, which makes that one flag a single point of
  // failure: the flag is community-maintained and routinely missing on exactly the
  // obscure OVAs that live nowhere else. Those entries then audit as "nothing exists on
  // any index" while their only release sits on sukebei — measured on a sample of 36
  // `no_index_hits`, four were there and reachable.
  //
  // Escalation, not routing: it runs only after every SFW query has come back with
  // nothing acceptable, so a correctly-flagged SFW show pays no extra request. Still
  // gated on the *user's* preference — this widens where we look for a show they already
  // asked for, and never overrides `adult: 'none'`.
  if (
    !acceptable &&
    trackerOpts.domain === 'nyaa.si' &&
    // The adult preference lives on the global settings, not the seasonal ones — same
    // place `classifyNsfwMode` reads it from when it routes hosts in the first place.
    (appSettings.value || {}).adult === 'hentai' &&
    SUKEBEI_ESCALATION_FORMATS.has(String(target.format || '').toUpperCase())
  ) {
    for (const spec of specs.slice(0, SUKEBEI_ESCALATION_MAX_QUERIES)) {
      if (gap) await pacingOf(ctx).sleep(gap)
      if (halted()) break
      try {
        const rows = await ask('searchNyaa', spec.q, { ...rssOpts, domain: 'sukebei.nyaa.si', category: '1_1' }, `sukebei_${spec.role}`)
        if (!rows?.length) continue
        const seen = new Set(merged.map((it) => it.infoHash || it.guid || it.title))
        const fresh = rows
          .filter((it) => !seen.has(it.infoHash || it.guid || it.title))
          .map((it) => ({ ...it, host: 'sukebei' }))
        if (!fresh.length) continue
        console.log(`[cascade] sukebei escalation role=${spec.role} → ${fresh.length} row(s)`)
        queryHits.push({ q: spec.q, role: `sukebei_${spec.role}`, count: fresh.length })
        merged = mergeByHash(merged, fresh)
        publishPartial()
        break
      } catch (e) {
        debug('sukebei escalation failed', spec.role, e)
      }
    }
  }
  if (ctx.queryHitLog && Array.isArray(ctx.queryHitLog)) {
    ctx.queryHitLog.push(...queryHits)
  }
  return merged
}
