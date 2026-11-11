/**
 * A play or a download started outside the release window, with the server's file choice when its list has the release
 * (seasonal/grab/servedChoiceCore.js says why and when). The download / watch icon (TorrentButton.svelte) starts through these
 * two instead of `add` / `stage` directly. A feed notification's click does not: rss.js stays upstream's file byte for byte
 * (rss-feeds-selftest.mjs), so that click still starts as it always did.
 */
import { add, stage } from '@/modules/torrent.js'
import { settings } from '@/modules/settings.js'
import { releaseIndexClient } from '@/modules/seasonal/grab/releaseIndexClient.js'
import { rankPrefsFor } from '@/modules/seasonal/grab/rankPrefs.js'
import { servedChoiceFor, canAskFor } from '@/modules/seasonal/grab/servedChoiceCore.js'
import Debug from 'debug'

const debug = Debug('ui:servedStart')

/** Starts being asked about: a second click on the same release while the first one waits does nothing. @type {Set<string>} */
const asking = new Set()

async function choiceFor (search, hash) {
  // No client: the Shiru source is off, and then the app asks the server nothing.
  const client = releaseIndexClient()
  if (!client || !canAskFor(search, hash)) return null
  const anilistId = search.media.id
  const served = await servedChoiceFor({ anilistId, episode: Number(search.episode), hash }, { client, prefs: rankPrefsFor({ anilistId, seasonal: settings.value?.seasonal, app: settings.value, resolution: null }) })
  debug(`${anilistId}:${search.episode} ${String(hash).slice(0, 8)}: ${served ? `the server's files (${served.paths.length})` : 'no file choice from the server'}`)
  return served
}

async function once (hash, start) {
  const key = String(hash || '')
  if (key && asking.has(key)) return
  asking.add(key)
  try {
    return await start()
  } finally {
    asking.delete(key)
  }
}

/** Play. @param {any} torrentID @param {any} search @param {any} hash */
export function playServed (torrentID, search, hash) {
  return once(hash, async () => {
    const served = await choiceFor(search, hash)
    return add(torrentID, served ? { ...search, ...(served.paths.length ? { servedFiles: served.paths } : {}), delivery: served } : search, hash)
  })
}

/** Queue for download. @param {any} torrentID @param {any} search @param {any} hash */
export function queueServed (torrentID, search, hash) {
  return once(hash, async () => {
    const served = await choiceFor(search, hash)
    return stage(torrentID, search, hash, undefined, served?.episodes, served?.opts)
  })
}
