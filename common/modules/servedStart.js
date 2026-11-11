/**
 * A play or a download started from the download / watch icon (TorrentButton.svelte), with the server's file choice when its
 * list has the release (servedChoice.js; seasonal/grab/servedChoiceCore.js says why and when).
 */
import { add, stage } from '@/modules/torrent.js'
import { servedChoiceOf, withServed } from '@/modules/servedChoice.js'

/** Starts being asked about: a second click on the same release while the first one waits does nothing. @type {Set<string>} */
const asking = new Set()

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
  return once(hash, async () => add(torrentID, withServed(search, await servedChoiceOf(search, hash)), hash))
}

/** Queue for download. @param {any} torrentID @param {any} search @param {any} hash */
export function queueServed (torrentID, search, hash) {
  return once(hash, async () => {
    const served = await servedChoiceOf(search, hash)
    return stage(torrentID, search, hash, undefined, served?.episodes, served?.opts)
  })
}
