/**
 * Pure helpers for assembling Home's featured hero banner list:
 * - `selectBannerCandidates` builds a balanced, varied seasonal pool (blending trending,
 *   popularity, score, and real banner artwork so episode-spike low-rated bannerless shows
 *   do not crowd the hero while keeping enough variety that the same few shows never dominate).
 * - `buildBannerMediaList` places the user's leading Continue Watching (or active cross-device
 *   handoff) show in slot 0 and rotates naturally alongside the featured seasonal shows.
 */

const MIN_BANNER_SCORE = 70
const MIN_TRAILER_ONLY_SCORE = 72
const STRONG_TRAILER_POPULARITY = 25_000
const MIN_WILDCARD_BANNER_SCORE = 65
const MIN_WILDCARD_TRAILER_SCORE = 70
const MIN_WILDCARD_SLEEPER_SCORE = 78
const WILDCARD_TRAILER_POPULARITY = 10_000

/**
 * Whether a media object has enough artwork to render cleanly in FullBanner.
 * @param {any} media
 */
export function hasHeroArtwork (media) {
  if (!media || !Number.isSafeInteger(Number(media.id)) || Number(media.id) <= 0) return false
  return Boolean(
    media.bannerImage ||
    media.trailer?.id ||
    media.coverImage?.extraLarge ||
    media.coverImage?.large
  )
}

/**
 * Select and shuffle featured hero candidates from AniList's seasonal `TRENDING_DESC` page.
 *
 * Keeps YouTube trailer thumbnails eligible as a fallback (both for strong seasonal shows
 * without an AniList banner and for small/early seasons), prefers shows with real banner
 * artwork and a solid score across a wide (~18-show) blended pool, and reserves 1 wildcard
 * slot for deeper seasonal picks (good hidden gems / mid-card bannered shows) so the hero
 * stays diverse instead of showing the same handful of titles all season.
 *
 * @param {any[]} mediaList
 * @param {{
 *   allowCoverFallback?: boolean,
 *   poolSize?: number,
 *   minPool?: number,
 *   count?: number,
 *   wildcards?: number,
 *   random?: () => number
 * }} [opts]
 * @returns {any[]}
 */
export function selectBannerCandidates (
  mediaList,
  { allowCoverFallback = false, poolSize = 18, minPool = 8, count = 6, wildcards = 1, random = Math.random } = {}
) {
  const input = Array.isArray(mediaList) ? mediaList : []
  const eligible = input.filter((m) => m && m.id && (
    m.bannerImage ||
    m.trailer?.id ||
    (allowCoverFallback && m.coverImage?.extraLarge)
  ))
  if (!eligible.length) return []

  let maxPop = 0
  for (const m of eligible) {
    const p = Math.max(0, Number(m.popularity) || 0)
    if (p > maxPop) maxPop = p
  }
  const maxLogPop = maxPop > 0 ? Math.log10(maxPop + 10) : 0
  const strongPopFloor = maxPop > 0 ? Math.min(STRONG_TRAILER_POPULARITY, maxPop * 0.35) : 0
  const wildcardPopFloor = maxPop > 0 ? Math.min(WILDCARD_TRAILER_POPULARITY, maxPop * 0.15) : 0

  /** @type {Array<{ media: any, rank: number }>} */
  const primary = []
  /** @type {Array<{ media: any, rank: number }>} */
  const wildcardExtra = []
  /** @type {Array<{ media: any, rank: number }>} */
  const fallbackBanner = []
  /** @type {Array<{ media: any, rank: number }>} */
  const fallbackOther = []

  for (let idx = 0; idx < eligible.length; idx++) {
    const media = eligible[idx]
    const hasBanner = Boolean(media.bannerImage)
    const hasTrailer = Boolean(media.trailer?.id)
    const rawScore = Number(media.averageScore)
    const score = Number.isFinite(rawScore) && rawScore > 0 ? rawScore : null
    const pop = Math.max(0, Number(media.popularity) || 0)

    const trendNorm = eligible.length > 1 ? 1 - idx / (eligible.length - 1) : 1
    const popNorm = maxLogPop > 0 ? Math.log10(pop + 10) / maxLogPop : 0.5
    const scoreNorm = score !== null ? Math.max(0, Math.min(1, (score - 60) / 30)) : 0.5
    const rank = 0.40 * trendNorm + 0.35 * popNorm + 0.25 * scoreNorm + (hasBanner ? 0.18 : 0)

    const entry = { media, rank }
    const passesBannerTier = hasBanner && (score === null || score >= MIN_BANNER_SCORE)
    const passesTrailerTier = !hasBanner && hasTrailer && (score === null || score >= MIN_TRAILER_ONLY_SCORE) && pop >= strongPopFloor
    const passesWildcardBanner = hasBanner && (score === null || score >= MIN_WILDCARD_BANNER_SCORE)
    const passesWildcardTrailer = !hasBanner && hasTrailer && score !== null && (
      (score >= MIN_WILDCARD_TRAILER_SCORE && pop >= wildcardPopFloor) ||
      score >= MIN_WILDCARD_SLEEPER_SCORE
    )
    if (passesBannerTier || passesTrailerTier) {
      primary.push(entry)
    } else if (passesWildcardBanner || passesWildcardTrailer) {
      wildcardExtra.push(entry)
      if (hasBanner) fallbackBanner.push(entry)
      else fallbackOther.push(entry)
    } else if (hasBanner) {
      fallbackBanner.push(entry)
    } else {
      fallbackOther.push(entry)
    }
  }

  const byRankDesc = (a, b) => b.rank - a.rank
  primary.sort(byRankDesc)

  const cap = Math.max(1, Number(poolSize) || 18)
  const floor = Math.min(cap, Math.max(1, Number(minPool) || 8))
  const pool = primary.slice(0, cap).map((e) => e.media)
  const poolIds = new Set(pool.map((m) => Number(m.id)))

  const topUp = (list) => {
    if (pool.length >= floor || !list.length) return
    list.sort(byRankDesc)
    for (const e of list) {
      if (pool.length >= floor) break
      const id = Number(e.media.id)
      if (poolIds.has(id)) continue
      poolIds.add(id)
      pool.push(e.media)
    }
  }
  topUp(fallbackBanner)
  topUp(fallbackOther)

  const shuffleInPlace = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1))
      ;[arr[i], arr[j]] = [arr[j], arr[i]]
    }
    return arr
  }

  shuffleInPlace(pool)

  const limit = Math.max(1, Number(count) || 6)
  const wantWildcards = limit > 1 ? Math.max(0, Math.min(Number(wildcards) || 0, limit - 1)) : 0
  const wildcardPool = wantWildcards > 0
    ? [...primary.slice(cap), ...wildcardExtra]
        .map((e) => e.media)
        .filter((m) => !poolIds.has(Number(m.id)))
    : []

  if (!wantWildcards || !wildcardPool.length) {
    return pool.slice(0, limit)
  }

  shuffleInPlace(wildcardPool)
  const pickedWildcards = wildcardPool.slice(0, wantWildcards)
  const out = pool.slice(0, Math.max(0, limit - pickedWildcards.length))
  for (const wc of pickedWildcards) {
    // Place within the first 4 slots so the wildcard actually lands in the 5-slot hero alongside `leadMedia`.
    const visibleSpan = Math.min(4, out.length + 1)
    const insertAt = Math.floor(random() * visibleSpan)
    out.splice(insertAt, 0, wc)
  }
  return out.slice(0, limit)
}

/**
 * Place `leadMedia` at index 0 (when valid and carrying artwork) and fill the remaining
 * slots up to `maxItems` with deduplicated `trendingList` entries.
 *
 * @param {any[]} trendingList
 * @param {any | null | undefined} leadMedia
 * @param {{ maxItems?: number }} [opts]
 * @returns {any[]}
 */
export function buildBannerMediaList (trendingList, leadMedia = null, { maxItems = 5 } = {}) {
  const base = Array.isArray(trendingList) ? trendingList.filter((m) => m && m.id) : []
  const cap = Math.max(1, Number(maxItems) || 5)
  if (!hasHeroArtwork(leadMedia)) return base.slice(0, cap)
  const leadId = Number(leadMedia.id)
  const rest = base.filter((m) => Number(m.id) !== leadId)
  return [leadMedia, ...rest].slice(0, cap)
}
