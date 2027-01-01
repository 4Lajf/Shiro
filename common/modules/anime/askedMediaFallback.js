/**
 * Fallback binding when a user launches playback for a known AniList show (`askedMedia` + `askedEpisode`,
 * e.g. from Release Chooser, Play button, Library, or Remote) and AnimeResolver could not match the filename
 * (for example spacing differences like "Daiseijo" vs "Dai Seijo", or bare filenames like "01.mkv").
 */

/**
 * Lowercase, strip punctuation & whitespace so spacing/hyphen differences ("Dai Seijo" vs "Daiseijo") compare equal.
 * @param {string} value
 * @returns {string}
 */
export function normalizeTitleCompact (value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/g, '')
}

/**
 * Collect all known non-empty titles & synonyms from an AniList media object.
 * @param {any} media
 * @returns {string[]}
 */
export function collectMediaTitles (media) {
  if (!media) return []
  const raw = [
    media.title?.userPreferred,
    media.title?.romaji,
    media.title?.english,
    media.title?.native,
    ...(Array.isArray(media.synonyms) ? media.synonyms : [])
  ]
  return raw.filter((t) => typeof t === 'string' && t.trim().length > 0)
}

/**
 * Strict space/punctuation-collapsed equality (`normCandidate === normTitle`).
 * Safe for global resolver cache shortcuts and `isVerified` because it never matches a base title
 * against a sequel/OVA/spinoff via substring `.includes()`.
 * @param {string} candidate
 * @param {any} media
 * @returns {boolean}
 */
export function titleMatchesMediaCompactExact (candidate, media) {
  const normCandidate = normalizeTitleCompact(candidate)
  if (normCandidate.length < 6) return false
  for (const title of collectMediaTitles(media)) {
    const normTitle = normalizeTitleCompact(title)
    if (normTitle.length < 6) continue
    if (normCandidate === normTitle) return true
  }
  return false
}

/**
 * Check if a parsed title or filename matches an AniList media object when spaces & punctuation are ignored.
 * @param {string} candidate
 * @param {any} media
 * @returns {boolean}
 */
export function titleMatchesMediaCompact (candidate, media) {
  const normCandidate = normalizeTitleCompact(candidate)
  if (normCandidate.length < 6) return false
  for (const title of collectMediaTitles(media)) {
    const normTitle = normalizeTitleCompact(title)
    if (normTitle.length < 6) continue
    if (normCandidate === normTitle) return true
    if (normCandidate.length >= 10 && normTitle.length >= 10) {
      if (normCandidate.includes(normTitle) || normTitle.includes(normCandidate)) return true
    }
  }
  return false
}

const EXTRA_ANIME_TYPES = new Set([
  'OVA', 'ONA', 'SP', 'SPECIAL', 'SPECIALS',
  'NCOP', 'NCED', 'OP', 'ED', 'OPENING', 'ENDING',
  'PV', 'CM', 'PREVIEW', 'TRAILER', 'MOVIE',
  'BD MENU', 'MENU', 'CREDITLESS', 'TEXTLESS', 'BONUS', 'EXTRA', 'EXTRAS'
])
const EXTRA_FILENAME_RE = /(?:^|[\s._\-\[\(])(NCOP\d*|NCED\d*|BD[\s._-]?MENU|CREDITLESS[\s._-]?(?:OP|ED)|PV\d*|TRAILER)(?:$|[\s._\-\]\)])/i

function isMismatchedExtraType (file, askedMedia) {
  const askedFmt = String(askedMedia?.format || '').toUpperCase()
  const raw = file?.media?.parseObject?.anime_type
  if (raw) {
    const types = (Array.isArray(raw) ? raw : [raw]).map((t) => String(t || '').trim().toUpperCase()).filter(Boolean)
    for (const t of types) {
      if (!EXTRA_ANIME_TYPES.has(t)) continue
      if (t === 'OVA' && askedFmt === 'OVA') continue
      if (t === 'ONA' && askedFmt === 'ONA') continue
      if ((t === 'SP' || t === 'SPECIAL' || t === 'SPECIALS') && askedFmt === 'SPECIAL') continue
      if (t === 'MOVIE' && askedFmt === 'MOVIE') continue
      return true
    }
  }
  const fname = String(file?.name || file?.media?.parseObject?.file_name || '')
  if (fname && EXTRA_FILENAME_RE.test(fname)) return true
  return false
}

function getRelationIds (media) {
  const ids = new Set()
  const edges = media?.relations?.edges
  if (Array.isArray(edges)) {
    for (const edge of edges) {
      const id = Number(edge?.node?.id)
      if (Number.isSafeInteger(id) && id > 0) ids.add(id)
    }
  }
  const nodes = media?.relations?.nodes
  if (Array.isArray(nodes)) {
    for (const node of nodes) {
      const id = Number(node?.id)
      if (Number.isSafeInteger(id) && id > 0) ids.add(id)
    }
  }
  return ids
}

/**
 * Inside a multi-season complete pack, preserve files that AnimeResolver explicitly matched
 * to a sequel/prequel/related entry in `askedMedia.relations` (e.g. S2 files inside an S1+S2 batch).
 * @param {any} file
 * @param {any} askedMedia
 * @returns {boolean}
 */
function isRelatedSeasonMatch (file, askedMedia) {
  const resolved = file?.media?.media
  if (!resolved?.id || !askedMedia?.id || resolved.id === askedMedia.id) return false
  if (file?.media?.failed) return false
  if (getRelationIds(askedMedia).has(Number(resolved.id))) return true
  if (getRelationIds(resolved).has(Number(askedMedia.id))) return true
  return false
}

/** The season a file's own name states, or null. */
function statedSeason (file) {
  const raw = file?.media?.parseObject?.anime_season
  const season = Array.isArray(raw) ? NaN : Number(raw)
  return season > 0 ? season : null
}

/** The season the picked show is: by its titles, else the first when it has no prequel, else what the names of its own files state. */
function askedSeasonOf (videoFiles, askedMedia) {
  const only = (seasons) => { const found = new Set(seasons); return found.size === 1 ? [...found][0] : null }
  const byTitle = only(collectMediaTitles(askedMedia).map((title) => title.match(/\b(\d{1,2})(?:st|nd|rd|th) season\b|\bseason (\d{1,2})\b|\bS(\d{1,2})\b/i)).filter(Boolean).map((m) => Number(m[1] || m[2] || m[3])))
  if (byTitle) return byTitle
  const edges = askedMedia?.relations?.edges
  if (Array.isArray(edges) && edges.length && !edges.some((edge) => edge?.relationType === 'PREQUEL')) return 1
  return only(videoFiles.filter((file) => file?.media?.media?.id === askedMedia.id && !file.media.failed).map(statedSeason).filter(Boolean))
}

/** The ids of the shows linked to the picked one, also over the other shows in the pack (AniList links season 1 to 2 and 2 to 3, not 1 to 3). */
function franchiseIds (videoFiles, askedMedia) {
  const ids = new Set([Number(askedMedia.id), ...getRelationIds(askedMedia)])
  const left = new Map(videoFiles.filter((file) => file?.media?.media?.id && !file.media.failed).map((file) => [Number(file.media.media.id), getRelationIds(file.media.media)]))
  for (let size = -1; size !== ids.size;) {
    size = ids.size
    for (const [id, relations] of left) {
      if (!ids.has(id) && ![...relations].some((other) => ids.has(other))) continue
      left.delete(id)
      for (const other of [id, ...relations]) ids.add(other)
    }
  }
  return ids
}

/**
 * Parse a usable episode number from `file.media` / `parseObject`,
 * falling back to `askedEpisode?.episode` for single-file releases.
 * When rebinding a file that was wrongly matched to a different show, prefer the raw parsed
 * `episode_number` from the filename over any offset-mapped `file.media.episode`.
 * @param {any} file
 * @param {{ episode?: number } | null | undefined} askedEpisode
 * @param {boolean} isSingleFile
 * @param {boolean} wasWrongShow
 */
function resolveFallbackEpisode (file, askedEpisode, isSingleFile, wasWrongShow) {
  const parsedRaw = file?.media?.parseObject?.episode_number
  let parsedEp = null
  if (Array.isArray(parsedRaw) && parsedRaw.length >= 2) {
    const first = Number(parsedRaw[0])
    const last = Number(parsedRaw[1])
    if (Number.isFinite(first) && Number.isFinite(last)) parsedEp = `${first} ~ ${last}`
  } else if (parsedRaw != null && parsedRaw !== '' && Number.isFinite(Number(parsedRaw)) && Number(parsedRaw) >= 0) {
    parsedEp = Number(parsedRaw)
  }

  const existingRaw = file?.media?.episode
  const existingEp = existingRaw != null && existingRaw !== '' && Number.isFinite(Number(existingRaw)) && Number(existingRaw) >= 0
    ? Number(existingRaw)
    : null

  if (wasWrongShow) {
    if (parsedEp != null) return parsedEp
    if (isSingleFile && askedEpisode?.episode != null && Number.isFinite(Number(askedEpisode.episode))) {
      return Number(askedEpisode.episode)
    }
    if (existingEp != null) return existingEp
    return null
  }

  if (existingEp != null) return existingEp
  if (parsedEp != null) return parsedEp
  if (isSingleFile && askedEpisode?.episode != null && Number.isFinite(Number(askedEpisode.episode))) {
    return Number(askedEpisode.episode)
  }
  return null
}

/**
 * Bind video files to `askedMedia` when the user explicitly chose this release for `askedMedia`.
 * Owner rule: the picked media decides the watched show, not the filename (filename is used for
 * episode extraction, while ad-hoc local files / pasted magnets with `askedMedia == null` keep
 * filename-based AnimeResolver matching unchanged).
 *
 * - Single-file release: always binds to `askedMedia`, skipping only manual File Editor overrides.
 * - Multi-file batch: skips manual overrides and non-episode extras (NCOP/NCED/OP/ED/PV/Trailer/etc.),
 *   preserves explicit related-season matches inside multi-season packs (also a file whose own name states
 *   another season and that matched another show of the same franchise), and binds all other playable
 *   episode files to `askedMedia` regardless of truncated or alias filenames.
 *
 * @param {any[]} videoFiles
 * @param {any} askedMedia
 * @param {{ episode?: number } | null | undefined} askedEpisode
 * @param {{ getTitle?: (media: any) => string, onPersist?: (file: any) => void, isLocked?: (file: any) => boolean }} [opts]
 * @returns {number} number of files bound to `askedMedia`
 */
export function applyAskedMediaFallback (videoFiles, askedMedia, askedEpisode, opts = {}) {
  if (!Array.isArray(videoFiles) || !videoFiles.length || !askedMedia?.id) return 0
  const getTitle = opts.getTitle || ((m) => m?.title?.userPreferred || m?.title?.romaji || m?.title?.english || '')
  const isLocked = opts.isLocked || (() => false)
  const isSingleFile = videoFiles.length === 1

  const askedSeason = isSingleFile ? null : askedSeasonOf(videoFiles, askedMedia)
  const franchise = askedSeason ? franchiseIds(videoFiles, askedMedia) : null
  const isOtherSeason = (file) => {
    const resolved = file?.media?.media
    if (!askedSeason || !resolved?.id || file.media.failed || (statedSeason(file) ?? askedSeason) === askedSeason) return false
    return franchise.has(Number(resolved.id)) || collectMediaTitles(askedMedia).some((title) => titleMatchesMediaCompact(title, resolved))
  }

  let boundCount = 0
  for (const file of videoFiles) {
    if (!file) continue
    // Never clobber explicit manual File Editor overrides.
    if (file?.media?.locked || file?.media?.manual || isLocked(file)) continue
    // Already cleanly bound to the picked show.
    if (file?.media && !file.media.failed && file.media.media?.id === askedMedia.id) continue

    if (!isSingleFile) {
      if (isMismatchedExtraType(file, askedMedia)) continue
      if (file?.media?.seasonalRuntimeVerified && !file.media.failed) continue
      if (isRelatedSeasonMatch(file, askedMedia) || isOtherSeason(file)) continue
    }

    const wasWrongShow = Boolean(file?.media?.media?.id && file.media.media.id !== askedMedia.id && !file.media.failed)
    const episode = resolveFallbackEpisode(file, askedEpisode, isSingleFile, wasWrongShow)
    const rawSeason = file?.media?.season ?? file?.media?.parseObject?.anime_season
    const season = rawSeason != null && Number.isFinite(Number(rawSeason)) ? Number(rawSeason) : undefined
    const existingParse = file?.media?.parseObject && typeof file.media.parseObject === 'object' ? { ...file.media.parseObject } : {}
    const parseObject = {
      ...existingParse,
      file_name: existingParse.file_name || file.name,
      anime_title: existingParse.anime_title || getTitle(askedMedia),
      ...(episode != null && existingParse.episode_number == null ? { episode_number: String(episode) } : {})
    }
    file.media = {
      ...(file.media && typeof file.media === 'object' ? file.media : {}),
      media: askedMedia,
      ...(episode != null ? { episode } : {}),
      ...(season != null ? { season } : {}),
      parseObject,
      failed: false
    }
    boundCount++
    opts.onPersist?.(file)
  }
  return boundCount
}
