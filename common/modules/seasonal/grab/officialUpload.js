/**
 * "The official upload *is* the release."
 *
 * A whole class of AniList entries has no torrent anywhere, and never will: a run of
 * one-minute instant-noodle commercials, a two-minute web short, a four-minute promo
 * film for a ward office. Nobody rips them because there is nothing to rip from — the
 * studio published them on its own YouTube channel and that is the distribution. In a
 * library audit they are indistinguishable from a real coverage failure: every host
 * returns zero and the entry sits on the miss list forever.
 *
 * AniList already carries the link in `trailer`, which for an entry like this is not a
 * trailer at all but the work itself. Surfacing it turns a dead end into something the
 * user can actually watch.
 *
 * Measured on the JaPawn list: of 36 entries still auditing as a miss, 17 match this
 * test, including every one whose AniList page carries an official YouTube or Vimeo
 * streaming link.
 */

/**
 * Formats where a very short runtime means "web/promo piece", not "episode of a series".
 *
 * `TV` and `TV_SHORT` are deliberately absent. A TV short is three minutes an episode
 * but it is still a broadcast series, it is still ripped, and telling the user to go
 * watch the trailer instead would be wrong.
 */
const WEB_FORMATS = new Set(['ONA', 'SPECIAL', 'MUSIC', 'MOVIE', 'OVA'])

/**
 * Longest runtime still readable as a web/promo piece rather than a real programme.
 * A MOVIE at or under this is a short film; the entries this exists for run 1–12 min.
 */
const MAX_SHORT_MINUTES = 15

/**
 * The official upload for a work that only ever existed as one, or null.
 *
 * Primary path is deliberately conservative — known short runtime + web format +
 * YouTube — because the cost of a false positive is telling someone a trailer is the
 * whole show.
 *
 * Last resort (`{ lastResort: true }`): when the torrent search already came back empty
 * and AniList left `duration` null, still surface the trailer for a web-format entry.
 * Measured on the miss list: Sakkai Eightraid, several promo ONAs, and similar entries
 * carry a real YouTube upload with no runtime filled in. Guessing short from format
 * alone would be wrong for a feature film; guessing only after every host returned
 * nothing is the safer call, and the caller already gates on an empty result set.
 *
 * @param {{ format?: string, duration?: number, trailer?: { id?: string, site?: string } | null } | null | undefined} media
 * @param {{ lastResort?: boolean }} [opts]
 * @returns {{ id: string, site: string } | null}
 */
export function officialUploadFor (media, opts = {}) {
  const id = String(media?.trailer?.id || '').trim()
  const site = String(media?.trailer?.site || '').trim().toLowerCase()
  if (!id || site !== 'youtube') return null
  if (!WEB_FORMATS.has(String(media?.format || '').toUpperCase())) return null
  const minutes = Number(media?.duration)
  if (Number.isFinite(minutes) && minutes > 0) {
    if (minutes > MAX_SHORT_MINUTES) return null
    return { id, site }
  }
  // Unknown duration: only when the caller has already established nothing else exists.
  if (opts.lastResort) return { id, site }
  return null
}
