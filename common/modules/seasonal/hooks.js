/**
 * Thin adapters over upstream APIs.
 * If upstream renames symbols, fix them here only.
 */
import { handlePlay } from '@/modules/anime/anime.js'
import { modal } from '@/modules/navigation.js'
import { cardEpisode, fileEpisode, listEpisode } from '@/modules/anime/nextEpisode.js'

/** @param {import('@/modules/providers/anilist/al.d.ts').Media} media */
export function openAnimeDetails (media) {
  if (!media) return
  modal.open(modal.ANIME_DETAILS, media)
}

/**
 * True when this card's nextEpisode is an aired episode we can play/search/grab.
 * @param {import('./types.js').MissedCard} card
 */
export function canPlayOrGrabEpisode (card) {
  const ep = cardEpisode(card) // 0: a prologue
  if (ep == null || !Number.isFinite(ep) || ep < 0) return false
  const aired = Number(card?.latestAired) || 0
  if (aired > 0 && listEpisode(ep, card?.media?.id) > aired) return false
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
    handlePlay(card.media.id, cardEpisode(card), true)
    return
  }
  const latest = Number(card.latestAired)
  if (Number.isFinite(latest) && latest >= 1) {
    handlePlay(card.media.id, fileEpisode(latest, card.media.id), true)
    return
  }
  openAnimeDetails(card.media)
}
