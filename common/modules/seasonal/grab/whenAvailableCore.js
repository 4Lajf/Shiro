/**
 * "Download when available": the viewer's one click on a show that has nothing to download yet (owner 2026-11-11: "it should be
 * used only for hows that have no releases and the user is just waiting ofr a release it can be a show that is airing in the future
 * or in the past (but those on wathcing will still be downloade dautomatically) like it works like putting the show in watching
 * kind of a way"). The show is then treated as a show on Watching is: its episodes from the clicked one on are waited for and
 * downloaded when a release exists. Kept in the app (`seasonal.perShow[id].whenAvailable = { from }`), not on the viewer's list:
 * it works signed out and with automatic downloads off (the click is the consent for that show). Undone with one click.
 *
 * The rules alone (no store): whenAvailable.js reads and writes the setting.
 */

const okId = (n) => Number.isSafeInteger(Number(n)) && Number(n) > 0
/** An episode's number, a prologue's 0 included. */
const okEpisode = (n) => n != null && n !== '' && Number.isSafeInteger(Number(n)) && Number(n) >= 0

/**
 * The first episode the viewer asked for, or null when the show was not asked for.
 * @param {Record<string, any> | null | undefined} perShow `seasonal.perShow` @param {number} anilistId
 * @returns {number | null}
 */
export function askedFrom (perShow, anilistId) {
  const from = perShow?.[Number(anilistId)]?.whenAvailable?.from
  return okEpisode(from) ? Number(from) : null
}

/** Whether this episode of the show was asked for: the clicked episode and every later one. */
export function isAskedEpisode (perShow, anilistId, episode) {
  const from = askedFrom(perShow, anilistId)
  return from != null && okEpisode(episode) && Number(episode) >= from
}

/**
 * `perShow` with the show asked for from this episode on. An earlier episode asked for later moves the start back; a later one
 * leaves it.
 * @param {Record<string, any> | null | undefined} perShow @param {number} anilistId @param {number} episode
 */
export function withAsked (perShow, anilistId, episode) {
  if (!okId(anilistId)) return perShow || {}
  const from = okEpisode(episode) ? Number(episode) : 1
  const before = askedFrom(perShow, anilistId)
  const id = Number(anilistId)
  return { ...(perShow || {}), [id]: { ...(perShow?.[id] || {}), whenAvailable: { from: before != null ? Math.min(before, from) : from } } }
}

/** `perShow` with the show no longer asked for. @param {Record<string, any> | null | undefined} perShow @param {number} anilistId */
export function withoutAsked (perShow, anilistId) {
  const id = Number(anilistId)
  if (!perShow?.[id]?.whenAvailable) return perShow || {}
  const { whenAvailable, ...rest } = perShow[id]
  return { ...perShow, [id]: rest }
}

/** Whether the show has a search fix of its own ("Fix the search"): anything kept for it but the click. @param {any} cfg */
export const hasSearchFix = (cfg) => Object.keys(cfg || {}).some((key) => key !== 'whenAvailable')

/** `perShow` with the show's search fix gone and its click kept. @param {Record<string, any> | null | undefined} perShow @param {number} anilistId */
export function withoutSearchFix (perShow, anilistId) {
  const id = Number(anilistId)
  const { [id]: cfg, ...rest } = perShow || {}
  return cfg?.whenAvailable ? { ...rest, [id]: { whenAvailable: cfg.whenAvailable } } : rest
}

/**
 * The asked-for shows, for the start's read (waitingEpisodes.js `catchUpEpisodes`): `[{ anilistId, from, media }]`, `media` the
 * app's stored data of the show (its air times say which episodes have aired) or null.
 * @param {Record<string, any> | null | undefined} perShow @param {(id: number) => any} mediaOf
 */
export function askedShows (perShow, mediaOf) {
  const out = []
  for (const key of Object.keys(perShow || {})) {
    const from = askedFrom(perShow, Number(key))
    if (from == null) continue
    const media = mediaOf(Number(key))
    out.push({ anilistId: Number(key), from, media: media?.id ? media : null })
  }
  return out
}

/**
 * Whether the show is already downloaded for by itself, so the button has nothing to add: on Watching or Rewatching with
 * automatic downloads on.
 * @param {{ status?: string | null, automatic?: boolean }} o
 */
export function coveredByList ({ status = null, automatic = false }) {
  return !!automatic && (status === 'CURRENT' || status === 'REPEATING')
}

export const WHEN_AVAILABLE_WORDS = Object.freeze({
  ask: 'Auto-download episodes',
  stop: 'Stop auto-downloading',
  stopShow: 'Stop auto-downloading this show'
})
