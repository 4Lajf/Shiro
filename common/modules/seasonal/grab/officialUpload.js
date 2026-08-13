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
 *
 * YouTube is embeddable. The rest of that 192 is not: 117 unique entries name Bilibili,
 * iQIYI, Tencent Video or Youku (AniList also stores those as "iQ", "Bilibili TV",
 * "Youku TV"). Those get a link-out, not a player — Shiru cannot embed them, and the
 * caller already established the torrent search came back empty.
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
 * The only caller asks after the search came back empty — so a TV short that *is*
 * ripped never reaches this.
 */
const WEB_FORMATS = new Set(['ONA', 'SPECIAL', 'MUSIC', 'MOVIE', 'OVA', 'TV_SHORT'])

/**
 * Link-outs without `lastResort` still refuse a long runtime. YouTube does not use
 * this: once the format gate has passed, a 24-minute ONA or a 90-minute film with an
 * official YouTube id is offered as-is. Link-outs skip the cap under `lastResort`
 * anyway — a 24-minute donghua that exists only on Bilibili is the work, and the
 * empty search is the evidence.
 */
const MAX_SHORT_MINUTES = 15

/**
 * AniList site strings (lowercased) that cannot be embedded and are offered as a
 * link-out instead. Netflix / Hulu / WeTV stay out — those are subscription shelves,
 * not the studio publishing the work itself.
 *
 * @type {Record<string, { site: string, label: string }>}
 */
const LINK_OUT_SITES = {
  bilibili: { site: 'bilibili', label: 'Bilibili' },
  'bilibili tv': { site: 'bilibili', label: 'Bilibili' },
  iqiyi: { site: 'iqiyi', label: 'iQIYI' },
  iq: { site: 'iqiyi', label: 'iQIYI' },
  'tencent video': { site: 'tencent', label: 'Tencent Video' },
  tencent: { site: 'tencent', label: 'Tencent Video' },
  youku: { site: 'youku', label: 'Youku' },
  'youku tv': { site: 'youku', label: 'Youku' }
}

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
 * An http(s) URL string, or ''.
 *
 * @param {string | null | undefined} url
 */
function httpUrl (url) {
  const s = String(url || '').trim()
  if (!/^https?:\/\//i.test(s)) return ''
  try {
    const parsed = new URL(s)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return s
  } catch {
    return ''
  }
}

/**
 * Link-out identity from a URL's host, for the case AniList's `site` string drifts.
 * Host match is a fallback, not the primary key — `v.qq.com` only, never bare `qq.com`.
 *
 * @param {string} url
 * @returns {{ site: string, label: string } | null}
 */
function linkOutFromHost (url) {
  let host
  try {
    host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase()
  } catch {
    return null
  }
  if (host === 'bilibili.com' || host.endsWith('.bilibili.com') || host === 'bilibili.tv' || host.endsWith('.bilibili.tv') || host === 'b23.tv') {
    return LINK_OUT_SITES.bilibili
  }
  if (host === 'iqiyi.com' || host.endsWith('.iqiyi.com') || host === 'iq.com' || host.endsWith('.iq.com')) {
    return LINK_OUT_SITES.iqiyi
  }
  if (host === 'v.qq.com') return LINK_OUT_SITES['tencent video']
  if (host === 'youku.com' || host.endsWith('.youku.com') || host === 'youku.tv' || host.endsWith('.youku.tv')) {
    return LINK_OUT_SITES.youku
  }
  return null
}

/**
 * STREAMING rows only — INFO and SOCIAL are the studio homepage and its Twitter.
 *
 * @param {{ externalLinks?: Array<{ site?: string, type?: string, url?: string }> | null }} media
 */
function streamingLinks (media) {
  const links = Array.isArray(media?.externalLinks) ? media.externalLinks : []
  return links.filter((link) => String(link?.type || '').toUpperCase() === 'STREAMING')
}

/**
 * The first embeddable official stream on the media record, or null.
 *
 * Only YouTube, because that is what the caller can actually embed. Chinese-platform
 * STREAMING links go through `linkOutStreamFor`.
 *
 * @param {{ externalLinks?: Array<{ site?: string, type?: string, url?: string }> | null }} media
 */
function embeddableStreamFor (media) {
  for (const link of streamingLinks(media)) {
    if (String(link?.site || '').trim().toLowerCase() !== 'youtube') continue
    const id = youtubeIdFromUrl(link?.url)
    if (id) return { id, site: 'youtube' }
  }
  return null
}

/**
 * The first official stream the player cannot embed, or null.
 *
 * @param {{ externalLinks?: Array<{ site?: string, type?: string, url?: string }> | null }} media
 * @returns {{ site: string, url: string, label: string } | null}
 */
function linkOutStreamFor (media) {
  for (const link of streamingLinks(media)) {
    const url = httpUrl(link?.url)
    if (!url) continue
    const named = LINK_OUT_SITES[String(link?.site || '').trim().toLowerCase()]
    const ident = named || linkOutFromHost(url)
    if (!ident) continue
    return { site: ident.site, url, label: ident.label }
  }
  return null
}

/**
 * @param {{ duration?: number } | null | undefined} media
 * @returns {'short' | 'long' | 'unknown'}
 */
function runtimeClass (media) {
  const minutes = Number(media?.duration)
  if (!Number.isFinite(minutes) || minutes <= 0) return 'unknown'
  return minutes > MAX_SHORT_MINUTES ? 'long' : 'short'
}

/**
 * The official upload for a work that only ever existed as one, or null.
 *
 * YouTube is offered for any web-format entry with an id — runtime is not a filter.
 * The caller already waits until the torrent search came back empty, so a 24-minute
 * TV short or a film that was never ripped still has something to watch.
 *
 * Last resort (`{ lastResort: true }`): when the torrent search already came back empty
 * and AniList left `duration` null, still surface the YouTube id for a web-format
 * entry. Measured on the miss list: Sakkai Eightraid, several promo ONAs, and similar
 * entries carry a real YouTube upload with no runtime filled in. Unknown duration
 * without lastResort stays null so a feature film with a missing runtime is not
 * auto-classified from some other caller.
 *
 * `trailer` is checked first because a value there is unambiguous — one id, one site.
 * YouTube `externalLinks` is the embed fallback under the same format gate. A
 * Chinese-platform page on the same record is only offered when there is no YouTube.
 *
 * Link-outs keep the format gate and, without `lastResort`, the 15-minute cap. With
 * `lastResort` they skip it: of 117 unique zero-row entries on those four platforms,
 * 21 run 16–152 minutes — 24-minute donghua ONAs and a handful of films that were
 * never ripped. An empty search is what makes those the work.
 *
 * @param {{ format?: string, duration?: number, trailer?: { id?: string, site?: string } | null, externalLinks?: Array<{ site?: string, type?: string, url?: string }> | null } | null | undefined} media
 * @param {{ lastResort?: boolean }} [opts]
 * @returns {{ id: string, site: string } | { site: string, url: string, label: string } | null}
 */
export function officialUploadFor (media, opts = {}) {
  if (!WEB_FORMATS.has(String(media?.format || '').toUpperCase())) return null
  const lastResort = !!opts.lastResort
  const runtime = runtimeClass(media)

  const trailerId = String(media?.trailer?.id || '').trim()
  const trailerSite = String(media?.trailer?.site || '').trim().toLowerCase()
  const embed =
    (trailerId && trailerSite === 'youtube' ? { id: trailerId, site: trailerSite } : null) ||
    embeddableStreamFor(media)

  if (embed) {
    if (runtime !== 'unknown') return embed
    if (lastResort) return embed
    return null
  }

  const linkOut = linkOutStreamFor(media)
  if (!linkOut) return null
  if (runtime === 'short') return linkOut
  if (lastResort) return linkOut
  return null
}
