/**
 * Shuffled carousel ordering for discovery Home rows (`Sequels You Missed`, `Planning List`).
 *
 * Each app launch starts with a fresh random seed so the carousels open in a different order
 * every time Shiro starts, and a 6-hour rotation timer advances the seed while the app stays open.
 */
import { writable } from 'simple-store-svelte'

export const SHUFFLED_HOME_SECTIONS = new Set(['Sequels You Missed', 'Planning List'])
export const CAROUSEL_ROTATION_MS = 6 * 60 * 60 * 1000

/** Fresh per-launch seed (different on every app start). */
let launchSeed = ((Math.floor(Math.random() * 0x7fffffff)) ^ (Date.now() & 0x7fffffff)) >>> 0

/** Increments every 6 hours to reshuffle loaded carousels in place. */
export const carouselRotation = writable(0)

const rotationTimer = setInterval(() => {
  carouselRotation.value = carouselRotation.value + 1
}, CAROUSEL_ROTATION_MS)
rotationTimer.unref?.()

/**
 * Deterministic 32-bit FNV-1a hash combining a string key and numeric seed.
 * @param {string} key
 * @param {number} seed
 */
export function hashSeed (key, seed) {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

/**
 * Deterministic Mulberry32 PRNG.
 * @param {number} seed
 */
function mulberry32 (seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Pure seeded Fisher-Yates shuffle. Never mutates `items`.
 * @template T
 * @param {T[]} items
 * @param {number} seed
 * @returns {T[]}
 */
export function seededShuffle (items, seed) {
  if (!Array.isArray(items)) return []
  const copy = [...items]
  if (copy.length <= 1) return copy
  const rand = mulberry32(seed)
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}

/**
 * Shuffle an array for a named Home section using the current launch seed and 6-hour rotation tick.
 * @template T
 * @param {string} title
 * @param {T[]} items
 * @param {{ seed?: number, rotation?: number }} [opts]
 * @returns {T[]}
 */
export function shuffleForSection (title, items, { seed = launchSeed, rotation = carouselRotation.value } = {}) {
  return seededShuffle(items, hashSeed(`${title}:${rotation}`, seed))
}

/**
 * Wrap an AniList-style Page response promise so `data.Page.media` is shuffled while errors and
 * empty results pass through untouched.
 * @param {Promise<any>} resPromise
 * @param {string} title
 * @param {{ seed?: number, rotation?: number }} [opts]
 */
export function shufflePageResponse (resPromise, title, opts) {
  return Promise.resolve(resPromise).then((res) => {
    const media = res?.data?.Page?.media
    if (!Array.isArray(media) || media.length <= 1) return res
    return {
      ...res,
      data: {
        ...res.data,
        Page: {
          ...res.data.Page,
          media: shuffleForSection(title, media, opts)
        }
      }
    }
  })
}
