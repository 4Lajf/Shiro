/**
 * Delay notices for seasonal posters.
 *
 * Data source: Shiru’s AnimeSchedule feeds (`animeSchedule.dubAiring` /
 * `dubAiringLists`, and the same shape on sub lists when present).
 * RockinChaos/AniSchedule JSON includes `delayedFrom`, `delayedUntil`,
 * `delayedIndefinitely` — stock Shiru only *notifies* on dub delays today
 * (`findNewDelayedEpisodes`), but the fields exist on schedule entries.
 *
 * Pure AniList sub airing nodes do **not** carry a delay flag; when a sub is
 * delayed, AniList usually just moves `airingAt`. We surface an explicit
 * banner only when schedule metadata marks a delay window.
 */
import { animeSchedule } from '@/modules/anime/animeschedule.js'

/**
 * @typedef {{ indefinite: boolean, episode: number, until: Date | null, source: 'dub' | 'sub', label: string }} DelayNotice
 */

/**
 * @param {any[]} lists
 * @param {number} mediaId
 * @param {number} [episode]
 * @param {'dub' | 'sub'} source
 * @returns {DelayNotice | null}
 */
function matchDelayInList (lists, mediaId, episode, source) {
  if (!mediaId || !Array.isArray(lists)) return null
  const now = Date.now()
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
 * @param {number} mediaId
 * @param {number} [episode]
 * @param {{ delayedIndefinitely?: boolean } | null} [airingAtInfo]
 * @returns {DelayNotice | null}
 */
export function resolveDelayNotice (mediaId, episode, airingAtInfo = null) {
  if (airingAtInfo?.delayedIndefinitely) {
    return {
      indefinite: true,
      episode: Number(episode) || 0,
      until: null,
      source: 'dub',
      label: 'Delayed indefinitely'
    }
  }
  if (mediaId == null) return null

  const dub = animeSchedule.dubAiring?.value
  const fromDub = matchDelayInList(Array.isArray(dub) ? dub : [], mediaId, episode, 'dub')
  if (fromDub) return fromDub

  const sub = animeSchedule.subAiring?.value
  const fromSub = matchDelayInList(Array.isArray(sub) ? sub : [], mediaId, episode, 'sub')
  if (fromSub) return fromSub

  return null
}
