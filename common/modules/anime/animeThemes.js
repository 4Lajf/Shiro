/**
 * AnimeThemes openings and endings (`graphql.animethemes.moe`): GraphQL query, video/entry selection, and parser.
 * Pure module (no Electron or DOM imports): used directly in the renderer when CORS is allowed (dev/web/Android)
 * and through the main process (`common:animeThemes` in `electron/src/main/shiruMain.js`) on `file://` desktop builds.
 */

export const ANIMETHEMES_GRAPHQL_URL = 'https://graphql.animethemes.moe/'
export const ANISONGDB_MAL_URL = 'https://anisongdb.com/api/mal_ids_request'

export const ANIMETHEMES_GRAPHQL_QUERY = `query($site: ResourceSite!, $id: [Int!]) {
  findAnimeByExternalSite(site: $site, id: $id) {
    id
    slug
    animethemes {
      type
      sequence
      slug
      song {
        title { romaji native }
        performances {
          as
          alias
          memberAs
          memberAlias
          artist { name { main native } slug }
          member { name { main native } slug }
        }
      }
      animethemeentries {
        version
        episodes
        notes
        spoiler
        nsfw
        videos {
          nodes {
            basename
            link
            resolution
            nc
            subbed
            lyrics
            source
            overlap
          }
        }
      }
    }
  }
}`

const SOURCE_SCORE = {
  NCBD: 14,
  BD: 12,
  WEB: 8,
  DVD: 4,
  LD: 3,
  TV: 2,
  VHS: 1
}

/**
 * Resolve a playable HTTPS video URL from an AnimeThemes video record.
 * @param {any} video
 * @returns {string | null}
 */
export function videoUrlOf (video) {
  const link = String(video?.link || '').trim()
  if (/^https:\/\//i.test(link)) return link
  const basename = String(video?.basename || '').trim()
  if (basename && /^[A-Za-z0-9._-]+$/.test(basename)) {
    return `https://v.animethemes.moe/${encodeURIComponent(basename)}`
  }
  return null
}

/** @param {any} video */
function videoScore (video) {
  let score = 0
  if (video?.nc === true) score += 40
  if (!video?.subbed) score += 10
  if (!video?.lyrics) score += 5
  const overlap = String(video?.overlap || '').toLowerCase()
  if (!overlap || overlap === 'none' || overlap === '0') score += 10
  const source = String(video?.source || '').toUpperCase()
  score += SOURCE_SCORE[source] || 0
  const res = Number(video?.resolution) || 0
  if (res === 1080) score += 20
  else if (res > 1080) score += 16
  else if (res >= 720) score += 14
  else if (res >= 480) score += 6
  return score
}

/**
 * Pick the highest-quality embeddable video from a theme entry's `videos` array or GraphQL connection (`{ nodes }`).
 * @param {any} videos
 */
export function pickBestVideo (videos) {
  const list = Array.isArray(videos) ? videos : Array.isArray(videos?.nodes) ? videos.nodes : []
  let best = null
  let bestScore = -Infinity
  for (const video of list) {
    const url = videoUrlOf(video)
    if (!url) continue
    const score = videoScore(video)
    if (score > bestScore) {
      bestScore = score
      best = {
        url,
        score,
        resolution: Number(video?.resolution) || null,
        nc: Boolean(video?.nc),
        source: String(video?.source || '').trim() || null,
        basename: String(video?.basename || '').trim() || null
      }
    }
  }
  return best
}

/**
 * Pick the primary playable entry for a theme (prefers non-spoiler, non-NSFW, earliest version, best video).
 * @param {any[] | undefined} entries
 */
export function pickBestEntry (entries) {
  const candidates = []
  for (const entry of Array.isArray(entries) ? entries : []) {
    const video = pickBestVideo(entry?.videos)
    if (!video) continue
    candidates.push({ entry, video })
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => {
    if (Boolean(a.entry?.spoiler) !== Boolean(b.entry?.spoiler)) return a.entry?.spoiler ? 1 : -1
    if (Boolean(a.entry?.nsfw) !== Boolean(b.entry?.nsfw)) return a.entry?.nsfw ? 1 : -1
    const vA = Number(a.entry?.version) || 1
    const vB = Number(b.entry?.version) || 1
    if (vA !== vB) return vA - vB
    return b.video.score - a.video.score
  })
  return candidates[0]
}

/**
 * Interleave openings and endings by cour (OP 1, ED 1, OP 2, ED 2, ...) so folding to the first 2 rows
 * surfaces both the first opening and the first ending whenever both exist.
 * @template T
 * @param {T[]} ops
 * @param {T[]} eds
 * @returns {T[]}
 */
export function interleaveThemes (ops, eds) {
  const out = []
  const max = Math.max(ops.length, eds.length)
  for (let i = 0; i < max; i++) {
    if (i < ops.length) out.push(ops[i])
    if (i < eds.length) out.push(eds[i])
  }
  return out
}

/** @param {any} song */
function songTitleOf (song) {
  const title = song?.title
  if (typeof title === 'string') return title.trim()
  if (title && typeof title === 'object') {
    return String(title.romaji || title.native || '').trim()
  }
  return ''
}

/** @param {any} song */
function songArtistsOf (song) {
  const names = []
  if (Array.isArray(song?.performances)) {
    for (const perf of song.performances) {
      const artistName = perf?.artist?.name
      const resolvedArtist = typeof artistName === 'string'
        ? artistName
        : (artistName?.main || artistName?.native || '')
      const memberName = perf?.member?.name
      const resolvedMember = typeof memberName === 'string'
        ? memberName
        : (memberName?.main || memberName?.native || '')
      const label = String(
        perf?.as || perf?.alias || resolvedArtist ||
        perf?.memberAs || perf?.memberAlias || resolvedMember || ''
      ).trim()
      if (label) names.push(label)
    }
  }
  if (Array.isArray(song?.artists)) {
    for (const artist of song.artists) {
      const artistName = artist?.name
      const resolved = typeof artistName === 'string'
        ? artistName
        : (artistName?.main || artistName?.native || '')
      const label = String(artist?.as || resolved || '').trim()
      if (label) names.push(label)
    }
  }
  return [...new Set(names)]
}

/**
 * Parse an AnimeThemes GraphQL (`findAnimeByExternalSite` / `anime`) or REST (`/anime`) response payload
 * into embeddable OP/ED theme objects.
 * @param {any} payload
 * @returns {Array<{
 *   type: 'OP' | 'ED',
 *   sequence: number,
 *   tag: string,
 *   slug: string,
 *   shortLabel: string,
 *   fullLabel: string,
 *   songTitle: string,
 *   artists: string[],
 *   artistText: string,
 *   episodes: string,
 *   videoUrl: string,
 *   resolution: number | null,
 *   nc: boolean,
 *   spoiler: boolean,
 *   nsfw: boolean,
 *   pageUrl: string | null
 * }>}
 */
export function parseAnimeThemes (payload) {
  const list = Array.isArray(payload?.data?.findAnimeByExternalSite) ? payload.data.findAnimeByExternalSite
    : payload?.data?.anime && typeof payload.data.anime === 'object' ? [payload.data.anime]
      : Array.isArray(payload?.anime) ? payload.anime
        : Array.isArray(payload?.data) ? payload.data
          : payload?.anime && typeof payload.anime === 'object' ? [payload.anime] : []
  const anime = list[0]
  if (!anime || !Array.isArray(anime.animethemes)) return []

  const animeSlug = String(anime.slug || '').trim()
  const rawOps = []
  const rawEds = []

  for (const theme of anime.animethemes) {
    const type = String(theme?.type || '').toUpperCase()
    if (type !== 'OP' && type !== 'ED') continue
    const picked = pickBestEntry(theme?.animethemeentries)
    if (!picked) continue
    const sequence = Number(theme?.sequence) || 1
    const slug = String(theme?.slug || `${type}${sequence}`).trim()
    const songTitle = songTitleOf(theme?.song)
    const artists = songArtistsOf(theme?.song)
    const artistText = artists.join(', ')
    const episodes = String(picked.entry?.episodes || '').trim()
    const notes = String(picked.entry?.notes || '').trim()
    const tag = `${type} ${sequence}`
    const fullLabel = [
      tag,
      songTitle || null,
      artistText ? `by ${artistText}` : null
    ].filter(Boolean).join(' · ')
    const pageUrl = animeSlug && slug ? `https://animethemes.moe/anime/${encodeURIComponent(animeSlug)}/${encodeURIComponent(slug)}` : null

    const record = {
      type,
      sequence,
      tag,
      slug,
      shortLabel: tag,
      fullLabel,
      songTitle,
      artists,
      artistText,
      episodes,
      notes,
      videoUrl: picked.video.url,
      resolution: picked.video.resolution,
      nc: picked.video.nc,
      spoiler: Boolean(picked.entry?.spoiler),
      nsfw: Boolean(picked.entry?.nsfw),
      pageUrl
    }
    if (type === 'OP') rawOps.push(record)
    else rawEds.push(record)
  }

  rawOps.sort((a, b) => a.sequence - b.sequence)
  rawEds.sort((a, b) => a.sequence - b.sequence)

  const seen = new Set()
  return interleaveThemes(rawOps, rawEds).filter((item) => {
    if (seen.has(item.videoUrl)) return false
    seen.add(item.videoUrl)
    return true
  })
}

/** @param {string | undefined} text */
function normalizeSongKey (text) {
  return String(text || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** Parse AnisongDB `songType` ("Opening 1", "Ending 4", "Opening") into `{ type, sequence }`. @param {string | undefined} raw */
function parseAnisongType (raw) {
  const m = /^\s*(Opening|Ending)(?:\s+(\d+))?/i.exec(String(raw || ''))
  if (!m) return null
  return {
    type: m[1].toLowerCase() === 'opening' ? 'OP' : 'ED',
    sequence: m[2] ? Number(m[2]) : 1
  }
}

/**
 * Fill missing `artistText` / `artists` on AnimeThemes records using AnisongDB song rows for the same MAL id.
 * Never overwrites artists that AnimeThemes already supplied.
 * @template {Record<string, any>} T
 * @param {T[]} themes
 * @param {any[]} anisongRows
 * @returns {T[]}
 */
export function enrichThemesWithAnisongDb (themes, anisongRows) {
  if (!Array.isArray(themes) || !themes.length || !Array.isArray(anisongRows) || !anisongRows.length) return themes
  if (!themes.some((t) => !t?.artistText)) return themes

  const parsed = []
  for (const row of anisongRows) {
    const artist = String(row?.songArtist || '').trim()
    if (!artist) continue
    const kind = parseAnisongType(row?.songType)
    if (!kind) continue
    parsed.push({
      type: kind.type,
      sequence: kind.sequence,
      titleKey: normalizeSongKey(row?.songName),
      artist,
      isDub: Boolean(row?.isDub)
    })
  }
  if (!parsed.length) return themes

  const pickBest = (candidates) => candidates.find((c) => !c.isDub) || candidates[0] || null

  return themes.map((theme) => {
    if (theme?.artistText) return theme
    const tKey = normalizeSongKey(theme.songTitle)
    const sameType = parsed.filter((c) => c.type === theme.type)
    const sameSlot = sameType.filter((c) => c.sequence === theme.sequence)

    let match = null
    if (tKey) {
      match = pickBest(sameSlot.filter((c) => c.titleKey && (c.titleKey === tKey || c.titleKey.includes(tKey) || tKey.includes(c.titleKey))))
        || pickBest(sameType.filter((c) => c.titleKey && c.titleKey === tKey))
    }
    if (!match && sameSlot.length) {
      match = pickBest(sameSlot)
    }
    if (!match) return theme

    const artistText = match.artist
    const fullLabel = [
      theme.tag,
      theme.songTitle || null,
      artistText ? `by ${artistText}` : null
    ].filter(Boolean).join(' · ')
    return {
      ...theme,
      artists: [artistText],
      artistText,
      fullLabel
    }
  })
}

let anisongBlockedUntil = 0

/**
 * Best-effort AnisongDB lookup by MAL id for OP/ED artist fallback. Returns `[]` on any network/rate-limit failure.
 * @param {number} idMal
 * @param {{ fetchImpl?: typeof fetch, extraHeaders?: Record<string, string> }} [opts]
 */
export async function fetchAnisongDbSongs (idMal, { fetchImpl = globalThis.fetch, extraHeaders = {} } = {}) {
  const mal = Number(idMal)
  if (!Number.isSafeInteger(mal) || mal <= 0 || typeof fetchImpl !== 'function') return []
  const useShared = fetchImpl === globalThis.fetch
  if (useShared && Date.now() < anisongBlockedUntil) return []
  try {
    const res = await fetchImpl(ANISONGDB_MAL_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...extraHeaders
      },
      body: JSON.stringify({
        mal_ids: [mal],
        and_logic: false,
        ignore_duplicate: false,
        opening_filter: true,
        ending_filter: true,
        insert_filter: false
      }),
      signal: AbortSignal.timeout(6_000)
    })
    if (res.status === 429 || res.status === 503) {
      if (useShared) anisongBlockedUntil = Date.now() + 10 * 60 * 1000
      return []
    }
    if (!res.ok) return []
    const json = await res.json()
    return Array.isArray(json) ? json : []
  } catch {
    if (useShared) anisongBlockedUntil = Date.now() + 5 * 60 * 1000
    return []
  }
}

const DIRECT_THEMES_TTL_MS = 6 * 60 * 60 * 1000
const DIRECT_THEMES_MAX = 100
/** @type {Map<string, { at: number, themes: any[] }>} */
const directThemesCache = new Map()
/** @type {Map<string, Promise<any[]>>} */
const directThemesInFlight = new Map()
let directThemesBlockedUntil = 0

/**
 * Query AnimeThemes GraphQL directly for an AniList id (falling back to MAL id).
 * Uses a bounded in-memory cache, in-flight coalescing, and 429/503 backoff when using default fetch.
 * @param {number} idAnilist
 * @param {number} [idMal]
 * @param {{ fetchImpl?: typeof fetch, extraHeaders?: Record<string, string>, nullOnFailure?: boolean }} [opts]
 */
export async function fetchAnimeThemesGraphQL (idAnilist, idMal = 0, { fetchImpl = globalThis.fetch, extraHeaders = {}, nullOnFailure = false } = {}) {
  if (typeof fetchImpl !== 'function') return nullOnFailure ? null : []
  const ani = Number(idAnilist)
  const mal = Number(idMal)
  const validAni = Number.isSafeInteger(ani) && ani > 0 ? ani : 0
  const validMal = Number.isSafeInteger(mal) && mal > 0 ? mal : 0
  if (!validAni && !validMal) return []

  const useShared = fetchImpl === globalThis.fetch
  const key = `${validAni}:${validMal}`
  const unwrap = (res) => (res === null && !nullOnFailure ? [] : res)
  if (useShared) {
    const hit = directThemesCache.get(key)
    if (hit && Date.now() - hit.at < DIRECT_THEMES_TTL_MS) return hit.themes
    if (Date.now() < directThemesBlockedUntil) return nullOnFailure ? null : []
    if (directThemesInFlight.has(key)) return unwrap(await directThemesInFlight.get(key))
  }

  const attempts = []
  if (validAni) attempts.push(['ANILIST', validAni])
  if (validMal) attempts.push(['MAL', validMal])

  const job = (async () => {
    let hadFailure = false
    for (const [site, id] of attempts) {
      if (useShared && Date.now() < directThemesBlockedUntil) { hadFailure = true; break }
      try {
        const res = await fetchImpl(ANIMETHEMES_GRAPHQL_URL, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            ...extraHeaders
          },
          body: JSON.stringify({ query: ANIMETHEMES_GRAPHQL_QUERY, variables: { site, id: [id] } }),
          signal: AbortSignal.timeout(10_000)
        })
        if (res.status === 429 || res.status === 503) {
          hadFailure = true
          if (useShared) {
            const after = Number(res.headers?.get?.('retry-after'))
            const fallbackSeconds = res.status === 429 ? 3600 : 300
            directThemesBlockedUntil = Date.now() + (Number.isFinite(after) && after > 0 ? Math.min(after, 24 * 3600) : fallbackSeconds) * 1000
          }
          break
        }
        if (!res.ok) { hadFailure = true; continue }
        const json = await res.json()
        if ((Array.isArray(json?.errors) && json.errors.length) || !json?.data) { hadFailure = true; continue }
        let themes = parseAnimeThemes(json)
        if (themes.length) {
          if (validMal && themes.some((t) => !t.artistText)) {
            const anisongRows = await fetchAnisongDbSongs(validMal, { fetchImpl, extraHeaders })
            themes = enrichThemesWithAnisongDb(themes, anisongRows)
          }
          if (useShared) {
            directThemesCache.delete(key)
            directThemesCache.set(key, { at: Date.now(), themes })
            if (directThemesCache.size > DIRECT_THEMES_MAX) directThemesCache.delete(directThemesCache.keys().next().value)
          }
          return themes
        }
      } catch {
        hadFailure = true
        // Pause direct retries for 5 min after a network/CORS/timeout failure so reactive views cannot spin.
        if (useShared) directThemesBlockedUntil = Math.max(directThemesBlockedUntil, Date.now() + 5 * 60 * 1000)
        break
      }
    }
    const answeredCleanly = !hadFailure && (!useShared || Date.now() >= directThemesBlockedUntil)
    if (useShared && answeredCleanly) {
      directThemesCache.delete(key)
      directThemesCache.set(key, { at: Date.now(), themes: [] })
      if (directThemesCache.size > DIRECT_THEMES_MAX) directThemesCache.delete(directThemesCache.keys().next().value)
    }
    return answeredCleanly ? [] : null
  })()

  if (useShared) {
    directThemesInFlight.set(key, job)
    job.finally(() => { if (directThemesInFlight.get(key) === job) directThemesInFlight.delete(key) }).catch(() => {})
  }
  return unwrap(await job)
}
