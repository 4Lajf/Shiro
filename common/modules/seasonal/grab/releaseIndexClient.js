/**
 * The hosted release index's client (owner 2026-11-01, "yeah we would like to build that"; 2026-11-02, "The app should relay only
 * on our api"): the index's answer for a target's (AniList id, episode), its `POST /rank` lists (the modal, AutoGrab) and nothing
 * else (titles are the app's own). The answer's rows are AutoGrab's served rows (`releaseIndexSearch.js`); the app searches nothing when the index is down.
 *
 * Reads are the index server's per-episode files: `/anime/anilist/{id}/{ep}.json`, the episode's entry flattened (releases,
 * possiblyInaccurate, answer with privatelyAvailable and its pool ref; header fields the app ignores). A 404 means the episode was
 * never judged: the app asks for it (`POST /requests`); the server answers it at once (200) or queues it and names the same
 * per-episode file to read again and when (202 `poll`, `retryAfterSeconds`). The whole-show file is not read.
 *
 * Also: the index's instant events (`latest.json`, `releaseIndexEvents.js`), and the shared seeder counts: a count the app measured
 * is posted to the index, and an answer lists the latest count anyone posted (`seedersShared`).
 *
 * The base URL comes from the seasonal settings (`releaseIndex.url`); empty: nothing is connected.
 */
import { writable } from 'simple-store-svelte'
import { setReleaseIndexCandidateSource } from './releaseIndexSearch.js'
import { connectReleaseIndexEvents } from './releaseIndexEvents.js'

// Default schedule/delay metadata origin: empty (decommissioned hosted server). Schedule/delay metadata
// is only fetched when the viewer connects a custom server URL in Settings -> Extensions.
export const METADATA_DEFAULT_URL = ''
// Default custom release source URL: empty on a fresh install so Shiru connects to no release index
// until the viewer explicitly sets `releaseIndexUrl` in Settings -> Extensions (HTTPS or localhost only).
export const RELEASE_INDEX_DEFAULT_URL = ''
// How long one read of the index waits (a per-episode file, an existence check) before it counts as an outage. Measured on the live
// server 2026-11-06 (14:5xZ, .local/jobs/sa06-latency-2026-11-06.jsonl): episode files p90 0.22 s, max 0.27 s (n 40); existence
// checks, each a live Nyaa recheck, p90 3.2 s, max 3.7 s (n 12).
export const RELEASE_INDEX_TIMEOUT_MS = 8000
// A mirrors lookup asks Anime Tosho live when the server has no cached answer, and the server puts no limit on it: measured p50 5.4 s,
// p90 11.9 s, max 17.3 s (n 8, none cached), so 2 of 8 ran past the 8 s read limit and the dialog said "unavailable" while the
// server was still answering. It waits as long as a slow Anime Tosho lookup takes, with room.
export const RELEASE_INDEX_MIRRORS_TIMEOUT_MS = 30_000
// An answer is reused this long (a new episode's answers arrive as events in between).
export const RELEASE_INDEX_TTL_MS = 10 * 60 * 1000
// An episode asked for is not asked again within this long (the index answers a repeat within 10 minutes from its queue).
export const RELEASE_INDEX_REQUEST_GAP_MS = 10 * 60 * 1000
// Every seeder count the app measures is sent (owner 2026-11-02: "always send the data if it has it already"; the index moves to
// the owner's server, so no per-day request cap applies): gathered for a moment so one scrape's counts leave together.
export const RELEASE_INDEX_SHARE_EVERY_MS = 2000
export const RELEASE_INDEX_SHARE_MAX = Infinity
// `POST /rank` runs the server's cascade and walk for the request: it answers within its own 60 s cap (504 past it), so the app waits
// a little longer than that before it calls the server unreachable. Measured 2026-11-06: p50 6.2 s, p90 24.6 s, max 30.3 s (n 14).
export const RELEASE_INDEX_RANK_TIMEOUT_MS = 70_000
// A 503 whose retry-after is at most this is the server saying "come back shortly" (its served build is loading: 30 s), not its
// publish guard's refusal (an hour): busy, asked again after the retry-after it states.
export const BUSY_RETRY_MAX_SECONDS = 300
// A 429 on a read of an episode file is the server saying "too many requests", not that it is down. Since 2026-11-11 a read of an
// episode the server has not judged and has not queued counts against the caller's allowance (40 at once, 20 a minute), so a
// viewer with more waited-for episodes than that meets it at every start. The read waits the `retry-after` the server states
// (3 s when it states none: one read's worth of that allowance; never longer than a minute) and is made again, at most this many
// times in all. Still refused then: the episode is "busy", never an outage.
export const READ_BUSY_TRIES = 3
export const READ_BUSY_MAX_WAIT_MS = 60_000
export const READ_BUSY_DEFAULT_WAIT_MS = 3000

/**
 * The base URL of a setting, or '' (no trailing slash). Only https, or plain http to this computer (localhost, 127.x.x.x, [::1]).
 * Over plain http to anywhere else, anyone on the network in between could read what is asked and answer in the server's place,
 * and the answer says which releases are downloaded: such an address is not used (security audit 2026-11-11).
 */
export function releaseIndexBase (url) {
  const s = String(url || '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\/[^\s/]+/i.test(s)) return ''
  let address = null
  try { address = new URL(s) } catch { return '' }
  if (address.protocol === 'https:') return s
  const host = address.hostname.toLowerCase()
  return host === 'localhost' || host.endsWith('.localhost') || /^127(?:\.\d{1,3}){3}$/.test(host) || host === '[::1]' ? s : ''
}

// An episode's published `.list.json` is reused briefly in memory so changing preferences or resolution in the modal re-orders
// locally with zero network calls, while Refresh (`fresh: true`) or expiry revalidates with `If-None-Match` (ETag) instead of
// keeping stale 10-minute `/rank` replies.
export const LIST_FILE_CACHE_TTL_MS = 2 * 60 * 1000
// A 404 on `.list.json` (an older catalog episode not yet converted on the server) is remembered briefly so opening it again
// skips the wasted 404 round-trip before falling back; Refresh (`fresh: true`), `forget()`, or a later `POST /rank` clears it.
export const LIST_FILE_MISS_TTL_MS = 5 * 60 * 1000
const LIST_FILES_KEPT = 60

/** The index's file of one episode. @param {string | number} id @param {string | number} ep */
export const episodePath = (id, ep) => `/anime/anilist/${id}/${ep}.json`
/** The episode's prebuilt list (`rankFile`). */
export const rankFilePath = (id, ep) => `/anime/anilist/${id}/${ep}.rank.json`
/** The episode's ONE published list (owner 2026-11-12: the app orders and filters it itself): every release found, with its facts. */
export const listFilePath = (id, ep) => `/anime/anilist/${id}/${ep}.list.json`

const keyOf = (target) => {
  const id = Number(target?.anilistId)
  const ep = Number(target?.nextEpisode)
  return Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(ep) && ep > 0 ? `${id}:${ep}` : null
}

/**
 * @param {{ base: string, fetch?: typeof fetch, timeoutMs?: number, mirrorsTimeoutMs?: number, ttlMs?: number, now?: () => number,
 *   schedule?: (fn: () => void, ms: number) => any, pause?: (ms: number) => Promise<void> }} o `schedule`: the timer of the
 *   re-read after a request (tests run it at once); `pause`: the wait a busy server asks for before a read is made again
 */
export function createReleaseIndexClient ({ base, fetch: fetchImpl = globalThis.fetch, timeoutMs = RELEASE_INDEX_TIMEOUT_MS, mirrorsTimeoutMs = RELEASE_INDEX_MIRRORS_TIMEOUT_MS, ttlMs = RELEASE_INDEX_TTL_MS, now = Date.now, schedule = (fn, ms) => setTimeout(fn, ms), pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  /** @type {Map<string, { at: number, releases: any[] }>} */
  const answers = new Map()
  /** @type {Map<string, { body: any, etag: string | null, at: number }>} cached `.list.json` files per `${id}:${ep}` */
  const listFiles = new Map()
  /** @type {Map<string, number>} `${id}:${ep}` -> when `.list.json` returned 404 */
  const listFileMisses = new Map()
  /** @type {Map<string, Promise<any | null>>} `${id}:${ep}` -> in-flight `.list.json` read */
  const listFileInFlight = new Map()
  /** @type {Map<string, Promise<void>>} by `${id}:${ep}`: the episode file being read */
  const inFlight = new Map()
  /** @type {Map<string, number>} `${id}:${ep}` -> when the episode was asked for */
  const requested = new Map()
  // The episodes whose last ask failed. Nothing pauses after a failure (owner 2026-11-02): the next search asks again.
  /** @type {Set<string>} */
  const failed = new Set()
  // The episodes whose last read the server still refused as "too many requests" after the app's waits: not an outage.
  /** @type {Set<string>} */
  const busy = new Set()
  /** Until when the server asked not to be read (its last 429's `retry-after`): every episode read waits for it. */
  let readsWaitUntil = 0
  // The place in the server's queue it named when it queued an episode (202 `queue`): episodes ahead of it and its estimated wait.
  /** @type {Map<string, { ahead: number, waitSeconds: number | null, at: number }>} */
  const queuePlaces = new Map()
  /** @type {Map<string, Promise<void>>} the `POST /requests` being sent, by `${id}:${ep}` (the window waits for its queue place) */
  const asking = new Map()
  const outages = { count: 0, lastError: /** @type {string | null} */ (null), lastAt: /** @type {number | null} */ (null) }

  const fresh = (key) => { const a = answers.get(key); return a && now() - a.at < ttlMs ? a : null }

  /** Keep one episode's answer. @param {string} id @param {string} n @param {any} e */
  function storeEpisode (id, n, e) {
    // Stale rows are the episode's own (`episodes[n].possiblyInaccurate`); private-tracker-only rows are the pipeline answer's
    // (`episodes[n].answer.privatelyAvailable`, src/live/answer-detail.mjs privateRow on index master).
    answers.set(`${id}:${n}`, { at: now(), releases: Array.isArray(e?.releases) ? e.releases : [],
      possiblyInaccurate: Array.isArray(e?.possiblyInaccurate) ? e.possiblyInaccurate : [],
      privatelyAvailable: Array.isArray(e?.answer?.privatelyAvailable) ? e.answer.privatelyAvailable : [],
      // The pipeline's whole answer for the episode (index master src/live/answer-detail.mjs + answer-verdict.mjs): pass, delivered,
      // pick{winner,ranked}, attempts, selectedFiles, deliveryPlan, handoff{torrentUrl,...}, usenet, failureReason, retry, flags, pool ref.
      answer: e?.answer && typeof e.answer === 'object' ? e.answer : null })
    failed.delete(`${id}:${n}`)
    busy.delete(`${id}:${n}`)
    queuePlaces.delete(`${id}:${n}`)
  }

  /**
   * Ask the index server to judge an episode its file does not list (`POST /requests`, docs/coolify.md in the index repo):
   * - 200 `{ episode }`: the answer itself, kept at once;
   * - 202 `{ queued, retryAfterSeconds, poll, queue }`: queued; `poll` (the episode's own file) is read once after
   *   `retryAfterSeconds` (5-300 s); `queue` (`position`: the episodes ahead of it, `estimatedWaitSeconds`) is kept for the
   *   release window (`queuePlace`, R224);
   * - 503 `{ reasons }`: the server's publish guard refuses; not asked again before its `retry-after` (an hour);
   * - 429: too many requests (busy); not asked again before its `retry-after` or the usual gap, whichever is later.
   * @param {any} target @param {string} id @param {string} ep
   */
  async function requestEpisode (target, id, ep) {
    const key = `${id}:${ep}`
    if (now() - (requested.get(key) ?? -Infinity) < RELEASE_INDEX_REQUEST_GAP_MS) return
    requested.set(key, now())
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetchImpl(`${base}/requests`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ anilistId: Number(id), episode: Number(ep) })
      })
      const body = await res.json().catch(() => null)
      if (res.status === 200 && body?.episode) {
        storeEpisode(id, ep, body.episode)
        return
      }
      if (res.status === 202) {
        const ahead = Number(body?.queue?.position)
        const waitSeconds = Number(body?.queue?.estimatedWaitSeconds)
        if (Number.isSafeInteger(ahead) && ahead >= 0) queuePlaces.set(key, { ahead, waitSeconds: Number.isFinite(waitSeconds) && waitSeconds > 0 ? waitSeconds : null, at: now() })
        const seconds = Number(body?.retryAfterSeconds)
        const wait = Math.min(300, Math.max(5, Number.isFinite(seconds) ? seconds : 5))
        // Only the per-episode file is read: a `poll` naming anything else reads the episode's own path.
        const poll = typeof body?.poll === 'string' && body.poll.split('?')[0] === episodePath(id, ep) ? body.poll : episodePath(id, ep)
        schedule(() => { pollEpisode(id, ep, poll) }, wait * 1000)
        return
      }
      if (res.status === 503 || res.status === 429) {
        const header = Number(res.headers?.get?.('retry-after'))
        const stated = Number(body?.retryAfterSeconds)
        const after = Number.isFinite(header) && header > 0 ? header : Number.isFinite(stated) && stated > 0 ? stated : null
        // A 503 that says "come back shortly" (the served build is loading, 30 s) is asked again after it; the
        // guard's refusal (an hour) and a 429 never sooner than the usual gap: a busy server is not asked more often than an idle one.
        const loading = res.status === 503 && after != null && after <= BUSY_RETRY_MAX_SECONDS
        const waitMs = loading ? after * 1000 : Math.max(RELEASE_INDEX_REQUEST_GAP_MS, (after ?? (res.status === 429 ? 0 : 3600)) * 1000)
        requested.set(key, now() + waitMs - RELEASE_INDEX_REQUEST_GAP_MS)
      }
    } catch {
      // The next search asks again after the gap.
    } finally {
      clearTimeout(timer)
    }
  }

  /** Read a queued episode's `poll` file once; an episode still missing is asked again by the next search after the gap. */
  async function pollEpisode (id, ep, poll) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const body = await getJson(poll, controller.signal)
      if (body) storeEpisode(id, ep, body)
    } catch {
      // As above: the next search asks again.
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * GET a JSON path of the index: the body, null on 404; throws on any other failure. A 429 throws an error marked `busy`, with
   * the `retry-after` the server stated (`retryAfterSeconds`, null when none).
   * @param {string} path @param {AbortSignal} signal
   */
  async function getJson (path, signal) {
    const res = await fetchImpl(`${base}${path}`, { signal, headers: { accept: 'application/json' } })
    if (res.status === 404) return null
    if (res.status === 429) {
      const stated = Number(res.headers?.get?.('retry-after'))
      throw Object.assign(new Error('HTTP 429'), { busy: true, retryAfterSeconds: Number.isFinite(stated) && stated > 0 ? stated : null })
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }

  /** Ask for the episode (`POST /requests`, its own ten-minute gap), kept in `asking` while it is sent. @param {any} target @param {string} key */
  const askFor = (target, key) => {
    const [id, ep] = key.split(':')
    const ask = requestEpisode(target, id, ep).finally(() => { if (asking.get(key) === ask) asking.delete(key) })
    asking.set(key, ask)
  }

  /** The episode's file (the index's answer for one episode), or null when the index has not judged it (404). */
  const readEpisodeFile = (id, ep, signal) => getJson(episodePath(id, ep), signal)

  /**
   * Read the target's episode file, unless a fresh answer is in hand; never rejects. `request: false` (the start's read of the
   * waited-for episodes, waitingForRelease.js) only reads: an episode the server has not judged is not asked for. A later
   * prefetch that asks finds that read's empty answer still fresh and asks for the episode then (the release window's queue place).
   * @param {any} target @param {{ request?: boolean }} [o]
   */
  function prefetch (target, { request = true } = {}) {
    const key = keyOf(target)
    if (!key) return Promise.resolve()
    const held = fresh(key)
    if (held) {
      if (request && held.unjudged && !asking.has(key)) askFor(target, key)
      return Promise.resolve()
    }
    const [id, ep] = key.split(':')
    if (inFlight.has(key)) return /** @type {Promise<void>} */ (inFlight.get(key))
    const job = (async () => {
      /** @type {AbortController | null} */
      let controller = null
      try {
        let body = null
        for (let attempt = 1; ; attempt++) {
          // The server just said "too many requests" (to this read or to another): wait until the moment it named.
          if (readsWaitUntil > now()) await pause(readsWaitUntil - now())
          controller = new AbortController()
          const reading = controller
          const timer = setTimeout(() => reading.abort(), timeoutMs)
          try {
            body = await readEpisodeFile(id, ep, reading.signal)
            break
          } catch (e) {
            if (!(/** @type {any} */ (e)?.busy)) throw e
            const stated = Number(/** @type {any} */ (e).retryAfterSeconds)
            readsWaitUntil = now() + Math.min(READ_BUSY_MAX_WAIT_MS, Number.isFinite(stated) && stated > 0 ? stated * 1000 : READ_BUSY_DEFAULT_WAIT_MS)
            if (attempt >= READ_BUSY_TRIES) throw e
          } finally {
            clearTimeout(timer)
          }
        }
        // null: the index has not judged this episode yet, an answer of no rows (not an outage); the episode is asked for.
        if (body) storeEpisode(id, ep, body)
        else {
          answers.set(key, { at: now(), releases: [], possiblyInaccurate: [], privatelyAvailable: [], unjudged: true })
          failed.delete(key)
          busy.delete(key)
          if (request) askFor(target, key)
        }
      } catch (e) {
        if (/** @type {any} */ (e)?.busy) {
          // Still "too many requests" after the waits: busy, the server's "come back shortly". Not an outage, not counted as one.
          busy.add(key)
          failed.delete(key)
        } else {
          outages.count++
          outages.lastError = controller?.signal.aborted ? `timeout ${timeoutMs}ms` : String(/** @type {any} */ (e)?.message || e)
          outages.lastAt = now()
          failed.add(key)
          busy.delete(key)
        }
      } finally {
        inFlight.delete(key)
      }
    })()
    inFlight.set(key, job)
    return job
  }

  /** The releases of the target's episode in hand now (none while pending or after an outage). */
  const releases = (target) => { const key = keyOf(target); return (key && fresh(key)?.releases) || [] }

  /** The served answer of the target's episode in hand now, or null. */
  const answerOf = (target) => { const key = keyOf(target); return (key && fresh(key)?.answer) || null }

  /**
   * The modal's list and AutoGrab's pick for the target's episode with one viewer's preferences (`POST /rank`, index master
   * scripts/vps-server.mjs; the body is docs/api-schema.json `RankResponse`: `sections`, `pick`, `autoplay`, `hiddenRevisions`,
   * `resolution`, `shiru`). Computed per request on the server, never stored there. Never rejects:
   *   200 `{ status: 'ok', body }`;
   *   404 `{ status: 'none' }`: the index has no grab target for the episode;
   *   503 `{ status: 'refused', retryAfterSeconds }`: the server's publish guard refuses to rank (retry-after an hour);
   *   504 / 429 `{ status: 'busy', retryAfterSeconds }`: past the server's cap, or too many requests; also a 503 whose retry-after
   *   is at most BUSY_RETRY_MAX_SECONDS (the served build is loading: 30 s);
   *   anything else, a timeout or no connection `{ status: 'unreachable' }`.
   * A 400 (preferences the server refuses: an app bug, never a viewer's) is `refused` with the server's `error`.
   * @param {{ anilistId: number, episode?: number, nextEpisode?: number }} target
   * @param {Record<string, any>} [prefs] `rankPrefs.js` `rankPrefsFor`
   * @param {{ timeoutMs?: number, forDownload?: boolean }} [o] `forDownload`: the ask is for a download the app is about to start
   *   (the automatic download's pick, a second download beside a silent one, a start by hand): sent as `for: 'download'` beside
   *   the show and the episode. The release window's ask, which only shows a list, sends none: the server answers that one by
   *   re-sorting what it holds and keeps its own check of the files for a download (coordinator's ruling 2026-11-12, on the
   *   owner's "just re-ranked and filter the complete rsults").
   *   503 `{ lookingUp: true, retryAfterSeconds }`: the server has no list for this episode yet and is making one: 'looking'.
   * @returns {Promise<{ status: 'ok', body: any } | { status: 'none' | 'refused' | 'busy' | 'looking' | 'unreachable', retryAfterSeconds?: number, error?: string }>}
   */
  async function rank (target, prefs, { timeoutMs: rankTimeoutMs = RELEASE_INDEX_RANK_TIMEOUT_MS, forDownload = false } = {}) {
    const id = Number(target?.anilistId)
    const ep = Number(target?.episode ?? target?.nextEpisode)
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(ep) || ep <= 0) return { status: 'none' }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), rankTimeoutMs)
    try {
      const res = await fetchImpl(`${base}/rank`, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ anilistId: id, episode: ep, ...(forDownload === true ? { for: 'download' } : {}), ...(prefs && typeof prefs === 'object' && Object.keys(prefs).length ? { prefs } : {}) })
      })
      const body = await res.json().catch(() => null)
      const header = Number(res.headers?.get?.('retry-after'))
      const stated = Number(body?.retryAfterSeconds)
      const after = (d) => (Number.isFinite(header) && header > 0 ? header : Number.isFinite(stated) && stated > 0 ? stated : d)
      if (res.status === 200) {
        if (body && typeof body === 'object' && body.sections && typeof body.sections === 'object') {
          // A live `POST /rank` may trigger the server to materialize `.list.json` for this episode.
          listFileMisses.delete(`${id}:${ep}`)
          return { status: 'ok', body }
        }
        return { status: 'unreachable' }
      }
      // The index's own "no grab target" is a 404 with its JSON body (`{ error }`). A 404 without one (a proxy's page while the
      // server is being replaced) is no answer, and is not recorded as "nothing was found" (owner 2026-11-11: nothing final in silence).
      if (res.status === 404) return body && typeof body === 'object' && typeof body.error === 'string' ? { status: 'none' } : { status: 'unreachable' }
      // The server is still making this episode's list ("still being looked up", retry-after 20 s): its own answer, not "busy".
      if (res.status === 503 && body?.lookingUp === true) return { status: 'looking', retryAfterSeconds: after(20) }
      // A 503 that asks to be asked again within minutes is the server's "come back shortly" ("the served build is
      // loading", retry-after 30 s), busy like a 429; one that says an hour or says nothing is the publish guard's refusal.
      if (res.status === 503) return after(3600) <= BUSY_RETRY_MAX_SECONDS ? { status: 'busy', retryAfterSeconds: after(3600) } : { status: 'refused', retryAfterSeconds: after(3600) }
      if (res.status === 504 || res.status === 429) return { status: 'busy', retryAfterSeconds: after(30) }
      if (res.status === 400) return { status: 'refused', error: typeof body?.error === 'string' ? body.error : 'bad request' }
      return { status: 'unreachable' }
    } catch (e) {
      outages.count++
      outages.lastError = controller.signal.aborted ? `rank timeout ${rankTimeoutMs}ms` : String(/** @type {any} */ (e)?.message || e)
      outages.lastAt = now()
      return { status: 'unreachable' }
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * The episode's list as the server built it ahead of time with its default preferences (`/anime/anilist/{id}/{ep}.rank.json`: a
   * `POST /rank` body plus `profile`, the preferences it was built with, and `builtAt`). Owner 2026-11-09 (R99): "the entire point of
   * pre-bulding the torrents was to have this information reaay in miliseconds". Null when there is no file (404), it is not a list,
   * or anything fails within `timeoutMs`: the caller then asks `/rank`. Never rejects.
   * @param {{ anilistId: number, episode?: number, nextEpisode?: number }} target
   * @returns {Promise<any | null>}
   */
  async function rankFile (target) {
    const id = Number(target?.anilistId)
    const ep = Number(target?.episode ?? target?.nextEpisode)
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(ep) || ep <= 0) return null
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const body = await getJson(rankFilePath(id, ep), controller.signal)
      return body && typeof body === 'object' && body.sections && typeof body.sections === 'object' && body.profile && typeof body.profile === 'object' ? body : null
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * The episode's ONE complete published list (`/anime/anilist/{id}/{ep}.list.json`): every release the server found for the
   * episode, each once, with its stored facts, proofs and default order. The app orders and filters it for the viewer's settings
   * locally (`listOrderRules.js` + `orderedList.js`), avoiding `POST /rank`.
   *
   * Reused briefly in memory (`LIST_FILE_CACHE_TTL_MS`) so preference / resolution switches re-sort instantaneously with zero
   * network roundtrips; Refresh (`fresh: true`) or expiry revalidates with `If-None-Match` when the server sent an `ETag`.
   * Returns null when the episode has no `.list.json` yet (404 — callers fall back to `.rank.json` / `POST /rank`), the body
   * is malformed, or the request fails within `timeoutMs`. Never rejects.
   * @param {{ anilistId: number, episode?: number, nextEpisode?: number }} target
   * @param {{ fresh?: boolean }} [opts]
   * @returns {Promise<any | null>}
   */
  async function listFile (target, { fresh = false } = {}) {
    const id = Number(target?.anilistId)
    const ep = Number(target?.episode ?? target?.nextEpisode)
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(ep) || ep <= 0) return null
    const key = `${id}:${ep}`
    const cached = listFiles.get(key)
    const t = now()
    if (!fresh) {
      if (cached && t - cached.at >= 0 && t - cached.at < LIST_FILE_CACHE_TTL_MS) {
        return cached.body
      }
      const missedAt = listFileMisses.get(key)
      if (missedAt != null && t - missedAt >= 0 && t - missedAt < LIST_FILE_MISS_TTL_MS) {
        return null
      }
      if (listFileInFlight.has(key)) return listFileInFlight.get(key)
    }
    const job = (async () => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        /** @type {Record<string, string>} */
        const headers = { accept: 'application/json' }
        if (cached?.etag) headers['if-none-match'] = cached.etag
        const res = await fetchImpl(`${base}${listFilePath(id, ep)}`, { signal: controller.signal, headers })
        if (res.status === 304 && cached) {
          cached.at = now()
          listFileMisses.delete(key)
          return cached.body
        }
        if (res.status === 404) {
          listFiles.delete(key)
          listFileMisses.set(key, now())
          if (listFileMisses.size > LIST_FILES_KEPT * 2) listFileMisses.delete(listFileMisses.keys().next().value)
          return null
        }
        if (!res.ok) return null
        const body = await res.json()
        if (!body || typeof body !== 'object' || !(Array.isArray(body.releases) || Array.isArray(body.sections?.raw))) return null
        const etag = typeof res.headers?.get === 'function' ? (res.headers.get('etag') || null) : null
        listFileMisses.delete(key)
        listFiles.set(key, { body, etag, at: now() })
        if (listFiles.size > LIST_FILES_KEPT) listFiles.delete(listFiles.keys().next().value)
        return body
      } catch {
        return null
      } finally {
        clearTimeout(timer)
      }
    })()
    if (!fresh) {
      listFileInFlight.set(key, job)
      job.finally(() => { if (listFileInFlight.get(key) === job) listFileInFlight.delete(key) })
    }
    return job
  }

  return {
    prefetch,
    listFile,
    /** Read the target's episode file only (never asks the server to judge it); never rejects. */
    peek: (target) => prefetch(target, { request: false }),
    /**
     * Drop the answer in hand for the target's episode, so the next `prefetch` reads its file again. For a release event: the
     * answer read before it (often "nothing yet") would otherwise be reused for up to ten minutes after the release came out.
     */
    forget (target) {
      const id = Number(target?.anilistId)
      const ep = Number(target?.episode ?? target?.nextEpisode)
      const key = Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(ep) && ep > 0 ? `${id}:${ep}` : null
      if (key) { answers.delete(key); listFiles.delete(key); listFileMisses.delete(key) }
    },
    rank,
    rankFile,
    releases,
    /** Wait for the target's `POST /requests` while it is being sent (nothing to wait for: at once); never rejects. @param {any} target */
    asked (target) { const key = keyOf(target); return (key && asking.get(key)) || Promise.resolve() },
    /**
     * The target's place in the server's queue as it named it when it queued the episode (`POST /requests` 202, R224): `ahead` (the
     * episodes before it, 0: next) and `waitSeconds` (its estimate, null when it has none); null when the episode was not queued
     * by this client in the last ten minutes, or its answer came since.
     * @param {any} target
     */
    queuePlace (target) {
      const key = keyOf(target)
      const place = key ? queuePlaces.get(key) : null
      if (!place || now() - place.at >= RELEASE_INDEX_REQUEST_GAP_MS) return null
      return { ahead: place.ahead, waitSeconds: place.waitSeconds }
    },
    /**
     * The server's answer for the target's episode (what its pipeline picked, walked and delivered), or null when none is in hand.
     * The download hand-off is `handoff` (`torrentUrl`: the listing's public .torrent), the delivered release `delivered.hash`.
     */
    answer: answerOf,
    /** `releaseIndexSearch.js` rows: what the search's name stage and the walk read, plus the index's checks of the release. */
    rows: (target) => releases(target).map((r) => ({
      btih: r.btih,
      name: r.name,
      size: r.size ?? null,
      nyaa: r.nyaa ?? null,
      // A Sukebei listing's number (sukebei.js): never a nyaa.si one.
      sukebei: Number.isSafeInteger(r.sukebei) && r.sukebei > 0 ? r.sukebei : null,
      // The server's own adult flag on the release (present only when true).
      ...(r.adult === true ? { adult: true } : {}),
      // Anime Tosho NEW's release id: what names a release only Anime Tosho lists (no nyaa id).
      atId: Number.isSafeInteger(r.atId) ? r.atId : null,
      uploaded: r.uploaded ?? null,
      downloads: Number.isSafeInteger(r.downloads) ? r.downloads : null,
      // The index's own scrape of nyaa's tracker; null when unknown, never 0.
      seeders: Number.isSafeInteger(r.seeders) ? r.seeders : null,
      // When the index measured that count, so the card can show an old count as old; null when unknown.
      scrapedAt: r.scrapedAt ?? null,
      // Where the index found the release (`['nyaa', 'animetosho']`).
      source: Array.isArray(r.source) ? r.source.map(String) : [],
      // Nyaa's trusted flag on the release's listing: true, false, or null when the index doesn't know.
      nyaaTrusted: typeof r.nyaaTrusted === 'boolean' ? r.nyaaTrusted : null,
      // Listed by earlier runs, not by the latest: such a row belongs in Possibly inaccurate, never in AutoGrab's pool.
      stale: r.stale === true,
      existence: r.existence ?? null,
      seedersShared: r.seedersShared ?? null,
      // A Usenet post's identity (`{ indexer, id }`, never a link or key) and the files its own NZB proved.
      nzb: r.nzb && typeof r.nzb === 'object' ? { indexer: r.nzb.indexer ?? null, id: r.nzb.id ?? null } : null,
      files: Array.isArray(r.files) ? r.files : []
    })),
    /**
     * 'ok' (answered), 'pending' (asked, not answered yet), 'busy' (the server said "too many requests" and still did after the
     * app's waits), 'outage', or 'idle' (not asked).
     */
    status (target) {
      const key = keyOf(target)
      if (key && fresh(key)) return 'ok'
      if (key && inFlight.has(key)) return 'pending'
      if (key && busy.has(key)) return 'busy'
      return key && failed.has(key) ? 'outage' : 'idle'
    },
    outages: () => ({ ...outages }),
    /**
     * The index's check of a release's nyaa listing (`GET /releases/{btih}/existence?maxAge=`): `{ nyaa, status: 'present' |
     * 'deleted' | null, checkedAt, stale? }`: the server rechecks Nyaa within the request; `stale: true` means it could not ask
     * Nyaa. Null when the index does not serve the release or cannot be reached. Never rejects. AutoGrab asks only about a pick
     * the episode's own rows say nothing about (servedPreflight.js) and fails open: only a confirmed 'deleted' is not taken; stale,
     * unknown or an error is taken (owner 2026-11-05: "Yes, download anyway").
     * With `unreached: 'throw'` the two nulls are told apart: an index that cannot be reached (no connection, no answer in time,
     * busy, or failing) rejects, and null is only the index's own "not served" (removedReleaseWatch.js comes back sooner after
     * a check the index did not answer).
     * @param {string} btih @param {number} [maxAgeSeconds] @param {{ unreached?: 'null' | 'throw' }} [o]
     */
    async existence (btih, maxAgeSeconds = 600, { unreached = 'null' } = {}) {
      const hash = String(btih || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash)) return null
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(`${base}/releases/${hash}/existence?maxAge=${Math.max(60, Math.floor(maxAgeSeconds))}`,
          { signal: controller.signal, headers: { accept: 'application/json' } })
        if (unreached === 'throw' && (res.status === 429 || res.status >= 500)) throw new Error(`HTTP ${res.status}`)
        if (!res.ok) return null
        return await res.json()
      } catch (error) {
        if (unreached === 'throw') throw error
        return null
      } finally {
        clearTimeout(timer)
      }
    },
    /**
     * A release's direct-download mirrors as the index looks them up on Anime Tosho (`GET /releases/{btih}/mirrors`, index
     * docs/api.md): `{ status: 'ok', mirrors: [{ label, host, url }], viewPage }` (only http(s) links kept; `viewPage` is the
     * release's Anime Tosho page, read from the route's `viewPage: { url, fetched, reason }` object and kept only as an https
     * animetosho.(net|org|xyz)/view/ address, else null), or `{ status:
     * 'deleted' }` when Nyaa removed the upload (410, possibly malware: no links), or `{ status: 'failed', why }` saying why none came
     * (the dialog says it, R458): 'used-up' (429 with a wait past an hour: the day's lookups are used up), 'busy' (another 429),
     * 'tosho' (502: Anime Tosho could not be asked), 'still-asking' (202 still at this call's limit), 'not-served' (404: the
     * server does not serve this release), 'unreachable' (a timeout, a refused connection, any other answer or a bad body).
     * Null only for a malformed hash (nothing is asked). Never rejects.
     * @param {string} btih
     */
    async mirrors (btih) {
      const hash = String(btih || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash)) return null
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), mirrorsTimeoutMs)
      const until = now() + mirrorsTimeoutMs
      try {
        let res = await fetchImpl(`${base}/releases/${hash}/mirrors`, { signal: controller.signal, headers: { accept: 'application/json' } })
        // 202: the index is still asking Anime Tosho (its request waits at most 4 s); asked again after its retry time, within this call's limit.
        while (res.status === 202) {
          const stated = Number(res.headers?.get?.('retry-after')) || Number((await res.json().catch(() => null))?.retryAfterSeconds) || 5
          const waitMs = Math.min(Math.max(stated, 1), 10) * 1000
          if (now() + waitMs >= until) return { status: 'failed', why: 'still-asking' }
          await new Promise((resolve) => setTimeout(resolve, waitMs))
          res = await fetchImpl(`${base}/releases/${hash}/mirrors`, { signal: controller.signal, headers: { accept: 'application/json' } })
        }
        if (res.status === 410) return { status: 'deleted' }
        if (res.status === 429) {
          const stated = Number(res.headers?.get?.('retry-after')) || Number((await res.json().catch(() => null))?.retryAfterSeconds) || 0
          return { status: 'failed', why: stated > 3600 ? 'used-up' : 'busy' }
        }
        if (res.status === 502) return { status: 'failed', why: 'tosho' }
        if (res.status === 404) return { status: 'failed', why: 'not-served' }
        if (!res.ok) return { status: 'failed', why: 'unreachable' }
        const body = await res.json()
        const link = (u) => typeof u === 'string' && /^https?:\/\//i.test(u)
        const mirrors = (Array.isArray(body?.mirrors) ? body.mirrors : [])
          .filter((m) => m && link(m.url))
          .map((m) => ({ label: String(m.label || m.host || 'Mirror'), host: String(m.host || ''), url: m.url }))
        const view = body?.viewPage?.url
        const viewPage = typeof view === 'string' && /^https:\/\/animetosho\.(?:net|org|xyz)\/view\/[^\s/?#]+$/i.test(view) ? view : null
        return { status: 'ok', mirrors, viewPage }
      } catch {
        return { status: 'failed', why: 'unreachable' }
      } finally {
        clearTimeout(timer)
      }
    },
    /**
     * Post a measured seeder count (only for a release the index listed: the index refuses others). Fire and forget; never rejects.
     * `clicked`: the viewer clicked that download's seeder count (R457, 2026-11-14: "clicking on seeder count re-evaluates it and
     * sends it to server"): sent whatever list the row came from (the release window's rows come from `/rank`, not from an episode
     * page read here); the server still takes it only for a release it serves, as today.
     * @param {string} btih @param {{ seeders: number, leechers?: number | null, downloads?: number | null, checkedAt?: string }} count
     *   `downloads`: the swarm's completed count the tracker stated beside the seeders.
     * @param {{ clicked?: boolean }} [opts]
     */
    async postSeeders (btih, { seeders, leechers = null, downloads = null, checkedAt = new Date(now()).toISOString() }, { clicked = false } = {}) {
      const hash = String(btih || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash) || !Number.isSafeInteger(seeders) || seeders < 0) return false
      const listed = clicked === true || [...answers.values()].some((a) => a.releases.some((r) => r.btih === hash))
      if (!listed) return false
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(`${base}/releases/${hash}/seeders`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ seeders, leechers: Number.isSafeInteger(leechers) ? leechers : null, downloads: Number.isSafeInteger(downloads) && downloads >= 0 ? downloads : null, checkedAt })
        })
        return res.ok
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    },
    /**
     * Tell the server that a viewer marked this download as not that episode (`POST /releases/{btih}/wrong-episode`; owner
     * 2026-11-13, R346: "only locally but logged in the sever to put in a future admin console"). The server writes one line and
     * reads nothing about the sender. One request, never retried here; never rejects.
     * @param {string} btih the download
     * @param {{ anilistId: number, episode: number, appVersion?: string | null }} said
     */
    async postWrongEpisode (btih, { anilistId, episode, appVersion = null } = /** @type {any} */ ({})) {
      const hash = String(btih || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash) || !Number.isSafeInteger(anilistId) || anilistId <= 0 || !Number.isSafeInteger(episode) || episode <= 0) return false
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(`${base}/releases/${hash}/wrong-episode`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ anilistId, episode, ...(appVersion ? { appVersion } : {}) })
        })
        return res.ok
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    },
    /**
     * Tell the server that a viewer marked this Usenet post as not that episode (`POST /usenet/{indexer}/{id}/not-this-post`;
     * owner 2026-11-14, R471: "the same as the torrent report: in the right-click menu, local, logged on the server"). The server
     * writes one line and reads nothing about the sender. One request, never retried here; never rejects.
     * @param {string} indexer the post's site @param {string} id its id there (notThisPost.js checked both)
     * @param {{ anilistId: number, episode: number, appVersion?: string | null }} said
     */
    async postNotThisPost (indexer, id, { anilistId, episode, appVersion = null } = /** @type {any} */ ({})) {
      const site = String(indexer || '')
      const post = String(id || '')
      if (!/^[a-z0-9.-]{1,40}$/.test(site) || !post || post.length > 200 || !Number.isSafeInteger(anilistId) || anilistId <= 0 || !Number.isSafeInteger(episode) || episode <= 0) return false
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(`${base}/usenet/${encodeURIComponent(site)}/${encodeURIComponent(post)}/not-this-post`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ anilistId, episode, ...(appVersion ? { appVersion } : {}) })
        })
        return res.ok
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    },
    /**
     * Tell the server that a release's link answered with another file (`POST /releases/{btih}/link-mismatch`; the server counts
     * each release once and keeps nothing about the sender). One request, never retried here; never rejects.
     * @param {string} btih the release
     * @param {{ answeredBtih: string | null, linkHost: string | null }} said the fingerprint the link answered with, the link's host
     */
    async postLinkMismatch (btih, { answeredBtih = null, linkHost = null } = /** @type {any} */ ({})) {
      const hash = String(btih || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash)) return false
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(`${base}/releases/${hash}/link-mismatch`, {
          method: 'POST',
          signal: controller.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ answeredBtih, linkHost })
        })
        return res.ok
      } catch {
        return false
      } finally {
        clearTimeout(timer)
      }
    }
  }
}

/** @type {ReturnType<typeof createReleaseIndexClient> | null} */
let connected = null
/** The base the connected client talks to ('' when none). */
let connectedBase = ''
/** @type {{ close: () => void } | null} */
let events = null

const EMPTY_MANIFEST = Object.freeze({ brand: null, features: null, endpoints: null, trackers: Object.freeze([]), copy: Object.freeze({}) })
const MANIFEST_TRACKER_RX = /^(?:udp|https?|wss?):\/\/[^\s]{3,240}$/i
const cleanManifestText = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : '')

function parseSourceManifest (raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_MANIFEST
  const trackers = []
  const seen = new Set()
  for (const t of Array.isArray(raw.trackers) ? raw.trackers : []) {
    if (typeof t !== 'string') continue
    const s = t.trim()
    if (!MANIFEST_TRACKER_RX.test(s) || seen.has(s)) continue
    seen.add(s)
    trackers.push(s)
    if (trackers.length >= 32) break
  }
  const copy = {}
  if (raw.copy && typeof raw.copy === 'object') {
    for (const [k, v] of Object.entries(raw.copy)) {
      const s = cleanManifestText(v)
      if (s) copy[k] = s
    }
  }
  const brand = raw.brand && typeof raw.brand === 'object'
    ? {
        name: cleanManifestText(raw.brand.name),
        shortName: cleanManifestText(raw.brand.shortName || raw.brand.name),
        tagline: cleanManifestText(raw.brand.tagline),
        description: cleanManifestText(raw.brand.description)
      }
    : null
  return {
    brand: brand?.name ? brand : null,
    features: raw.features && typeof raw.features === 'object' ? { ...raw.features } : null,
    endpoints: raw.endpoints && typeof raw.endpoints === 'object' ? { ...raw.endpoints } : null,
    trackers,
    copy
  }
}

/** Reactive manifest fetched from `<connectedBase>/site.json` (empty when disconnected). */
export const releaseIndexManifest = writable(/** @type {any} */ (EMPTY_MANIFEST))
/** Validated tracker URLs advertised by the connected custom source's `/site.json` (empty when disconnected). */
export const connectedSourceTrackers = () => (Array.isArray(releaseIndexManifest.value?.trackers) ? releaseIndexManifest.value.trackers : [])

let manifestSeq = 0

function refreshConnectedManifest (base, fetchImpl) {
  const seq = ++manifestSeq
  if (!base || typeof fetchImpl !== 'function') {
    releaseIndexManifest.value = EMPTY_MANIFEST
    return
  }
  releaseIndexManifest.value = EMPTY_MANIFEST
  Promise.resolve()
    .then(() => fetchImpl(`${base}/site.json`, { headers: { accept: 'application/json' } }))
    .then(async (res) => {
      if (seq !== manifestSeq || !res?.ok) return
      const body = await res.json().catch(() => null)
      if (seq !== manifestSeq) return
      releaseIndexManifest.value = parseSourceManifest(body)
    })
    .catch(() => {})
}

/** The connected client, or null. */
export const releaseIndexClient = () => connected
/** The base URL of the connected index, '' when none (the poster's release-history reads, lateSubs.js). */
export const releaseIndexConnectedBase = () => connectedBase
/** The base URL for schedule/broadcast metadata (delays, Syoboi TV calendar): connected custom source if set, else '' (no default server). */
export const scheduleMetadataBase = () => connectedBase || METADATA_DEFAULT_URL
/** The leads the index's events brought (`createLeadStore`: the home feed reads `recent()`), or null when nothing is connected. */
export const releaseIndexEventStore = () => events?.store || null

/**
 * Share a seeder count the app measured (owner 2026-11-02: "Can the app like always send the data if it has it already"): the
 * modal's Check seeders. Fire and forget; nothing when no index is connected.
 * @param {string} btih @param {number} seeders @param {{ downloads?: number | null, checkedAt?: string }} [extra]
 */
export function shareMeasuredSeeders (btih, seeders, extra = {}) {
  const hash = String(btih || '').toLowerCase()
  if (!connected || !/^[a-f0-9]{40}$/.test(hash) || !Number.isSafeInteger(seeders) || seeders < 0) return
  shareQueue.set(hash, { seeders, downloads: extra.downloads ?? null, checkedAt: extra.checkedAt ?? new Date().toISOString() })
  if (!shareTimer) shareTimer = setTimeout(flushSharedSeeders, Math.max(0, lastShareAt + RELEASE_INDEX_SHARE_EVERY_MS - Date.now()))
}

/** @type {Map<string, { seeders: number, downloads: number | null, checkedAt: string }>} the latest count per hash, not sent yet */
const shareQueue = new Map()
let shareTimer = null
let lastShareAt = -Infinity

/** Send the queued counts, the freshest first. */
function flushSharedSeeders () {
  shareTimer = null
  lastShareAt = Date.now()
  const client = connected
  if (!client) { shareQueue.clear(); return }
  const batch = [...shareQueue.entries()].sort((a, b) => Date.parse(b[1].checkedAt) - Date.parse(a[1].checkedAt)).slice(0, RELEASE_INDEX_SHARE_MAX)
  for (const [hash, count] of batch) {
    shareQueue.delete(hash)
    client.postSeeders(hash, count).catch?.(() => {})
  }
  if (shareQueue.size) shareTimer = setTimeout(flushSharedSeeders, RELEASE_INDEX_SHARE_EVERY_MS)
}

/**
 * Connect the index at `url` to the search hooks and its events to AutoGrab (`wake`); an empty url disconnects. Returns the client.
 * @param {{ url?: string | null, fetch?: typeof fetch, wake?: (t: { anilistId: number, episode: number }) => any }} o
 */
export function connectReleaseIndex ({ url, fetch: fetchImpl, wake, removed } = {}) {
  events?.close()
  events = null
  connected = null
  connectedBase = ''
  const base = releaseIndexBase(url)
  if (!base) {
    refreshConnectedManifest('', null)
    setReleaseIndexCandidateSource(null)
    // Disconnected: the seeder counts still queued go nowhere.
    if (shareTimer) clearTimeout(shareTimer)
    shareTimer = null
    shareQueue.clear()
    return null
  }
  const client = createReleaseIndexClient({ base, fetch: fetchImpl })
  setReleaseIndexCandidateSource(client.rows)
  // `latest.json`, re-read every few minutes (a static file: free).
  events = connectReleaseIndexEvents({ url: `${base}/latest.json`, fetch: fetchImpl, wake, removed })
  connected = client
  connectedBase = base
  refreshConnectedManifest(base, fetchImpl ?? globalThis.fetch)
  return client
}

/**
 * The index server is used only while the built-in Shiru source is on (owner 2026-11-04 15:45: "not change too much of the apps
 * fetch implementation so when the plugin is disalbed the entire app doesnt break"; the app relies on the server for release
 * search alone). On: connected to `url` (kept as is when already connected there). Off: disconnected, so no part of the app asks
 * the server anything: no events file, no seeder sharing, no existence check, no release list. Called with
 * every settings change; returns the client or null.
 * @param {{ enabled: boolean, url?: string | null, fetch?: typeof fetch, wake?: (t: { anilistId: number, episode: number }) => any }} o
 */
export function followShiruSource ({ enabled, url, fetch: fetchImpl, wake, removed }) {
  if (!enabled) return connected || events ? connectReleaseIndex({ url: '' }) : null
  const base = releaseIndexBase(url)
  if (connected && base && base === connectedBase) return connected
  return connectReleaseIndex({ url, fetch: fetchImpl, wake, removed })
}
