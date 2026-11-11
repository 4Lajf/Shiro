/**
 * The app's own download links in a notification (security audit 2026-11-11, row 9 follow-up).
 *
 * A notification's "Watch Now" button carries `shiru://torrent/<link>`. The system opens that address when the button is
 * clicked, so it arrives exactly as a link on a web page would, and a download from outside is asked about first (a magnet) or
 * refused (anything else): linkDownload.js. The app's own button must do neither.
 *
 * So before a notification is shown, each such link is swapped for a one-time pass: `shiru://notified/<pass>/<show id>`. A pass is
 * 24 random bytes, kept in memory with the link it stands for (and the fingerprint the button states, `hash`) and given up once. A web page cannot know one, and a pass names
 * nothing by itself. A pass that is not held (the app was restarted since, it was used already, or it is made up) gives the
 * show's id back, so the click opens the show's page instead of doing nothing.
 *
 * Pure: the main process owns one of these (electron/src/main/ownLinks.js).
 */

const OWN_DOWNLOAD = /^shiru:\/\/torrent\/(.+)$/is
const PASS = /^([0-9a-f]{48})(?:\/(\d{1,12}))?\/?$/i
const FINGERPRINT = /^[0-9a-f]{40}$/i

/**
 * Whether a command-line argument is a .torrent file on this computer (the viewer opened one, say by a double click): a plain
 * path. An address that merely ends in ".torrent" (`shiru://torrent/https://.../x.torrent`, which any web page can make the
 * system hand to the app) is not: it is a link, and goes the way of links.
 * @param {unknown} argument
 */
export function isLocalTorrentFile (argument) {
  return typeof argument === 'string' && /\.torrent$/i.test(argument) && !/^[a-z][a-z0-9+.-]+:/i.test(argument)
}

/** 24 random bytes as text. */
function randomPass () {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * @param {{ pass?: () => string, max?: number }} [o] `pass`: where passes come from (tests); `max`: how many are held at once (the
 *   oldest go first)
 */
export function createOwnLinks ({ pass = randomPass, max = 500 } = {}) {
  /** @type {Map<string, { link: string, hash: string | null }>} pass -> the link it stands for, and its fingerprint when the button states one */
  const held = new Map()
  return {
    /**
     * A notification as it may be shown: the same, with each button's own download link replaced by a pass. The notification
     * given is not changed.
     * @template {{ id?: unknown, button?: Array<{ text?: string, activation?: unknown }> }} T
     * @param {T} notification @returns {T}
     */
    mark (notification) {
      if (!Array.isArray(notification?.button)) return notification
      const id = /^\d{1,12}$/.test(String(notification.id ?? '')) ? String(notification.id) : ''
      const button = notification.button.map((entry) => {
        const own = typeof entry?.activation === 'string' ? OWN_DOWNLOAD.exec(entry.activation) : null
        if (!own) return entry
        const key = pass()
        held.set(key, { link: own[1], hash: FINGERPRINT.test(String(entry.hash || '')) ? String(entry.hash).toLowerCase() : null })
        while (held.size > max) held.delete(held.keys().next().value)
        // The fingerprint stays here; the system is given the pass alone.
        const { hash: _hash, ...shown } = entry
        return { ...shown, activation: `shiru://notified/${key}${id ? `/${id}` : ''}` }
      })
      return { ...notification, button }
    },
    /**
     * What a clicked pass stands for (the part after `shiru://notified/`): its link and fingerprint, once; else the show's id it
     * named, or nothing.
     * @param {unknown} value
     * @returns {{ link: string | null, hash: string | null, id: string | null }}
     */
    take (value) {
      const match = PASS.exec(typeof value === 'string' ? value.trim() : '')
      if (!match) return { link: null, hash: null, id: null }
      const key = match[1].toLowerCase()
      const own = held.get(key) ?? null
      held.delete(key)
      return { link: own?.link ?? null, hash: own?.hash ?? null, id: match[2] || null }
    },
    /** How many passes are held (tests). */
    get size () { return held.size }
  }
}
