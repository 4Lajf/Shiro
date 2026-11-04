/**
 * Facts about one release the display reads: its size per episode, the coarse size band of that, and what makes two rows the same
 * release. Moved out of the finder's `variety.js` (port audit 6 G5: ranking lives in the index server); the same arithmetic, so a
 * size reads as it did. Ranks nothing. Pure.
 */
import { foldAlnum } from './titleFold.js'

const MB = 1000 * 1000
const MIB = 1024 * 1024
/**
 * Per-episode ceilings at 24 minutes. `binary` (MiB) is the bands' long-standing unit; `megabytes` is the server's AutoGrab unit
 * from 2026-10-31 (the ceiling itself inside the band). The settings screen states the same numbers.
 */
const SIZE_BANDS_AT_24MIN = Object.freeze({
  binary: Object.freeze([
    ['tiny', 300 * MIB],
    ['mini', 500 * MIB],
    ['standard', 1536 * MIB]
  ]),
  decimal: Object.freeze([
    ['tiny', 300 * MB],
    ['mini', 500 * MB],
    ['standard', 1500 * MB]
  ]),
  megabytes: Object.freeze([
    ['tiny', 300 * MB],
    ['mini', 500 * MB],
    ['standard', 1500 * MB, true]
  ])
})

/** The unit systems a caller may band in. */
export const SIZE_BAND_UNITS = /** @type {const} */ (['binary', 'decimal', 'megabytes'])
export const DEFAULT_SIZE_BAND_UNITS = 'binary'
/** Runtime the band ceilings were measured against. */
export const REFERENCE_EPISODE_MINUTES = 24
/** The bands a user can ask AutoGrab to prefer, smallest first. */
export const SIZE_BAND_NAMES = /** @type {const} */ (['tiny', 'mini', 'standard', 'huge'])

/** @param {string | null | undefined} units @returns {ReadonlyArray<any>} */
function sizeBandRows (units) {
  return /** @type {any} */ (SIZE_BANDS_AT_24MIN[/** @type {'binary' | 'decimal' | 'megabytes'} */ (SIZE_BAND_UNITS.includes(/** @type {any} */ (units)) ? units : DEFAULT_SIZE_BAND_UNITS)])
}

/**
 * How far to stretch the 24-minute band ceilings for this runtime.
 * @param {number | null | undefined} episodeMinutes
 * @returns {number}
 */
export function sizeBandScale (episodeMinutes) {
  const m = Number(episodeMinutes)
  if (!Number.isFinite(m) || m <= 0) return 1
  // Clamp absurd AniList outliers (multi-hour "episodes", 0-minute stubs) so ceilings stay sane.
  const clamped = Math.min(Math.max(m, 1), 240)
  return clamped / REFERENCE_EPISODE_MINUTES
}

/**
 * The coarse size band of a per-episode size.
 * @param {number} bytesPerEpisode
 * @param {number | null | undefined} [episodeMinutes] AniList duration; scales the 24-min ceilings
 * @param {string} [units] `SIZE_BAND_UNITS`
 * @returns {'tiny' | 'mini' | 'standard' | 'huge' | 'unknown'}
 */
export function sizeBand (bytesPerEpisode, episodeMinutes, units = DEFAULT_SIZE_BAND_UNITS) {
  const n = Number(bytesPerEpisode)
  if (!Number.isFinite(n) || n <= 0) return 'unknown'
  const scale = sizeBandScale(episodeMinutes)
  for (const [name, ceiling, inclusive] of sizeBandRows(units)) {
    if (n < ceiling * scale || (inclusive && n <= ceiling * scale)) return /** @type {any} */ (name)
  }
  return 'huge'
}

/**
 * Whether `size` is already one episode's bytes (a source that reports the resolved file's size, not the torrent's).
 * @param {any} candidate
 * @returns {boolean}
 */
export function sizeMeasuresOneFile (candidate) {
  if (candidate?.sizeIsPerFile || candidate?.item?.sizeIsPerFile) return true
  const host = candidate?.host || candidate?.item?.host
  return host === 'torrentio'
}

/**
 * Size per episode: a pack's total divided by what it covers.
 * @param {any} candidate
 * @returns {number}
 */
export function bytesPerEpisode (candidate) {
  const size = Number(candidate?.size)
  if (!Number.isFinite(size) || size <= 0) return 0
  if (sizeMeasuresOneFile(candidate)) return size
  const eps = Number(candidate?.episodesCovered)
  return Number.isFinite(eps) && eps > 1 ? size / eps : size
}

/**
 * What makes two rows the same release: the info hash, else the folded title, within one kind (an NZB and a torrent of one release
 * are two ways of obtaining it).
 * @param {any} candidate
 * @returns {{ kind: string, hash: string, title: string }}
 */
export function releaseIdentity (candidate) {
  const kind = String(candidate?.kind || 'torrent').toLowerCase()
  const hash = String(candidate?.infoHash ?? candidate?.hash ?? '').trim().toLowerCase()
  return { kind, hash, title: foldAlnum(candidate?.title || '') }
}
