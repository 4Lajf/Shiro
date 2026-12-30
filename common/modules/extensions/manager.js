import { getRandomInt, createDeferred } from '@/modules/util.js'
import { status, printError } from '@/modules/networking.js'
import is_ip_private from '@rockinchaos/private-ip'
import { cache, caches } from '@/modules/cache.js'
import { settings } from '@/modules/settings.js'
import { SUPPORTS } from '@/modules/support.js'
import { writable } from 'simple-store-svelte'
import { toast } from 'svelte-sonner'
import equal from 'fast-deep-equal/es6'
import { extensionPins } from '@/modules/extensions/extensionPins.js'
import { wrap } from 'comlink'
import { parse } from 'tldts'
import Debug from 'debug'
import { SHIRO_SOURCE_KEY } from '@/modules/extensions/shiroSource.js'
import { isAllowedExtensionIndexRequest, getExtensionIndexSettingKey, toWorkerBridgedIndexUrl, resolveWorkerBridgedIndexUrl } from '@/modules/extensions/extensionSetup.js'
import { remoteHostIndexUrl } from '@/modules/remoteServer/client.js'
import {
  ANIME_INDEX_EXTENSION_REPO,
  DEFAULT_EXTENSION_SOURCES,
  SEEDED_DEFAULT_SOURCES_KEY,
  hasExtensionFromSource,
  keysForExtensionSource,
  normalizeDefaultSourceUrl,
  pendingDefaultSources
} from '@/modules/extensions/defaultSources.js'
const debug = Debug('ui:extension-manager')

/** @type {RegExp} */
export const CUSTOM_SCHEMES = /^(gh|npm):/
/** @type {RegExp} */
export const VALID_SCHEMES = /^(https?:|gh:|npm:|file:|extension:)/

/**
 * Creates and returns a new Web Worker instance for the given extension source.
 *
 * @param {object} source The extension source object.
 * @returns {Worker} The created worker instance.
 */
function createWorker(source) {
  return new Worker(new URL('@/modules/extensions/worker.js', import.meta.url), { type: 'module', name: getKey(source) })
}

/**
 * Gets an identifier for grouping extensions with the same manifest locations.
 *
 * @param {object} extension The extension metadata.
 * @returns {string} The serialized manifest locations.
 */
const sourceId = extension => JSON.stringify(sourceUrls(extension))

/**
 * Gets an extension's local manifest location or remote update URLs.
 *
 * @param {object} extension The extension metadata.
 * @returns {string[]} The manifest locations in fallback order.
 */
const sourceUrls = extension => [extension?.locale || extension?.update].flat().filter(Boolean)

/**
 * Gets the extension's code URLs, resolving relative paths against its source location.
 *
 * @param {object} extension The extension metadata.
 * @returns {string[]} The code URLs in fallback order.
 */
const getMainUrls = extension => [extension?.main].flat().map(main => !main || VALID_SCHEMES.test(main) ? main : `${extension?.locale || [extension?.update].flat()[0]}/${main}`)

/**
 * Converts a GitHub or npm source URL to its esm.sh manifest URL.
 * Appends index.json when the source does not name a JSON file.
 *
 * @param {string} url The source URL using the gh: or npm: protocol.
 * @returns {string} The esm.sh manifest URL.
 */
function getEsmManifestUrl(url) {
  const { protocol, pathname, search } = new URL(url)
  const base = `https://esm.sh${protocol === 'gh:' ? '/gh' : ''}/${pathname}`
  return `${/\.json$/i.test(pathname) ? base : `${base.replace(/\/$/, '')}/index.json`}${search}`
}

/**
 * Converts a GitHub or npm module URL to its esm.sh entry URL.
 *
 * @param {string} url The module URL using the gh: or npm: protocol.
 * @returns {string} The esm.sh module URL.
 */
function getEsmModuleUrl(url) {
  const { protocol, pathname, search } = new URL(url)
  return `https://esm.sh${protocol === 'gh:' ? '/gh' : ''}/${pathname}${search}`
}

/**
 * Resolves an unpinned `gh:owner/repo[/path]` URL to `raw.githubusercontent.com/.../HEAD/...`
 * so update checks bypass esm.sh's immutable edge cache. Returns null for pinned `@ref` or non-`gh:` URLs.
 *
 * @param {string} url
 * @param {boolean} [isManifest=false]
 * @returns {string|null}
 */
function getRawGithubUrl(url, isManifest = false) {
  try {
    const { protocol, pathname } = new URL(url)
    if (protocol !== 'gh:') return null
    const parts = pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
    if (parts.length < 2) return null
    const [owner, repo, ...rest] = parts
    if (repo.includes('@')) return null
    const file = rest.length
      ? (isManifest && !/\.json$/i.test(rest[rest.length - 1]) ? `${rest.join('/')}/index.json` : rest.join('/'))
      : (isManifest ? 'index.json' : '')
    if (!file) return null
    return `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${file}`
  } catch {
    return null
  }
}

/**
 * Gets the unique cache key for a source.
 *
 * @param {object} source The source object.
 * @returns {string}
 */
export const getKey = (source) => (source?.locale || [source?.update]?.flat()?.[0]) + '/' + source?.id

/**
 * Checks if the url is a Windows, Linux, or macOS file path.
 *
 * @param {string} url
 * @returns {boolean}
 */
export const isLocalPath = url => !url.includes(':') || /^[A-Za-z]:[/\\]/.test(url)

/**
 * Normalizes a local file path or file: URL to the extension:// protocol convention.
 *
 * @param {string} url The URL or path to normalize.
 * @returns {string} The normalized URL.
 */
export const normalizeUrl = url => isLocalPath(url) || url.startsWith('file:') ? `extension://${url.replace(/^file:(?!\/{3})/, '').replace(/^file:\/+/, '').replace(/\\/g, '/').replace(/^\/+/, '')}` : url

/**
 * Ignores esm.sh generated provenance banner when comparing module code.
 *
 * @param {string} code The downloaded or cached module code.
 * @returns {string} The code used for change detection.
 */
const comparableCode = code => code.replace(/^\/\* esm\.sh - [^\r\n]* \*\/\r?\n/, '')

/**
 * Gets a code cache key tied to an extension's version and main URLs.
 *
 * @param {string} key The extension key.
 * @param {object} extension The extension metadata.
 * @returns {string} The version-specific code cache key.
 */
const getCodeCacheKey = (key, extension) => `${key}:${extension.version}`

/**
 * Reads cached code for an extension's current version and main URLs, ignoring expiry.
 *
 * @param {object} extension The extension metadata.
 * @returns {Promise<string|null>} Non-empty cached code, or null if unavailable.
 */
async function getCachedCode(extension) {
  const code = await cache.cachedEntry(caches.EXTENSIONS, getCodeCacheKey(getKey(extension), extension), true)
  return typeof code === 'string' && code.trim() ? code : null
}

/**
 * Persists code under its version-specific cache key before an update can be committed.
 *
 * @param {object} extension The extension metadata.
 * @param {string} code The extension's JavaScript code.
 * @returns {Promise<void>} Resolves when the code has been saved.
 */
async function cacheCode(extension, code) {
  await cache.write(caches.EXTENSIONS, getCodeCacheKey(getKey(extension), extension), {
    data: code,
    expiry: Date.now() + getRandomInt(7, 14) * 24 * 60 * 60 * 1_000,
    cachedAt: Date.now()
  })
}

/**
 * Removes obsolete code versions and the legacy code cache entry.
 *
 * @param {string} key The extension key whose cached code should be pruned.
 * @param {string} [current] The version-specific cache key to retain, if any.
 * @returns {void}
 */
function deleteCode(key, current) {
  for (const cacheKey of Object.keys(cache.extensions.value)) {
    if (cacheKey.startsWith(`${key}:`) && cacheKey !== current) cache.deleteEntry(caches.EXTENSIONS, cacheKey).catch(error => debug('Failed to delete obsolete extension code:', error))
  }
}

/**
 * Resolves relative 'main' and 'update' URLs in a manifest against the source URL it was loaded from.
 * If no manifest is provided, resolves a single URL string against the base instead.
 *
 * @param {object[]|string} manifest The parsed manifest array, or a single URL string to resolve.
 * @param {string} sourceUrl The URL the manifest was fetched from.
 * @returns {object[]|string} The manifest with resolved URLs, or the resolved URL string.
 */
function resolveUrl(manifest, sourceUrl) {
  const normalizedSource = normalizeUrl(sourceUrl)
  const baseDir = normalizedSource.startsWith('extension://') || CUSTOM_SCHEMES.test(normalizedSource) ? normalizedSource : normalizedSource.endsWith('/') ? normalizedSource : normalizedSource.replace(/\/[^/]*\.json(\?.*)?$/, '/').replace(/\/[^/]*$/, '/')
  const collapse = (path) => {
    const match = path.match(/^([a-z]+:\/\/|[a-z]+:)/i)
    const prefix = match ? match[0] : ''
    const out = []
    for (const part of path.slice(prefix.length).split('/')) {
      if (part === '..') out.pop()
      else if (part !== '.' && part !== '') out.push(part)
    }
    return prefix + out.join('/')
  }
  const join = (base, relative) => collapse((base.endsWith('/') ? base : base + '/') + relative)
  const resolve = url => {
    if (!url || VALID_SCHEMES.test(url)) return url
    try {
      const relative = url.startsWith('./') ? url.slice(2) : url
      if (normalizedSource.startsWith('extension://') || CUSTOM_SCHEMES.test(normalizedSource)) {
        if (url === '.') return baseDir.replace(/\/$/, '')
        return join(baseDir, relative)
      }
      if (url === '.') return baseDir.replace(/\/$/, '')
      return new URL(relative, baseDir).href
    } catch {
      return url
    }
  }
  if (typeof manifest === 'string') return resolve(manifest)
  if (Array.isArray(manifest)) {
    for (const entry of manifest) {
      if (!entry) continue
      const resolveMain = entry.locale ? url => (!url || VALID_SCHEMES.test(url)) ? url : join(entry.locale, url.startsWith('./') ? url.slice(2) : url) : resolve
      if (entry.update) entry.update = Array.isArray(entry.update) ? entry.update.map(resolve) : resolve(entry.update)
      if (entry.main) entry.main = Array.isArray(entry.main) ? entry.main.map(resolveMain) : resolveMain(entry.main)
    }
  }
  return manifest
}

/**
 * Fetches and validates an extension manifest from a given URL.
 * Supports 'gh:', 'npm:', 'file:', 'extension:', and 'http(s)' protocols.
 *
 * @param {string|string[]} urls The manifest URLs or file paths in fallback order.
 * @param {boolean} updateCheck If the reason for getting the manifest is to check for updates.
 * @returns {Promise<object[]|null>} A parsed manifest array or null on error.
 */
const HAS_MODULE_IMPORT_RX = /(?:^|[;}\n])\s*(?:import\b|export\s*(?:\*|\{)[^'"]*from\s*['"])|\bimport\s*\(/

const LOCAL_SCHEME_RX = /^(?:file:|extension:)/i
const ABSOLUTE_LOCAL_PATH_RX = /^(?:[A-Za-z]:[/\\]|[/\\]{2}|\/)/
const UNSAFE_SETTING_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

function stripRemoteLocale (manifest) {
  if (Array.isArray(manifest)) {
    for (const entry of manifest) {
      if (!entry || typeof entry !== 'object') continue
      delete entry.locale
    }
  }
  return manifest
}

function sanitizeResolvedRemoteManifest (manifest) {
  const isAllowedRemoteUrl = (u) => {
    if (typeof u !== 'string') return false
    const trimmed = u.trim()
    if (!trimmed || LOCAL_SCHEME_RX.test(trimmed) || ABSOLUTE_LOCAL_PATH_RX.test(trimmed)) return false
    return /^(?:https?:|gh:|npm:)/i.test(trimmed)
  }
  if (Array.isArray(manifest)) {
    for (const entry of manifest) {
      if (!entry || typeof entry !== 'object') continue
      delete entry.locale
      for (const prop of ['main', 'update', 'migrations']) {
        if (!(prop in entry)) continue
        if (Array.isArray(entry[prop])) entry[prop] = entry[prop].filter(isAllowedRemoteUrl)
        else if (!isAllowedRemoteUrl(entry[prop])) delete entry[prop]
      }
      if (typeof entry.icon === 'string' && (LOCAL_SCHEME_RX.test(entry.icon.trim()) || ABSOLUTE_LOCAL_PATH_RX.test(entry.icon.trim()))) {
        delete entry.icon
      }
    }
  }
  return manifest
}

function resolveRemoteManifest (manifest, sourceUrl) {
  return sanitizeResolvedRemoteManifest(resolveUrl(stripRemoteLocale(manifest), sourceUrl))
}

async function getManifest(urls, updateCheck = false) {
  let lastError = null
  let lastUrl = null
  for (const url of [urls].flat()) {
    try {
      if (url.startsWith('http')) {
        const response = await fetch(url, { cache: 'reload', signal: AbortSignal.timeout(15_000) })
        if (!response.ok) {
          const error = new Error(`Unable to load manifest for ${url}: ${response.status} ${response.statusText}`)
          error.status = response.status
          throw error
        }
        const manifest = await response.json()
        if (!Array.isArray(manifest)) throw new Error(`Invalid manifest from ${url}`)
        return resolveRemoteManifest(manifest, url)
      }
      if (isLocalPath(url) || url.startsWith('file:') || url.startsWith('extension:')) {
        const localeURL = (url.startsWith('extension:') ? url.replace(/^extension:/, 'file:') : url.startsWith('file:') ? url.replace(/^file:(?!\/{3})/, 'file:///') : `file:///${url.replace(/\\/g, '/')}`).replace(/^file:\/+/, 'file:///')
        const manifest = await (await fetch(localeURL + (!/\.json(\?|$)/i.test(localeURL) ? `${localeURL.endsWith('/') ? '' : '/'}index.json` : ''), { signal: AbortSignal.timeout(15_000) })).json()
        const basePath = url.replace(/^extension:/, '').replace(/^file:(?!\/{3})/, '').replace(/^file:\/+/, '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/[^/]+\.json$/, '')
        for (const source of manifest) {
          if (source?.id) source.locale = `extension://${basePath.endsWith('/') ? basePath.slice(0, -1) : basePath}`
        }
        return resolveUrl(manifest, url)
      }
      const { protocol } = new URL(url)
      if (protocol !== 'gh:' && protocol !== 'npm:') throw new Error(`Unknown protocol for source, expected: 'gh:', 'npm:', 'file:', 'extension:', or 'http(s)'`)
      const rawGhUrl = protocol === 'gh:' ? getRawGithubUrl(url, true) : null
      if (rawGhUrl) {
        try {
          const rawRes = await fetch(rawGhUrl, { cache: 'no-cache', signal: AbortSignal.timeout(15_000) })
          if (rawRes.ok) {
            const manifest = await rawRes.json()
            if (Array.isArray(manifest)) return resolveRemoteManifest(manifest, url)
          }
        } catch {}
      }
      const response = await fetch(getEsmManifestUrl(url), { cache: 'reload', signal: AbortSignal.timeout(15_000) })
      if (!response.ok) {
        const error = new Error(`Unable to load manifest due to a connection issue ${response.status} ${response.statusText}`)
        error.status = response.status
        throw error
      }
      return resolveRemoteManifest(await response.json(), url)
    } catch (error) {
      lastError = error
      lastUrl = url
      debug(`Failed to load manifest for ${url}:`, error)
    }
  }
  if (lastError && !updateCheck) {
    await printError('Failed to fetch Source', `Unable to load manifest for: ${lastUrl}`, lastError)
  }
  return null
}

/**
 * Fetches the JavaScript code for a given extension from the provided URL.
 *
 * @param {string} name The extension name or ID.
 * @param {string|string[]} urls The source URLs in fallback order.
 * @param {boolean} [updateCheck=false] Quiet during background update checks.
 * @returns {Promise<string|null>} The fetched extension code or null on failure.
 */
async function getExtension(name, urls, updateCheck = false) {
  let lastError = null
  let lastUrl = null
  let lastTitle = 'Failed to fetch Extension'
  let lastDesc = ''
  for (const url of [urls].flat()) {
    try {
      if (url.startsWith('http')) {
        const response = await fetch(url, { cache: 'reload', signal: AbortSignal.timeout(15_000) })
        if (!response.ok) {
          const error = new Error(`Failed to load extension code for url ${url} ${response.status} ${response.statusText}`)
          error.status = response.status
          throw error
        }
        const code = await response.text()
        if (!code?.trim()) throw new Error(`Failed to load extension code for url ${url}, extension code is empty`)
        return code
      }
      if (url.startsWith('extension:')) return `${url}.js`
      const parsedUrl = new URL(url)
      const ghProtocol = parsedUrl.protocol === 'gh:'
      if (ghProtocol || parsedUrl.protocol === 'npm:') {
        try {
          // For unpinned gh: URLs, prefer raw.githubusercontent.com when the module is already self-contained
          // (no static/dynamic import statements), bypassing esm.sh's stale immutable edge cache.
          const rawGhUrl = ghProtocol ? getRawGithubUrl(url, false) : null
          if (rawGhUrl) {
            try {
              const rawRes = await fetch(rawGhUrl, { cache: 'no-cache', signal: AbortSignal.timeout(15_000) })
              if (rawRes.ok) {
                const rawCode = await rawRes.text()
                if (rawCode?.trim() && !HAS_MODULE_IMPORT_RX.test(rawCode)) return rawCode
              }
            } catch {}
          }
          const response = await fetch(getEsmModuleUrl(url), { cache: 'reload', signal: AbortSignal.timeout(15_000) })
          if (!response.ok) {
            const error = new Error(`Failed to load extension code for url ${url} ${response.status} ${response.statusText}`)
            error.status = response.status
            throw error
          }
          let code = await response.text()
          if (code.includes('export * from') && code.includes('export { default } from')) {
            const match = code.match(/from\s+["']([^"']+)["']/)
            if (match && match[1] && match[1].startsWith('/') && !match[1].startsWith('//')) {
              const resolvedEsm = new URL(match[1], 'https://esm.sh')
              if (resolvedEsm.origin === 'https://esm.sh') {
                const moduleResponse = await fetch(resolvedEsm.toString(), { cache: 'reload', signal: AbortSignal.timeout(15_000) })
                if (!moduleResponse.ok) throw new Error(`Failed to resolve module ${match[1]}`)
                code = await moduleResponse.text()
              }
            }
          }
          if (!code || code.trim().length === 0) throw new Error(`Failed to load extension code for url ${url}, extension code is empty`)
          return code
        } catch (error) {
          lastError = error
          lastUrl = url
          lastTitle = `Failed to load extension ${name}`
          lastDesc = 'Unable to fetch extension code'
          debug(`Failed to load extension ${name} from ${url}:`, error)
          continue
        }
      }
      throw new Error(`Unknown protocol for extension, expected: 'gh:', 'npm:', 'file:', 'extension:', or 'http(s)'`)
    } catch (error) {
      lastError = error
      lastUrl = url
      lastTitle = 'Failed to fetch Extension'
      lastDesc = `Unable to load extension for: ${name} ${url}`
      debug(`Failed to fetch extension ${name} from ${url}:`, error)
    }
  }
  if (lastError && !updateCheck) {
    await printError(lastTitle, lastDesc || `Unable to load extension for: ${name} ${lastUrl}`, lastError)
  }
  return null
}

/** Manages loading, caching, and lifecycle of extensions and their workers. */
class ExtensionManager {
  /** @type {Map<string, Promise<any>>} */
  pending = new Map()
  /** @type {Map<string, Worker>} */
  #pendingWorkers = new Map()
  /** @type {import('simple-store-svelte').Writable<Record<string, import('comlink').Remote<import('@/modules/extensions/worker.js').Worker>>>} */
  activeWorkers = writable({})
  /** @type {import('simple-store-svelte').Writable<Record<string, import('comlink').Remote<import('@/modules/extensions/worker.js').Worker>>>} */
  inactiveWorkers = writable({})
  /** @type {boolean} */
  #skipSourceUpdateCheck = false
  /** @type {number} */
  #lastUpdateCheckAt = 0
  /** @type {boolean} */
  #checkingUpdates = false
  /** @type {Promise<boolean> | null} */
  #updateInFlight = null
  /** @type {string | null} */
  #updateInFlightKey = null
  /** @type {Promise<boolean> | null} */
  #updateQueued = null
  /** @type {[any, any] | null} */
  #updateQueuedArgs = null
  /** @type {{promise: Promise<boolean>, resolve: (function(boolean): void)}} */
  whenReady = createDeferred()
  /** @type {Map<string, Promise<void>>} */
  loadingExtensions = new Map()
  /** @type {Map<string, {source: string, generation: object}>} */
  #loadingExtensionSources = new Map()
  /** @type {Promise<boolean> | null} */
  #seedingDefaultSources = null

  constructor() {
    let sources = null
    debug('Loading extensions from sources...')
    settings.subscribe(value => {
      const newSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
      const sourcesOld = Object.keys(sources || {})
      const sourcesNew = Object.keys(newSources)

      // Sync extensionsNew with shared database.
      const extensionsNew = value.extensionsNew || {}
      const toAdd = [...sourcesNew].filter(key => !(key in extensionsNew))
      const toRemove = Object.keys(extensionsNew).filter(key => key !== SHIRO_SOURCE_KEY && !newSources[key]) // the built-in source's switch stays (shiroSource.js)
      if (toAdd.length || toRemove.length) {
        for (const key of toAdd) {
          const defaults = Object.fromEntries((newSources[key].settings || []).map(setting => [setting.key, setting.default ?? null]))
          extensionsNew[key] = { enabled: false, settings: defaults }
        }
        for (const key of toRemove) delete extensionsNew[key]
        if (toAdd.length) debug(`Synced ${toAdd.length} new extension(s) into extensionsNew:`, toAdd)
        if (toRemove.length) debug(`Removed ${toRemove.length} stale extension(s) from extensionsNew:`, toRemove)
      }

      // Update and Load extensions.
      if ((!sourcesOld?.length && !sourcesNew?.length) || !(sourcesOld.length === sourcesNew.length && sourcesOld.every(key => sourcesNew.includes(key)))) {
        if (sourcesOld.length && !sourcesNew.length) { sources = structuredClone(newSources); return }
        if (!sources && !sourcesNew.length) { this.whenReady.resolve(true); sources = {} }
        else if (sourcesNew.length) {
          debug(!sources ? 'Loading persisted extension sources...' : 'Found new sources and updated...', JSON.stringify(newSources))
          sources = structuredClone(newSources)
          this.whenReady = createDeferred()
          const checking = !this.#skipSourceUpdateCheck
          const update = checking ? this.updateExtensions(newSources, cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {}) : Promise.resolve()
          update.then(() => this.loadExtensions(cache.getEntry(caches.EXTENSIONS, 'extensionSources') ?? newSources)).catch(error => {
            printError('Failed to Update Extensions', 'Unable to check for updates or update extensions.', error)
            return this.loadExtensions(cache.getEntry(caches.EXTENSIONS, 'extensionSources') ?? newSources)
          })
        }
      }
    })

    let _status = navigator.onLine ? 'online' : 'offline'
    status.subscribe(async value => {
      if (_status === 'offline' && value === 'online') {
        const tasks = Object.entries(this.inactiveWorkers.value).map(async ([key, worker]) => {
          if (this.activeWorkers.value[key] || this.#pendingWorkers.has(key)) return
          if (!settings.value.extensionsNew[key]?.enabled) {
            debug(`Extension ${key} was disabled during network change, terminating...`)
            worker.terminate()
            this.inactiveWorkers.update(value => {
              const { [key]: _, ...rest } = value
              return rest
            })
            return
          }
          this.#pendingWorkers.set(key, worker)
          try {
            this.inactiveWorkers.update(value => {
              const { [key]: _, ...rest } = value
              return rest
            })
            if (!(await worker.validate())) throw new Error('The content source appears to be unreachable.')
            if (this.#pendingWorkers.get(key) !== worker) return
            this.activeWorkers.update(value => ({ ...value, [key]: worker }))
          } catch (error) {
            if (this.#pendingWorkers.get(key) === worker) {
              this.inactiveWorkers.update(value => ({ ...value, [key]: worker }))
            }
            await printError(`Failed to load extension ${key}`, 'Validation has failed', error)
          } finally {
            this.#pendingWorkers.delete(key)
          }
        })
        await Promise.all(tasks)
      }
      if (value === 'offline' || value === 'online') _status = value
      if (status.value === 'online') {
        const elapsed = Date.now() - this.#lastUpdateCheckAt
        if (elapsed >= 4 * 60 * 60 * 1_000) this.checkForUpdates().catch(() => {})
      }
    })

    // Quiet periodic extension self-update check (every 4 hours + on window focus when stale).
    const UPDATE_INTERVAL_MS = 4 * 60 * 60 * 1_000
    const runQuietCheck = () => {
      if (status.value === 'offline') return
      if (Date.now() - this.#lastUpdateCheckAt < UPDATE_INTERVAL_MS) return
      const extSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
      const repoSources = cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {}
      if (!Object.keys(extSources).length && !Object.keys(repoSources).length) return
      this.checkForUpdates().catch(() => {})
    }
    if (typeof setInterval === 'function') setInterval(runQuietCheck, UPDATE_INTERVAL_MS).unref?.()
    if (typeof globalThis.window?.addEventListener === 'function') {
      globalThis.window.addEventListener('focus', runQuietCheck)
    }
  }

  /**
   * Checks installed extensions and source repositories for updates.
   * Routine updates prompt subtly via `extensionQuestions` (never a full-screen app update modal).
   *
   * @param {{ manual?: boolean }} [opts]
   * @returns {Promise<boolean>}
   */
  async checkForUpdates({ manual = false } = {}) {
    if (this.#checkingUpdates || status.value === 'offline') return false
    const currentExtensions = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    const repositorySources = cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {}
    if (!Object.keys(currentExtensions).length && !Object.keys(repositorySources).length) {
      if (manual) toast('No extensions installed', { duration: 4_000 })
      return false
    }
    this.#checkingUpdates = true
    this.#lastUpdateCheckAt = Date.now()
    try {
      const { waitingQuestions } = await import('@/modules/extensions/extensionQuestions.js')
      const waitingBefore = waitingQuestions.value.length
      const updated = await this.updateExtensions(currentExtensions, repositorySources)
      if (updated) {
        await this.loadExtensions(cache.getEntry(caches.EXTENSIONS, 'extensionSources') ?? currentExtensions)
      } else if (manual && waitingQuestions.value.length <= waitingBefore) {
        toast('Extensions are up to date', { duration: 4_000 })
      }
      return updated
    } finally {
      this.#checkingUpdates = false
    }
  }

  /**
   * Validates and activates an inactive extension worker by key.
   *
   * @param {string} key The identifier for the extension worker to validate.
   * @param {{ quiet?: boolean }} [o] `quiet`: a check the app makes by itself (a search needed the source): a failure shows nothing
   * @returns {Promise<void>}
   */
  async validateExtension(key, { quiet = false } = {}) {
    if (!settings.value.extensionsNew[key]?.enabled) return
    const inactiveWorker = this.inactiveWorkers.value[key]
    if (!inactiveWorker) return
    try {
      this.#pendingWorkers.set(key, inactiveWorker)
      this.inactiveWorkers.update(value => {
        const { [key]: _, ...rest } = value
        return rest
      })
      let validated
      let validationError
      try {
        validated = status.value !== 'offline' ? await inactiveWorker.validate() : false
      } catch (err) {
        validated = false
        validationError = err
      }
      if (!this.#pendingWorkers.has(key)) return
      if (!validated && (await inactiveWorker.hasBadModule())) {
        await this.getExtensionCode(key, inactiveWorker)
        if (this.activeWorkers.value[key]) return
      }
      if (!validated) throw validationError || new Error('The content source appears to be unreachable.')
      this.activeWorkers.update(value => ({ ...value, [key]: inactiveWorker }))
    } catch (error) {
      if (!this.activeWorkers.value[key]) {
        this.inactiveWorkers.update(value => ({ ...value, [key]: inactiveWorker }))
      }
      if (!quiet) await printError(`Failed to load extension ${key}`, 'Validation has failed', error)
    } finally {
      this.#pendingWorkers.delete(key)
    }
  }

  /**
   * Fetches, caches, initializes, and validates an extension's source code.
   * If validation fails, the worker is marked inactive or terminated as needed.
   *
   * @param {string} key Unique identifier for the extension.
   * @param {Object} worker The worker instance responsible for loading the extension.
   * @returns {Promise<void>} Resolves when the extension is successfully loaded.
   * @throws {Error} If the extension fails validation or initialization.
   */
  async getExtensionCode(key, worker) {
    const generation = this.whenReady
    const extension = (cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {})[key]
    if (!extension) {
      worker.terminate()
      return
    }
    let newCode = await getExtension(extension.name || extension.id, getMainUrls(extension))
    newCode = await extensionPins.checkedCode(key, extension, newCode, this) // only the code the viewer added (extensionPins.js)
    if (this.whenReady !== generation) {
      worker.terminate()
    } else if (newCode && typeof newCode === 'string' && newCode.trim().length > 0) {
      if (!extension.locale) {
        try {
          await cacheCode(extension, newCode)
        } catch (error) {
          debug(`Failed to cache extension ${key}:`, error) // quiet, as before: the code still runs
        }
        try {
          if (this.#pendingWorkers.get(key) !== worker && this.activeWorkers.value[key] !== worker && this.inactiveWorkers.value[key] !== worker) return
          const hasDesktopFetch = typeof window !== 'undefined' && typeof window.common?.extensionFetch === 'function'
          const initialize = await worker.initialize(key, extension.type, newCode, {
            settings: this.prepareWorkerSettings(key, settings.value.extensionsNew[key]?.settings ?? {}),
            bypassCORS: SUPPORTS.isAndroid,
            desktopFetchBridge: hasDesktopFetch,
            indexSetting: getExtensionIndexSettingKey(extension) || ''
          })
          if (!settings.value.extensionsNew[key]?.enabled) {
            debug(`Extension ${key} was disabled during code fetch, terminating...`)
            worker.terminate()
            return
          }
          if (!initialize.validated) {
            this.inactiveWorkers.update(value => ({ ...value, [key]: worker }))
            throw new Error(initialize.error)
          }
        } catch (error) {
          if (!this.inactiveWorkers.value[key]) worker.terminate()
          throw new Error(error, { cause: error })
        }
        this.activeWorkers.update(value => ({ ...value, [key]: worker }))
      }
    }
  }

  /** Terminates all workers and reloads extensions. */
  async reloadExtensions() {
    Object.values(this.activeWorkers.value).forEach(worker => worker.terminate())
    Object.values(this.inactiveWorkers.value).forEach(worker => worker.terminate())
    this.#pendingWorkers.forEach(worker => worker.terminate())
    this.#pendingWorkers.clear()
    this.activeWorkers.set({})
    this.inactiveWorkers.set({})
    this.whenReady = createDeferred()
    await this.loadExtensions(cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {})
    debug(`Extensions have been reloaded`)
  }

  /**
   * Disables an extension by terminating its worker.
   *
   * @param {string} key The extension key.
   */
  disableExtension(key) {
    if (this.#pendingWorkers.has(key)) {
      this.#pendingWorkers.get(key).terminate()
      this.#pendingWorkers.delete(key)
    }
    if (this.activeWorkers.value[key]) {
      this.activeWorkers.value[key].terminate()
      this.activeWorkers.update(value => {
        const { [key]: _, ...rest } = value
        return rest
      })
    }
    if (this.inactiveWorkers.value[key]) {
      this.inactiveWorkers.value[key].terminate()
      this.inactiveWorkers.update(value => {
        const { [key]: _, ...rest } = value
        return rest
      })
    }
    debug(`Disabled extension ${key}`)
  }

  /**
   * Enables an extension by loading and validating it.
   *
   * @param {string} key The extension key.
   * @returns {Promise<void>}
   */
  async enableExtension(key) {
    if (this.activeWorkers.value[key] || this.loadingExtensions.has(key)) return
    const extension = (cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {})[key]
    if (!extension) return
    debug(`Enabling extension ${key}`)
    await this.loadExtensions({ [key]: extension })
  }

  /**
   * Update settings of an active extension worker.
   *
   * @param {string} key The extension key.
   * @returns {Promise<void>}
   */
  async updateExtensionSettings(key) {
    const worker = this.activeWorkers.value[key]
    if (!worker || this.loadingExtensions.has(key)) return
    const extension = settings.value.extensionsNew[key]
    if (!extension) return
    debug(`Updating settings for extension ${key}`)
    worker.updateSettings(this.prepareWorkerSettings(key, extension.settings ?? {}))
  }

  /**
   * Removes a specific extension source and clears related cache entries.
   *
   * @param {string} extensionId The extension identifier.
   */
  async removeSource(extensionId) {
    const extensionSources = { ...(cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}) }
    for (const [_key, source] of Object.entries(extensionSources)) {
      if ([source.update].flat()[0] === extensionId) {
        const key = getKey(source)
        if (this.activeWorkers.value[key]) {
          this.activeWorkers.value[key].terminate()
          this.activeWorkers.update(value => {
            const { [key]: _, ...rest } = value
            return rest
          })
        } else if (this.inactiveWorkers.value[key]) {
          this.inactiveWorkers.value[key].terminate()
          this.inactiveWorkers.update(value => {
            const { [key]: _, ...rest } = value
            return rest
          })
        }
        delete extensionSources[_key]
        deleteCode(key)
      }
    }
    const removedKeys = Object.keys(cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}).filter(key => !(key in extensionSources))
    cache.setEntry(caches.EXTENSIONS, 'extensionSources', extensionSources)
    const removedUrl = normalizeDefaultSourceUrl(extensionId)
    if (DEFAULT_EXTENSION_SOURCES.includes(removedUrl)) {
      const seeded = new Set((cache.getEntry(caches.EXTENSIONS, SEEDED_DEFAULT_SOURCES_KEY) || []).map(normalizeDefaultSourceUrl).filter(Boolean))
      if (!seeded.has(removedUrl)) {
        seeded.add(removedUrl)
        cache.setEntry(caches.EXTENSIONS, SEEDED_DEFAULT_SOURCES_KEY, [...seeded])
      }
    }
    this.#skipSourceUpdateCheck = true
    try {
      settings.update(value => {
        const extensionsNew = { ...value.extensionsNew }
        for (const _key of removedKeys) delete extensionsNew[_key]
        return { ...value, extensionsNew }
      })
    } finally {
      this.#skipSourceUpdateCheck = false
    }
  }

  /**
   * Adds a new extension source and validates its manifest.
   *
   * @param {string} url The source URL.
   * @param {{ quiet?: boolean }} [opts] Suppresses error notifications when seeding default sources in the background.
   * @returns {Promise<string|void>} A status message or undefined.
   */
  async addSource(url, { quiet = false } = {}) {
    if (this.pending.has(url)) return this.pending.get(url)
    const promise = (async () => {
      try {
        const config = await getManifest(url, quiet)
        if (!config) {
          if (!quiet) await printError('Failed to load source', '', { message: `Failed to load source: ${url} ${status.value !== 'offline' ? 'the source is not valid.' : 'no network connection!'}` })
          this.pending.delete(url)
          return status.value !== 'offline' ? 'This address has no extensions. Check it and try again.' : 'No internet connection.'
        }
        if (!Array.isArray(config) || !config.length) {
          this.pending.delete(url)
          return 'This address has no extensions. Check it and try again.'
        }
        if (config.every(entry => entry?.main && !entry?.update)) { // source repository manifests
          const normalizedUrl = normalizeUrl(url)
          const repositorySources = cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {}
          const current = repositorySources[normalizedUrl]
          if (JSON.stringify(current) !== JSON.stringify(config)) {
            cache.setEntry(caches.EXTENSIONS, 'repositorySources', { ...repositorySources, [normalizedUrl]: config })
            debug(`Stored new source repository: ${normalizedUrl}`)
          } else {
            debug(`Source repository unchanged: ${normalizedUrl}`)
            this.pending.delete(url)
            return 'Nothing new at this address.'
          }
        } else { // extension manifests
          for (const extension of config) {
            if (!this.validateConfig(extension)) {
              if (!quiet) await printError('Invalid extension format', '', { message: `Invalid extension config: ${url}` })
              this.pending.delete(url)
              return 'This is not a valid extension.'
            }
          }
          const extensionSources = { ...(cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}) }
          for (const extension of config) {
            const key = getKey(extension)
            const existing = extensionSources[key]
            if (existing && (sourceId(existing) !== sourceId(extension) || Boolean(existing.locale) !== Boolean(extension.locale))) {
              if (!quiet) await printError('Extension key conflict', '', { message: `Extension ${extension.id} conflicts with an already installed source.` })
              this.pending.delete(url)
              return 'This extension conflicts with an already installed source.'
            }
          }
          config.forEach(extension => {
            const key = getKey(extension)
            extensionSources[key] = extension
          })
          cache.setEntry(caches.EXTENSIONS, 'extensionSources', extensionSources)
          this.#skipSourceUpdateCheck = true
          try {
            settings.update(value => {
              const extensionsNew = { ...value.extensionsNew }
              config.forEach(extension => {
                const key = getKey(extension)
                if (!extensionsNew[key]) {
                  const defaults = Object.fromEntries((extension.settings || []).map(setting => [setting.key, setting.default ?? null]))
                  extensionsNew[key] = { enabled: false, settings: defaults }
                }
              })
              return { ...value, extensionsNew }
            })
          } finally {
            this.#skipSourceUpdateCheck = false
          }
        }
        this.pending.delete(url)
      } catch (error) {
        if (!quiet) await printError('Failed to load source', `An unexpected error occurred loading: ${url}`, error)
        this.pending.delete(url)
        return 'These extensions could not be loaded. Check the address and try again.'
      }
    })()
    this.pending.set(url, promise)
    return promise
  }

  /**
   * Explicitly installs (and optionally enables) the optional anime source extension when the user opts in.
   * Never invoked automatically on startup or while logged out.
   *
   * @param {{ url?: string, enable?: boolean }} [opts]
   * @returns {Promise<{ ok: boolean, keys?: string[], error?: string }>}
   */
  async installDefaultExtension({ url = ANIME_INDEX_EXTENSION_REPO, enable = true } = {}) {
    const targetUrl = normalizeDefaultSourceUrl(url)
    if (!targetUrl) return { ok: false, error: 'Invalid extension source address.' }
    if (status.value === 'offline') return { ok: false, error: 'No internet connection.' }
    const { installedExtensionsMayRun, canEnableSource } = await import('./sourceConflict.js')
    if (!installedExtensionsMayRun(settings.value)) {
      return { ok: false, error: 'Disable the custom release index source before enabling an extension.' }
    }
    const existingSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    if (!hasExtensionFromSource(existingSources, targetUrl)) {
      const err = await this.addSource(targetUrl, { quiet: true })
      const afterAdd = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
      if (err && !hasExtensionFromSource(afterAdd, targetUrl)) {
        return { ok: false, error: String(err) }
      }
    }
    const extensionSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    const keys = keysForExtensionSource(extensionSources, targetUrl)
    if (!keys.length) {
      return { ok: false, error: 'No extension was found at that address.' }
    }
    if (enable) {
      const enabledKeys = []
      for (const key of keys) {
        const check = canEnableSource(key, settings.value)
        if (check.ok) enabledKeys.push(key)
      }
      if (enabledKeys.length) {
        settings.update(value => {
          const extensionsNew = { ...(value.extensionsNew || {}) }
          for (const key of enabledKeys) {
            const ext = extensionSources[key]
            const defaults = Object.fromEntries((ext?.settings || []).map(setting => [setting.key, setting.default ?? null]))
            const prev = extensionsNew[key] || { enabled: false, settings: defaults }
            extensionsNew[key] = { ...prev, enabled: true, settings: prev.settings || defaults }
          }
          return { ...value, extensionsNew }
        })
        await Promise.all(enabledKeys.map(key => this.enableExtension(key)))
      }
    }
    await cache.flush?.()
    return { ok: true, keys }
  }

  /**
   * Explicitly adds optional default extension repository links (disabled by default) when requested.
   * Respects prior user installation, removal, offline state, and source conflict rules (R26).
   *
   * @param {readonly string[]} [defaults]
   * @returns {Promise<boolean>} True if at least one default source was newly added.
   */
  async seedDefaultSources(defaults = DEFAULT_EXTENSION_SOURCES) {
    if (this.#seedingDefaultSources) return this.#seedingDefaultSources
    const run = (async () => {
      const extensionSources = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
      const seededSources = cache.getEntry(caches.EXTENSIONS, SEEDED_DEFAULT_SOURCES_KEY)
      const { toSeed, alreadyPresent, seededSet } = pendingDefaultSources({ extensionSources, seededSources, defaults })
      if (alreadyPresent.length) {
        for (const url of alreadyPresent) seededSet.add(url)
        cache.setEntry(caches.EXTENSIONS, SEEDED_DEFAULT_SOURCES_KEY, [...seededSet])
      }
      if (!toSeed.length) return false
      if (status.value === 'offline') return false
      if (!(await import('./sourceConflict.js')).installedExtensionsMayRun(settings.value)) return false
      let addedAny = false
      for (const url of toSeed) {
        const err = await this.addSource(url, { quiet: true })
        if (!err) {
          seededSet.add(url)
          addedAny = true
        }
      }
      if (addedAny) {
        cache.setEntry(caches.EXTENSIONS, SEEDED_DEFAULT_SOURCES_KEY, [...seededSet])
        await cache.flush?.()
      }
      return addedAny
    })()
    this.#seedingDefaultSources = run
    try {
      return await run
    } finally {
      if (this.#seedingDefaultSources === run) this.#seedingDefaultSources = null
    }
  }

  /**
   * Gets a promise that resolves when a specific extension is ready (or rejects if it fails)
   *
   * @param {string} key The extension key
   * @returns {Promise<import('comlink').Remote<import('@/modules/extensions/worker.js').Worker>|null>}
   */
  async whenExtensionReady(key) {
    if (this.activeWorkers.value[key]) return this.activeWorkers.value[key]
    if (this.inactiveWorkers.value[key]) return null
    if (this.loadingExtensions.has(key)) {
      await this.loadingExtensions.get(key)
      return this.activeWorkers.value[key] || null
    }
    return null
  }

  /**
   * Loads extension modules from cache or network and starts workers.
   *
   * @param {object} extensions Extension metadata.
   * @returns {Promise<boolean>} True if successful, false otherwise.
   */
  async loadExtensions(extensions) {
    const generation = this.whenReady
    const extensionIds = Object.keys(extensions || {})
    if (!extensionIds?.length) {
      generation.resolve(true)
      return false
    }
    await extensionPins.pinStored(extensions, id => getCachedCode(extensions[id])) // a stored copy with no pin yet gets one (extensionPins.js)
    const modules = Object.fromEntries(await Promise.all(extensionIds.map(async (id) => {
      try {
        const cachedModule = await extensionPins.storedCode(id, extensions[id], await getCachedCode(extensions[id])) // a stored copy is held to its pin (extensionPins.js)
        return cachedModule ? [id, cachedModule] : null
      } catch (error) {
        debug(`Error reading cache for ${id}:`, error)
        return null
      }
    })).then(results => results.flatMap(result => result ? [result] : [])))
    if (this.whenReady !== generation) return false

    const loadWorkers = Promise.allSettled(extensionIds.map(async (key) => {
      const source = JSON.stringify(extensions[key])
      const loading = this.#loadingExtensionSources.get(key)
      if (loading?.source === source && loading.generation === generation && this.loadingExtensions.has(key)) return this.loadingExtensions.get(key)
      const loadingPromise = Promise.resolve().then(async () => {
        if (this.whenReady !== generation || !settings.value.extensionsNew[key]?.enabled) return
        if (!(await import('./sourceConflict.js')).mayLoadExtension(key, settings.value)) return // owner R26: none beside Shiro's own source
        if (!modules[key]) {
          const extension = extensions[key]
          let newCode = await getExtension(extension?.name || extension?.id, getMainUrls(extension))
          newCode = await extensionPins.checkedCode(key, extension, newCode, this) // only the code the viewer added (extensionPins.js)
          if (newCode && typeof newCode === 'string' && newCode.trim().length > 0) {
            modules[key] = newCode
            try {
              const isLocal = typeof extension?.locale === 'string' && extension.locale.startsWith('extension://') && getMainUrls(extension).every(u => typeof u === 'string' && u.startsWith('extension://'))
              if (!isLocal) await cacheCode(extension, newCode)
            } catch (error) {
              debug(`Failed to cache extension ${key}:`, error) // quiet, as before: the code still runs
            }
          } else {
            debug(`Failed to fetch extension ${key}, skipping extension until code for this version is available`)
            return
          }
          if (!modules[key]) {
            debug(`No valid module code for ${key}, skipping`)
            return
          }
        }

        if (this.whenReady !== generation || !settings.value.extensionsNew[key]?.enabled) return
        if (!this.activeWorkers.value[key]) {
          /** @type {RemoteObject<Promise<comlink.Remote<import('@/modules/extensions/worker.js').Worker>>> & ProxyMethods} */
          let remoteWorker
          try {
            const extension = extensions[key]
            const worker = createWorker(extension)
            const hasDesktopFetch = typeof window !== 'undefined' && typeof window.common?.extensionFetch === 'function'
            if (SUPPORTS.isAndroid || hasDesktopFetch) worker.onmessage = async (event) => this.portMessage(event, worker) // Android + packaged Electron CORS-free fetch bridge
            try {
              remoteWorker = await wrap(worker)
              if (this.whenReady !== generation) {
                remoteWorker.terminate()
                return
              }
              this.#pendingWorkers.set(key, remoteWorker)
              const initSettings = structuredClone(settings.value.extensionsNew[key]?.settings ?? {})
              const initialize = await remoteWorker.initialize(key, extension.type, modules[key], {
                settings: this.prepareWorkerSettings(key, initSettings),
                bypassCORS: SUPPORTS.isAndroid,
                desktopFetchBridge: hasDesktopFetch,
                indexSetting: getExtensionIndexSettingKey(extension) || ''
              })
              if (this.whenReady !== generation) {
                remoteWorker.terminate()
                return
              } else if (!settings.value.extensionsNew[key]?.enabled) {
                debug(`Extension ${key} was disabled during initialization, terminating...`)
                remoteWorker.terminate()
                return
              }
              if (!initialize.validated && initialize.stub) {
                await this.getExtensionCode(key, remoteWorker)
                if (this.whenReady !== generation) {
                  remoteWorker.terminate()
                  return
                } else if (this.activeWorkers.value[key] || !settings.value.extensionsNew[key]?.enabled) return
              }
              if (!initialize.validated) {
                this.inactiveWorkers.update(value => ({ ...value, [key]: remoteWorker }))
                throw new Error(initialize.error)
              }
              if (this.activeWorkers.value[key]) {
                this.activeWorkers.value[key].terminate()
                this.activeWorkers.update(value => {
                  const { [key]: _, ...rest } = value
                  return rest
                })
              } else if (this.inactiveWorkers.value[key]) {
                this.inactiveWorkers.value[key].terminate()
                this.inactiveWorkers.update(value => {
                  const { [key]: _, ...rest } = value
                  return rest
                })
              }
              const latestSettings = settings.value.extensionsNew[key]?.settings ?? {}
              if (!equal(initSettings, latestSettings)) {
                await remoteWorker.updateSettings(this.prepareWorkerSettings(key, latestSettings)).catch(() => {})
              }
              this.activeWorkers.update(value => ({ ...value, [key]: remoteWorker }))
            } catch (error) {
              if (!this.inactiveWorkers.value[key]) worker.terminate()
              throw new Error(error, { cause: error })
            }
          } catch (error) {
            await printError(`Failed to load extension ${key}`, 'Initialization has failed', error)
          } finally {
            if (this.#pendingWorkers.get(key) === remoteWorker) this.#pendingWorkers.delete(key)
          }
        }
      })
      this.loadingExtensions.set(key, loadingPromise)
      this.#loadingExtensionSources.set(key, { source, generation })
      await loadingPromise.finally(() => {
        if (this.loadingExtensions.get(key) === loadingPromise) {
          this.loadingExtensions.delete(key)
          this.#loadingExtensionSources.delete(key)
        }
      })
    })).catch((error) => printError('Unexpected error initializing extensions', error.message, error))
    generation.resolve(true)
    await loadWorkers
    return true
  }

  /**
   * Updates the extension source repository if it has changed.
   * TODO: Add an update field to the repository manifest, allow switching to new repository with retroactive updating of the cache, similar to extensions.
   *
   * @param {string} url The URL of the source repository.
   * @returns {Promise<number>} The number of new entries added, or 0 if unchanged or failed.
   */
  async updateSources(url) {
    try {
      const repositoryManifest = await getManifest(url, true)
      if (!repositoryManifest || !Array.isArray(repositoryManifest) || !repositoryManifest.every(entry => entry?.main && !entry?.update)) return 0
      const normalizedUrl = normalizeUrl(url)
      const repositorySources = cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {}
      if (JSON.stringify(repositorySources[normalizedUrl]) !== JSON.stringify(repositoryManifest)) {
        const existingMains = new Set((repositorySources[normalizedUrl] || []).map(entry => entry.main))
        const newCount = repositoryManifest.filter(entry => !existingMains.has(entry.main)).length
        cache.setEntry(caches.EXTENSIONS, 'repositorySources', { ...repositorySources, [normalizedUrl]: repositoryManifest })
        debug(`Source repository updated: ${normalizedUrl}`)
        return newCount
      }
      debug(`Source repository unchanged: ${url}`)
      return 0
    } catch (error) {
      await printError('Failed to update Source Repository', `Unable to update repository for: ${url}`, error)
      return 0
    }
  }

  /**
   * Reconciles installed extensions with valid manifests: updates (each waits for the viewer's yes, extensionPins.js) and new
   * entries. An extension its manifest no longer lists is kept.
   *
   * @param {object} currentExtensions Currently installed extensions.
   * @param {object} repositorySources Currently added extension source repositories.
   * @returns {Promise<boolean>} True if updates were found, false otherwise.
   */
  async updateExtensions(currentExtensions, repositorySources, opts = {}) {
    const argsKey = JSON.stringify([Object.keys(currentExtensions || {}).sort(), Object.keys(repositorySources || {}).sort()])
    if (this.#updateInFlight) {
      if (argsKey === this.#updateInFlightKey && !this.#updateQueued) return this.#updateInFlight
      this.#updateQueuedArgs = [currentExtensions, repositorySources, opts]
      if (!this.#updateQueued) {
        this.#updateQueued = this.#updateInFlight.catch(() => false).then(() => {
          const nextArgs = this.#updateQueuedArgs
          this.#updateQueued = null
          this.#updateQueuedArgs = null
          return nextArgs ? this.updateExtensions(nextArgs[0], nextArgs[1], nextArgs[2]) : false
        })
      }
      return this.#updateQueued
    }
    const run = this.#runUpdateExtensions(currentExtensions, repositorySources, opts)
    this.#updateInFlight = run
    this.#updateInFlightKey = argsKey
    try {
      return await run
    } finally {
      if (this.#updateInFlight === run) {
        this.#updateInFlight = null
        this.#updateInFlightKey = null
      }
    }
  }

  async #runUpdateExtensions(currentExtensions, repositorySources, { suppressUpdatedToast = false } = {}) {
    this.#lastUpdateCheckAt = Date.now()
    const extensionIds = Object.keys(currentExtensions || {})
    if (status.value === 'offline') return false
    if (!(await import('./sourceConflict.js')).installedExtensionsMayRun(settings.value)) return false // owner R26: no site checked beside Shiro's own source
    try {
      // Check for source repository updates
      const repositoryUrls = Object.keys(repositorySources || {})
      if (repositoryUrls.length) {
        debug(`Checking ${repositoryUrls.length} stored source repositories for updates...`)
        const newSourceCounts = await Promise.all(repositoryUrls.map(url => this.updateSources(url)))
        await cache.flush?.()
        const totalNew = newSourceCounts.reduce((sum, count) => sum + count, 0)
        if (totalNew > 0) {
          toast.success('New extension sources found', {
            description: `${totalNew} new. Add them in Settings → Extensions → Sources.`,
            duration: 15_000
          })
        }
      }
      if (!extensionIds.length) return false

      // Keep each installed extension tied to its own manifest. A valid manifest
      // can remove an extension, while a failed or malformed fetch cannot.
      const manifests = new Map()
      for (const extension of Object.values(currentExtensions)) manifests.set(sourceId(extension), sourceUrls(extension))
      debug(`Checking ${extensionIds.length} installed extension(s) for updates...`)
      const manifestResults = new Map(await Promise.all([...manifests].map(async ([id, urls]) => {
        const manifest = await getManifest(urls, true)
        return [id, Array.isArray(manifest) && manifest.every(config => this.validateConfig(config)) ? manifest : null]
      })))

      // A repository may replace one child manifest URL with another. Probe only
      // the new children of repositories that contained an installed extension.
      const refreshedRepositories = cache.getEntry(caches.EXTENSIONS, 'repositorySources') || {}
      const migrationUrls = new Map()
      for (const [repositoryUrl, previousEntries] of Object.entries(repositorySources || {})) {
        const previousMains = new Set(previousEntries.flatMap(entry => [entry.main].flat()))
        const currentMains = (refreshedRepositories[repositoryUrl] || []).flatMap(entry => [entry.main].flat())
        const addedMains = currentMains.filter(main => !previousMains.has(main))
        if (!addedMains.length) continue
        for (const [oldId, extension] of Object.entries(currentExtensions)) {
          if (sourceUrls(extension).some(url => previousMains.has(url) && !currentMains.includes(url))) migrationUrls.set(oldId, addedMains)
        }
      }
      const replacementUrls = [...new Set([...migrationUrls.values()].flat())]
      const replacementManifests = new Map(await Promise.all(replacementUrls.map(async url => {
        const manifest = await getManifest(url, true)
        return [url, Array.isArray(manifest) && manifest.every(config => this.validateConfig(config)) ? manifest : null]
      })))

      const toUpdate = []
      for (const oldId of extensionIds) {
        const current = currentExtensions[oldId]
        const manifest = manifestResults.get(sourceId(current))
        let latest = manifest?.find(config => config.id === current.id)
        if (!latest) {
          const replacements = (migrationUrls.get(oldId) || []).flatMap(url => (replacementManifests.get(url) || []).filter(config => config.id === current.id && sourceId(config) !== sourceId(current)))
          if (replacements.length === 1) latest = replacements[0]
        }
        if (latest && !equal(current, latest)) toUpdate.push({ oldId, latest })
      }
      toUpdate.splice(0, toUpdate.length, ...await extensionPins.approvedUpdates(toUpdate, currentExtensions, this)) // an update waits for the viewer's yes (extensionPins.js)

      const previousPending = cache.getEntry(caches.EXTENSIONS, 'pendingUpdates') || {}
      const pendingUpdates = { ...previousPending }
      const sameCodeIdentity = (current, latest) => current.version === latest.version && equal(current.main, latest.main)
      const staged = await Promise.all(toUpdate.map(async update => {
        const { oldId } = update
        let { latest } = update
        const current = currentExtensions[oldId]
        const isLocalCurrent = typeof current?.locale === 'string' && current.locale.startsWith('extension://')
        const isLocalLatest = typeof latest?.locale === 'string' && latest.locale.startsWith('extension://') && getMainUrls(latest).every(u => typeof u === 'string' && u.startsWith('extension://'))
        if (isLocalLatest && !isLocalCurrent) return { update, failed: true }
        if (isLocalLatest) return { update, ready: true }
        try {
          if (sourceId(current) !== sourceId(latest)) {
            const destination = await getManifest(sourceUrls(latest), true)
            const verified = Array.isArray(destination) && destination.every(config => this.validateConfig(config)) ? destination.find(config => config.id === current.id) : null
            if (!verified || sourceId(verified) !== sourceId(latest)) return { update, failed: true }
            latest = verified
            update = { oldId, latest }
          }
          const previousCode = await getCachedCode(current) || await cache.cachedEntry(caches.EXTENSIONS, oldId, true)
          if (sameCodeIdentity(current, latest)) {
            if (getCodeCacheKey(oldId, current) === getCodeCacheKey(getKey(latest), latest)) return { update, ready: true }
            if (previousCode) {
              await cacheCode(latest, previousCode)
              return { update, ready: true }
            }
          }
          let code = await getCachedCode(latest)
          let alreadyCached = !!code
          const mainChanged = !equal(current.main, latest.main)
          const hasUnchangedUpdateCode = (current, latest, previousCode, nextCode) => latest.version !== current.version && typeof previousCode === 'string' && comparableCode(previousCode) === comparableCode(nextCode)
          if (!code || mainChanged || hasUnchangedUpdateCode(current, latest, previousCode, code)) {
            code = await getExtension(latest.name || latest.id, getMainUrls(latest), true)
            if (hasUnchangedUpdateCode(current, latest, previousCode, code)) {
              // esm.sh can lag behind GitHub main; fall back to raw GitHub when a version bump returns stale esm.sh bytes.
              const rawUrls = getMainUrls(latest).map(u => getRawGithubUrl(u, false)).filter(Boolean)
              if (rawUrls.length) {
                const freshRaw = await getExtension(latest.name || latest.id, rawUrls, true)
                if (freshRaw?.trim() && !HAS_MODULE_IMPORT_RX.test(freshRaw)) code = freshRaw
              }
            }
            code = await extensionPins.checkedCode(getKey(latest), latest, code, this) // the approved version's code is pinned as it comes (extensionPins.js)
            if (!code?.trim()) return { update, failed: true }
            alreadyCached = false
          }
          if (hasUnchangedUpdateCode(current, latest, previousCode, code)) {
            // A version-only bump promises new code. Mixed metadata/code changes
            // get a grace period before accepting identical bytes as intentional.
            if (equal({ ...current, version: latest.version }, latest)) {
              debug(`Extension ${oldId} changed only its version, but code is unchanged; retrying later`)
              return { update, deferred: true }
            }
            const signature = JSON.stringify(latest)
            const priorFirstSeenAt = previousPending[oldId]?.firstSeenAt
            const firstSeenAt = previousPending[oldId]?.signature === signature && Number.isFinite(priorFirstSeenAt) ? priorFirstSeenAt : Date.now()
            if (Date.now() - firstSeenAt < 24 * 60 * 60 * 1_000) {
              debug(`Extension ${oldId} changed its version and metadata, but code is unchanged; retrying during the 24-hour grace period`)
              return { update, deferred: true, pending: { signature, firstSeenAt } }
            }
          }
          if (!alreadyCached) await cacheCode(latest, code)
          else extensionPins.clearRenewal?.(oldId, getKey(latest))
          if (latest.version !== current.version && !previousCode) debug(`No previous cached code for ${oldId}; accepting candidate code without comparison`)
          return { update, ready: true }
        } catch (error) {
          debug(`Failed to update extension ${latest.name || latest.id}:`, error) // quiet: tried again at the next check
          return { update, failed: true }
        }
      }))
      const readyUpdates = staged.filter(result => result.ready).map(result => result.update)
      for (const result of staged) {
        if (result.pending) pendingUpdates[result.update.oldId] = result.pending
        else if (result.ready || result.deferred) delete pendingUpdates[result.update.oldId]
      }
      for (const oldId of Object.keys(pendingUpdates)) {
        if (!currentExtensions[oldId] || (manifestResults.get(sourceId(currentExtensions[oldId])) && !toUpdate.some(update => update.oldId === oldId))) delete pendingUpdates[oldId]
      }
      if (!equal(previousPending, pendingUpdates)) await cache.write(caches.EXTENSIONS, 'pendingUpdates', pendingUpdates)
      const failedCount = staged.filter(result => result.failed).length
      if (failedCount) debug(`Failed to update ${failedCount} extension(s) during update check, skipping until next check`)

      const existingIds = new Set(Object.values(currentExtensions).map(extension => extension.id))
      const toAdd = [...new Map([...manifestResults.values()].filter(Boolean).flat().filter(config => !existingIds.has(config.id)).map(config => [getKey(config), config])).values()]
      if (!readyUpdates.length && !toAdd.length) return false

      const extensionSources = { ...(cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}) }
      for (const { oldId, latest } of readyUpdates) {
        const newId = getKey(latest)
        extensionSources[newId] = latest
        if (newId !== oldId) delete extensionSources[oldId]
      }
      for (const extension of toAdd) extensionSources[getKey(extension)] = extension
      await cache.write(caches.EXTENSIONS, 'extensionSources', extensionSources)

      for (const { oldId, latest } of readyUpdates) {
        const current = currentExtensions[oldId]
        if (getKey(latest) !== oldId || !sameCodeIdentity(current, latest) || current.type !== latest.type || !equal(current.settings, latest.settings)) {
          try { this.disableExtension(oldId) } catch (error) { debug('Failed to stop extension worker during update:', error) }
        }
        deleteCode(oldId, getCodeCacheKey(getKey(latest), latest))
      }
      this.#skipSourceUpdateCheck = true
      try {
        settings.update(value => {
          const extensionsNew = { ...value.extensionsNew }
          for (const { oldId, latest } of readyUpdates) {
            const newId = getKey(latest)
            if (newId !== oldId && extensionsNew[oldId]) {
              extensionsNew[newId] = extensionsNew[oldId]
              delete extensionsNew[oldId]
            }
          }
          for (const extension of toAdd) {
            const key = getKey(extension)
            if (!extensionsNew[key]) {
              const defaults = Object.fromEntries((extension.settings || []).map(setting => [setting.key, setting.default ?? null]))
              extensionsNew[key] = { enabled: false, settings: defaults }
            }
          }
          return { ...value, extensionsNew }
        })
      } finally {
        this.#skipSourceUpdateCheck = false
      }
      if (readyUpdates.length && !suppressUpdatedToast) {
        toast.success(`Updated ${readyUpdates.length} extension${readyUpdates.length > 1 ? 's' : ''}`, {
          description: readyUpdates.map(({ oldId }) => currentExtensions[oldId]?.name || oldId).join(', '),
          duration: 8_000
        })
      }
      if (toAdd.length) {
        toast.success(`Added ${toAdd.length} new extension${toAdd.length > 1 ? 's' : ''}`, {
          description: toAdd.map(extension => extension.name || extension.id).join(', '),
          duration: 10_000
        })
      }
      return true
    } catch (error) {
      await printError('Extension update check failed', 'The previously cached version will be used if available', error)
      return false
    }
  }

  /**
   * Checks if a URL points to a private or local network address.
   * Blocks non-HTTP protocols, private IP ranges, and hostnames without a valid public TLD.
   *
   * @param {string} url The URL to check.
   * @returns {boolean} True if the URL is private or local, false otherwise.
   */
  isPrivateOrLocal(url) {
    try {
      const { hostname, protocol } = new URL(url)
      if (protocol !== 'http:' && protocol !== 'https:') return true
      const cleanHostname = hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').split('%')[0].toLowerCase()
      if (!cleanHostname) return true
      if (
        cleanHostname === 'localhost' ||
        cleanHostname.endsWith('.localhost') ||
        cleanHostname.endsWith('.local') ||
        cleanHostname.endsWith('.lan') ||
        cleanHostname.endsWith('.internal') ||
        cleanHostname.endsWith('.home.arpa')
      ) return true
      if (cleanHostname.startsWith('::ffff:')) {
        const tail = cleanHostname.slice('::ffff:'.length)
        if (is_ip_private(tail)) return true
        const hexM = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail)
        if (hexM) {
          const hi = parseInt(hexM[1], 16)
          const lo = parseInt(hexM[2], 16)
          if (is_ip_private(`${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`)) return true
        }
      }
      if (is_ip_private(cleanHostname)) return true
      // Check IPv4 CGNAT / Tailscale (100.64.0.0/10), 0.0.0.0/8, multicast >= 224
      if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(cleanHostname)) {
        const [a, b] = cleanHostname.split('.').map(Number)
        if (a === 0 || (a === 100 && b >= 64 && b <= 127) || a >= 224) return true
        return false
      }
      // IPv6 literals (loopback, unspecified, ULA fc00::/7, link-local fe80::/10, site-local fec0::/10,
      // multicast ff00::/8, Teredo 2001::/32, NAT64 64:ff9b::/96 & 64:ff9b:1::/48, IPv4-compatible ::/96)
      if (cleanHostname.includes(':')) {
        if (cleanHostname === '::' || cleanHostname === '::1') return true
        if (/^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]|fe[cdef][0-9a-f]|ff[0-9a-f]{2}):/.test(cleanHostname)) return true
        if (/^2001:(?:0{1,4})?(?::|$)/.test(cleanHostname)) return true
        if (/^64:ff9b:(?:1:)?/.test(cleanHostname)) return true
        if (/^::(?:[0-9a-f]{1,4}:[0-9a-f]{1,4}|\d{1,3}(?:\.\d{1,3}){3})$/.test(cleanHostname)) return true
        return false
      }
      if (!cleanHostname.includes('.')) return true
      const parsed = parse(cleanHostname)
      return !parsed.publicSuffix || parsed.isIcann !== true
    } catch {
      return true
    }
  }

  /**
   * Prepare extension settings for delivery into a sandboxed worker: rewrites non-loopback
   * cleartext HTTP LAN/Tailscale index URLs onto `http://shiro-remote-index.localhost` so
   * extension URL validators (including Release Matcher 1.2.69) accept them and route them
   * through `portMessage`'s SSRF-safe main-thread bridge.
   *
   * @param {string} key
   * @param {Record<string, any>} rawSettings
   * @returns {Record<string, any>}
   */
  prepareWorkerSettings(key, rawSettings = {}) {
    const next = { ...(rawSettings && typeof rawSettings === 'object' ? rawSettings : {}) }
    const hasBridge = SUPPORTS.isAndroid || (typeof window !== 'undefined' && typeof window.common?.extensionFetch === 'function')
    if (!hasBridge) return next
    const extMeta = (cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {})[key]
    const idxKey = getExtensionIndexSettingKey(extMeta) || (Object.prototype.hasOwnProperty.call(next, 'indexUrl') ? 'indexUrl' : '')
    if (idxKey && typeof next[idxKey] === 'string' && next[idxKey].trim()) {
      next[idxKey] = toWorkerBridgedIndexUrl(next[idxKey])
    }
    return next
  }

  /**
   * Collects the currently trusted search index base URLs that an extension worker
   * is allowed to query through the main-thread bridge when Chromium blocks cleartext
   * LAN requests from `blob:https://localhost` workers on Android.
   *
   * @returns {string[]}
   */
  getAllowedLocalIndexBases() {
    const bases = []
    const seen = new Set()
    const pushBase = (raw) => {
      const s = String(raw || '').trim()
      if (!s || seen.has(s)) return
      seen.add(s)
      bases.push(s)
    }
    // Prefer an enabled extension's explicitly configured indexUrl first so a user-configured
    // standalone `anime-release-index` LAN server takes precedence over a paired Shiro PC proxy.
    const available = cache.getEntry(caches.EXTENSIONS, 'extensionSources') || {}
    const extMap = settings.value?.extensionsNew || {}
    for (const [extKey, entry] of Object.entries(extMap)) {
      if (!entry || entry.enabled === false) continue
      const idxKey = getExtensionIndexSettingKey(available[extKey]) || 'indexUrl'
      pushBase(entry?.settings?.[idxKey])
    }
    pushBase(remoteHostIndexUrl.value)
    return bases
  }

  /**
   * Handles proxied network requests from workers (Android CORS / Mixed-Content workaround).
   *
   * @param {MessageEvent} event Message from the worker.
   * @param {Worker} worker The worker sending the request.
   */
  async portMessage(event, worker) {
    const { type, requestId, url, options } = event.data || {}
    if (type !== 'FETCH' || !url) return
    const reqMethod = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(options?.method?.toUpperCase())
      ? options.method.toUpperCase()
      : 'GET'

    if (this.isPrivateOrLocal(url)) {
      const targetUrl = resolveWorkerBridgedIndexUrl(url, this.getAllowedLocalIndexBases(), reqMethod)
      if (!targetUrl) {
        worker.postMessage({
          type: 'RESULT',
          requestId,
          error: 'Access denied: requests to private or local network addresses are not permitted.'
        })
        return
      }

      // Narrow, SSRF-safe bridge for the app's own configured LAN/Tailscale search index
      // (Shiro PC scoped proxy or standalone anime-release-index server). Never follows
      // redirects (`redirect: 'error'`) and caps body size at 10 MiB.
      const MAX_INDEX_FETCH_BYTES = 10 * 1024 * 1024
      const TIMEOUT_MS = 65_000
      const controller = new AbortController()
      let settled = false
      const postOnce = (payload, transfer = []) => {
        if (settled) return
        settled = true
        worker.postMessage({ type: 'RESULT', requestId, ...payload }, transfer)
      }
      const timeoutId = setTimeout(() => {
        try { controller.abort() } catch {}
        postOnce({ error: 'Request timed out.' })
      }, TIMEOUT_MS)

      try {
        const fetchOpts = {
          method: reqMethod,
          headers: options?.headers && typeof options.headers === 'object' ? { ...options.headers } : undefined,
          body: reqMethod === 'POST' ? options?.body : undefined,
          redirect: 'error',
          signal: controller.signal
        }
        try {
          const res = await fetch(targetUrl, fetchOpts)
          if (settled) return
          const buf = reqMethod === 'HEAD' ? new ArrayBuffer(0) : await res.arrayBuffer()
          if (settled) return
          if (buf.byteLength > MAX_INDEX_FETCH_BYTES) {
            postOnce({ error: 'Response exceeded maximum allowed size.' })
            return
          }
          const body = new Uint8Array(buf)
          const headers = [...res.headers.entries()].filter(([k]) => {
            const lk = String(k || '').toLowerCase()
            return lk !== 'content-length' && lk !== 'transfer-encoding' && lk !== 'content-encoding'
          })
          postOnce({
            ok: res.ok,
            status: res.status,
            statusText: res.statusText || '',
            url: res.url || url,
            headers,
            body
          }, body.buffer instanceof ArrayBuffer ? [body.buffer] : [])
          return
        } catch (fetchErr) {
          if (settled || controller.signal.aborted) return
          // Fallback to CapacitorHttp on Android if a standalone LAN index server lacks CORS headers.
          const capHttp = (typeof window !== 'undefined' && window.Capacitor?.Plugins?.CapacitorHttp) || null
          if (SUPPORTS.isAndroid && capHttp && typeof capHttp.request === 'function') {
            const res = await capHttp.request({
              url: targetUrl,
              method: reqMethod,
              headers: fetchOpts.headers || {},
              data: fetchOpts.body,
              disableRedirects: true,
              connectTimeout: 10_000,
              readTimeout: TIMEOUT_MS,
              responseType: 'text'
            })
            if (settled) return
            const status = Number(res?.status) || 0
            if (status >= 300 && status < 400) {
              postOnce({ error: 'Redirects are not allowed for local index requests.' })
              return
            }
            const text = typeof res?.data === 'string' ? res.data : JSON.stringify(res?.data ?? '')
            if (text.length > MAX_INDEX_FETCH_BYTES) {
              postOnce({ error: 'Response exceeded maximum allowed size.' })
              return
            }
            postOnce({
              ok: status >= 200 && status < 300,
              status,
              statusText: '',
              url,
              headers: res?.headers || {},
              text
            })
            return
          }
          throw fetchErr
        }
      } catch (error) {
        postOnce({ error: error?.message || 'Local index fetch failed.' })
      } finally {
        clearTimeout(timeoutId)
      }
      return
    }

    const desktopFetch = typeof window !== 'undefined' && typeof window.common?.extensionFetch === 'function'
      ? window.common.extensionFetch
      : null
    if (desktopFetch) {
      try {
        const res = await desktopFetch(url, options)
        if (!res || res.error) {
          worker.postMessage({ type: 'RESULT', requestId, error: res?.error || 'Fetch failed' })
          return
        }
        const body = res.body instanceof Uint8Array ? res.body : (res.body ? new Uint8Array(res.body) : new Uint8Array(0))
        const transfer = body.buffer instanceof ArrayBuffer ? [body.buffer] : []
        worker.postMessage({
          type: 'RESULT',
          requestId,
          ok: res.ok,
          status: res.status,
          statusText: res.statusText || '',
          url: res.url || url,
          headers: Array.isArray(res.headers) ? res.headers : [],
          body
        }, transfer)
      } catch (error) {
        worker.postMessage({ type: 'RESULT', requestId, error: error?.message || 'unknown error' })
      }
      return
    }

    const MAX_ANDROID_FETCH_BYTES = 10 * 1024 * 1024
    const TIMEOUT_MS = 20_000
    const method = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH'].includes(options?.method?.toUpperCase())
      ? options.method.toUpperCase()
      : 'GET'
    const controller = new AbortController()
    let settled = false
    const postOnce = (payload) => {
      if (settled) return
      settled = true
      worker.postMessage({ type: 'RESULT', requestId, ...payload })
    }
    const timeoutId = setTimeout(() => {
      try { controller.abort() } catch {}
      postOnce({ error: 'Request timed out.' })
    }, TIMEOUT_MS)

    try {
      const MAX_REDIRECTS = 5
      const capHttp = (typeof window !== 'undefined' && window.Capacitor?.Plugins?.CapacitorHttp) || null
      const remoteDiscovery = (typeof window !== 'undefined' && window.Capacitor?.Plugins?.RemoteDiscovery) || null
      const assertAndroidPublicDns = async (targetUrl) => {
        if (this.isPrivateOrLocal(targetUrl)) {
          throw new Error('Access denied: requests to private or local network addresses are not permitted.')
        }
        if (SUPPORTS.isAndroid) {
          if (!remoteDiscovery || typeof remoteDiscovery.checkPublicHost !== 'function') {
            throw new Error('Access denied: native DNS verification plugin is unavailable.')
          }
          const parsed = new URL(targetUrl)
          const res = await remoteDiscovery.checkPublicHost({ host: parsed.hostname })
          if (!res?.ok) {
            throw new Error(res?.error || 'Access denied: hostname resolved to a private or local IP address.')
          }
        }
      }

      let currentUrl = url
      let currentMethod = method
      let currentBody = options?.body
      let currentHeaders = { ...(options?.headers || {}) }

      // On Android, prefer pinned native RemoteDiscovery.extensionFetch (single DNS resolution + IP-pinned socket + streaming 10 MiB cap).
      if (SUPPORTS.isAndroid && remoteDiscovery && typeof remoteDiscovery.extensionFetch === 'function') {
        for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
          if (this.isPrivateOrLocal(currentUrl)) {
            postOnce({ error: 'Access denied: requests to private or local network addresses are not permitted.' })
            return
          }
          const res = await remoteDiscovery.extensionFetch({
            url: currentUrl,
            method: currentMethod,
            headers: currentHeaders,
            body: typeof currentBody === 'string' ? currentBody : (currentBody != null ? String(currentBody) : ''),
            timeoutMs: TIMEOUT_MS,
            maxBytes: MAX_ANDROID_FETCH_BYTES
          })
          if (settled) return
          if (res?.error) {
            postOnce({ error: res.error })
            return
          }
          const status = Number(res?.status) || 0
          if (status >= 300 && status < 400) {
            const locKey = Object.keys(res?.headers || {}).find((k) => k.toLowerCase() === 'location')
            const loc = locKey ? res.headers[locKey] : ''
            if (loc) {
              if (hop === MAX_REDIRECTS) { postOnce({ error: 'Too many redirects.' }); return }
              const prevOrigin = new URL(currentUrl).origin
              currentUrl = new URL(loc, currentUrl).toString()
              if (new URL(currentUrl).origin !== prevOrigin) {
                const stripped = {}
                for (const [k, v] of Object.entries(currentHeaders)) {
                  if (k.toLowerCase() === 'authorization' || k.toLowerCase() === 'proxy-authorization') continue
                  stripped[k] = v
                }
                currentHeaders = stripped
              }
              if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
                currentMethod = 'GET'
                currentBody = undefined
              }
              continue
            }
          }
          const text = typeof res?.text === 'string' ? res.text : ''
          let json
          try { json = JSON.parse(text) } catch { json = {} }
          postOnce({ ok: status >= 200 && status < 300, status, url: currentUrl, headers: res?.headers || {}, text, json })
          return
        }
        postOnce({ error: 'Too many redirects.' })
        return
      }

      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        await assertAndroidPublicDns(currentUrl)
        if (settled) return

        if (SUPPORTS.isAndroid && capHttp && typeof capHttp.request === 'function') {
          const res = await capHttp.request({
            url: currentUrl,
            method: currentMethod,
            headers: currentHeaders,
            data: currentBody,
            disableRedirects: true,
            connectTimeout: 10_000,
            readTimeout: TIMEOUT_MS,
            responseType: 'text'
          })
          if (settled) return
          const status = Number(res?.status) || 0
          if (status >= 300 && status < 400) {
            const locKey = Object.keys(res?.headers || {}).find((k) => k.toLowerCase() === 'location')
            const loc = locKey ? res.headers[locKey] : ''
            if (loc) {
              if (hop === MAX_REDIRECTS) { postOnce({ error: 'Too many redirects.' }); return }
              const prevOrigin = new URL(currentUrl).origin
              currentUrl = new URL(loc, currentUrl).toString()
              if (new URL(currentUrl).origin !== prevOrigin) {
                const stripped = {}
                for (const [k, v] of Object.entries(currentHeaders)) {
                  if (k.toLowerCase() === 'authorization' || k.toLowerCase() === 'proxy-authorization') continue
                  stripped[k] = v
                }
                currentHeaders = stripped
              }
              if (status === 303 || ((status === 301 || status === 302) && currentMethod === 'POST')) {
                currentMethod = 'GET'
                currentBody = undefined
              }
              continue
            }
          }
          if (res?.url && this.isPrivateOrLocal(res.url)) {
            postOnce({ error: 'Access denied: request was redirected to a private or local network address.' })
            return
          }
          const text = typeof res?.data === 'string' ? res.data : (res?.data != null ? JSON.stringify(res.data) : '')
          if (new TextEncoder().encode(text).byteLength > MAX_ANDROID_FETCH_BYTES) {
            postOnce({ error: 'Response body exceeds maximum allowed size.' })
            return
          }
          let json
          try { json = JSON.parse(text) } catch { json = {} }
          postOnce({ ok: status >= 200 && status < 300, status, text, json })
          return
        }

        const response = await fetch(currentUrl, {
          method: currentMethod,
          headers: currentHeaders,
          body: currentBody,
          redirect: 'manual',
          credentials: 'omit',
          signal: controller.signal
        })
        if (settled) {
          try { controller.abort() } catch {}
          return
        }

        if (response.status >= 300 && response.status < 400) {
          const loc = response.headers?.get?.('location')
          if (loc) {
            try { await response.body?.cancel?.() } catch {}
            if (hop === MAX_REDIRECTS) { postOnce({ error: 'Too many redirects.' }); return }
            const prevOrigin = new URL(currentUrl).origin
            currentUrl = new URL(loc, currentUrl).toString()
            if (new URL(currentUrl).origin !== prevOrigin) {
              const stripped = {}
              for (const [k, v] of Object.entries(currentHeaders)) {
                if (k.toLowerCase() === 'authorization' || k.toLowerCase() === 'proxy-authorization') continue
                stripped[k] = v
              }
              currentHeaders = stripped
            }
            if (response.status === 303 || ((response.status === 301 || response.status === 302) && currentMethod === 'POST')) {
              currentMethod = 'GET'
              currentBody = undefined
            }
            continue
          }
        }

        if (response.url && this.isPrivateOrLocal(response.url)) {
          controller.abort()
          postOnce({ error: 'Access denied: request was redirected to a private or local network address.' })
          return
        }

        const contentLen = Number(response.headers?.get?.('content-length') || 0)
        if (contentLen > MAX_ANDROID_FETCH_BYTES) {
          controller.abort()
          postOnce({ error: 'Response body exceeds maximum allowed size.' })
          return
        }

        let text = ''
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader()
          const chunks = []
          let total = 0
          while (true) {
            if (settled) {
              try { await reader.cancel() } catch {}
              return
            }
            const { done, value } = await reader.read()
            if (done) break
            if (!value || !value.byteLength) continue
            total += value.byteLength
            if (total > MAX_ANDROID_FETCH_BYTES) {
              try { await reader.cancel() } catch {}
              controller.abort()
              postOnce({ error: 'Response body exceeds maximum allowed size.' })
              return
            }
            chunks.push(value)
          }
          const merged = new Uint8Array(total)
          let offset = 0
          for (const chunk of chunks) {
            merged.set(chunk, offset)
            offset += chunk.byteLength
          }
          text = new TextDecoder().decode(merged)
        } else {
          const buf = new Uint8Array(await response.arrayBuffer())
          if (settled) return
          if (buf.byteLength > MAX_ANDROID_FETCH_BYTES) {
            postOnce({ error: 'Response body exceeds maximum allowed size.' })
            return
          }
          text = new TextDecoder().decode(buf)
        }

        let json
        try { json = JSON.parse(text) } catch { json = {} }
        postOnce({ ok: response.ok, status: response.status, text, json })
        return
      }
      postOnce({ error: 'Too many redirects.' })
    } catch (error) {
      postOnce({ error: error?.message || 'unknown error' })
    } finally {
      clearTimeout(timeoutId)
    }
  }

  /**
   * Validates required manifest values, supported extension types, and optional settings before installation or reconciliation.
   *
   * @param {object} config The extension config object.
   * @returns {boolean} True if valid, false otherwise.
   */
  validateConfig(config) {
    if (!config || typeof config !== 'object' || Array.isArray(config)) return false
    if (!['id', 'name', 'version', 'type'].every(prop => typeof config[prop] === 'string' && config[prop].trim().length > 0)) return false
    if (!['torrent', 'subtitle'].includes(config.type)) return false
    for (const prop of ['main', 'update']) {
      const urls = Array.isArray(config[prop]) ? config[prop] : [config[prop]]
      if (!urls.length || !urls.every(url => typeof url === 'string' && url.trim().length > 0)) return false
    }
    if ('icon' in config && config.icon != null && typeof config.icon !== 'string') return false
    if ('description' in config && config.description != null && typeof config.description !== 'string') return false
    if ('locale' in config) {
      if (typeof config.locale !== 'string' || !config.locale.startsWith('extension://')) return false
      const mains = Array.isArray(config.main) ? config.main : [config.main]
      if (!mains.every(url => typeof url === 'string' && url.startsWith('extension://'))) return false
    } else {
      for (const prop of ['main', 'update']) {
        const urls = Array.isArray(config[prop]) ? config[prop] : [config[prop]]
        if (urls.some(u => LOCAL_SCHEME_RX.test(u.trim()) || isLocalPath(u.trim()))) return false
      }
    }
    if ('settings' in config && !Array.isArray(config.settings)) return false
    if (Array.isArray(config.settings)) {
      return config.settings.every(setting => {
        if (!setting || typeof setting !== 'object' || Array.isArray(setting)) return false
        if (!['key', 'label', 'type'].every(prop => typeof setting[prop] === 'string' && setting[prop].trim().length > 0)) return false
        if (UNSAFE_SETTING_KEYS.has(setting.key.trim())) return false
        if ('description' in setting && setting.description != null && typeof setting.description !== 'string') return false
        if ('placeholder' in setting && setting.placeholder != null && typeof setting.placeholder !== 'string') return false
        if (!['text', 'toggle', 'dropdown', 'multiselect'].includes(setting.type)) return false
        if (['dropdown', 'multiselect'].includes(setting.type)) {
          if (!Array.isArray(setting.options) || !setting.options.length) return false
          if (!setting.options.every(option => option && ['label', 'value'].every(prop => typeof option[prop] === 'string' && option[prop].trim().length > 0))) return false
          const validValues = setting.options.map(option => option.value)
          if ('default' in setting) {
            if (setting.type === 'dropdown') {
              if (!validValues.includes(setting.default)) return false
            } else if (setting.type === 'multiselect') {
              if (!Array.isArray(setting.default) || !setting.default.every(value => validValues.includes(value))) return false
            }
          }
        }
        if ('default' in setting) {
          if (setting.type === 'text' && typeof setting.default !== 'string') return false
          if (setting.type === 'toggle' && typeof setting.default !== 'boolean') return false
        }
        return true
      })
    }
    return true
  }
}

/** @type {ExtensionManager} Global extension manager instance. */
export const extensionManager = new ExtensionManager()
