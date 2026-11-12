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
import { shownNames } from '@/modules/lobbyNames.js'
import { toast } from 'svelte-sonner'
import { writable } from 'simple-store-svelte'
import Debug from 'debug'
const debug = Debug('ui:w2g')

// 2: the host is known by its key (lobbyHost.js). 3: a member's name, chat lines and "you are turned away" are lines signed by
// that member (lobbyHost.js `say`); the unsigned forms of version 2 count for nothing. A member of an earlier version cannot
// be in such a lobby.
const version = 3

/** Most connections one lobby client meets (each costs a key exchange): four trackers for each of the most members, twice over. */
const MOST_CONNECTIONS = 512

/** A member key made ahead of time, so a lobby the viewer creates has its code (which ends in that key's fingerprint) at once. */
let spareKey = null
const makeSpareKey = () => { makeMemberKey().then((key) => { spareKey = key }).catch(() => {}) }
makeSpareKey()

/**
 * The lobby's members as the screen lists them: the viewer's own row under its user id, and every other member under the id
 * its connection PROVED (the fingerprint of its key, lobbyHost.js), with the name that connection stated and one of its open
 * connections. Never keyed by a network id: any member can state another's.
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
  /** The viewer as the lobby shows them: their name, with a number when a member earlier in the lobby states the same (`#named`). */
  #selfShown = this.self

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
        // (A member on its way out signs its hand-over after it has left: that is no news for its own screen.)
        if (this.#destroyed) return
        this.hostId = host.id
        this.hostIsCreator = host.creator === true
        this.isHost = host.mine
        // The viewer's answer was for the host before: forgotten, and the new host's first pick asks again (lobbyAsks.js).
        this.#downloads.host(host.id)
        // The host's name is the bare one (`#named`): the rows are named again around the new host.
        const oldName = this.#hostName
        this.peers.update(peers => this.#named(peers))
        // Every member reads one line when the host changes (lobbyHostWords.js); the first host of a lobby is no change.
        const name = this.nameOfMember(host.id)
        const line = hostChangeLine({ why: host.why, mine: host.mine, newName: name, oldName })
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
        // The order of the host's list decides who keeps a name two members state (`#named`).
        this.peers.update(peers => this.#named(peers))
        this.dispatchEvent(new CustomEvent('members', { detail: ids }))
      },
      // A connection has proved its key: this member says its name to it (signed for that connection), and with the other
      // side's own signed hello the connection is a member (`#admit`).
      onProven: (peer) => {
        this.#host?.say(peer, 'init', { ...this.self, version })
        this.#admit(peer)
      },
      // A line a member said, signed by its key for this connection: nobody between the two can have made it.
      onSaid: (peer, id, what, words) => this.#said(peer, id, what, words)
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
    this.#tickInterval = setInterval(() => { this.#look() }, 1_000)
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
    if (id === this.memberId) return this.#selfShown?.name || null
    for (const { peer, user } of Object.values(this.peers.value)) if (peer && this.#host?.idOf(peer) === id) return user?.name || null
    return null
  }

  /**
   * Whether the viewer, as host, can hand the role to this member now: it is a member and it answers. A member that is gone
   * stays in the list until its connection closes; "Make host" is not offered for it (a 'reach' event says when this
   * changes for any member). @param {string | null} id the member's id (`memberIdOf`)
   */
  canMakeHost (id) {
    return this.isHost === true && !!id && id !== this.memberId && this.#host?.answering(id) === true
  }

  /** The listed members that answer right now, as one text: a change of it is told to the page ('reach'). */
  #answering = ''

  /** The viewer pressed "Download" on the pick of a host they said no to. @returns {boolean} whether it was added */
  downloadDeclined () {
    return this.#downloads.downloadDeclined()
  }

  /**
   * The id a listed member proved (the fingerprint of its key), or null. `peers` is keyed by that id for every member but the
   * viewer's own row, so for a member's row this is the row's key. @param {string} peerId the key of `peers`
   */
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
      user: this.#selfShown,
      type: 'outgoing',
      date: new Date()
    })])
    this.#sayToMembers('message', message)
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
    // Never on a connection that has closed: the network would send it on another connection under the same network id
    // (p2pt.js:242-250), and that one may be somebody else's.
    if (peer.connected === false) return
    this.#p2pt?.send(peer, JSON.stringify(event))?.catch?.(() => {})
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
   * Every connection this client has met, with the hello (name, version) that connection stated.
   *
   * A member is NOT known by the network id a connection states: that id is handed out by the tracker and any member can state
   * another's (security audit 2026-11-12: a connection that came first under the host's network id kept a newcomer from the
   * host, could rename the host, write in chat as the host and turn the viewer away). A member is the KEY a connection proved
   * (lobbyHost.js), and the proof counts for that connection alone.
   *
   * The peer network makes a connection object per tracker for the same member (p2pt.js:68-88): 'peerconnect' comes once per
   * network id, with the first; a message comes with the object of the connection that carried it; 'peerclose' comes when all
   * under an id are gone. So every connection is met by itself (`#meet`): on 'peerconnect', on its first message, and from the
   * network's own list once a second (`#look`), which is what lets two members reach each other when someone else holds both
   * their network ids. Each says hello and proves its key on its own line; one member with four connections is one member.
   * @type {Map<import('p2pt').Peer, { said: any, version: any, turnedAway?: boolean }>}
   */
  #met = new Map()

  /**
   * The name every row reads: unique within the lobby (lobbyNames.js; coordinator 2026-11-12). A member picks its own name, so
   * one could state the creator's or the host's. The creator's name (the key the invite link names) is the bare one for the
   * whole lobby, and the host's when no creator's row holds it: those two rows are compared first, in that order, also
   * when another member stood in the lobby under the name before. After them, the member that stands earlier on the host's signed list
   * keeps a name bare and a later one is shown with a number ("Smoke (2)"), in the list, in chat and in every question
   * (`nameOfMember`). Members the list does not hold yet stand after those it holds, the viewer last among them. When the
   * role passes between two members of one name, the number passes with it. A row keeps what its member stated (`said`); what is
   * shown is `user` (with `saidName` when the two differ, for the link to the member's profile).
   * @param {PeerList} peers the rows, named in place @returns {PeerList}
   */
  #named (peers) {
    const mine = this.memberId || ''
    const stated = new Map()
    for (const [id, row] of Object.entries(peers)) if (row.peer) stated.set(id, row.said?.name)
    const listed = this.memberOrder.filter((id) => id === mine || stated.has(id))
    const joined = [...listed, ...[...stated.keys()].filter((id) => !listed.includes(id)), ...(listed.includes(mine) ? [] : [mine])]
    const first = [creatorOf(this.code), this.hostId].filter((id, index, both) => id && joined.includes(id) && both.indexOf(id) === index)
    const order = [...first, ...joined.filter((id) => !first.includes(id))]
    const shown = shownNames(order.map((id) => ({ id, name: id === mine ? this.self?.name : stated.get(id) })))
    const as = (said, name) => name && name !== said.name ? { ...said, name, saidName: said.name } : said
    for (const [id, row] of Object.entries(peers)) if (row.peer) row.user = as(row.said, shown.get(id))
    this.#selfShown = as(this.self, shown.get(mine))
    if (peers[this.self.id] && !peers[this.self.id].peer) peers[this.self.id] = { user: this.#selfShown }
    // The host's name for the line when the host changes: a member learns who the host is before the host's row is here.
    if (shown.get(this.hostId)) this.#hostName = shown.get(this.hostId)
    // And for a trust question that is open: it was put when the host's download arrived, which can be before its name.
    if (this.hostId) this.#downloads.hostNamed(this.hostId, shown.get(this.hostId) || null)
    return peers
  }

  /** A connection heard of for the first time: this member's hello and key go to it. @param {import('p2pt').Peer} peer */
  #meet (peer) {
    if (this.#met.has(peer) || this.#destroyed || this.#met.size >= MOST_CONNECTIONS) return
    this.#met.set(peer, { said: null, version: null })
    // This member's key, with a number for the other side to sign (lobbyHost.js): per connection. Its name follows once the
    // connection has proved its key, as a signed line (`onProven`).
    this.#host?.connected(peer)
  }

  /**
   * A connection that has both proved its key and said its hello is a member: listed under the id it proved, with the name
   * that connection stated. Called when either of the two arrives. A member of another version is turned away by the host,
   * on the connection that proved the host's key to it (so it can believe it).
   * @param {import('p2pt').Peer} peer
   */
  #admit (peer) {
    const id = this.#host?.idOf(peer)
    const met = this.#met.get(peer)
    if (!id || !met?.said) return
    if (met.version !== version) {
      if (this.isHost && !met.turnedAway) {
        met.turnedAway = true
        this.#host?.say(peer, 'reject', { reason: met.version > version ? 'outdated_host' : 'outdated_peer', peerVersion: met.version, hostVersion: version })
      }
      return
    }
    this.peers.update(peers => {
      peers[id] = { peer, said: met.said, user: met.said }
      return this.#named(peers)
    })
    // Who the host is never comes from a hello: it is the key the lobby's signed chain leads to (lobbyHost.js).
    if (this.isHost) this.#sendInitialSessionState(peer)
  }

  /** A connection is gone. The member it proved to be stays listed while another of its connections is here. */
  #gone (peer) {
    if (!this.#met.has(peer)) return
    this.#met.delete(peer)
    const host = this.#host
    const id = host?.idOf(peer)
    // A host that left handed the role on first; one that vanished is followed by the next in line after a wait (lobbyHost.js).
    Promise.resolve(host?.disconnected(peer)).then(() => {
      if (!id || this.peers.value[id]?.peer !== peer) return
      const other = host.connectionsOf(id).find((connection) => this.#met.get(connection)?.said)
      this.peers.update(peers => {
        if (other) peers[id] = { peer: other, said: this.#met.get(other).said, user: this.#met.get(other).said }
        else delete peers[id]
        return this.#named(peers)
      })
    }).catch(() => {})
  }

  /**
   * Once a second: the network's own list of connections (p2pt keeps `peers[network id][channel]`) is read, so a connection
   * it never announced is met, and one that closed while others under its id stayed is let go. Then the host rules' clock.
   */
  #look () {
    const listed = this.#p2pt?.peers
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
    debug(`#onPeerconnect: ${peer.id}`)
    this.#meet(peer)
  }

  /**
   * @param {import('p2pt').Peer} peer
   * @param {Event} data
   */
  #onMsg (peer, data) {
    debug(`#onMsg: ${peer.id} ${JSON.stringify(data)}`)
    data = typeof data === 'string' ? JSON.parse(data) : data
    // The connection that carried it, and no other: a network id says nothing about who is on it.
    this.#meet(peer)

    switch (data.type) {
      case EventTypes.HostEvent: {
        this.#host?.receive(peer, data.payload)
        break
      }
      case EventTypes.SessionInitEvent:
      case EventTypes.SessionRejectEvent:
      case EventTypes.MessageEvent: {
        // A name, "you are turned away" and a chat line count only as lines signed by the member that says them (`#said`):
        // whoever carries a connection, or states a network id, could write these plain forms.
        break
      }
      case EventTypes.MagnetLinkEvent: {
        // A download named in a plain message is nobody's: only the host's signed pick counts (lobbyHost.js `onPick`).
        break
      }
      case EventTypes.MediaIndexEvent: {
        // Where the lobby is in the show, and play, pause and position below: from a connection that proved a key (any member
        // may; a connection that proved nothing is not a member).
        if (data.payload == null || !this.#host?.idOf(peer)) break
        if (this.index !== data.payload) {
          this.index = data.payload
          this.dispatchEvent(new CustomEvent('index', { detail: data.payload }))
        }
        break
      }
      case EventTypes.PlayerStateEvent: {
        if (data.payload?.time == null || !this.#host?.idOf(peer)) break
        if (this._playerStateChanged(data.payload)) this.dispatchEvent(new CustomEvent('player', { detail: data.payload }))
        break
      }
      default:
        debug('Invalid message type', data)
    }
  }

  /**
   * A line a member said: signed by its key for this connection and numbered (lobbyHost.js `say`), so it is that member's own
   * word however the connection is carried. Its hello (name and version), a chat line, or "you are turned away".
   * @param {import('p2pt').Peer} peer @param {string} id the member the connection proved to be @param {string} what @param {any} words
   */
  async #said (peer, id, what, words) {
    if (this.#destroyed) return
    if (what === 'init') {
      const { version: peerVersion, isHost: _said, saidName: _shown, ...user } = (words && typeof words === 'object') ? words : {}
      const met = this.#met.get(peer)
      if (!met) return
      // A member keeps the name its key said first in this lobby (a later hello cannot make it wear another member's name).
      met.said = this.peers.value[id]?.said || user
      met.version = peerVersion
      this.#admit(peer)
    } else if (what === 'message') {
      // Shown under the row of the member that said it.
      const row = this.peers.value[id]
      if (!row || typeof words !== 'string') return
      this.messages.update(messages => [...messages, ({ message: words, user: row.user, type: 'incoming', date: new Date() })])
    } else if (what === 'reject') {
      // "You are turned away" counts only from the host: the member whose key the lobby's signed chain leads to.
      const host = this.#host
      if (!host || id !== await host.hostId() || this.#destroyed) return
      const payload = (words && typeof words === 'object') ? words : {}
      this.dispatchEvent(new CustomEvent('reject', {
        detail: { peerId: id, peerVersion: payload.peerVersion, hostVersion: payload.hostVersion, isNewer: payload.reason === 'outdated_host' }
      }))
      this.destroy()
    }
  }

  #onPeerclose (peer) {
    debug(`#onPeerclose: ${peer.id}`)
    // ('peerclose' comes when the last connection under a network id closed, with that connection's object.)
    for (const met of [...this.#met.keys()]) if (met === peer || met.id === peer.id) this.#gone(met)
  }

  /** @param {import('./events.js').default} event */
  #sendToPeers (event) {
    if (!this.#p2pt) return
    for (const open of this.#openConnections()) this.#sendEvent(open, event)
  }

  /** One open connection of every listed member: the row's own, or, once that one has closed, another that proved the same key. */
  #openConnections () {
    const open = []
    for (const [id, { peer }] of Object.entries(this.peers.value)) {
      if (!peer) continue
      const connection = peer.connected === false ? this.#host?.connectionsOf(id).find((other) => other.connected !== false) : peer
      if (connection) open.push(connection)
    }
    return open
  }

  /** A line this member says to every listed member, signed for each one's connection (lobbyHost.js `say`). */
  #sayToMembers (what, words) {
    if (!this.#p2pt) return
    for (const open of this.#openConnections()) this.#host?.say(open, what, words)
  }

  /** Resolves once this member's last word (a host's signed hand-over on leaving) has been handed to its connections. */
  #left = Promise.resolve()

  /** Leave the lobby, as `destroy`, and wait for that last word to be on its way. */
  leave () {
    this.destroy()
    return this.#left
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
    if (p2pt && host) this.#left = host.leaving().catch(() => {}).finally(() => { setTimeout(() => p2pt.destroy(), 250) })
    else p2pt?.destroy()
    this.#downloads.close()
    this.removeAllListeners()
    this.magnet = null
    this.hostId = null
    this.hostIsCreator = false
    this.isHost = false
    this.peers.value = {}
    this.#met.clear()
    // (The peer network itself is let go above, after the hand-over; until then it only sends.)
    if (!host) this.#p2pt = null
    else setTimeout(() => { this.#p2pt = null }, 250)
  }
}
