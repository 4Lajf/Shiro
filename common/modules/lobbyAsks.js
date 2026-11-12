/**
 * Watch Together's online lobby asks before it acts on someone else's word (security audit 2026-11-11, second pass, row 25):
 * - a `shiru://w2g/…` link opened outside the app (any web page can carry one) joined its lobby with one click;
 * - inside a lobby, whoever is its host names a torrent and every member's app added it unasked.
 * Now a link from outside asks before it joins, and a lobby asks before every download its host names: "Download" covers that
 * one pick, and the host's next pick is asked about again. (The lobby knows its host only by the id a connection states, and a
 * member can state the host's; an answer that covered later picks would have covered that member's too. Security audit
 * 2026-11-12.) "Don't download" turns down that host's picks until it leaves. Only a magnet link with its fingerprint is taken from a host, the same rule as for a link from outside
 * (linkDownload.js). What the viewer does inside the app (typing or pasting a lobby code, creating a lobby) is not asked about.
 *
 * Pure: the caller gives the question's display (`show`: the app's toast) and what joins or adds.
 */
import { linkedMagnet, shortFingerprint } from './linkDownload.js'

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

/** How long the "Download" button of a question does nothing after the question changed to another pick. */
export const SWAPPED_QUESTION_DEAD_MS = 1000

/**
 * One lobby's downloads. Each one its host names is asked about: "Download" adds that one and no other; "Don't download" (or
 * closing the question) refuses this one and the host's later ones without asking again. While the question is open nothing is
 * added.
 *
 * The button adds the pick its own question was shown for, never a later one (security audit 2026-11-12: a second pick under
 * the host's id, sent while the question was open, was what "Download" added). A newer pick replaces the question with its own
 * words, and for a second after the swap that question's "Download" does nothing, so a press meant for the earlier words cannot
 * land on the new ones. The question shows the download's fingerprint (short, the whole one behind it), the same as the
 * question for a link from outside: two picks under one name are told apart by it.
 * @param {{ add: (magnet: string) => void, show: any, now?: () => number, details?: () => boolean }} how `now`: the clock (tests);
 *   `details`: whether the whole fingerprint is written out ("Show Error Details" on)
 */
export function makeLobbyDownloads ({ add, show, now = Date.now, details = () => false }) {
  const id = `lobby-download-${++lobbies}`
  /** @type {false | null} false once the viewer turned this host's picks down; a yes is never kept (it covers one pick) */
  let answer = null
  let asking = false
  let shows = 0
  /** @type {{ serial: number, magnet: string, wanted: () => boolean, liveAt: number } | null} the pick the open question names */
  let current = null
  const decline = () => {
    if (!asking) return
    asking = false
    answer = false
    current = null
  }
  return {
    /**
     * The lobby's host named a download.
     * @param {unknown} text the magnet link the host sent
     * @param {() => boolean} [wanted] asked again at the moment of adding: whether the lobby still wants this one
     * @returns {'asked' | 'declined' | 'refused'}
     */
    offer (text, wanted = () => true) {
      const link = linkedMagnet(text)
      if (!link) return 'refused'
      if (answer === false) return 'declined'
      const serial = ++shows
      // A question that takes the place of an open one cannot be answered for a second.
      current = { serial, magnet: link.magnet, wanted, liveAt: asking ? now() + SWAPPED_QUESTION_DEAD_MS : 0 }
      asking = true
      const whole = details() === true
      const ending = 'The lobby\'s host chose it. "Don\'t download" also turns down what this host picks next.'
      show('Download what this lobby is watching?', {
        id,
        description: `${link.name ? `${link.name}. ` : ''}Fingerprint ${whole ? link.hash : shortFingerprint(link.hash)}. ${ending}`,
        name: link.name,
        fingerprint: { short: shortFingerprint(link.hash), full: link.hash, shown: whole ? link.hash : shortFingerprint(link.hash) },
        ending,
        duration: Infinity,
        action: {
          label: 'Download',
          onClick: () => {
            // Only the button of the question that is open now, and not in the second after it took another's place.
            if (!asking || current?.serial !== serial || now() < current.liveAt) return
            const mine = current
            asking = false
            current = null
            if (mine.wanted()) add(mine.magnet)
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
      current = null
    },
    /** The lobby was left: its open question goes away, and nothing more is added for it. */
    close () {
      if (asking) show.dismiss?.(id)
      asking = false
      answer = false
      current = null
    }
  }
}
