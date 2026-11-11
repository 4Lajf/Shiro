/**
 * Releases listed on Sukebei (Nyaa's adult site). The server names such a row by `sukebei: <number>` with `nyaa: null` and source
 * `['sukebei']` (2026-11-11: it had written the Sukebei number into `nyaa`, and the app made nyaa.si links of it: another release's
 * page, or a 404).
 *
 * Owner rule: adult releases never reach a viewer who has adult content off. So with it off a Sukebei row is not among the rows
 * AutoGrab may take, a Sukebei pick is refused, and the release window lists no Sukebei row in any section.
 * A row with neither a Sukebei nor a Nyaa number is untouched by all of this.
 */

export const SUKEBEI_SITE = 'https://sukebei.nyaa.si'

/** @param {unknown} v */
const idOf = (v) => { const n = Number(v); return v != null && v !== '' && Number.isSafeInteger(n) && n > 0 ? n : null }

/** A row's (or a pick's) Sukebei number, or null. @param {any} row */
export const sukebeiIdOf = (row) => idOf(row?.sukebei)

/** The .torrent and the page of a Sukebei listing. @param {number} id */
export const sukebeiLinks = (id) => ({ link: `${SUKEBEI_SITE}/download/${id}.torrent`, pageUrl: `${SUKEBEI_SITE}/view/${id}` })

/** @param {unknown} url */
export function isSukebeiUrl (url) {
  try {
    return new URL(String(url || '')).hostname.toLowerCase() === 'sukebei.nyaa.si'
  } catch {
    return false
  }
}

/**
 * Whether a row is a Sukebei listing, in any of the shapes the app holds one: the server's episode row or pick (`sukebei`, `source`),
 * a /rank row (`host`, `link`, `pageUrl`), an item AutoGrab enqueues (`host`, `link`, `guid`).
 * @param {any} row
 */
export function isSukebeiRow (row) {
  if (!row || typeof row !== 'object') return false
  if (sukebeiIdOf(row) != null) return true
  if (String(row.host || '').toLowerCase() === 'sukebei') return true
  if (Array.isArray(row.source) && row.source.some((s) => String(s || '').toLowerCase() === 'sukebei')) return true
  return [row.link, row.pageUrl, row.guid, row.nyaaUrl].some(isSukebeiUrl)
}

/**
 * Whether a row is an adult release: one the server flags `adult: true` (it flags every Sukebei copy so, whatever AniList says of
 * the show; held-replay 2026-11-11), or a Sukebei listing by any of its marks. This, not only the show's own adult flag, is what
 * keeps a release from a viewer who has adult content off.
 * @param {any} row
 */
export const isAdultRow = (row) => !!row && typeof row === 'object' && (row.adult === true || isSukebeiRow(row))

/** Whether this viewer sees adult releases at all (Settings: adult content is not 'none'). @param {{ adult?: string } | null | undefined} app */
export const adultAllowed = (app) => (app?.adult || 'none') !== 'none'
