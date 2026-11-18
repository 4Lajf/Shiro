/**
 * The Japanese TV listing (Syoboi Calendar) as the release index serves it, for the poster's broadcast-break banner
 * (delayNoticeCore.js `breakNoticeFrom`). Owner R431 (2026-11-14): "the TV listing is read by the server once and served to every
 * app"; the app never asks cal.syoboi.jp itself (it blocked the owner's PC for about 15 hours after about 200 requests, 11 Nov).
 * The server reads it every 3 hours and serves one file, `/syoboi.json`: `{ at, from, to, shows: { "<anilistId>": [{ tid, chId, st,
 * count, comment }] }, counts }` (the server's src/live/syoboi.mjs). One read shared by every poster, at most every hour, again
 * after 15 minutes when it failed; nothing is read while no server is connected. Pure: the wiring is syoboi.js.
 */

export const REFRESH = 60 * 60 * 1000
export const RETRY = 15 * 60 * 1000

/** Whether a show can have programmes: Japanese and airing. */
export const wantedForSyoboi = (media) => !!media?.id && media.countryOfOrigin === 'JP' && (media.status === 'RELEASING' || !!media.nextAiringEpisode)

/** The served file's programmes by AniList id (rows without a start time or title id left out). */
export function syoboiShowsOf (file) {
  /** @type {Record<number, Array<{ tid: number, chId: number, st: number, count: number | null, comment: string }>>} */
  const out = {}
  const shows = file?.shows
  if (!shows || typeof shows !== 'object') return out
  for (const [key, progs] of Object.entries(shows)) {
    const id = Number(key)
    if (!Number.isSafeInteger(id) || id <= 0 || !Array.isArray(progs)) continue
    out[id] = progs.filter((p) => Number.isFinite(p?.st) && Number(p?.tid) > 0)
      .map((p) => ({ tid: Number(p.tid), chId: Number(p.chId), st: p.st, count: Number.isFinite(p.count) ? p.count : null, comment: typeof p.comment === 'string' ? p.comment : '' }))
  }
  return out
}

/**
 * @param {{ base: () => string, fetchFile: (base: string) => Promise<{ ok: boolean, status: number, json: () => Promise<any> }>,
 *   publish: (byMedia: Record<number, any[]>) => void, now?: () => number, onError?: (error: any) => void }} deps
 */
export function createServedSyoboi ({ base, fetchFile, publish, now = Date.now, onError = () => {} }) {
  let askedAt = -Infinity
  let inFlight = null
  /** Ask for a show's programmes: reads the server's one file when it is older than an hour. Returns the read, or null. */
  function request (media) {
    if (!wantedForSyoboi(media)) return null
    const at = base()
    if (!at || inFlight || now() - askedAt < REFRESH) return inFlight
    askedAt = now()
    inFlight = Promise.resolve()
      .then(() => fetchFile(at))
      .then(async (res) => {
        // 404: the server has not read the listing yet; nothing to show, asked again in an hour.
        if (!res.ok) { if (res.status !== 404) askedAt = now() - REFRESH + RETRY; return }
        publish(syoboiShowsOf(await res.json()))
      })
      .catch((error) => { onError(error); askedAt = now() - REFRESH + RETRY })
      .finally(() => { inFlight = null })
    return inFlight
  }
  return { request }
}
