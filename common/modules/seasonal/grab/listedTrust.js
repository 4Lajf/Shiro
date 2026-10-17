/**
 * When a release counts as trusted.
 *
 * A release is trusted when its tracker (nyaa / nekoBT) marks it trusted, OR when all three hold:
 *
 *   1. Anime Tosho NEW lists it (`animetoshoListed`, set by the Anime Tosho parsers);
 *   2. nyaa confirms the listing it came from still exists: a deleted listing (404/410) is not
 *      trusted, and neither is one nyaa cannot answer for or a row that names no nyaa listing
 *      at all (fail closed: Anime Tosho keeps serving torrents nyaa deleted, which can be malware);
 *   3. torrentSafety finds no dangerous file in its file list (an unknown list is not trusted).
 *
 * AutoGrab's `not_trusted` gate (`acceptCandidate`) runs before anything is fetched, so it admits
 * a listed row on `mayBeTrusted` and the delivery walk (`selectVerifiedRelease`) proves 2 and 3
 * before the row is delivered. The manual search asks `listingTrusted` with both answers in hand.
 */
import { findDangerousTorrentFiles } from '../../torrentSafety.js'
import { nyaaExistenceApplies } from './nyaaExistence.js'

/** Anime Tosho NEW lists this torrent (an NZB is a Usenet post, not the listed torrent). */
export function animetoshoListed (item) {
  return item?.animetoshoListed === true && item?.kind !== 'nzb'
}

/** The tracker itself trusts the release, or it is listed with a nyaa listing to check. */
export function mayBeTrusted (item) {
  return !!item?.trusted || (animetoshoListed(item) && nyaaExistenceApplies(item))
}

/**
 * Whether an Anime Tosho listing makes the release trusted, given the existence receipt nyaa
 * returned for it and its file names.
 * @param {any} item
 * @param {{ verdict?: string } | null | undefined} existence
 * @param {Array<string | { name?: string }> | null | undefined} files
 */
export function listingTrusted (item, existence, files) {
  return animetoshoListed(item) && existence?.verdict === 'exists' &&
    Array.isArray(files) && files.length > 0 && findDangerousTorrentFiles(files).length === 0
}
