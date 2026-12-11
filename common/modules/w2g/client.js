/**
 * Runtime-agnostic Watch Together lobby client (protocol v3).
 *
 * Connects primarily through the first-party WebSocket room relay (`wss://watch.anithing.moe`)
 * and automatically falls back to `p2pt` (serverless WebRTC DataChannels over WebSocket signaling
 * trackers) only if the relay is unreachable. Uses `lobbyHost.js` (cryptographically signed host
 * authority, hand-overs, take-overs, and signed member messages) with zero Electron, torrent-engine,
 * or toast-library imports — so Shiru desktop, Android, and TV clients all join
 * the exact same lobby room.
 */
import P2PT from 'p2pt'
import { writable } from 'simple-store-svelte'
import Event, { EventTypes } from '@/routes/w2g/components/events.js'
import { makeLobbyDownloads } from '@/modules/lobbyAsks.js'
import { makeMemberKey, makeLobbyHost, lobbyCodeFor, creatorOf } from '@/modules/lobbyHost.js'
import { linkedMagnet } from '@/modules/linkDownload.js'
import { hostChangeLine } from '@/modules/lobbyHostWords.js'
import { shownNames } from '@/modules/lobbyNames.js'
import { DEFAULT_W2G_TRACKERS, PRIMARY_W2G_RELAY_URL } from './trackers.js'
import { createWatchRelay } from './relayTransport.js'
import { isSameEpisodeFile } from '../syncplay/episodeMatch.js'

const FALLBACK_STUN_SERVERS = [
  { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }
]

// 2: the host is known by its key (lobbyHost.js). 3: a member's name, chat lines and "you are turned away" are lines signed by
// that member (lobbyHost.js `say`); the unsigned forms of version 2 count for nothing. A member of an earlier version cannot
// be in such a lobby.
export const W2G_PROTOCOL_VERSION = 3

/** Most connections one lobby client meets (each costs a key exchange): four trackers for each of the most members, twice over. */
const MOST_CONNECTIONS = 512

/** Sub-frame tolerance (25 ms < 1 frame at 24 fps) to avoid spamming peers on tiny decoder jitter. */
const PLAYER_TIME_EPSILON_SEC = 0.025
/** Upper bound on one-way transit latency compensation for playing timestamps. */
const MAX_TRANSIT_COMPENSATION_SEC = 2.0

const roundMs = (sec) => Math.round(sec * 1000) / 1000
const normalizeRate = (raw) => {
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0.25 && n <= 4 ? roundMs(n) : 1
}

const TRUSTED_PEER_AVATAR_HOSTS = new Set(['s4.anilist.co', 'anilist.co', 'cdn.myanimelist.net', 'api-cdn.myanimelist.net', 'myanimelist.net'])
// eslint-disable-next-line no-control-regex
const UNSAFE_NAME_CHARS_RX = /[\u0000-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g

function sanitizePeerAvatar (raw) {
  if (typeof raw !== 'string') return ''
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (/^\.\/[A-Za-z0-9._/-]+$/.test(trimmed)) return trimmed
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return ''
    const host = parsed.hostname.toLowerCase()
    if (TRUSTED_PEER_AVATAR_HOSTS.has(host) || host.endsWith('.anilist.co') || host.endsWith('.myanimelist.net')) {
      return parsed.href
    }
  } catch {}
  return ''
}

function sanitizePeerName (raw) {
  if (typeof raw !== 'string') return ''
  const cleaned = raw.replace(UNSAFE_NAME_CHARS_RX, '').slice(0, 64)
  return cleaned.trim() ? cleaned : ''
}

function sanitizeDirectFile (raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = typeof raw.id === 'string' ? raw.id.trim() : ''
  if (!/^[a-zA-Z0-9._-]{8,64}$/.test(id)) return null
  const cleanName = String(raw.name || '').replace(UNSAFE_NAME_CHARS_RX, '').replace(/[\r\n/\\]+/g, ' ').trim().slice(0, 200)
  const size = Number(raw.size)
  if (!cleanName || !Number.isFinite(size) || size <= 0 || size > 128 * 1024 * 1024 * 1024) return null
  const rawType = typeof raw.type === 'string' ? raw.type.trim().slice(0, 128) : ''
  const type = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/i.test(rawType) ? rawType : 'application/octet-stream'
  return { id, name: cleanName, size: Math.floor(size), type }
}

function sanitizeMemberFile (raw) {
  if (!raw || typeof raw !== 'object') return null
  const cleanName = String(raw.name || '').replace(UNSAFE_NAME_CHARS_RX, '').replace(/[\r\n/\\]+/g, ' ').trim().slice(0, 200)
  if (!cleanName) return null
  const rawDur = Number(raw.duration)
  const duration = Number.isFinite(rawDur) && rawDur > 0 && rawDur < 86_400 ? Math.round(rawDur * 10) / 10 : 0
  const rawSize = Number(raw.size)
  const size = Number.isFinite(rawSize) && rawSize > 0 && rawSize <= 128 * 1024 * 1024 * 1024 ? Math.floor(rawSize) : 0
  const source = raw.source === 'local' || raw.source === 'torrent' || raw.source === 'direct' || raw.source === 'remote'
    ? raw.source
    : 'local'
  return { name: cleanName, duration, size, source }
}

function sanitizePeerUser (raw, fallbackId) {
  const src = raw && typeof raw === 'object' ? raw : {}
  const id = typeof src.id === 'string' || typeof src.id === 'number'
    ? String(src.id).replace(UNSAFE_NAME_CHARS_RX, '').trim().slice(0, 64) || String(fallbackId || '')
    : String(fallbackId || '')
  const name = sanitizePeerName(src.name)
  const avatarMed = sanitizePeerAvatar(src.avatar?.medium)
  const picture = sanitizePeerAvatar(src.picture)
  return {
    id,
    ...(name ? { name } : {}),
    ...(avatarMed ? { avatar: { medium: avatarMed } } : {}),
    ...(picture ? { picture } : {})
  }
}

/** Fallback random hex generator using standard WebCrypto (works in browser, Electron, and Node 20+). */
function defaultRandomHex (len) {
  const bytes = new Uint8Array(Math.ceil(len / 2))
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, len)
}

/** A member key made ahead of time, so a lobby the viewer creates has its code (which ends in that key's fingerprint) at once. */
let spareKey = null
const makeSpareKey = () => {
  if (typeof globalThis.crypto?.subtle?.generateKey !== 'function') return
  makeMemberKey().then((key) => { spareKey = key }).catch(() => {})
}
makeSpareKey()

/**
 * @typedef {Record<string, { user: { id: string, name?: string, avatar?: { medium?: string }, picture?: string, saidName?: string }, peer?: import('p2pt').Peer<any> }>} PeerList
 * @typedef {{
 *   getUser?: () => ({ id: string, name?: string, avatar?: { medium?: string }, picture?: string } | null),
 *   generateHex?: (len: number) => string,
 *   relayUrl?: string | null,
 *   relayOptions?: Record<string, any>,
 *   announce?: string[],
 *   inviteBaseUrl?: string,
 *   onAddMagnet?: ((magnet: string) => void) | null,
 *   showLinkQuestion?: any,
 *   notify?: (line: string, opts?: any) => void,
 *   dismissNotice?: (id: string) => void,
 *   onHostPick?: (pick: { magnet: string, name: string, hash: string, hostId: string, hostName: string | null }) => void,
 *   debug?: (...args: any[]) => void
 * }} W2GAdapters
 */

export class W2GCoreClient extends EventTarget {
  #listeners = []
  #adapters
  #announce

  addEventListener (type, listener, options) {
    this.#listeners.push({ type, listener, options })
    super.addEventListener(type, listener, options)
  }

  removeAllListeners () {
    for (const { type, listener, options } of this.#listeners) {
      super.removeEventListener(type, listener, options)
    }
    this.#listeners = []
  }

  player = {
    paused: true,
    time: 0,
    rate: 1,
    updatedAt: 0
  }

  index = 0
  /** @type {{ magnet: string, hash: string } | null} */
  magnet = null
  /** Latest signed pick from the host, for UI (e.g., web clients showing what a Shiru host started). */
  hostPick = writable(null)
  /** Active host-shared arbitrary local file (direct P2P WebRTC stream), or null. */
  directFile = writable(null)
  #directFile = null
  /** Lightweight per-member now-playing file info (`{ [peerKey]: { name, duration, size, source } }`). */
  peerFiles = writable({})
  #localFile = null
  /** When true, this guest keeps their own independent copy instead of auto-loading host media. */
  useOwnCopy = writable(false)
  isHost = false
  /** The host's id: the fingerprint of the key it proved (lobbyHost.js), or null while this member knows of none. */
  hostId = null
  /** Whether that host is the one who created the lobby (the key its invite link names); false while no host is known. */
  hostIsCreator = false
  /** This member's own id in the lobby (the fingerprint of its key). */
  memberId = null
  /** The members on the host's list, as ids, in the order they joined: the next host is the first of them that is still here. */
  memberOrder = []
  /** Resolves once the lobby has its code and is looking for its members. */
  ready = Promise.resolve()
  /** Active transport mode: `'server'` (`watch.anithing.moe`), `'p2p'` (fallback), or `'connecting'`. */
  transport = writable('connecting')
  transportMode = 'connecting'
  #transport = null
  #announceInterval
  #tickInterval
  /** @type {ReturnType<typeof makeLobbyHost> | null} */
  #host = null
  #downloads = null

  /** Whether the lobby page is what the viewer is looking at (Lobby UI says so while drawn). */
  inPage = false
  /** @param {boolean} on */
  shownInPage (on) {
    this.inPage = on === true
    if (this.inPage) this.#adapters.dismissNotice?.('lobby-not-downloaded')
  }

  /** @param {{ message: string, user: any, memberId?: string, type: 'incoming' | 'outgoing' | 'notice', date: Date }} entry */
  #appendMessage (entry) {
    this.messages.update(messages => {
      const next = [...messages, entry]
      return next.length > 500 ? next.slice(-500) : next
    })
  }

  /** @param {string} line */
  #notice (line) {
    this.#appendMessage({ message: line, user: { id: 'lobby-notice' }, memberId: 'lobby-notice', type: 'notice', date: new Date() })
    if (!this.inPage) this.#adapters.notify?.(line, { duration: 10_000 })
  }

  /** The latest pick of a host the viewer said no to (`{ name, hash }`), or null. */
  declinedPick = writable(null)
  /** The present host's name as the member list shows it, kept for the line when it leaves. */
  #hostName = null
  code
  /** @type {import('simple-store-svelte').Writable<{ message: string, user: any, type: 'incoming' | 'outgoing' | 'notice', date: Date }[]>} */
  messages = writable([])

  self
  /** @type {import('simple-store-svelte').Writable<PeerList>} */
  peers
  #selfShown

  get inviteLink () {
    const base = this.#adapters.inviteBaseUrl ?? 'shiru://w2g/'
    return this.code ? `${base}${this.code}` : ''
  }

  /** @param {number} index */
  localMediaIndexChanged (index) {
    this.index = index
    this.mediaIndexChanged(index)
  }

  /** @param {{ payload: { paused: boolean, time: number, rate?: number } }} state */
  localPlayerStateChanged ({ payload }) {
    this.#debug(`localPlayerStateChanged: ${JSON.stringify(payload)}`)
    this.playerStateChanged({ paused: !!payload.paused, time: Number(payload.time) || 0, rate: normalizeRate(payload.rate) })
  }

  /**
   * @param {string} [code] lobby code (omit to create a new lobby as host)
   * @param {W2GAdapters} [adapters]
   */
  constructor (code, adapters = {}) {
    super()
    this.#adapters = adapters || {}
    this.#announce = Array.isArray(adapters?.announce) && adapters.announce.length
      ? adapters.announce
      : DEFAULT_W2G_TRACKERS
    const genHex = typeof this.#adapters.generateHex === 'function' ? this.#adapters.generateHex : defaultRandomHex
    this.self = this.#adapters.getUser?.() || { id: genHex(16) }
    this.#selfShown = this.self
    this.peers = writable({ [this.self.id]: { user: this.self } })

    if (typeof this.#adapters.onAddMagnet === 'function') {
      this.#downloads = makeLobbyDownloads({
        add: (magnet) => this.#adapters.onAddMagnet(magnet),
        show: this.#adapters.showLinkQuestion,
        onDeclined: (pick) => {
          this.declinedPick.set(pick)
          this.#adapters.dismissNotice?.('lobby-not-downloaded')
        }
      })
    }

    // The creator of a lobby is its host; who joins learns the host from the lobby's signed chain.
    this.isHost = !code
    this.code = code ?? null
    const key = spareKey
    spareKey = null
    makeSpareKey()
    if (key) this.#begin(key, code)
    else this.ready = makeMemberKey().then((made) => this.#begin(made, code)).catch((error) => this.#debug('lobby key failed: %o', error))
  }

  #debug (...args) {
    this.#adapters.debug?.(...args)
  }

  /** @param {Awaited<ReturnType<typeof makeMemberKey>>} key @param {string | undefined} code */
  #begin (key, code) {
    if (this.#destroyed) return
    const genHex = typeof this.#adapters.generateHex === 'function' ? this.#adapters.generateHex : defaultRandomHex
    this.memberId = key.id
    this.code = code ?? lobbyCodeFor(genHex(16), key.id)
    this.#debug(`W2GCoreClient: ${this.code}, ${this.isHost}`)
    if (!creatorOf(this.code)) {
      setTimeout(() => {
        this.dispatchEvent(new CustomEvent('reject', { detail: { peerId: null, peerVersion: 1, hostVersion: W2G_PROTOCOL_VERSION, isNewer: true } }))
        this.destroy()
      })
      return
    }
    this.#host = makeLobbyHost({
      code: this.code,
      key,
      send: (peer, message) => this.#sendEvent(peer, new Event('host', message)),
      onHost: (host) => {
        if (this.#destroyed) return
        const prevHostId = this.hostId
        this.hostId = host.id
        this.hostIsCreator = host.creator === true
        this.isHost = host.mine
        if (prevHostId && prevHostId !== host.id && this.#directFile) {
          this.#directFile = null
          this.directFile.set(null)
          this.dispatchEvent(new CustomEvent('direct-file', { detail: null }))
        }
        this.#downloads?.host(host.id)
        const oldName = this.#hostName
        this.peers.update(peers => this.#named(peers))
        const name = this.nameOfMember(host.id)
        const line = hostChangeLine({ why: host.why, mine: host.mine, newName: name, oldName })
        this.#hostName = name
        if (line) this.#notice(line)
        this.dispatchEvent(new CustomEvent('host', { detail: host }))
        if (host.mine) for (const { peer } of Object.values(this.peers.value)) if (peer) this.#sendInitialSessionState(peer)
      },
      onPick: (pick) => {
        const link = linkedMagnet(pick.magnet)
        if (!link || link.hash === this.magnet?.hash) return
        if (this.#directFile) {
          this.#directFile = null
          this.directFile.set(null)
          this.dispatchEvent(new CustomEvent('direct-file', { detail: null }))
        }
        this.magnet = { magnet: pick.magnet, hash: link.hash }
        const hostName = this.nameOfMember(pick.hostId)
        const info = { magnet: link.magnet, name: link.name || '', hash: link.hash, hostId: pick.hostId, hostName }
        this.hostPick.set(info)
        this.#adapters.onHostPick?.(info)
        this.dispatchEvent(new CustomEvent('pick', { detail: info }))
        const matchesAlreadyOpenLocal = Boolean(
          !this.isHost &&
          this.#localFile?.name &&
          this.#localFile.source !== 'direct' &&
          info.name &&
          isSameEpisodeFile(this.#localFile.name, info.name)
        )
        if (matchesAlreadyOpenLocal && !this.useOwnCopy.value) {
          this.setUseOwnCopy(true)
        }
        if (!this.useOwnCopy.value) {
          this.#downloads?.offer(pick.magnet, {
            hostId: pick.hostId,
            hostName,
            creator: pick.hostId === creatorOf(this.code),
            wanted: () => this.magnet?.hash === link.hash && !this.useOwnCopy.value
          })
        }
      },
      onMembers: (ids) => {
        this.memberOrder = ids
        this.peers.update(peers => this.#named(peers))
        this.dispatchEvent(new CustomEvent('members', { detail: ids }))
      },
      onProven: (peer) => {
        this.#host?.say(peer, 'init', { ...this.self, version: W2G_PROTOCOL_VERSION })
        this.#admit(peer)
      },
      onSaid: (peer, id, what, words) => this.#said(peer, id, what, words)
    })
    this.#host.start()

    const relayUrl = this.#adapters.relayUrl === undefined ? PRIMARY_W2G_RELAY_URL : this.#adapters.relayUrl
    const relay = relayUrl
      ? createWatchRelay(relayUrl, this.code, { ...(this.#adapters.relayOptions || {}), debug: (...args) => this.#debug(...args) })
      : null
    if (relay) {
      this.#useRelay(relay)
    } else {
      this.#startP2PFallback('disabled')
    }

    // A host that vanished without a word is followed by the next member in line after a wait (lobbyHost.js).
    this.#tickInterval = setInterval(() => { this.#look() }, 1_000)
    if (this.#queuedPick) this.magnetLink(this.#queuedPick)
  }

  #setTransport (mode, reason) {
    if (this.transportMode === mode) return
    this.transportMode = mode
    this.transport.set(mode)
    this.dispatchEvent(new CustomEvent('transport', { detail: { mode, reason } }))
  }

  #useRelay (relay) {
    this.#transport = relay
    this.#setTransport('connecting', 'relay')
    this.#wireTransportEvents(relay)
    relay.on('connected', () => {
      if (this.#destroyed || this.#transport !== relay) return
      this.#setTransport('server', 'connected')
    })
    relay.on('fallback', ({ reason } = {}) => {
      if (this.#destroyed || this.#transport !== relay) return
      this.#debug('watch relay unavailable (%s); falling back to p2p', reason)
      this.#startP2PFallback(reason || 'relay_unavailable')
    })
    relay.start().catch(err => this.#debug('watch relay start failed: %o', err))
  }

  #startP2PFallback (reason) {
    if (this.#destroyed) return
    if (this.#announceInterval) {
      clearInterval(this.#announceInterval)
      this.#announceInterval = null
    }
    const p2pt = new P2PT(this.#announce, this.code)
    this.#transport = p2pt
    this.#setTransport('p2p', reason)
    this.#wireTransportEvents(p2pt)
    p2pt.on('trackerwarning', (err) => {
      this.#debug('tracker warning: %o', err)
    })
    p2pt.on('trackerconnect', (tracker, stats) => {
      this.#debug('tracker connected: %s (%d/%d)', tracker.announceUrl, stats.connected, stats.total)
    })
    p2pt.start().catch(err => this.#debug('p2pt start failed: %o', err))

    // Re-announce to trackers periodically to discover peers that joined later (P2P fallback only).
    this.#announceInterval = setInterval(() => {
      if (this.#transport === p2pt) p2pt.requestMorePeers()
    }, 15_000)
  }

  #destroyed = false
  #queuedPick = null

  /** The viewer, as host, names what the lobby watches. */
  magnetLink (magnet) {
    this.#debug(`magnetLink: ${this.magnet?.hash} ${magnet?.hash}`)
    if (!this.#host) { this.#queuedPick = magnet; return }
    this.#queuedPick = null
    if (!this.isHost || typeof magnet?.magnet !== 'string') return
    if (this.#directFile) {
      this.#directFile = null
      this.directFile.set(null)
      this.#sayToMembers('direct-file', null)
      this.dispatchEvent(new CustomEvent('direct-file', { detail: null }))
    }
    this.magnet = magnet
    this.#host.pick(magnet.magnet)
  }

  /**
   * The viewer, as host, shares an arbitrary local video file directly with lobby members over WebRTC.
   * @param {{ id: string, name: string, size: number, type?: string }} fileInfo
   */
  shareDirectFile (fileInfo) {
    if (!this.isHost || this.#destroyed) return null
    const clean = sanitizeDirectFile(fileInfo)
    if (!clean) return null
    this.magnet = null
    this.hostPick.set(null)
    this.#directFile = clean
    const info = { ...clean, hostId: this.memberId, hostName: this.nameOfMember(this.memberId) }
    this.directFile.set(info)
    this.#sayToMembers('direct-file', clean)
    this.dispatchEvent(new CustomEvent('direct-file', { detail: info }))
    return info
  }

  /** Stop sharing the current host direct file (optionally notifying members). */
  clearDirectFile ({ notifyPeers = true } = {}) {
    if (!this.#directFile && !this.directFile.value) return
    this.#directFile = null
    this.directFile.set(null)
    if (notifyPeers && this.isHost && !this.#destroyed) {
      this.#sayToMembers('direct-file', null)
    }
    this.dispatchEvent(new CustomEvent('direct-file', { detail: null }))
  }

  /**
   * Announce what file this member currently has open (for Syncplay-style release/duration matching
   * across peers without requiring everyone to stream the same file). Pass `null` when unloaded.
   * @param {{ name: string, duration?: number, size?: number, source?: 'local' | 'torrent' | 'direct' | 'remote' } | null} fileInfo
   */
  setLocalFile (fileInfo) {
    if (this.#destroyed) return null
    const clean = sanitizeMemberFile(fileInfo)
    const prev = this.#localFile
    if (
      prev?.name === clean?.name &&
      prev?.duration === clean?.duration &&
      prev?.size === clean?.size &&
      prev?.source === clean?.source
    ) {
      return clean
    }
    this.#localFile = clean
    const selfKey = this.self?.id
    if (selfKey != null) {
      this.peerFiles.update((map) => {
        const next = { ...(map || {}) }
        if (clean) next[selfKey] = clean
        else delete next[selfKey]
        return next
      })
    }
    this.#sayToMembers('file', clean)
    return clean
  }

  /**
   * Toggle whether this guest keeps their own independent copy instead of auto-downloading/auto-streaming host media.
   * @param {boolean} enabled
   */
  setUseOwnCopy (enabled) {
    const next = enabled === true
    if (this.useOwnCopy.value === next) return
    this.useOwnCopy.set(next)
    this.dispatchEvent(new CustomEvent('own-copy', { detail: next }))
  }

  /**
   * Guest explicitly switches back to the host's latest torrent pick (if any) after using their own copy.
   * @returns {boolean}
   */
  acceptHostPick () {
    this.setUseOwnCopy(false)
    const pick = this.hostPick.value
    if (this.isHost || !pick?.magnet || !this.#downloads) return false
    const offered = this.#downloads.offer(pick.magnet, {
      hostId: pick.hostId,
      hostName: pick.hostName,
      creator: pick.hostId === creatorOf(this.code),
      wanted: () => this.magnet?.hash === pick.hash && !this.useOwnCopy.value
    })
    return offered === 'added'
  }

  /** Return the lobby's live extrapolated playback snapshot (for snapping newly opened local copies into sync). */
  getLivePlayerState () {
    return {
      paused: !!this.player.paused,
      time: this.#extrapolatedPlayerTime(this.player),
      rate: normalizeRate(this.player.rate),
      hasState: this.player.updatedAt > 0
    }
  }

  /**
   * Send a signed WebRTC signaling payload to one verified room member by memberId.
   * @param {string} targetMemberId
   * @param {Record<string, any>} signal
   */
  sendRtcSignal (targetMemberId, signal) {
    if (this.#destroyed || !this.#host || !targetMemberId || !signal || typeof signal !== 'object') return false
    const row = this.peers.value[targetMemberId]
    const peer = row?.peer
    const conn = peer && peer.connected !== false
      ? peer
      : this.#host.connectionsOf(targetMemberId).find((other) => other && other.connected !== false)
    if (!conn) return false
    this.#host.say(conn, 'rtc-signal', signal)
    return true
  }

  /** Request fresh ICE/STUN/TURN servers from the active watch relay (or public STUN fallback). */
  getIceServers () {
    if (typeof this.#transport?.requestIceServers === 'function') {
      return this.#transport.requestIceServers()
    }
    return Promise.resolve(FALLBACK_STUN_SERVERS.map((s) => ({ urls: [...s.urls] })))
  }

  /** The viewer, as host, hands the role to a member. @param {string} id */
  makeHost (id) {
    return this.#host ? this.#host.handOver(id) : Promise.resolve(false)
  }

  /** A member's name as the member list shows it, by the id it proved. @param {string | null} id */
  nameOfMember (id) {
    if (!id) return null
    if (id === this.memberId) return this.#selfShown?.name || null
    for (const { peer, user } of Object.values(this.peers.value)) if (peer && this.#host?.idOf(peer) === id) return user?.name || null
    return null
  }

  /** Whether the viewer, as host, can hand the role to this member now. @param {string | null} id */
  canMakeHost (id) {
    return this.isHost === true && !!id && id !== this.memberId && this.#host?.answering(id) === true
  }

  #answering = ''

  /** The viewer pressed "Download" on the pick of a host they said no to. @returns {boolean} */
  downloadDeclined () {
    return this.#downloads ? this.#downloads.downloadDeclined() : false
  }

  /** @param {string} peerId */
  memberIdOf (peerId) {
    const peer = this.peers.value[peerId]?.peer
    return peer && this.#host ? this.#host.idOf(peer) : null
  }

  /** @param {number} index */
  mediaIndexChanged (index) {
    this.#debug(`mediaIndexChanged: ${this.index} ${index}`)
    if (this.index !== index) {
      this.index = index
      this.#sendToPeers(new Event('index', index))
    }
  }

  #nowMs () {
    return typeof this.#transport?.nowMs === 'function' ? this.#transport.nowMs() : Date.now()
  }

  #clockSynced () {
    return this.#transport?.clockSynced === true
  }

  #extrapolatedPlayerTime (state = this.player) {
    const base = Number(state?.time) || 0
    if (!state || state.paused || !state.updatedAt) return roundMs(Math.max(0, base))
    const elapsedSec = Math.max(0, (Date.now() - state.updatedAt) / 1000)
    return roundMs(Math.max(0, base + elapsedSec * normalizeRate(state.rate)))
  }

  #buildWirePlayerPayload (state, { heartbeat = false } = {}) {
    const payload = {
      paused: !!state.paused,
      time: roundMs(Math.max(0, Number(state.time) || 0)),
      rate: normalizeRate(state.rate),
      sentAt: this.#nowMs(),
      ...(this.#clockSynced() ? { syncedClock: true } : {}),
      ...(heartbeat ? { heartbeat: true } : {})
    }
    return payload
  }

  _playerStateChanged (state) {
    this.#debug(`_playerStateChanged: ${this.player?.paused} ${state?.paused} ${this.player?.time} ${state?.time}`)
    if (!state) return false
    const nextPaused = !!state.paused
    const nextTime = roundMs(Math.max(0, Number(state.time) || 0))
    const nextRate = normalizeRate(state.rate)
    const prevExpected = this.#extrapolatedPlayerTime(this.player)
    const prevRate = normalizeRate(this.player?.rate)
    if (this.player.paused !== nextPaused || Math.abs(prevExpected - nextTime) >= PLAYER_TIME_EPSILON_SEC || prevRate !== nextRate) {
      this.player = { paused: nextPaused, time: nextTime, rate: nextRate, updatedAt: Date.now() }
      return true
    }
    return false
  }

  playerStateChanged (state) {
    this.#debug(`playerStateChanged: ${JSON.stringify(state)}`)
    if (!state || typeof state !== 'object') return
    if (state.heartbeat === true) {
      if (!this.isHost) return
      const next = {
        paused: !!state.paused,
        time: roundMs(Math.max(0, Number(state.time) || 0)),
        rate: normalizeRate(state.rate),
        updatedAt: Date.now()
      }
      this.player = next
      this.#sendToPeers(new Event('player', this.#buildWirePlayerPayload(next, { heartbeat: true })))
      return
    }
    if (this._playerStateChanged(state)) {
      this.#sendToPeers(new Event('player', this.#buildWirePlayerPayload(this.player)))
    }
  }

  message (message) {
    this.#debug(`message: ${message}`)
    this.#appendMessage({
      message,
      user: this.#selfShown,
      memberId: 'self',
      type: 'outgoing',
      date: new Date()
    })
    this.#sayToMembers('message', message)
  }

  #wireTransportEvents (transport) {
    transport.on('peerconnect', (peer) => {
      if (this.#transport !== transport) return
      this.#onPeerconnect(peer)
    })
    transport.on('msg', (peer, data) => {
      if (this.#transport !== transport) return
      this.#onMsg(peer, data)
    })
    transport.on('peerclose', (peer) => {
      this.#onPeerclose(peer)
    })
  }

  #sendEvent (peer, event) {
    this.#debug(`#sendEvent: ${peer.id} ${JSON.stringify(event)}`)
    if (peer.connected === false) return
    this.#transport?.send(peer, JSON.stringify(event))?.catch?.(() => {})
  }

  #sendInitialSessionState (peer) {
    const liveState = {
      paused: !!this.player.paused,
      time: this.#extrapolatedPlayerTime(this.player),
      rate: normalizeRate(this.player.rate)
    }
    const wirePlayer = this.#buildWirePlayerPayload(liveState)
    this.#sendEvent(peer, new Event('index', this.index))
    this.#sendEvent(peer, new Event('player', wirePlayer))
    // Signed snapshot so a late joiner still gets the initial playhead even if the raw
    // unsigned frames arrived a millisecond before the peer finished verifying our init key.
    this.#host?.say(peer, 'state', {
      index: this.index,
      player: wirePlayer,
      ...(this.#directFile ? { directFile: this.#directFile } : {})
    })
  }

  #met = new Map()

  #named (peers) {
    const mine = this.memberId || ''
    const stated = new Map()
    for (const [id, row] of Object.entries(peers)) if (row.peer) stated.set(id, row.said?.name)
    const listed = this.memberOrder.filter((id) => id === mine || stated.has(id))
    const joined = [...listed, ...[...stated.keys()].filter((id) => !listed.includes(id)), ...(listed.includes(mine) ? [] : [mine])]
    const first = [creatorOf(this.code), this.hostId].filter((id, index, both) => id && joined.includes(id) && both.indexOf(id) === index)
    const order = [...first, ...joined.filter((id) => !first.includes(id))]
    const shown = shownNames(order.map((id) => ({ id, name: id === mine ? this.self?.name : stated.get(id) })))
    const as = (said, name) => {
      if (!name) {
        if (!said || !('name' in said)) return said
        const { name: _drop, ...rest } = said
        return rest
      }
      return name !== said?.name ? { ...said, name, saidName: said?.name } : said
    }
    for (const [id, row] of Object.entries(peers)) if (row.peer) row.user = as(row.said, shown.get(id))
    this.#selfShown = as(this.self, shown.get(mine))
    if (peers[this.self.id] && !peers[this.self.id].peer) peers[this.self.id] = { user: this.#selfShown }
    if (shown.get(this.hostId)) this.#hostName = shown.get(this.hostId)
    if (this.hostId) this.#downloads?.hostNamed(this.hostId, shown.get(this.hostId) || null)
    return peers
  }

  #meet (peer) {
    if (this.#met.has(peer) || this.#destroyed || this.#met.size >= MOST_CONNECTIONS) return
    this.#met.set(peer, { said: null, version: null })
    this.#host?.connected(peer)
  }

  #admit (peer) {
    const id = this.#host?.idOf(peer)
    const met = this.#met.get(peer)
    if (!id || !met?.said) return
    if (met.version !== W2G_PROTOCOL_VERSION) {
      if (this.isHost && !met.turnedAway) {
        met.turnedAway = true
        this.#host?.say(peer, 'reject', { reason: met.version > W2G_PROTOCOL_VERSION ? 'outdated_host' : 'outdated_peer', peerVersion: met.version, hostVersion: W2G_PROTOCOL_VERSION })
      }
      return
    }
    this.peers.update(peers => {
      peers[id] = { peer, said: met.said, user: met.said }
      return this.#named(peers)
    })
    if (this.#localFile) this.#host?.say(peer, 'file', this.#localFile)
    if (this.isHost) this.#sendInitialSessionState(peer)
  }

  #gone (peer) {
    if (!this.#met.has(peer)) return
    this.#met.delete(peer)
    const host = this.#host
    const id = host?.idOf(peer)
    Promise.resolve(host?.disconnected(peer)).then(() => {
      if (!id || this.peers.value[id]?.peer !== peer) return
      const other = host.connectionsOf(id).find((connection) => this.#met.get(connection)?.said)
      this.peers.update(peers => {
        if (other) peers[id] = { peer: other, said: this.#met.get(other).said, user: this.#met.get(other).said }
        else delete peers[id]
        return this.#named(peers)
      })
      if (!other) {
        this.peerFiles.update((map) => {
          if (!map || !(id in map)) return map
          const next = { ...map }
          delete next[id]
          return next
        })
      }
    }).catch(() => {})
  }

  #look () {
    const listed = this.#transport?.peers
    if (listed && typeof listed === 'object') {
      const here = new Set()
      for (const channels of Object.values(listed)) for (const peer of Object.values(channels || {})) if (peer && typeof peer === 'object') { here.add(peer); this.#meet(peer) }
      for (const peer of [...this.#met.keys()]) if (!here.has(peer)) this.#gone(peer)
    }
    this.#host?.tick()
    const answering = Object.keys(this.peers.value).filter((id) => this.#host?.answering(id)).join()
    if (answering !== this.#answering) {
      this.#answering = answering
      this.dispatchEvent(new CustomEvent('reach', { detail: answering ? answering.split(',') : [] }))
    }
  }

  async #onPeerconnect (peer) {
    this.#debug(`#onPeerconnect: ${peer.id}`)
    this.#meet(peer)
  }

  #applyPeerMediaIndex (payload) {
    if (!Number.isInteger(payload) || payload < 0 || payload >= 10_000) return
    if (this.index !== payload) {
      this.index = payload
      this.dispatchEvent(new CustomEvent('index', { detail: payload }))
    }
  }

  #applyPeerPlayerState (p) {
    if (!p || typeof p !== 'object') return
    const rawTime = Number(p.time)
    if (!Number.isFinite(rawTime) || rawTime < 0) return
    const paused = !!p.paused
    const rate = normalizeRate(p.rate)
    let transitSec = 0
    if (!paused) {
      const sentAt = Number(p.sentAt)
      if (p.syncedClock === true && this.#clockSynced() && Number.isFinite(sentAt) && sentAt > 0) {
        transitSec = Math.max(0, Math.min(MAX_TRANSIT_COMPENSATION_SEC, (this.#nowMs() - sentAt) / 1000))
      } else if (Number.isFinite(this.#transport?.rttMs) && this.#transport.rttMs > 0) {
        transitSec = Math.max(0, Math.min(MAX_TRANSIT_COMPENSATION_SEC, (this.#transport.rttMs / 2) / 1000))
      }
    }
    const compensatedTime = roundMs(rawTime + (paused ? 0 : transitSec * rate))
    const normalized = { paused, time: compensatedTime }
    if (p.heartbeat === true) {
      this.player = { paused, time: compensatedTime, rate, updatedAt: Date.now() }
      this.dispatchEvent(new CustomEvent('sync-heartbeat', { detail: { paused, time: compensatedTime, rate } }))
      return
    }
    if (this._playerStateChanged({ paused, time: compensatedTime, rate })) {
      this.dispatchEvent(new CustomEvent('player', { detail: normalized }))
    }
  }

  #onMsg (peer, data) {
    this.#debug(`#onMsg: ${peer.id} ${JSON.stringify(data)}`)
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data)
      } catch {
        return
      }
    }
    if (!data || typeof data !== 'object' || typeof data.type !== 'string') return
    this.#meet(peer)

    switch (data.type) {
      case EventTypes.HostEvent: {
        this.#host?.receive(peer, data.payload)
        break
      }
      case EventTypes.SessionInitEvent:
      case EventTypes.SessionRejectEvent:
      case EventTypes.MessageEvent:
      case EventTypes.MagnetLinkEvent: {
        break
      }
      case EventTypes.MediaIndexEvent: {
        const senderId = this.#host?.idOf(peer)
        if (!senderId || !this.peers.value[senderId]) break
        this.#applyPeerMediaIndex(data.payload)
        break
      }
      case EventTypes.PlayerStateEvent: {
        const senderId = this.#host?.idOf(peer)
        if (!senderId || !this.peers.value[senderId]) break
        this.#applyPeerPlayerState(data.payload)
        break
      }
      default:
        this.#debug('Invalid message type', data)
    }
  }

  async #said (peer, id, what, words) {
    if (this.#destroyed) return
    if (what === 'init') {
      const { version: peerVersion, isHost: _said, saidName: _shown, ...rawUser } = (words && typeof words === 'object') ? words : {}
      const met = this.#met.get(peer)
      if (!met) return
      met.said = this.peers.value[id]?.said || sanitizePeerUser(rawUser, id)
      met.version = peerVersion
      this.#admit(peer)
    } else if (what === 'state') {
      const host = this.#host
      if (!host || id !== await host.hostId() || this.#destroyed) return
      if (!words || typeof words !== 'object') return
      if (words.index != null) this.#applyPeerMediaIndex(words.index)
      if (words.player != null) this.#applyPeerPlayerState(words.player)
      if ('directFile' in words) this.#applyHostDirectFile(id, words.directFile)
    } else if (what === 'direct-file') {
      const host = this.#host
      if (!host || id !== await host.hostId() || this.#destroyed) return
      this.#applyHostDirectFile(id, words)
    } else if (what === 'rtc-signal') {
      if (!this.peers.value[id] || !words || typeof words !== 'object') return
      this.dispatchEvent(new CustomEvent('rtc-signal', { detail: { fromMemberId: id, signal: words } }))
    } else if (what === 'file') {
      if (!this.peers.value[id]) return
      const clean = sanitizeMemberFile(words)
      this.peerFiles.update((map) => {
        const next = { ...(map || {}) }
        if (clean) next[id] = clean
        else delete next[id]
        return next
      })
      this.dispatchEvent(new CustomEvent('peer-file', { detail: { memberId: id, file: clean } }))
    } else if (what === 'message') {
      const row = this.peers.value[id]
      if (!row || typeof words !== 'string') return
      this.#appendMessage({ message: words, user: row.user, memberId: id, type: 'incoming', date: new Date() })
    } else if (what === 'reject') {
      const host = this.#host
      if (!host || id !== await host.hostId() || this.#destroyed) return
      const payload = (words && typeof words === 'object') ? words : {}
      this.dispatchEvent(new CustomEvent('reject', {
        detail: { peerId: id, peerVersion: payload.peerVersion, hostVersion: payload.hostVersion, isNewer: payload.reason === 'outdated_host' }
      }))
      this.destroy()
    }
  }

  #applyHostDirectFile (hostId, raw) {
    if (raw == null) {
      if (!this.#directFile && !this.directFile.value) return
      this.#directFile = null
      this.directFile.set(null)
      this.dispatchEvent(new CustomEvent('direct-file', { detail: null }))
      return
    }
    const clean = sanitizeDirectFile(raw)
    if (!clean) return
    if (this.#directFile?.id === clean.id && this.directFile.value?.hostId === hostId) return
    this.magnet = null
    this.hostPick.set(null)
    this.#directFile = clean
    const info = { ...clean, hostId, hostName: this.nameOfMember(hostId) }
    this.directFile.set(info)
    this.dispatchEvent(new CustomEvent('direct-file', { detail: info }))
  }

  #onPeerclose (peer) {
    this.#debug(`#onPeerclose: ${peer.id}`)
    for (const met of [...this.#met.keys()]) if (met === peer || met.id === peer.id) this.#gone(met)
  }

  #sendToPeers (event) {
    if (!this.#transport) return
    for (const open of this.#openConnections()) this.#sendEvent(open, event)
  }

  #openConnections () {
    const open = []
    for (const [id, { peer }] of Object.entries(this.peers.value)) {
      if (!peer) continue
      const connection = peer.connected === false ? this.#host?.connectionsOf(id).find((other) => other.connected !== false) : peer
      if (connection) open.push(connection)
    }
    return open
  }

  #sayToMembers (what, words) {
    if (!this.#transport) return
    for (const open of this.#openConnections()) this.#host?.say(open, what, words)
  }

  #left = Promise.resolve()

  leave () {
    this.destroy()
    return this.#left
  }

  destroy () {
    this.#debug('destroy')
    if (this.#destroyed) return
    this.#destroyed = true
    clearInterval(this.#announceInterval)
    clearInterval(this.#tickInterval)
    const transport = this.#transport
    const host = this.#host
    this.#host = null
    if (transport && host) {
      this.#left = host.leaving().catch(() => {}).finally(() => {
        setTimeout(() => {
          transport.destroy()
          if (this.#transport === transport) this.#transport = null
        }, 250)
      })
    } else {
      transport?.destroy()
      this.#transport = null
    }
    const lastHash = this.magnet?.hash || null
    this.#downloads?.close()
    this.removeAllListeners()
    this.magnet = null
    this.hostPick.set(null)
    this.#directFile = null
    this.directFile.set(null)
    this.#localFile = null
    this.peerFiles.set({})
    this.useOwnCopy.set(false)
    this.hostId = null
    this.hostIsCreator = false
    this.isHost = false
    this.peers.value = {}
    this.#met.clear()
    try { this.#adapters.onLeave?.(lastHash) } catch {}
  }
}
