/**
 * Downloads the viewer (or AutoGrab) asked for that the torrent engine has not acknowledged yet.
 *
 * The engine's process can die; the window learns of it late on a busy PC (5 s and more, measured 2026-11-10), and whatever it
 * sent in between went to a dead process: the app said "Queued for download" and nothing was downloading. So every ask is kept
 * until the engine acknowledges it (its "staging" / "seeding" / "completed" message names the hash), and after the engine has
 * been started again what is still unacknowledged is asked for again, once.
 *
 * An ask is kept by its hash and the episode it is for: two episodes of one pack are two downloads to the viewer. One without a hash (a link the engine has to resolve first) cannot be matched to an
 * acknowledgement, so it is kept for a short time only. A file's bytes with no hash are not kept at all.
 *
 * An ask kept by its hash that is still waiting after `keepMs` (10 minutes) while the engine is away, or that comes back too old
 * when the engine does, is dropped and said once (`onDropped`; owner 2026-11-14, R496: "<name> did not start. Try the download
 * again."). Before that, it was dropped in silence.
 */

import { stagedEpisodeList } from './torrentEpisodes.js'

/**
 * What the viewer is told for a dropped ask (R496, X10): the download's name, else "This download".
 * @param {any[]} args the ask's `stage()` arguments (torrentID, search, hash, downloadPath, episodes, opts)
 */
export function droppedLine (args) {
  return `${askName(args) || 'This download'} did not start. Try the download again.`
}

/** The name an ask carries: the link's own name (a magnet's `dn`), else the show and episode it was asked for. @param {any[]} args */
export function askName (args) {
  const [torrentID, search, , , , opts] = Array.isArray(args) ? args : []
  if (typeof opts?.name === 'string' && opts.name.trim()) return opts.name.trim()
  if (typeof torrentID === 'string' && torrentID.startsWith('magnet:')) {
    try {
      const dn = new URLSearchParams(torrentID.slice(torrentID.indexOf('?') + 1)).get('dn')
      if (dn?.trim()) return dn.trim()
    } catch {}
  }
  const title = search?.media?.title?.userPreferred || search?.media?.title?.english || search?.media?.title?.romaji
  if (title) return Number.isFinite(Number(search?.episode)) && search?.episode !== null && search?.episode !== '' ? `${title} Episode ${Number(search.episode)}` : String(title)
  return ''
}

/**
 * @param {{ now?: () => number, keepMs?: number, keepUnmatchedMs?: number, engineAway?: () => boolean, onDropped?: (args: any[]) => void,
 *   schedule?: (fn: () => void, ms: number) => any }} [o] `engineAway`: whether the engine is away now; `onDropped`: an ask kept by its
 *   hash was given up on; `schedule`: the timer
 */
export function makeStageReplay ({ now = Date.now, keepMs = 10 * 60_000, keepUnmatchedMs = 60_000, engineAway = () => false, onDropped = () => {}, schedule = (fn, ms) => { const t = setTimeout(fn, ms); t?.unref?.(); return t } } = {}) {
  /** @type {Map<string, { args: any[], at: number }>} */
  const waiting = new Map()
  const ofHash = (hash) => `h:${hash.toLowerCase()}:`
  const keyOf = (torrentID, search, hash, episodes, opts) => {
    if (hash && typeof hash === 'string') return ofHash(hash) + JSON.stringify([Number(opts?.targetMediaId ?? search?.media?.id) || 0, stagedEpisodeList(episodes, search?.episode)])
    return typeof torrentID === 'string' && torrentID ? `id:${torrentID}` : null
  }
  const fresh = (key, entry, t) => t - entry.at <= (key.startsWith('h:') ? keepMs : keepUnmatchedMs)
  const drop = (key, entry) => {
    waiting.delete(key)
    if (key.startsWith('h:')) {
      try { onDropped(entry.args) } catch {}
    }
  }
  return {
    /** A download was asked for with these arguments of `stage()` (torrentID, search, hash, ...). */
    asked (args) {
      const [torrentID, search, hash, , episodes, opts] = args || []
      const key = keyOf(torrentID, search, hash, episodes, opts)
      if (!key) return
      waiting.delete(key)
      const entry = { args, at: now() }
      waiting.set(key, entry)
      // Still waiting once its time is up, with the engine away: given up on, and said.
      if (key.startsWith('h:')) {
        schedule(() => {
          if (waiting.get(key) === entry && !fresh(key, entry, now()) && engineAway()) drop(key, entry)
        }, keepMs + 1_000)
      }
    },
    /** The engine named this hash: it has the download, whichever of its episodes were asked for. */
    taken (hash) {
      if (!hash || typeof hash !== 'string') return
      for (const key of [...waiting.keys()]) if (key.startsWith(ofHash(hash))) waiting.delete(key)
    },
    /**
     * The asks to make again, oldest first. Called when the engine is connected (first start, or after a crash); each is handed out
     * once. One kept by its hash that is too old to ask again is said instead (`onDropped`).
     */
    toAskAgain () {
      const t = now()
      const entries = [...waiting]
      waiting.clear()
      const again = []
      for (const [key, entry] of entries) {
        if (fresh(key, entry, t)) again.push(entry.args)
        else drop(key, entry)
      }
      return again
    },
    get size () { return waiting.size }
  }
}
