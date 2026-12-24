import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/** How many lists are kept in memory. */
const MAX_IN_MEMORY = 500

/** The viewer wants no resolution before others. (Nothing said at all is 1080p, which lists are sorted for unless someone asks otherwise.) */
export const ANY = 'any'
export const resolutionOf = (value) => (value === ANY ? ANY : /^(\d{3,4})p?$/i.exec(String(value || '').trim())?.[1] || '1080')

/** What the private server sends is only used and passed on when it has the shape of a list. A section it names but leaves empty is dropped. */
export function isList (list) {
  if (!list?.sections || typeof list.sections !== 'object' || Array.isArray(list.sections)) return false
  for (const [name, section] of Object.entries(list.sections)) if (section == null) delete list.sections[name]
  const sections = Object.values(list.sections)
  return sections.length > 0 && sections.every((section) => Array.isArray(section) && section.every((release) => !!release && typeof release === 'object'))
}

export const countReleases = (payload) => Object.entries(payload?.sections || {}).reduce((sum, [name, list]) => sum + (name !== 'raw' && Array.isArray(list) ? list.length : 0), 0)

/**
 * The release lists on this device: a file for each episode and resolution, the last ones used in memory, and the snapshot behind them.
 * Which of two lists is kept is decided here and nowhere else.
 *
 * @typedef {{ json: string, gz: Buffer, builtAt: string, cacheSource: string, outdated?: boolean, triedAt?: number, kept?: boolean }} Entry
 * `outdated`: it stands in for one that has to be built. `triedAt`: when nothing was found last, so it was left as it is. `kept`:
 * what was brought was not saved.
 * @param {{ dataDir: string, seedStore: any, nowFn: () => number, getTrackers: () => string[], log: (...args: any[]) => void }} o
 */
export function createListStore ({ dataDir, seedStore, nowFn, getTrackers, log }) {
  const root = path.join(dataDir, 'anilist')
  /** @type {Map<string, Entry>} the last one used comes last */
  const mem = new Map()
  /** @type {Map<string, number>} when an episode was looked for and nothing was found, while there is a list with something in it */
  const triedInVain = new Map()
  const recentEvents = []
  const stats = { cachedFiles: 0, builtCount: 0, memHits: 0, diskHits: 0, seedHits: 0, misses: 0 }
  let turn = 0

  function remember (map, key, value) {
    map.delete(key)
    map.set(key, value)
    while (map.size > MAX_IN_MEMORY) map.delete(map.keys().next().value)
  }

  /** Each resolution has a list of its own. The one for 1080p has the plain name, and only that one is passed on to other devices. */
  function fileOf (id, ep, resolution = '') {
    const wanted = resolutionOf(resolution)
    return path.join(root, String(id), wanted === '1080' ? `${ep}.rank.json.gz` : `${ep}.rank.${wanted}.json.gz`)
  }

  function countFiles () {
    if (!fs.existsSync(root)) return 0
    return fs.readdirSync(root, { withFileTypes: true }).filter((dir) => dir.isDirectory())
      .reduce((sum, dir) => sum + fs.readdirSync(path.join(root, dir.name)).filter((name) => /\.rank\.(?:\w+\.)?json\.gz$/.test(name)).length, 0)
  }
  stats.cachedFiles = countFiles()

  /** @param {string} file @returns {Entry | null} */
  function readFile (file) {
    try {
      const gz = fs.readFileSync(file)
      const json = zlib.gunzipSync(gz).toString('utf8')
      // The file's own time is when it was saved here; a list taken from another index can have been built long before.
      const savedMs = fs.statSync(file).mtimeMs
      const builtMs = Date.parse(String(JSON.parse(json)?.builtAt || ''))
      return { json, gz, builtAt: new Date(builtMs > 0 ? Math.min(builtMs, savedMs) : savedMs).toISOString(), cacheSource: 'hit' }
    } catch { return null }
  }

  /** What is saved for a resolution. The usual list is better than none, and there at once. */
  function readFiles (id, ep, resolution) {
    const usual = () => readFile(fileOf(id, ep))
    if (resolutionOf(resolution) === '1080') return usual()
    const own = readFile(fileOf(id, ep, resolution))
    // New episodes are looked for in the usual list only: without a list of its own, or when more was found since then, it is shown until
    // that one is built (again).
    const other = usual()
    if (!own) return other && { ...other, outdated: true }
    if (!other || Date.parse(other.builtAt) <= Date.parse(own.builtAt)) return own
    const list = JSON.parse(own.json)
    // There can always be fewer of one resolution: more is only what was not there yet when this list was built.
    const hasMore = countReleases(JSON.parse(other.json)) > Math.max(countReleases(list), Number(list.usualReleases) || 0)
    return hasMore ? { ...other, outdated: true } : own
  }

  /** @returns {Entry | null} */
  function readSnapshot (id, ep, resolution) {
    if (!seedStore.ready) return null
    const payload = seedStore.getRankPayload(id, ep, { trackers: getTrackers(), resolution: resolution === ANY ? '' : resolution })
    if (!payload) return null
    const wrapped = { ...payload, anilistId: id, episode: ep, builtAt: payload.seededAt || new Date().toISOString() }
    const json = JSON.stringify(wrapped)
    return { json, gz: zlib.gzipSync(Buffer.from(json, 'utf8')), builtAt: wrapped.builtAt, cacheSource: 'seed' }
  }

  /** @returns {Entry | null} */
  function read (id, ep, resolution = '') {
    const wanted = String(resolution || '').replace(/p$/i, '').trim()
    const key = wanted ? `${id}:${ep}:${wanted}` : `${id}:${ep}`
    let entry = mem.get(key) || null
    if (entry) stats.memHits++
    else if ((entry = readFiles(id, ep, wanted))) stats.diskHits++
    else if ((entry = readSnapshot(id, ep, wanted))) stats.seedHits++
    else {
      stats.misses++
      return null
    }
    entry.triedAt = triedInVain.get(`${id}:${ep}:${resolutionOf(wanted)}`)
    remember(mem, key, entry)
    return entry
  }

  const isEmpty = (entry) => countReleases(JSON.parse(entry.json)) === 0

  /** A list as it is sent, without saving it. @returns {Entry} */
  function unsaved (id, ep, payload) {
    const json = JSON.stringify({ ...payload, anilistId: id, episode: ep })
    return { json, gz: zlib.gzipSync(Buffer.from(json, 'utf8')), builtAt: new Date(Date.parse(String(payload?.builtAt || '')) || nowFn()).toISOString(), cacheSource: 'built', kept: true }
  }

  /**
   * @param {{ fromUpstream?: boolean, resolution?: string }} [o] `fromUpstream`: the list was built elsewhere, so it keeps the time it
   *   was built there. Stamping it with the download time made week-old lists count as fresh once the upstream was gone.
   * @returns {Entry}
   */
  function write (id, ep, payload, { fromUpstream = false, resolution = '' } = {}) {
    const wanted = resolutionOf(resolution)
    const theirMs = fromUpstream ? Date.parse(String(payload?.builtAt || '')) : NaN
    const wrapped = {
      ...payload,
      anilistId: id,
      episode: ep,
      builtAt: new Date(theirMs > 0 ? Math.min(theirMs, nowFn()) : nowFn()).toISOString(),
      ...(fromUpstream && !(theirMs > 0) ? { undated: true } : {})
    }
    if (wanted !== '1080') {
      const usual = readFile(fileOf(id, ep))
      wrapped.usualReleases = usual ? countReleases(JSON.parse(usual.json)) : 0
    }
    const json = JSON.stringify(wrapped)
    const gz = zlib.gzipSync(Buffer.from(json, 'utf8'))
    const file = fileOf(id, ep, resolution)
    const existed = fs.existsSync(file)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp.${process.pid}`
    fs.writeFileSync(tmp, gz)
    fs.renameSync(tmp, file)
    /** @type {Entry} */
    const entry = { json, gz, builtAt: wrapped.builtAt, cacheSource: 'built' }
    for (const key of [...mem.keys()]) if (key === `${id}:${ep}` || key.startsWith(`${id}:${ep}:`)) mem.delete(key)
    triedInVain.delete(`${id}:${ep}:${wanted}`)
    remember(mem, `${id}:${ep}:${wanted}`, entry)
    if (wanted === '1080') remember(mem, `${id}:${ep}`, entry)
    stats.builtCount++
    if (!existed) stats.cachedFiles++
    const top = wrapped?.sections?.recommended?.[0] || null
    recentEvents.unshift({ anilistId: id, episode: ep, at: wrapped.builtAt, count: wrapped?.sections?.raw?.length || 0, topTitle: top?.displayName || top?.title || null })
    if (recentEvents.length > 100) recentEvents.length = 100
    return entry
  }

  /** A full disk or a locked folder is no reason to keep a list from whoever asked for it. @returns {Entry} */
  function writeOrGive (id, ep, payload, o) {
    try { return write(id, ep, payload, o) } catch (err) {
      log('could not save a list:', err?.code || err?.message || err)
      return unsaved(id, ep, payload)
    }
  }

  return {
    stats,
    recentEvents,
    read,
    write,
    isEmpty,
    /** Which time around it is: what was asked for before everything was cleared is not saved any more. */
    turn: () => turn,

    /**
     * Saves a list with releases in it from the server, unless this device built a newer one while the server was away: then that one is
     * given back. What could be found here in an outage can be little, so a newer list with fewer releases does not count as better.
     * @param {{ resolution?: string, asked?: number, mustSave?: boolean }} [o] `asked`: the turn it was asked for in. `mustSave`: a list
     *   that cannot be saved is an error.
     * @returns {Entry}
     */
    keepNewer (id, ep, payload, { resolution = '', asked = turn, mustSave = false } = {}) {
      if (asked !== turn) return unsaved(id, ep, payload)
      const own = readFile(fileOf(id, ep, resolution))
      const theirs = payload?.undated ? NaN : Date.parse(String(payload?.builtAt || ''))
      if (own) {
        const list = JSON.parse(own.json)
        // One without a date says nothing about its age: it only takes the place of another such, and any list takes its place.
        const isNewer = !list.undated && (!theirs || Date.parse(own.builtAt) > Math.min(theirs, nowFn()))
        if (isNewer && countReleases(list) >= countReleases(payload)) return { ...own, kept: true }
      }
      return (mustSave ? write : writeOrGive)(id, ep, payload, { fromUpstream: true, resolution })
    },

    /**
     * Saves what this device has found. Nothing does not take the place of something, but it is remembered that it was looked for.
     * @returns {Entry}
     */
    keepBuilt (id, ep, payload, { resolution = '', asked = turn } = {}) {
      if (asked !== turn) return unsaved(id, ep, payload)
      const have = countReleases(payload) ? null : read(id, ep, resolution)
      if (!have || isEmpty(have)) return writeOrGive(id, ep, payload, { resolution })
      have.triedAt = nowFn()
      remember(triedInVain, `${id}:${ep}:${resolutionOf(resolution)}`, have.triedAt)
      return have
    },

    /** How long ago the usual list was built or, since then, looked for in vain; null without one saved here. A list from the server can have been old already. */
    sinceLookedFor (id, ep) {
      let savedMs = 0
      try { savedMs = fs.statSync(fileOf(id, ep)).mtimeMs } catch { return null }
      const entry = read(id, ep)
      return nowFn() - Math.max(Math.min(savedMs, Date.parse(entry?.builtAt || '') || Infinity), entry?.triedAt || 0)
    },

    /** What is in memory is read again, from another snapshot for one. */
    forget () { mem.clear() },

    /** @param {{ files: boolean }} o */
    clear ({ files }) {
      turn++
      mem.clear()
      triedInVain.clear()
      if (!files) return
      try { fs.rmSync(root, { recursive: true, force: true }) } catch {}
      stats.cachedFiles = 0
    }
  }
}
