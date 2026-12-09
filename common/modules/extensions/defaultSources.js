/**
 * Default extension repository links pre-added to Shiru on first start, disabled by default.
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

export const ANIME_INDEX_EXTENSION_REPO = 'gh:AitsukiNakuru67/shiru-extensions'

/** @type {readonly string[]} */
export const DEFAULT_EXTENSION_SOURCES = Object.freeze([
  ANIME_INDEX_EXTENSION_REPO
])

/** Cache key in `caches.EXTENSIONS` recording which default source links have already been seeded once. */
export const SEEDED_DEFAULT_SOURCES_KEY = 'seededDefaultSources'

/**
 * Normalize a source URL for matching (trims whitespace and trailing slashes).
 * @param {unknown} url
 * @returns {string}
 */
export function normalizeDefaultSourceUrl (url) {
  return String(url || '').trim().replace(/\/+$/, '')
}

/**
 * Check whether an installed `extensionSources` map already contains any extension from `sourceUrl`.
 * @param {Record<string, any> | null | undefined} extensionSources
 * @param {string} sourceUrl
 * @returns {boolean}
 */
export function hasExtensionFromSource (extensionSources, sourceUrl) {
  const target = normalizeDefaultSourceUrl(sourceUrl)
  if (!target || !extensionSources || typeof extensionSources !== 'object') return false
  for (const ext of Object.values(extensionSources)) {
    if (!ext || typeof ext !== 'object') continue
    const updates = Array.isArray(ext.update) ? ext.update : (ext.update ? [ext.update] : [])
    if (updates.some((u) => normalizeDefaultSourceUrl(u) === target)) return true
  }
  return false
}

/**
 * Compute which default extension source links still need to be seeded once.
 *
 * - Links already listed in `seededSources` are never re-added (respecting user removal).
 * - Links already present in `extensionSources` (e.g. manually added earlier) are marked
 *   in `alreadyPresent` so they can be recorded as seeded without overwriting user state.
 *
 * @param {{
 *   extensionSources?: Record<string, any> | null,
 *   seededSources?: unknown,
 *   defaults?: readonly string[]
 * }} [input]
 * @returns {{ toSeed: string[], alreadyPresent: string[], seededSet: Set<string> }}
 */
export function pendingDefaultSources ({ extensionSources = null, seededSources = null, defaults = DEFAULT_EXTENSION_SOURCES } = {}) {
  const seededSet = new Set(
    (Array.isArray(seededSources) ? seededSources : [])
      .map(normalizeDefaultSourceUrl)
      .filter(Boolean)
  )
  const toSeed = []
  const alreadyPresent = []
  for (const raw of defaults) {
    const url = normalizeDefaultSourceUrl(raw)
    if (!url || seededSet.has(url)) continue
    if (hasExtensionFromSource(extensionSources, url)) alreadyPresent.push(url)
    else toSeed.push(url)
  }
  return { toSeed, alreadyPresent, seededSet }
}
