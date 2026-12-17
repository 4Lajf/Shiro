/**
 * Pure gating, formatting, and settings-patch helpers for extension first-time setup
 * and embedded local-index acceleration.
 *
 * Pure and import-free so plain-Node selftests cover it directly.
 */

const DEFAULT_PORT = 8787

/**
 * Validate a local TCP port, falling back to `fallback`.
 * @param {unknown} port
 * @param {number} [fallback=8787]
 * @returns {number}
 */
export function normalizeLocalIndexPort (port, fallback = DEFAULT_PORT) {
  const n = Number(port)
  if (Number.isInteger(n) && n >= 1024 && n <= 65535) return n
  return fallback
}

/**
 * Format a ballpark speed comparison string like `~10s → ~0.5s`.
 * @param {{ liveSeconds?: number, indexedSeconds?: number } | null | undefined} localIndex
 * @returns {string}
 */
export function formatSpeedBallpark (localIndex) {
  const live = Number(localIndex?.liveSeconds) > 0 ? Number(localIndex.liveSeconds) : 10
  const fast = Number(localIndex?.indexedSeconds) > 0 ? Number(localIndex.indexedSeconds) : 0.5
  const fmt = (n) => (Number.isInteger(n) ? `${n}s` : `${Number(n.toFixed(1))}s`)
  return `~${fmt(live)} → ~${fmt(fast)}`
}

/**
 * Extract and normalize an extension's optional `setup` specification from its manifest entry.
 * Returns `null` when the extension does not declare a setup flow.
 *
 * @param {Record<string, any> | null | undefined} extension
 */
export function getExtensionSetupSpec (extension) {
  if (!extension || typeof extension !== 'object') return null
  const raw = extension.setup
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null

  const allSettings = Array.isArray(extension.settings) ? extension.settings : []
  const byKey = new Map(allSettings.filter((s) => s && typeof s.key === 'string').map((s) => [s.key, s]))

  const requestedKeys = Array.isArray(raw.fields) ? raw.fields : []
  const fields = requestedKeys
    .map((k) => byKey.get(String(k)))
    .filter(Boolean)
  const primaryKeys = new Set(fields.map((f) => f.key))
  const advancedFields = allSettings.filter((s) => s && typeof s.key === 'string' && !primaryKeys.has(s.key))

  let localIndex = null
  if (raw.localIndex && typeof raw.localIndex === 'object' && !Array.isArray(raw.localIndex)) {
    const li = raw.localIndex
    localIndex = {
      sourcesSetting: typeof li.sourcesSetting === 'string' && li.sourcesSetting.trim() ? li.sourcesSetting.trim() : 'sourcesUrl',
      sourcesUrl: typeof li.sourcesUrl === 'string' ? li.sourcesUrl.trim() : '',
      indexSetting: typeof li.indexSetting === 'string' && li.indexSetting.trim() ? li.indexSetting.trim() : 'indexUrl',
      defaultPort: normalizeLocalIndexPort(li.defaultPort, DEFAULT_PORT),
      sizeMb: Number(li.sizeMb) > 0 ? Math.round(Number(li.sizeMb)) : 210,
      episodeCount: Number(li.episodeCount) > 0 ? Math.round(Number(li.episodeCount)) : 63600,
      liveSeconds: Number(li.liveSeconds) > 0 ? Number(li.liveSeconds) : 10,
      indexedSeconds: Number(li.indexedSeconds) > 0 ? Number(li.indexedSeconds) : 0.5
    }
  }

  if (!fields.length && !advancedFields.length && !localIndex) return null

  const name = String(extension.name || extension.id || 'Extension').trim()
  return {
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : `${name} setup`,
    subtitle: typeof raw.subtitle === 'string' && raw.subtitle.trim() ? raw.subtitle.trim() : 'Choose how this extension searches before you start.',
    fields,
    advancedFields,
    localIndex
  }
}

/**
 * Determine whether Shiru should automatically open setup for an extension.
 *
 * - Never opens for extensions without a `setup` block or when disabled.
 * - On explicit enable (`onEnable: true`) for an extension with a supported `localIndex`,
 *   prompts whenever the search index is not yet downloaded (or downloading) on this device,
 *   even if the user previously skipped or finished setup without downloading it.
 * - Never auto-prompts to download the local index when it is already downloaded (`seedReady`)
 *   or currently downloading (`seedImporting`).
 * - On passive/startup checks (`onEnable: false`), opens only when `setupDone` is not yet true.
 *
 * @param {Record<string, any> | null | undefined} extension
 * @param {Record<string, any> | null | undefined} extensionState
 * @param {{
 *   onEnable?: boolean,
 *   localIndexSupported?: boolean,
 *   seedReady?: boolean,
 *   seedImporting?: boolean
 * }} [options]
 * @returns {boolean}
 */
export function shouldPromptExtensionSetup (extension, extensionState, options = {}) {
  const spec = getExtensionSetupSpec(extension)
  if (!spec) return false
  if (!extensionState || typeof extensionState !== 'object') return false
  if (!extensionState.enabled) return false

  const hasLocalIndex = !!spec.localIndex && options.localIndexSupported !== false
  if (!hasLocalIndex && spec.fields.length === 0) return false

  const indexReady = Boolean(options.seedReady)
  const indexDownloading = Boolean(options.seedImporting)

  if (hasLocalIndex) {
    if (indexReady || indexDownloading) return false
    if (options.onEnable) return true
  }

  return extensionState.setupDone !== true
}

/**
 * True when `url` points to Shiru's own local loopback server (any port or the given port).
 * Used to avoid clobbering a user's manually configured remote server URL when turning off local index.
 *
 * @param {unknown} url
 * @param {number} [port]
 * @returns {boolean}
 */
export function isOwnLocalIndexUrl (url, port) {
  const text = String(url || '').trim()
  if (!text) return false
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:') return false
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return false
    if (port !== undefined) return Number(u.port || 80) === Number(port)
    return true
  } catch {
    return false
  }
}

/**
 * Build the updated extension `settings` record after completing or skipping setup.
 *
 * @param {Record<string, any> | null | undefined} currentSettings
 * @param {{
 *   action: 'save' | 'skip',
 *   fieldValues?: Record<string, any>,
 *   localIndexSpec?: { indexSetting: string, defaultPort: number } | null,
 *   enableLocalIndex?: boolean,
 *   localUrl?: string,
 *   previousLocalPort?: number
 * }} input
 * @returns {Record<string, any>}
 */
export function buildExtensionSetupSettings (currentSettings, {
  action,
  fieldValues = {},
  localIndexSpec = null,
  enableLocalIndex = false,
  localUrl = '',
  previousLocalPort
}) {
  const next = { ...(currentSettings && typeof currentSettings === 'object' ? currentSettings : {}) }
  if (action !== 'save') return next

  for (const [k, v] of Object.entries(fieldValues || {})) {
    next[k] = v
  }

  if (localIndexSpec?.indexSetting) {
    const idxKey = localIndexSpec.indexSetting
    if (enableLocalIndex && localUrl) {
      next[idxKey] = localUrl
    } else if (!enableLocalIndex) {
      const existing = next[idxKey]
      if (isOwnLocalIndexUrl(existing, previousLocalPort) || isOwnLocalIndexUrl(existing, localIndexSpec.defaultPort)) {
        next[idxKey] = ''
      }
    }
  }

  return next
}
