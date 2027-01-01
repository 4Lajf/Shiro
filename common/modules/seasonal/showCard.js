import { latestAiredEpisode } from './grab/airing.js'
import { episodeToGoOnWith, hasEpisodeZero, listEpisode } from '../anime/nextEpisode.js'

/**
 * The card the show menu (`ShowContextMenu.svelte`) acts on, for a surface that only has the show: a search or browse
 * poster, a home-page episode, a schedule slot, a library row. Same fields as the seasonal home's MissedCard
 * (missed.js `toCard`), so every surface offers the same menu with the same targets (owner 2026-11-02: one menu, the
 * same items in the same places).
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {{ episode?: number | null, progress?: number | null, aired?: number | null, allowZero?: boolean }} [opts] `episode`: the card is one
 *   episode's (a release, a schedule slot), so the menu targets it once it has aired. `progress` / `aired`: the surface's
 *   own counts, when it has better ones than the media's. `allowZero`: `episode` may be 0 (default: of a show known to have one).
 *   `episode` is the show's own number, `progress` and `aired` are AniList's counts (anime/nextEpisode.js).
 * @returns {import('./types.js').MissedCard & { targetEpisode?: number | null }}
 */
export function showCardFromMedia (media, opts = {}) {
  const progress = Math.max(0, Number(opts.progress ?? media?.mediaListEntry?.progress) || 0)
  let aired = Math.max(0, Number(opts.aired ?? latestAiredEpisode(media)) || 0)
  const episode = Number(opts.episode)
  // `allowZero`: a card whose episode numbers start at 0 (a show with an Episode 0) may name episode 0.
  const isFromZero = hasEpisodeZero(media?.id)
  const minEp = opts.allowZero || isFromZero ? 0 : 1
  const hasEpisode = opts.episode != null && opts.episode !== '' && Number.isFinite(episode) && episode >= minEp
  // A one-episode card names an episode that is out (a release) unless it passes `aired` (a schedule slot still to come),
  // so the episode counts as aired even when AniList has not caught up yet.
  if (hasEpisode && opts.aired == null) aired = Math.max(aired, listEpisode(episode, media?.id))
  const targetEpisode = hasEpisode && listEpisode(episode, media?.id) <= aired ? episode : null
  return {
    media,
    progress,
    latestAired: aired,
    nextEpisode: targetEpisode ?? (progress < aired ? episodeToGoOnWith(progress, isFromZero) : null),
    ...(targetEpisode == null ? { isFromZero } : {}),
    targetEpisode,
    upcomingEpisode: media?.nextAiringEpisode?.episode ?? null,
    airsAtMs: null,
    airingAtInfo: null,
    behind: Math.max(0, aired - progress)
  }
}
