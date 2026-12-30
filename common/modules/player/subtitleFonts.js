/**
 * Curated open-source built-in subtitle fonts shipped with Shiro across
 * Desktop (Electron + libmpv), Android Phone, and Android TV.
 *
 * All files live in `common/public/subtitle-fonts/` (single source of truth):
 * - Copied to renderer builds by Webpack (`./subtitle-fonts/*.ttf`) for CSS `@font-face` previews.
 * - Unpacked to `process.resourcesPath/fonts` in packaged Electron builds for `libmpv` `sub-fonts-dir`.
 * - Extracted from Android APK `assets/public/subtitle-fonts/` into `filesDir/fonts` for `libmpv` `sub-fonts-dir`.
 */

export const DEFAULT_SUBTITLE_FONT_ID = 'roboto'
export const DEFAULT_MPV_SUBTITLE_FONT = 'Roboto Medium'
export const BUNDLED_FONT_VALUE_PREFIX = 'builtin:'

export const BUNDLED_SUBTITLE_FONTS = Object.freeze([
  Object.freeze({
    id: 'roboto',
    label: 'Roboto',
    mpvFont: 'Roboto Medium',
    cssFamily: 'ShiroSub-Roboto',
    regularFile: 'Roboto-Medium.ttf',
    italicFile: 'Roboto-MediumItalic.ttf'
  }),
  Object.freeze({
    id: 'gabarito',
    label: 'Gabarito',
    mpvFont: 'Gabarito Medium',
    cssFamily: 'ShiroSub-Gabarito',
    regularFile: 'Gabarito-Medium.ttf',
    italicFile: null
  }),
  Object.freeze({
    id: 'plus-jakarta-sans',
    label: 'Plus Jakarta Sans',
    mpvFont: 'Plus Jakarta Sans SemiBold',
    cssFamily: 'ShiroSub-PlusJakartaSans',
    regularFile: 'PlusJakartaSans-SemiBold.ttf',
    italicFile: 'PlusJakartaSans-SemiBoldItalic.ttf'
  }),
  Object.freeze({
    id: 'open-sans',
    label: 'Open Sans',
    mpvFont: 'Open Sans SemiBold',
    cssFamily: 'ShiroSub-OpenSans',
    regularFile: 'OpenSans-SemiBold.ttf',
    italicFile: 'OpenSans-SemiBoldItalic.ttf'
  }),
  Object.freeze({
    id: 'fira-sans',
    label: 'Fira Sans',
    mpvFont: 'Fira Sans Medium',
    cssFamily: 'ShiroSub-FiraSans',
    regularFile: 'FiraSans-Medium.ttf',
    italicFile: 'FiraSans-MediumItalic.ttf'
  }),
  Object.freeze({
    id: 'nunito',
    label: 'Nunito',
    mpvFont: 'Nunito SemiBold',
    cssFamily: 'ShiroSub-Nunito',
    regularFile: 'Nunito-SemiBold.ttf',
    italicFile: 'Nunito-SemiBoldItalic.ttf'
  }),
  Object.freeze({
    id: 'atkinson-hyperlegible-next',
    label: 'Atkinson Hyperlegible Next',
    mpvFont: 'Atkinson Hyperlegible Next SemiBold',
    cssFamily: 'ShiroSub-AtkinsonHyperlegibleNext',
    regularFile: 'AtkinsonHyperlegibleNext-SemiBold.ttf',
    italicFile: 'AtkinsonHyperlegibleNext-SemiBoldItalic.ttf'
  }),
  Object.freeze({
    id: 'noto-sans',
    label: 'Noto Sans',
    mpvFont: 'Noto Sans SemiBold',
    cssFamily: 'ShiroSub-NotoSans',
    regularFile: 'NotoSans-SemiBold.ttf',
    italicFile: 'NotoSans-SemiBoldItalic.ttf'
  })
])

export const BUNDLED_SUBTITLE_FONT_FILES = Object.freeze(
  BUNDLED_SUBTITLE_FONTS.flatMap((font) => [font.regularFile, font.italicFile].filter(Boolean))
)

export function bundledFontMenuValue (id) {
  return `${BUNDLED_FONT_VALUE_PREFIX}${id}`
}

/**
 * Look up a built-in subtitle font by id, `builtin:<id>` menu value,
 * exact mpv font name (e.g. "Roboto Medium"), or clean display label (e.g. "Roboto").
 */
export function findBundledSubtitleFont (query) {
  if (!query) return null
  if (typeof query === 'object') {
    if (query.bundledId) return findBundledSubtitleFont(query.bundledId)
    return findBundledSubtitleFont(query.mpvFont || query.name || query.family || '')
  }
  const raw = String(query).trim()
  if (!raw) return null
  const stripped = raw.startsWith(BUNDLED_FONT_VALUE_PREFIX)
    ? raw.slice(BUNDLED_FONT_VALUE_PREFIX.length)
    : raw
  const lower = stripped.toLowerCase()
  return BUNDLED_SUBTITLE_FONTS.find((f) =>
    f.id === lower ||
    f.mpvFont.toLowerCase() === lower ||
    f.label.toLowerCase() === lower
  ) || null
}

export function isBundledSubtitleFont (fontOrName) {
  if (!fontOrName) return false
  if (typeof fontOrName === 'object') {
    return Boolean(fontOrName.bundledId && findBundledSubtitleFont(fontOrName.bundledId))
  }
  return Boolean(findBundledSubtitleFont(fontOrName))
}

/**
 * Build a `settings.font` object representing a built-in subtitle font (desktop).
 */
export function createBundledDesktopFontSetting (idOrEntry) {
  const entry = typeof idOrEntry === 'object' ? idOrEntry : findBundledSubtitleFont(idOrEntry)
  if (!entry || entry.id === DEFAULT_SUBTITLE_FONT_ID) return null
  return {
    bundledId: entry.id,
    name: entry.mpvFont,
    family: entry.mpvFont,
    value: entry.id
  }
}

/**
 * Resolve the exact `sub-font` string to pass to libmpv on Desktop or Android.
 */
export function resolveMpvSubtitleFont ({ isAndroid = false, androidSubtitleFont = '', font = null } = {}) {
  if (isAndroid) {
    const raw = String(androidSubtitleFont || '').trim()
    if (!raw) return DEFAULT_MPV_SUBTITLE_FONT
    const bundled = findBundledSubtitleFont(raw)
    return bundled ? bundled.mpvFont : raw
  }
  if (!font) return DEFAULT_MPV_SUBTITLE_FONT
  if (typeof font === 'string') {
    const bundled = findBundledSubtitleFont(font)
    return bundled ? bundled.mpvFont : (font.trim() || DEFAULT_MPV_SUBTITLE_FONT)
  }
  if (font.bundledId) {
    const bundled = findBundledSubtitleFont(font.bundledId)
    if (bundled) return bundled.mpvFont
  }
  return String(font.family || font.name || '').trim() || DEFAULT_MPV_SUBTITLE_FONT
}

/**
 * Resolve the CSS `font-family` declaration for Settings dropdown trigger & live Subtitle preview.
 */
export function resolvePreviewFontFamily ({ isAndroid = false, androidSubtitleFont = '', font = null, sanitizeCssName = (s) => String(s || '') } = {}) {
  const defaultBundled = BUNDLED_SUBTITLE_FONTS[0]
  if (isAndroid) {
    const raw = String(androidSubtitleFont || '').trim()
    const bundled = raw ? findBundledSubtitleFont(raw) : defaultBundled
    if (bundled) return `'${bundled.cssFamily}', sans-serif`
    return 'sans-serif'
  }
  if (!font) return `'${defaultBundled.cssFamily}', sans-serif`
  if (font.bundledId) {
    const bundled = findBundledSubtitleFont(font.bundledId)
    if (bundled) return `'${bundled.cssFamily}', sans-serif`
  }
  const safeName = sanitizeCssName(font.name || font.family || '')
  return safeName ? `'lfa-${safeName}', sans-serif` : `'${defaultBundled.cssFamily}', sans-serif`
}

/**
 * Inject `@font-face` rules for all built-in subtitle fonts once per document.
 */
export function ensureBundledSubtitleFontStyles (doc = typeof document !== 'undefined' ? document : null) {
  if (!doc?.head) return
  const styleId = 'shiro-bundled-subtitle-fonts'
  if (doc.getElementById(styleId)) return
  const rules = []
  for (const font of BUNDLED_SUBTITLE_FONTS) {
    rules.push(
      `@font-face { font-family: '${font.cssFamily}'; src: url('./subtitle-fonts/${font.regularFile}') format('truetype'); font-weight: 400 700; font-style: normal; font-display: swap; }`
    )
    if (font.italicFile) {
      rules.push(
        `@font-face { font-family: '${font.cssFamily}'; src: url('./subtitle-fonts/${font.italicFile}') format('truetype'); font-weight: 400 700; font-style: italic; font-display: swap; }`
      )
    }
  }
  const style = doc.createElement('style')
  style.id = styleId
  style.textContent = rules.join('\n')
  doc.head.appendChild(style)
}
