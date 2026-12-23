/**
 * Watch Together lobby invite confirmation and host-pick download routing:
 * - a `shiru://w2g/…` link opened outside the app asks before joining (`askLobbyJoin`);
 * - inside a lobby, valid magnet picks signed by the room's host (`lobbyHost.js`) are
 *   downloaded automatically with no trust prompt and tracked as ephemeral downloads
 *   (`common/modules/w2g/ephemeralDownloads.js`) so they delete themselves automatically
 *   after watching.
 *
 * Pure: the caller gives the question's display (`show`: the app's toast) and what joins or adds.
 */
import { linkedMagnet } from './linkDownload.js'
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
    type: 'warning',
    class: code.length <= 16 ? 'toast-pair' : 'toast-stacked',
    action: { label: 'Join', onClick: () => join(code) },
    cancel: { label: "Don't join", onClick: () => {} }
  })
  return 'asked'
}

/**
 * One lobby's host-picked downloads.
 *
 * Valid magnet links signed by the lobby's current host (`lobbyHost.js`) are added automatically
 * without a trust prompt; the caller marks them ephemeral (`ephemeralDownloads.js`) so they clean
 * themselves up from disk automatically after the viewer finishes watching. A pick nobody signed
 * as the host never reaches here.
 *
 * @param {{ add: (magnet: string) => void, show?: any, details?: () => boolean,
 *   onDeclined?: (pick: { name: string, hash: string } | null) => void }} how
 */
export function makeLobbyDownloads ({ add, onDeclined = () => {} }) {
  let host = null
  let closed = false

  return {
    /**
     * The lobby's host is this one now.
     * @param {string | null} hostId the fingerprint of the host's key; null: no host at the moment
     */
    host (hostId) {
      if (!closed) host = hostId || null
    },
    /**
     * The lobby's host named a download. Valid signed host picks are added automatically.
     * @param {unknown} text the magnet link the host signed
     * @param {{ hostId: string, hostName?: string | null, creator?: boolean, wanted?: () => boolean }} from
     * @returns {'added' | 'refused'}
     */
    offer (text, { hostId, wanted = () => true } = /** @type {any} */ ({})) {
      const link = linkedMagnet(text)
      if (closed || !link || typeof hostId !== 'string' || !hostId) return 'refused'
      host = hostId
      if (wanted()) add(link.magnet)
      return 'added'
    },
    /** Retained for caller compatibility (no open trust prompt to rename). */
    hostNamed () {
      return false
    },
    /** Retained for caller compatibility (picks are no longer declined behind a trust prompt). */
    declinedPick () {
      return null
    },
    /** Retained for caller compatibility. */
    downloadDeclined () {
      return false
    },
    /** The lobby was left: nothing more is added for it. */
    close () {
      closed = true
      host = null
      onDeclined(null)
    }
  }
}
