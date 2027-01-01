/**
 * What the rating at the end of a series writes to the list: only what it changes. The rating when the viewer gave one, one more
 * rewatch when this was one, and the dates the list has none of (`Helper.changeBasis`); the rest stays as the list has it.
 * @param {{ media: any, finalEpisode: number, basis: { known: boolean, entry: any, dates: Record<string, any> }, score?: number | null }} o
 *   `basis`: the account's own entry; `score`: as the list site counts it, null when the viewer gave none
 */
export function seriesRatingChange ({ media, finalEpisode, basis, score = null }) {
  return {
    id: media.id,
    idMal: media.idMal,
    status: 'COMPLETED',
    episode: finalEpisode,
    ...(score != null ? { score } : {}),
    ...(basis.known && basis.entry?.status === 'REPEATING' ? { repeat: (Number(basis.entry.repeat) || 0) + 1 } : {}),
    ...basis.dates
  }
}
