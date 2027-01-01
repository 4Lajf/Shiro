/**
 * The installed extensions' rows in the torrent modal, while the custom release-index source is off (owner: "If the defualt
 * extension if off than the other extensions can do whatever they want"; they never run beside it, sourceConflict.js): merged when
 * two name the same release, parsed by Anitomy for the card, and listed as they came. No Shiro ranking, section, crown or verdict:
 * the Shiro source's list is the index server's (`POST /rank`, rankedModal.js).
 */
import { dedupeResults } from './resultDedupe.js'
import { cleanFileName } from '@/modules/anime/cleanFileName.js'
import { anitomyscript } from '@/modules/anime/anitomyParse.js'
import { applyInferredReleaseGroup } from '@/modules/anime/anitomyGroup.js'

/** @typedef {import('../../../extensions').TorrentResult} Result */

/**
 * Extension results that name the same release, merged (`resultDedupe.js`), keyed by the cleaned name.
 * @param {Result[]} entries
 */
export function dedupe (entries) {
  return dedupeResults(entries, (title) => cleanFileName(title))
}

/**
 * An extension's rows as the modal receives them: deduped, each parsed by Anitomy with the group re-read from the name
 * (unbracketed groups such as VARYG).
 * @param {Result[]} results
 */
export async function parseExtensionResults (results) {
  const deduped = dedupe(Array.isArray(results) ? results : [])
  if (!deduped.length) return []
  const parseObjects = await anitomyscript(deduped.map((r) => r.title))
  deduped.forEach((r, i) => {
    r.parseObject = parseObjects[i] || {}
    applyInferredReleaseGroup(r.parseObject, r.title)
  })
  return deduped
}

/**
 * The modal's view of the installed extensions' rows: every row in Recommended in the order the sources gave them, duplicates
 * merged; the other sections empty. The rows are the modal's own objects (marked in place), so a seeder check written onto one
 * stays on it when the view is drawn again.
 * @param {Result[]} results
 */
export function extensionModalView (results) {
  const rows = Array.from(dedupe(Array.isArray(results) ? results : []))
  for (const row of rows) {
    /** @type {any} */
    const r = row
    if (r.type === 'batch') r.batch = true
    r.type = 'alt'
  }
  return { results: rows, unmeasuredResults: [], usenetResults: [], privateResults: [], foreignResults: [], possibleResults: [], deadResults: [],
    rawResults: rows, hiddenRevisions: 0, resolution: null, autoplay: rows[0] || null }
}
