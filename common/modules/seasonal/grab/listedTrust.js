/**
 * When a release counts as trusted.
 *
 * A release is trusted when its tracker (nyaa / nekoBT) marks it trusted (SeaDex rows are marked so), OR, at trust level
 * 'verified' (the default; Settings → Seasonal → What counts as trusted), when all three hold:
 *
 *   1. Anime Tosho NEW lists it (`animetoshoListed`, set by the Anime Tosho parsers);
 *   2. its listing stands (`listingStands`): nyaa confirms the listing it came from still exists, or, for a torrent that
 *      names no nyaa listing, Anime Tosho's record of its hash names another tracker as its source (never on nyaa; owner
 *      2026-11-02: "For things that are only on animetosho they should be level 2 trusted since they are on animetosho").
 *      A listing nyaa deleted (404/410) is not trusted, and neither is one nyaa or Anime Tosho cannot answer for (fail
 *      closed: Anime Tosho keeps serving torrents nyaa deleted, which can be malware);
 *   3. torrentSafety finds no dangerous file in its file list (an unknown list is not trusted).
 *
 * AutoGrab's `not_trusted` gate (`acceptCandidate`) runs before anything is fetched, so it admits
 * a listed row on `mayBeTrusted` and the delivery walk (`selectVerifiedRelease`) proves 2 and 3
 * before the row is delivered. The manual search asks `listingTrusted` with both answers in hand.
 */
import { findDangerousTorrentFiles } from '../../torrentSafety.js'
import { NYAA_UNLISTED_VERDICT, nyaaExistenceApplies } from './nyaaExistence.js'

/**
 * What counts as trusted (owner 2026-11-02: "make another setting to allow only nyaa trusted like idk level 1, level 2"):
 * 'nyaa' (level 1) is the tracker's own trusted flag only; 'verified' (level 2, the default) adds a verified Anime Tosho listing.
 * The app sets it from the seasonal settings (client.js); anything that never sets it (benchmarks, replays) keeps 'verified'.
 */
export const TRUST_LEVELS = Object.freeze(['nyaa', 'verified'])
let trustLevel = 'verified'
/** @param {unknown} level */
export function setTrustLevel (level) { trustLevel = level === 'nyaa' ? 'nyaa' : 'verified' }
export const currentTrustLevel = () => trustLevel

/** Anime Tosho NEW lists this torrent (an NZB is a Usenet post, not the listed torrent). */
export function animetoshoListed (item) {
  return item?.animetoshoListed === true && item?.kind !== 'nzb'
}

/** The tracker itself trusts the release, or (level 'verified') Anime Tosho lists it: its listing is checked at delivery. */
export function mayBeTrusted (item, level = trustLevel) {
  return !!item?.trusted || (level !== 'nyaa' && animetoshoListed(item))
}

/**
 * Whether the existence receipt says the listing stands: nyaa still has it, or (level 'verified') the torrent names no nyaa
 * listing and Anime Tosho's record of its hash names another tracker (`lookup: 'unlisted'`). A hash Anime Tosho has no
 * record of says nothing.
 * @param {any} item
 * @param {{ verdict?: string, lookup?: string } | null | undefined} existence
 * @param {'nyaa' | 'verified'} [level]
 */
export function listingStands (item, existence, level = trustLevel) {
  if (existence?.verdict === 'exists') return true
  return level !== 'nyaa' && existence?.verdict === NYAA_UNLISTED_VERDICT && existence.lookup === 'unlisted' && !nyaaExistenceApplies(item)
}

/**
 * Whether an Anime Tosho listing makes the release trusted, given its existence receipt
 * (`listingStands`) and its file names.
 * @param {any} item
 * @param {{ verdict?: string, lookup?: string } | null | undefined} existence
 * @param {Array<string | { name?: string }> | null | undefined} files
 * @param {'nyaa' | 'verified'} [level] at 'nyaa' a listing never makes a release trusted
 */
export function listingTrusted (item, existence, files, level = trustLevel) {
  return level !== 'nyaa' && animetoshoListed(item) && listingStands(item, existence, level) &&
    Array.isArray(files) && files.length > 0 && findDangerousTorrentFiles(files).length === 0
}
