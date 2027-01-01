/**
 * The episodes saved on the phone lie in one folder for all accounts, while each account (and the signed-out one) has its own list
 * of them: signing in copies the list. So a file may only be deleted when no other account's list names it.
 */

/** @param {any} map a stored list of saved episodes @returns {string[]} the files it names */
export function offlineFilesOf (map) {
  return Object.values(map && typeof map === 'object' ? map : {}).flatMap((rec) => [
    rec?.relPath,
    ...(Array.isArray(rec?.subtitles) ? rec.subtitles.map((s) => s?.relPath) : []),
    ...(Array.isArray(rec?.audioTracks) ? rec.audioTracks.map((a) => a?.relPath) : [])
  ]).filter((relPath) => typeof relPath === 'string' && relPath)
}

const settled = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result)
  request.onerror = () => reject(request.error)
  request.onblocked = () => reject(new Error('blocked'))
})

/**
 * The files the other accounts' lists name, or null when that cannot be known: then nothing may be deleted.
 * @param {string} ownDbName the storage of the account in use
 * @param {{ storeName: string, key: string }} where
 * @returns {Promise<Set<string> | null>}
 */
export async function offlineFilesOfOthers (ownDbName, { storeName, key }) {
  try {
    const files = new Set()
    for (const { name } of await indexedDB.databases()) { // old web views cannot list them: this throws
      if (!name || name === String(ownDbName)) continue
      const request = indexedDB.open(name) // as it is, without an upgrade
      request.onupgradeneeded = () => request.transaction.abort() // gone since it was listed: not created again
      const database = await settled(request)
      try {
        if (!database.objectStoreNames.contains(storeName)) continue
        const stored = await settled(database.transaction(storeName, 'readonly').objectStore(storeName).get(key))
        for (const relPath of offlineFilesOf(stored?.value)) files.add(relPath)
      } finally {
        database.close()
      }
    }
    return files
  } catch {
    return null
  }
}
