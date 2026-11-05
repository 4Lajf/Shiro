/**
 * What the search modal shows, decided outside the component so a selftest can hold it.
 *
 * Every function here is a rule from the owner's modal spec (2026-08 .. 2026-10) that used to
 * live inline in `TorrentResults.svelte` / `TorrentCard.svelte`, where nothing could test it:
 * the resolution relaxation (C7), hiding superseded revisions (B8), the unconfirmed-seeder
 * fold (C5), the per-episode size of a pack (C9), the release-page link (C12), the section
 * chip (C10) and which card wears the "Best Release" badge (C1).
 *
 * Plain-Node loadable: only pure grab modules are imported.
 */
import { bytesPerEpisode, sizeMeasuresOneFile, releaseIdentity } from './releaseFacts.js'
import { foldAlnum } from './titleFold.js'

/**
 * Below this many rows at the chosen resolution the modal shows every resolution instead.
 *
 * Three, the same bar the modal already uses for "the list came back thin" (the ameNZB hint).
 * One or two rows is not a choice; a blank list at 1080p for a show that only exists at 720p
 * is the failure the owner reported.
 */
export const MIN_ROWS_AT_RESOLUTION = 3

/**
 * The resolution the modal applies, from the same source AutoGrab reads.
 *
 * AutoGrab gates on `settings.seasonal.resolution` (or the target's own), so the modal does
 * too; the toolbar's Quality menu is an override for this modal session only. The old source,
 * `rssQuality`, was a second setting with its own default, so the two could disagree about
 * what "my resolution" was without either being wrong by its own lights.
 *
 * @param {{ seasonal?: { resolution?: string } } | null | undefined} settings
 * @param {string | null | undefined} [override] the modal's session override; `''` = Any
 * @returns {string} '' for Any
 */
export function modalResolution (settings, override) {
  if (override != null) return String(override)
  return String(settings?.seasonal?.resolution ?? '')
}

/**
 * The key that makes two rows copies of one release, looser than `releaseIdentity`.
 *
 * The same upload reaches the pool from several indexes, re-hashed or re-titled: a CRC added
 * or dropped, `.mkv` on the end, a revision tag. `dedupeByIdentity` (hash or exact folded
 * title) catches the exact repeats; this catches the copies.
 * @param {any} row
 */
export function releaseCopyKey (row) {
  const title = String(row?.title || '')
    .replace(/\[[0-9a-f]{8}\]/gi, ' ')
    .replace(/\.(?:mkv|mp4|avi|m4v|webm)$/i, '')
  const folded = foldAlnum(title)
  return folded ? `${releaseIdentity(row).kind}:${folded}` : ''
}

/**
 * Whether a torrent row belongs in "Seeders not confirmed — check manually" (owner, 2026-11-01: "output them but in a different
 * section for user to check manually maybe they have seeds"): something beyond its name stands behind it, AutoGrab's walk
 * verified its files (`verifiedUnmeasured`) or a proof admits it (`proof`: the release index's hash, SeaDex's listing, the
 * episode's own title), and nobody has a seeder count for it, the listing showing none (`null`) or zero. A dead row nothing
 * proves stays "Unseeded"; a row whose count is above zero is in the list. The section only shows rows: it proves nothing.
 * @param {any} r
 */
export function unmeasuredProven (r) {
  if (!r || r.kind === 'nzb' || r.possibleMatch || r.usenetUnconfigured) return false
  if (!r.verifiedUnmeasured && !r.proof) return false
  return r.seeders == null || Number(r.seeders) === 0
}

/**
 * The route a click on a modal row downloads by: `'nzb'` or `'torrent'` (owner 2026-11-01: "make a setting that would allow
 * for default setting to download from NZB or torrent"; right-click picks the other). The setting is the one AutoGrab's
 * tie-break reads (`usenet.preferDelivery`), so the modal and AutoGrab never prefer different routes. An NZB row is Usenet; a
 * torrent with no Usenet copy, or with Usenet unable to download, is a torrent. Otherwise: "Prefer Usenet" takes the NZB,
 * "Prefer torrent" the torrent, and "Auto" the torrent while its swarm is alive and the NZB when it is dead.
 * @param {any} row
 * @param {{ usenetReady?: boolean, prefer?: string, alive?: boolean }} [opts]
 * @returns {'nzb' | 'torrent'}
 */
export function modalDeliveryRoute (row, opts = {}) {
  if (row?.kind === 'nzb') return 'nzb'
  if (!row?.nzbUrl || !opts.usenetReady) return 'torrent'
  if (opts.prefer === 'usenet') return 'nzb'
  if (opts.prefer === 'torrent') return 'torrent'
  return opts.alive === false ? 'nzb' : 'torrent'
}

/** How long a seeder count the user checked by hand stands in for the listing's missing one. */
export const SEEDER_CHECK_TTL_MS = 24 * 60 * 60 * 1000
const SEEDER_CHECKS_KEY = 'shiru:seederChecks'
const SEEDER_CHECKS_CAP = 500

/**
 * The seeder counts checked by hand (owner, 2026-10-31: "expose a check seeders button that will do that and save the new
 * seeders"), by info hash: `{ seeders, at }`. Stored in `localStorage`, bounded, newest kept.
 * @returns {Record<string, { seeders: number, at: number }>}
 */
export function readSeederChecks () {
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(SEEDER_CHECKS_KEY) || '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

/**
 * Save checked counts (`{ hash: seeders }`), each stamped now.
 * @param {Record<string, number>} counts
 * @param {number} [now]
 */
export function saveSeederChecks (counts, now = Date.now()) {
  const map = readSeederChecks()
  for (const [hash, seeders] of Object.entries(counts || {})) {
    const h = String(hash || '').toLowerCase()
    const n = Number(seeders)
    if (/^[a-f0-9]{40}$/.test(h) && Number.isFinite(n) && n >= 0) map[h] = { seeders: n, at: now }
  }
  const entries = Object.entries(map).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, SEEDER_CHECKS_CAP)
  try { globalThis.localStorage?.setItem(SEEDER_CHECKS_KEY, JSON.stringify(Object.fromEntries(entries))) } catch {}
}

/**
 * Put a recent hand check on a row whose listing has no count or zero: its `seeders` and `seedersCheckedAt`. A count the listing
 * itself measured above zero is never replaced; a check older than `SEEDER_CHECK_TTL_MS` is ignored.
 * @param {any} row
 * @param {Record<string, { seeders: number, at: number }>} checks
 * @param {number} [now]
 */
export function applySeederCheck (row, checks, now = Date.now()) {
  const hash = String(row?.hash || row?.infoHash || '').toLowerCase()
  const check = hash ? checks?.[hash] : null
  if (!check || now - Number(check.at) > SEEDER_CHECK_TTL_MS) return row
  if (row.seeders != null && Number(row.seeders) > 0) return row
  row.seeders = check.seeders
  row.seedersCheckedAt = check.at
  return row
}

/**
 * Per-episode size of a row for the card, and whether it is an estimate (owner C9).
 *
 * A pack's figure is its total over the episodes it covers — an estimate, so it carries a
 * `~`. A size that already measures one file (Torrentio) is exact. Single-episode rows are
 * their own size and need no per-episode line at all.
 *
 * A pack that states no range ("Season 1 + OVAs") has no span the ranking may divide by — the
 * comparator refuses to guess one, rightly, since a guess there decides a download. A label is
 * not a decision, so here such a pack is divided by the show's episode count, still with `~`.
 *
 * @param {any} row
 * @param {{ episode?: number | null, format?: string | null, mediaEpisodes?: number | null }} [ctx]
 * @returns {{ perEpisode: number, estimate: boolean, onlyEpisode: number | null } | null}
 */
export function packEpisodeSize (row, ctx = {}) {
  if (!row?.batch) return null
  if (String(ctx.format || '').toUpperCase() === 'MOVIE') return null
  const onlyEpisode = ctx.episode ?? null
  if (sizeMeasuresOneFile(row)) {
    const exact = bytesPerEpisode(row)
    return exact ? { perEpisode: exact, estimate: false, onlyEpisode } : null
  }
  const span = modalPackSpan(row, { format: ctx.format, episodes: ctx.mediaEpisodes })
  const size = Number(row?.size)
  if (span > 1 && Number.isFinite(size) && size > 0) return { perEpisode: size / span, estimate: true, onlyEpisode }
  // Nothing to divide by: a per-episode figure would just restate the total.
  return { perEpisode: 0, estimate: true, onlyEpisode }
}

/**
 * How many episodes the modal divides a pack's size by: the span it states, else the show's
 * episode count. Read by the card's `~size/ep` and by the modal's score (A2), so the two cannot
 * disagree.
 *
 * A pack that states no range ("Season 1 + OVAs") carries `episodesCovered: 1`: AutoGrab's
 * candidate factory refuses to guess a span, rightly, since there a guess decides a download.
 * The modal only orders and labels, and the modal passes no target, so the score divided the
 * pack's full size by one — a 17.5 GiB season pack scored as a 17.5 GiB episode, last on size.
 *
 * @param {any} row
 * @param {{ format?: string | null, episodes?: unknown }} [media]
 * @returns {number} the span (1 when there is nothing to divide by)
 */
export function modalPackSpan (row, media = {}) {
  const covered = Number(row?.episodesCovered)
  if (Number.isFinite(covered) && covered > 1) return covered
  if (!row?.batch || sizeMeasuresOneFile(row)) return Number.isFinite(covered) && covered > 0 ? covered : 1
  if (String(media?.format || '').toUpperCase() === 'MOVIE') return 1
  const episodes = Number(media?.episodes)
  return Number.isFinite(episodes) && episodes > 1 ? episodes : 1
}

/**
 * The release's own listing page, for "Open listing page" (owner C12). Any http(s) page the
 * row carries, most informative first: AnimeTosho (it lists the mirrors), then the nyaa
 * listing, then the feed's guid when that is a page.
 * @param {any} row
 * @returns {string}
 */
export function releasePageUrl (row) {
  for (const url of [row?.toshoUrl, row?.pageUrl, row?.nyaaUrl, row?.sourceNyaaUrl, row?.guid]) {
    if (/^https?:\/\//i.test(String(url || ''))) return String(url)
  }
  return ''
}

/**
 * The site a release is listed on, for the Raw list's Source column (owner 2026-11-03: "Shouldnt this like say nyaa or
 * animetosho"): the listing the row links to, Nyaa before Anime Tosho, `Usenet` for an NZB. Every row comes through the
 * built-in "Shiru" source, so that name only restates the obvious; it is the last fallback.
 * @param {any} row
 * @returns {string}
 */
export function releaseHostLabel (row) {
  if (row?.kind === 'nzb') return 'Usenet'
  for (const url of [row?.nyaaUrl, row?.sourceNyaaUrl, row?.pageUrl, row?.toshoUrl, row?.guid, row?.link]) {
    const s = String(url || '').toLowerCase()
    if (!/^https?:\/\//.test(s)) continue
    if (s.includes('sukebei.nyaa.si')) return 'Sukebei'
    if (/(^|\/\/|\.)nyaa\.si\b/.test(s)) return 'Nyaa'
    if (s.includes('animetosho.')) return 'Anime Tosho'
  }
  return String(row?.host || row?.source?.name || '')
}

/**
 * The info hash a tracker scrape can ask about, lowercased, or `''`. Only a 40-hex v1 hash is
 * scrapeable; an NZB, a magnet-less RSS row or a base32 hash is not.
 * @param {any} row
 * @returns {string}
 */
export function scrapeableHash (row) {
  if (row?.kind === 'nzb') return ''
  const h = String(row?.hash || row?.infoHash || '').toLowerCase()
  return /^[0-9a-f]{40}$/.test(h) ? h : ''
}

/** Chip text per ladder section (owner C10); section 6 carries none. */
export const LADDER_SECTION_LABELS = Object.freeze({
  recent: 'Recent',
  seadex: 'SeaDex',
  // Owner 2026-11-01: "make it only fansub, blu-ray".
  fansub: 'Fansub',
  disc: 'Blu-ray',
  // The simulcast rippers' section carries no chip (owner 2026-11-02: "remove label simulcast pick").
  ripper: ''
})

/** @param {string | null | undefined} section */
export function ladderSectionLabel (section) {
  return (section && /** @type {any} */ (LADDER_SECTION_LABELS)[section]) || ''
}

/**
 * The same release, by hash when both rows have one, else by link. Two hashless rows never
 * match on an empty hash — the bug that hid every hashless row behind a hashless "best" (C3).
 * @param {any} a
 * @param {any} b
 */
export function sameRelease (a, b) {
  if (!a || !b) return false
  const ha = String(a.hash || '').toLowerCase()
  const hb = String(b.hash || '').toLowerCase()
  if (ha && hb) return ha === hb
  return !!a.link && a.link === b.link
}

/**
 * The card type a ranked row renders with (C1): the "Best Release" badge sits on the crowned
 * row in its place in the ladder, never on a separate first card. Crowned means
 * `crownBestRelease`'s pick, so a curated SeaDex row never wears it — it has its own
 * "Curated" badge. The autoplay countdown is a separate thing (`isAutoplayRow`): it follows
 * the audio-language pick, which can be a curated row.
 *
 * @param {any} row
 * @returns {'best' | 'default'}
 */
export function displayCardType (row) {
  return row?.type === 'best' && !row?.seadex ? 'best' : 'default'
}

/**
 * The row autoplay would take, which wears the countdown wherever it sits.
 * @param {any} row
 * @param {any} best the autoplay pick, or null while it resolves
 */
export function isAutoplayRow (row, best) {
  return !!best && sameRelease(row, best)
}
