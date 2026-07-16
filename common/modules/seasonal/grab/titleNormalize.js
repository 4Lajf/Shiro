/**
 * Title variant expansion + folded compare for AL ↔ Nyaa naming drift.
 * Search queries: romaji → english → latin synonyms/overrides. Never CJK/native.
 * @see docs/autograb-design-sheet.md §5.1
 */

const SEASON_RE = /\b(?:(\d+)(?:st|nd|rd|th)\s*season|season\s*(\d+)|cour\s*(\d+)|part\s*(\d+)|s\s*(\d{1,2}))\b/gi
const PARTICLE_WO = /\bwo\b/gi
/** Hiragana, katakana, CJK ideographs, Hangul — never useful for Nyaa search. */
const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/
const TV_MARKER_RE = /(?:\s*[\(\[]\s*tv\s*[\)\]]|\s+\btv\b)\s*$/i
/** Split subtitle only when both sides look like real title chunks (keep "Re:Zero"). */
const SUBTITLE_SPLIT_RE = /\s[:：]\s+|\s+[—–]\s+|\s+-\s+/

/**
 * @param {string} title
 * @returns {boolean}
 */
export function isLatinSearchable (title) {
  const s = String(title || '').trim()
  if (s.length < 3) return false
  if (CJK_RE.test(s)) return false
  const letters = (s.match(/[A-Za-z]/g) || []).length
  if (letters < 4) return false
  // Reject mostly-numeric / resolution-like junk
  if (/^\d+(\.\d+)?$/.test(s)) return false
  return true
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldDiacritics (title) {
  return String(title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldPunctuation (title) {
  return foldDiacritics(title)
    .toLowerCase()
    .replace(/[~"'`“”‘’「」『』【】—–\-_:!?.,/\\[\](){}]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldAlnum (title) {
  return foldPunctuation(title).replace(/[^a-z0-9]+/g, '')
}

/**
 * @param {string} title
 * @returns {string}
 */
export function foldParticles (title) {
  return foldPunctuation(title).replace(PARTICLE_WO, 'o')
}

/**
 * Remove spaces inside long romanized tokens (Jidou Hanbaiki → Jidouhanbaiki).
 * Conservative: only joins adjacent long alpha tokens (skips wa/o/ni/ga/…).
 * @param {string} title
 * @returns {string}
 */
export function compactCompounds (title) {
  const folded = foldPunctuation(title)
  return folded.replace(/\b([a-z]{3,})\s+([a-z]{3,})\b/g, (_, a, b) => a + b)
}

/**
 * @param {string} title
 * @returns {string}
 */
export function stripTvMarker (title) {
  return String(title || '').replace(TV_MARKER_RE, '').replace(/\s+/g, ' ').trim()
}

/**
 * @param {string} title
 * @returns {{ body: string, season: number | null }}
 */
export function stripSeasonWords (title) {
  let season = null
  const body = String(title || '').replace(SEASON_RE, (_, a, b, c, d, e) => {
    const n = Number(a || b || c || d || e)
    if (Number.isFinite(n) && n > 0) season = n
    return ' '
  }).replace(/\s+/g, ' ').trim()
  return { body, season }
}

/**
 * Alternate forms: full title, without (TV), primary before subtitle separator.
 * @param {string} title
 * @returns {string[]}
 */
export function titleStems (title) {
  const raw = String(title || '').trim()
  if (!raw) return []
  /** @type {Set<string>} */
  const out = new Set([raw])
  const noTv = stripTvMarker(raw)
  if (noTv) out.add(noTv)

  const parts = noTv.split(SUBTITLE_SPLIT_RE).map((p) => p.trim()).filter(Boolean)
  if (parts.length >= 2) {
    const head = parts[0]
    const tail = parts.slice(1).join(' ')
    // Keep "Re:Zero"-style: only split when both sides are substantial
    if (head.length >= 6 && tail.length >= 4 && isLatinSearchable(head)) {
      out.add(head)
    }
  }
  return [...out]
}

/**
 * Collect prioritized latin titles for search + broader set for match.
 * Never includes native/CJK for search.
 * @param {import('@/modules/providers/anilist/al.d.ts').Media} media
 * @param {{ titleOverrides?: string[] }} [perShow]
 * @returns {{
 *   searchPriority: string[],
 *   matchTitles: string[]
 * }}
 */
export function collectTitleSources (media, perShow = {}) {
  const overrides = (perShow.titleOverrides || []).map(String).map((s) => s.trim()).filter(Boolean)
  const romaji = media?.title?.romaji ? String(media.title.romaji).trim() : ''
  const english = media?.title?.english ? String(media.title.english).trim() : ''
  const userPreferred = media?.title?.userPreferred ? String(media.title.userPreferred).trim() : ''
  const synonyms = (media?.synonyms || []).map(String).map((s) => s.trim()).filter(Boolean)

  /** Search order: overrides → romaji → english → latin synonyms → latin userPreferred */
  /** @type {string[]} */
  const searchPriority = []
  const seen = new Set()

  function pushSearch (t) {
    if (!isLatinSearchable(t)) return
    const key = foldAlnum(t)
    if (!key || key.length < 4 || seen.has(key)) return
    // Skip english/synonym that is essentially the same as an earlier entry
    seen.add(key)
    searchPriority.push(t)
  }

  for (const t of overrides) pushSearch(t)
  pushSearch(romaji)
  pushSearch(english)
  for (const t of synonyms) pushSearch(t)
  pushSearch(userPreferred)

  /** Match set: all latin sources (still no CJK — Nyaa releases are latin). */
  /** @type {Set<string>} */
  const matchTitles = new Set()
  for (const t of [...overrides, romaji, english, ...synonyms, userPreferred]) {
    if (isLatinSearchable(t)) matchTitles.add(t)
  }

  return {
    searchPriority,
    matchTitles: [...matchTitles]
  }
}

/**
 * Expand one raw title into folded match keys + ranked search query stems.
 * @param {string} raw
 * @param {{ seasonHint?: number }} [opts]
 * @returns {{ matchKeys: string[], queryStems: string[] }}
 */
function expandOne (raw, opts = {}) {
  /** @type {Set<string>} */
  const matchKeys = new Set()
  /** @type {string[]} */
  const queryStems = []

  for (const stem of titleStems(raw)) {
    if (!isLatinSearchable(stem)) continue
    matchKeys.add(stem)

    const { body, season } = stripSeasonWords(stem)
    const seasonNum = opts.seasonHint || season
    if (body && isLatinSearchable(body)) matchKeys.add(body)

    const punct = foldPunctuation(stem)
    const particle = foldParticles(stem)
    const compact = compactCompounds(stem)
    const bodyParticle = foldParticles(body || stem)
    const bodyCompact = compactCompounds(body || stem)
    const alnum = foldAlnum(stem)

    for (const v of [punct, particle, compact, bodyParticle, bodyCompact, alnum]) {
      if (v && v.length >= 4) matchKeys.add(v)
    }

    // Search stems: readable (spaced) forms first — Nyaa tokenizes on spaces
    const primary = (bodyParticle || particle || punct).trim()
    if (primary && primary.length >= 6) queryStems.push(primary)
    if (bodyCompact && bodyCompact !== primary && bodyCompact.length >= 6) {
      queryStems.push(bodyCompact)
    }
    if (seasonNum && seasonNum > 1) {
      const base = bodyParticle || particle || primary
      if (base) queryStems.push(`${base} S${seasonNum}`.trim())
    }
  }

  return { matchKeys: [...matchKeys], queryStems }
}

/**
 * Build search / match variants from prioritized latin titles.
 * @param {string[]} rawTitles  Prefer collectTitleSources().searchPriority / matchTitles
 * @param {{ seasonHint?: number, forSearch?: string[] }} [opts]
 * @returns {{ titles: string[], searchQueries: string[] }}
 */
export function expandTitleVariants (rawTitles, opts = {}) {
  /** @type {Set<string>} */
  const titles = new Set()
  /** @type {string[]} */
  const orderedQueries = []
  const seenQuery = new Set()

  const searchList = (opts.forSearch?.length ? opts.forSearch : rawTitles)
    .filter(isLatinSearchable)

  for (const raw of searchList) {
    const { matchKeys, queryStems } = expandOne(raw, opts)
    for (const k of matchKeys) titles.add(k)
    for (const q of queryStems) {
      const key = foldAlnum(q)
      if (!key || key.length < 5 || seenQuery.has(key)) continue
      if (!isLatinSearchable(q) && !/^[a-z0-9 ]+$/i.test(q)) continue
      // query stems are already folded lowercase latin
      if (CJK_RE.test(q)) continue
      seenQuery.add(key)
      orderedQueries.push(q)
    }
  }

  // Also expand any extra match-only titles (should already be latin)
  for (const raw of rawTitles.filter(Boolean)) {
    if (!isLatinSearchable(raw)) continue
    const { matchKeys } = expandOne(raw, opts)
    for (const k of matchKeys) titles.add(k)
  }

  const searchQueries = orderedQueries
    .filter((q) => foldAlnum(q).length >= 5)
    .slice(0, 6)

  return {
    titles: [...titles],
    searchQueries: searchQueries.length
      ? searchQueries
      : searchList.slice(0, 2).map((t) => foldParticles(t)).filter((q) => q.length >= 5)
  }
}

/**
 * Tight compare for AL ↔ Nyaa titles. Avoids short-substring false positives.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function titlesLooselyMatch (a, b) {
  if (!a || !b) return false
  if (!isLatinSearchable(a) || !isLatinSearchable(b)) return false

  const keysA = [
    foldAlnum(a),
    foldParticles(a).replace(/\s+/g, ''),
    compactCompounds(a).replace(/\s+/g, '')
  ].filter((k) => k.length >= 5)

  const keysB = [
    foldAlnum(b),
    foldParticles(b).replace(/\s+/g, ''),
    compactCompounds(b).replace(/\s+/g, '')
  ].filter((k) => k.length >= 5)

  for (const ka of keysA) {
    for (const kb of keysB) {
      if (ka === kb) return true

      // Short titles: equality only (prevents "One" ⊂ "One Piece", "Kai" ⊂ …)
      if (ka.length < 10 || kb.length < 10) continue

      if (ka.includes(kb) || kb.includes(ka)) {
        const shorter = Math.min(ka.length, kb.length)
        const longer = Math.max(ka.length, kb.length)
        // Require substantial overlap; reject tiny stems inside long titles
        if (shorter >= 12 && shorter / longer >= 0.6) return true
        if (shorter >= 16 && shorter / longer >= 0.5) return true
      }
    }
  }
  return false
}

/**
 * @param {string} releaseTitle
 * @param {string[]} targetTitles
 * @returns {boolean}
 */
export function releaseMatchesTargetTitles (releaseTitle, targetTitles) {
  if (!releaseTitle || !targetTitles?.length) return false
  // Compare against parsed anime title when possible — caller may pass full Nyaa line;
  // fold still works on full lines but prefer matching the anime stem portion.
  return targetTitles.some((t) => titlesLooselyMatch(releaseTitle, t))
}
