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
 * connects a local snapshot of the same answers (`candidates` of SHIRU_RELEASE_INDEX_SNAPSHOT).
 */

/** @type {((target: any) => Array<{ btih: string, name?: string, size?: number | null, nyaa?: number | null, uploaded?: string | null }>) | null} */
let source = null

/** Connect (or, with null, disconnect) the source: `(target) => [{ btih, name, size, nyaa, uploaded }]`. */
export function setReleaseIndexCandidateSource (fn) {
  source = typeof fn === 'function' ? fn : null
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
 * `releaseIndexSearchRows` with the source's failure: `error` when the connected index threw (no rows, and an outage the cascade
 * notes; nothing waits for it, owner 2026-11-01), else null.
 * @param {any} target
 * @returns {{ rows: import('./types.js').NyaaItem[], error: string | null }}
 */
export function releaseIndexSearch (target) {
  if (!source || !target) return { rows: [], error: null }
  let rows
  try {
    rows = source(target)
  } catch (e) {
    return { rows: [], error: String(e?.message || e || 'failed').slice(0, 200) }
  }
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
      size: Number.isFinite(size) && size > 0 ? size : '',
      pubDate: typeof row?.uploaded === 'string' ? row.uploaded : '',
      releaseIndex: true,
      // Found by id only: taken after every row a host listed (`idLead` in pick.js).
      idLead: true
    }))
  }
  return { rows: out, error: null }
}
