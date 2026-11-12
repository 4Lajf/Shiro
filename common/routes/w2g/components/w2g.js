import P2PT from 'p2pt'

import Event, { EventTypes } from '@/routes/w2g/components/events.js'
import Helper from '@/modules/providers/helper.js'
import { add } from '@/modules/torrent.js'
import { generateRandomHexCode } from '@/modules/util.js'
import { makeLobbyDownloads } from '@/modules/lobbyAsks.js'
import { makeMemberKey, makeLobbyHost, lobbyCodeFor, creatorOf } from '@/modules/lobbyHost.js'
import { linkedMagnet } from '@/modules/linkDownload.js'
import { showLinkQuestion } from '@/modules/linkQuestion.js'
import { hostChangeLine, NOT_DOWNLOADED_LINE, NOT_DOWNLOADED_BUTTON } from '@/modules/lobbyHostWords.js'
import { toast } from 'svelte-sonner'
import { writable } from 'simple-store-svelte'
import Debug from 'debug'
const debug = Debug('ui:w2g')

// 2: the host is known by its key (lobbyHost.js). A member of an earlier version cannot be in such a lobby.
const version = 2

/** A member key made ahead of time, so a lobby the viewer creates has its code (which ends in that key's fingerprint) at once. */
let spareKey = null
const makeSpareKey = () => { makeMemberKey().then((key) => { spareKey = key }).catch(() => {}) }
makeSpareKey()

/**
 * @typedef {Record<string, {user: import('@/modules/providers/anilist/al.d.ts').Viewer | {id: string }, peer?: import('p2pt').Peer<any>}>} PeerList
 */

export class W2GClient extends EventTarget {

  #listeners = []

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

  static #announce = [
    atob('d3NzOi8vdHJhY2tlci53ZWJ0b3JyZW50LmRldg=='),
    atob('d3NzOi8vdHJhY2tlci5vcGVud2VidG9ycmVudC5jb20='),
    atob('d3NzOi8vdHJhY2tlci5idG9ycmVudC54eXov'),
    atob('d3NzOi8vdHJhY2tlci5maWxlcy5mbTo3MDczL2Fubm91bmNl')
  ]

  player = {
    paused: true,
    time: 0
  }

  index = 0
  /** @type {{magnet: string, hash: string} | null} */
  magnet = null
  isHost = false
  /** The host's id: the fingerprint of the key it proved (lobbyHost.js), or null while this member knows of none. */
  hostId = null
  /** Whether that host is the one who created the lobby (the key its invite link names); false while no host is known. */
  hostIsCreator = false
  /** This member's own id in the lobby (the fingerprint of its key). */
  memberId = null
  /** The members on the host's list, as ids, in the order they joined: the next host is the first of them that is still here. */
  memberOrder = []
  /** Resolves once the lobby has its code and is looking for its members (at once, but for a lobby created in the app's first moment). */
  ready = Promise.resolve()
  #p2pt
  #announceInterval
  #tickInterval
  /** @type {ReturnType<typeof makeLobbyHost> | null} who the host is, by key */
  #host = null
  // The viewer is asked once per host whether they trust it; after a yes that host's picks are added by themselves (lobbyAsks.js;
  // owner 2026-11-12). "That host" is the key a pick was signed with, never a name or an id a member states.
  #downloads = makeLobbyDownloads({
    add: (magnet) => add(magnet),
    show: showLinkQuestion,
    // A viewer who said no to the host is told what the lobby plays and can still take it (never desynced silently): a line
    // of the lobby page with "Download" (`declinedPick`), and while the viewer is elsewhere in the app a pop-up with the same.
    onDeclined: (pick) => {
      this.declinedPick.set(pick)
      if (pick && !this.inPage) toast.message(NOT_DOWNLOADED_LINE, { id: 'lobby-not-downloaded', description: pick.name || undefined, duration: 20_000, action: { label: NOT_DOWNLOADED_BUTTON, onClick: () => this.downloadDeclined() } })
      else toast.dismiss('lobby-not-downloaded')
    }
  })

  /**
   * Whether the lobby page is what the viewer is looking at (Lobby.svelte says so while it is drawn). What the lobby has to say
   * is then said in the page's own message column; a pop-up would lie over the member list at the moment the list changes
   * (seen 2026-11-12 with two copies of the app). Elsewhere in the app (the player, Home) it is a pop-up.
   */
  inPage = false
  /** @param {boolean} on */
  shownInPage (on) {
    this.inPage = on === true
    if (this.inPage) toast.dismiss('lobby-not-downloaded')
  }

  /** A line of the lobby itself (not a member's message): kept in the message column, and a pop-up while the viewer is elsewhere. @param {string} line */
  #notice (line) {
    this.messages.update(messages => [...messages, ({ message: line, user: { id: 'lobby-notice' }, type: 'notice', date: new Date() })])
    if (!this.inPage) toast.message(line, { duration: 10_000 })
  }

  /** The latest pick of a host the viewer said no to (`{ name, hash }`), or null: the lobby page's line and its "Download". */
  declinedPick = writable(null)
  /** The present host's name as the member list shows it, kept for the line when it leaves. */
  #hostName = null
  code
  /**
   * The message column: what members wrote, and the lobby's own lines (`type: 'notice'`: who the host is now).
   * @type {import('simple-store-svelte').Writable<{message: string, user: import('@/modules/providers/anilist/al.d.ts').Viewer | {id: string }, type: 'incoming' | 'outgoing' | 'notice', date: Date}[]>}
   */
  messages = writable([])

  self = Helper.getUser() || { id: generateRandomHexCode(16) }
  /** @type {import('simple-store-svelte').Writable<PeerList>} */
  peers = writable({ [this.self.id]: { user: this.self } })

  get inviteLink () {
    return this.code ? `shiru://w2g/${this.code}` : ''
  }

  /**
   * Should be called when media index changed locally
   * @param {number} index
   */
  localMediaIndexChanged (index) {
    this.index = index

    this.mediaIndexChanged(index)
  }

  /**
   * Should be called when player state changed locally
   * @param {import('@/routes/w2g/components/events.js').default} state
   */
  localPlayerStateChanged ({ payload }) {
    debug(`localPlayerStateChanged: ${JSON.stringify(payload)}`)
    this.player.paused = payload.paused
    this.player.time = payload.time

    this.playerStateChanged(this.player)
  }

  /**
   * @param {string} code lobby code
   */
  constructor (code) {
    super()
    // The creator of a lobby is its host (owner 2026-11-12); who joins learns the host from the lobby's signed chain.
    this.isHost = !code
    this.code = code ?? null
    const key = spareKey
    spareKey = null
    makeSpareKey()
    if (key) this.#begin(key, code)
    else this.ready = makeMemberKey().then((made) => this.#begin(made, code)).catch((error) => debug('lobby key failed: %o', error))
  }

  /** @param {Awaited<ReturnType<typeof makeMemberKey>>} key this member's key for this lobby @param {string | undefined} code */
  #begin (key, code) {
    if (this.#destroyed) return
    this.memberId = key.id
    this.code = code ?? lobbyCodeFor(generateRandomHexCode(16), key.id)
    debug(`W2GClient: ${this.code}, ${this.isHost}`)
    if (!creatorOf(this.code)) {
      // An invite from before hosts had keys: there is nobody in it this version could believe. Said the way a version
      // mismatch is said (the page's own message), a moment later so the page has its listener in place.
      setTimeout(() => {
        this.dispatchEvent(new CustomEvent('reject', { detail: { peerId: null, peerVersion: 1, hostVersion: version, isNewer: true } }))
        this.destroy()
      })
      return
    }
    this.#host = makeLobbyHost({
      code: this.code,
      key,
      send: (peer, message) => this.#sendEvent(peer, new Event('host', message)),
      onHost: (host) => {
        this.hostId = host.id
        this.hostIsCreator = host.creator === true
        this.isHost = host.mine
        // The viewer's answer was for the host before: forgotten, and the new host's first pick asks again (lobbyAsks.js).
        this.#downloads.host(host.id)
        // Every member reads one line when the host changes (lobbyHostWords.js); the first host of a lobby is no change.
        const name = this.nameOfMember(host.id)
        const line = hostChangeLine({ why: host.why, mine: host.mine, newName: name, oldName: this.#hostName })
        this.#hostName = name
        if (line) this.#notice(line)
        this.dispatchEvent(new CustomEvent('host', { detail: host }))
        // A member that has just become the host tells its newcomers where the lobby is in the episode.
        if (host.mine) for (const { peer } of Object.values(this.peers.value)) if (peer) this.#sendInitialSessionState(peer)
      },
      onPick: (pick) => {
        // Only a download the present host signed gets here. The viewer is asked whether they trust that host, once.
        const link = linkedMagnet(pick.magnet)
        if (!link || link.hash === this.magnet?.hash) return
        this.magnet = { magnet: pick.magnet, hash: link.hash }
        this.#downloads.offer(pick.magnet, { hostId: pick.hostId, hostName: this.nameOfMember(pick.hostId), creator: pick.hostId === creatorOf(this.code), wanted: () => this.magnet?.hash === link.hash })
      },
      onMembers: (ids) => {
        this.memberOrder = ids
        this.dispatchEvent(new CustomEvent('members', { detail: ids }))
      }
    })
    this.#host.start()

    this.#p2pt = new P2PT(W2GClient.#announce, this.code)

    this.#wireEvents()
    this.#p2pt.start().catch(err => debug('p2pt start failed: %o', err))

    // Re-announce to trackers periodically to discover peers that joined later
    this.#announceInterval = setInterval(() => {
      this.#p2pt?.requestMorePeers()
    }, 15_000)
    // A host that vanished without a word is followed by the next member in line after a wait (lobbyHost.js).
    this.#tickInterval = setInterval(() => { this.#host?.tick() }, 1_000)
    if (this.#queuedPick) this.magnetLink(this.#queuedPick)
  }

  #destroyed = false
  /** A download the creator named before its lobby had its key (the app's first moment): named once it has. */
  #queuedPick = null

  /**
   * The viewer, as host, names what the lobby watches. From a member that is not the host this does nothing: the role is not
   * taken by naming a download.
   */
  magnetLink (magnet) {
    debug(`magnetLink: ${this.magnet?.hash} ${magnet.hash}`)
    if (!this.#host) { this.#queuedPick = magnet; return }
    this.#queuedPick = null
    if (!this.isHost || typeof magnet?.magnet !== 'string') return
    this.magnet = magnet
    this.#host.pick(magnet.magnet)
  }

  /**
   * The viewer, as host, hands the role to a member (owner 2026-11-12: the host "can transfer it").
   * @param {string} id the member's id (`memberIdOf`) @returns {Promise<boolean>} false when the viewer is not the host or the member is not on its list
   */
  makeHost (id) {
    return this.#host ? this.#host.handOver(id) : Promise.resolve(false)
  }

  /**
   * A member's name as the member list shows it, by the id it proved; null when it has none here (not signed in, or gone).
   * Words only: who the host is, is decided by the id. @param {string | null} id
   */
  nameOfMember (id) {
    if (!id) return null
    if (id === this.memberId) return this.self?.name || null
    for (const { peer, user } of Object.values(this.peers.value)) if (peer && this.#host?.idOf(peer) === id) return user?.name || null
    return null
  }

  /** The viewer pressed "Download" on the pick of a host they said no to. @returns {boolean} whether it was added */
  downloadDeclined () {
    return this.#downloads.downloadDeclined()
  }

  /** The id a connected member proved (the fingerprint of its key), or null. @param {string} peerId the key of `peers` */
  memberIdOf (peerId) {
    const peer = this.peers.value[peerId]?.peer
    return peer && this.#host ? this.#host.idOf(peer) : null
  }

  /** @param {number} index */
  mediaIndexChanged (index) {
    debug(`mediaIndexChanged: ${this.index} ${index}`)
    if (this.index !== index) {
      this.index = index
      this.#sendToPeers(new Event('index', index))
    }
  }

  _playerStateChanged (state) {
    debug(`_playerStateChanged: ${this.player?.paused} ${state?.paused} ${this.player?.time} ${state?.time}`)
    if (!state) return false
    if (this.player.paused !== state.paused || this.player.time !== state.time) {
      this.player = state
      return true
    }
  }

  playerStateChanged (state) {
    debug(`playerStateChanged: ${JSON.stringify(state)}`)
    if (this._playerStateChanged(state)) this.#sendToPeers(new Event('player', state))
  }

  message (message) {
    debug(`message: ${message}`)
    this.messages.update(messages => [...messages, ({
      message,
      user: this.self,
      type: 'outgoing',
      date: new Date()
    })])
    this.#sendToPeers(new Event('message', message))
  }

  #wireEvents () {
    this.#p2pt.on('peerconnect', this.#onPeerconnect.bind(this))
    this.#p2pt.on('msg', this.#onMsg.bind(this))
    this.#p2pt.on('peerclose', this.#onPeerclose.bind(this))
    this.#p2pt.on('trackerwarning', (err) => {
      debug('tracker warning: %o', err)
    })
    this.#p2pt.on('trackerconnect', (tracker, stats) => {
      debug('tracker connected: %s (%d/%d)', tracker.announceUrl, stats.connected, stats.total)
    })
  }

  /**
   * @param {import('p2pt').Peer} peer
   * @param {import('./events.js').default} event
   */
  #sendEvent (peer, event) {
    debug(`#sendEvent: ${peer.id} ${JSON.stringify(event)}`)
    this.#p2pt?.send(peer, JSON.stringify(event))
  }

  /**
   * Should be called only on 'peerconnect'
   * @param {import('p2pt').Peer} peer
   */
  #sendInitialSessionState (peer) {
    // What the lobby watches reaches a newcomer as the host's signed pick (lobbyHost.js), not from here.
    this.#sendEvent(peer, new Event('index', this.index))
    this.#sendEvent(peer, new Event('player', this.player))
  }

  /**
   * The one connection object each member is known by, by the member's network id.
   *
   * The peer network makes a connection object per tracker for the same member ("Different trackers giving the same peer will
   * give the peer object with different channels", p2pt.js): 'peerconnect' comes once, with the first of them, and a message
   * comes with whichever channel carried it. The host rules remember what a connection proved by the object (lobbyHost.js), so a
   * key or a proof that arrived on another channel was from nobody: two real copies of the app joined a lobby, listed each
   * other, and never learned who the host is (seen 2026-11-12; the lobby asks four trackers). The engine test's network had one
   * object per member.
   * @type {Map<string, import('p2pt').Peer>}
   */
  #known = new Map()

  /** The object this member is known by: the first one heard of. @param {import('p2pt').Peer} peer */
  #knownPeer (peer) {
    const known = this.#known.get(peer.id)
    if (known) return known
    this.#known.set(peer.id, peer)
    // This member's key, with a number for the other side to sign (lobbyHost.js): once per member, not per channel.
    this.#host?.connected(peer)
    return peer
  }

  async #onPeerconnect (peer) {
    debug(`#onPeerconnect: ${peer.id}`)
    this.#sendEvent(peer, new Event('init', { ...this.self, version: version }))
    this.#knownPeer(peer)
  }

  /**
   * @param {import('p2pt').Peer} peer
   * @param {Event} data
   */
  #onMsg (peer, data) {
    debug(`#onMsg: ${peer.id} ${JSON.stringify(data)}`)
    data = typeof data === 'string' ? JSON.parse(data) : data
    // Whichever channel carried it, it is from the member that channel belongs to.
    peer = this.#knownPeer(peer)

    switch (data.type) {
      case EventTypes.SessionInitEvent: {
        const { version: peerVersion, isHost: _said, ...user } = data.payload
        if (peerVersion !== version) {
          if (this.isHost) {
            this.#p2pt.send(peer, JSON.stringify(new Event('reject', {
              reason: peerVersion > version ? 'outdated_host' : 'outdated_peer',
              peerVersion,
              hostVersion: version
            }))).then(() => peer.destroy())
          }
          break
        }
        this.peers.update(peers => {
          peers[peer.id] = { peer, user }
          return peers
        })
        // Who the host is never comes from a hello: it is the key the lobby's signed chain leads to (lobbyHost.js; security
        // audit 2026-11-12: any member's hello with "I am the host" made it the host).
        if (this.isHost) this.#sendInitialSessionState(peer)
        break
      }
      case EventTypes.HostEvent: {
        this.#host?.receive(peer, data.payload)
        break
      }
      case EventTypes.SessionRejectEvent: {
        this.dispatchEvent(new CustomEvent('reject', {
          detail: {
            peerId: peer.id,
            peerVersion: data.payload.peerVersion,
            hostVersion: data.payload.hostVersion,
            isNewer: data.payload.reason === 'outdated_host'
          }
        }))
        this.destroy()
        break
      }
      case EventTypes.MagnetLinkEvent: {
        // A download named in a plain message is nobody's: only the host's signed pick counts (lobbyHost.js `onPick`).
        break
      }
      case EventTypes.MediaIndexEvent: {
        if (data.payload == null) break
        if (this.index !== data.payload) {
          this.index = data.payload
          this.dispatchEvent(new CustomEvent('index', { detail: data.payload }))
        }
        break
      }
      case EventTypes.PlayerStateEvent: {
        if (data.payload?.time == null) break
        if (this._playerStateChanged(data.payload)) this.dispatchEvent(new CustomEvent('player', { detail: data.payload }))
        break
      }
      case EventTypes.MessageEvent:{
        const peerEntry = this.peers.value[peer.id]
        if (!peerEntry) break
        this.messages.update(messages => [...messages, ({ message: data.payload, user: peerEntry.user, type: 'incoming', date: new Date() })])
        break
      }
      default:
        debug('Invalid message type', data)
    }
  }

  #onPeerclose (peer) {
    debug(`#onPeerclose: ${peer.id}`)
    // A host that left handed the role on first; one that vanished is followed by the next in line after a wait (lobbyHost.js).
    // ('peerclose' comes when the member's last channel closed, with that channel's object.)
    this.#host?.disconnected(this.#known.get(peer.id) ?? peer)
    this.#known.delete(peer.id)
    this.peers.update(peers => {
      delete peers[peer.id]
      return peers
    })
  }

  /** @param {import('./events.js').default} event */
  #sendToPeers (event) {
    if (!this.#p2pt) return
    for (const { peer } of Object.values(this.peers.value)) {
      if (peer) this.#sendEvent(peer, event)
    }
  }

  destroy () {
    debug('destroy')
    if (this.#destroyed) return
    this.#destroyed = true
    clearInterval(this.#announceInterval)
    clearInterval(this.#tickInterval)
    // A host that leaves hands the role to the next member in line on its way out; the connections are closed a moment later,
    // once that word is on its way.
    const p2pt = this.#p2pt
    const host = this.#host
    this.#host = null
    if (p2pt && host) host.leaving().finally(() => setTimeout(() => p2pt.destroy(), 250))
    else p2pt?.destroy()
    this.#downloads.close()
    this.removeAllListeners()
    this.magnet = null
    this.hostId = null
    this.hostIsCreator = false
    this.isHost = false
    this.peers.value = {}
    // (The peer network itself is let go above, after the hand-over; until then it only sends.)
    if (!host) this.#p2pt = null
    else setTimeout(() => { this.#p2pt = null }, 250)
  }
}
