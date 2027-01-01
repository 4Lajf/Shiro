/**
 * Records made before a show was known to have an episode 0 name its episodes by AniList's count, where the prologue is the first: the
 * versions before anime/nextEpisode.js wrote all of them that way, and so does a check whose lookup of the show did not answer. From
 * then on the app reads the show's own numbers, one lower: left as they were, the record of episode 5 ("6") kept episode 6 from being
 * downloaded, and 5 was fetched again. Each kind of record is moved here, once per show (ownNumbers.js, electron ledger.js).
 *
 * Pure (selftest: scripts/by-itself-selftest.mjs).
 */
import { episodesFromFileName } from '../../anime/episodeFromName.js'

/** The one episode a release's or a file's name states, or null. @param {unknown} name */
export function statedEpisode (name) {
  const said = name ? episodesFromFileName(String(name)) : []
  return said.length === 1 ? said[0] : null
}

/**
 * The show's own number of a recorded episode. The name of what was taken for it tells which count it is in: a file named 05 under
 * "6" is episode 5, one named 06 is episode 6 (an installed source was asked by the show's own numbers). Where the name says neither,
 * `served`: the release index, which has AniList's count, was the one asked.
 * @param {unknown} episode as recorded @param {unknown} name @param {boolean} served
 * @returns {number}
 */
export function oldNumber (episode, name, served) {
  const ep = Number(episode)
  const said = statedEpisode(name)
  if (!(ep >= 1) || said === ep) return ep
  return said === ep - 1 || served ? ep - 1 : ep
}

/**
 * Whether a download's own note of an episode, asked about one that is not noted, is that one by the count: only where its files' names
 * say so. With names that say neither ("Show - 31" for the sixth) it is as likely the next episode, and the one asked about is not there.
 * @param {unknown} noted @param {unknown} asked @param {unknown[]} names the files it is for
 */
export const isOneTooHigh = (noted, asked, names) => Number(noted) === Number(asked) + 1 && names.length > 0 && names.every((name) => statedEpisode(name) === Number(asked))

/** "<show>:<episode>" keys (with more after it) of these shows, moved. @param {string} key @param {Set<number>} ids @param {boolean} served */
function movedKey (key, ids, served) {
  const [id, ep, ...rest] = String(key).split(':')
  return ids.has(Number(id)) && ep !== '' && Number.isInteger(Number(ep)) ? [id, oldNumber(ep, null, served), ...rest].join(':') : key
}

/** @param {string[]} keys @param {Set<number>} ids @param {boolean} served */
export const movedKeys = (keys, ids, served) => [...new Set((keys || []).map((key) => movedKey(key, ids, served)))]

/** @template T @param {Record<string, T>} map @param {Set<number>} ids @param {boolean} served @returns {Record<string, T>} */
export const movedMap = (map, ids, served) => Object.fromEntries(Object.entries(map || {}).map(([key, value]) => [movedKey(key, ids, served), value]))

/** What is waited for (waitingEpisodes.js `normalizeWaiting`). @param {any} stored @param {Set<number>} ids @param {boolean} served */
export function movedWaiting (stored, ids, served) {
  const keys = (list) => movedKeys(list, ids, served)
  return {
    ...stored,
    episodes: stored.episodes.map((e) => ids.has(Number(e.anilistId)) ? { ...e, episode: oldNumber(e.episode, null, served) } : e),
    dropped: keys(stored.dropped),
    notified: keys(stored.notified),
    none: keys(stored.none),
    readAt: movedMap(stored.readAt, ids, served)
  }
}

/** The shows asked for with "Auto-download episodes" (whenAvailableCore.js). @param {Record<string, any>} perShow @param {Set<number>} ids @param {boolean} served */
export const movedAsked = (perShow, ids, served) => Object.fromEntries(Object.entries(perShow || {}).map(([id, cfg]) =>
  [id, ids.has(Number(id)) && cfg?.whenAvailable ? { ...cfg, whenAvailable: { ...cfg.whenAvailable, from: oldNumber(cfg.whenAvailable.from, null, served) } } : cfg]))

/** The "latest only" floors (behindBacklog.js), always worked out from the list. @param {any} state @param {Set<number>} ids */
export function movedFloors (state, ids) {
  const down = (floors) => Object.fromEntries(Object.entries(floors || {}).map(([id, ep]) => [id, ids.has(Number(id)) ? Math.max(0, Number(ep) - 1) : ep]))
  return { ...state, floors: down(state.floors), acknowledgedFloors: down(state.acknowledgedFloors) }
}

/** Runs of several episodes that are not done (bulkQueue.js), always counted from the list. @param {any[]} jobs @param {Set<number>} ids */
export function movedJobs (jobs, ids) {
  const down = (list) => (list || []).map((ep) => Math.max(0, Number(ep) - 1))
  return jobs.map((job) => ids.has(Number(job.anilistId)) ? { ...job, episodes: down(job.episodes), remaining: down(job.remaining) } : job)
}

/**
 * The proofs of these shows' files that are one too high (animehash.js `replaceSeasonalFileMappings` takes them as they are here).
 * The viewer's own choice for a file stays.
 * @param {any[]} items the stored download records @param {Set<number>} ids @param {boolean} served
 * @returns {Array<{ hash: string, mappings: Array<{ fileHash: string, targetMediaId: number, targetEpisode: number, filePath: string, was: number, span?: { first: number, last: number } }> }>}
 */
export function movedProofs (items, ids, served) {
  const out = []
  for (const item of Array.isArray(items) ? items : []) {
    const mappings = (item?.files || []).flatMap((file) => {
      if (!file?.seasonalRuntimeVerified || file.locked || !ids.has(Number(file.mediaId))) return []
      const was = Number(file.episode)
      const targetEpisode = oldNumber(was, file.seasonalFilePath, served)
      if (targetEpisode === was) return []
      const span = file.episodeRange
      return [{ fileHash: file.fileHash, targetMediaId: Number(file.mediaId), targetEpisode, filePath: file.seasonalFilePath || '', was, ...(span ? { span: { first: span.first - 1, last: span.last - 1 } } : {}) }]
    })
    if (item?.hash && mappings.length) out.push({ hash: item.hash, mappings })
  }
  return out
}

const slashed = (path) => String(path || '').replace(/\\/g, '/').toLowerCase()

/**
 * The Library's entries of files whose proof moved, and of those the app saved itself for a proven episode (`proven`).
 * @param {Record<string, any>} map path -> entry @param {ReturnType<typeof movedProofs>} proofs @param {Set<number>} ids @param {boolean} served
 * @returns {any[]} entries for diskMap.js `upsertDiskEntries`
 */
export function movedFiles (map, proofs, ids, served) {
  const tails = proofs.flatMap(({ mappings }) => mappings).filter((one) => one.filePath)
  return Object.entries(map || {}).flatMap(([path, entry]) => {
    if (!ids.has(Number(entry?.mediaId)) || entry.byViewer) return []
    const isProofs = tails.some((one) => one.targetMediaId === Number(entry.mediaId) && one.was === Number(entry.episode) && `/${slashed(path)}`.endsWith(`/${slashed(one.filePath)}`))
    const episode = isProofs ? Number(entry.episode) - 1 : entry.proven ? oldNumber(entry.episode, path.split(/[\\/]/).pop(), served) : Number(entry.episode)
    return episode === Number(entry.episode) ? [] : [{ ...entry, path, episode, ...(entry.span ? { span: { first: entry.span.first - 1, last: entry.span.last - 1 } } : {}) }]
  })
}

/**
 * The main process's record (ledger.js): its rows, what the viewer does not want, and which episode a release was taken for. Changed in
 * place; a row whose place another one holds already is left out.
 * @param {{ grabs: Record<string, any>, declined: Record<string, any>, seenFor?: Record<string, Record<string, number>> }} ledger @param {Set<number>} ids @param {boolean} served
 */
export function moveLedger (ledger, ids, served) {
  const isOurs = (key) => ids.has(Number(String(key).split(':')[0]))
  const byEpisode = ([a], [b]) => Number(a.split(':')[1]) - Number(b.split(':')[1])
  for (const notes of Object.values(ledger.seenFor || {})) {
    for (const [key, at] of Object.entries(notes).filter(([key]) => isOurs(key)).sort(byEpisode)) {
      const [id, ep] = key.split(':')
      const row = ledger.grabs[key]
      const to = `${id}:${oldNumber(ep, ledger.seenFor[row?.hash] === notes ? row.title : null, served)}`
      if (to === key) continue
      delete notes[key]
      if (notes[to] == null) notes[to] = at
    }
  }
  for (const [key, row] of Object.entries(ledger.grabs).filter(([key]) => isOurs(key)).sort(byEpisode)) {
    const episode = oldNumber(row.episode, row.title, served)
    if (episode === Number(row.episode)) continue
    delete ledger.grabs[key]
    const to = `${row.anilistId}:${episode}`
    if (!ledger.grabs[to]) ledger.grabs[to] = { ...row, episode }
  }
  for (const [key, decline] of Object.entries(ledger.declined).filter(([key]) => isOurs(key)).sort(byEpisode)) {
    const to = movedKey(key, ids, served)
    if (to === key) continue
    delete ledger.declined[key]
    if (!ledger.declined[to]) ledger.declined[to] = decline
  }
}
