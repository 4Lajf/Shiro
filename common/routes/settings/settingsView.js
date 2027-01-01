/**
 * Pure state and scroll-spy helpers for Settings' default curated single-scroll view
 * and its full Advanced settings view.
 */

export const SIMPLE_SECTION_KEYS = Object.freeze([
  'player',
  'client',
  'interface',
  'extensions',
  'releases',
  'seasonal',
  'app'
])

/** Tabs that exist only in the full Advanced settings view. */
const ADVANCED_ONLY_TAB_NAMES = new Set(['changelog'])

/**
 * The address encrypted site lookups go to. An empty field is the service its placeholder names; one that cannot be used (only
 * https:// can) is replaced by that service too, so the switch never says On while lookups are open.
 *
 * @param {unknown} address what the viewer entered
 * @param {string} standard the service used otherwise
 * @returns {{ address: string, isUsable: boolean }}
 */
export function encryptedLookup (address, standard) {
  const text = String(address ?? '').trim()
  if (!text) return { address: standard, isUsable: true }
  try {
    if (new URL(text).protocol === 'https:') return { address: text, isUsable: true }
  } catch {}
  return { address: standard, isUsable: false }
}

/**
 * Parse a requested Settings tab string, supporting an optional `:advanced` suffix
 * (e.g. `'Seasonal:advanced'` when another screen deep-links to an advanced-only
 * section like Usenet).
 *
 * @param {string} [requestedTabName]
 * @returns {{ name: string, forceAdvanced: boolean }}
 */
export function parseRequestedTab (requestedTabName = '') {
  const raw = String(requestedTabName || '').trim()
  if (!raw) return { name: '', forceAdvanced: false }
  const match = raw.match(/^(.*):advanced$/i)
  if (match) return { name: match[1].trim(), forceAdvanced: true }
  return { name: raw, forceAdvanced: false }
}

/**
 * Decide whether Settings opens directly in the Advanced (full) view.
 * Defaults to the curated single-scroll view unless the user opted into
 * Advanced view by default or another screen explicitly asked for an advanced-only tab.
 *
 * @param {Record<string, any> | null | undefined} settingsObj
 * @param {string} [requestedTabName]
 * @returns {boolean}
 */
export function resolveInitialAdvancedView (settingsObj, requestedTabName = '') {
  if (settingsObj?.advancedSettingsDefault === true) return true
  const { name, forceAdvanced } = parseRequestedTab(requestedTabName)
  if (forceAdvanced) return true
  const req = name.toLowerCase()
  if (req && ADVANCED_ONLY_TAB_NAMES.has(req)) return true
  return false
}

/**
 * Map a requested Settings tab display name (e.g. 'Client', 'Seasonal', 'Download choice')
 * or section key to one of the scrollable section keys in the default view.
 *
 * @param {string} requestedTabName
 * @param {Record<string, { name: string }>} groups
 * @returns {string | null}
 */
export function requestedTabToSectionKey (requestedTabName, groups) {
  const needle = parseRequestedTab(requestedTabName).name.toLowerCase()
  if (!needle) return null
  if (SIMPLE_SECTION_KEYS.includes(needle)) return needle
  if (groups && typeof groups === 'object') {
    for (const key of SIMPLE_SECTION_KEYS) {
      const name = String(groups[key]?.name || '').trim().toLowerCase()
      if (name && name === needle) return key
    }
  }
  return null
}

/**
 * Pick which section is active for a single scrollable settings container.
 *
 * @param {number} scrollTop
 * @param {number} clientHeight
 * @param {number} scrollHeight
 * @param {Array<{ key: string, top: number }>} sections Ordered top-to-bottom section offsets relative to scrollTop.
 * @param {number} [threshold=96]
 * @returns {string | null}
 */
export function computeActiveSection (scrollTop, clientHeight, scrollHeight, sections, threshold = 96) {
  if (!Array.isArray(sections) || sections.length === 0) return null
  const top = Math.max(0, Number(scrollTop) || 0)
  const height = Math.max(0, Number(clientHeight) || 0)
  const total = Math.max(0, Number(scrollHeight) || 0)

  if (top <= 8) return sections[0].key
  if (total > height && height > 0 && top + height >= total - 24) {
    return sections[sections.length - 1].key
  }

  let active = sections[0].key
  const cutoff = top + threshold
  for (let i = 0; i < sections.length; i++) {
    if (sections[i].top <= cutoff) active = sections[i].key
    else break
  }
  return active
}
