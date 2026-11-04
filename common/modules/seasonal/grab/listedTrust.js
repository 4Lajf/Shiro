/**
 * When a release counts as trusted: one rule, no levels (owner 2026-11-03: "i would make it only one level and one setting in the
 * app").
 *
 * A release is trusted when its tracker marks the uploader's account trusted (Nyaa's green row, the index's `nyaaTrusted`; SeaDex
 * rows are marked so), OR its release group, read from the release name, is on the user's own trusted-groups list (owner
 * 2026-11-03: "add option to add explicitly groups to the trusted zone ... this is a derived from name release group not like a
 * trusted nyaa flag on an account").
 *
 * Trust only orders and gates (`untrustedPolicy`, filters.js). It never skips a safety step: the deletion check, the dangerous-file
 * scan and every other check run on a trusted release exactly as on any other (owner: "but stil not bypasisng the file scanners or
 * any other security mesarues").
 */
import { groupsMatch } from './groupFold.js'

/** @type {string[]} */
let trustedGroups = []

/**
 * The user's trusted groups (`settings.seasonal.trustedGroups`). The app sets it from the seasonal settings (client.js); anything
 * that never sets it (benchmarks, replays) trusts by the tracker's flag alone.
 * @param {unknown} list
 */
export function setTrustedGroups (list) {
  trustedGroups = (Array.isArray(list) ? list : []).map((g) => String(g ?? '').trim()).filter(Boolean)
}
export const currentTrustedGroups = () => [...trustedGroups]

/** Anime Tosho NEW lists this torrent (an NZB is a Usenet post, not the listed torrent). Not a trust signal. */
export function animetoshoListed (item) {
  return item?.animetoshoListed === true && item?.kind !== 'nzb'
}

/** The group the release name gives: the parse's when known, else the leading `[Group]` of the title. */
function releaseGroupOf (item, parsed) {
  const fromParse = String(parsed?.releaseGroup || parsed?.release_group || '').trim()
  if (fromParse) return fromParse
  return /^\s*\[([^\]]+)\]/.exec(String(item?.title || ''))?.[1]?.trim() || ''
}

/** The release's group, read from its name, is one the user trusts. An NZB counts as its post's name says. */
export function groupTrusted (item, parsed = null, groups = trustedGroups) {
  if (!groups.length) return false
  const group = releaseGroupOf(item, parsed)
  return !!group && groups.some((g) => groupsMatch(g, group))
}

/** Trusted: the tracker's flag on the uploader, or a group the user trusts by name. */
export function isTrusted (item, parsed = null, groups = trustedGroups) {
  return !!item?.trusted || groupTrusted(item, parsed, groups)
}
