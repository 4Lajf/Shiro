/**
 * Who the host of a Watch Together lobby is, in a way no member can fake.
 *
 * Owner 2026-11-12 (R150, R155): "person that creates lobby is the host but can transfer it and the host gets trasfered to the
 * next person when host leaves lobby", and what a trusted host picks is downloaded without a question. A lobby is direct
 * connections between members who each pick their own id, so "the host" was whoever said so first, and a member who stated the
 * host's id could not be told from it (security audit 2026-11-12). With downloads added by themselves that is not good enough.
 *
 * How it holds:
 * - Every member makes a fresh signing key when it enters a lobby (ECDSA P-256, the browser's own crypto; never stored). A
 *   member's id IS the fingerprint of its public key, and on every connection each side proves it holds its key by signing
 *   the other's fresh random number. Saying "I am X", or copying X's id, fails that proof.
 * - The lobby's code ends in the creator's key fingerprint, so whoever joins by a link knows from the link whose key started
 *   the lobby. The creator is the host of the first term.
 * - What a host decides is signed by its key and numbered (lobby code, term, counter): the download it names (`pick`), the
 *   members in the order they joined as the host saw them arrive (`list`), and a hand-over ("the next term's host is X").
 *   Members pass these records on to each other, so they reach a member with no connection to the host, and an older number
 *   is ignored.
 * - A host hands the role on by signing a hand-over (by choice, or to the first member of its list when it leaves).
 * - A host that vanishes without one is followed by the next member of its last signed list: that member signs a take-over.
 *   Another member accepts it only when, for itself, the host has been out of reach for `HOST_GONE_MS` and nobody standing
 *   earlier on the list is reachable. Of two take-overs the one from the earlier place wins; a hand-over signed by the host
 *   beats any take-over (a host that is still there answers a take-over with a hand-over to itself).
 * - The chain from the creator to the present host (each hand-over or take-over) is handed to newcomers, who check every
 *   signature back to the fingerprint in their link.
 *
 * What it does not stop is written out in the design note (.local/code-reduction/design-2026-11-12-watch-together-host.md):
 * joining early to be next in line, and a false take-over believed by members who cannot reach the host at that moment
 * (they are asked again whether they trust the new host: lobbyAsks.js).
 *
 * Pure but for the crypto and the clock, which are handed in: `makeLobbyHost` knows nothing of the network; the lobby client
 * (routes/w2g/components/w2g.js) feeds it connections and messages and sends what it asks to send.
 */

/** How long a host must be out of a member's reach before that member accepts, or signs, a take-over. */
export const HOST_GONE_MS = 10_000
/** Most members on a host's list, and most hand-overs and take-overs in a lobby's chain. */
export const MOST_MEMBERS = 64
export const MOST_LINKS = 50
const TOPIC_LENGTH = 16
const ID_LENGTH = 32
const KEY = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGN = { name: 'ECDSA', hash: 'SHA-256' }

const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const fromBase64 = (text) => Uint8Array.from(atob(String(text)), (c) => c.charCodeAt(0))
const toHex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
const utf8 = (text) => new TextEncoder().encode(text)
const isKeyText = (text) => typeof text === 'string' && /^[A-Za-z0-9+/]{80,100}=*$/.test(text)

/** A member's id: the fingerprint of its public key. @param {string} publicKey @param {SubtleCrypto} [subtle] */
export async function memberId (publicKey, subtle = globalThis.crypto.subtle) {
  return toHex(await subtle.digest('SHA-256', fromBase64(publicKey))).slice(0, ID_LENGTH)
}

/**
 * A member's key for one lobby.
 * @param {SubtleCrypto} [subtle]
 * @returns {Promise<{ id: string, publicKey: string, sign: (text: string) => Promise<string> }>}
 */
export async function makeMemberKey (subtle = globalThis.crypto.subtle) {
  const pair = await subtle.generateKey(KEY, false, ['sign', 'verify'])
  const publicKey = toBase64(await subtle.exportKey('raw', pair.publicKey))
  return {
    id: await memberId(publicKey, subtle),
    publicKey,
    sign: async (text) => toBase64(await subtle.sign(SIGN, pair.privateKey, utf8(text)))
  }
}

/** Whether `signature` is `publicKey`'s over `text`. Anything malformed is simply not a signature. */
export async function signedBy (publicKey, text, signature, subtle = globalThis.crypto.subtle) {
  try {
    if (!isKeyText(publicKey) || typeof signature !== 'string') return false
    const key = await subtle.importKey('raw', fromBase64(publicKey), KEY, false, ['verify'])
    return await subtle.verify(SIGN, key, fromBase64(signature), utf8(text))
  } catch (_) {
    return false
  }
}

/** A lobby's code: where its members meet (random), then its creator's id. Letters and digits, as `lobbyCode` wants. */
export const lobbyCodeFor = (topic, creatorId) => `${topic}${creatorId}`
/** The creator's id a code carries, or '' when the code is not one of this kind (an invite from an older version). */
export function creatorOf (code) {
  const text = String(code || '').toLowerCase()
  return /^[0-9a-f]+$/.test(text) && text.length === TOPIC_LENGTH + ID_LENGTH ? text.slice(TOPIC_LENGTH) : ''
}

// —— What is signed ——
const proofText = (code, signerId, forId, nonce) => ['shiru-lobby', 'proof', code, signerId, forId, nonce].join('|')
const listText = (code, list) => ['shiru-lobby', 'list', code, list.term, list.seq, JSON.stringify(list.members)].join('|')
const pickText = (code, pick) => ['shiru-lobby', 'pick', code, pick.term, pick.seq, JSON.stringify(pick.magnet)].join('|')
const handoverText = (code, link) => ['shiru-lobby', 'handover', code, link.term, link.to].join('|')
const takeoverText = (code, link) => ['shiru-lobby', 'takeover', code, link.term, link.list?.seq, link.list?.sig, link.by].join('|')
const wholeNumber = (value) => Number.isInteger(value) && value >= 1 && value < 1e9

/**
 * The host of every term a chain establishes, when the chain is sound: the creator's key matches the code, and each link is
 * a hand-over signed by the host of its term, or a take-over signed by a member of a list that host signed. null otherwise.
 * @param {string} code @param {{ creator: string, links: any[] }} chain
 * @param {{ subtle?: SubtleCrypto, known?: Map<string, boolean> }} [o] `known`: signatures already checked (kept by the caller)
 * @returns {Promise<string[] | null>} hosts[0] is the first term's host (the creator's key)
 */
export async function chainHosts (code, chain, { subtle = globalThis.crypto.subtle, known = new Map() } = {}) {
  const check = async (key, text, signature) => {
    const name = `${key}|${text}|${signature}`
    if (!known.has(name)) known.set(name, await signedBy(key, text, signature, subtle))
    return known.get(name)
  }
  if (!chain || !isKeyText(chain.creator) || !Array.isArray(chain.links) || chain.links.length > MOST_LINKS) return null
  if (!creatorOf(code) || await memberId(chain.creator, subtle) !== creatorOf(code)) return null
  const hosts = [chain.creator]
  for (const [index, link] of chain.links.entries()) {
    const host = hosts[index]
    if (!link || link.term !== index + 1) return null
    if (link.kind === 'handover') {
      if (!isKeyText(link.to) || !await check(host, handoverText(code, link), link.sig)) return null
      hosts.push(link.to)
    } else if (link.kind === 'takeover') {
      const list = link.list
      if (!isKeyText(link.by) || !soundList(list) || list.term !== link.term || !list.members.includes(link.by)) return null
      if (!await check(host, listText(code, list), list.sig) || !await check(link.by, takeoverText(code, link), link.sig)) return null
      hosts.push(link.by)
    } else return null
  }
  return hosts
}

const soundList = (list) => !!list && list.kind === 'list' && wholeNumber(list.term) && wholeNumber(list.seq) && Array.isArray(list.members) &&
  list.members.length <= MOST_MEMBERS && list.members.every(isKeyText) && new Set(list.members).size === list.members.length
const soundPick = (pick) => !!pick && pick.kind === 'pick' && wholeNumber(pick.term) && wholeNumber(pick.seq) && typeof pick.magnet === 'string' && pick.magnet.length <= 4096

/**
 * Of two sound chains of one lobby, whether `theirs` is to be followed over `mine`. Where they first differ: a hand-over
 * beats a take-over; of two take-overs the one from the earlier place on the host's list (the newer of the two lists they
 * carry); of two hand-overs (a host that signed two) the one to the smaller key. With no difference, the longer one.
 */
export function chainWins (theirs, mine) {
  const count = Math.min(theirs.links.length, mine.links.length)
  for (let index = 0; index < count; index++) {
    const a = theirs.links[index]
    const b = mine.links[index]
    if (a.sig === b.sig && a.kind === b.kind) continue
    if (a.kind !== b.kind) return a.kind === 'handover'
    if (a.kind === 'handover') return a.to < b.to
    const list = a.list.seq >= b.list.seq ? a.list : b.list
    const place = (key) => { const at = list.members.indexOf(key); return at < 0 ? Infinity : at }
    return place(a.by) !== place(b.by) ? place(a.by) < place(b.by) : a.by < b.by
  }
  return theirs.links.length > mine.links.length
}

/**
 * One member's view of a lobby's host.
 * @param {{
 *   code: string,
 *   key: Awaited<ReturnType<typeof makeMemberKey>>,
 *   send: (peer: any, message: any) => void,
 *   onHost?: (host: { id: string, mine: boolean, term: number, why: 'start' | 'handover' | 'takeover' }) => void,
 *   onPick?: (pick: { magnet: string, hostId: string, term: number, seq: number }) => void,
 *   onMembers?: (ids: string[]) => void,
 *   now?: () => number,
 *   random?: () => string,
 *   subtle?: SubtleCrypto
 * }} o `send`: hand a message to one connection; `onHost`: the host is known or changed; `onPick`: the host named a
 *   download (never called for one the host did not sign); `onMembers`: the host's list changed (ids in join order)
 */
export function makeLobbyHost ({ code, key, send, onHost = () => {}, onPick = () => {}, onMembers = () => {}, now = Date.now, random = () => toHex(globalThis.crypto.getRandomValues(new Uint8Array(16))), subtle = globalThis.crypto.subtle }) {
  const known = new Map()
  /** @type {Map<any, { nonce: string, key?: string, id?: string, proven: boolean, told?: string }>} */
  const peers = new Map()
  /** Members whose take-over this member, as host and present, had to answer: they are not put on its lists again. */
  const barred = new Set()
  /** A sound chain that wins but cannot be followed yet (its take-over is too early for this member): looked at again on `tick`. */
  let waiting = null
  /** @type {{ creator: string, links: any[] } | null} the chain this member follows */
  let chain = creatorOf(code) === key.id ? { creator: key.publicKey, links: [] } : null
  /** @type {string[]} the host of each term of `chain` */
  let hosts = chain ? [key.publicKey] : []
  /** @type {any} the present host's latest list and pick */
  let list = null
  let pick = null
  let hostSeenAt = now()
  let closed = false
  /** One thing at a time: every step checks signatures, which waits. */
  let line = Promise.resolve()
  const queued = (step) => { line = line.then(step).catch(() => {}); return line }

  const term = () => hosts.length
  const hostKey = () => hosts.at(-1) || null
  const iAmHost = () => !!chain && hostKey() === key.publicKey
  const proven = () => [...peers].filter(([, peer]) => peer.proven)
  const reachable = (publicKey) => publicKey === key.publicKey || proven().some(([, peer]) => peer.key === publicKey)
  const state = () => ({ kind: 'state', chain, list, pick })
  /** Tell one connection what this member holds; never the same thing twice in a row (two members that disagree would otherwise answer each other for ever). */
  const tell = (peer) => {
    const entry = peers.get(peer)
    const text = JSON.stringify(state())
    if (!entry?.proven || !chain || entry.told === text) return
    entry.told = text
    send(peer, state())
  }
  const tellAll = () => { for (const [peer] of proven()) tell(peer) }
  const said = { host: '', members: '' }
  const announce = async (why) => {
    if (!hostKey()) return
    const id = await memberId(hostKey(), subtle)
    const name = `${id}|${term()}`
    if (said.host !== name) { said.host = name; onHost({ id, mine: iAmHost(), term: term(), why }) }
  }
  const announceMembers = async () => {
    const ids = list ? await Promise.all(list.members.map((member) => memberId(member, subtle))) : []
    if (said.members !== ids.join()) { said.members = ids.join(); onMembers(ids) }
  }

  /** As host: sign the list anew (the order kept, who left taken out, who is new at the end). */
  const signList = async (order = list?.members || []) => {
    const here = [key.publicKey, ...proven().map(([, peer]) => peer.key).filter((member) => !barred.has(member))]
    const members = [...new Set([...order.filter((member) => here.includes(member)), ...here])].slice(0, MOST_MEMBERS)
    const next = { kind: 'list', term: term(), seq: list && list.term === term() ? list.seq + 1 : 1, members }
    if (list && list.term === term() && JSON.stringify(list.members) === JSON.stringify(members)) return false
    list = { ...next, sig: await key.sign(listText(code, next)) }
    await announceMembers()
    return true
  }

  /** Follow `next` (already checked to be sound) in place of the chain held now. */
  const follow = async (next, nextHosts, why) => {
    const order = list?.members || next.links.at(-1)?.list?.members || []
    const changed = hosts.length !== nextHosts.length || hostKey() !== nextHosts.at(-1)
    chain = next
    hosts = nextHosts
    if (changed) { list = list && list.term === term() ? list : null; pick = pick && pick.term === term() ? pick : null }
    hostSeenAt = now()
    if (iAmHost()) await signList(order)
    await announce(why)
  }

  /** A state another member sent: its chain, and the present host's list and pick. */
  const takeState = async (from, message) => {
    let moved = false
    const theirs = message?.chain
    if (theirs && (!chain || JSON.stringify(theirs) !== JSON.stringify(chain))) {
      const theirHosts = await chainHosts(code, theirs, { subtle, known })
      if (theirHosts) moved = await considerChain(theirs, theirHosts)
    }
    if (!chain) return
    const host = hostKey()
    const theirList = message?.list
    if (soundList(theirList) && theirList.term === term() && (!list || list.term !== term() || theirList.seq > list.seq) && !iAmHost() &&
      await signedBy(host, listText(code, theirList), theirList.sig, subtle)) {
      list = theirList
      moved = true
      await announceMembers()
    }
    const theirPick = message?.pick
    if (soundPick(theirPick) && theirPick.term === term() && (!pick || pick.term !== term() || theirPick.seq > pick.seq) && !iAmHost() &&
      await signedBy(host, pickText(code, theirPick), theirPick.sig, subtle)) {
      pick = theirPick
      moved = true
      onPick({ magnet: theirPick.magnet, hostId: await memberId(host, subtle), term: theirPick.term, seq: theirPick.seq })
    }
    // What was news here is news to the others: passed on, so it reaches members the host has no connection to.
    if (moved) tellAll()
    else if (from && chain && (JSON.stringify(theirs) !== JSON.stringify(chain))) tell(from)
  }

  /** Whether `theirs` goes on from the chain held here with a take-over of the present host's term. */
  const takesOverNow = (theirs) => !!chain && theirs.links.length > chain.links.length && theirs.links[chain.links.length].kind === 'takeover' &&
    chain.links.every((mine, index) => mine.sig === theirs.links[index].sig)

  /** A sound chain from another member: followed, kept for later, or answered. @returns {Promise<boolean>} whether anything changed here */
  const considerChain = async (theirs, theirHosts) => {
    if (iAmHost() && takesOverNow(theirs)) {
      // A take-over of this member's own term while it is here. It answers with a hand-over to itself, which every member puts
      // above a take-over, and leaves that member off its lists from now on (it cannot sign another).
      barred.add(theirs.links[chain.links.length].by)
      return handTo(key.publicKey)
    }
    if (chain && !chainWins(theirs, chain)) return false
    if (!mayFollow(theirs)) { waiting = { theirs, theirHosts }; return false }
    waiting = null
    await follow(theirs, theirHosts, theirs.links.at(-1)?.kind || 'start')
    return true
  }

  /**
   * Whether this member itself may follow a chain that ends its present host's term by a take-over: only once the host has
   * been out of its reach for a while, and nobody earlier on that host's list is in reach. Any other chain needs no such look.
   */
  const mayFollow = (theirs) => {
    if (!chain || !takesOverNow(theirs)) return true
    const link = theirs.links[chain.links.length]
    if (iAmHost()) return false
    if (reachable(hostKey()) || now() - hostSeenAt < HOST_GONE_MS) return false
    const order = (list && list.seq >= link.list.seq ? list : link.list).members
    const place = order.indexOf(link.by)
    return place >= 0 && !order.slice(0, place).some((member) => member !== hostKey() && member !== key.publicKey && reachable(member)) &&
      !(order.indexOf(key.publicKey) >= 0 && order.indexOf(key.publicKey) < place)
  }

  /** As host: sign the hand-over to a member's key and follow it. */
  const handTo = async (publicKey) => {
    if (!iAmHost() || chain.links.length >= MOST_LINKS) return false
    const link = { kind: 'handover', term: term(), to: publicKey }
    const next = { creator: chain.creator, links: [...chain.links, { ...link, sig: await key.sign(handoverText(code, link)) }] }
    await follow(next, [...hosts, publicKey], 'handover')
    tellAll()
    return true
  }

  return {
    get id () { return key.id },
    get isHost () { return iAmHost() },
    /** The host's key fingerprint, or null while none is known (a newcomer before anyone told it). */
    async hostId () { return hostKey() ? memberId(hostKey(), subtle) : null },
    get term () { return term() },
    /** The id a connection proved to be, or null. */
    idOf (peer) { return peers.get(peer)?.proven ? peers.get(peer).id : null },

    /** A connection opened: say hello with this member's key and a fresh number for the other side to sign. */
    connected (peer) {
      const nonce = random()
      peers.set(peer, { nonce, proven: false })
      send(peer, { kind: 'hello', key: key.publicKey, nonce })
    },

    /** A connection closed. As host the list is signed anew without that member. */
    disconnected (peer) {
      return queued(async () => {
        const was = peers.get(peer)
        peers.delete(peer)
        if (was?.proven && was.key === hostKey() && !reachable(hostKey())) hostSeenAt = now()
        if (was?.proven && iAmHost() && await signList()) tellAll()
      })
    },

    /** A message of this module's kind from a connection. Anything unsigned, unproven or malformed changes nothing. */
    receive (peer, message) {
      return queued(async () => {
        if (closed || !message || typeof message !== 'object') return
        const entry = peers.get(peer)
        if (!entry) return
        if (message.kind === 'hello') {
          // Never this member's own key: it would be made to sign the proof for itself and have it handed back.
          if (entry.key || !isKeyText(message.key) || message.key === key.publicKey || typeof message.nonce !== 'string' || message.nonce.length > 64) return
          entry.key = message.key
          entry.id = await memberId(message.key, subtle)
          send(peer, { kind: 'proof', sig: await key.sign(proofText(code, key.id, entry.id, message.nonce)) })
        } else if (message.kind === 'proof') {
          if (entry.proven || !entry.key) return
          if (!await signedBy(entry.key, proofText(code, entry.id, key.id, entry.nonce), message.sig, subtle)) return
          entry.proven = true
          if (entry.key === hostKey()) hostSeenAt = now()
          if (iAmHost()) await signList()
          tellAll()
        } else if (message.kind === 'state') {
          if (!entry.proven) return
          await takeState(peer, message)
        }
      })
    },

    /** As host: name the download the lobby watches. False for anyone else. */
    pick (magnet) {
      return queued(async () => {
        if (!iAmHost() || typeof magnet !== 'string') return false
        const next = { kind: 'pick', term: term(), seq: pick && pick.term === term() ? pick.seq + 1 : 1, magnet }
        pick = { ...next, sig: await key.sign(pickText(code, next)) }
        tellAll()
        return true
      })
    },

    /** As host: hand the role to a member by its id. False when this member is not the host or the id is not on its list. */
    handOver (id) {
      return queued(async () => {
        if (!iAmHost() || !list) return false
        for (const member of list.members) if (member !== key.publicKey && await memberId(member, subtle) === id && reachable(member)) return handTo(member)
        return false
      })
    },

    /** Leaving the lobby: a host hands the role to the first member of its list that is in reach. */
    leaving () {
      return queued(async () => {
        if (closed) return
        const next = iAmHost() && list ? list.members.find((member) => member !== key.publicKey && reachable(member)) : null
        if (next) await handTo(next)
        closed = true
      })
    },

    /**
     * Called every second or so. A member whose host has been out of reach for long enough, and who is the first member of
     * the host's list it can reach (itself), takes over.
     */
    tick () {
      return queued(async () => {
        if (closed || !chain) return
        if (reachable(hostKey())) { hostSeenAt = now(); waiting = null; return }
        // A take-over that came too early for this member is looked at again now.
        if (waiting && chainWins(waiting.theirs, chain) && mayFollow(waiting.theirs)) {
          const { theirs, theirHosts } = waiting
          waiting = null
          await follow(theirs, theirHosts, 'takeover')
          tellAll()
          return
        }
        if (iAmHost() || !list || list.term !== term() || now() - hostSeenAt < HOST_GONE_MS || chain.links.length >= MOST_LINKS) return
        const place = list.members.indexOf(key.publicKey)
        if (place < 0 || list.members.slice(0, place).some((member) => member !== hostKey() && reachable(member))) return
        const link = { kind: 'takeover', term: term(), list, by: key.publicKey }
        const next = { creator: chain.creator, links: [...chain.links, { ...link, sig: await key.sign(takeoverText(code, link)) }] }
        await follow(next, [...hosts, key.publicKey], 'takeover')
        tellAll()
      })
    },

    /** The creator starts its lobby: it is the host, and its list is itself. */
    start () {
      return queued(async () => {
        if (!chain) return
        await signList()
        await announce('start')
      })
    },

    /** For tests: everything queued so far has been done. */
    settled: () => line
  }
}
