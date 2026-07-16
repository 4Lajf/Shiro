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
 * Play the next needed episode (torrent search / stream).
 * @param {import('./types.js').MissedCard} card
 */
export function playMissedEpisode (card) {
  if (!card?.media?.id) return
  handlePlay(card.media.id, card.nextEpisode, true)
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
