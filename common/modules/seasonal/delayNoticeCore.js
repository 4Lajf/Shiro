/**
 * The delay banner's decision, with no imports (delayNotice.js reads the AniSchedule feeds and calls it; its selftest calls it directly).
 *
 * The AniSchedule feed (RockinChaos/AniSchedule) carries delays only in its English-dub schedule (`delayedFrom`, `delayedUntil`,
 * `delayedIndefinitely`, from AnimeSchedule.net); its sub schedule comes from AniList, which has no delay flag. A dub's delay says
 * nothing about the Japanese broadcast, so it is shown only to a viewer who prefers dubs (`settings.preferDubs`), as stock Shiru reads
 * the dub schedule only for its dub view (anime.js `airingAt`, `hideSubs`). Before 2026-11-06 every viewer saw it.
 */

/**
 * @typedef {{ indefinite: boolean, episode: number, until: Date | null, source: 'dub' | 'sub', label: string }} DelayNotice
 */

/**
 * @param {any[]} lists
 * @param {number} mediaId
 * @param {number} [episode]
 * @param {'dub' | 'sub'} source
 * @param {number} now
 * @returns {DelayNotice | null}
 */
export function matchDelayInList (lists, mediaId, episode, source, now = Date.now()) {
  if (!mediaId || !Array.isArray(lists)) return null
  for (const entry of lists) {
    const id = entry?.media?.media?.id ?? entry?.media?.id
    if (Number(id) !== Number(mediaId)) continue

    const epEnd = Number(entry.episodeNumber)
    const epStart = Number(entry.subtractedEpisodeNumber || entry.episodeNumber)
    if (episode != null && Number.isFinite(epStart) && Number.isFinite(epEnd)) {
      if (Number(episode) < epStart || Number(episode) > epEnd) continue
    }

    if (entry.delayedIndefinitely) {
      return {
        indefinite: true,
        episode: Number.isFinite(epStart) ? epStart : Number(episode) || 0,
        until: null,
        source,
        label: 'Delayed indefinitely'
      }
    }

    const from = entry.delayedFrom ? new Date(entry.delayedFrom).getTime() : NaN
    const until = entry.delayedUntil ? new Date(entry.delayedUntil).getTime() : NaN
    if (!Number.isFinite(from) || !Number.isFinite(until)) continue
    if (from <= now && until > now) {
      const untilDate = new Date(until)
      const untilLabel = untilDate.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      })
      return {
        indefinite: false,
        episode: Number.isFinite(epStart) ? epStart : Number(episode) || 0,
        until: untilDate,
        source,
        label: `Delayed until ${untilLabel}`
      }
    }
  }
  return null
}

/**
 * The banner for a poster: a dub delay only for a viewer who prefers dubs, then whatever the sub schedule states.
 * @param {{ dubLists?: any[], subLists?: any[], mediaId: number, episode?: number, airingAtInfo?: { delayedIndefinitely?: boolean } | null,
 *   dub?: boolean, now?: number }} o `dub`: the viewer prefers dubs (`settings.preferDubs`)
 * @returns {DelayNotice | null}
 */
export function delayNoticeFrom ({ dubLists = [], subLists = [], mediaId, episode, airingAtInfo = null, dub = false, now = Date.now() }) {
  // `airingAt` sets this only from the dub schedule (anime.js, `hideSubs`).
  if (dub && airingAtInfo?.delayedIndefinitely) {
    return { indefinite: true, episode: Number(episode) || 0, until: null, source: 'dub', label: 'Delayed indefinitely' }
  }
  if (mediaId == null) return null
  if (dub) {
    const fromDub = matchDelayInList(dubLists, mediaId, episode, 'dub', now)
    if (fromDub) return fromDub
  }
  return matchDelayInList(subLists, mediaId, episode, 'sub', now)
}
