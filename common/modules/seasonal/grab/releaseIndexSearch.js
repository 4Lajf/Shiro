/**
 * Release-index search rows: the Nyaa torrents the index attributes to a target's (AniList id, episode), by the file's hash (tiers
 * 1-2) or by its name (tier 5), asked by id rather than by title. They reach what no title search spells: `Wakaba*Girl: Onsen
 * Tsukaritai` <- `[SallySubs] Wakaba Girl - Vol.07 [BD 1080p FLAC]`, `Kinnikuman: Kinnikusei Oui Soudatsu-hen` <- `Kinnikuman Scramble
 * for The Throne 01`.
 *
 * A row is a lead, never a verdict: nothing the index decided travels with it. The name stage and the walk's file proof decide it as
 * any Nyaa row (and a tier 1-2 file is proven by its hash only through `releaseIndexProof.js`'s own source). A name-only answer the
 * walk cannot prove is what the "Possibly inaccurate" section lists.
 *
 * The app connects the hosted index through `releaseIndexClient.js` (the `releaseIndexUrl` setting): the search starts its question
 * first (`prefetchReleaseIndex`) and reads the answer from memory, never waiting on it. The benchmark connects a local snapshot of the
 * same answers (`candidates` of SHIRU_RELEASE_INDEX_SNAPSHOT). The index's instant events (`releaseIndexEvents.js`) add their leads
 * beside it (`addReleaseIndexCandidateSource`).
 */

/** @type {((target: any) => Array<{ btih: string, name?: string, size?: number | null, nyaa?: number | null, uploaded?: string | null }>) | null} */
let source = null

/** @type {Set<(target: any) => any[]>} */
const extraSources = new Set()

/** @type {((target: any) => any) | null} */
let prefetcher = null

/** @type {((target: any) => string) | null} */
let statusOf = null

/** Connect (or, with null, disconnect) the source: `(target) => [{ btih, name, size, nyaa, uploaded }]`. */
export function setReleaseIndexCandidateSource (fn) {
  source = typeof fn === 'function' ? fn : null
}

/**
 * Add a source beside the main one (the index's instant events, `releaseIndexEvents.js`); its rows join the main source's and a
 * failing one gives none. Returns the function that removes it.
 * @param {(target: any) => any[]} fn
 */
export function addReleaseIndexCandidateSource (fn) {
  if (typeof fn !== 'function') return () => {}
  extraSources.add(fn)
  return () => { extraSources.delete(fn) }
}

/** Connect (or, with null, disconnect) the prefetch: `(target) => void`, started when a search starts (`releaseIndexClient.js`). */
export function setReleaseIndexPrefetch (fn) {
  prefetcher = typeof fn === 'function' ? fn : null
}

/**
 * Connect (or disconnect) the main source's state: `(target) => 'ok' | 'pending' | 'outage' | 'idle'` (`releaseIndexClient.js`).
 * `releaseIndexSearch` reports an outage, or an answer not in hand when the search reads it, as its `error`.
 */
export function setReleaseIndexStatus (fn) {
  statusOf = typeof fn === 'function' ? fn : null
}

/** Ask the index for the target's episode now; nothing waits on it (its rows join the pool if they arrive in time). */
export function prefetchReleaseIndex (target) {
  if (!prefetcher || !target) return
  try { Promise.resolve(prefetcher(target)).catch(() => {}) } catch {}
}

/**
 * What the index states about one of the target's releases: its last nyaa existence check (`{ status, checkedAt }`) and the latest
 * shared seeder count (`{ seeders, leechers, checkedAt, source }`), each null when the index states none.
 * @param {any} target @param {string} infoHash
 */
export function releaseIndexFacts (target, infoHash) {
  const hash = String(infoHash || '').trim().toLowerCase()
  if (!source || !target || !hash) return { existence: null, seedersShared: null }
  let rows = []
  try { rows = source(target) } catch {}
  const row = (Array.isArray(rows) ? rows : []).find((r) => String(r?.btih || '').toLowerCase() === hash)
  return { existence: row?.existence ?? null, seedersShared: row?.seedersShared ?? null }
}

/**
 * The index's releases for the target's episode as Nyaa search rows. Only releases with a Nyaa id and a name: the id is what the
 * existence check and the `.torrent` link read, the name is what the name stage reads. None when nothing is connected, and none
 * when the source fails (`releaseIndexSearch` says which).
 * @param {any} target
 * @returns {import('./types.js').NyaaItem[]}
 */
export function releaseIndexSearchRows (target) {
  return releaseIndexSearch(target).rows
}

/**
 * `releaseIndexSearchRows` with the main source's failure: `error` when the connected index threw, is down (an outage), or had not
 * answered when the search read it (no rows either way, and an outage the cascade notes; nothing waits for it, owner 2026-11-01),
 * else null. The extra sources' rows (events) join in every case; a failing one gives none.
 * @param {any} target
 * @returns {{ rows: import('./types.js').NyaaItem[], error: string | null }}
 */
export function releaseIndexSearch (target) {
  if ((!source && !extraSources.size) || !target) return { rows: [], error: null }
  /** @type {any[]} */
  const rows = []
  /** @type {string | null} */
  let error = null
  if (source) {
    try {
      const got = source(target)
      if (Array.isArray(got)) rows.push(...got)
    } catch (e) {
      error = String(e?.message || e || 'failed').slice(0, 200)
    }
    let state = null
    try { state = statusOf ? String(statusOf(target) || '') : null } catch { state = 'outage' }
    if (!error && state === 'outage') error = 'release index unavailable'
    if (!error && state === 'pending') error = 'release index had not answered'
  }
  for (const fn of extraSources) {
    try {
      const got = fn(target)
      if (Array.isArray(got)) rows.push(...got)
    } catch {}
  }
  /** @type {import('./types.js').NyaaItem[]} */
  const out = []
  for (const row of rows) {
    const infoHash = String(row?.btih || '').trim().toLowerCase()
    const nyaa = Number(row?.nyaa)
    const title = typeof row?.name === 'string' ? row.name.trim() : ''
    if (!/^[a-f0-9]{40}$/.test(infoHash) || !Number.isSafeInteger(nyaa) || nyaa <= 0 || !title) continue
    if (out.some((prior) => prior.infoHash === infoHash)) continue
    const size = Number(row?.size)
    out.push(/** @type {any} */ ({
      title,
      link: `https://nyaa.si/download/${nyaa}.torrent`,
      guid: `https://nyaa.si/view/${nyaa}`,
      nyaaUrl: `https://nyaa.si/view/${nyaa}`,
      infoHash,
      host: 'nyaa',
      kind: 'torrent',
      // Nyaa's own flags and the swarm are not part of the answer: untrusted and unmeasured until the walk's checks say otherwise.
      trusted: false,
      remake: false,
      seeders: null,
      leechers: null,
      size: Number.isFinite(size) && size > 0 ? size : '',
      pubDate: typeof row?.uploaded === 'string' ? row.uploaded : '',
      releaseIndex: true,
      // Found by id only: taken after every row a host listed (`idLead` in pick.js).
      idLead: true
    }))
  }
  return { rows: out, error }
}
