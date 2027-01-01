/**
 * Loading a list file into the list kept on this device. AniList's ids are asked for 50 at a time and each answer is saved as it comes
 * (with one save): what was imported stays when the app is closed or AniList stops answering halfway.
 *
 * Pure: the lookups and the saving are given. Selftest: scripts/local-list-wiring-selftest.mjs.
 */

/** Ids per lookup, the page AniList answers. */
const BATCH = 50
/** Lookups in a row without an answer: after these the rest is not asked. */
const MAX_SILENT = 3

const batches = (list) => Array.from({ length: Math.ceil(list.length / BATCH) }, (_, i) => list.slice(i * BATCH, (i + 1) * BATCH))

/**
 * @param {any[]} items a list file's shows (exportImport.js)
 * @param {{
 *   held: (ids: { mediaId?: number | null, idMal?: number | null }) => any,
 *   findByMal: (idMals: number[], misses: Map<number, 'none' | 'several' | 'unanswered'>) => Promise<Map<number, any>>,
 *   findOne: (idMal: number) => Promise<{ media: any, isAnswered: boolean }>,
 *   load: (mediaIds: number[]) => Promise<boolean>,
 *   metaOf: (mediaId: number) => any,
 *   keep: (list: any[]) => boolean,
 *   onProgress?: (done: number, total: number) => void
 * }} o `held`: the app's data of a show; `findByMal`: many shows by their MyAnimeList ids; `findOne`: one of them, asked without the
 *   viewer's content settings; `load`: brings shows' data into the app, false without an answer; `metaOf`: what the list has of the
 *   show's title and picture; `keep`: saves these, false when it could not
 * @returns {Promise<{ imported: number, unknown: number, unanswered: number, unsaved: number }>}
 */
export async function importItems (items, { held, findByMal, findOne, load, metaOf, keep, onProgress = () => {} }) {
  const counts = { imported: 0, unknown: 0, unanswered: 0, unsaved: 0 }
  const total = items.length
  const report = () => onProgress(counts.imported + counts.unknown + counts.unanswered + counts.unsaved, total)
  const entryOf = (item, mediaId) => {
    const media = held({ mediaId })
    const known = metaOf(mediaId) || {}
    const idMal = Number(item.idMal || media?.idMal || known.idMal) || 0
    const title = known.title || (item.title ? { userPreferred: item.title, romaji: item.title } : media?.title)
    return {
      id: mediaId,
      status: item.status,
      episode: item.progress,
      score: item.score > 10 ? item.score : item.score * 10,
      repeat: item.repeat || 0,
      ...(item.startedAt ? { startedAt: item.startedAt } : {}),
      ...(item.completedAt ? { completedAt: item.completedAt } : {}),
      ...(typeof item.notes === 'string' ? { notes: item.notes } : {}),
      meta: { ...known, ...(idMal ? { idMal } : {}), ...(title ? { title } : {}) }
    }
  }
  /** @param {{ item: any, mediaId: number }[]} found */
  const save = (found) => {
    if (!found.length) return true
    const isKept = keep(found.map(({ item, mediaId }) => entryOf(item, mediaId)))
    counts[isKept ? 'imported' : 'unsaved'] += found.length
    report()
    return isKept
  }

  let silent = 0
  const ready = []
  const open = []
  for (const item of items) {
    const mediaId = item.mediaId || held({ idMal: item.idMal })?.id
    if (mediaId) ready.push({ item, mediaId: Number(mediaId) })
    else open.push(item)
  }
  // A show without its MyAnimeList id: asked for, and kept also without an answer.
  for (const ids of batches(ready.filter(({ item, mediaId }) => !item.idMal && !held({ mediaId })?.idMal).map(({ mediaId }) => mediaId))) {
    if (silent >= MAX_SILENT) break
    silent = await load(ids) ? 0 : silent + 1
  }
  let isFull = !save(ready)

  for (const batch of batches(open)) {
    if (isFull) { counts.unsaved += batch.length; continue }
    if (silent >= MAX_SILENT) { counts.unanswered += batch.length; continue }
    const misses = new Map()
    const byMal = await findByMal(batch.map(({ idMal }) => idMal), misses)
    silent = [...misses.values()].includes('unanswered') ? silent + 1 : 0
    const found = []
    for (const item of batch) {
      let media = byMal.get(item.idMal)
      let isAnswered = misses.get(item.idMal) !== 'unanswered'
      // Not among many, which leaves out what the viewer does not have shown to them: the one show is asked for by itself.
      if (!media && isAnswered && silent < MAX_SILENT) {
        ({ media, isAnswered } = await findOne(item.idMal))
        silent = isAnswered ? 0 : silent + 1
      } else if (!media) isAnswered = false
      if (media) found.push({ item, mediaId: Number(media.id) })
      else counts[isAnswered ? 'unknown' : 'unanswered'] += 1
      report()
    }
    isFull = !save(found)
  }
  report()
  return counts
}
