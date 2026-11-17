/**
 * Which requests the poster's "later than usual" banner makes for its release history, and what it shows from them (lateSubs.js
 * is the app's side; delayNoticeCore.js `lateSubNoticeFrom` reads the result).
 *
 * The history is each recent episode's `arrivals` (when its releases first appeared, per group, and when the server judged it),
 * read from ONE small file the server writes for all airing shows, `/airing-arrivals.json`:
 * `{ at, shows: { "<anilistId>": { "<episode>": { at, first, byGroup } } } }`, for each show's newest 7 aired episodes that have
 * an answer.
 *
 * - It is read at most once per 30 minutes, and the time it was last asked for is kept across app starts together with what it
 *   held, so a restart reads nothing new.
 * - A show the file holds is served from it; an episode the file does not hold has no arrivals. A show the file does not hold,
 *   or holds with none of the wanted episodes, has no history: nothing else is read for it (the fallback to every show's own
 *   episode files is gone, 13 Nov: no backwards compatibility, R14).
 * - The file is not there (404): no show has a history; it is looked for again after 30 minutes.
 * - The file could not be read for another reason (the server is down or busy): it is asked again in 5 minutes; what was read
 *   before keeps being shown.
 *
 * Pure: the clock, the request, the storage and the publishing are given.
 */

export const REFRESH = 30 * 60 * 1000
export const RETRY = 5 * 60 * 1000
export const HISTORY = 7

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
 * show.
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
 *   load: (name: 'airingArrivals') => any,
 *   save: (name: 'airingArrivals', value: any) => void,
 *   publish: (byMedia: Record<number, Array<{ episode: number, airedAt: number, arrivals: any }>>) => void,
 *   now?: () => number,
 *   onError?: (what: string, error: unknown) => void
 * }} deps `base`: the connected server's address ('' when none)
 */
export function createLateSubs ({ base, fetchFile, load, save, publish, now = Date.now, onError }) {
  /** @type {{ base: string, askedAt: number, state: 'present' | 'absent' | 'unknown', at: string | null, shows: Record<string, any> } | null} */
  let file = null
  let loadedFor = null
  /** @type {Map<number, any>} */
  const wanted = new Map()
  /** @type {Record<number, any[]>} */
  let published = {}
  let fileRead = null

  /** What was kept for this server, read once; another server's is dropped. */
  function open (b) {
    if (loadedFor === b) return
    loadedFor = b
    const keptFile = load('airingArrivals')
    // Kept only once a reading has ended with an answer (the file, or "not there"), with the time it was asked for.
    file = keptFile && keptFile.base === b && Number.isFinite(keptFile.askedAt) && ['present', 'absent'].includes(keptFile.state)
      ? { base: b, askedAt: keptFile.askedAt, state: keptFile.state, at: keptFile.at ?? null, shows: keptFile.state === 'present' && keptFile.shows && typeof keptFile.shows === 'object' ? keptFile.shows : {} }
      : { base: b, askedAt: 0, state: 'unknown', at: null, shows: {} }
    published = {}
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
      } catch (error) {
        onError?.('the file of all airing shows', error)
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

  /** What one show gets now: its history from the file, or nothing. @returns {[number, any[]] | null} */
  function serve (media) {
    const eps = episodesToRead(media, now())
    if (eps.length < 2) return null
    if (file.state === 'present' && fileAnswersFor(file.shows[media.id], eps)) return [media.id, withArrivals(eps, file.shows[media.id])]
    return null
  }

  function serveAll () {
    show([...wanted.values()].map((media) => serve(media)).filter(Boolean))
  }

  return {
    /** A poster asks for its show's release history. @param {any} media */
    request (media) {
      const b = base()
      if (!b || !isAiring(media)) return
      open(b)
      wanted.set(media.id, media)
      if (!fileRead && now() - file.askedAt >= REFRESH) readFile(b)
      const entry = serve(media)
      if (entry) show([entry])
    },
    /** For tests: resolves when the file's reading under way (if any) has ended. */
    async settled () {
      if (fileRead) await fileRead
    }
  }
}
