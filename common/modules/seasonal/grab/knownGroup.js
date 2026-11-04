/**
 * Who released a row, as a standing: known group, named group, or no name at all.
 *
 * The owner's rule (2026-10-30): a no-name release is never put first because it is smaller.
 * Standing beats size — last played > SeaDex > preferred group > known groups > no-name — and
 * the score's size points must never cross a step of it. Default weights let `sizeEfficiency`
 * (+42 at 0.5 GiB/ep) carry a 280 MiB unattributed row above Erai-raws and SubsPlease, which
 * is the exact promotion the rule forbids.
 *
 * Kept in its own module so the modal and AutoGrab's prelude read one definition: the modal
 * applies it above the score today, and `compareSortPrelude` is meant to call the same
 * function rather than restate it.
 *
 * "Known" is the named simulcast rippers the ladder already guarantees a slot plus the groups the owner named. A fansub on the
 * fansub list (`isFansubGroup`, refreshed at startup) is not "known": fansubs are their own category (owner 2026-11-03: "treat
 * fansubs as not known groups but just that fansubs they have their own category anyway"); it keeps the known standing, so no
 * order moves (the coordinator's default, not owner-stated). A group outside all of these is still a *name* — a person or crew who
 * stands behind the upload — and ranks above a release with none.
 *
 * Plain-Node loadable: `fansubTier.js` and this file import nothing that touches the app.
 */
import { isFansubGroup } from './fansubTier.js'

/**
 * Rippers guaranteed a slot when present, folded as `foldGroupName` folds. Erai alone is a
 * hard guarantee; SubsPlease shares a slot with HorribleSubs (its predecessor until Oct 2020).
 */
export const GUARANTEED_RIPPERS = Object.freeze(['erairaws'])

/**
 * Ripper preference ladders: the first name present claims the slot, the rest do not.
 * SubsPlease / HorribleSubs and ASW / EMBER each occupy one viewer position.
 */
export const RIPPER_ALTERNATES = Object.freeze([
  Object.freeze(['subsplease', 'horriblesubs']),
  Object.freeze(['asw', 'ember'])
])

const NAMED_RIPPERS = new Set([...GUARANTEED_RIPPERS, ...RIPPER_ALTERNATES.flat()])

/**
 * Groups the owner named as known (2026-11-02, from the archive review in .local/ranking-explained-2026-11-02.md): rippers,
 * encoders and Blu-ray remuxers with a strong record. Known for standing only: they are not fansubs, so they get no Fansub
 * label or Fansub section slot. An explicit owner list, so it overrides the no-group-names rule for these names.
 */
export const OWNER_KNOWN_GROUPS = Object.freeze([
  'VARYG', 'DKB', 'Yameii', 'SubsPlus+', 'Kametsu', 'TTGA', 'Arid', 'KH', 'Orphan', 'Moxie', 'CRUCiBLE', 'Headpatter',
  'Judas', 'Anime Time', 'Trix', 'ToonsHub', 'NanDesuKa', 'Exiled-Destiny', 'DragsterPS', 'Beatrice-Raws', 'New-raws'
])
const OWNER_KNOWN = new Set(OWNER_KNOWN_GROUPS.map((g) => String(g).toLowerCase().replace(/[^a-z0-9]/g, '')))

/**
 * Labels that say nobody: what the parser falls back to, and what an uploader types to stay
 * anonymous. The fansub archive lists some of these because somebody once released under them.
 */
const NO_NAME = new Set(['', 'nogroup', 'nogrp', 'unknown', 'anonymous', 'anon', 'none', 'na'])

/** @param {any} name */
export function foldGroupName (name) {
  return String(name ?? '').trim().toLowerCase().replace(/[^a-z0-9]/g, '')
}

/**
 * The release group a row states, from whichever shape it arrives in (modal row, rank
 * candidate, benchmark ledger row).
 * @param {any} row
 * @returns {string}
 */
export function rowReleaseGroup (row) {
  return String(
    row?.parseObject?.release_group ??
    row?.parsed?.releaseGroup ??
    row?.releaseGroup ??
    row?.group ??
    ''
  )
}

/** @param {any} group */
export function isNoNameGroup (group) {
  return NO_NAME.has(foldGroupName(group))
}

/** @param {any} group */
export function isNamedRipper (group) {
  return NAMED_RIPPERS.has(foldGroupName(group))
}

/** One of the named rippers or a group the owner named; a fansub is its own category, not known. @param {any} group */
export function isKnownGroup (group) {
  if (isNoNameGroup(group)) return false
  return isNamedRipper(group) || OWNER_KNOWN.has(foldGroupName(group))
}

/** A group on the fansub list (its own category: the Fansub label, section and score row). @param {any} group */
export function isFansubCategory (group) {
  return !isNoNameGroup(group) && isFansubGroup(String(group))
}

/** @type {Readonly<{ known: 2, named: 1, noName: 0 }>} */
export const GROUP_STANDING = Object.freeze({ known: 2, named: 1, noName: 0 })

/**
 * 2 known group, 1 any other named group, 0 no name. Per row, so a comparator that sorts by
 * it stays transitive.
 * @param {any} row
 * @returns {0 | 1 | 2}
 */
export function groupStandingRank (row) {
  const group = rowReleaseGroup(row)
  if (isNoNameGroup(group)) return GROUP_STANDING.noName
  // A fansub stands with the known groups, though it is not one (see the header).
  return isKnownGroup(group) || isFansubCategory(group) ? GROUP_STANDING.known : GROUP_STANDING.named
}

/**
 * Higher standing first; 0 when the two stand level, so the score decides.
 * @param {any} a
 * @param {any} b
 */
export function compareGroupStanding (a, b) {
  return groupStandingRank(b) - groupStandingRank(a)
}
