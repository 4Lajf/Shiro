/**
 * The hosted release index's client (owner 2026-11-01, "yeah we would like to build that"; 2026-11-02, "The app should relay only
 * on our api"): the index's answer for a target's (AniList id, episode), read by the built-in Shiru source (`shiruSource.js`), which
 * waits for it (bounded by `RELEASE_INDEX_TIMEOUT_MS`) and runs its small fallback only when the index is down or has no rows. The
 * answer also feeds the identity hooks (`releaseIndexSearch.js` rows, `releaseIndexProof.js` proofs) from memory.
 *
 * Reads are the index's static files (worker/README.md in the index repo: free and unlimited on Cloudflare): an AniList id's file,
 * every judged episode inside, read through its bucket `/anime/bucket/{id % 2048}.json` (inline, or naming its own path), and
 * `/anime/anilist/{id}.json` while the bucket layout is not deployed. An episode the file does not list was never judged: the app
 * asks for it (`POST /requests`) and reads the file again after the index's `retryAfterSeconds`.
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

// The hosted index (owner 2026-11-02: "okay than do it", deployed on Cloudflare); the `releaseIndexUrl` setting overrides it, '' disconnects.
export const RELEASE_INDEX_DEFAULT_URL = 'https://anime-release-index.szymonkoziarz12.workers.dev'
// The built-in source waits at most this long before its fallback runs: ONE PIECE's id file is 4.5 MB (0.55 MB compressed), and
// NARUTO Shippuuden's 2.5 MB file took 850 ms on the index's own line (index-deploy session, 2026-11-02).
export const RELEASE_INDEX_TIMEOUT_MS = 8000
// Ids are read through `/anime/bucket/{id % RELEASE_INDEX_BUCKETS}.json` (index worker/README.md, Layout).
export const RELEASE_INDEX_BUCKETS = 2048
// An answer is reused this long (a new episode's answers arrive as events in between).
export const RELEASE_INDEX_TTL_MS = 10 * 60 * 1000
// An episode asked for is not asked again within this long (the index answers a repeat within 10 minutes from its queue).
export const RELEASE_INDEX_REQUEST_GAP_MS = 10 * 60 * 1000
// Every seeder count the app measures is sent (owner 2026-11-02: "always send the data if it has it already"; the index moves to
// the owner's VPS, so no per-day request cap applies): gathered for a moment so one scrape's counts leave together.
export const RELEASE_INDEX_SHARE_EVERY_MS = 2000
export const RELEASE_INDEX_SHARE_MAX = Infinity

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

  /**
   * Ask the index to judge an episode its file does not list, then read the file again once (after its `retryAfterSeconds`).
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
      if (!res.ok) return
      const body = await res.json().catch(() => null)
      const wait = Math.min(15 * 60, Math.max(5, Number(body?.retryAfterSeconds) || 90))
      schedule(() => { answers.delete(key); prefetch(target) }, wait * 1000)
    } catch {
      // The next search asks again after the gap.
    } finally {
      clearTimeout(timer)
    }
  }

  /** @type {Map<number, { at: number, body: any }>} by bucket number: a bucket read, reused like an answer (`ttlMs`) */
  const buckets = new Map()
  // The bucket count (index worker/README.md, Layout): 2048 unless a bucket or `health.json` `layout.buckets` says otherwise.
  let bucketCount = RELEASE_INDEX_BUCKETS

  /** GET a JSON path of the index: the body, null on 404; throws on any other failure. @param {string} path @param {AbortSignal} signal */
  async function getJson (path, signal) {
    const res = await fetchImpl(`${base}${path}`, { signal, headers: { accept: 'application/json' } })
    if (res.status === 404) return null
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }

  /** The bucket holding `n`, from memory while fresh. null: no bucket at that path (404). @param {number} n @param {AbortSignal} signal */
  async function readBucket (n, signal) {
    const hit = buckets.get(n)
    if (hit && now() - hit.at < ttlMs) return hit.body
    const body = await getJson(`/anime/bucket/${n}.json`, signal)
    if (body) buckets.set(n, { at: now(), body })
    return body
  }

  /**
   * An id's file (the index's per-id answer), or null when the index does not serve the id. Read through its bucket
   * (`/anime/bucket/{id % buckets}.json`: the file inline, or `{ file }` naming its own path); a bucket that names the id as
   * missing means not served. While a bucket path answers 404 (the layout not deployed yet, or that bucket absent), the per-id
   * file `/anime/anilist/{id}.json` answers instead, as before the bucket layout.
   * @param {string} id @param {AbortSignal} signal
   */
  async function readIdFile (id, signal) {
    let bucket = await readBucket(Number(id) % bucketCount, signal)
    if (bucket && Number.isSafeInteger(bucket.buckets) && bucket.buckets > 0 && bucket.buckets !== bucketCount) {
      const health = await getJson('/health.json', signal).catch(() => null)
      const count = Number(health?.layout?.buckets) || bucket.buckets
      if (count !== bucketCount) {
        bucketCount = count
        bucket = await readBucket(Number(id) % bucketCount, signal)
      }
    }
    if (!bucket) return getJson(`/anime/anilist/${id}.json`, signal)
    const entry = bucket.ids?.[String(id)]
    if (!entry) return null
    if (typeof entry.file === 'string' && entry.file.startsWith('/') && !entry.episodes) return getJson(entry.file, signal)
    return entry
  }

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
        let listed = false
        if (body) {
          const at = now()
          for (const [n, e] of Object.entries(body?.episodes || {})) {
            answers.set(`${id}:${n}`, { at, releases: Array.isArray(e?.releases) ? e.releases : [],
              possiblyInaccurate: Array.isArray(e?.possiblyInaccurate) ? e.possiblyInaccurate : [],
              privatelyAvailable: Array.isArray(e?.privatelyAvailable) ? e.privatelyAvailable : [] })
            failed.delete(`${id}:${n}`)
            if (n === ep) listed = true
          }
        }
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

  return {
    prefetch,
    releases,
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
      // Where the index found the release (`['nyaa', 'animetosho']`).
      source: Array.isArray(r.source) ? r.source.map(String) : [],
      // Nyaa's trusted flag on the release's listing: true, false, or null when the index doesn't know.
      nyaaTrusted: typeof r.nyaaTrusted === 'boolean' ? r.nyaaTrusted : null,
      // Listed by earlier runs, not by the latest: such a row belongs in Possibly inaccurate, never in AutoGrab's pool.
      stale: r.stale === true,
      existence: r.existence ?? null,
      seedersShared: r.seedersShared ?? null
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
        .map((r) => ({ btih: r?.btih, name: r?.name, size: r?.size ?? null, tracker: r?.tracker ?? r?.domain ?? null, uploaded: r?.uploaded ?? null }))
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
    /**
     * The index's check of a release's nyaa listing (`GET /releases/{btih}/existence?maxAge=`): `{ nyaa, status: 'present' |
     * 'deleted' | null, checkedAt, stale? }`; a stale answer queues a recheck at the index. Null when the index does not serve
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
