/**
 * Downloads the viewer (or AutoGrab) asked for that the torrent engine has not acknowledged yet.
 *
 * The engine's process can die; the window learns of it late on a busy PC (5 s and more, measured 2026-11-10), and whatever it
 * sent in between went to a dead process: the app said "Queued for download" and nothing was downloading. So every ask is kept
 * until the engine acknowledges it (its "staging" / "seeding" / "completed" message names the hash), and after the engine has
 * been started again what is still unacknowledged is asked for again, once.
 *
 * An ask is kept by its hash; one without a hash (a link the engine has to resolve first) cannot be matched to an
 * acknowledgement, so it is kept for a short time only. A file's bytes with no hash are not kept at all.
 */
export function makeStageReplay ({ now = Date.now, keepMs = 10 * 60_000, keepUnmatchedMs = 60_000 } = {}) {
  /** @type {Map<string, { args: any[], at: number }>} */
  const waiting = new Map()
  const keyOf = (torrentID, hash) => {
    if (hash && typeof hash === 'string') return `h:${hash.toLowerCase()}`
    return typeof torrentID === 'string' && torrentID ? `id:${torrentID}` : null
  }
  const fresh = (key, entry, t) => t - entry.at <= (key.startsWith('h:') ? keepMs : keepUnmatchedMs)
  return {
    /** A download was asked for with these arguments of `stage()` (torrentID, search, hash, ...). */
    asked (args) {
      const key = keyOf(args?.[0], args?.[2])
      if (!key) return
      waiting.delete(key)
      waiting.set(key, { args, at: now() })
    },
    /** The engine named this hash: it has the download. */
    taken (hash) {
      if (hash && typeof hash === 'string') waiting.delete(`h:${hash.toLowerCase()}`)
    },
    /** The asks to make again, oldest first. Called when the engine is connected (first start, or after a crash); each is handed out once. */
    toAskAgain () {
      const t = now()
      const again = [...waiting].filter(([key, entry]) => fresh(key, entry, t)).map(([, entry]) => entry.args)
      waiting.clear()
      return again
    },
    get size () { return waiting.size }
  }
}
