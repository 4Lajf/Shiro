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
 * The value a setting has: the stored one while it fits the setting as the extension describes it now, else the default. An update (or an
 * older version again) can bring a setting, or give one another type or other choices.
 *
 * @param {Record<string, any>} setting
 * @param {unknown} stored
 * @param {unknown} [fallback]
 */
export function extensionSettingValue (setting, stored, fallback = setting?.default ?? null) {
  if (stored === undefined || stored === null) return fallback
  const isChoice = (value) => (Array.isArray(setting?.options) ? setting.options : []).some((option) => option?.value === value || String(option?.value).slice(0, 100) === value)
  if (setting?.type === 'text') return typeof stored === 'string' ? stored : fallback
  if (setting?.type === 'toggle') return typeof stored === 'boolean' ? stored : fallback
  if (setting?.type === 'dropdown') return isChoice(stored) ? stored : fallback
  if (setting?.type === 'multiselect') {
    if (!Array.isArray(stored)) return fallback
    const left = stored.filter(isChoice)
    return left.length || !stored.length ? left : fallback
  }
  return stored
}

/**
 * Determine whether Shiro should automatically open setup for an extension.
 *
 * - Never opens for extensions without a `setup` block or when disabled.
 * - Extensions that declare a supported `localIndex` auto-download and wire their local index
 *   in the background without popping up a blocking setup modal.
 * - For extensions without a supported `localIndex` (e.g. non-index extensions with required setup fields),
 *   opens once when `setupDone` is not yet true and at least one primary field exists.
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
  if (hasLocalIndex) return false
  if (spec.fields.length === 0) return false

  return extensionState.setupDone !== true
}

/**
 * True when `url` points to Shiro's own local loopback server (any port or the given port).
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
 * True when `url` matches an explicitly saved external/custom index server URL (including an
 * external standalone `anime-release-index` process running on `http://127.0.0.1:8787`).
 *
 * @param {unknown} url
 * @param {unknown} remoteIndexUrl
 * @returns {boolean}
 */
export function isExplicitExternalIndexUrl (url, remoteIndexUrl) {
  const a = String(url || '').trim().replace(/\/+$/, '')
  const b = String(remoteIndexUrl || '').trim().replace(/\/+$/, '')
  return Boolean(a && b && a === b)
}

/**
 * True when `url` is Shiro's auto-wired capability-scoped PC Remote Host index proxy URL
 * (`http(s)://<pc-host>:<port>/remote/v1/index/<hex-token>`). Used on Android TV (where
 * embedded local index is off per R528) so Shiro can update or clear its managed proxy URL
 * when the paired PC changes IP/Tailscale or goes offline, without ever touching a user's
 * manually entered custom external server URL.
 *
 * @param {unknown} url
 * @returns {boolean}
 */
export function isManagedRemoteIndexUrl (url) {
  const text = String(url || '').trim()
  if (!text) return false
  try {
    const u = new URL(text)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    return /^\/remote\/v1\/index\/[0-9a-f]{16,64}\/?$/i.test(u.pathname)
  } catch {
    return false
  }
}

/**
 * Return the `indexUrl`-like setting key for an extension that supports querying a Shiro
 * search index server (either via `setup.localIndex.indexSetting` or an explicit `indexUrl`
 * entry in `extension.settings`, including older Release Matcher manifests like 1.2.69).
 *
 * @param {Record<string, any> | null | undefined} extension
 * @returns {string}
 */
export function getExtensionIndexSettingKey (extension) {
  const fromSpec = getExtensionSetupSpec(extension)?.localIndex?.indexSetting
  if (fromSpec) return fromSpec
  const list = Array.isArray(extension?.settings) ? extension.settings : []
  const match = list.find((s) => s && typeof s.key === 'string' && s.key === 'indexUrl')
  return match ? 'indexUrl' : ''
}

/**
 * Strict SSRF-safe allowlist for extension worker fetches targeting a trusted local/LAN
 * Shiro search index (either the paired PC's `/remote/v1/index/<token>` proxy or a
 * configured standalone `anime-release-index` server).
 *
 * Returns `true` ONLY when:
 * 1. `requestUrl` matches the exact protocol, origin, and path prefix of one of `allowedBases`.
 * 2. `requestUrl` contains no credentials and no path traversal segments.
 * 3. The remaining subpath + HTTP method match the read/search index endpoints only
 *    (`GET`/`HEAD` for `/health.json`, `/site.json`, `/index.json`, `/anime/anilist/<id>(/<ep>).(json|stream)`,
 *    or `POST` for `/requests`).
 *
 * All other private/LAN URLs (including `/remote/v1/*` admin endpoints on the same PC) return `false`.
 *
 * @param {unknown} requestUrl
 * @param {string | string[]} allowedBases
 * @param {string} [method='GET']
 * @returns {boolean}
 */
export function isAllowedExtensionIndexRequest (requestUrl, allowedBases, method = 'GET') {
  const rawReq = String(requestUrl || '').trim()
  if (!rawReq) return false
  let reqUrl
  try { reqUrl = new URL(rawReq) } catch { return false }
  if (reqUrl.protocol !== 'http:' && reqUrl.protocol !== 'https:') return false
  if (reqUrl.username || reqUrl.password) return false

  const m = String(method || 'GET').toUpperCase()
  const bases = Array.isArray(allowedBases) ? allowedBases : [allowedBases]

  for (const rawBase of bases) {
    const baseText = String(rawBase || '').trim()
    if (!baseText) continue
    let baseUrl
    try { baseUrl = new URL(baseText) } catch { continue }
    if (baseUrl.protocol !== reqUrl.protocol || baseUrl.origin !== reqUrl.origin) continue
    const basePath = baseUrl.pathname.replace(/\/+$/, '')
    if (basePath && reqUrl.pathname !== basePath && !reqUrl.pathname.startsWith(`${basePath}/`)) continue
    const subPath = basePath ? reqUrl.pathname.slice(basePath.length) : reqUrl.pathname
    if (!subPath || subPath.includes('..') || subPath.includes('\\')) continue
    if (m === 'POST' && (subPath === '/requests' || subPath === '/rank' || subPath === '/rank/stream')) return true
    if (m === 'GET' || m === 'HEAD') {
      if (subPath === '/health.json' || subPath === '/site.json' || subPath === '/index.json') return true
      if (/^\/anime\/anilist\/[0-9]{1,9}(?:\/[A-Za-z0-9._-]{1,40})?\.(?:json|stream)$/.test(subPath)) return true
    }
  }
  return false
}

export const WORKER_INDEX_BRIDGE_HOST = 'shiro-remote-index.localhost'
export const WORKER_INDEX_BRIDGE_ORIGIN = `http://${WORKER_INDEX_BRIDGE_HOST}`

function isLoopbackHttpUrl (raw) {
  try {
    const u = new URL(String(raw || '').trim())
    if (u.protocol !== 'http:') return false
    const h = u.hostname.toLowerCase()
    return h === 'localhost' || h.endsWith('.localhost') || /^127\.\d+\.\d+\.\d+$/.test(h) || h === '[::1]' || h === '::1'
  } catch {
    return false
  }
}

/**
 * Map a non-loopback cleartext HTTP LAN/Tailscale index base URL (such as a paired Shiro PC
 * `/remote/v1/index/<token>` proxy or LAN standalone `anime-release-index` server) onto the
 * virtual `http://shiro-remote-index.localhost` bridge origin when handing settings to an
 * extension worker. This satisfies extension URL validators that only allow HTTPS or
 * `*.localhost` over HTTP (e.g. Release Matcher 1.2.69) and avoids Android WebView Mixed-Content
 * blocks inside `blob:https://localhost` workers.
 *
 * @param {unknown} rawUrl
 * @returns {string}
 */
export function toWorkerBridgedIndexUrl (rawUrl) {
  const s = String(rawUrl || '').trim()
  if (!s) return ''
  try {
    const u = new URL(s)
    if (u.protocol === 'http:' && !isLoopbackHttpUrl(s)) {
      return WORKER_INDEX_BRIDGE_ORIGIN
    }
    return s
  } catch {
    return s
  }
}

/**
 * Resolve and authorize an extension worker fetch URL against configured local/LAN search index
 * bases. Rewrites virtual `http://shiro-remote-index.localhost/<subpath>` bridge requests back to
 * the real configured HTTP LAN/Tailscale index base, then validates the resolved target with
 * `isAllowedExtensionIndexRequest`. Returns the real target URL string when allowed, or `null`.
 *
 * @param {unknown} requestUrl
 * @param {string | string[]} allowedBases
 * @param {string} [method='GET']
 * @returns {string | null}
 */
export function resolveWorkerBridgedIndexUrl (requestUrl, allowedBases, method = 'GET') {
  const rawReq = String(requestUrl || '').trim()
  if (!rawReq) return null
  let reqUrl
  try { reqUrl = new URL(rawReq) } catch { return null }

  const bases = (Array.isArray(allowedBases) ? allowedBases : [allowedBases])
    .map((b) => String(b || '').trim())
    .filter(Boolean)

  if (reqUrl.origin === WORKER_INDEX_BRIDGE_ORIGIN) {
    if (reqUrl.username || reqUrl.password) return null
    const lanBase = bases.find((b) => {
      try {
        const u = new URL(b)
        return u.protocol === 'http:' && !isLoopbackHttpUrl(b)
      } catch {
        return false
      }
    })
    if (!lanBase) return null
    const subPath = reqUrl.pathname || '/'
    if (subPath.includes('..') || subPath.includes('\\')) return null
    const candidate = `${lanBase.replace(/\/+$/, '')}${subPath.startsWith('/') ? subPath : `/${subPath}`}${reqUrl.search || ''}`
    return isAllowedExtensionIndexRequest(candidate, bases, method) ? candidate : null
  }

  return isAllowedExtensionIndexRequest(rawReq, bases, method) ? rawReq : null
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
    const explicitFieldUrl = Object.prototype.hasOwnProperty.call(fieldValues || {}, idxKey)
      ? String(fieldValues[idxKey] || '').trim()
      : ''
    if (enableLocalIndex && localUrl) {
      next[idxKey] = localUrl
    } else if (!enableLocalIndex && !explicitFieldUrl) {
      const existing = next[idxKey]
      if (isOwnLocalIndexUrl(existing, previousLocalPort) || isOwnLocalIndexUrl(existing, localIndexSpec.defaultPort)) {
        next[idxKey] = ''
      }
    }
  }

  return next
}
