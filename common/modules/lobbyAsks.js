/**
 * Watch Together's online lobby asks before it acts on someone else's word (security audit 2026-11-11, second pass, row 25):
 * - a `shiru://w2g/…` link opened outside the app (any web page can carry one) joined its lobby with one click;
 * - inside a lobby, whoever is its host names a torrent and every member's app added it unasked.
 * Now a link from outside asks before it joins, and a lobby asks once before the first download its host names; the answer holds
 * for that lobby's host: when the host leaves, the answer is forgotten and the next host's first pick is asked about again
 * (security audit 2026-11-12). Only a magnet link with its fingerprint is taken from a host, the same rule as for a link from outside
 * (linkDownload.js). What the viewer does inside the app (typing or pasting a lobby code, creating a lobby) is not asked about.
 *
 * Pure: the caller gives the question's display (`show`: the app's toast) and what joins or adds.
 */
import { linkedMagnet } from './linkDownload.js'

/**
 * The lobby code a link names, or '' when it names none. A code is letters and digits only (the app makes 16 of them).
 * @param {unknown} text the part after `shiru://w2g/`
 */
export function lobbyCode (text) {
  const value = typeof text === 'string' ? text.trim().replace(/\/+$/, '') : ''
  return /^[a-z0-9]{8,64}$/i.test(value) ? value : ''
}

/**
 * A lobby invite arrived. One the viewer pasted inside the app joins at once; a link opened outside the app asks first, and
 * nothing is joined unless the viewer chooses "Join".
 * @param {unknown} text the part after `shiru://w2g/`
 * @param {{ fromApp?: boolean, join: (code: string) => void, show: any }} how
 * @returns {'joined' | 'asked' | 'refused'}
 */
export function askLobbyJoin (text, { fromApp = false, join, show }) {
  const code = lobbyCode(text)
  if (!code) {
    show.error?.("Shiru didn't open that lobby link", { description: 'It does not carry a lobby code.', duration: 10_000 })
    return 'refused'
  }
  if (fromApp === true) {
    join(code)
    return 'joined'
  }
  show('Join this lobby?', {
    description: `A link outside Shiru asked to join lobby ${code}.`,
    duration: 60_000,
    action: { label: 'Join', onClick: () => join(code) },
    cancel: { label: "Don't join", onClick: () => {} }
  })
  return 'asked'
}

let lobbies = 0

/**
 * One lobby's downloads. The first one its host names is asked about; "Download" lets this lobby add that one and the ones the
 * host names later, "Don't download" (or closing the question) refuses them for this lobby. While the question is open nothing is
 * added, and it names the host's latest choice.
 * @param {{ add: (magnet: string) => void, show: any }} how
 */
export function makeLobbyDownloads ({ add, show }) {
  const id = `lobby-download-${++lobbies}`
  /** @type {boolean | null} the viewer's answer for this lobby; null until given */
  let answer = null
  let asking = false
  /** @type {{ magnet: string, wanted: () => boolean } | null} the host's latest choice while the question is open */
  let waiting = null
  const decline = () => {
    if (!asking) return
    asking = false
    answer = false
    waiting = null
  }
  return {
    /**
     * The lobby's host named a download.
     * @param {unknown} text the magnet link the host sent
     * @param {() => boolean} [wanted] asked again at the moment of adding: whether the lobby still wants this one
     * @returns {'added' | 'asked' | 'declined' | 'refused'}
     */
    offer (text, wanted = () => true) {
      const link = linkedMagnet(text)
      if (!link) return 'refused'
      if (answer === true) {
        add(link.magnet)
        return 'added'
      }
      if (answer === false) return 'declined'
      waiting = { magnet: link.magnet, wanted }
      asking = true
      show('Download what this lobby is watching?', {
        id,
        description: `${link.name || link.hash}. The lobby's host chose it. Your answer also covers what the host picks next in this lobby.`,
        duration: Infinity,
        action: {
          label: 'Download',
          onClick: () => {
            if (!asking) return
            asking = false
            answer = true
            const latest = waiting
            waiting = null
            if (latest?.wanted()) add(latest.magnet)
          }
        },
        cancel: { label: "Don't download", onClick: decline },
        onDismiss: decline
      })
      return 'asked'
    },
    /**
     * The lobby's host left. The answer was for that host: it is forgotten, an open question about its pick goes away, and the
     * next host's first pick is asked about afresh.
     */
    forget () {
      if (asking) show.dismiss?.(id)
      asking = false
      answer = null
      waiting = null
    },
    /** The lobby was left: its open question goes away, and nothing more is added for it. */
    close () {
      if (asking) show.dismiss?.(id)
      asking = false
      answer = false
      waiting = null
    }
  }
}
