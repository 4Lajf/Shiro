/**
 * Thin adapters over upstream APIs.
 * If upstream renames symbols, fix them here only.
 */
import { handlePlay } from '@/modules/anime/anime.js'
import { modal } from '@/modules/navigation.js'
import { anilistClient } from '@/modules/providers/anilist/anilist.js'

/**
 * Open anime details modal.
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 */
export function openAnimeDetails (media) {
  if (!media) return
  modal.open(modal.ANIME_DETAILS, media)
}

/**
 * True when this card's nextEpisode is an aired episode we can play/search/grab.
 * @param {import('./types.js').MissedCard} card
 */
export function canPlayOrGrabEpisode (card) {
  const ep = Number(card?.nextEpisode)
  if (!Number.isFinite(ep) || ep < 1) return false
  const aired = Number(card?.latestAired) || 0
  if (aired > 0 && ep > aired) return false
  return true
}

/**
 * Play / search the next needed *aired* episode.
 * If the next episode hasn't aired yet, open torrent search for the latest aired episode instead.
 * @param {import('./types.js').MissedCard} card
 */
export function playMissedEpisode (card) {
  if (!card?.media?.id) return
  if (canPlayOrGrabEpisode(card)) {
    handlePlay(card.media.id, card.nextEpisode, true)
    return
  }
  const latest = Number(card.latestAired)
  if (Number.isFinite(latest) && latest >= 1) {
    handlePlay(card.media.id, latest, true)
    return
  }
  openAnimeDetails(card.media)
}

/**
 * Display title using AniList client preference.
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 */
export function mediaTitle (media) {
  return anilistClient.title(media) || media?.title?.userPreferred || media?.title?.romaji || 'Unknown'
}

/**
 * Cover image URL for poster cards.
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 */
export function mediaCover (media) {
  return media?.coverImage?.extraLarge || media?.coverImage?.large || media?.coverImage?.medium || ''
}
