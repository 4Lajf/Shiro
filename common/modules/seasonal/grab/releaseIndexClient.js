/**
 * The hosted release index's client (owner 2026-11-01, "yeah we would like to build that"; 2026-11-02, "The app should relay only
 * on our api"): the index's answer for a target's (AniList id, episode), read by the built-in Shiru source (`shiruSource.js`), which
 * waits for it (bounded by `RELEASE_INDEX_TIMEOUT_MS`) and runs its small fallback only when the index is down or has no rows. The
 * answer also feeds the identity hooks (`releaseIndexSearch.js` rows, `releaseIndexProof.js` proofs) from memory.
 *
 * Reads are the index server's files: an AniList id's file `/anime/anilist/{id}.json` with every judged episode inside (404: the
 * index does not serve the id). An episode the file does not list was never judged: the app asks for it (`POST /requests`); the
 * server answers it at once (200) or queues it and names the file to read again and when (202 `poll`, `retryAfterSeconds`).
 *
 * Also: the index's instant events (`latest.json`, `releaseIndexEvents.js`), and the shared seeder counts: a count the app measured
 * is posted to the index, and an answer lists the latest count anyone posted (`seedersShared`).
 *
 * The base URL comes from the seasonal settings (`releaseIndex.url`); empty: nothing is connected.
 */
import { setReleaseIndexCandidateSource } from './releaseIndexSearch.js'
import { setReleaseIndexProofSource } from './releaseIndexProof.js'
import { connectReleaseIndexEvents } from './releaseIndexEvents.js'
import { setReleaseIndexStaleSource } from './possiblyInaccurate.js'
import { setReleaseIndexPrivateSource } from './privateReleases.js'

// The index server (owner 2026-11-03: the Cloudflare index is deleted; no fallback, no backwards compatibility). Its address until a
// real domain exists; the `releaseIndexUrl` setting overrides it, '' disconnects.
export const RELEASE_INDEX_DEFAULT_URL = 'http://ebl2u8cobyrxce0fkvj11nss.13.140.153.84.sslip.io'
// The built-in source waits at most this long before its fallback runs: ONE PIECE's id file is 4.5 MB (0.55 MB compressed), and
// NARUTO Shippuuden's 2.5 MB file took 850 ms on the index's own line (index-deploy session, 2026-11-02).
export const RELEASE_INDEX_TIMEOUT_MS = 8000
// An answer is reused this long (a new episode's answers arrive as events in between).
export const RELEASE_INDEX_TTL_MS = 10 * 60 * 1000
// An episode asked for is not asked again within this long (the index answers a repeat within 10 minutes from its queue).
export const RELEASE_INDEX_REQUEST_GAP_MS = 10 * 60 * 1000
// Every seeder count the app measures is sent (owner 2026-11-02: "always send the data if it has it already"; the index moves to
// the owner's server, so no per-day request cap applies): gathered for a moment so one scrape's counts leave together.
export const RELEASE_INDEX_SHARE_EVERY_MS = 2000
export const RELEASE_INDEX_SHARE_MAX = Infinity
// `POST /rank` runs the server's cascade and walk for the request: it answers within its own 60 s cap (504 past it), so the app waits
// a little longer than that before it calls the server unreachable.
export const RELEASE_INDEX_RANK_TIMEOUT_MS = 70_000

/** The base URL of a setting, or '' (only http(s), no trailing slash). */
export function releaseIndexBase (url) {
  const s = String(url || '').trim().replace(/\/+$/, '')
  return /^https?:\/\/[^\s/]+/i.test(s) ? s : ''
}

const keyOf = (target) => {
  const id = Number(target?.anilistId)
  const ep = Number(target?.nextEpisode)
  return Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(ep) && ep > 0 ? `${id}:${ep}` : null
}

/**
 * @param {{ base: string, fetch?: typeof fetch, timeoutMs?: number, ttlMs?: number, now?: () => number,
 *   schedule?: (fn: () => void, ms: number) => any }} o `schedule`: the timer of the re-read after a request (tests run it at once)
 */
export function createReleaseIndexClient ({ base, fetch: fetchImpl = globalThis.fetch, timeoutMs = RELEASE_INDEX_TIMEOUT_MS, ttlMs = RELEASE_INDEX_TTL_MS, now = Date.now, schedule = (fn, ms) => setTimeout(fn, ms) }) {
  /** @type {Map<string, { at: number, releases: any[] }>} */
  const answers = new Map()
  /** @type {Map<string, Promise<void>>} by AniList id: the id file being read */
  const inFlight = new Map()
  /** @type {Map<string, number>} `${id}:${ep}` -> when the episode was asked for */
  const requested = new Map()
  // The episodes whose last ask failed. Nothing pauses after a failure (owner 2026-11-02): the next search asks again.
  /** @type {Set<string>} */
  const failed = new Set()
  const outages = { count: 0, lastError: /** @type {string | null} */ (null), lastAt: /** @type {number | null} */ (null) }

  const fresh = (key) => { const a = answers.get(key); return a && now() - a.at < ttlMs ? a : null }

  /** @type {Map<string, any>} `${id}:${ep}` -> the server's queue for an asked episode (position, wait), while it is queued */
  const queued = new Map()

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
    queued.delete(`${id}:${n}`)
  }

  /**
   * By AniList id: the episode titles its file serves (`episodes[n].title`: `{ text, source, ja?, jaSource? }`, the server's
   * precomputed display titles, owner 2026-11-04) and the file's `titleCredits` (one credit line per source shown).
   * @type {Map<string, { at: number, titles: Record<string, { text: string | null, ja: string | null }>, credits: string[] }>}
   */
  const titleFiles = new Map()

  /** Keep every episode an id file lists, and its episode titles; the episode numbers kept. @param {string} id @param {any} body */
  function storeIdFile (id, body) {
    const kept = new Set()
    /** @type {Record<string, { text: string | null, ja: string | null }>} */
    const titles = {}
    for (const [n, e] of Object.entries(body?.episodes || {})) {
      storeEpisode(id, n, e)
      kept.add(n)
      const t = e?.title
      if (t && (typeof t.text === 'string' || typeof t.ja === 'string')) {
        titles[n] = { text: typeof t.text === 'string' ? t.text : null, ja: typeof t.ja === 'string' ? t.ja : null }
      }
    }
    // A queued episode's poll file may list that episode alone: its titles join the ones in hand.
    const had = freshTitles(id)
    const credits = Array.isArray(body?.titleCredits) ? body.titleCredits.filter((c) => typeof c === 'string' && c) : []
    titleFiles.set(id, { at: now(), titles: { ...(had?.titles || {}), ...titles }, credits: [...new Set([...(had?.credits || []), ...credits])] })
    return kept
  }

  /** The id's served titles in hand now (fresh), or null. @param {string} id */
  const freshTitles = (id) => { const t = titleFiles.get(id); return t && now() - t.at < ttlMs ? t : null }

  /**
   * Ask the index server to judge an episode its file does not list (`POST /requests`, docs/coolify.md in the index repo):
   * - 200 `{ episode }`: the answer itself, kept at once;
   * - 202 `{ queued, retryAfterSeconds, poll, queue }`: queued; `poll` (the id file for that episode) is read once after
   *   `retryAfterSeconds` (5-300 s), and `queue` (position, wait) is kept for the screen;
   * - 503 `{ reasons }`: the server's publish guard refuses; not asked again before its `retry-after` (an hour).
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
        if (body?.queue) queued.set(key, body.queue)
        const seconds = Number(body?.retryAfterSeconds)
        const wait = Math.min(300, Math.max(5, Number.isFinite(seconds) ? seconds : 5))
        const poll = typeof body?.poll === 'string' && body.poll.startsWith('/') ? body.poll : `/anime/anilist/${id}.json?episode=${ep}`
        schedule(() => { pollEpisode(id, poll) }, wait * 1000)
        return
      }
      if (res.status === 503) {
        const after = Number(res.headers?.get?.('retry-after'))
        requested.set(key, now() + (Number.isFinite(after) && after > 0 ? after : 3600) * 1000 - RELEASE_INDEX_REQUEST_GAP_MS)
      }
    } catch {
      // The next search asks again after the gap.
    } finally {
      clearTimeout(timer)
    }
  }

  /** Read a queued episode's `poll` file once; an episode still missing is asked again by the next search after the gap. */
  async function pollEpisode (id, poll) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const body = await getJson(poll, controller.signal)
      if (body) storeIdFile(id, body)
    } catch {
      // As above: the next search asks again.
    } finally {
      clearTimeout(timer)
    }
  }

  /** GET a JSON path of the index: the body, null on 404; throws on any other failure. @param {string} path @param {AbortSignal} signal */
  async function getJson (path, signal) {
    const res = await fetchImpl(`${base}${path}`, { signal, headers: { accept: 'application/json' } })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }

  /** An id's file (the index's per-id answer), or null when the index does not serve the id (404). @param {string} id @param {AbortSignal} signal */
  const readIdFile = (id, signal) => getJson(`/anime/anilist/${id}.json`, signal)

  /** Read the target's id file, unless a fresh answer is in hand; never rejects. */
  function prefetch (target) {
    const key = keyOf(target)
    if (!key || fresh(key)) return Promise.resolve()
    const [id, ep] = key.split(':')
    if (inFlight.has(id)) return /** @type {Promise<void>} */ (inFlight.get(id))
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const job = (async () => {
      try {
        // null: the index judged nothing of this id yet, an answer of no rows (not an outage); the episode is asked for.
        const body = await readIdFile(id, controller.signal)
        if (!body) titleFiles.set(id, { at: now(), titles: {}, credits: [] })
        const listed = body ? storeIdFile(id, body).has(ep) : false
        if (!listed) {
          answers.set(key, { at: now(), releases: [], possiblyInaccurate: [], privatelyAvailable: [] })
          failed.delete(key)
          requestEpisode(target, id, ep)
        }
      } catch (e) {
        outages.count++
        outages.lastError = controller.signal.aborted ? `timeout ${timeoutMs}ms` : String(/** @type {any} */ (e)?.message || e)
        outages.lastAt = now()
        failed.add(key)
      } finally {
        clearTimeout(timer)
        inFlight.delete(id)
      }
    })()
    inFlight.set(id, job)
    return job
  }

  /** The releases of the target's episode in hand now (none while pending or after an outage). */
  const releases = (target) => { const key = keyOf(target); return (key && fresh(key)?.releases) || [] }

  /** @type {Map<string, Promise<any>>} by AniList id: a titles-only read of the id file */
  const titleReads = new Map()
  /** @type {Map<string, { at: number, pools: Record<string, any[]> } | Promise<any>>} by pool file path */
  const poolFiles = new Map()

  /** The served answer of the target's episode in hand now, or null. */
  const answerOf = (target) => { const key = keyOf(target); return (key && fresh(key)?.answer) || null }

  /**
   * The modal's list and AutoGrab's pick for the target's episode with one viewer's preferences (`POST /rank`, index master
   * scripts/vps-server.mjs; the body is docs/api-schema.json `RankResponse`: `sections`, `pick`, `autoplay`, `hiddenRevisions`,
   * `resolution`, `shiru`). Computed per request on the server, never stored there. Never rejects:
   *   200 `{ status: 'ok', body }`;
   *   404 `{ status: 'none' }`: the index has no grab target for the episode;
   *   503 `{ status: 'refused', retryAfterSeconds }`: the server's publish guard refuses to rank (retry-after an hour);
   *   504 / 429 `{ status: 'busy', retryAfterSeconds }`: past the server's cap, or too many requests;
   *   anything else, a timeout or no connection `{ status: 'unreachable' }`.
   * A 400 (preferences the server refuses: an app bug, never a viewer's) is `refused` with the server's `error`.
   * @param {{ anilistId: number, episode?: number, nextEpisode?: number }} target
   * @param {Record<string, any>} [prefs] `rankPrefs.js` `rankPrefsFor`
   * @param {{ timeoutMs?: number }} [o]
   * @returns {Promise<{ status: 'ok', body: any } | { status: 'none' | 'refused' | 'busy' | 'unreachable', retryAfterSeconds?: number, error?: string }>}
   */
  async function rank (target, prefs, { timeoutMs: rankTimeoutMs = RELEASE_INDEX_RANK_TIMEOUT_MS } = {}) {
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
        body: JSON.stringify(prefs && typeof prefs === 'object' && Object.keys(prefs).length ? { anilistId: id, episode: ep, prefs } : { anilistId: id, episode: ep })
      })
      const body = await res.json().catch(() => null)
      const header = Number(res.headers?.get?.('retry-after'))
      const stated = Number(body?.retryAfterSeconds)
      const after = (d) => (Number.isFinite(header) && header > 0 ? header : Number.isFinite(stated) && stated > 0 ? stated : d)
      if (res.status === 200) {
        if (body && typeof body === 'object' && body.sections && typeof body.sections === 'object') return { status: 'ok', body }
        return { status: 'unreachable' }
      }
      if (res.status === 404) return { status: 'none' }
      if (res.status === 503) return { status: 'refused', retryAfterSeconds: after(3600) }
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

  return {
    prefetch,
    rank,
    releases,
    /**
     * The server's answer for the target's episode (what its pipeline picked, walked and delivered), or null when none is in hand.
     * The download hand-off is `handoff` (`torrentUrl`: the listing's public .torrent), the delivered release `delivered.hash`.
     */
    answer: answerOf,
    /**
     * The answer's candidate pool (served apart, `answer.pool.file` keyed by `answer.pool.key`): each row's hash, title, group, host,
     * kind, size, seeders, trusted, SeaDex marks and why the pick refused it. [] when the answer has none; null when unreachable.
     * Never rejects.
     */
    async loadPool (target) {
      const ref = answerOf(target)?.pool
      if (!ref?.file || !ref.key || !String(ref.file).startsWith('/anime/pool/')) return []
      let entry = poolFiles.get(ref.file)
      if (entry && !(entry instanceof Promise) && now() - entry.at >= ttlMs) entry = undefined
      if (!entry) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        entry = getJson(ref.file, controller.signal)
          .then((body) => { const kept = { at: now(), pools: body?.pools && typeof body.pools === 'object' ? body.pools : {} }; poolFiles.set(ref.file, kept); return kept })
          .catch(() => { poolFiles.delete(ref.file); return null })
          .finally(() => clearTimeout(timer))
        poolFiles.set(ref.file, entry)
      }
      const kept = await entry
      if (!kept) return null
      return Array.isArray(kept.pools[ref.key]) ? kept.pools[ref.key] : []
    },
    /**
     * The show's served episode titles in hand now, without a request: `{ titles: { [episode]: { text, ja } }, credits }`, or
     * null. Surfaces that show many shows at once (cards) read only this.
     * @param {number | string} anilistId
     */
    episodeTitles: (anilistId) => freshTitles(String(anilistId)),
    /**
     * The show's served episode titles, reading its id file (one request per show, shared with the release search's) when none
     * are in hand. Null when the index cannot be reached; never rejects.
     * @param {number | string} anilistId
     */
    async loadEpisodeTitles (anilistId) {
      const id = String(anilistId)
      if (!/^\d+$/.test(id)) return null
      const have = freshTitles(id)
      if (have) return have
      if (inFlight.has(id)) {
        await inFlight.get(id)
        return freshTitles(id)
      }
      if (!titleReads.has(id)) {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        titleReads.set(id, (async () => {
          try {
            const body = await readIdFile(id, controller.signal)
            if (body) storeIdFile(id, body)
            else titleFiles.set(id, { at: now(), titles: {}, credits: [] })
          } catch {
            // No titles this time; the next surface asks again.
          } finally {
            clearTimeout(timer)
            titleReads.delete(id)
          }
        })())
      }
      await titleReads.get(id)
      return freshTitles(id)
    },
    /** `releaseIndexSearch.js` rows: what the search's name stage and the walk read, plus the index's checks of the release. */
    rows: (target) => releases(target).map((r) => ({
      btih: r.btih,
      name: r.name,
      size: r.size ?? null,
      nyaa: r.nyaa ?? null,
      // Anime Tosho NEW's release id: what names a release only Anime Tosho lists (no nyaa id).
      atId: Number.isSafeInteger(r.atId) ? r.atId : null,
      uploaded: r.uploaded ?? null,
      downloads: Number.isSafeInteger(r.downloads) ? r.downloads : null,
      // The index's own scrape of nyaa's tracker; null when unknown, never 0.
      seeders: Number.isSafeInteger(r.seeders) ? r.seeders : null,
      // When the index measured that count (owner 2026-11-02: "the app should show an old count as old"); null when unknown.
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
     * The episode's stale rows (`possiblyInaccurate[]` entries with `stale: true`): releases earlier monthly runs listed and the
     * latest no longer finds, with when they were last seen (owner 2026-11-03). Shown first in Possibly inaccurate, never taken.
     */
    /**
     * The episode's private-tracker-only releases (`privatelyAvailable[]`, owner 2026-11-03): their own section after Usenet, never
     * downloaded. Only the tracker's domain is kept (`privateReleases.js` `trackerDomain`), never an announce URL.
     */
    privateRows: (target) => {
      const key = keyOf(target)
      return ((key && fresh(key)?.privatelyAvailable) || [])
        // The served PrivateRow: `hash`, `title`, `size`, `trackerHosts` (hosts only, never an announce URL). It states no upload date.
        .map((r) => ({ btih: r?.hash, name: r?.title, size: r?.size ?? null, tracker: Array.isArray(r?.trackerHosts) ? r.trackerHosts[0] ?? null : null, uploaded: null }))
    },
    staleRows: (target) => {
      const key = keyOf(target)
      const list = (key && fresh(key)?.possiblyInaccurate) || []
      return list.filter((r) => r?.stale === true)
        .map((r) => ({ btih: r.btih, name: r.name, size: r.size ?? null, seeders: Number.isSafeInteger(r.seeders) ? r.seeders : null,
          lastSeenAt: typeof r.lastSeenAt === 'string' ? r.lastSeenAt : null, uploaded: typeof r.uploaded === 'string' ? r.uploaded : null }))
    },
    /** `releaseIndexProof.js` rows: the index's tier 1-2 answers (a file AniDB identified by its hash), by file name only. */
    proofs: (target) => releases(target).filter((r) => (r.tier === 1 || r.tier === 2) && typeof r.file === 'string' && r.file)
      .map((r) => ({ btih: r.btih, file: r.file, size: null })),
    /** 'ok' (answered), 'pending' (asked, not answered yet), 'outage', or 'idle' (not asked). */
    status (target) {
      const key = keyOf(target)
      if (key && fresh(key)) return 'ok'
      if (key && inFlight.has(key.split(':')[0])) return 'pending'
      return key && failed.has(key) ? 'outage' : 'idle'
    },
    outages: () => ({ ...outages }),
    /** The server's queue for an asked episode (position, estimated wait), or null once answered or never queued. */
    queue: (target) => { const key = keyOf(target); return (key && queued.get(key)) || null },
    /**
     * The index's check of a release's nyaa listing (`GET /releases/{btih}/existence?maxAge=`): `{ nyaa, status: 'present' |
     * 'deleted' | null, checkedAt, stale? }`: the server rechecks Nyaa within the request; `stale: true` means it could not ask
     * Nyaa, and the caller then asks Nyaa itself (fail closed). Null when the index does not serve
     * the release or cannot be reached. Never rejects.
     * @param {string} btih @param {number} [maxAgeSeconds]
     */
    async existence (btih, maxAgeSeconds = 600) {
      const hash = String(btih || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash)) return null
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const res = await fetchImpl(`${base}/releases/${hash}/existence?maxAge=${Math.max(60, Math.floor(maxAgeSeconds))}`,
          { signal: controller.signal, headers: { accept: 'application/json' } })
        if (!res.ok) return null
        return await res.json()
      } catch {
        return null
      } finally {
        clearTimeout(timer)
      }
    },
    /** The shared seeder counts of every answer in hand, as the modal's hand checks: `{ hash: { seeders, at } }`. */
    sharedSeederChecks () {
      /** @type {Record<string, { seeders: number, at: number }>} */
      const out = {}
      for (const a of answers.values()) {
        for (const r of a.releases) {
          const s = r?.seedersShared
          const at = Date.parse(s?.checkedAt || '')
          if (!s || !Number.isSafeInteger(s.seeders) || !Number.isFinite(at) || !/^[a-f0-9]{40}$/.test(String(r.btih))) continue
          if (!out[r.btih] || out[r.btih].at < at) out[r.btih] = { seeders: s.seeders, at }
        }
      }
      return out
    },
    /**
     * Post a measured seeder count (only for a release the index listed: the index refuses others). Fire and forget; never rejects.
     * @param {string} btih @param {{ seeders: number, leechers?: number | null, downloads?: number | null, checkedAt?: string }} count
     *   `downloads`: the swarm's completed count the tracker stated beside the seeders.
     */
    async postSeeders (btih, { seeders, leechers = null, downloads = null, checkedAt = new Date(now()).toISOString() }) {
      const hash = String(btih || '').toLowerCase()
      if (!/^[a-f0-9]{40}$/.test(hash) || !Number.isSafeInteger(seeders) || seeders < 0) return false
      const listed = [...answers.values()].some((a) => a.releases.some((r) => r.btih === hash))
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
    }
  }
}

/** @type {ReturnType<typeof createReleaseIndexClient> | null} */
let connected = null
/** @type {{ close: () => void } | null} */
let events = null

/** The connected client, or null. */
export const releaseIndexClient = () => connected
/** The leads the index's events brought (`createLeadStore`: the home feed reads `recent()`), or null when nothing is connected. */
export const releaseIndexEventStore = () => events?.store || null

/**
 * Share a seeder count the app measured, whatever measured it (owner 2026-11-02: "Can the app like always send the data if it has
 * it already"): AutoGrab's tracker scrapes as well as the modal's Check seeders. Fire and forget; nothing when no index is connected.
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
export function connectReleaseIndex ({ url, fetch: fetchImpl, wake } = {}) {
  events?.close()
  events = null
  connected = null
  const base = releaseIndexBase(url)
  if (!base) {
    setReleaseIndexCandidateSource(null)
    setReleaseIndexProofSource(null)
    setReleaseIndexStaleSource(null)
    setReleaseIndexPrivateSource(null)
    return null
  }
  const client = createReleaseIndexClient({ base, fetch: fetchImpl })
  setReleaseIndexCandidateSource(client.rows)
  setReleaseIndexProofSource(client.proofs)
  setReleaseIndexStaleSource(client.staleRows)
  setReleaseIndexPrivateSource(client.privateRows)
  // `latest.json`, re-read every few minutes (a static file: free), in place of the SSE stream every app held open.
  events = connectReleaseIndexEvents({ url: `${base}/latest.json`, fetch: fetchImpl, wake })
  connected = client
  return client
}
