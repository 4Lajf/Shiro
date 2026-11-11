/**
 * Release-index search rows: the torrents (Nyaa, or Anime Tosho NEW alone) the index attributes to a target's (AniList id, episode), by the file's hash (tiers
 * 1-2) or by its name (tier 5), asked by id rather than by title. They reach what no title search spells: `Wakaba*Girl: Onsen
 * Tsukaritai` <- `[SallySubs] Wakaba Girl - Vol.07 [BD 1080p FLAC]`, `Kinnikuman: Kinnikusei Oui Soudatsu-hen` <- `Kinnikuman Scramble
 * for The Throne 01`.
 *
 * A row is what the app shows and enqueues (name, hash, ids, the index's seeder scrape). Which release is taken, and which section
 * it is listed in, is the index server's answer (`GET /anime/anilist/{id}/{ep}.json`, `POST /rank`); the app proves nothing itself.
 *
 * The app connects the hosted index (`releaseIndexClient.js`); the built-in Shiru source (`shiruSource.js`) reads its rows as the
 * listing itself (`primary`). The index's instant events (`releaseIndexEvents.js`) add their rows beside it
 * (`addReleaseIndexCandidateSource`).
 */

import { ANIMETOSHO_SITE } from './animetoshoHosts.js'
import { servedNzbIdentity } from './usenetIndexers.js'
import { sukebeiIdOf, sukebeiLinks, isAdultRow } from './sukebei.js'

/** @type {((target: any) => Array<{ btih: string, name?: string, size?: number | null, nyaa?: number | null, atId?: number | null, uploaded?: string | null }>) | null} */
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
 * The index's releases for the target's episode as search rows. Only releases with a name and a Nyaa id or, listed on Anime Tosho
 * NEW alone, an Anime Tosho id (`atId`): the id is what the existence check and the link read, the name is what the list
 * shows. None when nothing is connected, and none when the source fails.
 *
 * `primary`: the rows are the listing itself (the built-in Shiru source, `shiruSource.js`), not leads beside a search: the
 * index's tracker scrape as the seeder count, and a release the index found on Anime Tosho NEW marked as listed there (a listing
 * note, not a trust signal: trust is the server's).
 *
 * `allowAdult`: the viewer has adult content on. Without it an adult release (the server's `adult: true`, or a Sukebei listing,
 * `sukebei: <number>`; sukebei.js) is not among the rows at all, so it is neither listed nor taken.
 * @param {any} target
 * @param {{ primary?: boolean, allowAdult?: boolean }} [opts]
 * @returns {import('./types.js').NyaaItem[]}
 */
export function releaseIndexSearchRows (target, { primary = false, allowAdult = false } = {}) {
  if ((!source && !extraSources.size) || !target) return []
  const rows = sourceRows(target)
  /** @type {import('./types.js').NyaaItem[]} */
  const out = []
  for (const row of Array.isArray(rows) ? rows : []) {
    const infoHash = String(row?.btih || '').trim().toLowerCase()
    const nyaa = Number(row?.nyaa)
    const atId = Number(row?.atId)
    // A Sukebei listing is named by its own field; its number is never read as a nyaa.si one.
    const sukebei = sukebeiIdOf(row)
    const onNyaa = sukebei == null && Number.isSafeInteger(nyaa) && nyaa > 0
    if (!allowAdult && isAdultRow(row)) continue
    const title = typeof row?.name === 'string' ? row.name.trim() : ''
    // A row the latest index run no longer finds is shown in Possibly inaccurate only (owner 2026-11-03); AutoGrab never takes it.
    if (row?.stale === true) continue
    // A Usenet post the index serves by identity (`nzb: { indexer, id }`: one of the served sites and its own id): no link and no key
    // are served; the fetch builds the indexer's own link with the user's key (usenetIndexers.js `servedNzbUrl`). Its torrent hash may be unknown.
    const post = servedNzbIdentity(row?.nzb)
    const postId = post?.id || ''
    const postIndexer = post?.indexer || ''
    if (post && title) {
      const guid = `nzb:${postIndexer}:${postId}`
      if (out.some((prior) => prior.guid === guid)) continue
      const postSize = Number(row?.size)
      out.push(/** @type {any} */ ({
        title, kind: 'nzb', host: postIndexer, guid, link: '', nzbUrl: '',
        nzb: { indexer: postIndexer, id: postId },
        infoHash: /^[a-f0-9]{40}$/.test(infoHash) ? infoHash : '',
        nzbFiles: Array.isArray(row?.files) ? row.files : [],
        trusted: false, remake: false, seeders: null, leechers: null, downloads: null,
        size: Number.isFinite(postSize) && postSize > 0 ? postSize : '',
        pubDate: typeof row?.uploaded === 'string' ? row.uploaded : '',
        releaseIndex: true
      }))
      continue
    }
    if (!/^[a-f0-9]{40}$/.test(infoHash) || !title) continue
    // A release only Anime Tosho NEW lists (no nyaa id): a magnet, its Anime Tosho listing page, Anime Tosho listed, no nyaa
    // listing of its own. It is never trusted by itself (no Nyaa flag), and the deletion check asks the server about its hash.
    if (!onNyaa && sukebei == null && !(Number.isSafeInteger(atId) && atId > 0)) continue
    if (out.some((prior) => prior.infoHash === infoHash)) continue
    const size = Number(row?.size)
    out.push(/** @type {any} */ ({
      title,
      ...(sukebei != null
        ? { link: sukebeiLinks(sukebei).link, guid: sukebeiLinks(sukebei).pageUrl, pageUrl: sukebeiLinks(sukebei).pageUrl, host: 'sukebei' }
        : onNyaa
        ? {
            link: `https://nyaa.si/download/${nyaa}.torrent`,
            guid: `https://nyaa.si/view/${nyaa}`,
            nyaaUrl: `https://nyaa.si/view/${nyaa}`,
            host: 'nyaa'
          }
        : {
            link: `magnet:?xt=urn:btih:${infoHash}`,
            guid: String(atId),
            toshoUrl: `${ANIMETOSHO_SITE}/view/${atId}`,
            host: 'animetosho',
            animetoshoListed: true
          }),
      infoHash,
      kind: 'torrent',
      // Nyaa's trusted flag as the index read it (`nyaaTrusted`): only `true` on a nyaa listing counts, so `false`, `null` (unknown)
      // and an index that doesn't serve the field yet stay untrusted. The swarm is unmeasured.
      trusted: onNyaa && row?.nyaaTrusted === true,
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
            // When the index counted them: the card dims a count older than a day (`seedersAt`).
            seedersAt: Number.isSafeInteger(row?.seeders) && row?.scrapedAt != null ? row.scrapedAt : null,
            ...(Array.isArray(row?.source) && row.source.includes('animetosho') ? { animetoshoListed: true } : {})
          }
        : {})
    }))
  }
  return out
}
