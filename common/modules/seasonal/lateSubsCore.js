/**
 * Which requests the poster's "later than usual" banner makes for its release history, and what it shows from them (lateSubs.js
 * is the app's side; delayNoticeCore.js `lateSubNoticeFrom` reads the result).
 *
 * The history is each recent episode's `arrivals` (when its releases first appeared, per group, and when the server judged it).
 * Until 2026-11-11 the app read it from the episode's own file: up to 7 files for every airing show, every 30 minutes, again at
 * every app start (about 148 KB per show to use 1.5 KB; 85% of a default viewer's requests in the server's limit test). Now:
 *
 * - The server writes ONE small file for all airing shows, `/airing-arrivals.json`:
 *   `{ at, shows: { "<anilistId>": { "<episode>": { at, first, byGroup } } } }`, the same `arrivals` objects, for each show's
 *   newest 7 aired episodes that have an answer. It is read at most once per 30 minutes, and the time it was last asked for is
 *   kept across app starts together with what it held, so a restart reads nothing new.
 * - A show the file holds is served from the file: no episode file is read for it. An episode the file does not hold has no
 *   arrivals.
 * - A show the file does not hold (on the viewer's lists, airing by AniList, not in the server's schedule) keeps the reading of
 *   its own episode files, at most once per 30 minutes per show, also kept across app starts.
 * - The file is not there (404: a server from before the file): every show is read the old way.
 * - The file could not be read for another reason (the server is down or busy): nothing more is asked of it for 5 minutes; what
 *   was read before keeps being shown.
 *
 * Pure: the clock, the requests, the storage and the publishing are given.
 */
import { readArrivals } from './delayNoticeCore.js'

export const REFRESH = 30 * 60 * 1000
export const RETRY = 5 * 60 * 1000
export const HISTORY = 7
/** Per-show readings kept across app starts: the most recently asked. */
export const KEEP_SHOWS = 300

/** The aired episodes to read: the newest aired and the six before it, with their AniList air times (ms). */
export function episodesToRead (media, now = Date.now()) {
  const nodes = (media?.airingSchedule?.nodes || []).map((n) => ({ episode: Number(n.episode), airedAt: Number(n.airingAt) * 1000 }))
    .filter((n) => Number.isFinite(n.episode) && Number.isFinite(n.airedAt) && n.airedAt <= now)
    .sort((a, b) => a.episode - b.episode)
  return nodes.slice(-HISTORY)
}

/** A show whose banner is looked at: airing by AniList. */
export const isAiring = (media) => !!media?.id && (media.status === 'RELEASING' || !!media.nextAiringEpisode)

/** The file's body, when it has the agreed shape. @param {any} body @returns {{ at: string | null, shows: Record<string, Record<string, any>> } | null} */
export function readFileBody (body) {
  if (!body || typeof body !== 'object' || !body.shows || typeof body.shows !== 'object' || Array.isArray(body.shows)) return null
  return { at: typeof body.at === 'string' ? body.at : null, shows: body.shows }
}

/**
 * Whether the file's entry for a show answers for these episodes: it holds at least one of them. An entry with none of the
 * episodes asked about (2026-11-12: ONE PIECE listed under 1179-1184 and 99999 while 1141-1147 had aired) says nothing about this
 * show, so the show is read as one the file does not hold.
 * @param {Record<string, any> | null | undefined} entry the show's map by episode number in the file
 * @param {Array<{ episode: number }>} eps the episodes asked about
 */
export function fileAnswersFor (entry, eps) {
  if (!entry || typeof entry !== 'object') return false
  return eps.some((e) => Object.hasOwn(entry, String(e.episode)))
}

/** `eps` with each episode's arrivals from a map by episode number (null where it holds none). */
const withArrivals = (eps, byEpisode) => eps.map((e) => ({ ...e, arrivals: byEpisode?.[e.episode] ?? null }))

/**
 * @param {{
 *   base: () => string,
 *   fetchFile: (base: string) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>,
 *   fetchEpisode: (base: string, id: number, episode: number) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>,
 *   load: (name: 'airingArrivals' | 'airingArrivalsShows') => any,
 *   save: (name: 'airingArrivals' | 'airingArrivalsShows', value: any) => void,
 *   publish: (byMedia: Record<number, Array<{ episode: number, airedAt: number, arrivals: any }>>) => void,
 *   now?: () => number,
 *   onError?: (what: string, error: unknown) => void,
 *   parallel?: number
 * }} deps `base`: the connected server's address ('' when none)
 */
export function createLateSubs ({ base, fetchFile, fetchEpisode, load, save, publish, now = Date.now, onError, parallel = 4 }) {
  /** @type {{ base: string, askedAt: number, state: 'present' | 'absent' | 'unknown', at: string | null, shows: Record<string, any> } | null} */
  let file = null
  /** Per-show readings: id -> { askedAt, byEpisode }. @type {Record<string, { askedAt: number, byEpisode: Record<string, any> }>} */
  let shows = {}
  let loadedFor = null
  /** @type {Map<number, any>} */
  const wanted = new Map()
  /** @type {Record<number, any[]>} */
  let published = {}
  let fileRead = null
  /** The last reading of the file failed (server down or busy): no episode files are asked for until one succeeds. */
  let fileFailed = false
  const queue = []
  const reading = new Set()
  let running = 0

  /** What was kept for this server, read once; another server's is dropped. */
  function open (b) {
    if (loadedFor === b) return
    loadedFor = b
    const keptFile = load('airingArrivals')
    const keptShows = load('airingArrivalsShows')
    // Kept only once a reading has ended with an answer (the file, or "not there"), with the time it was asked for.
    file = keptFile && keptFile.base === b && Number.isFinite(keptFile.askedAt) && ['present', 'absent'].includes(keptFile.state)
      ? { base: b, askedAt: keptFile.askedAt, state: keptFile.state, at: keptFile.at ?? null, shows: keptFile.state === 'present' && keptFile.shows && typeof keptFile.shows === 'object' ? keptFile.shows : {} }
      : { base: b, askedAt: 0, state: 'unknown', at: null, shows: {} }
    shows = keptShows && keptShows.base === b && keptShows.shows && typeof keptShows.shows === 'object' ? { ...keptShows.shows } : {}
    published = {}
    fileFailed = false
  }

  function saveShows () {
    const kept = Object.entries(shows).sort((a, b) => (b[1]?.askedAt || 0) - (a[1]?.askedAt || 0)).slice(0, KEEP_SHOWS)
    shows = Object.fromEntries(kept)
    save('airingArrivalsShows', { base: loadedFor, shows })
  }

  /** Publish what changed. @param {Array<[number, any[]]>} entries */
  function show (entries) {
    let changed = false
    const next = { ...published }
    for (const [id, eps] of entries) {
      if (JSON.stringify(next[id]) === JSON.stringify(eps)) continue
      next[id] = eps
      changed = true
    }
    if (!changed) return
    published = next
    publish(published)
  }

  function readFile (b) {
    // The time is kept (with the answer) when the reading ends: an app closed in the middle reads again at its next start.
    const askedAt = now()
    file = { ...file, askedAt }
    fileRead = (async () => {
      let answered = false
      try {
        const res = await fetchFile(b)
        if (loadedFor !== b) return
        if (res.status === 404) file = { base: b, askedAt, state: 'absent', at: null, shows: {} }
        else if (res.ok) {
          const body = readFileBody(await res.json())
          if (!body) throw new Error('the file has another shape')
          file = { base: b, askedAt, state: 'present', at: body.at, shows: body.shows }
        } else throw Object.assign(new Error(`status ${res.status}`), { status: res.status })
        answered = true
        fileFailed = false
      } catch (error) {
        onError?.('the file of all airing shows', error)
        fileFailed = true
        // Asked again in 5 minutes; what was read before stays.
        if (loadedFor === b) file = { ...file, askedAt: now() - REFRESH + RETRY }
      } finally {
        fileRead = null
        if (loadedFor === b) {
          if (answered) save('airingArrivals', file)
          serveAll()
        }
      }
    })()
    return fileRead
  }

  /** A show's own episode files, at most once per 30 minutes. */
  function readShow (b, media, eps) {
    const id = media.id
    const kept = shows[id]
    if (reading.has(id) || (kept && now() - kept.askedAt < REFRESH)) return
    reading.add(id)
    // Kept (with what was read) when the reading ends.
    queue.push({ b, id, eps, askedAt: now() })
    pump()
  }

  function pump () {
    while (running < parallel && queue.length) {
      const job = queue.shift()
      running++
      readArrivals(job.eps, (episode) => fetchEpisode(job.b, job.id, episode), (episode, error) => onError?.(`episode ${episode} of ${job.id}`, error))
        .then((out) => {
          if (loadedFor !== job.b) return
          const byEpisode = Object.fromEntries(out.filter((e) => e.arrivals).map((e) => [e.episode, e.arrivals]))
          shows[job.id] = { askedAt: job.askedAt, byEpisode }
          saveShows()
          const media = wanted.get(job.id)
          const eps = media ? episodesToRead(media, now()) : []
          // A show the file took over meanwhile is served from the file.
          if (media && !(file.state === 'present' && fileAnswersFor(file.shows[job.id], eps))) show([[job.id, withArrivals(eps, byEpisode)]])
        })
        .finally(() => { reading.delete(job.id); running--; pump() })
    }
  }

  /** What one show gets now, and the reading it needs. @returns {[number, any[]] | null} */
  function serve (b, media) {
    const eps = episodesToRead(media, now())
    if (eps.length < 2) return null
    if (file.state === 'present' && fileAnswersFor(file.shows[media.id], eps)) return [media.id, withArrivals(eps, file.shows[media.id])]
    // Not in the file (or in it with none of these episodes), or no file on this server: its own episode files. While a reading of the file is under way (its answer
    // decides: the show may be in it now), or the last one failed (a server that is down or busy is not asked for more), nothing
    // more is asked; what an earlier reading kept is shown.
    if (file.state !== 'unknown' && !fileRead && !fileFailed) readShow(b, media, eps)
    return shows[media.id] ? [media.id, withArrivals(eps, shows[media.id].byEpisode)] : null
  }

  function serveAll () {
    const b = loadedFor
    show([...wanted.values()].map((media) => serve(b, media)).filter(Boolean))
  }

  return {
    /** A poster asks for its show's release history. @param {any} media */
    request (media) {
      const b = base()
      if (!b || !isAiring(media)) return
      open(b)
      wanted.set(media.id, media)
      if (!fileRead && now() - file.askedAt >= REFRESH) readFile(b)
      const entry = serve(b, media)
      if (entry) show([entry])
    },
    /** For tests: resolves when the file's reading under way (if any) and the per-show readings have ended. */
    async settled () {
      const busy = () => !!fileRead || running > 0 || queue.length > 0
      for (let i = 0; i < 50 && busy(); i++) await (fileRead || new Promise((resolve) => setTimeout(resolve, 0)))
    }
  }
}
