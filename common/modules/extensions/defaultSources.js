/**
 * Optional default extension repository links offered to signed-in users when not yet installed.
 * Extensions are never auto-shipped or enabled by default.
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

export const ANIME_INDEX_EXTENSION_REPO = 'gh:shiro-extensions/shiro-extensions'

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
 * Return all installed extension keys whose manifest `update` points to `sourceUrl`.
 * @param {Record<string, any> | null | undefined} extensionSources
 * @param {string} sourceUrl
 * @returns {string[]}
 */
export function keysForExtensionSource (extensionSources, sourceUrl) {
  const target = normalizeDefaultSourceUrl(sourceUrl)
  if (!target || !extensionSources || typeof extensionSources !== 'object') return []
  const keys = []
  for (const [key, ext] of Object.entries(extensionSources)) {
    if (!ext || typeof ext !== 'object') continue
    const updates = Array.isArray(ext.update) ? ext.update : (ext.update ? [ext.update] : [])
    if (updates.some((u) => normalizeDefaultSourceUrl(u) === target)) keys.push(key)
  }
  return keys
}

/**
 * Check whether an installed `extensionSources` map already contains any extension from `sourceUrl`.
 * @param {Record<string, any> | null | undefined} extensionSources
 * @param {string} sourceUrl
 * @returns {boolean}
 */
export function hasExtensionFromSource (extensionSources, sourceUrl) {
  return keysForExtensionSource(extensionSources, sourceUrl).length > 0
}

/**
 * Decide whether to show the post-login popup offering to install/enable the optional extension.
 *
 * - Never shown while logged out.
 * - Shown after the user logs in for the first time, and on later sessions too if they still
 *   have not installed that extension yet.
 * - Suppressed once an extension from `sourceUrl` is installed, when Shiro's custom index source
 *   is active (R26 conflict), while the first-launch wizard is open, while offline, or after the
 *   user dismissed it for the current session.
 *
 * @param {{
 *   isLoggedIn?: boolean,
 *   extensionSources?: Record<string, any> | null,
 *   shiroSourceActive?: boolean,
 *   firstLaunchOpen?: boolean,
 *   dismissedThisSession?: boolean,
 *   offline?: boolean,
 *   sourceUrl?: string
 * }} [input]
 * @returns {boolean}
 */
export function shouldPromptDefaultExtension ({
  isLoggedIn = false,
  extensionSources = null,
  shiroSourceActive = false,
  firstLaunchOpen = false,
  dismissedThisSession = false,
  offline = false,
  sourceUrl = ANIME_INDEX_EXTENSION_REPO
} = {}) {
  if (!isLoggedIn) return false
  if (shiroSourceActive) return false
  if (firstLaunchOpen) return false
  if (dismissedThisSession) return false
  if (offline) return false
  if (hasExtensionFromSource(extensionSources, sourceUrl)) return false
  return true
}

/**
 * Build the empty-state message when a user tries to search for an episode without an active source extension.
 *
 * - Logged out: tells the user they need an extension without directly pointing them to it
 *   (no repository URL, no extension name, no "Open Extensions" button, no "Settings -> Extensions" pointer).
 * - Logged in: explains that no media source extension is active and enables direct actions.
 *
 * @param {{ isLoggedIn?: boolean, hasDefaultInstalled?: boolean, shiroSourceActive?: boolean }} [input]
 * @returns {{ lines: string[], showActions: boolean, offerDefaultInstall: boolean }}
 */
export function noExtensionSearchState ({ isLoggedIn = false, hasDefaultInstalled = false, shiroSourceActive = false } = {}) {
  if (!isLoggedIn) {
    return {
      lines: [
        'An extension is required to search for episodes.',
        'Install a media source extension to search online, or play files from your local library or media server.'
      ],
      showActions: false,
      offerDefaultInstall: false
    }
  }
  return {
    lines: [
      'No media source extension is active.',
      'Enable an extension to search for episodes, or play files from your local library or media server.'
    ],
    showActions: true,
    offerDefaultInstall: !hasDefaultInstalled && !shiroSourceActive
  }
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
