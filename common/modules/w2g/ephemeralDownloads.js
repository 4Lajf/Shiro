/**
 * Ephemeral download lifecycle for Watch Together (W2G) host picks.
 *
 * When a Watch Together host picks a release, peers automatically download & stream it
 * without a blocking trust prompt, and any torrent newly fetched this way is tracked as
 * ephemeral so its files are automatically removed from WebTorrent and disk after a
 * quiet period (`DEFAULT_EPHEMERAL_TTL_MS`, default 30 minutes) once it is no longer
 * actively playing or selected in an active Watch Together lobby.
 *
 * Safety invariants:
 * - Never marks a torrent the user already owned in their library/downloads before W2G picked it.
 * - Promotes (removes from ephemeral cleanup) if the user later explicitly queues/stages it.
 * - Never deletes a torrent while it is currently loaded/playing or the active lobby pick.
 * - Persists across app restarts via localStorage so leftover W2G downloads still self-clean.
 */

export const STORAGE_KEY = 'w2gEphemeralDownloads'
/** Delete ephemeral W2G downloads 30 minutes after playback/lobby stops using them. */
export const DEFAULT_EPHEMERAL_TTL_MS = 30 * 60 * 1000
/** Periodic background sweep interval while Shiro is open (5 minutes). */
export const DEFAULT_SWEEP_INTERVAL_MS = 5 * 60 * 1000

const HASH_HEX_RX = /^[a-f0-9]{40}$/i
const HASH_B32_RX = /^[a-z2-7]{32}$/i
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/** @param {unknown} raw */
export function normalizeHash (raw) {
  if (typeof raw !== 'string') return ''
  const clean = raw.trim().toLowerCase()
  if (HASH_HEX_RX.test(clean)) return clean
  if (HASH_B32_RX.test(clean)) {
    let bits = ''
    for (const ch of clean) bits += BASE32_ALPHABET.indexOf(ch).toString(2).padStart(5, '0')
    let hex = ''
    for (let i = 0; i < 160; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16)
    return hex
  }
  return ''
}

/**
 * Create a testable ephemeral W2G download tracker.
 * @param {{
 *   storage?: { getItem: (k: string) => string | null, setItem: (k: string, v: string) => void } | null,
 *   now?: () => number,
 *   ttlMs?: number,
 *   isOwned?: (hash: string) => boolean,
 *   isActive?: (hash: string) => boolean,
 *   onExpire?: (hash: string) => void | Promise<void>
 * }} [opts]
 */
export function createEphemeralW2GStore (opts = {}) {
  const storage = opts.storage === undefined
    ? (typeof globalThis.localStorage !== 'undefined' ? globalThis.localStorage : null)
    : opts.storage
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now()
  const ttlMs = Number.isFinite(opts.ttlMs) && opts.ttlMs > 0 ? opts.ttlMs : DEFAULT_EPHEMERAL_TTL_MS
  let isOwned = typeof opts.isOwned === 'function' ? opts.isOwned : () => false
  let isActive = typeof opts.isActive === 'function' ? opts.isActive : () => false
  let isReady = typeof opts.isReady === 'function' ? opts.isReady : () => true
  let onExpire = typeof opts.onExpire === 'function' ? opts.onExpire : () => {}

  /** @type {Map<string, { hash: string, addedAt: number, lastTouchedAt: number, expiresAt: number }>} */
  const entries = new Map()

  function load () {
    entries.clear()
    if (!storage) return
    try {
      const raw = storage.getItem(STORAGE_KEY)
      if (!raw) return
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object') return
      const list = Array.isArray(parsed) ? parsed : Object.values(parsed)
      for (const item of list) {
        const hash = normalizeHash(item?.hash)
        const expiresAt = Number(item?.expiresAt)
        if (!hash || !Number.isFinite(expiresAt)) continue
        entries.set(hash, {
          hash,
          addedAt: Number.isFinite(Number(item?.addedAt)) ? Number(item.addedAt) : now(),
          lastTouchedAt: Number.isFinite(Number(item?.lastTouchedAt)) ? Number(item.lastTouchedAt) : now(),
          expiresAt
        })
      }
    } catch {}
  }

  function save () {
    if (!storage) return
    try {
      const out = {}
      for (const [hash, entry] of entries.entries()) out[hash] = entry
      storage.setItem(STORAGE_KEY, JSON.stringify(out))
    } catch {}
  }

  load()

  return {
    /** Configure live runtime hooks (torrent stores + untrack handler). */
    configure (hooks = {}) {
      if (typeof hooks.isOwned === 'function') isOwned = hooks.isOwned
      if (typeof hooks.isActive === 'function') isActive = hooks.isActive
      if (typeof hooks.isReady === 'function') isReady = hooks.isReady
      if (typeof hooks.onExpire === 'function') onExpire = hooks.onExpire
    },

    /**
     * Mark a Watch Together torrent hash as ephemeral unless the user already owns it permanently.
     * @param {unknown} rawHash
     * @returns {boolean} true if tracked as ephemeral
     */
    track (rawHash) {
      const hash = normalizeHash(rawHash)
      if (!hash) return false
      const existing = entries.get(hash)
      const ts = now()
      if (existing) {
        existing.lastTouchedAt = ts
        existing.expiresAt = ts + ttlMs
        save()
        return true
      }
      if (isOwned(hash)) return false
      entries.set(hash, { hash, addedAt: ts, lastTouchedAt: ts, expiresAt: ts + ttlMs })
      save()
      return true
    },

    /** Refresh TTL for an already-tracked ephemeral W2G hash (e.g. while still watching or on lobby leave). */
    touch (rawHash) {
      const hash = normalizeHash(rawHash)
      if (!hash) return false
      const existing = entries.get(hash)
      if (!existing) return false
      const ts = now()
      existing.lastTouchedAt = ts
      existing.expiresAt = ts + ttlMs
      save()
      return true
    },

    /** Promote an ephemeral hash to permanent (user explicitly queued/saved it in their library). */
    promote (rawHash) {
      const hash = normalizeHash(rawHash)
      if (!hash || !entries.has(hash)) return false
      entries.delete(hash)
      save()
      return true
    },

    /** @param {unknown} rawHash */
    isEphemeral (rawHash) {
      const hash = normalizeHash(rawHash)
      return !!hash && entries.has(hash)
    },

    list () {
      return [...entries.values()].map((e) => ({ ...e }))
    },

    /**
     * Delete any ephemeral W2G downloads whose TTL has elapsed and are no longer active.
     * Active hashes have their expiry pushed forward so playback is never interrupted.
     */
    sweep () {
      if (!isReady()) return { deleted: [], kept: [...entries.keys()] }
      const ts = now()
      /** @type {string[]} */
      const deleted = []
      /** @type {string[]} */
      const kept = []
      let dirty = false

      for (const [hash, entry] of [...entries.entries()]) {
        if (isActive(hash)) {
          entry.lastTouchedAt = ts
          entry.expiresAt = ts + ttlMs
          kept.push(hash)
          dirty = true
          continue
        }
        if (ts >= entry.expiresAt) {
          entries.delete(hash)
          deleted.push(hash)
          dirty = true
        } else {
          kept.push(hash)
        }
      }

      if (dirty) save()
      for (const hash of deleted) {
        try {
          const res = onExpire(hash)
          if (res && typeof res.catch === 'function') res.catch(() => {})
        } catch {}
      }
      return { deleted, kept }
    },

    /** Test/debug helper to reload state from storage. */
    reload () {
      load()
    }
  }
}

export const ephemeralW2GDownloads = createEphemeralW2GStore()

let sweepTimer = null
let activeLobbyHashFn = () => ''

/** Register a getter returning the active Watch Together lobby's current torrent infoHash (or ''). */
export function registerActiveLobbyHashGetter (fn) {
  activeLobbyHashFn = typeof fn === 'function' ? fn : () => ''
}

export function getActiveLobbyHash () {
  try {
    return normalizeHash(activeLobbyHashFn())
  } catch {
    return ''
  }
}

let lobbyFileHashFn = () => ''

/** Register a getter returning the `fileHash` of the file the lobby watches, or '' when this member follows none. */
export function registerLobbyFileHashGetter (fn) {
  lobbyFileHashFn = typeof fn === 'function' ? fn : () => ''
}

/** The one of these files the lobby watches, or null. @template {{ fileHash?: string }} T @param {T[]} files @returns {T | null} */
export function lobbyFileOf (files) {
  const fileHash = lobbyFileHashFn()
  return (fileHash && (files || []).find((file) => file?.fileHash === fileHash)) || null
}

/**
 * Start periodic cleanup for ephemeral W2G downloads (idempotent).
 * @param {{
 *   isOwned: (hash: string) => boolean,
 *   isActive: (hash: string) => boolean,
 *   onExpire: (hash: string) => void | Promise<void>,
 *   intervalMs?: number
 * }} opts
 */
export function startEphemeralW2GCleanup ({ isOwned, isActive, isReady, onExpire, intervalMs = DEFAULT_SWEEP_INTERVAL_MS }) {
  ephemeralW2GDownloads.configure({
    isOwned,
    isActive: (hash) => isActive(hash) || getActiveLobbyHash() === hash,
    isReady,
    onExpire
  })
  if (sweepTimer) clearInterval(sweepTimer)
  sweepTimer = setInterval(() => {
    ephemeralW2GDownloads.sweep()
  }, Math.max(10_000, Number(intervalMs) || DEFAULT_SWEEP_INTERVAL_MS))
  if (typeof sweepTimer?.unref === 'function') sweepTimer.unref()
}

export const trackEphemeralW2G = (hash) => ephemeralW2GDownloads.track(hash)
export const touchEphemeralW2G = (hash) => ephemeralW2GDownloads.touch(hash)
export const promoteEphemeralW2G = (hash) => ephemeralW2GDownloads.promote(hash)
export const sweepEphemeralW2G = () => ephemeralW2GDownloads.sweep()
