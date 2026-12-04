/**
 * Watch Together's online lobby asks before it acts on someone else's word (security audit 2026-11-11, second pass, row 25):
 * - a `shiru://w2g/…` link opened outside the app (any web page can carry one) joined its lobby with one click;
 * - inside a lobby, whoever is its host names a torrent and every member's app added it unasked.
 * Now a link from outside asks before it joins, and a lobby asks once per host whether the viewer trusts that host
 * (`makeLobbyDownloads` below says how). Only a magnet link with its fingerprint is taken from a host, the same rule as for a
 * link from outside (linkDownload.js). What the viewer does inside the app (typing or pasting a lobby code, creating a lobby)
 * is not asked about.
 *
 * Pure: the caller gives the question's display (`show`: the app's toast) and what joins or adds.
 */
import { linkedMagnet, shortFingerprint } from './linkDownload.js'
import { trustQuestion, playingLine, DOWNLOAD_CODE, TRUST_MEANS } from './lobbyHostWords.js'
import { creatorOf } from './lobbyHost.js'

/**
 * The lobby code a link names, or '' when it names none. A code is letters and digits only (the app makes 16 of them).
 * @param {unknown} text the part after `shiru://w2g/`
 */
export function lobbyCode (text) {
  const value = typeof text === 'string' ? text.trim().replace(/\/+$/, '') : ''
  return /^[a-z0-9]{8,64}$/i.test(value) ? value : ''
}

/**
 * The lobby code in what the viewer typed or pasted into the lobby page's own field, or '' while there is none (yet).
 *
 * The field took the first 16 letters and digits. Since hosts have keys a lobby's code is longer (it carries its creator's key:
 * lobbyHost.js `creatorOf`), so the field cut every code short and no lobby could be joined from it (seen 2026-11-12 with two
 * copies of the app: the second stayed on "Join Lobby"). Now a bare code joins once it is whole, and a pasted `shiru://w2g/…`
 * link gives whatever code it carries, so an invite from an older version is still answered ("Lobby is outdated").
 * @param {unknown} text the field's text
 */
export function typedLobbyCode (text) {
  const value = typeof text === 'string' ? text.trim() : ''
  const link = value.match(/(?:shiru:\/\/w2g\/|(?:https?:\/\/[^\s#]+)?#\/watch\/)([a-z0-9]+)\/?$/i)
  const code = link ? lobbyCode(link[1]) : value
  if (creatorOf(code)) return code.toLowerCase()
  return link ? code : ''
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
 * The viewer is asked once per HOST, at that host's first named download: "Do you trust {host}? Shiru will download what they
 * choose." (lobbyHostWords.js). After a yes everything that host names is added by itself, with no further question: the lobby
 * switches files together. "No" (or closing the question) turns that host's picks down: none is added by itself, and the
 * latest one stays one press away (`declinedPick`, `downloadDeclined`: the lobby page's "Download"), so a viewer who said no is
 * told what is playing and can still take it. While the question is open nothing is added, and a yes adds what the lobby is
 * watching at that moment (the host may have picked again meanwhile).
 *
 * The answer belongs to that host and to nobody else: when the host changes (a hand-over, or the next person after the host
 * left) it is forgotten, an open question goes away, and the new host's first pick asks again, saying that the host is new.
 *
 * "That host" is the id the lobby client hands in with each pick: the fingerprint of the key the pick was signed with
 * (lobbyHost.js). A pick nobody signed as the host never gets here, so a member cannot have its own download added on the
 * viewer's yes by stating the host's name or id (security audit 2026-11-12).
 * @param {{ add: (magnet: string) => void, show: any, details?: () => boolean,
 *   onDeclined?: (pick: { name: string, hash: string } | null) => void }} how `details`: whether the whole fingerprint is written
 *   out ("Show Error Details" on); `onDeclined`: the pick of a host the viewer said no to (its latest), or null once there is none
 */
export function makeLobbyDownloads ({ add, show, details = () => false, onDeclined = () => {} }) {
  const id = `lobby-download-${++lobbies}`
  /** The host the lobby has now (the fingerprint of its key), or null. */
  let host = null
  /** Whether this lobby had another host before the present one (the question then says so). */
  let hadHost = false
  /** The host the viewer said yes to, and the one turned down. */
  let trusted = null
  let declined = null
  let asking = false
  /** @type {{ hostName: string | null, creator: boolean | undefined } | null} what the open question says of the host */
  let open = null
  let closed = false
  /** @type {{ magnet: string, wanted: () => boolean } | null} what the lobby is watching now, while the question is open */
  let latest = null
  /** @type {{ magnet: string, name: string, hash: string, wanted: () => boolean } | null} the latest pick of a host that was turned down */
  let turnedDown = null
  const setTurnedDown = (pick) => {
    if (!pick && !turnedDown) return
    turnedDown = pick
    onDeclined(pick ? { name: pick.name, hash: pick.hash } : null)
  }
  const takeDown = () => {
    if (asking) show.dismiss?.(id)
    asking = false
    open = null
    latest = null
  }
  const hostIs = (hostId) => {
    if (hostId === host) return
    if (host !== null) hadHost = true
    host = hostId
    trusted = null
    declined = null
    setTurnedDown(null)
    takeDown()
  }
  /** Put the open question on the screen: what the lobby watches now (`latest`), asked of the present host (`open`). */
  const put = () => {
    const link = latest
    const { hostName, creator } = open
    const asked = host
    const whole = details() === true
    const words = trustQuestion({ hostName, isNew: hadHost, notCreator: creator === false })
    const ending = TRUST_MEANS
    const lead = playingLine({ hostName, name: link.name })
    const decline = () => {
      if (!asking || host !== asked) return
      const pick = latest
      declined = asked
      takeDown()
      // The pick stays one press away for a viewer who said no (the lobby page's line and its "Download").
      if (pick?.wanted()) setTurnedDown(pick)
    }
    show(words.title, {
      id,
      // Who plays what, and what a yes means. The download's code is written out only with "Show Error Details" on.
      description: `${lead} ${whole ? `${DOWNLOAD_CODE} ${link.hash}. ` : ''}${ending}`,
      lead,
      showCode: whole,
      name: link.name,
      hostIsCreator: creator === true,
      fingerprint: { short: shortFingerprint(link.hash), full: link.hash, shown: whole ? link.hash : shortFingerprint(link.hash) },
      ending,
      duration: Infinity,
      action: {
        label: words.yes,
        onClick: () => {
          // Only while this host's question is the open one.
          if (!asking || host !== asked) return
          const now = latest
          trusted = asked
          asking = false
          open = null
          latest = null
          if (now?.wanted()) add(now.magnet)
        }
      },
      cancel: { label: words.no, onClick: decline },
      onDismiss: decline
    })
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
     * @param {{ hostId: string, hostName?: string | null, creator?: boolean, wanted?: () => boolean }} from `hostId`: whose
     *   signature it carries; `hostName`: that member's name as the lobby shows it (words only: the id decides); `creator`:
     *   whether that host is the one who created the lobby (false: the question says they did not; handed to the question
     *   as `hostIsCreator` too); `wanted`: asked again at the moment of adding, whether the lobby still wants this one
     * @returns {'added' | 'asked' | 'declined' | 'refused'}
     */
    offer (text, { hostId, hostName = null, creator = undefined, wanted = () => true } = /** @type {any} */ ({})) {
      const link = linkedMagnet(text)
      if (closed || !link || typeof hostId !== 'string' || !hostId) return 'refused'
      hostIs(hostId)
      if (declined === host) {
        setTurnedDown({ magnet: link.magnet, name: link.name || '', hash: link.hash, wanted })
        return 'declined'
      }
      if (trusted === host) {
        if (wanted()) add(link.magnet)
        return 'added'
      }
      latest = { magnet: link.magnet, name: link.name || '', hash: link.hash, wanted }
      asking = true
      open = { hostName: hostName || null, creator }
      put()
      return 'asked'
    },
    /**
     * The host is shown under this name now. A question that is open for that host is put again with it (in place: the same
     * pop-up): a member that has just joined hears of the host's download a moment before the host's name, and the question
     * would otherwise stay nameless beside a member list that names the host.
     * @param {string | null} hostId @param {string | null} hostName @returns {boolean} whether the open question changed
     */
    hostNamed (hostId, hostName) {
      if (closed || !asking || !open || !latest || !hostId || hostId !== host || (hostName || null) === open.hostName) return false
      open.hostName = hostName || null
      put()
      return true
    },
    /** The latest pick of a host the viewer said no to, or null. */
    declinedPick () {
      return turnedDown ? { name: turnedDown.name, hash: turnedDown.hash } : null
    },
    /**
     * The viewer pressed "Download" on that pick: it is added, once, if the lobby still wants it. The no to the host stands.
     * @returns {boolean} whether it was added
     */
    downloadDeclined () {
      const pick = turnedDown
      if (closed || !pick) return false
      setTurnedDown(null)
      if (!pick.wanted()) return false
      add(pick.magnet)
      return true
    },
    /** The lobby was left: its open question goes away, and nothing more is added for it. */
    close () {
      takeDown()
      setTurnedDown(null)
      closed = true
      trusted = null
    }
  }
}
