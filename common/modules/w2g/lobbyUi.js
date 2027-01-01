import { COMMON } from '@/modules/bridge.js'
import { sanitizePeerAvatarUrl } from '@/modules/util.js'

/** Event names emitted by the W2G lobby client whenever host/member reachability changes. */
export const LOBBY_HOST_EVENTS = Object.freeze(['host', 'members', 'reach'])

/**
 * Whether `peerId` is currently the lobby host.
 * @param {any} client
 * @param {string} peerId
 */
export function isLobbyHost (client, peerId) {
  if (!client) return false
  if (peerId === String(client.self?.id)) return client.isHost === true
  return !!client.hostId && client.memberIdOf(peerId) === client.hostId
}

/** Whether the lobby's host is still being found out (one that is over has none: `client.over`). */
export function noLobbyHostKnown (client) {
  return !!client && client.isHost !== true && !client.hostId && client.over?.value !== true
}

/** Whether we are host and can hand host privileges over to `peerId`. */
export function canMakeLobbyHost (client, peerId) {
  return !!client && client.isHost === true && peerId !== String(client.self?.id) && client.canMakeHost(client.memberIdOf(peerId))
}

/** Single-letter fallback avatar initial for a lobby peer. */
export function peerInitials (user) {
  const label = String(user?.name || 'A').trim()
  return label ? label.slice(0, 1).toUpperCase() : 'A'
}

/** Safe HTTPS avatar URL for a lobby peer (AniList or MAL), or `''`. */
export function peerAvatarUrl (user) {
  return sanitizePeerAvatarUrl(user?.avatar?.medium) || sanitizePeerAvatarUrl(user?.picture) || ''
}

/** Open a lobby peer's AniList or MAL profile in the user's browser. */
export function openPeerProfile (user) {
  if (!user?.name) return
  const isAl = Boolean(sanitizePeerAvatarUrl(user?.avatar?.medium))
  COMMON.openURI((isAl ? 'https://anilist.co/user/' : 'https://myanimelist.net/profile/') + encodeURIComponent(String(user.saidName ?? user.name)))
}
