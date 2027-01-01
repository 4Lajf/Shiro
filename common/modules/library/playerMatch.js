/**
 * What the Library knows of a file that is opened in the player, as the player takes it (MediaHandler.svelte). Pure.
 */
import { provenSpan } from '../anime/joinedFile.js'
import { listedPath } from './diskMapVerify.js'

/**
 * The viewer's own word, else what the file was proved to be, else what it is listed as; null when it is not known, or only guessed.
 * @param {Record<string, import('./diskMapVerify.js').DiskMapEntry>} map
 * @param {{ paths: Array<string | false | null | undefined>, size?: number, provenAt?: ((path: string) => any) | null }} o `paths`: where the file is, as the
 *   player and as the Library may have it
 * @returns {{ path: string, mediaId: number, episode: number, span: { first: number, last: number } | null, byViewer: boolean, isProven: boolean, at?: number } | null} `at`: when the viewer said it
 */
export function libraryMatch (map, { paths, size = 0, provenAt = null }) {
  const places = paths.filter(Boolean).map(String)
  const path = places.map((place) => listedPath(map, place, size)).find(Boolean)
  const entry = path ? map[path] : null
  const known = (from, more) => ({ path: path || places[0], mediaId: Number(from.mediaId), episode: Number(from.episode), span: provenSpan(from.span), byViewer: false, isProven: false, ...more })
  if (entry?.byViewer) return known(entry, { byViewer: true, ...(entry.at ? { at: entry.at } : {}) })
  const proof = places.map((place) => provenAt?.(place)).find(Boolean)
  if (proof) return known(proof, { isProven: true })
  return entry && !entry.unsure ? known(entry, { isProven: !!entry.proven }) : null
}

/**
 * The file's `media` for the player.
 * @param {NonNullable<ReturnType<typeof libraryMatch>>} match @param {any} show its AniList record @param {string} name @param {any} [parsed] what its name reads as
 */
export function playerMedia (match, show, name, parsed = null) {
  const { anime_season: _season, ...rest } = parsed || {} // the name's season was of the show it was taken for
  return {
    media: show,
    mediaId: match.mediaId,
    episode: match.episode,
    ...(match.span ? { episodeRange: match.span } : {}),
    parseObject: { ...rest, file_name: rest.file_name || name, anime_title: rest.anime_title || show.title?.userPreferred || '', episode_number: String(match.episode) },
    ...(match.byViewer ? { locked: true } : match.isProven || match.span ? { seasonalRuntimeVerified: true } : {}),
    failed: false
  }
}
