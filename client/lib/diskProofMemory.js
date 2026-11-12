// The files diskProof.js has read and found to be their release's, with the size and change time each had then. At a later start
// a file whose size and change time are the same is not read again: a library with many large unwatched episodes is not read
// whole at every start (coordinator 2026-11-12 20:37, on audit row A18's fix). A file that differs in either is read again, and
// what the read finds replaces the note. Nothing here is a verdict that stands by itself: every use looks at the file first.
//
// Kept as one small JSON file beside the saved downloads, like the finished list (finishedShelf.js).

export const DISK_PROOFS_KEY = 'disk-proofs.json'

/**
 * Whether a file is as it was when it was read and found right.
 * @param {{ size?: number, mtimeMs?: number } | null | undefined} note what was written down then
 * @param {{ size: number, mtimeMs: number } | null | undefined} now the file as it is
 * @param {number} length the file's length in its release
 */
export function sameAsRead (note, now, length) {
  return !!note && !!now && now.size === Number(length) && note.size === now.size && note.mtimeMs === now.mtimeMs
}

export default class DiskProofMemory {
  /** @param {{ getJSON: (key: string) => Promise<any>, set: (key: string, value: any, bencoded: boolean) => Promise<any>, exists: (key: string) => Promise<boolean> }} cache the engine's saved-downloads folder */
  constructor (cache) {
    this.cache = cache
    /** @type {Promise<Record<string, Record<string, { size: number, mtimeMs: number }>>> | null} */
    this.loading = null
  }

  /** The notes, read once a run. Notes of a download that is no longer saved are dropped then. */
  load () {
    this.loading ||= (async () => {
      const saved = await this.cache.getJSON(DISK_PROOFS_KEY)
      const notes = {}
      let dropped = false
      for (const [hash, files] of Object.entries(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {})) {
        if (files && typeof files === 'object' && await this.cache.exists(hash)) notes[hash] = files
        else dropped = true
      }
      if (dropped) await this.cache.set(DISK_PROOFS_KEY, notes, false)
      return notes
    })().catch(() => ({}))
    return this.loading
  }

  /** @param {string} hash @param {number} index @param {{ size: number, mtimeMs: number } | null} now @param {number} length */
  async unchanged (hash, index, now, length) {
    return sameAsRead((await this.load())[hash]?.[index], now, length)
  }

  /** The file was read and is its release's. @param {string} hash @param {number} index @param {{ size: number, mtimeMs: number }} stats */
  async passed (hash, index, stats) {
    const notes = await this.load()
    ;(notes[hash] ||= {})[index] = { size: stats.size, mtimeMs: stats.mtimeMs }
    await this.cache.set(DISK_PROOFS_KEY, notes, false)
  }

  /** The file was read and is not its release's (or is gone): its note goes. @param {string} hash @param {number} index */
  async forget (hash, index) {
    const notes = await this.load()
    if (!notes[hash] || !(index in notes[hash])) return
    delete notes[hash][index]
    if (!Object.keys(notes[hash]).length) delete notes[hash]
    await this.cache.set(DISK_PROOFS_KEY, notes, false)
  }
}
