/**
 * Hero banner artwork (transparent show logo + 16:9 textless backdrop) for Shiru's Home hero.
 *
 * Fallback chain:
 *   1. `https://artwork.anithing.moe/v2/images/tmdb?anilist_id=<id>` (first-party Cloudflare Worker: Fribb + TMDB `en`/`ja`/textless + seasonal title fallback)
 *   2. `https://api.ani.zip/v2/images/tmdb?anilist_id=<id>` (public fallback if primary is unreachable or empty)
 *   3. `getAniMappings` TVDB `Clearlogo` + `Fanart` (catches shows where TVDB is mapped before TMDB)
 *   4. Caller falls back to AniList `bannerImage` / trailer thumbnail + styled text title.
 *
 * Pure selection helpers (`pickBestLogo`, `pickBestBackdrop`, `tvdbArtworkFromMappings`, `buildArtworkQueryUrl`)
 * are tested by `scripts/hero-artwork-selftest.mjs`.
 */

export const PRIMARY_ARTWORK_URL = 'https://artwork.anithing.moe/v2/images/tmdb'
export const FALLBACK_TMDB_IMAGES_URL = 'https://api.ani.zip/v2/images/tmdb'
const CACHE_TTL_MS = 6 * 60 * 60 * 1000
const FAIL_COOLDOWN_MS = 30 * 1000
const FETCH_TIMEOUT_MS = 6500
const TMDB_CACHE_MAX = 200

/** @type {Map<number, { at: number, data: { logos: any[], backdrops: any[] } }>} */
const tmdbCache = new Map()
/** @type {Map<number, Promise<{ logos: any[], backdrops: any[] } | null>>} */
const inFlight = new Map()
/** @type {Map<number, number>} */
const failUntil = new Map()

function setBounded (map, key, value, max = TMDB_CACHE_MAX) {
  map.delete(key)
  map.set(key, value)
  if (map.size > max) map.delete(map.keys().next().value)
}

/** Rewrite a TMDB `/t/p/original/` image URL to a right-sized variant (`w500` for logos, `w1280` for backdrops). */
export function resizeTmdbImage (url, size) {
  if (typeof url !== 'string' || !url) return null
  if (!size) return url
  return url.replace(/(https?:\/\/image\.tmdb\.org\/t\/p\/)original\//i, `$1${size}/`)
}

function artworkScore (item) {
  const avg = Number(item?.vote_average) || 0
  const count = Number(item?.vote_count) || 0
  const w = Number(item?.width) || 0
  // Prefer community-voted images, breaking ties with resolution.
  return avg * Math.log2(count + 2) + Math.min(w, 3840) / 100_000
}

function filterRasterLogos (logos) {
  const list = (Array.isArray(logos) ? logos : []).filter((l) => typeof l?.file_path === 'string' && l.file_path && !/\.svg(?:$|\?)/i.test(l.file_path))
  if (!list.length) return []
  const wide = list.filter((l) => !Number.isFinite(Number(l.aspect_ratio)) || Number(l.aspect_ratio) >= 1.05)
  return wide.length ? wide : list
}

function rankedFromBucket (bucket, limit = 4) {
  if (!bucket.length) return []
  const sorted = [...bucket].sort((a, b) => artworkScore(b) - artworkScore(a))
  const seen = new Set()
  /** @type {string[]} */
  const out = []
  for (const item of sorted) {
    const url = resizeTmdbImage(item.file_path, 'w500')
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push(url)
    if (out.length >= limit) break
  }
  return out
}

/**
 * Determine whether the user's active title language preference is Japanese (Romaji/Native) vs English.
 * Works both for local/MAL (`settings.titleLang`) and signed-in AniList users (via `userPreferred`
 * compared against `romaji`/`english`/`native` across `mediaList`).
 * @param {any} mediaOrList
 * @param {{ signedIn?: boolean, titleLang?: string, viewerTitleLang?: string }} [o]
 */
export function prefersJapaneseTitle (mediaOrList, { signedIn = false, titleLang = 'romaji', viewerTitleLang = '' } = {}) {
  if (signedIn) {
    if (viewerTitleLang) return !/^english/i.test(viewerTitleLang)
    const items = Array.isArray(mediaOrList) ? mediaOrList : [mediaOrList]
    for (const item of items) {
      const t = item?.title
      if (!t?.userPreferred) continue
      if (t.native && t.userPreferred === t.native && t.native !== t.english) return true
      if (t.english && t.romaji && t.english !== t.romaji) {
        if (t.userPreferred === t.english) return false
        if (t.userPreferred === t.romaji) return true
      }
    }
  }
  return titleLang !== 'english'
}

/**
 * Determine whether the hero banner should prefer Japanese logos over English logos.
 * Uses explicit `settings.logoLang` (`'japanese'` | `'english'`) when set, falling back
 * to the active title language preference if unset.
 * @param {any} mediaOrList
 * @param {{ logoLang?: string, signedIn?: boolean, titleLang?: string, viewerTitleLang?: string }} [o]
 * @returns {boolean}
 */
export function prefersJapaneseLogo (mediaOrList, { logoLang = '', signedIn = false, titleLang = 'romaji', viewerTitleLang = '' } = {}) {
  if (logoLang === 'japanese') return true
  if (logoLang === 'english') return false
  return prefersJapaneseTitle(mediaOrList, { signedIn, titleLang, viewerTitleLang })
}

/**
 * Decide what the hero banner title slot should render:
 * - `'logo'`: a decoded logo is ready to display.
 * - `'loading'`: logos are enabled and artwork lookup or logo decoding is still in flight (hold the slot without flashing fallback text).
 * - `'fallback'`: phone layout (`showLogos: false`), missing media id, or true failure / no logo available.
 * @param {{
 *   showLogos?: boolean,
 *   mediaId?: number | null,
 *   artworkSettled?: boolean,
 *   displayedLogoUrl?: string | null,
 *   targetLogoUrl?: string | null,
 *   failedLogos?: Set<string> | null
 * }} [o]
 * @returns {'logo' | 'loading' | 'fallback'}
 */
export function resolveHeroLogoState ({
  showLogos = true,
  mediaId = null,
  artworkSettled = false,
  displayedLogoUrl = null,
  targetLogoUrl = null,
  failedLogos = null
} = {}) {
  if (!showLogos || !mediaId) return 'fallback'
  if (displayedLogoUrl) return 'logo'
  if (!artworkSettled) return 'loading'
  if (targetLogoUrl && !(failedLogos && failedLogos.has(targetLogoUrl))) return 'loading'
  return 'fallback'
}

/**
 * Pick the cleanest transparent logo from TMDB's `logos[]` array.
 * Prefers raster PNG/WebP over SVG, horizontal wordmarks over square icons, and the requested language (`ja` vs `en`).
 * @param {any[] | null | undefined} logos
 * @param {{ preferJapanese?: boolean }} [o]
 * @returns {string | null}
 */
export function pickBestLogo (logos, { preferJapanese = false } = {}) {
  return pickLogoVariants(logos, { preferJapanese }).logo
}

/**
 * Pick ranked candidate lists (up to `limit` per language) for primary and alternate hero logos
 * so dark-on-dark candidates can be skipped in favour of a naturally readable logo in the same language.
 * @param {any[] | null | undefined} logos
 * @param {{ preferJapanese?: boolean, limit?: number }} [o]
 * @returns {{ primaryCandidates: string[], altCandidates: string[], logoLang: 'ja' | 'en' | null, altLogoLang: 'ja' | 'en' | null }}
 */
export function pickLogoCandidateLists (logos, { preferJapanese = false, limit = 4 } = {}) {
  const pool = filterRasterLogos(logos)
  if (!pool.length) return { primaryCandidates: [], altCandidates: [], logoLang: null, altLogoLang: null }
  const byLang = {
    ja: rankedFromBucket(pool.filter((l) => (l.iso_639_1 || null) === 'ja'), limit),
    en: rankedFromBucket(pool.filter((l) => (l.iso_639_1 || null) === 'en'), limit),
    neutral: rankedFromBucket(pool.filter((l) => !l.iso_639_1), limit),
    any: rankedFromBucket(pool, limit)
  }
  const order = preferJapanese
    ? [
        { urls: byLang.ja, lang: /** @type {'ja'} */ ('ja') },
        { urls: byLang.neutral, lang: null },
        { urls: byLang.en, lang: /** @type {'en'} */ ('en') },
        { urls: byLang.any, lang: null }
      ]
    : [
        { urls: byLang.en, lang: /** @type {'en'} */ ('en') },
        { urls: byLang.neutral, lang: null },
        { urls: byLang.ja, lang: /** @type {'ja'} */ ('ja') },
        { urls: byLang.any, lang: null }
      ]
  const primary = order.find((x) => x.urls.length) || { urls: [], lang: null }
  const altCandidate = preferJapanese
    ? (primary.lang === 'ja' ? { urls: byLang.en, lang: /** @type {'en'} */ ('en') } : { urls: byLang.ja, lang: /** @type {'ja'} */ ('ja') })
    : (primary.lang === 'en' ? { urls: byLang.ja, lang: /** @type {'ja'} */ ('ja') } : { urls: byLang.en, lang: /** @type {'en'} */ ('en') })
  const primarySet = new Set(primary.urls)
  const altUrls = altCandidate.urls.filter((u) => !primarySet.has(u))
  return {
    primaryCandidates: primary.urls,
    altCandidates: altUrls,
    logoLang: primary.urls.length ? primary.lang : null,
    altLogoLang: altUrls.length ? altCandidate.lang : null
  }
}

/**
 * Pick the primary logo matching `preferJapanese` plus an alternate-language logo (`ja` <-> `en`)
 * so clicking the hero logo can toggle between Japanese and English artwork.
 * @param {any[] | null | undefined} logos
 * @param {{ preferJapanese?: boolean }} [o]
 * @returns {{ logo: string | null, altLogo: string | null, logoLang: 'ja' | 'en' | null, altLogoLang: 'ja' | 'en' | null }}
 */
export function pickLogoVariants (logos, { preferJapanese = false } = {}) {
  const { primaryCandidates, altCandidates, logoLang, altLogoLang } = pickLogoCandidateLists(logos, { preferJapanese, limit: 1 })
  return {
    logo: primaryCandidates[0] || null,
    altLogo: altCandidates[0] || null,
    logoLang,
    altLogoLang
  }
}

/**
 * Compute the equalized visual height (in `rem`) for a hero logo image from its natural pixel dimensions.
 * Balances stacked (~1.4:1) and wide (~4.5:1) logos while capping width to the editorial column (`47.6rem`).
 * @param {number} naturalWidth
 * @param {number} naturalHeight
 * @returns {number | null}
 */
export function computeLogoHeightRem (naturalWidth, naturalHeight) {
  const w = Number(naturalWidth)
  const h = Number(naturalHeight)
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  const ratio = w / h
  const targetRem = Math.max(10.8, Math.min(20.4, 28 / Math.sqrt(Math.max(0.8, ratio))))
  const fitRem = Math.min(targetRem, 47.6 / ratio)
  return Number(fitRem.toFixed(2))
}

/**
 * Build structured tooltip lines for the hero logo: main title (bold) + alternative title (normal —
 * strictly Romaji when main is English, or English when main is Romaji; never native Japanese script).
 * @param {{ title?: { romaji?: string, english?: string, native?: string, userPreferred?: string } } | null | undefined} media
 * @param {string} [fallbackTitle]
 * @returns {Array<{ text: string, bold: boolean }>}
 */
export function buildLogoTooltipLines (media, fallbackTitle = '') {
  const romaji = (media?.title?.romaji || '').trim()
  const en = (media?.title?.english || '').trim()
  const shown = String(fallbackTitle || '').trim()
  const same = (a, b) => a.toLowerCase() === b.toLowerCase()
  /** @type {Array<{ text: string, bold: boolean }>} */
  const lines = []
  if (shown && en && same(shown, en)) {
    lines.push({ text: en, bold: true })
    if (romaji && !same(romaji, en)) lines.push({ text: romaji, bold: false })
    return lines
  }
  if (romaji) lines.push({ text: romaji, bold: true })
  if (en && (!romaji || !same(en, romaji))) {
    lines.push({ text: en, bold: false })
  }
  if (!lines.length) {
    const fallback = String(shown || media?.title?.userPreferred || '').trim()
    if (fallback) lines.push({ text: fallback, bold: false })
  }
  return lines
}

const PROBE_CACHE_MAX = 200
const PREPARED_LOGO_CACHE_MAX = 30
/** @type {Map<string, Promise<boolean>>} */
const paddingProbeCache = new Map()
/** @type {Map<string, Promise<boolean>>} */
const logoDarkProbeCache = new Map()
/** @type {Map<string, string>} */
const preparedLogoSrcCache = new Map()

const HERO_BG_R = 23
const HERO_BG_G = 25
const HERO_BG_B = 28

function dilateBinary (src, width, height, radius) {
  const n = width * height
  const horiz = new Uint8Array(n)
  for (let y = 0; y < height; y++) {
    const row = y * width
    let count = 0
    const initEnd = Math.min(radius, width - 1)
    for (let x = 0; x <= initEnd; x++) count += src[row + x]
    for (let x = 0; x < width; x++) {
      if (count > 0) horiz[row + x] = 1
      const removeX = x - radius
      const addX = x + radius + 1
      if (removeX >= 0) count -= src[row + removeX]
      if (addX < width) count += src[row + addX]
    }
  }
  const out = new Uint8Array(n)
  for (let x = 0; x < width; x++) {
    let count = 0
    const initEnd = Math.min(radius, height - 1)
    for (let y = 0; y <= initEnd; y++) count += horiz[y * width + x]
    for (let y = 0; y < height; y++) {
      if (count > 0) out[y * width + x] = 1
      const removeY = y - radius
      const addY = y + radius + 1
      if (removeY >= 0) count -= horiz[removeY * width + x]
      if (addY < height) count += horiz[addY * width + x]
    }
  }
  return out
}

/**
 * Analyze RGBA pixels (`width × height`) of a transparent show logo to locate dark-on-dark
 * components that blend into the `#17191c` / `#000000` hero stage.
 *
 * Uses connected components of dark ink so standalone dark text/subtitles (even thin strokes
 * paired with large bright artwork, e.g. `FX戦士` above `くるみちゃん` or a dark subtitle beside
 * boxed kanji) are detected and selectively masked without touching:
 * - black interiors framed by a bright outline or box (low `transShare`),
 * - bright letters with a thin black outer stroke or drop shadow (low `isoFrac`),
 * - vivid dark-luminance colours like crimson red (high peak channel & RGB distance from `#17191c`).
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @param {{ buildMask?: boolean }} [o]
 * @returns {{ isDark: boolean, liftMask: Uint8Array | null }}
 */
export function analyzeDarkLogo (rgba, width, height, { buildMask = false } = {}) {
  if (!rgba || width < 2 || height < 2 || rgba.length < width * height * 4) {
    return { isDark: false, liftMask: null }
  }
  const n = width * height
  const opaque = new Uint8Array(n)
  const dark = new Uint8Array(n)
  const visibleBright = new Uint8Array(n)

  let totalOpaque = 0
  let totalDark = 0
  for (let p = 0; p < n; p++) {
    const i = p * 4
    if (rgba[i + 3] < 64) continue
    opaque[p] = 1
    totalOpaque++
    const r = rgba[i]
    const g = rgba[i + 1]
    const b = rgba[i + 2]
    const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b)
    const dr = r - HERO_BG_R
    const dg = g - HERO_BG_G
    const db = b - HERO_BG_B
    const dist2 = dr * dr + dg * dg + db * db
    if (maxC < 74 && dist2 < 58 * 58) {
      dark[p] = 1
      totalDark++
    } else if (maxC >= 95 || dist2 >= 80 * 80) {
      visibleBright[p] = 1
    }
  }
  if (totalOpaque < 16 || !totalDark) return { isDark: false, liftMask: null }

  // O(w*h) 2-pass separable dilation proportional to logo size to mark pixels hugging bright artwork.
  const nearRadius = Math.max(2, Math.round(Math.max(width, height) * 0.024))
  const nearBright = dilateBinary(visibleBright, width, height, nearRadius)

  const isEdge = new Uint8Array(n)
  let edgeTotal = 0
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      const p = row + x
      if (!opaque[p]) continue
      if (
        x === 0 || y === 0 || x === width - 1 || y === height - 1 ||
        !opaque[p - 1] || !opaque[p + 1] || !opaque[p - width] || !opaque[p + width]
      ) {
        isEdge[p] = 1
        edgeTotal++
      }
    }
  }

  const visited = new Uint8Array(n)
  const queue = new Int32Array(n)
  const liftMask = buildMask ? new Uint8Array(n) : null
  const detachedMask = buildMask ? new Uint8Array(n) : null

  let badPixels = 0
  let badIsoPixels = 0
  let badEdgePixels = 0

  for (let start = 0; start < n; start++) {
    if (!dark[start] || visited[start]) continue
    let qHead = 0
    let qTail = 0
    queue[qTail++] = start
    visited[start] = 1

    let isoCnt = 0
    let transEdge = 0
    let brightEdge = 0
    let edgeCnt = 0

    while (qHead < qTail) {
      const p = queue[qHead++]
      if (!nearBright[p]) isoCnt++
      if (isEdge[p]) edgeCnt++
      const x = p % width
      const y = (p - x) / width

      // Left
      if (x === 0) {
        transEdge++
      } else {
        const np = p - 1
        if (dark[np]) {
          if (!visited[np]) { visited[np] = 1; queue[qTail++] = np }
        } else if (!opaque[np]) {
          transEdge++
        } else if (visibleBright[np]) {
          brightEdge++
        }
      }
      // Right
      if (x === width - 1) {
        transEdge++
      } else {
        const np = p + 1
        if (dark[np]) {
          if (!visited[np]) { visited[np] = 1; queue[qTail++] = np }
        } else if (!opaque[np]) {
          transEdge++
        } else if (visibleBright[np]) {
          brightEdge++
        }
      }
      // Up
      if (y === 0) {
        transEdge++
      } else {
        const np = p - width
        if (dark[np]) {
          if (!visited[np]) { visited[np] = 1; queue[qTail++] = np }
        } else if (!opaque[np]) {
          transEdge++
        } else if (visibleBright[np]) {
          brightEdge++
        }
      }
      // Down
      if (y === height - 1) {
        transEdge++
      } else {
        const np = p + width
        if (dark[np]) {
          if (!visited[np]) { visited[np] = 1; queue[qTail++] = np }
        } else if (!opaque[np]) {
          transEdge++
        } else if (visibleBright[np]) {
          brightEdge++
        }
      }
    }

    const size = qTail
    const isoFrac = isoCnt / size
    const denom = transEdge + brightEdge
    const transShare = denom > 0 ? transEdge / denom : 0

    if (isoCnt >= 1 && isoFrac >= 0.35 && transShare >= 0.65) {
      badPixels += size
      badIsoPixels += isoCnt
      badEdgePixels += edgeCnt
      if (liftMask) {
        for (let k = 0; k < size; k++) liftMask[queue[k]] = 1
      }
    } else if (detachedMask && brightEdge === 0 && transEdge > 0) {
      // Standalone dark glyph or punctuation fully surrounded by transparency near a coloured accent
      // (e.g. a letter right next to a coloured bar, or an 'i' dot): does not trigger detection alone,
      // but lifts cleanly alongside the rest of the dark text once the logo is flagged.
      for (let k = 0; k < size; k++) detachedMask[queue[k]] = 1
    }
  }

  const badArea = badPixels / totalOpaque
  const badIso = badIsoPixels / totalOpaque
  const badEdge = edgeTotal ? badEdgePixels / edgeTotal : 0
  const isDark = (
    (badIso >= 0.012 && badEdge >= 0.14) ||
    (badIso >= 0.035 && badEdge >= 0.08) ||
    (badArea >= 0.12 && badEdge >= 0.08)
  )
  if (!isDark || !liftMask) return { isDark, liftMask: null }

  if (detachedMask) {
    for (let p = 0; p < n; p++) {
      if (detachedMask[p]) liftMask[p] = 1
    }
  }
  const fringeRadius = Math.max(1, Math.min(2, Math.round(Math.max(width, height) / 220)))
  const dilated = dilateBinary(liftMask, width, height, fringeRadius)
  return { isDark: true, liftMask: dilated }
}

/**
 * Inspect RGBA pixels (`width × height`) of a transparent show logo to detect dark-on-dark
 * artwork that blends into the `#17191c` / `#000000` hero stage.
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @returns {boolean}
 */
export function isDarkLogo (rgba, width, height) {
  return analyzeDarkLogo(rgba, width, height).isDark
}

/**
 * Selectively lift dark ink pixels in an RGBA buffer so a dark-on-dark logo becomes crisp and
 * readable on `#17191c` / `#000000` while keeping bright/saturated accents (e.g. coloured kanji or
 * symbols) and alpha transparency intact. When `mask` is provided (from `analyzeDarkLogo`), only
 * masked dark-on-dark components and their anti-aliased fringe are lifted, preserving dark fills
 * inside bright boxes/outlines. Operates in place and returns `rgba`.
 * @template {Uint8Array | Uint8ClampedArray} T
 * @param {T} rgba
 * @param {Uint8Array | null} [mask]
 * @returns {T}
 */
export function liftDarkLogoPixels (rgba, mask = null) {
  if (!rgba) return rgba
  for (let p = 0, i = 0; i < rgba.length; p++, i += 4) {
    if (rgba[i + 3] === 0) continue
    if (mask && !mask[p]) continue
    const r = rgba[i]
    const g = rgba[i + 1]
    const b = rgba[i + 2]
    const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b)
    const minC = r < g ? (r < b ? r : b) : (g < b ? g : b)
    const chroma = maxC - minC
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b

    // Neutral dark ink (black / charcoal, including subpixel anti-aliased fringe): flip cleanly to off-white.
    const wDark = Math.max(0, Math.min(1, (92 - lum) / 55))
    const wNeu = Math.max(0, Math.min(1, (42 - chroma) / 24))
    const tNeu = wDark * wNeu

    // Distinctly chromatic dark ink (e.g. deep navy/teal, chroma >= 22) that still blends into #17191c: lift preserving hue.
    let tCol = 0
    if (chroma >= 22 && maxC >= 30 && maxC < 76) {
      const dr = r - HERO_BG_R
      const dg = g - HERO_BG_G
      const db = b - HERO_BG_B
      const dist = Math.sqrt(dr * dr + dg * dg + db * db)
      if (dist < 58) {
        tCol = (1 - wNeu) * Math.max(0, Math.min(1, (76 - maxC) / 28)) * Math.max(0, Math.min(1, (58 - dist) / 22))
      }
    }

    if (tNeu <= 0 && tCol <= 0) continue

    let nr = r
    let ng = g
    let nb = b
    if (tNeu > 0) {
      nr += (242 - 2 * r) * tNeu
      ng += (242 - 2 * g) * tNeu
      nb += (242 - 2 * b) * tNeu
    }
    if (tCol > 0) {
      const scale = 195 / maxC
      nr += (Math.min(242, r * scale) - r) * tCol
      ng += (Math.min(242, g * scale) - g) * tCol
      nb += (Math.min(242, b * scale) - b) * tCol
    }
    rgba[i] = Math.max(0, Math.min(255, Math.round(nr)))
    rgba[i + 1] = Math.max(0, Math.min(255, Math.round(ng)))
    rgba[i + 2] = Math.max(0, Math.min(255, Math.round(nb)))
  }
  return rgba
}

function isLoadedLogoDark (img) {
  if (!img || typeof document === 'undefined') return false
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (!nw || !nh) return false
  try {
    const scale = Math.min(1, 256 / Math.max(nw, nh))
    const w = Math.max(2, Math.round(nw * scale))
    const h = Math.max(2, Math.round(nh * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return false
    ctx.drawImage(img, 0, 0, w, h)
    const data = ctx.getImageData(0, 0, w, h).data
    return isDarkLogo(data, w, h)
  } catch {
    return false
  }
}

/**
 * Probe a logo URL in the browser via a downsampled canvas to detect dark-on-dark logos.
 * Uses the exact `w500` URL so Chromium reuses the cached response when rendering.
 * Always resolves to `false` outside a browser or on CORS/load failure.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
const logoDarkKnownClean = new Set()

function probeLogoDarkness (url) {
  if (!url || typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve(false)
  const cached = logoDarkProbeCache.get(url)
  if (cached) return cached
  const p = new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.referrerPolicy = 'no-referrer'
    const fail = () => {
      if (logoDarkProbeCache.get(url) === p) logoDarkProbeCache.delete(url)
      resolve(false)
    }
    const timer = setTimeout(fail, 2500)
    img.onload = () => {
      clearTimeout(timer)
      const dark = isLoadedLogoDark(img)
      if (!dark) {
        if (logoDarkKnownClean.size >= PROBE_CACHE_MAX) logoDarkKnownClean.delete(logoDarkKnownClean.values().next().value)
        logoDarkKnownClean.add(url)
      }
      resolve(dark)
    }
    img.onerror = () => {
      clearTimeout(timer)
      fail()
    }
    img.src = url
  })
  setBounded(logoDarkProbeCache, url, p, PROBE_CACHE_MAX)
  return p
}

/**
 * Given a CORS-loaded hero logo `HTMLImageElement`, return a readable `src` URL for the `#17191c`
 * hero stage: returns `url` untouched when the logo already has clear contrast, or a cached
 * PNG data URL with dark-on-dark components selectively lifted when needed.
 * @param {HTMLImageElement | null | undefined} img
 * @param {string} url
 * @returns {string}
 */
export function prepareReadableLogo (img, url) {
  if (!url || !img || typeof document === 'undefined') return url
  const cached = preparedLogoSrcCache.get(url)
  if (cached) return cached
  if (logoDarkKnownClean.has(url)) {
    setBounded(preparedLogoSrcCache, url, url, PREPARED_LOGO_CACHE_MAX)
    return url
  }
  const nw = img.naturalWidth
  const nh = img.naturalHeight
  if (!nw || !nh) return url
  try {
    const scale = Math.min(1, 800 / Math.max(nw, nh))
    const w = Math.max(2, Math.round(nw * scale))
    const h = Math.max(2, Math.round(nh * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) return url
    ctx.drawImage(img, 0, 0, w, h)
    const imageData = ctx.getImageData(0, 0, w, h)
    const { isDark, liftMask } = analyzeDarkLogo(imageData.data, w, h, { buildMask: true })
    if (!isDark || !liftMask) {
      setBounded(preparedLogoSrcCache, url, url, PREPARED_LOGO_CACHE_MAX)
      return url
    }
    liftDarkLogoPixels(imageData.data, liftMask)
    ctx.putImageData(imageData, 0, 0)
    const dataUrl = canvas.toDataURL('image/png')
    setBounded(preparedLogoSrcCache, url, dataUrl, PREPARED_LOGO_CACHE_MAX)
    return dataUrl
  } catch {
    return url
  }
}

/**
 * Inspect downsampled RGBA pixels (`width × height`, e.g. `64×36`) to detect baked-in side padding
 * (black pillarboxes, heavy dark vignettes, white bars, or flat single-colour matte strips on the
 * outer left/right edges that make a 16:9 backdrop look narrower than the hero container).
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @returns {boolean}
 */
export function hasSidePadding (rgba, width, height) {
  if (!rgba || width < 16 || height < 8 || rgba.length < width * height * 4) return false
  const stripW = Math.max(2, Math.round(width * 0.08))
  const y0 = Math.max(0, Math.min(2, Math.floor(height * 0.06)))
  const y1 = Math.max(y0 + 1, height - y0)

  function stripStats (x0, x1) {
    let sumR = 0; let sumG = 0; let sumB = 0; let sumL = 0
    let sumR2 = 0; let sumG2 = 0; let sumB2 = 0; let sumL2 = 0
    let vdark = 0; let vbright = 0; let n = 0
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4
        const r = rgba[i]; const g = rgba[i + 1]; const b = rgba[i + 2]
        const l = 0.299 * r + 0.587 * g + 0.114 * b
        sumR += r; sumG += g; sumB += b; sumL += l
        sumR2 += r * r; sumG2 += g * g; sumB2 += b * b; sumL2 += l * l
        if (l < 8) vdark++
        if (l > 246) vbright++
        n++
      }
    }
    if (!n) return { mean: 0, sd: 0, maxChanSd: 0, vdarkFrac: 0, vbrightFrac: 0 }
    const mean = sumL / n
    const sd = Math.sqrt(Math.max(0, sumL2 / n - mean * mean))
    const sdR = Math.sqrt(Math.max(0, sumR2 / n - (sumR / n) ** 2))
    const sdG = Math.sqrt(Math.max(0, sumG2 / n - (sumG / n) ** 2))
    const sdB = Math.sqrt(Math.max(0, sumB2 / n - (sumB / n) ** 2))
    return {
      mean,
      sd,
      maxChanSd: Math.max(sdR, sdG, sdB),
      vdarkFrac: vdark / n,
      vbrightFrac: vbright / n
    }
  }

  const left = stripStats(0, stripW)
  const right = stripStats(width - stripW, width)
  const center = stripStats(Math.floor(width * 0.25), Math.ceil(width * 0.75))

  const isPaddedSide = (s) => {
    // 1. Completely flat matte / solid colour pillarbox strip while the center has real artwork.
    if (s.maxChanSd < 2.5 && center.sd >= 12) return true
    // 2. Heavy baked-in black vignette / dark pillarbox bar while the center is visibly brighter.
    if (s.mean < 12 && s.sd < 6 && s.vdarkFrac >= 0.8 && center.mean >= 32) return true
    // 3. Solid pure-white pillarbox bar while the center is not all white.
    if (s.mean > 246 && s.sd < 4 && s.vbrightFrac >= 0.9 && center.mean <= 225) return true
    return false
  }

  return isPaddedSide(left) || isPaddedSide(right)
}

/**
 * Probe a backdrop URL in the browser via a tiny downsampled canvas (`w300` for TMDB, ~8–12 KB)
 * to check for baked-in side padding. Always resolves to `false` outside a browser or on CORS/load failure.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
function probeBackdropPadding (url) {
  if (!url || typeof document === 'undefined' || typeof Image === 'undefined') return Promise.resolve(false)
  const probeUrl = resizeTmdbImage(url, 'w300') || url
  const cached = paddingProbeCache.get(probeUrl)
  if (cached) return cached
  const p = new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.referrerPolicy = 'no-referrer'
    const fail = () => {
      if (paddingProbeCache.get(probeUrl) === p) paddingProbeCache.delete(probeUrl)
      resolve(false)
    }
    const timer = setTimeout(fail, 2500)
    img.onload = () => {
      clearTimeout(timer)
      try {
        const w = 64
        const h = 36
        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d', { willReadFrequently: true })
        if (!ctx) { fail(); return }
        ctx.drawImage(img, 0, 0, w, h)
        const data = ctx.getImageData(0, 0, w, h).data
        resolve(hasSidePadding(data, w, h))
      } catch {
        fail()
      }
    }
    img.onerror = () => {
      clearTimeout(timer)
      fail()
    }
    img.src = probeUrl
  })
  setBounded(paddingProbeCache, probeUrl, p, PROBE_CACHE_MAX)
  return p
}

/**
 * Pick up to `limit` ranked textless 16:9 backdrops from TMDB's `backdrops[]` array (best first).
 * @param {any[] | null | undefined} backdrops
 * @param {number} [limit]
 * @returns {string[]}
 */
export function pickBestBackdrops (backdrops, limit = 6) {
  const list = (Array.isArray(backdrops) ? backdrops : []).filter((b) => typeof b?.file_path === 'string' && b.file_path)
  if (!list.length) return []
  const hd = list.filter((b) => (Number(b.width) || 0) >= 1280)
  const pool = hd.length ? hd : list
  const textlessWide = pool.filter((b) => !b.iso_639_1 && (!Number.isFinite(Number(b.aspect_ratio)) || (Number(b.aspect_ratio) >= 1.55 && Number(b.aspect_ratio) <= 1.95)))
  const textless = pool.filter((b) => !b.iso_639_1)
  const chosen = [...(textlessWide.length ? textlessWide : (textless.length ? textless : pool))]
  chosen.sort((a, b) => artworkScore(b) - artworkScore(a))
  const seen = new Set()
  /** @type {string[]} */
  const out = []
  for (const item of chosen) {
    const url = resizeTmdbImage(item.file_path, 'w1280')
    if (!url || seen.has(url)) continue
    seen.add(url)
    out.push(url)
    if (out.length >= limit) break
  }
  return out
}

/**
 * Pick the cleanest textless 16:9 backdrop from TMDB's `backdrops[]` array.
 * @param {any[] | null | undefined} backdrops
 * @returns {string | null}
 */
export function pickBestBackdrop (backdrops) {
  return pickBestBackdrops(backdrops, 1)[0] || null
}

/**
 * Extract TVDB `Clearlogo` and `Fanart` URLs from an `ani.zip` `/v1/episodes` (`getAniMappings`) payload.
 * @param {{ images?: Array<{ coverType?: string, url?: string }> } | null | undefined} mappings
 * @returns {{ logo: string | null, backdrop: string | null }}
 */
export function tvdbArtworkFromMappings (mappings) {
  const imgs = Array.isArray(mappings?.images) ? mappings.images : []
  const logo = imgs.find((i) => /^clearlogo$/i.test(i?.coverType || '') && typeof i?.url === 'string' && i.url)?.url || null
  const backdrop = imgs.find((i) => /^fanart$/i.test(i?.coverType || '') && typeof i?.url === 'string' && i.url)?.url || null
  return { logo, backdrop }
}

/**
 * Build an artwork lookup URL for `media`, appending optional `title`, `year`, and `format` hints
 * when querying the first-party Worker (used for brand-new seasonal shows not yet in Fribb).
 * @param {string} baseUrl
 * @param {{ id?: number, title?: { romaji?: string, english?: string, userPreferred?: string }, seasonYear?: number, startDate?: { year?: number }, format?: string } | null | undefined} media
 * @param {{ includeHints?: boolean }} [o]
 */
export function buildArtworkQueryUrl (baseUrl, media, { includeHints = false } = {}) {
  const id = Number(media?.id)
  const qs = new URLSearchParams({ anilist_id: String(id) })
  if (includeHints) {
    const title = (media?.title?.romaji || media?.title?.english || media?.title?.userPreferred || '').trim()
    if (title) qs.set('title', title.slice(0, 160))
    const year = Number(media?.seasonYear || media?.startDate?.year)
    if (Number.isInteger(year) && year >= 1950 && year <= 2100) qs.set('year', String(year))
    if (typeof media?.format === 'string' && media.format) qs.set('format', media.format)
  }
  return `${baseUrl}?${qs.toString()}`
}

async function fetchJsonWithTimeout (url, fetchImpl) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null
  try {
    const res = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      ...(controller ? { signal: controller.signal } : {})
    })
    if (!res.ok) return { ok: false, status: res.status, data: null }
    const json = await res.json()
    return {
      ok: true,
      status: res.status,
      data: {
        logos: Array.isArray(json?.logos) ? json.logos : [],
        backdrops: Array.isArray(json?.backdrops) ? json.backdrops : []
      }
    }
  } catch {
    return { ok: false, status: 0, data: null }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function fetchTmdbImages (media, { fetchImpl = fetch, bypassCache = false } = {}) {
  const id = Number(media?.id)
  if (!Number.isSafeInteger(id) || id <= 0) return null
  const now = Date.now()
  const cached = bypassCache ? null : tmdbCache.get(id)
  if (cached && now - cached.at < CACHE_TTL_MS) return cached.data
  if (!bypassCache && (failUntil.get(id) || 0) > now) return cached?.data || null
  if (!bypassCache && inFlight.has(id)) return inFlight.get(id)

  const req = (async () => {
    try {
      const primaryUrl = buildArtworkQueryUrl(PRIMARY_ARTWORK_URL, media, { includeHints: true })
      const primary = await fetchJsonWithTimeout(primaryUrl, fetchImpl)
      const primaryHasArt = primary.ok && (primary.data.logos.length > 0 || primary.data.backdrops.length > 0)
      if (primaryHasArt) {
        if (!bypassCache) {
          setBounded(tmdbCache, id, { at: Date.now(), data: primary.data })
          failUntil.delete(id)
        }
        return primary.data
      }

      const fallbackUrl = buildArtworkQueryUrl(FALLBACK_TMDB_IMAGES_URL, media, { includeHints: false })
      const fallback = await fetchJsonWithTimeout(fallbackUrl, fetchImpl)
      if (fallback.ok) {
        const fallbackHasArt = fallback.data.logos.length > 0 || fallback.data.backdrops.length > 0
        if (!bypassCache) {
          if (fallbackHasArt || primary.ok) {
            setBounded(tmdbCache, id, { at: Date.now(), data: fallback.data })
            failUntil.delete(id)
          } else {
            // Primary host failed and fallback returned no artwork: use short cooldown instead of 6h cache.
            setBounded(failUntil, id, Date.now() + FAIL_COOLDOWN_MS)
          }
        }
        return (fallbackHasArt || primary.ok) ? fallback.data : (cached?.data || fallback.data)
      }

      if (primary.ok) {
        if (!bypassCache) {
          if (fallback.status === 404) {
            setBounded(tmdbCache, id, { at: Date.now(), data: primary.data })
            failUntil.delete(id)
          } else {
            // Primary returned empty and fallback failed transiently: use short cooldown instead of 6h cache.
            setBounded(failUntil, id, Date.now() + FAIL_COOLDOWN_MS)
          }
        }
        return fallback.status === 404 ? primary.data : (cached?.data || primary.data)
      }

      if (!bypassCache) {
        const bothNotFound = primary.status === 404 && fallback.status === 404
        setBounded(failUntil, id, Date.now() + (bothNotFound ? 15 * 60 * 1000 : FAIL_COOLDOWN_MS))
      }
      return cached?.data || null
    } finally {
      if (!bypassCache) inFlight.delete(id)
    }
  })()

  if (!bypassCache) inFlight.set(id, req)
  return req
}

/**
 * Build the ordered hero backdrop fallback list for Proposal 3's 16:9 split-stage frame:
 *   1. Clean ranked TMDB textless 16:9 backdrops (native 16:9 fit, skipping baked-in side padding)
 *   2. TVDB 16:9 `Fanart` (native 16:9 fit)
 *   3. AniList `bannerImage` (clean official art when no unpadded 16:9 backdrop exists)
 *   4. Padded TMDB backdrops (last-resort 16:9 fallback if nothing cleaner exists)
 *   5. YouTube trailer thumbnail (`maxresdefault` -> `hqdefault`)
 *   6. AniList `coverImage.extraLarge`
 *   7. Local `./no_image_banner.jpg`
 *
 * @param {any} media
 * @param {{ tmdbBackdrops?: string[], paddedTmdbBackdrops?: string[], tmdbBackdrop?: string | null, tvdbBackdrop?: string | null, backdrop?: string | null } | null} [art]
 * @returns {string[]}
 */
export function buildHeroBackdropImages (media, art = null) {
  const cleanTmdb = Array.isArray(art?.tmdbBackdrops)
    ? art.tmdbBackdrops
    : [art?.tmdbBackdrop ?? art?.backdrop].filter(Boolean)
  const paddedTmdb = Array.isArray(art?.paddedTmdbBackdrops) ? art.paddedTmdbBackdrops : []
  const tvdb = art?.tvdbBackdrop ?? null
  const trailer = media?.trailer?.id
    ? [
        `https://i.ytimg.com/vi/${media.trailer.id}/maxresdefault.jpg`,
        `https://i.ytimg.com/vi/${media.trailer.id}/hqdefault.jpg`
      ]
    : []
  const candidates = [
    ...cleanTmdb,
    tvdb,
    media?.bannerImage,
    ...paddedTmdb,
    ...trailer,
    media?.coverImage?.extraLarge,
    './no_image_banner.jpg'
  ].filter(Boolean)
  return [...new Set(candidates)]
}

/**
 * Resolve `{ logo, altLogo, logoLang, altLogoLang, backdrop, tmdbBackdrop, tmdbBackdrops, paddedTmdbBackdrops, tvdbBackdrop }`
 * for a hero banner show using TMDB (first-party `artwork.anithing.moe` with `api.ani.zip/v2/images/tmdb` fallback)
 * and TVDB fallback (`getAniMappings`).
 * Never throws; returns empty fields when offline or unmapped.
 * @param {{ id?: number, idMal?: number, title?: { romaji?: string, english?: string, userPreferred?: string }, seasonYear?: number, startDate?: { year?: number }, format?: string } | null | undefined} media
 * @param {{ preferJapanese?: boolean, includeLogos?: boolean, getMappings?: (opts: { id?: number, idMal?: number }) => Promise<any>, offline?: boolean, fetchImpl?: typeof fetch, isPadded?: ((url: string) => Promise<boolean> | boolean) | null, isDarkLogo?: ((url: string) => Promise<boolean> | boolean) | null }} [o]
 */
export async function getHeroArtwork (media, { preferJapanese = false, includeLogos = true, getMappings = null, offline = false, fetchImpl, isPadded, isDarkLogo: isDarkLogoOpt } = {}) {
  const id = Number(media?.id)
  if (!Number.isSafeInteger(id) || id <= 0) {
    return { logo: null, altLogo: null, logoLang: null, altLogoLang: null, backdrop: null, tmdbBackdrop: null, tmdbBackdrops: [], paddedTmdbBackdrops: [], tvdbBackdrop: null }
  }
  const customFetch = typeof fetchImpl === 'function'
  const tmdb = offline
    ? (tmdbCache.get(id)?.data || null)
    : await fetchTmdbImages(media, { fetchImpl: customFetch ? fetchImpl : fetch, bypassCache: customFetch })
  const { primaryCandidates, altCandidates, logoLang, altLogoLang } = includeLogos
    ? pickLogoCandidateLists(tmdb?.logos, { preferJapanese })
    : { primaryCandidates: [], altCandidates: [], logoLang: null, altLogoLang: null }
  const rankedTmdb = pickBestBackdrops(tmdb?.backdrops, 6)

  const darkCheck = includeLogos
    ? (typeof isDarkLogoOpt === 'function'
        ? isDarkLogoOpt
        : (!offline && typeof document !== 'undefined' ? probeLogoDarkness : null))
    : null
  const padCheck = typeof isPadded === 'function'
    ? isPadded
    : (!offline && typeof document !== 'undefined' ? probeBackdropPadding : null)

  // Pick the first candidate that isn't dark-on-dark; fall back to #1 if all candidates are dark
  // (so the banner can selectively lift dark ink in place).
  async function pickReadableLogo (candidates) {
    if (!candidates.length) return null
    if (!darkCheck || candidates.length === 1) return candidates[0]
    for (const url of candidates) {
      let dark = false
      try { dark = !!(await darkCheck(url)) } catch { dark = false }
      if (!dark) return url
    }
    return candidates[0]
  }

  // Filter out backdrops with baked-in black/solid sidebars. Stop probing as soon as the top clean one is found.
  async function partitionBackdrops () {
    /** @type {string[]} */
    const clean = []
    /** @type {string[]} */
    const padded = []
    if (padCheck && rankedTmdb.length) {
      let foundClean = false
      for (const url of rankedTmdb) {
        if (foundClean) {
          clean.push(url)
          continue
        }
        let isPad = false
        try { isPad = !!(await padCheck(url)) } catch { isPad = false }
        if (isPad) {
          padded.push(url)
        } else {
          clean.push(url)
          foundClean = true
        }
      }
    } else {
      clean.push(...rankedTmdb)
    }
    return { clean, padded }
  }

  const [primaryLogo, altLogo, { clean: tmdbBackdrops, padded: paddedTmdbBackdrops }] = await Promise.all([
    includeLogos ? pickReadableLogo(primaryCandidates) : Promise.resolve(null),
    includeLogos ? pickReadableLogo(altCandidates) : Promise.resolve(null),
    partitionBackdrops()
  ])
  let logo = primaryLogo

  const tmdbBackdrop = tmdbBackdrops[0] || null
  let tvdbBackdrop = null
  const needsLogoFallback = includeLogos && !logo
  if ((needsLogoFallback || !tmdbBackdrop) && typeof getMappings === 'function') {
    try {
      const mappings = await getMappings({ id, idMal: media?.idMal })
      const tvdb = tvdbArtworkFromMappings(mappings)
      if (needsLogoFallback) logo = tvdb.logo
      tvdbBackdrop = tvdb.backdrop
    } catch {}
  }
  const backdrop = tmdbBackdrop || tvdbBackdrop || paddedTmdbBackdrops[0] || null
  return { logo, altLogo, logoLang, altLogoLang, backdrop, tmdbBackdrop, tmdbBackdrops, paddedTmdbBackdrops, tvdbBackdrop }
}
