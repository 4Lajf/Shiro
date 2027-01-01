import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import zlib from 'node:zlib'

/** How many lists are kept in memory, and how much room they may take: one has a third of a megabyte on average. */
const MAX_IN_MEMORY = 500
const MAX_MEMORY_MB = 96
/**
 * The room the saved lists may take, in times of that in memory: 192 MB on a PC, 48 MB on a phone. A list packs to about 54 KB, so that is
 * some 3,500 and 900 of them. Only what nobody here asks for goes (`trim`), so a viewer with many shows can have more.
 */
const DISK_PER_MEMORY = 2
/** A list saved this lately stays whatever room there is: new episodes are looked for that far back, and it would only be made again. */
const TRIM_AFTER_DAYS = 31
/** How many files are looked at or removed before the window has its turn. */
const TRIM_STEP = 20
/** For so long after it was brought here, however old it was then, what the server has found is kept beside what is found here, and the other way round. */
const DAY_MS = 86400_000
const TRUST_SERVER_MS = 7 * DAY_MS
/** When the server did not say when it built its part: any list with a date is later than that. */
const NO_DATE = new Date(0).toISOString()
/** A date as it is said, also by a clock some hours ahead of the one here. One further off is no date but the time it was said. */
const saneDate = (builtMs, saidMs) => (builtMs - saidMs > DAY_MS ? saidMs : builtMs)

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

const identityOf = (release) => String(release.hash || release.key || release.link || release.title || '').toLowerCase()

const identitiesIn = (list) => new Set(Object.values(list.sections || {}).flatMap((releases) => (Array.isArray(releases) ? releases : [])).map(identityOf))

/** Those a viewer is shown: the raw section is all of them once more. */
const shownIn = (list) => identitiesIn({ sections: { ...list.sections, raw: [] } })

/**
 * One list with the releases only the other has put in: each behind the one it stands behind there, or first.
 * @param {any} list
 * @param {any} other
 * @param {{ isWanted?: (identity: string) => boolean, isLater?: boolean }} [o] `isWanted`: which of the other's count. `isLater`: the
 *   other was built later, so of a release both have it knows better how many share it.
 * @returns {{ joined: any, hasNew: boolean }}
 */
function join (list, other, { isWanted = () => true, isLater = false } = {}) {
  // The raw section is all of them once more, for whoever wants to see them: being there does not put a release before the viewer.
  const known = shownIn(list)
  const sections = { ...list.sections }
  let hasNew = false
  for (const [name, releases] of Object.entries(other.sections || {})) {
    if (!Array.isArray(releases)) continue
    // A chain, for a release to be found and put in without going through all of them: there can be thousands.
    /** @typedef {{ release: any, next: Link | null }} Link */
    /** @type {Link} */
    const start = { release: null, next: null }
    /** @type {Map<string, Link>} */
    const links = new Map()
    let at = start
    const putIn = (release, identity) => {
      at = at.next = { release, next: at.next }
      if (!links.has(identity)) links.set(identity, at)
    }
    for (const release of sections[name] || []) putIn(release, identityOf(release))
    at = start
    for (const release of releases) {
      const identity = identityOf(release)
      const stands = links.get(identity)
      if (stands) {
        at = stands
        if (isLater && isWanted(identity)) at.release = release
      } else if ((name === 'raw' || !known.has(identity)) && isWanted(identity)) {
        putIn(release, identity)
        if (name !== 'raw') hasNew = true
      }
    }
    const merged = []
    for (let link = start.next; link; link = link.next) merged.push(link.release)
    sections[name] = merged
  }
  return { joined: { ...list, sections }, hasNew }
}

/** Whether all there is of a list is some of a search that was lost. Once the device that has it has looked itself, it is as good as it gets there. */
export const isPartOnly = (list) => (list.hasOnlyPart && !list.foundHereAt) || undefined

/**
 * The release lists on this device: a file for each episode and resolution, the last ones used in memory, and the snapshot behind them.
 * Which of two lists is kept is decided here and nowhere else: the one with more in it or the later one, and what only the other has is
 * put in. Of an older list of the server only what this device had found itself is, the server has dropped the rest.
 *
 * | there is          | comes from                      | what is kept                                                                 |
 * | ----------------- | ------------------------------- | ---------------------------------------------------------------------------- |
 * | nothing           | anyone                          | what comes                                                                   |
 * | the server's      | the server, the same one        | what there is; once a day it is noted that the server still has it           |
 * | the server's      | the server, an earlier one      | what there is                                                                |
 * | the server's      | the server, a later or undated  | what comes, with what was found here in the last 7 days                      |
 * | another server's  | the server                      | what comes, with what was found here in the last 7 days                      |
 * | one found here    | the server, an earlier, no more | what there is, with what only the server has                                 |
 * | one found here    | the server, any other           | what comes, with what was found here in the last 7 days                      |
 * | any               | the server, some of a search    | what there is, with what only that has; it is no later for it                |
 * | the server's      | found here                      | both together for 7 days after the server gave it, the one with more in front |
 * | one found here    | found here                      | what comes                                                                   |
 * | one with releases | found here: nothing             | what there is; it is noted that it was looked for                            |
 *
 * What a saved list says of itself, besides its releases: `builtAt` (when the one in front was built), `undated` (the server did not say),
 * `serverBuiltAt` and `serverSaidAt` (when the server built its part, and when it last gave it), `foundHere` and `foundHereAt` (which
 * releases this device found itself, and when), `hasOnlyPart` (of the server's there is only some of a lost search).
 *
 * @typedef {{ json: string, gz: Buffer, builtAt: string, cacheSource: string, outdated?: boolean, isPart?: boolean, triedAt?: number, kept?: boolean }} Entry
 * `outdated`: it stands in for one that has to be built. `isPart`: all there is of it is some of a search that was lost. `triedAt`: when nothing was found last, so it was left as it is. `kept`:
 * what was brought was not saved.
 * @param {{ dataDir: string, seedStore: any, nowFn: () => number, getTrackers: () => string[], log: (...args: any[]) => void, getServerSince?: () => number, memoryMb?: number, diskMb?: number }} o
 *   `getServerSince`: since when the private server in use is that one
 */
export function createListStore ({ dataDir, seedStore, nowFn, getTrackers, log, getServerSince = () => 0, memoryMb = MAX_MEMORY_MB, diskMb = memoryMb * DISK_PER_MEMORY }) {
  const root = path.join(dataDir, 'anilist')
  /** @type {Map<string, Entry>} the last one used comes last */
  const mem = new Map()
  let memBytes = 0
  /** @type {Map<string, number>} when an episode was looked for and nothing was found, while there is a list with something in it */
  const triedInVain = new Map()
  const recentEvents = []
  const stats = { cachedFiles: 0, builtCount: 0, memHits: 0, diskHits: 0, seedHits: 0, misses: 0 }
  let turn = 0

  /** @type {Map<Entry, number>} under how many keys each is: the usual list is under two, and takes its room once */
  const keysOf = new Map()
  const sizeOf = (entry) => entry.json.length + entry.gz.length
  function forgetOne (key) {
    const entry = mem.get(key)
    if (!entry) return
    mem.delete(key)
    const others = (keysOf.get(entry) || 1) - 1
    if (others) return keysOf.set(entry, others)
    keysOf.delete(entry)
    memBytes -= sizeOf(entry)
  }
  function remember (key, entry) {
    forgetOne(key)
    mem.set(key, entry)
    if (!keysOf.has(entry)) memBytes += sizeOf(entry)
    keysOf.set(entry, (keysOf.get(entry) || 0) + 1)
    while (mem.size > 1 && (mem.size > MAX_IN_MEMORY || memBytes > memoryMb * 1e6)) forgetOne(mem.keys().next().value)
  }
  function forgetAll () {
    mem.clear()
    keysOf.clear()
    memBytes = 0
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

  /** Every saved list with its size and the time it was saved, and what a write that was cut off left behind. */
  async function allFiles () {
    const files = []
    let looked = 0
    for (const dir of await fs.promises.readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!dir.isDirectory()) continue
      for (const name of await fs.promises.readdir(path.join(root, dir.name)).catch(() => [])) {
        const [, ep, resolution = '1080', isCutOff] = /^(\d+)\.rank\.(?:(\w+)\.)?json\.gz(\.tmp\.\d+)?$/.exec(name) || []
        if (!ep) continue
        if (++looked % TRIM_STEP === 0) await wait(1)
        const file = path.join(root, dir.name, name)
        const info = await fs.promises.stat(file).catch(() => null)
        if (info) files.push({ file, id: Number(dir.name), ep: Number(ep), resolution, isCutOff: !!isCutOff, size: info.size, mtimeMs: info.mtimeMs })
      }
    }
    return files
  }

  /** Whether the snapshot would stand in for a list with something older, and nothing would look for a newer one. */
  const hidesOlder = ({ id, ep, mtimeMs }) => !!seedStore.ready && !!seedStore.has?.(id, ep) && !(Date.parse(seedStore.meta?.generatedAt || '') >= mtimeMs)

  /** @param {string} file @returns {Entry | null} */
  function readFile (file) {
    try {
      const gz = fs.readFileSync(file)
      const json = zlib.gunzipSync(gz).toString('utf8')
      // The file's own time is when it was saved here; a list taken from another index can have been built long before.
      const savedMs = fs.statSync(file).mtimeMs
      const list = JSON.parse(json)
      const builtMs = Date.parse(String(list?.builtAt || ''))
      return { json, gz, builtAt: new Date(builtMs > 0 ? Math.min(builtMs, savedMs) : savedMs).toISOString(), cacheSource: 'hit', isPart: isPartOnly(list) }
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
    remember(key, entry)
    return entry
  }

  /** Whether what it has from a server came from the one that was used before. */
  const isOfOtherServer = (list) => !!list.serverBuiltAt && Date.parse(list.serverSaidAt || list.serverBuiltAt) < getServerSince()

  const isEmpty = (entry) => countReleases(JSON.parse(entry.json)) === 0

  /** A list as it is sent, without saving it. @returns {Entry} */
  function unsaved (id, ep, payload) {
    const json = JSON.stringify({ ...payload, anilistId: id, episode: ep })
    return { json, gz: zlib.gzipSync(Buffer.from(json, 'utf8')), builtAt: new Date(Date.parse(String(payload?.builtAt || '')) || nowFn()).toISOString(), cacheSource: 'built', kept: true }
  }

  /**
   * @param {{ fromUpstream?: boolean, resolution?: string, serverBuiltAt?: string, serverSaidAt?: string, foundHere?: string[], foundHereAt?: string, hasOnlyPart?: boolean, isNews?: boolean }} [o]
   *   `fromUpstream`: the list was built elsewhere, so it keeps the time it was built there. Stamping it with the download time made
   *   week-old lists count as fresh once the upstream was gone.
   *   `serverBuiltAt`: when the server built what is in it from there. `serverSaidAt`: when that was brought here.
   *   `foundHere`: which of its releases this device has found itself, and when; without either they all are.
   *   `isNews`: there are releases in it that were not there; else it is only noted who has it.
   *   `hasOnlyPart`: of the server's there is only some of a search that was lost, so any list of the server's is better.
   * @returns {Entry}
   */
  function write (id, ep, payload, { fromUpstream = false, resolution = '', serverBuiltAt = undefined, serverSaidAt = undefined, foundHere = undefined, foundHereAt = undefined, hasOnlyPart = undefined, isNews = true } = {}) {
    const wanted = resolutionOf(resolution)
    const theirMs = fromUpstream ? Date.parse(String(payload?.builtAt || '')) : NaN
    const wrapped = {
      ...payload,
      anilistId: id,
      episode: ep,
      builtAt: new Date(theirMs > 0 ? Math.min(theirMs, nowFn()) : nowFn()).toISOString(),
      undated: (fromUpstream && (!(theirMs > 0) || payload.undated)) || undefined,
      serverBuiltAt,
      serverSaidAt,
      foundHere,
      foundHereAt,
      hasOnlyPart
    }
    if (fromUpstream) {
      wrapped.serverBuiltAt ||= theirMs > 0 && !payload.undated ? new Date(theirMs).toISOString() : NO_DATE // as the server says it, also when the clock here is behind
      wrapped.serverSaidAt ||= new Date(nowFn()).toISOString()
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
    const entry = { json, gz, builtAt: wrapped.builtAt, cacheSource: 'built', isPart: isPartOnly(wrapped) }
    for (const key of [...mem.keys()]) if (key === `${id}:${ep}` || key.startsWith(`${id}:${ep}:`)) forgetOne(key)
    triedInVain.delete(`${id}:${ep}:${wanted}`)
    remember(`${id}:${ep}:${wanted}`, entry)
    if (wanted === '1080') remember(`${id}:${ep}`, entry)
    if (!existed) stats.cachedFiles++
    if (!isNews) return entry
    stats.builtCount++
    const top = wrapped?.sections?.recommended?.[0] || null
    recentEvents.unshift({ anilistId: id, episode: ep, at: wrapped.builtAt, count: wrapped?.sections?.raw?.length || 0, topTitle: top?.displayName || top?.title || null })
    if (recentEvents.length > 100) recentEvents.length = 100
    return entry
  }

  /** What this device has found itself of a saved list, not too long ago. A list without a word about it is all from here or all from there. */
  function foundHereIn (list) {
    const foundHereAt = list.foundHereAt || (list.serverBuiltAt ? '' : list.builtAt)
    if (!(nowFn() - Date.parse(foundHereAt || '') < TRUST_SERVER_MS)) return null
    return { foundHere: list.foundHere || [...identitiesIn(list)], foundHereAt }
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
     * Saves a list with releases in it from the server, unless there is a later one of the server's. One this device built later, while the
     * server was away, stays in front when it has as many; what could be found here in an outage can be little.
     * @param {{ resolution?: string, asked?: number, mustSave?: boolean }} [o] `asked`: the turn it was asked for in. `mustSave`: a list
     *   that cannot be saved is an error.
     * @returns {Entry}
     */
    keepNewer (id, ep, payload, { resolution = '', asked = turn, mustSave = false } = {}) {
      if (asked !== turn) return unsaved(id, ep, payload)
      if (isPartOnly(payload)) return this.addPart(id, ep, payload, { resolution, asked }) // the server is an index like this one, and lost its own server
      const save = mustSave ? write : writeOrGive
      const own = readFile(fileOf(id, ep, resolution))
      if (!own) return save(id, ep, payload, { fromUpstream: true, resolution })
      const list = JSON.parse(own.json)
      const theirs = payload?.undated ? NaN : Date.parse(String(payload?.builtAt || ''))
      const isFromHere = !list.serverBuiltAt
      // Dates only say which is later of what one server built: a list from the server before this one, or some of a lost search, gives way.
      const isWholeOfServer = !isFromHere && !list.hasOnlyPart && !isOfOtherServer(list)
      const here = foundHereIn(list)
      const builtMs = isFromHere ? Date.parse(own.builtAt) : saneDate(Date.parse(list.serverBuiltAt), Date.parse(list.serverSaidAt))
      // One the server gave no date for was built before it was brought here. What was built before that as well only takes its place when it is no shorter.
      // Counted are those that were not found here: of one that was, nobody knows whether the server had it as well.
      const ofServer = (one) => [...shownIn(one)].filter((identity) => !here?.foundHere.includes(identity)).length
      const isShorter = list.serverBuiltAt === NO_DATE && theirs < Date.parse(list.serverSaidAt) && ofServer(payload) < ofServer(list)

      const isSame = !isFromHere && !list.hasOnlyPart && theirs === Date.parse(list.serverBuiltAt) && !join(list, payload).hasNew
      if (isSame && (isWholeOfServer || !join(payload, list, { isWanted: (identity) => !here?.foundHere.includes(identity) }).hasNew)) {
        // The very list that is here, from this server or another. Its file is only touched to say that the server still has it, and keeps its time: it is not new to anyone.
        if (isWholeOfServer && nowFn() - Date.parse(list.serverSaidAt || '') < DAY_MS) return { ...own, kept: true }
        const file = fileOf(id, ep, resolution)
        const { atime, mtime } = fs.statSync(file)
        const { undated, ...same } = list
        const saved = save(id, ep, { ...same, builtAt: own.builtAt }, { ...same, fromUpstream: true, resolution, serverSaidAt: undefined, isNews: false })
        try { fs.utimesSync(file, atime, mtime) } catch {}
        return { ...saved, kept: true }
      }
      if (isWholeOfServer && (isShorter || (!list.undated && saneDate(theirs, nowFn()) < builtMs))) return { ...own, kept: true } // an earlier one

      // Without a date the server's says nothing about its age: it counts as earlier than one from here.
      const isEarlier = !list.undated && (!theirs || Math.min(theirs, nowFn()) < builtMs)
      if (isFromHere && isEarlier && countReleases(list) >= countReleases(payload)) {
        const { joined, hasNew } = join(list, payload)
        // Also when it has nothing new, the server has it as well: a later look here that finds less does not take that away.
        const saved = save(id, ep, { ...joined, builtAt: own.builtAt }, { fromUpstream: true, resolution, serverBuiltAt: theirs > 0 ? new Date(theirs).toISOString() : NO_DATE, ...here, isNews: hasNew })
        return hasNew ? saved : { ...saved, kept: true }
      }

      const foundHere = new Set(here?.foundHere)
      const joined = here ? join(payload, list, { isWanted: (identity) => foundHere.has(identity), isLater: !(Date.parse(here.foundHereAt) <= theirs) }).joined : payload
      return save(id, ep, joined, { fromUpstream: true, resolution, ...here })
    },

    /**
     * What the server had found before a search was lost: it is put into the list there is, and never taken for all of it.
     * @param {{ resolution?: string, asked?: number }} [o]
     * @returns {Entry}
     */
    addPart (id, ep, part, { resolution = '', asked = turn } = {}) {
      if (asked !== turn) return unsaved(id, ep, part)
      const own = readFile(fileOf(id, ep, resolution))
      if (!own) return writeOrGive(id, ep, { ...part, builtAt: undefined }, { fromUpstream: true, resolution, hasOnlyPart: true })
      const list = JSON.parse(own.json)
      const { joined } = join(list, part, { isLater: true })
      const isNoneOfServer = !list.serverBuiltAt || isOfOtherServer(list)
      return writeOrGive(id, ep, { ...joined, builtAt: list.undated ? undefined : own.builtAt }, {
        fromUpstream: true,
        resolution,
        serverBuiltAt: isNoneOfServer ? new Date(nowFn()).toISOString() : list.serverBuiltAt,
        serverSaidAt: new Date(nowFn()).toISOString(),
        hasOnlyPart: isNoneOfServer || list.hasOnlyPart || undefined,
        ...(foundHereIn(list) || {})
      })
    },

    /**
     * Saves what this device has found. Nothing does not take the place of something; what the server found not long ago stays with it.
     * Where nothing is saved, it is remembered that it was looked for.
     * @returns {Entry}
     */
    keepBuilt (id, ep, payload, { resolution = '', asked = turn } = {}) {
      if (asked !== turn) return unsaved(id, ep, payload)
      const found = countReleases(payload)
      let have = null
      if (found) {
        // The one of this very resolution: another list can stand in for it, but takes no part in this.
        const own = readFile(fileOf(id, ep, resolution))
        const list = own && JSON.parse(own.json)
        if (!list || !(nowFn() - Date.parse(list.serverSaidAt || list.serverBuiltAt || '') < TRUST_SERVER_MS)) return writeOrGive(id, ep, payload, { resolution })
        const foundHere = [...new Set([...(foundHereIn(list)?.foundHere || []), ...identitiesIn(payload)])]
        const o = { resolution, serverBuiltAt: list.serverBuiltAt, serverSaidAt: list.serverSaidAt, foundHere, foundHereAt: new Date(nowFn()).toISOString(), hasOnlyPart: list.hasOnlyPart }
        if (countReleases(list) <= found) return writeOrGive(id, ep, join(payload, list).joined, o)
        const { joined, hasNew } = join(list, payload, { isLater: true })
        if (hasNew) return writeOrGive(id, ep, joined, o)
        // Nothing new, but this device has found these as well: they stay should the server drop them. The list is as old as it was.
        have = writeOrGive(id, ep, { ...joined, builtAt: own.builtAt }, { ...o, fromUpstream: true, isNews: false })
      } else {
        have = read(id, ep, resolution)
        if (!have || isEmpty(have)) return writeOrGive(id, ep, payload, { resolution })
      }
      have.triedAt = nowFn()
      const key = `${id}:${ep}:${resolutionOf(resolution)}`
      triedInVain.delete(key)
      triedInVain.set(key, have.triedAt)
      if (triedInVain.size > 2000) triedInVain.delete(triedInVain.keys().next().value)
      return have
    },

    /**
     * How long ago the usual list was built or, since then, looked for in vain; null when neither ever happened here (one in the snapshot
     * says nothing). A list from the server can have been old already.
     */
    sinceLookedFor (id, ep) {
      const triedAt = triedInVain.get(`${id}:${ep}:1080`) || 0
      let savedMs = 0
      try { savedMs = Math.min(fs.statSync(fileOf(id, ep)).mtimeMs, Date.parse(read(id, ep)?.builtAt || '') || Infinity) } catch {}
      return savedMs || triedAt ? nowFn() - Math.max(savedMs, triedAt) : null
    },

    /**
     * Makes room on the disk, the list saved longest ago first, until the rest fits. What was saved lately stays, and every list of a show
     * that is asked for here; any other is found again when someone asks.
     * @param {{ isNeeded: (id: number) => boolean, neededForMs: number, hasServer?: boolean, isOver?: () => boolean }} o
     *   `neededForMs`: how long a show counts as asked for. `hasServer`: a private server answers before the snapshot does.
     *   `isOver`: it stops there.
     * @returns {Promise<number>} how many were removed
     */
    async trim ({ isNeeded, neededForMs, hasServer = false, isOver = () => false }) {
      const from = turn
      const files = await allFiles()
      const now = nowFn()
      // New episodes are only looked for in the usual list: one for another resolution is there because a viewer asked for it.
      const wanted = new Set(files.filter((one) => one.resolution !== '1080' && now - one.mtimeMs < neededForMs).map((one) => one.id))
      const room = diskMb * 1e6
      let used = files.reduce((sum, one) => sum + one.size, 0)
      let removed = 0
      let steps = 0
      for (const one of files.sort((a, b) => a.mtimeMs - b.mtimeMs)) {
        if (isOver() || turn !== from) break
        if (one.isCutOff ? now - one.mtimeMs < DAY_MS : used <= room || now - one.mtimeMs < TRIM_AFTER_DAYS * DAY_MS || isNeeded(one.id) || wanted.has(one.id) || (!hasServer && hidesOlder(one))) continue
        if (++steps % TRIM_STEP === 0) await wait(10)
        try {
          // In one go: a list written meanwhile is another one.
          if (turn !== from || fs.statSync(one.file).mtimeMs !== one.mtimeMs) continue
          fs.unlinkSync(one.file)
        } catch { continue }
        used -= one.size
        if (one.isCutOff) continue
        for (const key of [...mem.keys()]) if (key === `${one.id}:${one.ep}` || key.startsWith(`${one.id}:${one.ep}:`)) forgetOne(key)
        stats.cachedFiles--
        removed++
        try { fs.rmdirSync(path.dirname(one.file)) } catch {} // not empty yet
      }
      return removed
    },

    /** What is in memory is read again, from another snapshot for one. */
    forget: forgetAll,

    /** @param {{ files: boolean }} o */
    clear ({ files }) {
      turn++
      forgetAll()
      triedInVain.clear()
      if (!files) return
      recentEvents.length = 0
      try { fs.rmSync(root, { recursive: true, force: true }) } catch {}
      stats.cachedFiles = 0
    }
  }
}
