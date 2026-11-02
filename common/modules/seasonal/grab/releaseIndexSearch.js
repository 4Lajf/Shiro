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
 * The app connects the hosted index API here once it exists; until then nothing is connected and no row is added. The benchmark
 * connects a local snapshot of the same answers (`candidates` of SHIRU_RELEASE_INDEX_SNAPSHOT). The index's instant events
 * (`releaseIndexEvents.js`) add their leads beside it (`addReleaseIndexCandidateSource`).
 */

/** @type {((target: any) => Array<{ btih: string, name?: string, size?: number | null, nyaa?: number | null, uploaded?: string | null }>) | null} */
let source = null

/** @type {Set<(target: any) => any[]>} */
const extraSources = new Set()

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

/** @type {((target: any) => any) | null} */
let prefetcher = null
/** @type {((target: any) => string) | null} */
let statusOf = null

/** Connect (or, with null, disconnect) the prefetch: `(target) => void`, started when a search starts (`releaseIndexClient.js`). */
export function setReleaseIndexPrefetch (fn) {
  prefetcher = typeof fn === 'function' ? fn : null
}

/** Connect (or disconnect) the status: `(target) => 'ok' | 'pending' | 'outage' | 'idle'`. */
export function setReleaseIndexStatus (fn) {
  statusOf = typeof fn === 'function' ? fn : null
}

/** Ask the index for the target's episode now; nothing waits on it (its rows join the pool if they arrive in time). */
export function prefetchReleaseIndex (target) {
  if (!prefetcher || !target) return
  try { Promise.resolve(prefetcher(target)).catch(() => {}) } catch {}
}

/** The connected index's state for the target: 'off' when none is connected. */
export function releaseIndexStatus (target) {
  if (!statusOf) return 'off'
  try { return String(statusOf(target) || 'idle') } catch { return 'outage' }
}

/**
 * What the index states about one of the target's releases: its last nyaa existence check (`{ status, checkedAt }`) and the latest
 * shared seeder count (`{ seeders, leechers, checkedAt, source }`), each null when the index states none.
 * @param {any} target @param {string} infoHash
 */
export function releaseIndexFacts (target, infoHash) {
  const hash = String(infoHash || '').trim().toLowerCase()
  const row = source && target && hash ? sourceRows(target, [source]).find((r) => String(r?.btih || '').toLowerCase() === hash) : null
  return { existence: row?.existence ?? null, seedersShared: row?.seedersShared ?? null }
}

/** @param {any} target @param {Array<((target: any) => any[]) | null>} [fns] */
function sourceRows (target, fns = [source, ...extraSources]) {
  /** @type {any[]} */
  const rows = []
  for (const fn of fns) {
    if (!fn) continue
    try {
      const got = fn(target)
      if (Array.isArray(got)) rows.push(...got)
    } catch {}
  }
  return rows
}

/**
 * The index's releases for the target's episode as Nyaa search rows. Only releases with a Nyaa id and a name: the id is what the
 * existence check and the `.torrent` link read, the name is what the name stage reads. None when nothing is connected, and none
 * when the source fails.
 *
 * `primary`: the rows are the listing itself (the built-in Shiru source, `shiruSource.js`), not leads beside a search: no `idLead`,
 * the index's tracker scrape as the seeder count, and a release the index found on Anime Tosho NEW marked as listed there (the
 * walk still proves its nyaa listing and its files before anything is trusted, `listedTrust.js`).
 * @param {any} target
 * @param {{ primary?: boolean }} [opts]
 * @returns {import('./types.js').NyaaItem[]}
 */
export function releaseIndexSearchRows (target, { primary = false } = {}) {
  if ((!source && !extraSources.size) || !target) return []
  const rows = sourceRows(target)
  /** @type {import('./types.js').NyaaItem[]} */
  const out = []
  for (const row of Array.isArray(rows) ? rows : []) {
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
      // The index's own scrape of nyaa's tracker (the Raw list's Completed); null when unknown.
      downloads: Number.isSafeInteger(row?.downloads) ? row.downloads : null,
      size: Number.isFinite(size) && size > 0 ? size : '',
      pubDate: typeof row?.uploaded === 'string' ? row.uploaded : '',
      releaseIndex: true,
      ...(primary
        ? {
            seeders: Number.isSafeInteger(row?.seeders) ? row.seeders : null,
            ...(Array.isArray(row?.source) && row.source.includes('animetosho') ? { animetoshoListed: true } : {})
          }
        // Found by id only: taken after every row a host listed (`idLead` in pick.js).
        : { idLead: true })
    }))
  }
  return out
}
