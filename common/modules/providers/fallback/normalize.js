/**
 * Pure transforms that turn third-party anime metadata (Kitsu, Jikan/MyAnimeList, ani.zip)
 * into the AniList `Media` shape the rest of the app is written against.
 *
 * Nothing here touches the network or any store — see `fallback.js` for the client.
 * The goal is not parity with AniList, it's that every field the UI dereferences exists
 * and holds something sane, so an AniList outage degrades the app instead of emptying it.
 *
 * @see {import('../anilist/al.d.ts').Media}
 */

/** Kept local rather than imported from `anilist.js` — this module must stay free of that import cycle. */
const seasons = ['WINTER', 'SPRING', 'SUMMER', 'FALL']

/** Genres AniList actually uses — anything else a source reports becomes a tag instead. */
export const ANILIST_GENRES = Object.freeze([
  'Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Hentai', 'Horror', 'Mahou Shoujo',
  'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports',
  'Supernatural', 'Thriller'
])

/** Lowercased AniList genre -> canonical casing, plus the aliases the other sources use. */
const GENRE_LOOKUP = Object.freeze({
  ...Object.fromEntries(ANILIST_GENRES.map(genre => [genre.toLowerCase(), genre])),
  'sci fi': 'Sci-Fi',
  'science fiction': 'Sci-Fi',
  'slice-of-life': 'Slice of Life',
  'magical girls': 'Mahou Shoujo',
  'mahou shoujo': 'Mahou Shoujo',
  'magic girl': 'Mahou Shoujo',
  'suspense': 'Thriller',
  'erotica': 'Hentai'
})

/** AniList genre -> Kitsu category slug, used to translate a genre filter into a Kitsu query. */
export const KITSU_CATEGORY_SLUGS = Object.freeze({
  Action: 'action',
  Adventure: 'adventure',
  Comedy: 'comedy',
  Drama: 'drama',
  Ecchi: 'ecchi',
  Fantasy: 'fantasy',
  Hentai: 'hentai',
  Horror: 'horror',
  'Mahou Shoujo': 'magical-girl',
  Mecha: 'mecha',
  Music: 'music',
  Mystery: 'mystery',
  Psychological: 'psychological',
  Romance: 'romance',
  'Sci-Fi': 'science-fiction',
  'Slice of Life': 'slice-of-life',
  Sports: 'sports',
  Supernatural: 'supernatural',
  Thriller: 'thriller'
})

const KITSU_FORMAT = Object.freeze({ TV: 'TV', movie: 'MOVIE', OVA: 'OVA', ONA: 'ONA', special: 'SPECIAL', music: 'MUSIC' })
const KITSU_STATUS = Object.freeze({ finished: 'FINISHED', current: 'RELEASING', upcoming: 'NOT_YET_RELEASED', unreleased: 'NOT_YET_RELEASED', tba: 'NOT_YET_RELEASED' })

const JIKAN_FORMAT = Object.freeze({ tv: 'TV', 'tv special': 'SPECIAL', movie: 'MOVIE', ova: 'OVA', ona: 'ONA', special: 'SPECIAL', music: 'MUSIC', cm: 'SPECIAL', pv: 'SPECIAL' })
const JIKAN_STATUS = Object.freeze({ 'finished airing': 'FINISHED', 'currently airing': 'RELEASING', 'not yet aired': 'NOT_YET_RELEASED' })
const JIKAN_SOURCE = Object.freeze({
  original: 'ORIGINAL', manga: 'MANGA', '4-koma manga': 'MANGA', 'web manga': 'MANGA', 'digital manga': 'MANGA',
  novel: 'NOVEL', 'light novel': 'LIGHT_NOVEL', 'web novel': 'WEB_NOVEL', 'visual novel': 'VISUAL_NOVEL',
  game: 'VIDEO_GAME', 'card game': 'OTHER', book: 'OTHER', 'picture book': 'OTHER', radio: 'OTHER', music: 'OTHER', other: 'OTHER', mixed_media: 'OTHER'
})

/** Marks media that did not come from AniList, so callers (and the UI) can tell it apart. */
export const FALLBACK_SOURCE_KEY = 'metaSource'

/**
 * Splits a source's genre labels into AniList genres and leftover tags.
 *
 * @param {string[]} labels
 * @returns {{ genres: string[], tags: { name: string, rank: number, isGeneralSpoiler: boolean, isMediaSpoiler: boolean }[] }}
 */
function splitGenres(labels) {
  const genres = []
  const tags = []
  for (const raw of labels) {
    const label = String(raw || '').trim()
    if (!label) continue
    const genre = GENRE_LOOKUP[label.toLowerCase()]
    if (genre) {
      if (!genres.includes(genre)) genres.push(genre)
    } else if (!tags.some(tag => tag.name === label)) {
      tags.push({ name: label, rank: 50, isGeneralSpoiler: false, isMediaSpoiler: false })
    }
  }
  return { genres, tags }
}

/**
 * @param {string | null | undefined} value ISO date (`2023-09-29` or a full timestamp).
 * @returns {{ year: number, month: number, day: number } | undefined}
 */
function fuzzyDate(value) {
  if (!value) return undefined
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

/**
 * Derives an AniList season from a premiere date.
 *
 * The quarters match how `anilist.js` derives `currentSeason`, with one correction: broadcast
 * seasons start in the last days of the preceding quarter, so a late-September premiere is a
 * FALL show, not a SUMMER one (AniList labels Frieren's 2023-09-29 debut FALL). Sources that
 * state the season outright are trusted over this.
 *
 * @param {{ year: number, month: number, day: number } | undefined} date
 * @returns {{ season?: string, seasonYear?: number }}
 */
function seasonOf(date) {
  if (!date?.month) return {}
  let month = date.month
  let year = date.year
  if (month % 3 === 0 && date.day >= 24) { // last week of a quarter — the next season has begun
    month += 1
    if (month > 12) { month = 1; year += 1 }
  }
  return { season: seasons[Math.floor(((month - 1) / 12) * 4) % 4], seasonYear: year }
}

/** @param {string[]} values @returns {string[]} unique, truthy, trimmed */
function uniqueTitles(values) {
  const seen = new Set()
  const out = []
  for (const raw of values) {
    const value = String(raw || '').trim()
    if (!value || seen.has(value.toLowerCase())) continue
    seen.add(value.toLowerCase())
    out.push(value)
  }
  return out
}

/**
 * Rebuilds AniList's 10-point score histogram from a source's own distribution so
 * `anilistClient.reviews()` has a reviewer count to show.
 *
 * @param {Record<string, number>} buckets score (0-100 scale) -> amount
 * @returns {{ score: number, amount: number }[]}
 */
function scoreDistribution(buckets) {
  const totals = new Map()
  for (const [score, amount] of Object.entries(buckets)) {
    const value = Number(amount)
    if (!Number.isFinite(value) || value <= 0) continue
    const bucket = Math.min(100, Math.max(10, Math.round(Number(score) / 10) * 10))
    totals.set(bucket, (totals.get(bucket) || 0) + value)
  }
  return [...totals.entries()].sort(([a], [b]) => a - b).map(([score, amount]) => ({ score, amount }))
}

/**
 * Drops keys whose value is `undefined`.
 *
 * These media are written to `mediaCache`, which persists a record whenever a deep-equal check
 * says it changed — and `{ a: undefined }` is not deep-equal to `{}`. Pruning keeps a re-fetch of
 * unchanged data from churning IndexedDB, and matches what AniList's own payloads look like.
 * Reading a pruned key still yields `undefined`, so nothing downstream can tell the difference.
 *
 * @template T
 * @param {T} value
 * @returns {T}
 */
function prune(value) {
  if (Array.isArray(value)) return /** @type {any} */ (value.map(prune))
  if (!value || typeof value !== 'object') return value
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = prune(entry)
  }
  return /** @type {any} */ (out)
}

/** Every field the app dereferences, so nothing downstream has to null-check a fallback media. */
function baseMedia(source) {
  return {
    id: undefined,
    idMal: undefined,
    title: { romaji: undefined, english: undefined, native: undefined, userPreferred: undefined },
    description: undefined,
    startDate: undefined,
    endDate: undefined,
    season: undefined,
    seasonYear: undefined,
    type: 'ANIME',
    format: undefined,
    status: undefined,
    episodes: undefined,
    duration: undefined,
    averageScore: undefined,
    genres: [],
    tags: [],
    isFavourite: false,
    coverImage: { extraLarge: undefined, medium: undefined, color: undefined },
    source: undefined,
    countryOfOrigin: 'JP',
    isAdult: false,
    bannerImage: undefined,
    synonyms: [],
    popularity: 0,
    stats: { scoreDistribution: [] },
    nextAiringEpisode: undefined,
    trailer: undefined,
    streamingEpisodes: [],
    airingSchedule: { nodes: [] },
    // No fallback source exposes AniList relation graphs; `mergeMedia` keeps cached edges when it has them.
    relations: { edges: [] },
    studios: { nodes: [] },
    [FALLBACK_SOURCE_KEY]: source
  }
}

/**
 * Kitsu anime resource -> AniList media.
 *
 * Kitsu is the primary fallback because one `include=mappings,categories` request returns the
 * AniList id alongside the metadata, so a whole search page resolves without any extra lookups.
 *
 * @param {{ id: string, attributes: Record<string, any> }} node
 * @param {{ anilistId?: number, malId?: number, categories?: string[] }} [extra]
 * @returns {import('../anilist/al.d.ts').Media | null}
 */
export function fromKitsu(node, extra = {}) {
  const attributes = node?.attributes
  if (!attributes || !extra.anilistId) return null

  const titles = attributes.titles || {}
  const romaji = titles.en_jp || attributes.canonicalTitle
  const english = titles.en || titles.en_us
  const native = titles.ja_jp
  const startDate = fuzzyDate(attributes.startDate)
  const { genres, tags } = splitGenres(extra.categories || [])
  const media = baseMedia('kitsu')

  media.id = extra.anilistId
  media.idMal = extra.malId
  media.title = { romaji, english, native, userPreferred: romaji || english || native }
  media.description = attributes.synopsis || attributes.description
  media.startDate = startDate
  media.endDate = fuzzyDate(attributes.endDate)
  Object.assign(media, seasonOf(startDate))
  media.format = KITSU_FORMAT[attributes.subtype] || (attributes.subtype ? String(attributes.subtype).toUpperCase() : undefined)
  // AniList splits short-form TV out; mirror the <20min rule `helper.js` already uses for MAL.
  if (media.format === 'TV' && attributes.episodeLength && attributes.episodeLength < 20) media.format = 'TV_SHORT'
  media.status = KITSU_STATUS[attributes.status] || 'FINISHED'
  media.episodes = attributes.episodeCount ?? undefined
  media.duration = attributes.episodeLength ?? undefined
  media.averageScore = attributes.averageRating ? Math.round(Number(attributes.averageRating)) : undefined
  media.genres = genres
  media.tags = tags
  media.coverImage = {
    extraLarge: attributes.posterImage?.original || attributes.posterImage?.large,
    medium: attributes.posterImage?.small || attributes.posterImage?.medium || attributes.posterImage?.tiny,
    color: undefined
  }
  media.isAdult = attributes.ageRating === 'R18' || genres.includes('Hentai')
  media.bannerImage = attributes.coverImage?.original || attributes.coverImage?.large
  media.synonyms = uniqueTitles([...(attributes.abbreviatedTitles || []), ...Object.values(titles)]).filter(title => title !== romaji && title !== english && title !== native)
  media.popularity = attributes.userCount || 0
  // Kitsu buckets are half-stars keyed 2-20; x5 puts them back on AniList's 0-100 scale.
  media.stats = { scoreDistribution: scoreDistribution(Object.fromEntries(Object.entries(attributes.ratingFrequencies || {}).map(([key, amount]) => [Number(key) * 5, amount]))) }
  if (attributes.youtubeVideoId) media.trailer = { id: attributes.youtubeVideoId, site: 'youtube' }
  return prune(media)
}

/**
 * Jikan (MyAnimeList) anime resource -> AniList media.
 *
 * @param {Record<string, any>} node a `/anime/{id}` or `/anime?q=` entry
 * @param {{ anilistId?: number }} [extra]
 * @returns {import('../anilist/al.d.ts').Media | null}
 */
export function fromJikan(node, extra = {}) {
  if (!node || !extra.anilistId) return null

  const startDate = fuzzyDate(node.aired?.from)
  const labels = [...(node.genres || []), ...(node.explicit_genres || []), ...(node.themes || []), ...(node.demographics || [])].map(entry => entry?.name)
  const { genres, tags } = splitGenres(labels)
  const media = baseMedia('jikan')

  media.id = extra.anilistId
  media.idMal = node.mal_id
  media.title = { romaji: node.title, english: node.title_english, native: node.title_japanese, userPreferred: node.title || node.title_english }
  media.description = node.synopsis
  media.startDate = startDate
  media.endDate = fuzzyDate(node.aired?.to)
  media.season = node.season ? String(node.season).toUpperCase() : seasonOf(startDate).season
  media.seasonYear = node.year || seasonOf(startDate).seasonYear
  media.format = JIKAN_FORMAT[String(node.type || '').toLowerCase()] || undefined
  // `duration` arrives as prose ("24 min per ep"); AniList wants minutes.
  media.duration = Number(String(node.duration || '').match(/(\d+)\s*min/i)?.[1]) || undefined
  if (media.format === 'TV' && media.duration && media.duration < 20) media.format = 'TV_SHORT'
  media.status = JIKAN_STATUS[String(node.status || '').toLowerCase()] || 'FINISHED'
  media.episodes = node.episodes ?? undefined
  media.averageScore = node.score ? Math.round(node.score * 10) : undefined
  media.genres = genres
  media.tags = tags
  media.coverImage = {
    extraLarge: node.images?.webp?.large_image_url || node.images?.jpg?.large_image_url,
    medium: node.images?.webp?.image_url || node.images?.jpg?.image_url,
    color: undefined
  }
  media.source = JIKAN_SOURCE[String(node.source || '').toLowerCase()]
  media.isAdult = /^rx/i.test(node.rating || '') || genres.includes('Hentai')
  media.synonyms = uniqueTitles([...(node.title_synonyms || []), ...(node.titles || []).map(entry => entry?.title)])
    .filter(title => title !== node.title && title !== node.title_english && title !== node.title_japanese)
  media.popularity = node.members || 0
  media.stats = { scoreDistribution: node.score && node.scored_by ? scoreDistribution({ [Math.round(node.score * 10)]: node.scored_by }) : [] }
  if (node.trailer?.youtube_id) media.trailer = { id: node.trailer.youtube_id, site: 'youtube' }
  if (node.studios?.length) media.studios = { nodes: node.studios.map(studio => ({ name: studio?.name })).filter(studio => studio.name) }
  return prune(media)
}

/**
 * Folds an ani.zip mappings payload into a media: artwork it has that the primary source lacked,
 * plus an airing schedule rebuilt from per-episode air dates.
 *
 * @param {import('../anilist/al.d.ts').Media} media mutated in place
 * @param {Record<string, any> | undefined} mappings ani.zip `/mappings` response
 * @returns {import('../anilist/al.d.ts').Media}
 */
export function applyAniZip(media, mappings) {
  if (!media || !mappings) return media

  const artwork = (type) => mappings.images?.find(image => image?.coverType === type)?.url
  media.bannerImage ||= artwork('Fanart') || artwork('Banner')
  media.coverImage.extraLarge ||= artwork('Poster')
  media.idMal ??= mappings.mappings?.mal_id

  const nodes = []
  const streaming = []
  for (const [key, episode] of Object.entries(mappings.episodes || {})) {
    const number = Number(episode?.episodeNumber ?? key)
    if (!Number.isFinite(number)) continue
    const airingAt = episode?.airDate ? Math.floor(new Date(episode.airDate).getTime() / 1_000) : null
    if (airingAt && Number.isFinite(airingAt)) nodes.push({ episode: number, airingAt })
    // The thumbnail only: an ani.zip title is never shown, nor passed off as AniList's (coordinator ruling, 2026-11-04; owner
    // 11-04 "all pre-computed"). `Episode N - ` with no title keeps the thumbnail lookups (EpisodeList, hover preview) and gives
    // episodeTitle.js nothing to show.  N7-anizip-until-served
    if (episode?.image) streaming.push({ title: `Episode ${number} - `, thumbnail: episode.image })
  }
  if (nodes.length) {
    nodes.sort((a, b) => a.episode - b.episode)
    media.airingSchedule = { nodes }
    const now = Math.floor(Date.now() / 1_000)
    const next = nodes.find(node => node.airingAt > now)
    // Only claim a next episode while the show is actually running — a stale mapping on a
    // finished show would otherwise inflate `getMediaMaxEp`.
    if (next && media.status === 'RELEASING') media.nextAiringEpisode = { episode: next.episode, airingAt: next.airingAt, timeUntilAiring: next.airingAt - now }
  }
  if (streaming.length && !media.streamingEpisodes?.length) media.streamingEpisodes = streaming.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }))
  return media
}

/** @param {any} value @param {string} key @returns {boolean} nothing worth carrying over */
function isEmptyField(value, key) {
  return value == null ||
    (Array.isArray(value) && !value.length) ||
    (key === 'airingSchedule' && !value?.nodes?.length) ||
    (key === 'relations' && !value?.edges?.length) ||
    (key === 'studios' && !value?.nodes?.length) ||
    (key === 'stats' && !value?.scoreDistribution?.length)
}

/**
 * Layers a fallback media together with whatever is already cached.
 *
 * AniList-sourced cache entries are strictly richer, so they win field by field and the fallback
 * only fills their gaps. If the cached entry is itself fallback data, the fresh fetch wins instead.
 * Either way user state (`mediaListEntry`, `isFavourite`) comes from the cache — the fallback
 * sources have no idea what the viewer has watched.
 *
 * @param {import('../anilist/al.d.ts').Media | undefined} cached
 * @param {import('../anilist/al.d.ts').Media | undefined} incoming
 * @returns {import('../anilist/al.d.ts').Media}
 */
export function mergeMedia(cached, incoming) {
  if (!cached) return incoming
  if (!incoming) return cached

  const cachedIsFallback = !!cached[FALLBACK_SOURCE_KEY]
  const [weaker, stronger] = cachedIsFallback ? [cached, incoming] : [incoming, cached]
  const merged = { ...weaker }
  for (const [key, value] of Object.entries(stronger)) {
    if (!isEmptyField(value, key)) merged[key] = value
  }
  merged.coverImage = { ...weaker.coverImage, ...Object.fromEntries(Object.entries(stronger.coverImage || {}).filter(([, value]) => value)) }
  merged.title = { ...weaker.title, ...Object.fromEntries(Object.entries(stronger.title || {}).filter(([, value]) => value)) }
  merged.mediaListEntry = cached.mediaListEntry
  merged.isFavourite = cached.isFavourite ?? incoming.isFavourite
  // Real AniList media carries no marker — keep it that way so it isn't mistaken for fallback data.
  if (!cachedIsFallback) delete merged[FALLBACK_SOURCE_KEY]
  else merged[FALLBACK_SOURCE_KEY] = incoming[FALLBACK_SOURCE_KEY] || cached[FALLBACK_SOURCE_KEY]
  return prune(merged)
}
