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

/**
 * One lobby's downloads (owner 2026-11-12, R155: "on the first file the user should be just asked do you trust the host and the
 * rest should be automatic switching").
 *
 * The viewer is asked once per HOST, at that host's first named download: "Do you trust this lobby's host?". After a yes
 * everything that host names is added by itself, with no further question: the lobby switches files together. "Don't
 * download" (or closing the question) turns that host's picks down. While the question is open nothing is added, and a yes
 * adds what the lobby is watching at that moment (the host may have picked again meanwhile).
 *
 * The answer belongs to that host and to nobody else: when the host changes (a hand-over, or the next person after the host
 * left) it is forgotten, an open question goes away, and the new host's first pick asks again, saying that the host is new.
 *
 * "That host" is the id the lobby client hands in with each pick: the fingerprint of the key the pick was signed with
 * (lobbyHost.js). A pick nobody signed as the host never gets here, so a member cannot have its own download added on the
 * viewer's yes by stating the host's name or id (security audit 2026-11-12).
 * @param {{ add: (magnet: string) => void, show: any, details?: () => boolean }} how `details`: whether the whole
 *   fingerprint is written out ("Show Error Details" on)
 */
export function makeLobbyDownloads ({ add, show, details = () => false }) {
  const id = `lobby-download-${++lobbies}`
  /** The host the lobby has now (the fingerprint of its key), or null. */
  let host = null
  /** Whether this lobby had another host before the present one (the question then says so). */
  let hadHost = false
  /** The host the viewer said yes to, and the one turned down. */
  let trusted = null
  let declined = null
  let asking = false
  let closed = false
  /** @type {{ magnet: string, wanted: () => boolean } | null} what the lobby is watching now, while the question is open */
  let latest = null
  const takeDown = () => {
    if (asking) show.dismiss?.(id)
    asking = false
    latest = null
  }
  const hostIs = (hostId) => {
    if (hostId === host) return
    if (host !== null) hadHost = true
    host = hostId
    trusted = null
    declined = null
    takeDown()
  }
  return {
    /**
     * The lobby's host is this one now (called on every change; the same host again changes nothing).
     * @param {string | null} hostId the fingerprint of the host's key; null: no host at the moment
     */
    host (hostId) {
      if (!closed) hostIs(hostId || null)
    },
    /**
     * The lobby's host named a download.
     * @param {unknown} text the magnet link the host signed
     * @param {{ hostId: string, creator?: boolean, wanted?: () => boolean }} from `hostId`: whose signature it carries;
     *   `creator`: whether that host is the one who created the lobby (handed to the question as `hostIsCreator`, for its
     *   words); `wanted`: asked again at the moment of adding, whether the lobby still wants this one
     * @returns {'added' | 'asked' | 'declined' | 'refused'}
     */
    offer (text, { hostId, creator, wanted = () => true } = /** @type {any} */ ({})) {
      const link = linkedMagnet(text)
      if (closed || !link || typeof hostId !== 'string' || !hostId) return 'refused'
      hostIs(hostId)
      if (declined === host) return 'declined'
      if (trusted === host) {
        if (wanted()) add(link.magnet)
        return 'added'
      }
      latest = { magnet: link.magnet, wanted }
      asking = true
      const asked = host
      const whole = details() === true
      const ending = 'Say yes and what this host picks is downloaded while you are in this lobby, without asking again.'
      const decline = () => {
        if (!asking || host !== asked) return
        declined = asked
        takeDown()
      }
      show(hadHost ? 'This lobby has a new host. Do you trust it?' : 'Do you trust this lobby\'s host?', {
        id,
        description: `The lobby is watching ${link.name ? `${link.name}. ` : 'a download. '}Fingerprint ${whole ? link.hash : shortFingerprint(link.hash)}. ${ending}`,
        name: link.name,
        hostIsCreator: creator === true,
        fingerprint: { short: shortFingerprint(link.hash), full: link.hash, shown: whole ? link.hash : shortFingerprint(link.hash) },
        ending,
        duration: Infinity,
        action: {
          label: 'Trust this host',
          onClick: () => {
            // Only while this host's question is the open one.
            if (!asking || host !== asked) return
            const now = latest
            trusted = asked
            asking = false
            latest = null
            if (now?.wanted()) add(now.magnet)
          }
        },
        cancel: { label: "Don't download", onClick: decline },
        onDismiss: decline
      })
      return 'asked'
    },
    /** The lobby was left: its open question goes away, and nothing more is added for it. */
    close () {
      takeDown()
      closed = true
      trusted = null
    }
  }
}
