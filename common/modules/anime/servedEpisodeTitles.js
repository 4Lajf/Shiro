/**
 * The index server's precomputed episode titles for a show (owner 2026-11-04: titles are "all pre-computed so all of the clients
 * wont send hunderds of requests"): `{ titles: { [episode]: { text, ja } }, credits: string[] }`, or null when the index is not
 * connected, unreachable, or serves none. `episodeTitle({ index: titles[episode], ... })` shows them first.
 */
import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'

/** The titles in hand now, without a request: what cards read, so a page of cards never asks one file per show. */
export function servedEpisodeTitles (anilistId) {
  if (!anilistId) return null
  return releaseIndexClient()?.episodeTitles(anilistId) || null
}

/** The titles, reading the show's file when none are in hand (one request per show). Never rejects. */
export async function loadServedEpisodeTitles (anilistId) {
  if (!anilistId) return null
  try {
    return (await releaseIndexClient()?.loadEpisodeTitles(anilistId)) || null
  } catch {
    return null
  }
}
