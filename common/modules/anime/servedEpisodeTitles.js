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

/** How long a surface waits for the show's file: a slow or hung server costs the served titles, never the list. */
export const SERVED_TITLES_WAIT_MS = 1500

/**
 * The titles, reading the show's file when none are in hand (one request per show). Never rejects. Waits at most `waitMs`: the read
 * goes on and lands in the client's cache, so the next surface has the titles without a request.
 */
export async function loadServedEpisodeTitles (anilistId, { waitMs = SERVED_TITLES_WAIT_MS } = {}) {
  if (!anilistId) return null
  try {
    const read = Promise.resolve(releaseIndexClient()?.loadEpisodeTitles(anilistId)).catch(() => null)
    const capped = await Promise.race([read, new Promise((resolve) => setTimeout(() => resolve(null), waitMs))])
    return capped || null
  } catch {
    return null
  }
}
