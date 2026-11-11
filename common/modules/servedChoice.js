/**
 * The server's file choice for a release started outside the release window, read with the app's own settings and connection
 * (seasonal/grab/servedChoiceCore.js has the rules). Used by the download / watch icon (servedStart.js) and by a play that names
 * a link (torrent.js `add`: a feed notification's click, whose rss.js is upstream's file and calls `add` directly).
 *
 * An answer is kept for a minute, "none" too: two starts of the same release in a row ask once.
 */
import { settings } from '@/modules/settings.js'
import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { rankPrefsFor } from '@/modules/seasonal/grab/rankPrefs.js'
import { servedChoiceFor, canAskFor } from '@/modules/seasonal/grab/servedChoiceCore.js'
import Debug from 'debug'

const debug = Debug('ui:servedChoice')
const KEEP_MS = 60_000
/** @type {Map<string, { at: number, served: Promise<any> }>} */
const kept = new Map()

/**
 * @param {{ media?: { id?: number }, episode?: any, episodeRange?: any } | null | undefined} search @param {any} hash
 * @returns {Promise<ReturnType<typeof import('@/modules/torrentDelivery.js').rowDeliveryStage>>} null: no choice (not asked, not listed, no answer in time)
 */
export function servedChoiceOf (search, hash) {
  // No client: the Shiru source is off, and then the app asks the server nothing.
  const client = releaseIndexClient()
  if (!client || !canAskFor(search, hash)) return Promise.resolve(null)
  const anilistId = search.media.id
  const key = `${anilistId}:${Number(search.episode)}:${String(hash).toLowerCase()}`
  const now = Date.now()
  for (const [k, v] of kept) if (now - v.at > KEEP_MS) kept.delete(k)
  const had = kept.get(key)
  if (had) return had.served
  const served = servedChoiceFor({ anilistId, episode: Number(search.episode), hash }, { client, prefs: rankPrefsFor({ anilistId, seasonal: settings.value?.seasonal, app: settings.value, resolution: null }) })
    .then((got) => { debug(`${key.slice(0, 24)}: ${got ? `the server's files (${got.paths.length})` : 'no file choice from the server'}`); return got })
  kept.set(key, { at: now, served })
  return served
}

/** A search with the server's files on it, as a row clicked in the release window carries them. @param {any} search @param {any} served */
export function withServed (search, served) {
  return served ? { ...search, ...(served.paths.length ? { servedFiles: served.paths } : {}), delivery: served } : search
}
