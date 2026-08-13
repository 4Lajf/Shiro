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
 *
 * `trailer` is not the only place AniList files that link, and it is not even the usual
 * one. Asked directly about the 405 audit misses that return zero rows from every host —
 * no torrent exists for them anywhere — 192 carry an official `externalLinks` entry of
 * type STREAMING, and 75 of those name YouTube while `trailer` is empty. Same fact, a
 * different field, and reading only one of them wrote off entries whose distribution
 * link was sitting on the media record the whole time.
 */

/**
 * Formats where a very short runtime means "web/promo piece", not "episode of a series".
 *
 * `TV` is deliberately absent: a full-length broadcast series gets ripped, and its
 * `trailer` is a trailer.
 *
 * `TV_SHORT` was excluded on the same reasoning — "still a broadcast series, still
 * ripped" — and the audit falsifies that for the short end of the format. Across the
 * four coverage corpora, 40 TV_SHORT entries running 1–13 minutes carry an official
 * YouTube upload and return **zero rows from every host**: Ohiru no Shocker-san
 * (1 min × 50), Liella no Uta, Kumarba, Looney Tunes Gokko, the Tiniping shorts. They
 * are the same web-native piece an ONA short is; only the AniList format label differs.
 * The runtime gate below still applies, and the only caller asks after the search came
 * back empty — so a TV short that *is* ripped never reaches this.
 */
const WEB_FORMATS = new Set(['ONA', 'SPECIAL', 'MUSIC', 'MOVIE', 'OVA', 'TV_SHORT'])

/**
 * Longest runtime still readable as a web/promo piece rather than a real programme.
 * A MOVIE at or under this is a short film; the entries this exists for run 1–12 min.
 */
const MAX_SHORT_MINUTES = 15

/**
 * The YouTube video id inside an `externalLinks` URL, or ''.
 *
 * Covers the three shapes AniList stores: `watch?v=`, `youtu.be/`, and the `/embed/`
 * form. A channel or playlist URL yields nothing on purpose — "the studio has a channel"
 * is not "this work is at this address".
 *
 * @param {string} url
 */
function youtubeIdFromUrl (url) {
  const s = String(url || '').trim()
  if (!s) return ''
  const m =
    /[?&]v=([A-Za-z0-9_-]{11})(?:[&#]|$)/.exec(s) ||
    /youtu\.be\/([A-Za-z0-9_-]{11})(?:[?&#/]|$)/.exec(s) ||
    /youtube\.com\/(?:embed|v|shorts)\/([A-Za-z0-9_-]{11})(?:[?&#/]|$)/.exec(s)
  return m ? m[1] : ''
}

/**
 * The first embeddable official stream on the media record, or null.
 *
 * Only `type: 'STREAMING'` counts — INFO and SOCIAL links are the studio's homepage and
 * its Twitter, neither of which is the work. Only YouTube, because that is what the
 * caller can actually embed; Bilibili / iQIYI / Tencent / Youku carry 112 more of these
 * entries and need a link-out rather than a player.
 *
 * @param {{ externalLinks?: Array<{ site?: string, type?: string, url?: string }> | null }} media
 */
function embeddableStreamFor (media) {
  const links = Array.isArray(media?.externalLinks) ? media.externalLinks : []
  for (const link of links) {
    if (String(link?.type || '').toUpperCase() !== 'STREAMING') continue
    if (String(link?.site || '').trim().toLowerCase() !== 'youtube') continue
    const id = youtubeIdFromUrl(link?.url)
    if (id) return { id, site: 'youtube' }
  }
  return null
}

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
 * `trailer` is checked first because a value there is unambiguous — one id, one site.
 * `externalLinks` is the fallback and is held to exactly the same format and runtime
 * gates, so a feature film's official channel is no more acceptable from one field than
 * the other.
 *
 * @param {{ format?: string, duration?: number, trailer?: { id?: string, site?: string } | null, externalLinks?: Array<{ site?: string, type?: string, url?: string }> | null } | null | undefined} media
 * @param {{ lastResort?: boolean }} [opts]
 * @returns {{ id: string, site: string } | null}
 */
export function officialUploadFor (media, opts = {}) {
  if (!WEB_FORMATS.has(String(media?.format || '').toUpperCase())) return null
  const trailerId = String(media?.trailer?.id || '').trim()
  const trailerSite = String(media?.trailer?.site || '').trim().toLowerCase()
  const upload =
    (trailerId && trailerSite === 'youtube' ? { id: trailerId, site: trailerSite } : null) ||
    embeddableStreamFor(media)
  if (!upload) return null
  const minutes = Number(media?.duration)
  if (Number.isFinite(minutes) && minutes > 0) {
    if (minutes > MAX_SHORT_MINUTES) return null
    return upload
  }
  // Unknown duration: only when the caller has already established nothing else exists.
  if (opts.lastResort) return upload
  return null
}
