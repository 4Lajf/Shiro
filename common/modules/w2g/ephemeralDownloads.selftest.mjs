// Run: node common/modules/w2g/ephemeralDownloads.selftest.mjs
import assert from 'node:assert/strict'
import { createEphemeralW2GStore, normalizeHash, STORAGE_KEY } from './ephemeralDownloads.js'

const H1 = '0123456789abcdef0123456789abcdef01234567'
const H2 = 'fedcba9876543210fedcba9876543210fedcba98'
const H3 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

function makeMemoryStorage () {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) }
  }
}

// 1. normalizeHash validates 40-char hex and 32-char base32 infoHashes
assert.equal(normalizeHash(H1.toUpperCase()), H1)
assert.equal(normalizeHash('not-a-hash'), '')
assert.equal(normalizeHash(''), '')

// 2. Newly picked W2G torrent is tracked, persists across restarts, and self-deletes after TTL
{
  let t = 1_000_000
  const storage = makeMemoryStorage()
  const expired = []
  const store = createEphemeralW2GStore({
    storage,
    now: () => t,
    ttlMs: 30 * 60 * 1000,
    isOwned: () => false,
    isActive: () => false,
    onExpire: (h) => expired.push(h)
  })
  assert.equal(store.track(H1), true)
  assert.equal(store.isEphemeral(H1), true)
  assert.equal(store.sweep().deleted.length, 0, 'not expired yet')

  // Advance 29m59s — still kept
  t += 30 * 60 * 1000 - 1
  assert.deepEqual(store.sweep().deleted, [])
  assert.deepEqual(expired, [])

  // Simulate app restart with persisted localStorage & advance past TTL
  t += 1
  const restarted = createEphemeralW2GStore({
    storage,
    now: () => t,
    ttlMs: 30 * 60 * 1000,
    isOwned: () => false,
    isActive: () => false,
    onExpire: (h) => expired.push(h)
  })
  assert.equal(restarted.isEphemeral(H1), true, 'survived app restart')
  assert.deepEqual(restarted.sweep().deleted, [H1])
  assert.deepEqual(expired, [H1])
  assert.equal(restarted.isEphemeral(H1), false)
}

// 3. Never marks a torrent the user already owned permanently before W2G picked it
{
  const owned = new Set([H1])
  const expired = []
  let t = 1_000_000
  const store = createEphemeralW2GStore({
    storage: makeMemoryStorage(),
    now: () => t,
    ttlMs: 1000,
    isOwned: (h) => owned.has(h),
    isActive: () => false,
    onExpire: (h) => expired.push(h)
  })
  assert.equal(store.track(H1), false, 'pre-owned permanent torrent is never marked ephemeral')
  assert.equal(store.track(H2), true, 'new W2G torrent is marked ephemeral')
  t += 2000
  assert.deepEqual(store.sweep().deleted, [H2])
  assert.deepEqual(expired, [H2])
}

// 4. Never deletes while actively playing or selected in lobby; TTL resets from after playback stops
{
  let t = 1_000_000
  let active = true
  const expired = []
  const store = createEphemeralW2GStore({
    storage: makeMemoryStorage(),
    now: () => t,
    ttlMs: 10_000,
    isOwned: () => false,
    isActive: (h) => active && h === H1,
    onExpire: (h) => expired.push(h)
  })
  assert.equal(store.track(H1), true)
  t += 60_000 // watching for 60s (> 10s TTL)
  assert.deepEqual(store.sweep().deleted, [], 'active torrent is never deleted mid-watch')
  assert.equal(store.isEphemeral(H1), true)

  active = false
  t += 9_999 // just under 10s after stopping
  assert.deepEqual(store.sweep().deleted, [], 'TTL counts from when playback stopped')
  t += 1
  assert.deepEqual(store.sweep().deleted, [H1], 'deleted once TTL elapses after playback stopped')
  assert.deepEqual(expired, [H1])
}

// 5. Explicit user queue/stage promotes ephemeral download to permanent (never auto-deleted)
{
  let t = 1_000_000
  const expired = []
  const store = createEphemeralW2GStore({
    storage: makeMemoryStorage(),
    now: () => t,
    ttlMs: 1000,
    isOwned: () => false,
    isActive: () => false,
    onExpire: (h) => expired.push(h)
  })
  assert.equal(store.track(H3), true)
  assert.equal(store.promote(H3), true)
  assert.equal(store.isEphemeral(H3), false)
  t += 5000
  assert.deepEqual(store.sweep().deleted, [])
  assert.deepEqual(expired, [])
}

// 6. Corrupt storage never throws
{
  const badStorage = { getItem: () => '{invalid-json', setItem: () => {} }
  const store = createEphemeralW2GStore({ storage: badStorage })
  assert.deepEqual(store.list(), [])
  assert.equal(STORAGE_KEY, 'w2gEphemeralDownloads')
}

console.log('ephemeralDownloads selftest: PASSED')
