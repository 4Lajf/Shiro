import { generalDefaults, historyDefaults, extensionDefaults, notifyDefaults, isValidNumber, getRandomInt } from './util.js'
import { buildResetSettingsValue } from './resetSettings.js'
import { getProfileKey } from './profileKey.js'
import { holdsDownloads, folderOf, wasNeverMoved, withOlderSettings, withOlderQueue } from './olderStorage.js'
import { MAL_TO_ANILIST, ANILIST_TO_MAL } from './providers/statusMap.js'
import { writable } from 'simple-store-svelte'
import equal from 'fast-deep-equal/es6'
import rfdc from 'rfdc'
import Debug from 'debug'
const debug = Debug('ui:cache')
const deepClone = rfdc({ proto: false, circles: false, ownProps: true })

/** @type {string} */
const SHARED_DB_NAME = 'shiro-shared'
/** @type {Map<string, Promise<IDBDatabase>>} */
const openDBs = new Map()
/** @type {number} */
const version = 2 // DONT TOUCH THIS
/** @type {import('simple-store-svelte').Writable<string|null>} */
export const migrationStatus = writable(null)

/** @type {number} */
const EVICTION_MAX_PER_RUN = 500
/** @type {number} */
const EVICTION_STARTUP_DELAY = 2 * 60 * 1_000
/** @type {number} */
const EVICTION_INTERVAL = 5 * 60 * 1_000

/** @type {Set<string>} */
const USER_MEDIA_FIELDS = new Set(['mediaListEntry', 'isFavourite'])
/** When a show was read, and until when that counts as new: no change of the show itself. */
const AGE_FIELDS = ['cachedAt', 'expiry']
/** A show read again without a change is stored again only once its stored age is this much older: the list is read every 15 minutes. */
const STORED_AGE_MAX_MS = 24 * 60 * 60 * 1_000
/**
 * Returns a copy of a media object with user-specific fields removed.
 *
 * @param {import('./providers/anilist/al.d.ts').Media} media
 * @returns {import('./providers/anilist/al.d.ts').Media}
 */
const stripUserFields = (media) => {
  if (!media || typeof media !== 'object') return media
  const out = {}
  for (const key in media) {
    if (Object.prototype.hasOwnProperty.call(media, key) && !USER_MEDIA_FIELDS.has(key)) out[key] = media[key]
  }
  return /** @type {import('./providers/anilist/al.d.ts').Media} */ (out)
}

/**
 * Compares two media objects ignoring user-specific fields (`mediaListEntry`, `isFavourite`)
 * and its age (`cachedAt`, `expiry`), without allocating stripped copies.
 *
 * @param {any} a
 * @param {any} b
 * @returns {boolean}
 */
function isSameShow (a, b) {
  const isLeftOut = (key) => USER_MEDIA_FIELDS.has(key) || AGE_FIELDS.includes(key)
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return equal(a, b)
  let countA = 0
  for (const key in a) {
    if (!Object.prototype.hasOwnProperty.call(a, key) || isLeftOut(key)) continue
    countA++
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false
    if (a[key] !== b[key] && !equal(a[key], b[key])) return false
  }
  let countB = 0
  for (const key in b) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || isLeftOut(key)) continue
    countB++
  }
  return countA === countB
}

/**
 * Returns an object containing only the user-specific fields of a media object that have meaningful values.
 *
 * @param {import('./providers/anilist/al.d.ts').Media} media
 * @returns {{ mediaListEntry?: object, isFavourite?: boolean }}
 */
const extractUserFields = (media) => ({ ...(media?.mediaListEntry && { mediaListEntry: media.mediaListEntry }), ...(media?.isFavourite && { isFavourite: media.isFavourite }) })

/**
 * Large read-mostly caches whose entries are always replaced by reference on update (never mutated in-place by Svelte bindings).
 * Sharing references between the store and the change-tracking shadow halves RAM usage and avoids startup deep-cloning.
 */
const REFERENCE_REPLACED_CACHES = new Set([
  'medias',
  'query_notifications',
  'query_following',
  'query_recommendations',
  'query_mappings',
  'query_compound',
  'query_episodes',
  'query_search_ids',
  'query_search',
  'query_rss'
])

/**
 * Large mutable history arrays (`animeEpisodeProgress`, `animeResolvedHash`) mutated in-place by their owning modules
 * and persisted explicitly via `cache.setEntry`. Enqueuing directly on hinted writes avoids full O(N) deep-equal and
 * deep-clone overhead and drops the duplicate in-memory shadow copy.
 */
const ALWAYS_ENQUEUE_HISTORY_KEYS = new Set([
  'animeEpisodeProgress',
  'animeResolvedHash'
])

/** Guest episode positions kept in the guest store across sign-in so they return after signing out (R344). */
const GUEST_KEPT_HISTORY_KEYS = ['animeEpisodeProgress']

/**
 * Map of user IDs to their corresponding batch writer instances.
 *
 * @type {Map<string, object>}
 */
const batchWriters = new Map()

/** When the history was last reset on this device: an older position another device sends afterwards is not taken back. */
const HISTORY_RESET_KEY = 'historyResetAt'
/** In the `general` store: the move from the older numeric storage is done, or the stores of it that could not be read yet. */
const LEGACY_MOVED_KEY = 'legacyStorageMoved'
/** Done. A `true` is from before 2027-01-02, when it was also noted for an account that had been written into first. */
const LEGACY_MOVED = 'whole'

/** What belongs to the device and not to the account: the files are there whoever is signed in. */
const DOWNLOAD_KEYS = ['stagingTorrents', 'seedingTorrents', 'completedTorrents', 'torrentEpisodeRows', 'torrentStagedTargets', 'loadedTorrent']
const SAVED_EPISODES_KEY = 'offlineRemoteEpisodes'

/** Internal marker for cache deletions queued alongside writes. */
const DELETE_ENTRY = Symbol('deleteEntry')

/**
 * A collection of cache configurations used in the application.
 * Each entry represents a cache with its unique key, if its shared globally, and optional eviction params.
 *
 * @constant
 * @type {Object<string, {key: string, database?: boolean}>}
 */
export const caches = Object.freeze({
  // USER DB
  GENERAL: { key: 'general' },
  USER_LISTS: { key: 'user_lists' },
  HISTORY: { key: 'history' },
  NOTIFICATIONS: { key: 'notifications' },
  QUERY_NOTIFICATIONS: { key: 'query_notifications' },
  QUERY_FOLLOWING: { key: 'query_following', expiryOffset: 30 * 24 * 60 * 60 * 1_000, maxEntries: 2_000 }, // evict after 30 days.
  QUERY_RECOMMENDATIONS: { key: 'query_recommendations', expiryOffset: 30 * 24 * 60 * 60 * 1_000, maxEntries: 500 }, // evict after 30 days.
  // SHARED DB
  MEDIA_CACHE: { key: 'medias', shared: true, expiryOffset: 120 * 24 * 60 * 60 * 1_000, maxEntries: 10_000 }, // evict after 120 days.
  EXTENSIONS: { key: 'extensions', shared: true },
  QUERY_MAPPINGS: { key: 'query_mappings', shared: true, expiryOffset: 120 * 24 * 60 * 60 * 1_000, maxEntries: 5_000 }, // evict after 120 days.
  QUERY_COMPOUND: { key: 'query_compound', shared: true, expiryOffset: 7 * 24 * 60 * 60 * 1_000, maxEntries: 500 }, // evict after 7 days.
  QUERY_EPISODES: { key: 'query_episodes', shared: true, expiryOffset: 60 * 24 * 60 * 60 * 1_000, maxEntries: 1_000 }, // evict after 60 days.
  QUERY_SEARCH_IDS: { key: 'query_search_ids', shared: true, expiryOffset: 30 * 24 * 60 * 60 * 1_000, maxEntries: 1_000 }, // evict after 30 days.
  QUERY_SEARCH: { key: 'query_search', shared: true, expiryOffset: 30 * 24 * 60 * 60 * 1_000, maxEntries: 1_000 }, // evict after 30 days.
  QUERY_RSS: { key: 'query_rss', shared: true, expiryOffset: 30 * 24 * 60 * 60 * 1_000, maxEntries: 1_000 }, // evict after 30 days.
})

/**
 * Opens the IndexedDB database.
 *
 * @param {string} dbName The name of the database to open.
 * @returns {Promise<IDBDatabase>} A promise that resolves to the database instance.
 */
function open(dbName) {
  if (!openDBs.has(dbName)) {
    let migration = Promise.resolve()
    openDBs.set(dbName, new Promise((resolve, reject) => {
      const request = indexedDB.open(String(dbName), version)
      request.onerror = (event) => {
        openDBs.delete(dbName)
        reject(event.target.error)
      }
      request.onsuccess = async (event) => {
        await migration
        resolve(event.target.result)
      }
      request.onupgradeneeded = (event) => {
        const database = event.target.result
        const { oldVersion } = event
        const versionTx = event.target.transaction
        const isShared = dbName === SHARED_DB_NAME
        for (const { key, shared } of Object.values(caches)) {
          if (!!shared === isShared && !database.objectStoreNames.contains(key)) database.createObjectStore(key, { keyPath: 'key' })
        }
        // A new install (oldVersion 0) has nothing to move: no "Migrating Your Data" screen on its first start (viewer walk 2026-11-10).
        if (oldVersion > 0 && oldVersion < version) migrationStatus.set('Getting everything ready, this may take a moment...')
        if (!isShared && oldVersion > 0 && oldVersion < 2) migration = UPGRADE_V1_TO_V2(database, versionTx)
      }
    }))
  }
  return openDBs.get(dbName)
}

/**
 * Loads all values from a specified cache (object store).
 *
 * @param {string} dbName The unique name of the database.
 * @param {keyof typeof caches} cache The name of the cache (object store).
 * @returns {Promise<Object<string, any>>} A promise that resolves to an array of all stored values.
 */
async function loadAll(dbName, cache) {
  try {
    const database = await open(dbName)
    const records = await readAllFrom(database, cache.key)
    return records.reduce((acc, item) => {
      acc[item.key] = item.value
      return acc
    }, {})
  } catch (error) {
    debug(`Failed to load cache ${cache.key} for database ${dbName}:`, error)
    throw error
  }
}

/**
 * Retrieves a specific value from a cache using a key.
 *
 * @param {string} dbName The unique name of the database.
 * @param {keyof typeof caches} cache The name of the cache (object store).
 * @param {string} key The key to retrieve the associated value for.
 * @returns {Promise<*>} A promise that resolves to the value associated with the key, or null if not found.
 */
async function get(dbName, cache, key) {
  const database = await open(dbName)
  const transaction = database.transaction(cache.key, 'readonly')
  const result = await wrapRequest(transaction.objectStore(cache.key).get(key))
  return result ? result.value : null
}

/**
 * Stores or updates a value in a specified cache.
 *
 * @param {string} dbName The unique name of the database.
 * @param {keyof typeof caches} cache The name of the cache (object store).
 * @param {string} key The key to associate with the value.
 * @param {*} value The value to store.
 * @returns {Promise<void>} A promise that resolves when the operation is complete.
 */
async function set(dbName, cache, key, value) {
  const database = await open(dbName)
  const transaction = database.transaction(cache.key, 'readwrite')
  await wrapRequest(transaction.objectStore(cache.key).put({ key, value }))
}

/**
 * Deletes specific keys from a specified cache.
 *
 * @param {string} dbName The unique name of the database.
 * @param {keyof typeof caches} cache The name of the cache (object store).
 * @param {string[]} keys An array of keys to delete.
 * @returns {Promise<void>} A promise that resolves when all specified keys are deleted.
 */
async function remove(dbName, cache, keys) {
  if (!keys || keys.length === 0) return
  const batchWriter = getBatchWriter(dbName)
  keys.forEach(key => batchWriter.enqueue(cache, key, DELETE_ENTRY))
  return batchWriter.flushNow()
}

/**
 * Clears all data from a specified cache.
 *
 * @param {string} dbName The unique name of the database.
 * @param {keyof typeof caches} cache The name of the cache (object store).
 * @returns {Promise<void>} A promise that resolves when the cache is cleared.
 */
async function reset(dbName, cache) {
  const database = await open(dbName)
  const transaction = database.transaction(cache.key, 'readwrite')
  transaction.objectStore(cache.key).clear()
  return waitForTransaction(transaction)
}

/**
 * Deletes the entire database and all caches for a user.
 *
 * @param {string} dbName The unique name of the database.
 * @returns {Promise<void>} A promise that resolves when the database is deleted.
 */
async function purge(dbName) {
  if (openDBs.has(dbName)) {
    try { (await openDBs.get(dbName)).close() } catch {}
    openDBs.delete(dbName)
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase(String(dbName))
    request.onerror = (event) => reject(event.target.error)
    request.onsuccess = () => resolve()
  })
}

/**
 * Writes multiple entries into the specified IndexedDB cache in a single transaction.
 *
 * This function only updates IndexedDB. It does NOT update the in-memory cache.
 * Callers are responsible for keeping memory and disk in sync if needed.
 *
 * @param {string} dbName The unique name of the database.
 * @param {keyof typeof caches} cache The name of the cache (object store).
 * @param {Array<[string, any]>} entries An array of [key, value] pairs to insert/update.
 * @returns {Promise<void>} A promise that resolves when the transaction completes.
 */
async function putMany(dbName, cache, entries) {
  if (!entries.length) return
  const database = await open(dbName)
  const transaction = database.transaction(cache.key, 'readwrite')
  const objectStore = transaction.objectStore(cache.key)
  for (const [key, value] of entries) objectStore.put({ key, value })
  return waitForTransaction(transaction)
}

/**
 * Writes entries of several stores of one database at once: all of them, or none.
 *
 * @param {string} dbName The unique name of the database.
 * @param {Array<[keyof typeof caches, string, any]>} entries
 * @returns {Promise<void>}
 */
async function putTogether(dbName, entries) {
  if (!entries.length) return
  const database = await open(dbName)
  const transaction = database.transaction([...new Set(entries.map(([cache]) => cache.key))], 'readwrite')
  for (const [cache, key, value] of entries) transaction.objectStore(cache.key).put({ key, value })
  return waitForTransaction(transaction)
}

/**
 * Attempts to recover individual entries from a corrupted cache store.
 * Iterates through all keys and tries to read each one individually, collecting successful reads and logging failures.
 *
 * @param {string} dbName The unique name of the database.
 * @param {keyof typeof caches} cache The cache to recover from.
 * @param {{ all?: boolean, keys?: Set<string> }} [unread] Filled with what could not be read: the whole store (`all`), or these keys.
 * @returns {Promise<Object>} An object containing successfully recovered key-value pairs.
 */
async function recoverCache(dbName, cache, unread = {}) {
  const recovered = {}
  let corruptedKeys = []
  try {
    const database = await open(dbName)
    // A transaction each: a read that fails ends its transaction, and the keys after it with it.
    const objectStore = () => database.transaction(cache.key, 'readonly').objectStore(cache.key)
    const keys = await wrapRequest(objectStore().getAllKeys())
    debug(`Recovery: Found ${keys.length} keys in ${cache.key}, attempting individual recovery...`)
    for (const key of keys) {
      try {
        const result = await wrapRequest(objectStore().get(key))
        if (!result || result.value === undefined) throw new Error('Empty or malformed entry')
        recovered[key] = result.value
        debug(`Recovery: Recovered ${cache.key}:${key}`)
      } catch (error) {
        corruptedKeys.push(key)
        debug(`Recovery: Failed to recover ${cache.key}:${key}:`, error.message)
      }
    }
    if (corruptedKeys.length > 0) debug(`Recovery: Recovered ${Object.keys(recovered).length}/${keys.length} entries from ${cache.key}. Corrupted keys:`, corruptedKeys)
    else debug(`Recovery: Successfully recovered all ${Object.keys(recovered).length} entries from ${cache.key}`)
  } catch (error) {
    unread.all = true
    debug(`Recovery: Could not access ${cache.key} for recovery:`, error)
  }
  unread.keys = new Set(corruptedKeys.map(String))
  return recovered
}

/**
 * Retrieves (or creates) a batch writer for the given user.
 *
 * @param {string} dbName The unique name of the database.
 * @returns {object} The batch writer instance associated with the user.
 */
function getBatchWriter(dbName) {
  if (!batchWriters.has(dbName)) batchWriters.set(dbName, createBatchWriter(dbName))
  return batchWriters.get(dbName)
}

/**
 * Wraps an IndexedDB transaction in a Promise.
 * Resolves when the transaction completes successfully and rejects if the transaction aborts or errors.
 *
 * @param {IDBTransaction} transaction The IndexedDB transaction to monitor.
 * @returns {Promise<void>} A promise that resolves on success, rejects on failure.
 */
function waitForTransaction(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = transaction.onerror = (error) => reject(error?.target?.error || new Error('IndexedDB transaction failed'))
  })
}

/**
 * Wraps an IndexedDB request in a Promise.
 *
 * @param {IDBRequest} request The IndexedDB request to wrap.
 * @returns {Promise<any>} A promise that resolves with request.result, rejects on error.
 */
function wrapRequest(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/**
 * Reads all entries from an object store on an existing transaction or database.
 *
 * @param {IDBTransaction|IDBDatabase} source A transaction or database to read from.
 * @param {string} storeKey The object store name.
 * @returns {Promise<Array<{key: string, value: any}>>} The raw stored records.
 */
function readAllFrom(source, storeKey) {
  const transaction = source instanceof IDBDatabase ? source.transaction(storeKey, 'readonly') : source
  return wrapRequest(transaction.objectStore(storeKey).getAll())
}

/**
 * Creates a batch writer for a given user that buffers cache writes and deletions and flushes them to IndexedDB after a delay.
 *
 * This groups multiple writes into a single IndexedDB transaction and retries failed writes by re-enqueuing them.
 *
 * @param {string} dbName The unique name of the database.
 * @param {number} [firstFlushDelay=10000] Delay in ms before the first flush before flushing writes to IndexedDB.
 * @param {number} [subsequentFlushDelay=1500] Delay in ms for subsequent flushes before flushing writes to IndexedDB.
 * @param {number} [resetDelay=5000] Delay in ms after which retry counts are reset.
 * @returns {Object} Batch writer with methods {@link enqueue}, {@link flushNow}, and {@link pendingCount}.
 */
function createBatchWriter(dbName, firstFlushDelay = 10_000, subsequentFlushDelay = 1_500, resetDelay = 5_000) {
  // The viewer's own decisions (the `general` store: settings, the download lists, what was played last) do not wait for the
  // batch. The first batch of a session is written 10 s late and nothing writes it when the app closes, so a setting changed
  // just before closing was lost (2026-11-10: 9.9 s to reach the profile; an app closed 7 s after the change started without
  // it). A write to that store is flushed a quarter of a second later, with whatever else is waiting.
  const QUICK_STORE = 'general'
  const QUICK_FLUSH_MS = 250
  let quickTimer = null
  const pending = new Map()
  const retryMap = new Map()
  let flushTimer = null
  let flushPromise = Promise.resolve()
  let batchAt = null
  let initialFlush = true

  let retryResetTimer = null
  /**
   * Arms a one-shot timer to clear retry counts after a failure instead of polling forever when idle.
   */
  function scheduleRetryReset() {
    if (retryResetTimer) return
    retryResetTimer = setTimeout(() => {
      retryResetTimer = null
      retryMap.clear()
    }, resetDelay)
    retryResetTimer?.unref?.()
  }

  /**
   * Flushes all queued writes and deletions to IndexedDB in a single transaction.
   * If an error occurs, re-enqueues the writes for retry.
   */
  async function flush() {
    if (flushTimer) {
      clearTimeout(flushTimer)
      flushTimer = null
    }
    batchAt = null
    initialFlush = false
    if (pending.size === 0) return
    const snapshot = Array.from(pending.entries())
    pending.clear()
    const database = await open(dbName)
    for (const [cacheKey, kvMap] of snapshot) {
      try {
        const transaction = database.transaction(cacheKey, 'readwrite')
        const store = transaction.objectStore(cacheKey)
        for (const [key, value] of kvMap.entries()) {
          if (value === DELETE_ENTRY) store.delete(key)
          else store.put({ key, value })
        }
        // Asked to commit now: a transaction left to commit by itself is dropped when the window closes first.
        transaction.commit?.()
        await waitForTransaction(transaction)
        debug(`Flushed ${kvMap.size} entries to ${cacheKey}`)
      } catch (error) {
        debug(`Failed to flush ${cacheKey}, will retry`, error)
        for (const [key, value] of kvMap) {
          if (pending.get(cacheKey)?.has(key)) continue // A newer write or deletion supersedes this failed operation.
          const mapKey = `${cacheKey}:${key}`
          const attempts = retryMap.get(mapKey) || 0
          if (attempts < 3) {
            retryMap.set(mapKey, attempts + 1)
            scheduleRetryReset()
            getBatchWriter(dbName).enqueue({ key: cacheKey }, key, value)
          } else debug(`Max retries reached for ${mapKey}, dropping value`)
        }
      }
    }
  }

  /**
   * Queues an immediate flush after any in-progress flush completes.
   *
   * @returns {Promise<void>} Resolves once this flush has completed.
   */
  function flushNow() {
    const nextFlush = flushPromise.then(flush)
    flushPromise = nextFlush.catch(() => {})
    return nextFlush
  }

  return {
    /**
     * Enqueues a cache write or deletion for a specific cache and key.
     * Starts the flush timer if this is the first entry in the batch.
     *
     * @param {keyof typeof caches} cache The name of the cache (object store).
     * @param {string|number} key The key to store in the cache.
     * @param {*} value The value to store, or DELETE_ENTRY to delete the key.
     */
    enqueue(cache, key, value) {
      const cacheKey = cache.key
      if (!pending.has(cacheKey)) pending.set(cacheKey, new Map())
      pending.get(cacheKey).set(String(key), value)
      if (cacheKey === QUICK_STORE) {
        if (!quickTimer) {
          quickTimer = setTimeout(() => {
            quickTimer = null
            flushNow().catch(() => {})
          }, QUICK_FLUSH_MS)
          quickTimer?.unref?.()
        }
        return
      }
      if (!batchAt) {
        batchAt = Date.now()
        flushTimer = setTimeout(() => {
          flushNow().finally(() => {
            flushTimer = null
            batchAt = null
          })
        }, initialFlush ? firstFlushDelay : subsequentFlushDelay)
        flushTimer?.unref?.()
      }
    },
    /**
     * Immediately flushes all queued cache entries to IndexedDB.
     */
    async flushNow() {
      await flushNow()
    },
    /**
     * Returns the total number of queued cache entries across all caches.
     * @returns {number} Total pending cache entries.
     */
    pendingCount() {
      return [...pending.values()].reduce((n, m) => n + m.size, 0)
    }
  }
}

/**
 * Returns the updated value from a cache if it differs from the current value, otherwise returns the current value.
 *
 * @template T
 * @param {Record<string, T>} cache
 * @param {T} current
 * @param {string} [key='id'] The key to use for cache lookup.
 * @returns {T} The updated value if changed, otherwise the current value
 */
export function fromCache(cache, current, key = 'id') {
  if (!cache || !current?.[key]) return current
  const updated = cache[current[key]]
  if (!updated?.[key]) return current
  // The same object (an untouched entry): no need to compare two whole shows for every visible card on every cache change.
  if (updated === current) return current
  // Converge onto the canonical cache reference even when deep-equal so future updates hit O(1) reference identity.
  return updated
}

/** @type {import('simple-store-svelte').Writable<Record<number, import('./providers/anilist/al.d.ts').Media>>} */
export let mediaCache

function resolveInitialCacheId () {
  const safeParse = (k) => {
    try {
      const raw = localStorage.getItem(k)
      return raw ? JSON.parse(raw) : null
    } catch {
      return null
    }
  }
  const viewer = safeParse('ALviewer') || safeParse('MALviewer')
  const rawId = viewer?.viewer?.data?.Viewer?.id
  if (rawId != null && rawId !== '') {
    return getProfileKey(viewer)
  }
  return 'default'
}

function mergeProgressLists (destList, srcList) {
  const out = Array.isArray(destList) ? [...destList] : []
  if (!Array.isArray(srcList) || !srcList.length) return out
  const byKey = new Map()
  const keyOf = (item) => (item?.mediaId != null && item?.episode != null) ? `m:${item.mediaId}:${item.episode}` : (item?.name ? `n:${item.name}` : null)
  for (let i = 0; i < out.length; i++) {
    const k = keyOf(out[i])
    if (k) byKey.set(k, i)
  }
  for (const item of srcList) {
    if (!item || typeof item !== 'object') continue
    const k = keyOf(item)
    if (!k) continue
    const idx = byKey.get(k)
    if (idx == null) {
      byKey.set(k, out.length)
      out.push(item)
    } else if ((Number(item.updatedAt) || 0) > (Number(out[idx]?.updatedAt) || 0)) {
      out[idx] = item
    }
  }
  return out
}

/** Two lists as one, an item in both settled by `join`. Something stored that is no list counts as an empty one. */
function mergeByKey (destList, srcList, keyOf, join) {
  const byKey = new Map()
  for (const item of [...(Array.isArray(destList) ? destList : []), ...(Array.isArray(srcList) ? srcList : [])]) {
    const key = String((item && keyOf(item)) || '').toLowerCase()
    if (key) byKey.set(key, byKey.has(key) ? join(byKey.get(key), item) : item)
  }
  return [...byKey.values()]
}

/** What the remembered downloads (`animeResolvedHash`) say, file by file: the viewer's own correction (`locked`) first, else the newer. */
function mergeHashLists (destList, srcList) {
  const better = (a, b) => (!!a.locked !== !!b.locked ? !!b.locked : (Number(b.updatedAt) || 0) > (Number(a.updatedAt) || 0)) ? b : a
  return mergeByKey(destList, srcList, (item) => item.hash, (a, b) => ({ ...better(a, b), files: mergeByKey(a.files, b.files, (file) => file.fileHash, better) }))
}

/** The positions without those from before the history was reset here: another device still has them, and sends them again. */
function withoutResetPositions (list, resetAt) {
  const isOld = (item) => (Number(item?.updatedAt) || 0) <= resetAt
  return resetAt > 0 && Array.isArray(list) && list.some(isOld) ? list.filter((item) => !isOld(item)) : list
}

const plainObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {})

/**
 * What one account's stored entry becomes when another's is added to it: download lists, saved episodes, positions and remembered
 * downloads are joined, anything else stays as the account has it.
 * @param {any} storeDef @param {string} key @param {Record<string, any>} existing what the account has stored @param {any} incoming
 * @returns {{ value: any } | null} what to store, or null when nothing changes
 */
function joinedEntry (storeDef, key, existing, incoming) {
  if (storeDef === caches.HISTORY && key === 'animeEpisodeProgress') return { value: mergeProgressLists(existing[key], incoming) }
  if (storeDef === caches.HISTORY && key === 'animeResolvedHash') return { value: mergeHashLists(existing[key], incoming) }
  // The shows whose records are in their own numbers already (seasonal/grab/ownNumbers.js): what comes along is not moved once more.
  if (storeDef === caches.GENERAL && key === 'episodeZeroShows') return { value: { ...plainObject(incoming), ...plainObject(existing[key]) } }
  if (storeDef === caches.GENERAL && key === SAVED_EPISODES_KEY) {
    const merged = { ...plainObject(existing[key]) }
    for (const [epId, entry] of Object.entries(plainObject(incoming))) {
      if (!entry || typeof entry !== 'object') continue
      const cur = merged[epId]
      if (!cur || (Number(entry.savedAt) || 0) >= (Number(cur.savedAt) || 0)) merged[epId] = entry
    }
    return { value: merged }
  }
  if (storeDef === caches.GENERAL && ['stagingTorrents', 'seedingTorrents', 'completedTorrents'].includes(key)) {
    const prev = Array.isArray(existing[key]) ? existing[key] : []
    const merged = [...new Set([...prev, ...(Array.isArray(incoming) ? incoming : [])])]
    return merged.length !== prev.length || !(key in existing) ? { value: merged } : null
  }
  if (storeDef === caches.GENERAL && ['torrentEpisodeRows', 'torrentStagedTargets'].includes(key)) {
    const next = plainObject(incoming)
    return Object.keys(next).length || !(key in existing) ? { value: { ...plainObject(existing[key]), ...next } } : null
  }
  if (storeDef === caches.GENERAL && key === 'loadedTorrent') {
    const hasPrev = Object.keys(plainObject(existing[key])).length > 0
    return (!hasPrev && Object.keys(plainObject(incoming)).length) || !(key in existing) ? { value: incoming } : null
  }
  return key in existing ? null : { value: incoming }
}

/**
 * The download in the player is in no other list. Where the account has one of its own there, this one joins the account's finished
 * list, from where it can be resumed: it was in neither (audit 2027-01-01). One that is streamed keeps its row in the lists anyway.
 * @param {Record<string, any>} existing what the account has stored @param {any} incoming the other's `loadedTorrent`
 * @returns {string} its hash, or '' when it needs no other place
 */
function loadedWithoutPlace (existing, incoming) {
  const hash = typeof incoming?.infoHash === 'string' ? incoming.infoHash : ''
  const own = plainObject(existing.loadedTorrent)
  if (!hash || incoming.torbox || !Object.keys(own).length || String(own.infoHash).toLowerCase() === hash.toLowerCase()) return ''
  return ['stagingTorrents', 'seedingTorrents', 'completedTorrents'].some((key) => Array.isArray(existing[key]) && existing[key].some((one) => String(one).toLowerCase() === hash.toLowerCase())) ? '' : hash
}

/**
 * Puts that download on the finished list among the entries to store.
 * @param {Array<[any, string, any]>} entries @param {Record<string, any>} existing @param {any} loaded
 */
function listLoaded (entries, existing, loaded) {
  const hash = loadedWithoutPlace(existing, loaded)
  if (!hash) return
  const list = entries.find(([, key]) => key === 'completedTorrents')
  if (list) list[2] = [...new Set([...list[2], hash])]
  else entries.push([caches.GENERAL, 'completedTorrents', [...(Array.isArray(existing.completedTorrents) ? existing.completedTorrents : []), hash]])
}

/** Whether the downloads listed here are known in another folder than the older ones: the engine finds only those of the folder in use. */
const keepsOwnFolder = (existing, legacy) => holdsDownloads(existing) && folderOf(existing.settings) !== folderOf(legacy.settings)

/** What a general entry becomes when the older storage is taken over (olderStorage.js). @returns {{ value: any } | null} null: as it is */
function olderGeneralEntry (key, existing, value, legacy) {
  if (key === 'settings') return { value: withOlderSettings(existing.settings, value, { keepsFolder: holdsDownloads(existing) }) }
  if (!(key in existing) && !DOWNLOAD_KEYS.includes(key)) return { value }
  if (key === 'syncQueueAni' || key === 'syncQueueMal') return { value: withOlderQueue(existing[key], value) }
  if (key === 'sync' && !existing.sync?.length) return { value }
  if (DOWNLOAD_KEYS.includes(key) && keepsOwnFolder(existing, legacy)) return null
  return joinedEntry(caches.GENERAL, key, existing, value)
}

/** Older positions without those of a show started over, or of the whole history reset, since. */
function withoutOwnResets (key, existing, value) {
  if (key !== 'animeEpisodeProgress' || !Array.isArray(value)) return value
  const resets = plainObject(existing.animeEpisodeProgressResets)
  return withoutResetPositions(value, existing[HISTORY_RESET_KEY] || 0).filter((item) => !((Number(item?.updatedAt) || 0) <= (Number(resets[item?.mediaId]) || 0)))
}

/** Stored history without the lists that are no list: signing in used to store the remembered downloads as `{}`, and every later one failed. */
const withoutBrokenLists = (data) => Object.fromEntries(Object.entries(data || {}).filter(([key, value]) => !Array.isArray(historyDefaults[key]) || Array.isArray(value)))

class Cache {
  /** @type {string} */
  cacheID = resolveInitialCacheId()
  /** @type {import('simple-store-svelte').Writable<GeneralDefaults>} */
  general
  /** @type {import('simple-store-svelte').Writable<any>} */
  user_lists
  /** @type {import('simple-store-svelte').Writable<any>} */
  history
  /** @type {import('simple-store-svelte').Writable<NotifyDefaults>} */
  notifications
  /** @type {import('simple-store-svelte').Writable<ExtensionDefaults>} */
  extensions
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_notifications
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_following
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_recommendations
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_mappings
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_compound
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_episodes
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_rss
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_search
  /** @type {import('simple-store-svelte').Writable<any>} */
  query_search_ids
  /** @type {Map<string, any>} */
  #pending = new Map()
  /** O(1) lookup from MyAnimeList ID to AniList mediaCache key. @type {Map<number, string>} */
  #malIdIndex = new Map()
  /** The `cachedAt` a show is stored with, where the one held here is newer. @type {Map<string, number>} */
  #storedAges = new Map()
  /** Per-cache pending dirty/deleted key hints from Cache's own mutation methods, surviving queued nested Svelte notifications. @type {Map<string, { dirtyKeys: Set<string>, deletedKeys: Set<string> }>} */
  #pendingHints = new Map()
  /** Eviction scheduler handles, cleared on destroy(). */
  #evictionStartup = null
  #evictionInterval = null
  #evictionRetry = null
  #destroyed = false
  /** The stores that could not be read at this start (their names): started empty, which is not the same as being empty. */
  unreadStores = new Set()
  /** In a store that was read in part, the keys that could not be. @type {Map<string, Set<string>>} */
  #unreadKeys = new Map()
  /** @type {import('simple-store-svelte').Writable<string>} */
  status
  /** @type {PageStore} */
  page
  /** @type {AnilistClient} */
  anilistClient

  /** @type {Set<() => void>} Told before everything waiting is stored, so that what they still hold back comes along. */
  #beforeFlush = new Set()
  /** @type {Array<() => void>} */
  subscribers = []
  /** @type {Promise<void>} A promise that resolves when the cache has been fully initialized. */
  isReady

  constructor() {
    this.isReady = this.#initialize()
  }

  /**
   * Executes a synchronous store mutation while supplying exact dirty/deleted keys so the
   * persistence subscriber only inspects changed entries instead of scanning the entire store.
   *
   * @template T
   * @param {string} cacheKey
   * @param {Iterable<string> | null} dirtyKeys
   * @param {Iterable<string> | null} deletedKeys
   * @param {() => T} fn
   * @returns {T}
   */
  #runWithHint(cacheKey, dirtyKeys, deletedKeys, fn) {
    let entry = this.#pendingHints.get(cacheKey)
    if (!entry) {
      entry = { dirtyKeys: new Set(), deletedKeys: new Set() }
      this.#pendingHints.set(cacheKey, entry)
    }
    if (dirtyKeys) {
      for (const k of dirtyKeys) entry.dirtyKeys.add(String(k))
    }
    if (deletedKeys) {
      for (const k of deletedKeys) entry.deletedKeys.add(String(k))
    }
    try {
      return fn()
    } catch (error) {
      this.#pendingHints.delete(cacheKey)
      throw error
    }
  }

  /**
   * Whether an entry could not be read at this start: the app then goes on with a default, which says nothing about what is stored.
   *
   * @param {typeof caches[keyof typeof caches]} cache
   * @param {string} key
   * @returns {boolean}
   */
  isUnread(cache, key) {
    return this.unreadStores.has(cache.key) || !!this.#unreadKeys.get(cache.key)?.has(String(key))
  }

  /**
   * Returns the database name for the given cache, shared DB for shared caches, user DB otherwise.
   *
   * @param {typeof caches[keyof typeof caches]} cache
   * @returns {string}
   */
  #getDatabase(cache) {
    return cache.shared ? SHARED_DB_NAME : this.cacheID
  }

  /**
   * Runs a full eviction pass across all configured caches, respecting the per-run deletion budget.
   * Handles nested query stores, flat IDB caches, and the media cache separately.
   *
   * @param {Map<string, Object>} cacheMap
   */
  async #runEviction(cacheMap) {
    const now = Date.now()
    let totalPurged = 0
    const purgedByCacheKey = {}
    const evictableCaches = Object.values(caches).filter(cache => cache.expiryOffset)
    debug(`Eviction: Pass started, evaluating ${evictableCaches.length} caches: ${evictableCaches.map(cache => cache.key).join(', ')}`)

    /** Selects expired entries from a store object, respecting the remaining budget. */
    const selectExpired = (storeEntries, expiryOffset, budget) => {
      const expired = []
      if (budget <= 0) return expired
      for (const key in storeEntries) {
        if (!Object.prototype.hasOwnProperty.call(storeEntries, key)) continue
        const entry = storeEntries[key]
        if (entry && typeof entry === 'object' && entry.expiry != null && now > entry.expiry + expiryOffset) {
          expired.push(key)
          if (expired.length >= budget) break
        }
      }
      return expired
    }

    /** Selects the oldest entries beyond maxEntries, respecting the remaining budget and skipping already-expired keys. */
    const selectOverflow = (storeEntries, expiredSet, maxEntries, budget) => {
      const entries = []
      let totalRemaining = 0
      for (const key in storeEntries) {
        if (!Object.prototype.hasOwnProperty.call(storeEntries, key) || expiredSet.has(key)) continue
        totalRemaining++
        const entry = storeEntries[key]
        if (entry && typeof entry === 'object') entries.push([key, entry.cachedAt ?? 0])
      }
      if (totalRemaining <= maxEntries) return { overflow: [], before: totalRemaining }
      const overflowCount = Math.min(totalRemaining - maxEntries, budget)
      entries.sort((a, b) => a[1] - b[1])
      return { overflow: entries.slice(0, overflowCount).map(([key]) => key), before: totalRemaining }
    }

    /**
     * Purges expired then overflow entries from a single store by mutating the svelte store directly.
     * The store's subscriber (wired in #initialize) diffs the change and persists it via the batch writer.
     *
     * @param {string} label Used for debug logging.
     * @param {import('simple-store-svelte').Writable<any>} store The svelte store to mutate.
     * @param {Object} storeEntries The in-memory snapshot used to compute what's expired/overflowing.
     * @param {number} expiryOffset How long after the expiry to wait before purging data.
     * @param {number} maxEntries How many entries (keys) are allowed before purging oldest data first.
     * @returns {number} Count purged.
     */
    const purgeStore = (label, store, storeEntries, expiryOffset, maxEntries) => {
      let purged = 0

      const expired = selectExpired(storeEntries, expiryOffset, EVICTION_MAX_PER_RUN - totalPurged)
      if (expired.length) {
        this.#runWithHint(label, null, expired, () => {
          store.update(value => {
            for (const key of expired) delete value[key]
            return value
          })
        })
        purged += expired.length
        debug(`Eviction: Purged ${expired.length} expired entries from ${label}`)
      } else if (debug.enabled) {
        debug(`Eviction: No expired entries for ${label} (${Object.keys(storeEntries).length} total)`)
      }

      const remainingBudget = EVICTION_MAX_PER_RUN - totalPurged - purged
      if (remainingBudget <= 0) return purged

      const expiredSet = new Set(expired)
      const { overflow, before } = selectOverflow(storeEntries, expiredSet, maxEntries, remainingBudget)
      if (overflow.length) {
        this.#runWithHint(label, null, overflow, () => {
          store.update(value => {
            for (const key of overflow) delete value[key]
            return value
          })
        })
        purged += overflow.length
        debug(`Eviction: The ${label} cache overflowed by ${overflow.length} entries, purged oldest (was ${before}, limit ${maxEntries})`)
      }
      return purged
    }

    for (const cacheDefinition of Object.values(caches)) {
      if (!cacheDefinition.expiryOffset) continue
      if (totalPurged >= EVICTION_MAX_PER_RUN) break

      const { key: cacheKey, expiryOffset, maxEntries } = cacheDefinition
      const storeEntries = cacheKey === caches.MEDIA_CACHE.key ? (mediaCache?.value || {}) : cacheMap.get(cacheKey)
      if (!storeEntries) continue
      const store = cacheKey === caches.MEDIA_CACHE.key ? mediaCache : this[cacheDefinition.key]
      if (!store) continue

      const purged = purgeStore(cacheKey, store, storeEntries, expiryOffset, maxEntries)
      if (purged) {
        totalPurged += purged
        purgedByCacheKey[cacheKey] = (purgedByCacheKey[cacheKey] || 0) + purged
      }
    }

    if (totalPurged > 0) debug(`Eviction: Pass complete, total: ${totalPurged}, ${Object.entries(purgedByCacheKey).map(([k, v]) => `${k}:${v}`).join(', ')}`)
    else debug('Eviction: Pass complete, nothing to purge')
  }

  /**
   * Starts the eviction scheduler, deferring the first run by {@link EVICTION_STARTUP_DELAY}
   * then repeating every {@link EVICTION_INTERVAL}. Skips runs while offline or while
   * the player is fullscreen, retrying after 30 seconds instead.
   *
   * @param {Map<string, Object>} cacheMap
   */
  async #startEvictionScheduler(cacheMap) {
    let running = false
    if (!this.status) {
      const { status } = await import('@/modules/networking.js')
      this.status = status
    }
    if (!this.page) {
      const { page } = await import('@/modules/navigation.js')
      this.page = page
    }
    if (this.#destroyed) return

    /**
     * Attempts a single eviction pass. Skips if one is already running or a retry is pending.
     * If conditions aren't met (offline or fullscreen player), schedules a single retry in 30s.
     */
    const run = async () => {
      if (this.#destroyed || running || this.#evictionRetry) return
      if (this.status?.value?.match(/offline/i) || (this.page?.value === this.page?.PLAYER && document.fullscreenElement)) {
        debug('Eviction: Skipping run, offline or player is fullscreen, retrying in 30s')
        this.#evictionRetry = setTimeout(() => {
          this.#evictionRetry = null
          run()
        }, 30_000)
        this.#evictionRetry.unref?.()
        return
      }
      running = true
      try {
        await this.#runEviction(cacheMap)
      } finally {
        running = false
      }
    }

    this.#evictionStartup = setTimeout(() => {
      this.#evictionStartup = null
      if (this.#destroyed) return
      run()
      this.#evictionInterval = setInterval(run, EVICTION_INTERVAL)
      this.#evictionInterval.unref?.()
    }, EVICTION_STARTUP_DELAY)

    this.#evictionStartup.unref?.()
  }

  /**
   * Initializes the cache by loading necessary data into memory.
   * @returns {Promise<void>}
   */
  async #initialize() {
    debug(`Loading caches with id: ${this.cacheID}...`)
    // Open shared DB first so any v1->v2 migration on the user DB finds it in openDBs.
    await open(SHARED_DB_NAME)
    await open(this.cacheID)
    // One-time non-destructive migration from legacy numeric-only DB name (e.g. "12345") to provider-namespaced key ("anilist:12345").
    await this.#moveLegacyStorage(this.cacheID).catch((err) => debug(`Legacy DB migration skipped for ${this.cacheID}:`, err))
    const cacheTypes = [
      // USER DB
      { key: caches.GENERAL, writable: (data) => this.general = writable({ ...generalDefaults, ...deepClone(data) }) },
      { key: caches.USER_LISTS, writable: (data) => this.user_lists = writable(deepClone(data)) },
      { key: caches.HISTORY, writable: (data) => this.history = writable({ ...deepClone(historyDefaults), ...deepClone(withoutBrokenLists(data)) }) },
      { key: caches.NOTIFICATIONS, writable: (data) => this.notifications = writable({ ...notifyDefaults, ...deepClone(data) }) },
      { key: caches.QUERY_NOTIFICATIONS, writable: (data) => this.query_notifications = writable(data) },
      { key: caches.QUERY_FOLLOWING, writable: (data) => this.query_following = writable(data) },
      { key: caches.QUERY_RECOMMENDATIONS, writable: (data) => this.query_recommendations = writable(data) },
      // SHARED DB
      { key: caches.MEDIA_CACHE, writable: (data) => mediaCache = writable(data) },
      { key: caches.EXTENSIONS, writable: (data) => this.extensions = writable({ ...extensionDefaults, ...deepClone(data) }) },
      { key: caches.QUERY_MAPPINGS, writable: (data) => this.query_mappings = writable(data) },
      { key: caches.QUERY_COMPOUND, writable: (data) => this.query_compound = writable(data) },
      { key: caches.QUERY_EPISODES, writable: (data) => this.query_episodes = writable(data) },
      { key: caches.QUERY_SEARCH_IDS, writable: (data) => this.query_search_ids = writable(data) },
      { key: caches.QUERY_SEARCH, writable: (data) => this.query_search = writable(data) },
      { key: caches.QUERY_RSS, writable: (data) => this.query_rss = writable(data) }
    ]

    /**
     * In-memory representation of all cache object stores.
     * For small mutable stores this holds a deep-cloned shadow; for large reference-replaced stores
     * (`MEDIA_CACHE`, `QUERY_*`) this holds a shallow reference shadow to avoid duplicating RAM.
     *
     * @type {Map<string, Object>} cacheKey: { key: value }
     */
    const cacheMap = new Map()
    // Load all 15 object stores concurrently across the two open IndexedDB connections.
    await Promise.all(cacheTypes.map(async ({ key }) => {
      try {
        let data
        try {
          data = await loadAll(this.#getDatabase(key), key)
        } catch (error) {
          debug(`Recovery: Normal load failed for ${key.key}, attempting recovery:`, error.message)
          const unread = {}
          const recovered = await recoverCache(this.#getDatabase(key), key, unread)
          if (Object.keys(recovered).length > 0) {
            // What was read is used as it is, and the store is left alone: a key that failed now may be read at the next start. Only
            // stores that are asked for again anyway (`expiryOffset`) lose their broken keys, so they are read at once next time.
            if (unread.keys.size && key.expiryOffset) {
              await remove(this.#getDatabase(key), key, [...unread.keys]).catch(error => debug(`Recovery: Failed to drop the unreadable keys of ${key.key}:`, error))
            } else if (unread.keys.size) this.#unreadKeys.set(key.key, unread.keys)
          } else {
            debug(`Recovery: No data could be recovered from ${key.key}, returning empty cache`)
            this.unreadStores.add(key.key) // not read: what it holds is not written over with defaults unasked (settings.js)
          }
          data = recovered
        }
        cacheMap.set(key.key, REFERENCE_REPLACED_CACHES.has(key.key) ? { ...data } : data)
        return { key, data }
      } catch (error) {
        debug(`Recovery: Critical error loading ${key.key}, using empty cache:`, error)
        this.unreadStores.add(key.key)
        cacheMap.set(key.key, {})
        return { key, data: {} }
      }
    })).then((loaded) => {
      for (let i = 0; i < cacheTypes.length; i++) {
        cacheTypes[i].writable(loaded[i].data)
      }
    })
    // The default standing in for what could not be read is no change: it is not saved over what the store holds.
    for (const { key } of cacheTypes) {
      if (REFERENCE_REPLACED_CACHES.has(key.key)) continue
      const shadow = cacheMap.get(key.key)
      for (const [subKey, value] of Object.entries(this[key.key].value)) if (this.isUnread(key, subKey) && !(subKey in shadow)) shadow[subKey] = deepClone(value)
    }
    // Share the live array references for ALWAYS_ENQUEUE_HISTORY_KEYS so we drop duplicate startup copies
    // and unhinted updates to other history keys skip re-writing unchanged large arrays.
    const historyShadow = cacheMap.get(caches.HISTORY.key)
    if (historyShadow && this.history?.value) {
      for (const subKey of ALWAYS_ENQUEUE_HISTORY_KEYS) {
        if (Object.prototype.hasOwnProperty.call(this.history.value, subKey)) {
          historyShadow[subKey] = this.history.value[subKey]
        }
      }
    }

    // Merge user media entries (mediaListEntry, isFavourite) from user_lists into mediaCache
    const mediaEntry = this.user_lists.value['entries'] || {}
    if (Object.keys(mediaEntry).length > 0) {
      let merged = 0
      mediaCache.update(medias => {
        for (const [id, entries] of Object.entries(mediaEntry)) {
          if (medias[id]) {
            medias[id] = { ...medias[id], ...entries }
            merged++
          }
        }
        return medias
      })
      debug(`Merged ${merged}/${Object.keys(mediaEntry).length} user media entries from user_lists into mediaCache`)
    }
    if (typeof this._localEntryLookup === 'function') {
      mediaCache.update(medias => {
        let changed = false
        for (const [id, media] of Object.entries(medias || {})) {
          if (!media || media.mediaListEntry) continue
          const local = this._localEntryLookup(Number(id))
          if (local) {
            medias[id] = { ...media, mediaListEntry: local }
            changed = true
          }
        }
        return changed ? medias : medias
      })
    }
    // Sync the shallow shadow and MAL->AniList index after merging user_lists into mediaCache.
    cacheMap.set(caches.MEDIA_CACHE.key, { ...(mediaCache.value || {}) })
    this.#malIdIndex.clear()
    for (const [id, media] of Object.entries(mediaCache.value || {})) {
      if (media?.idMal != null) this.#malIdIndex.set(Number(media.idMal), id)
    }

    this.subscribers = cacheTypes.map(({ key }) => {
      const dbName = this.#getDatabase(key)
      const batchWriter = getBatchWriter(dbName)
      const store = key.key === caches.MEDIA_CACHE.key ? mediaCache : this[key.key]
      const isRefReplaced = REFERENCE_REPLACED_CACHES.has(key.key)
      // A store's subscriber is called once at once with what was just loaded from the same database: comparing every loaded entry
      // with its own stored copy found nothing to write and cost the start ~0.35 s (speed climb, 2026-11-10). That first call is
      // skipped; later updates use dirty-key hints or pointer identity to avoid O(N) deep-equal scans.
      let first = true
      return store.subscribe(value => {
        if (first) { first = false; return }
        const storeEntries = cacheMap.get(key.key) || {}
        const currentObj = value || {}
        const hint = this.#pendingHints.get(key.key) || null
        if (hint) this.#pendingHints.delete(key.key)
        const deletedKeys = []

        // Sync user-specific fields into user_lists['entries'] when they change
        if (key.key === caches.MEDIA_CACHE.key) {
          let updatedEntries = null
          let entriesChanged = false
          const checkMediaKey = (subKey) => {
            const subValue = currentObj[subKey]
            const prevSubValue = storeEntries[subKey]
            if (subValue === prevSubValue) return
            const readAt = Number(subValue?.cachedAt) || 0
            const storedAge = this.#storedAges.get(subKey) ?? (Number(prevSubValue?.cachedAt) || 0)
            if (!isSameShow(prevSubValue, subValue) || (readAt !== storedAge && !(storedAge > 0 && readAt > storedAge && readAt - storedAge < STORED_AGE_MAX_MS))) {
              batchWriter.enqueue(key, subKey, stripUserFields(subValue))
              this.#storedAges.delete(subKey)
            } else if (readAt !== storedAge) this.#storedAges.set(subKey, storedAge)
            if (prevSubValue?.idMal != null && prevSubValue.idMal !== subValue?.idMal) {
              const prevMal = Number(prevSubValue.idMal)
              if (this.#malIdIndex.get(prevMal) === subKey) this.#malIdIndex.delete(prevMal)
            }
            if (subValue?.idMal != null) this.#malIdIndex.set(Number(subValue.idMal), subKey)
            storeEntries[subKey] = subValue

            const userFields = extractUserFields(subValue)
            const hasEntry = !!(userFields.mediaListEntry || userFields.isFavourite)
            const baseEntries = updatedEntries || this.user_lists.value['entries'] || {}
            if (hasEntry && !equal(baseEntries[subKey], userFields)) {
              if (!updatedEntries) updatedEntries = { ...baseEntries }
              updatedEntries[subKey] = userFields
              entriesChanged = true
            } else if (!hasEntry && baseEntries[subKey]) {
              if (!updatedEntries) updatedEntries = { ...baseEntries }
              delete updatedEntries[subKey]
              entriesChanged = true
            }
          }
          if (hint) {
            if (hint.dirtyKeys) {
              for (const rawKey of hint.dirtyKeys) {
                const subKey = String(rawKey)
                if (Object.prototype.hasOwnProperty.call(currentObj, subKey)) checkMediaKey(subKey)
              }
            }
            if (hint.deletedKeys) {
              for (const rawKey of hint.deletedKeys) {
                const subKey = String(rawKey)
                if (!(subKey in currentObj) && Object.prototype.hasOwnProperty.call(storeEntries, subKey)) {
                  const prevSubValue = storeEntries[subKey]
                  if (prevSubValue?.idMal != null && this.#malIdIndex.get(Number(prevSubValue.idMal)) === subKey) {
                    this.#malIdIndex.delete(Number(prevSubValue.idMal))
                  }
                  delete storeEntries[subKey]
                  deletedKeys.push(subKey)
                }
              }
            }
          } else {
            for (const subKey in currentObj) {
              if (Object.prototype.hasOwnProperty.call(currentObj, subKey)) checkMediaKey(subKey)
            }
            for (const subKey in storeEntries) {
              if (Object.prototype.hasOwnProperty.call(storeEntries, subKey) && !(subKey in currentObj)) {
                const prevSubValue = storeEntries[subKey]
                if (prevSubValue?.idMal != null && this.#malIdIndex.get(Number(prevSubValue.idMal)) === subKey) {
                  this.#malIdIndex.delete(Number(prevSubValue.idMal))
                }
                delete storeEntries[subKey]
                deletedKeys.push(subKey)
              }
            }
          }
          if (entriesChanged && updatedEntries) {
            this.#runWithHint(caches.USER_LISTS.key, ['entries'], null, () => {
              this.user_lists.update(lists => {
                lists['entries'] = updatedEntries
                return lists
              })
            })
          }
        } else {
          const checkKey = (subKey, fromHint = false) => {
            const subValue = currentObj[subKey]
            const prevSubValue = storeEntries[subKey]
            if (key.key === caches.HISTORY.key && ALWAYS_ENQUEUE_HISTORY_KEYS.has(subKey)) {
              if (!fromHint && subValue === prevSubValue) return
              batchWriter.enqueue(key, subKey, subValue)
              storeEntries[subKey] = subValue
              return
            }
            if (isRefReplaced && subValue === prevSubValue) return
            if (!equal(prevSubValue, subValue)) {
              batchWriter.enqueue(key, subKey, subValue)
              storeEntries[subKey] = isRefReplaced ? subValue : deepClone(subValue)
            } else if (isRefReplaced) {
              storeEntries[subKey] = subValue
            }
          }
          if (hint) {
            if (hint.dirtyKeys) {
              for (const rawKey of hint.dirtyKeys) {
                const subKey = String(rawKey)
                if (Object.prototype.hasOwnProperty.call(currentObj, subKey)) checkKey(subKey, true)
              }
            }
            if (hint.deletedKeys) {
              for (const rawKey of hint.deletedKeys) {
                const subKey = String(rawKey)
                if (!(subKey in currentObj) && Object.prototype.hasOwnProperty.call(storeEntries, subKey)) {
                  delete storeEntries[subKey]
                  deletedKeys.push(subKey)
                }
              }
            }
          } else {
            for (const subKey in currentObj) {
              if (Object.prototype.hasOwnProperty.call(currentObj, subKey)) checkKey(subKey, false)
            }
            for (const subKey in storeEntries) {
              if (Object.prototype.hasOwnProperty.call(storeEntries, subKey) && !(subKey in currentObj)) {
                delete storeEntries[subKey]
                deletedKeys.push(subKey)
              }
            }
          }
        }
        if (deletedKeys.length) {
          remove(dbName, key, deletedKeys).catch(error => debug(`Failed to remove ${deletedKeys.length} key(s) from ${key.key}`, error))
        }
        cacheMap.set(key.key, storeEntries)
      })
    })
    this.#cacheMap = cacheMap

    if (migrationStatus.value) migrationStatus.set('Migration complete, loading your cached data...')

    this.#startEvictionScheduler(cacheMap)
    debug('Caches have successfully been loaded!')
  }

  /** @type {Map<string, Object> | null} */
  #cacheMap = null

  /**
   * Takes over what an older version stored under an account's number alone. All of it is written at once with the note that it is done:
   * stopped half-way, the next start does it again. It went store by store, and one that had the settings but not yet the watch history
   * was taken for finished (audit 2027-01-01). A store that is empty here although the move ran is such a case and is filled now; one
   * that cannot be read is asked for again at the next start. General entries written before the move ran (olderStorage.js) are no move
   * either: the older ones are put together with them, once also where an earlier version noted it as done.
   * @param {string} cacheID
   * @returns {Promise<string[]>} the older stores that could not be read
   */
  async #moveLegacyStorage (cacheID) {
    const legacyID = /^(?:anilist|myanimelist):(\d+)$/.exec(cacheID)?.[1]
    if (!legacyID) return []
    const noted = await get(cacheID, caches.GENERAL, LEGACY_MOVED_KEY)
    if (noted === LEGACY_MOVED) return []
    const dbs = typeof indexedDB?.databases === 'function' ? await indexedDB.databases() : null
    const here = []
    const left = []
    let isUndecided = false
    let wasSkipped = false
    if (!dbs || dbs.some((d) => d?.name === legacyID)) {
      for (const storeDef of [caches.GENERAL, caches.NOTIFICATIONS, caches.HISTORY, caches.USER_LISTS]) {
        const isGeneral = storeDef === caches.GENERAL
        const existing = await loadAll(cacheID, storeDef)
        const isLate = Array.isArray(noted) && noted.includes(storeDef.key)
        const isMoved = Array.isArray(noted) ? !isLate : noted === true || Object.keys(existing).length > 0
        // What was watched since stays, so the older history can only add to it.
        const isJoined = isMoved && !Array.isArray(noted) && (isGeneral || (wasSkipped && storeDef === caches.HISTORY))
        if (isMoved && !isJoined) continue
        let legacy
        try {
          legacy = await loadAll(legacyID, storeDef)
        } catch {
          left.push(storeDef.key)
          if (isJoined && isGeneral) isUndecided = true // whether it was moved is not known: looked at again at the next start
          continue
        }
        if (isGeneral && isJoined) {
          if (!wasNeverMoved(existing, legacy)) continue
          wasSkipped = true
        }
        for (const [key, value] of Object.entries(legacy)) {
          const joined = isGeneral ? olderGeneralEntry(key, existing, value, legacy) : joinedEntry(storeDef, key, existing, storeDef === caches.HISTORY ? withoutOwnResets(key, existing, value) : value)
          if (joined) here.push([storeDef, key, joined.value])
        }
        if (isGeneral && !keepsOwnFolder(existing, legacy)) listLoaded(here, existing, legacy.loadedTorrent)
      }
    }
    if (!isUndecided) here.push([caches.GENERAL, LEGACY_MOVED_KEY, left.length ? left : LEGACY_MOVED])
    await putTogether(cacheID, here)
    return left
  }

  /**
   * Before anything is written into the storage of an account that is not open: what an older version stored for it goes first.
   * @param {string} cacheID
   * @returns {Promise<void>} Rejects when its general entries cannot be read now: nothing may be written there then.
   */
  async takeOverOlder (cacheID) {
    if ((await this.#moveLegacyStorage(cacheID)).includes(caches.GENERAL.key)) throw new Error('The older storage of this account cannot be read now')
  }

  /**
   * Releases all resources held by this cache and marks it as inactive.
   *
   * Unsubscribes listeners, clears pending operations and lookup maps,
   * nulls stored data to enable garbage collection, and logs its destruction.
   * After calling, this instance should not be used.
   */
  destroy() {
    this.#destroyed = true
    clearTimeout(this.#evictionStartup)
    clearInterval(this.#evictionInterval)
    clearTimeout(this.#evictionRetry)
    this.#evictionStartup = null
    this.#evictionInterval = null
    this.#evictionRetry = null
    this.subscribers.forEach((unsubscribe) => unsubscribe())
    this.subscribers = []
    this.#pending.clear()
    this.#pendingHints.clear()
    this.#malIdIndex.clear()
    this.#storedAges.clear()
    this.#cacheMap?.clear()
    this.#cacheMap = null
    this.flush().finally(() => {
      openDBs.get(this.cacheID)?.then(database => database.close()).catch(() => {})
      openDBs.delete(this.cacheID)
      batchWriters.delete(this.cacheID)
    })
    this.general = null
    this.user_lists = null
    this.history = null
    this.notifications = null
    this.query_notifications = null
    this.query_following = null
    this.query_recommendations = null
    this.query_mappings = null
    this.query_compound = null
    this.extensions = null
    this.query_episodes = null
    this.query_search_ids = null
    this.query_search = null
    this.query_rss = null
    mediaCache = null
    debug(`Cache with ID ${this.cacheID} has been destroyed.`)
  }

  /**
   * Immediately persists queued user and shared cache writes to IndexedDB.
   *
   * @returns {Promise<void>} Resolves after all pending writes have completed.
   */
  async flush() {
    await this.isReady
    if (!this.#destroyed) for (const fn of this.#beforeFlush) try { fn() } catch (error) { debug('A last change could not be taken along', error) }
    await Promise.all([
      batchWriters.get(this.cacheID)?.flushNow(),
      batchWriters.get(SHARED_DB_NAME)?.flushNow()
    ])
  }

  /**
   * For what is stored a moment later than it changes: called before everything waiting is stored (the app closing, going to the
   * background, another account), and never once this cache is closed.
   *
   * @param {() => void} fn
   */
  onBeforeFlush(fn) {
    this.#beforeFlush.add(fn)
  }

  /**
   * Updates the cache for a specific key.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {number|string} key The key for the specific cache entry (e.g., media ID).
   * @param {Object} data The cache object to store.
   * @warn Do not use this outside of {@link Cache}, use {@link cacheEntry} instead.
   */
  #update(cache, key, data) {
    const store = this[cache.key]
    this.#runWithHint(cache.key, [String(key)], null, () => {
      store.update((value) => {
        const current = value[key]
        value[key] = typeof data === 'function' ? data(current) : data
        return value
      })
    })
  }

  /**
   * Transfers all cached data from the current cache to a new cache ID and then purges the old cache.
   * Only keeps necessary info like settings, notifications, watch history, and previous magnet links excluding caches like queries and user lists as they can't be used.
   * The downloads and saved episodes stay: whether they can come along depends on the download folders (settings.js `takeDownloadsAlong`).
   *
   * @param {string} newCacheID The ID of the new cache to which data should be transferred.
   * @returns {Promise<void>} Resolves when the data has been successfully transferred and the old cache purged.
   */
  async abandon(newCacheID, { preserveOld = false } = {}){
    const oldCacheID = this.cacheID
    if (!newCacheID || newCacheID === oldCacheID) return
    this.cacheID = newCacheID
    let allRead = true
    // What an older version stored for the account goes before anything of this one: written into first, it was never taken over.
    const older = await this.#moveLegacyStorage(newCacheID).catch((error) => { debug(`The older storage of ${newCacheID} cannot be read now, nothing is added to it:`, error) })
    if (!older) return
    for (const [storeDef, storeData] of [[caches.GENERAL, this.general.value], [caches.NOTIFICATIONS, this.notifications.value], [caches.HISTORY, this.history.value]]) {
      if (older.includes(storeDef.key)) {
        allRead = false
        continue
      }
      let existing = {}
      // What the account has and could not be read is not written over: it is not known to be empty.
      const unread = {}
      try {
        existing = await loadAll(newCacheID, storeDef)
      } catch {
        existing = await recoverCache(newCacheID, storeDef, unread)
      }
      if (unread.all || unread.keys?.size) allRead = false
      if (unread.all) continue
      for (const [key, keyValue] of Object.entries(storeData || {})) {
        if (unread.keys?.has(key)) continue
        // A note of this storage alone: with it the account's own older positions would count as reset.
        if (key === HISTORY_RESET_KEY || key === LEGACY_MOVED_KEY) continue
        if (storeDef === caches.GENERAL && (DOWNLOAD_KEYS.includes(key) || key === SAVED_EPISODES_KEY)) continue
        try {
          const joined = joinedEntry(storeDef, key, existing, keyValue)
          if (joined) await putMany(newCacheID, storeDef, [[key, joined.value]])
          // Positions from before the account's own last reset came along: they are kept, so that reset no longer counts.
          if (joined && key === 'animeEpisodeProgress' && existing[HISTORY_RESET_KEY] && joined.value.some((item) => (Number(item?.updatedAt) || 0) <= existing[HISTORY_RESET_KEY])) await putMany(newCacheID, storeDef, [[HISTORY_RESET_KEY, 0]])
        } catch (error) {
          debug(`IDB update failed for ${newCacheID}:${key}:`, error)
        }
      }
    }
    if (!preserveOld && allRead && oldCacheID === 'default') {
      // What was watched signed out is kept for after signing out (R344: "still keep it if you decided to sign out so it's not
      // lost"): the guest's store is emptied of everything else, and its watch history and episode positions are put back.
      const guestHistory = GUEST_KEPT_HISTORY_KEYS
        .map((key) => [key, this.history.value?.[key]])
        .filter(([, value]) => Array.isArray(value) && value.length)
      const guestDownloads = [...DOWNLOAD_KEYS, SAVED_EPISODES_KEY].map((key) => [key, this.general.value?.[key]]).filter(([, value]) => Object.keys(value || {}).length)
      await purge(oldCacheID)
      if (guestHistory.length) {
        try {
          await putMany(oldCacheID, caches.HISTORY, guestHistory)
        } catch (error) {
          debug(`IDB update failed for ${oldCacheID}: the watch history kept for after signing out:`, error)
        }
      }
      try {
        await putMany(oldCacheID, caches.GENERAL, guestDownloads)
      } catch (error) {
        debug(`IDB update failed for ${oldCacheID}: the downloads and saved episodes kept there:`, error)
      }
    }
  }

  /**
   * The downloads and the episodes saved on this device go with the viewer from one account (or signed out) to another: they lie on
   * this device, and a list left behind would be out of date as soon as one of them is removed under the other account. So they are
   * moved, not copied, and joined with what the other one has. Read from what is stored: flush first.
   *
   * @param {string} fromID @param {string} toID
   * @param {{ torrents?: boolean, settings?: Record<string, any> }} [opts] `torrents`: false leaves the downloads where they are and
   *   moves the saved episodes alone; `settings`: stored with them for the other account
   * @returns {Promise<void>} Rejects, with everything as it was, when either cannot be read or the other cannot be written.
   */
  async moveDownloads(fromID, toID, { torrents = true, settings } = {}) {
    if (!fromID || !toID || fromID === toID) return
    const from = await loadAll(fromID, caches.GENERAL)
    const to = await loadAll(toID, caches.GENERAL)
    const given = []
    const emptied = []
    for (const key of [...(torrents ? DOWNLOAD_KEYS : []), SAVED_EPISODES_KEY]) {
      const held = from[key]
      if (!held || typeof held !== 'object' || !Object.keys(held).length) continue
      const joined = joinedEntry(caches.GENERAL, key, to, held)
      if (joined) given.push([caches.GENERAL, key, joined.value])
      emptied.push([caches.GENERAL, key, Array.isArray(held) ? [] : {}])
    }
    if (torrents) listLoaded(given, to, from.loadedTorrent)
    if (settings) given.push([caches.GENERAL, 'settings', settings])
    await putTogether(toID, given)
    await putTogether(fromID, emptied) // after they are safe there; in both for a moment is no harm
  }

  /**
   * What an account has stored in the `general` store, without opening it as that account.
   *
   * @param {string} cacheID
   * @returns {Promise<Record<string, any>>}
   */
  storedGeneral(cacheID) {
    return loadAll(cacheID, caches.GENERAL)
  }

  /**
   * Resets user settings and miniplayer layout back to defaults while preserving
   * downloads (`loadedTorrent`, `stagingTorrents`, `seedingTorrents`, `completedTorrents`),
   * offline sync queues (`sync`, `syncQueueAni`, `syncQueueMal`), and paired media server tokens.
   */
  async resetSettings() {
    const dbName = this.#getDatabase(caches.GENERAL)
    const currentSettings = this.general?.value?.settings
    const nextSettings = buildResetSettingsValue(currentSettings, generalDefaults.settings, { keepsFolder: holdsDownloads(this.general?.value) })
    await putMany(dbName, caches.GENERAL, [
      ['settings', nextSettings],
      ['posMiniplayer', generalDefaults.posMiniplayer],
      ['widthMiniplayer', generalDefaults.widthMiniplayer]
    ])
    location.reload()
  }

  /**
   * Resets all watch history and magnet links completely clearing the history cache.
   * See {@link historyDefaults} for all values that will be reset.
   */
  async resetHistory() {
    const at = Date.now()
    await reset(this.#getDatabase(caches.HISTORY), caches.HISTORY)
    this.history.value = { ...deepClone(historyDefaults), [HISTORY_RESET_KEY]: at } // copies: its lists are added to in place
    // Stored at once: without it a paired PC gives back every position at the next start (audit 2027-01-01).
    await set(this.#getDatabase(caches.HISTORY), caches.HISTORY, HISTORY_RESET_KEY, at)
  }

  /**
   * Resets extension data, either clearing only cached code or performing a full reset.
   *
   * @param {boolean} [codeOnly=true]
   * See {@link extensionDefaults} for all values that will be reset.
   */
  async resetExtensions(codeOnly = true) {
    if (codeOnly) {
      const defaultKeys = new Set(Object.keys(extensionDefaults))
      await remove(this.#getDatabase(caches.EXTENSIONS), caches.EXTENSIONS, Object.keys(this.extensions.value).filter(key => !defaultKeys.has(key)))
      location.reload()
    } else {
      const seededDefaultSources = this.extensions.value?.seededDefaultSources
      await reset(this.#getDatabase(caches.EXTENSIONS), caches.EXTENSIONS)
      this.extensions.value = { ...extensionDefaults, ...(seededDefaultSources ? { seededDefaultSources } : {}) }
      if (seededDefaultSources) await set(this.#getDatabase(caches.EXTENSIONS), caches.EXTENSIONS, 'seededDefaultSources', seededDefaultSources)
    }
  }

  /**
   * Resets all caches completely clearing the caches, excluding notifications.
   * To clear notifications see: {@link resetNotifications}.
   */
  async resetCaches() {
    await reset(this.#getDatabase(caches.USER_LISTS), caches.USER_LISTS)
    await reset(this.#getDatabase(caches.QUERY_COMPOUND), caches.QUERY_COMPOUND)
    await reset(this.#getDatabase(caches.QUERY_EPISODES), caches.QUERY_EPISODES)
    await reset(this.#getDatabase(caches.QUERY_FOLLOWING), caches.QUERY_FOLLOWING)
    await reset(this.#getDatabase(caches.QUERY_RECOMMENDATIONS), caches.QUERY_RECOMMENDATIONS)
    await reset(this.#getDatabase(caches.QUERY_SEARCH_IDS), caches.QUERY_SEARCH_IDS)
    await reset(this.#getDatabase(caches.QUERY_SEARCH), caches.QUERY_SEARCH)
    await reset(this.#getDatabase(caches.QUERY_RSS), caches.QUERY_RSS)
    await reset(this.#getDatabase(caches.QUERY_MAPPINGS), caches.QUERY_MAPPINGS)
    await reset(this.#getDatabase(caches.MEDIA_CACHE), caches.MEDIA_CACHE)
    location.reload()
  }

  /**
   * Resets all notifications completely clearing the notifications cache.
   * See {@link notifyDefaults} for all values that will be reset.
   */
  async resetNotifications() {
    await reset(this.#getDatabase(caches.NOTIFICATIONS), caches.NOTIFICATIONS)
    this.notifications.value = { ...notifyDefaults }
  }

  /**
   * Immediately retrieves a cache entry directly from storage skipping the batch caching queue.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The category to retrieve (e.g., 'lastAni').
   * @returns {Promise<any>} The cached data for the specified key, or `undefined` if it does not exist.
   */
  read(cache, key) {
    return get(this.#getDatabase(cache), cache, key)
  }

  /**
   * Immediately writes a cache entry directly to storage skipping the batch caching queue, data will eventually be saved to the memory cache.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The category to update (e.g., 'lastAni').
   * @param {Object} data The cache object to store.
   * @returns {Promise<void>} Resolves when the data has been successfully updated.
   */
  write(cache, key, data) {
    this.setEntry(cache, key, data)
    return set(this.#getDatabase(cache), cache, key, data)
  }

  /**
   * Writes an entry straight into another profile's storage, for the next start as that profile. The entries loaded now are not touched.
   *
   * @param {string} cacheID The profile's cache ID.
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The category to update (e.g., 'sync').
   * @param {any} data The value to store.
   * @returns {Promise<void>} Resolves when the data has been stored.
   */
  writeTo(cacheID, cache, key, data) {
    return set(cacheID, cache, key, data)
  }

  /**
   * Gets the underlying writable store for a given cache.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @returns {import('simple-store-svelte').Writable<any>} The writable store backing the cache.
   * @throws {Error} If the cache is not one of the supported stores.
   */
  #getStore(cache) {
    const store = { [caches.GENERAL.key]: this.general, [caches.NOTIFICATIONS.key]: this.notifications, [caches.HISTORY.key]: this.history, [caches.EXTENSIONS.key]: this.extensions }[cache.key]
    if (!store) throw new Error(`Store: Failed to get unsupported cache ${cache.key}`)
    return store
  }

  /**
   * Retrieves the cache entry for a specific key.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The category to retrieve (e.g., 'lastAni').
   * @returns {any} The cached data for the specified key, or `undefined` if it does not exist.
   */
  getEntry(cache, key) {
    return this.#getStore(cache).value[key]
  }

  /**
   * Updates the cache for a specific key.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The category to update (e.g., 'lastAni').
   * @param {Object} data The cache object to store.
   */
  setEntry(cache, key, data) {
    this.#runWithHint(cache.key, [String(key)], null, () => {
      this.#getStore(cache).update((query) => {
        const current = query[key]
        query[key] = typeof data === 'function' ? data(current) : data
        if (cache === caches.HISTORY && key === 'animeEpisodeProgress') query[key] = withoutResetPositions(query[key], query[HISTORY_RESET_KEY])
        return query
      })
    })
  }

  /**
   * Deletes a cache entry for a specific key.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The key to delete from the cache.
   * @returns {Promise<void>} Resolves when the entry has been successfully deleted.
   */
  async deleteEntry(cache, key) {
    const store = cache === caches.MEDIA_CACHE ? mediaCache : this[cache.key]
    this.#runWithHint(cache.key, null, [String(key)], () => {
      store.update((value) => {
        const updated = { ...value }
        delete updated[key]
        return updated
      })
    })
    this.#pending.delete(`${cache.key}:${key}`)
    debug(`Deleted cache entry ${cache.key}:${key}`)
  }

  /**
   * Updates the media cache with the provided media entries.
   *
   * @param {Array<Object>} medias An array of media objects to be cached. Each media object should have a unique identifier (`id`).
   * @param {Object} [fillLists] An object containing user list data to attach to each media entry (e.g., `{ data: { MediaList: [...] } }`)
   * @param {{ isRead?: boolean }} [o] `isRead`: false for a show held here with the viewer's own change on it: it is no newer for that
   */
  updateMedia(medias, fillLists, { isRead = true } = {}) {
    if (!medias || !medias.length) return
    const filledMedias = fillLists !== undefined ? fillEntries(medias, fillLists) : medias /* attaches any alternative authorization userList information to the anilist media for tracking. */
    const mediaMap = new Map(filledMedias.map(media => [media.id, media]))
    const now = Date.now()
    const dirtyIds = []
    for (const [id, media] of mediaMap.entries()) {
      if (media) dirtyIds.push(String(id))
    }
    this.#runWithHint(caches.MEDIA_CACHE.key, dirtyIds, null, () => {
      mediaCache.update(current => {
        for (const [id, media] of mediaMap.entries()) {
          // Merge onto any existing entry so lean queries (like userLists) never wipe rich fields (description, tags, stats, studios, etc.) fetched earlier.
          const prev = current[id]
          let hasAuth = false
          try { hasAuth = !!(globalThis.localStorage?.getItem?.('ALviewer') || globalThis.localStorage?.getItem?.('MALviewer')) } catch {}
          // Signed out (neither AniList nor MAL signed in, and no fillLists): unauthenticated AniList queries return `mediaListEntry: null`,
          // which must not overwrite an existing local-list entry (cached or persisted in `shiro.localList`).
          const localFallback = fillLists === undefined && !hasAuth && media?.mediaListEntry == null
            ? (prev?.mediaListEntry ?? (typeof this._localEntryLookup === 'function' ? this._localEntryLookup(id) : null))
            : null
          const age = !isRead && prev?.cachedAt > 0
            ? { cachedAt: prev.cachedAt, expiry: prev.expiry }
            : { cachedAt: now, expiry: media?.status === 'FINISHED' ? now + getRandomInt(7, 14) * 24 * 60 * 60 * 1_000 : now + getRandomInt(12, 24) * 60 * 60 * 1_000 }
          if (media) current[id] = { ...(prev || {}), ...media, ...(localFallback != null ? { mediaListEntry: localFallback } : {}), ...age }
        }
        return current
      })
    })
  }

  /**
   * Puts the entries of a MyAnimeList list that was just read on the shows held here. AniList's answers carry none for a viewer signed in
   * with MyAnimeList, so a show without one would look as if it were not on the list.
   *
   * @param {Object} userLists `{ data: { MediaList } }`; a failed read changes nothing
   */
  fillListEntries(userLists) {
    if (!Array.isArray(userLists?.data?.MediaList) || userLists.errors?.length) return
    const held = Object.values(mediaCache.value || {}).filter(media => media?.idMal)
    const changed = fillEntries(held.map(media => ({ ...media })), userLists).filter((media, index) => !equal(media.mediaListEntry ?? null, held[index].mediaListEntry ?? null))
    if (!changed.length) return
    this.#runWithHint(caches.MEDIA_CACHE.key, changed.map(media => String(media.id)), null, () => {
      mediaCache.update(current => {
        for (const media of changed) current[media.id] = media
        return current
      })
    })
  }

  /**
   * Returns media for the given ID, fetching it if missing.
   *
   * @param {number | string | null} id
   * @param {boolean} isMal
   * @returns {Promise<Object | null>}
   */
  async requestMedia(id, isMal = false) {
    if (!id || !isValidNumber(Number(id))) return null
    const exactId = Number(id)
    let media
    if (isMal) {
      const mappedId = this.#malIdIndex.get(exactId)
      const candidate = mappedId != null ? mediaCache.value[mappedId] : null
      media = candidate?.idMal === exactId ? candidate : null
    } else {
      media = mediaCache.value[id]
    }
    if (media) return media
    if (!this.anilistClient) {
      const { anilistClient } = await import('@/modules/providers/anilist/anilist.js')
      this.anilistClient = anilistClient
    }
    if (isMal) return (await this.anilistClient.searchIDSingle({ idMal: exactId })).data.Media // TODO: need to add a requestMediaID in myanimelist.js...
    else return this.anilistClient.requestMediaID(exactId)
  }

  /**
   * Returns cached media for the given ID, no attempt is made to fetch the media if it's not found.
   *
   * @param {number | string | null} id
   * @returns {Object | null}
   */
  getMedia(id) {
    if (!id || !isValidNumber(Number(id))) return null
    return mediaCache.value[Number(id)] ?? {}
  }

  /**
   * The stored data of a cache entry, synchronously and expired or not, without remapping or cloning (read it, never change it);
   * `cachedEntry` answers with a Promise, so a synchronous caller reading `?.data` off it only ever sees undefined.
   *
   * @param {Object} cache The cache type (caches.*).
   * @param {string} key
   * @returns {Object | null}
   */
  peekEntry(cache, key) {
    return this[cache.key]?.value?.[key]?.data ?? null
  }

  /**
   * When a cache entry expires (ms since the epoch), or null when there is none; `cachedEntry` answers with its data alone.
   *
   * @param {Object} cache The cache type (caches.*).
   * @param {string} key
   * @returns {number | null}
   */
  entryExpiry(cache, key) {
    return this[cache.key]?.value?.[key]?.expiry ?? null
  }

  /**
   * Retrieves a cached entry by its key, optionally ignoring the expiration time.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The unique key identifying the cached entry.
   * @param {boolean} [ignoreExpiry=false] If true, the entry will be returned even if it has expired, defaults to `false`; meaning expired entries will not be returned.
   * @returns {Promise<Object|null>} The cached entry if found and valid; otherwise, `null`.
   */
  cachedEntry(cache, key, ignoreExpiry) {
    if (this.#pending.has(`${cache.key}:${key}`) && !ignoreExpiry) {
      debug(`Found pending query ${cache.key} for ${key}`)
      return this.#pending.get(`${cache.key}:${key}`)
    }
    const store = this[cache.key]
    const cachedEntry = store?.value?.[key]
    if (cachedEntry && cachedEntry.data && ((Date.now() < cachedEntry.expiry) || ignoreExpiry)) {
      debug(`Found cached ${cache.key} for ${key}`)
      const data = deepClone(cachedEntry.data)
      if (cache !== caches.QUERY_RECOMMENDATIONS || this.general.value.settings.queryComplexity === 'Complex') { /* Remap media id's to their respective media in the cache */
        if (data.data?.Page?.media) data.data.Page.media = data.data.Page.media.map(mediaId => mediaCache.value[mediaId]).filter(Boolean)
        if (data.data?.Media) data.data.Media = mediaCache.value[data.data.Media]
        if (data.data?.MediaListCollection && !key?.includes('token')) {
          const lists = (data.data.MediaListCollection.lists || []).map(list => ({
            ...list,
            entries: (list.entries || []).map(entry => ({ ...entry, media: mediaCache.value[entry.media] }))
          }))
          const total = lists.reduce((n, list) => n + (list.entries?.length || 0), 0)
          const missing = lists.reduce((n, list) => n + (list.entries?.filter(entry => !entry.media).length || 0), 0)
          // Media eviction / partial cache wipe can leave list IDs with no media — treat as a miss so we refetch.
          if (total > 0 && missing / total > 0.5) {
            debug(`User lists cache has ${missing}/${total} missing media entries, treating as cache miss`)
            return null
          }
          data.data.MediaListCollection.lists = lists
        }
      }
      return Promise.resolve(data)
    }
    return null
  }

  /**
   * Caches an entry with the specified key, variables, data, and expiry time.
   * Only one instance of the function will be run, subsequent identical calls will return the initial call.
   *
   * @param {keyof typeof caches} cache The name of the cache (object store).
   * @param {string} key The unique key to identify the cached entry.
   * @param {Object} [vars] The variables associated with the cached data if applicable, this can include filters, query parameters, or context-specific data.
   * @param {Object} data The data to be cached, this is the primary content to store for the key. Preferably this should be a promise as it will be handled before caching.
   * @param {number} expiry The expiration timestamp for the cache entry in milliseconds since the epoch, once the current time exceeds this value the entry is considered expired.
   * @param {{ own?: boolean }} [o] `own`: the stored entry with the viewer's own change on it, and no site's answer: stored offline too, and not as the one call others wait for.
   * @returns {Promise<Object>} A promise that resolves when the caching operation is complete.
   *
   */
  async cacheEntry(cache, key, vars, data, expiry, { own = false } = {}) {
    if (!own && this.#pending.has(`${cache.key}:${key}`)) {
      debug(`Found pending query ${cache.key} for ${key} during cache update...`)
      return this.#pending.get(`${cache.key}:${key}`)
    }
    const hasFillLists = Boolean(vars && Object.prototype.hasOwnProperty.call(vars, 'fillLists'))
    const { fillLists, ...variables } = vars || {}
    const listsNow = () => typeof fillLists === 'function' ? fillLists() : fillLists // the list as it is when the answer came, not when it was asked for
    const promiseData = (async () => {
      let res
      try {
        res = await data
      } catch (error) {
        debug(`Detected an error in the promised data, returning cached data if available.`, error)
        return this.cachedEntry(cache, key, true)
      }
      // An answer made from the local media cache because AniList failed (anilist.js fallbackSearch) is shown, never stored: stored, it
      // stood in for AniList's answer for the query's whole lifetime, empty rows included. An older real answer to the same query,
      // expired or not, is shown instead when there is one: it is what AniList said, the stand-in is only a guess.
      if (res?.fromFallback) return (await this.cachedEntry(cache, key, true)) || res
      const isRecordNotFound = !!res?.errors?.[0]?.title?.match(/record not found/i)
      if ((!own && this.status?.value?.match(/offline/i)) || (!variables?.mappings && (!res || (!res.data && !isRecordNotFound) || ((res.errors?.length > 0) && !isRecordNotFound)))) return (await this.cachedEntry(cache, key, true)) || res
      const isRemapped = cache !== caches.QUERY_RECOMMENDATIONS || this.general.value.settings.queryComplexity === 'Complex'
      // A list keeps its shows' numbers alone: taken out before the copy is made, as copying thousands of shows held the app up.
      const collection = isRemapped && !res?.data?.Page?.media && !res?.data?.Media && !variables.token ? res?.data?.MediaListCollection : null
      const lists = collection?.lists || []
      const cacheRes = deepClone(!collection ? res : {
        ...res,
        data: {
          ...res.data,
          MediaListCollection: {
            ...collection,
            lists: lists.map(list => ({
              ...list,
              entries: (list.entries || []).filter(entry => entry?.media?.id).map(entry => ({ ...entry, media: entry.media.id }))
            }))
          }
        }
      })
      if (isRemapped) {
        if (res?.data?.Page?.media) {
          cacheRes.data.Page.media = cacheRes.data.Page.media.map(media => media.id)
          const resolvedFill = hasFillLists ? ((await listsNow()) ?? null) : undefined
          this.updateMedia(res.data.Page.media, resolvedFill)
        } else if (res?.data?.Media) {
          cacheRes.data.Media = cacheRes.data.Media.id
          const resolvedFill = hasFillLists ? ((await listsNow()) ?? null) : undefined
          this.updateMedia([res.data.Media], resolvedFill)
        } else if (collection) {
          // With the viewer's own change on it nothing was read: what is held of its shows is newer than the list's own copies (a favourite
          // went back), and only a show dropped from here meanwhile is taken from it.
          const medias = lists.flatMap(list => (list.entries || []).map(entry => entry.media).filter(Boolean))
          this.updateMedia(own ? medias.filter(media => !mediaCache.value[media.id]) : medias)
        }
      }
      this.#update(cache, key, { data: cacheRes, expiry, cachedAt: Date.now() })
      return res
    })()
    if (own) return promiseData
    this.#pending.set(`${cache.key}:${key}`, promiseData)
    promiseData.finally(() => this.#pending.delete(`${cache.key}:${key}`))
    return promiseData
  }
}


/**
 * Maps anime status between MyAnimeList and AniList (bidirectional).
 *
 * @param {string} status The status to map.
 * @returns {string|undefined} The mapped status, or undefined if not recognized.
 */
export function mapStatus(status) {
  return MAL_TO_ANILIST[status] ?? ANILIST_TO_MAL[status]
}

/**
 * Fills the queried AniList media entries with additional user list data from alternate authorizations (e.g., MyAnimeList).
 *
 * This function attaches user-specific data to each AniList media entry, such as progress, status, start/completion dates,
 * and custom list information, by matching the media's ID with entries from the provided user lists.
 *
 * @param {Array<Object>} medias An array of AniList media objects to be filled with user list data.
 * @param {Object} userLists The user list data, containing entries from alternate authorizations like MyAnimeList.
 * @param {Object} userLists.data The user list data structure containing a list of media entries.
 * @param {Array<Object>} userLists.data.MediaList An array of media list entries from alternate authorizations.
 * @returns {Array<Object>} The updated array of AniList media objects with attached user list data.
 */
function fillEntries(medias, userLists) {
  // Never clear cached MAL list entries when the MAL list read itself failed (e.g., outage/429 returning `{ errors: [...] }`).
  // Drop incoming `mediaListEntry: null` from AniList's unauthenticated query so the merge in updateMedia preserves cached status.
  // The stored list, shown while MyAnimeList does not answer, counts as not read: a show's own entry can be newer.
  if (!Array.isArray(userLists?.data?.MediaList) || userLists?.errors?.length || userLists.fromStale) {
    return medias.map((media) => {
      if (!media || !Object.prototype.hasOwnProperty.call(media, 'mediaListEntry')) return media
      const { mediaListEntry: _ignored, ...rest } = media
      return rest
    })
  }
  debug(`Filling MyAnimeList entry data for ${medias?.length} media(s)`)
  const malEntries = userLists.data.MediaList
  const malMap = new Map(malEntries.map(({ node }) => [node.id, node.my_list_status]))
  return medias.map(media => {
    const status = malMap.get(media.idMal)
    if (!status) {
      media.mediaListEntry = null
      return media
    }

    const parseMalDate = (raw) => {
      const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(raw || '').trim())
      if (!m) return undefined
      return {
        year: Number(m[1]),
        month: m[2] ? Number(m[2]) : undefined,
        day: m[3] ? Number(m[3]) : undefined
      }
    }
    const startedAt = parseMalDate(status.start_date)
    const completedAt = parseMalDate(status.finish_date)
    media.mediaListEntry = {
      id: media.id,
      progress: status.num_episodes_watched,
      repeat: status.num_times_rewatched ?? status.number_times_rewatched,
      status: mapStatus(status.is_rewatching ? 'rewatching' : status.status),
      customLists: [],
      score: status.score,
      ...(status.comments !== undefined ? { notes: status.comments } : {}),
      startedAt,
      completedAt
    }
    return media
  })
}

/**
 * Migrates existing data to the v2 store layout.
 *
 * @param {IDBDatabase} database The database being upgraded.
 * @param {IDBTransaction} versionTx The active versionchange transaction.
 * @returns {Promise<void>}
 */
async function UPGRADE_V1_TO_V2(database, versionTx) {
  const allEntries = new Map()
  const sharedDB = await openDBs.get(SHARED_DB_NAME)
  if (!sharedDB) {
    debug('Migration: shared DB not in openDBs, skipping data migration')
    return
  }

  // Move mappings and medias out of their old top-level stores in the user DB.
  migrationStatus.set('Moving media library to shared storage...')
  for (const { oldKey, cache } of [{ oldKey: 'mappings', cache: caches.QUERY_MAPPINGS }, { oldKey: 'medias', cache: caches.MEDIA_CACHE }]) {
    if (!database.objectStoreNames.contains(oldKey)) {
      debug(`Migration: ${oldKey} not in user DB, skipping (likely already migrated)`)
      continue
    }
    try {
      allEntries.set(cache, await readAllFrom(versionTx, oldKey))
    } catch (error) {
      debug(`Migration: failed to read ${oldKey} from user DB:`, error)
      // What could not be read is not deleted: it stays where it was instead of being lost for good (the move runs once).
      continue
    }
    try {
      database.deleteObjectStore(oldKey)
      debug(`Migration: deleted ${oldKey} store from user DB`)
    } catch (error) {
      debug(`Migration: failed to delete ${oldKey} store from user DB:`, error)
    }
  }

  // Remove a stale '{}' key that was incorrectly written to notifications in v1.
  migrationStatus.set('Cleaning up legacy settings...')
  if (database.objectStoreNames.contains(caches.NOTIFICATIONS.key)) {
    try {
      versionTx.objectStore(caches.NOTIFICATIONS.key).delete('{}')
      debug('Migration: deleted stale {} entry from notifications store')
    } catch (error) {
      debug('Migration: failed to delete {} from notifications:', error)
    }
  }

  // remove stale 'volume' key, this is now located in settings.
  if (database.objectStoreNames.contains(caches.GENERAL.key)) {
    try {
      versionTx.objectStore(caches.GENERAL.key).delete('volume')
      debug('Migration: deleted stale volume entry from general store')
    } catch (error) {
      debug('Migration: failed to delete volume from general:', error)
    }
  }

  // Migrate the top-level 'theme' entry into general settings as settings.customCSS.
  if (database.objectStoreNames.contains(caches.GENERAL.key)) {
    try {
      const themeRecord = await wrapRequest(versionTx.objectStore(caches.GENERAL.key).get('theme'))
      const themeValue = themeRecord?.value
      if (themeValue !== undefined) {
        const settingsRecord = await wrapRequest(versionTx.objectStore(caches.GENERAL.key).get('settings'))
        const settings = settingsRecord?.value || {}
        const updatedSettings = { ...settings, customCSS: themeValue }
        await wrapRequest(versionTx.objectStore(caches.GENERAL.key).put({ key: 'settings', value: updatedSettings }))
        versionTx.objectStore(caches.GENERAL.key).delete('theme')
        debug('Migration: moved theme entry into general settings.customCSS')
      } else {
        debug('Migration: no top-level theme entry found, skipping')
      }
    } catch (error) {
      debug('Migration: failed to migrate theme into general settings:', error)
    }
  }

  // Migrate extension sources from general settings into extensions.
  if (database.objectStoreNames.contains(caches.GENERAL.key)) {
    try {
      const generalRecord = await wrapRequest(versionTx.objectStore(caches.GENERAL.key).get('settings'))
      const settings = generalRecord?.value
      if (settings) {
        const extensionSourcesData = settings.extensionSources
        const sourcesNewData = settings.sourcesNew
        const { extensionSources, sourcesNew, ...cleanedSettings } = settings
        await wrapRequest(versionTx.objectStore(caches.GENERAL.key).put({ key: 'settings', value: cleanedSettings }))
        debug('Migration: removed extensionSources and sourcesNew from general settings')
        if (extensionSourcesData) allEntries.set('repositorySources', extensionSourcesData)
        if (sourcesNewData) allEntries.set('extensionSources', sourcesNewData)
      }
    } catch (error) {
      debug('Migration: failed to migrate extension sources from general settings:', error)
    }
  }

  // Extract nested query sub-stores from the old 'queries' object store.
  migrationStatus.set('Reorganizing your search and query history...')
  const legacyQueriesKey = 'queries'
  if (database.objectStoreNames.contains(legacyQueriesKey)) {
    try {
      const allQueryRecords = await readAllFrom(versionTx, legacyQueriesKey)
      for (const [oldNestedName, cacheDefinition] of Object.entries({
        compound: caches.QUERY_COMPOUND,
        episodes: caches.QUERY_EPISODES,
        extensions: caches.EXTENSIONS,
        rss: caches.QUERY_RSS,
        search: caches.QUERY_SEARCH,
        searchIDS: caches.QUERY_SEARCH_IDS,
        following: caches.QUERY_FOLLOWING,
        recommendations: caches.QUERY_RECOMMENDATIONS
      })) {
        const record = allQueryRecords.find(r => r.key === oldNestedName)
        if (!record || !record.value) {
          debug(`Migration: ${oldNestedName} not found in queries, skipping`)
          continue
        }
        const entries = Object.entries(record.value).map(([entryKey, value]) => ({ key: entryKey, value }))
        allEntries.set(cacheDefinition, entries)
        debug(`Migration: extracted ${entries.length} entries of ${oldNestedName} from queries, will become ${cacheDefinition.key}`)
      }
      database.deleteObjectStore(legacyQueriesKey)
      debug('Migration: deleted legacy queries store from user DB')
    } catch (error) {
      debug('Migration: failed to read/delete queries store for nested extraction:', error)
    }
  }

  // Stamp cachedAt/expiry, extract user fields, and write entries to user_lists['entries']
  migrationStatus.set('Extracting your user data...')
  const mediaEntries = allEntries.get(caches.MEDIA_CACHE)
  if (mediaEntries?.length) {
    const now = Date.now()
    const userEntries = {}
    for (const entry of mediaEntries) {
      if (entry.value && !entry.value.cachedAt) entry.value = { ...entry.value, cachedAt: now, expiry: entry.value.status === 'FINISHED' ? now - getRandomInt(50, 65) * 24 * 60 * 60 * 1_000 : now + getRandomInt(12, 24) * 60 * 60 * 1_000 }
      const userFields = extractUserFields(entry.value)
      if (userFields.mediaListEntry || userFields.isFavourite) userEntries[entry.key] = userFields
      entry.value = stripUserFields(entry.value)
    }
    if (Object.keys(userEntries).length > 0) {
      try {
        const existing = await wrapRequest(versionTx.objectStore(caches.USER_LISTS.key).get('entries'))
        const merged = { ...(existing?.value || {}), ...userEntries }
        await wrapRequest(versionTx.objectStore(caches.USER_LISTS.key).put({ key: 'entries', value: merged }))
        debug(`Migration: wrote ${Object.keys(userEntries).length} user media entries to user_lists['entries']`)
      } catch (error) {
        debug('Migration: failed to write user media entries:', error)
      }
    }
  }

  // Write all collected entries to their target databases.
  migrationStatus.set('Writing to shared database...')
  for (const [cache, entries] of allEntries) {
    if (typeof cache === 'string') continue
    if (!entries.length) {
      debug(`Migration: ${cache.key} empty, nothing to move`)
      continue
    }
    const targetDB = cache.shared ? sharedDB : database
    let existingTarget = []
    try {
      existingTarget = await readAllFrom(targetDB, cache.key)
    } catch (error) {
      debug(`Migration: failed to read existing entries for ${cache.key}, will overwrite:`, error)
    }
    const existingByKey = new Map(existingTarget.map(({ key, value }) => [key, value]))
    const toWrite = entries.filter(({ key: entryKey, value }) => {
      const existing = existingByKey.get(entryKey)
      if (!existing) return true
      if (cache.key === caches.MEDIA_CACHE.key) return (value?.cachedAt ?? 0) > (existing?.cachedAt ?? 0)
      return false
    })
    if (!toWrite.length) {
      debug(`Migration: all ${entries.length} entries of ${cache.key} already present, skipping write`)
      continue
    }
    try {
      const targetTx = targetDB.transaction(cache.key, 'readwrite')
      const store = targetTx.objectStore(cache.key)
      for (const { key: entryKey, value } of toWrite) store.put({ key: entryKey, value })
      await waitForTransaction(targetTx)
      debug(`Migration: merged ${toWrite.length}/${entries.length} new entries of ${cache.key} into ${cache.shared ? 'shared' : 'user'} DB`)
    } catch (error) {
      debug(`Migration: failed to write ${cache.key}:`, error)
    }
  }

  // Write migrated repository sources to shared DB
  migrationStatus.set('Migrating extension sources...')
  const repositorySourcesData = allEntries.get('repositorySources')
  if (repositorySourcesData && Object.keys(repositorySourcesData).length > 0) {
    try {
      const existingRecord = await new Promise((resolve, reject) => {
        const transaction = sharedDB.transaction(caches.EXTENSIONS.key, 'readonly')
        const request = transaction.objectStore(caches.EXTENSIONS.key).get('repositorySources')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const merged = { ...(existingRecord?.value || {}), ...repositorySourcesData }
      const transaction = sharedDB.transaction(caches.EXTENSIONS.key, 'readwrite')
      await wrapRequest(transaction.objectStore(caches.EXTENSIONS.key).put({ key: 'repositorySources', value: merged }))
      debug(`Migration: merged ${Object.keys(repositorySourcesData).length} repositorySources into extensions`)
    } catch (error) {
      debug('Migration: failed to write repositorySources to shared DB:', error)
    }
  }

  // Write migrated extension sources to shared DB
  const extensionSourcesData = allEntries.get('extensionSources')
  if (extensionSourcesData && Object.keys(extensionSourcesData).length > 0) {
    try {
      const existingRecord = await new Promise((resolve, reject) => {
        const transaction = sharedDB.transaction(caches.EXTENSIONS.key, 'readonly')
        const request = transaction.objectStore(caches.EXTENSIONS.key).get('extensionSources')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      const merged = { ...(existingRecord?.value || {}), ...extensionSourcesData }
      const transaction = sharedDB.transaction(caches.EXTENSIONS.key, 'readwrite')
      await wrapRequest(transaction.objectStore(caches.EXTENSIONS.key).put({ key: 'extensionSources', value: merged }))
      debug(`Migration: merged ${Object.keys(extensionSourcesData).length} extensionSources into extensions`)
    } catch (error) {
      debug('Migration: failed to write extensionSources to shared DB:', error)
    }
  }
}

/** @type {Cache} */
export let cache = new Cache()

/**
 * Ensures that the cache system has finished initializing before use.
 * THIS MUST BE CALLED BEFORE ACCESSING {@link cache}.
 *
 * @returns {Promise<void>} A promise that resolves once the cache is fully initialized and ready to use.
 */
export function cacheReady() {
  return cache.isReady
}