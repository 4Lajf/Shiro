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
 *   earlier on the list is reachable, or each one that is has had its turn (`TURN_MS` each, in list order) and did not take
 *   over: a member that answers "are you there" and never takes over no longer holds up those behind it (open work 5.40).
 *   Of two take-overs the one from the earlier place wins; a hand-over signed by the host beats any take-over (a host that is
 *   still there answers a take-over with a hand-over to itself).
 * - The chain from the creator to the present host (each hand-over or take-over) is handed to newcomers, who check every
 *   signature back to the fingerprint in their link.
 * - A sound signature on a take-over says only that its signer stood on the host's list, and anyone who joined does. So a
 *   take-over is followed one at a time and only by a member that has itself watched that host be gone: a member that has
 *   just joined follows a chain up to its first take-over, names no host and takes nothing until it reaches that host or has
 *   waited `HOST_GONE_MS` itself (security audit 2026-11-12, second attack: a newcomer who heard a member before the host
 *   counted that member as the host at once).
 * - A member that reaches its host and is told a take-over of that host's term hands it to the host, and passes the host's
 *   answer on. When the host changes, the list and download held from the earlier one are dropped, whatever their numbers.
 * - The proof says who is at the far end of a connection, not who carries it: somebody between two members can hand each
 *   one's hello and proof to the other, and its connection then counts as theirs. So everything that counts is signed by the
 *   member itself: the host's records as above, and what a member says for the lobby client (its name, a chat line, "you are
 *   turned away": `say`), for the one connection and with a running number. The one in between is then only a wire.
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
/**
 * Each member in reach that stands earlier on the list has this long, in list order, after `HOST_GONE_MS` to take over; one
 * that has not by the end of its turn is passed over (it answers "are you there" and does nothing else).
 */
export const TURN_MS = 10_000
/**
 * The beat of "are you there": every this often a member sends each connection that proved its key a fresh number, and the
 * other side answers with a signed "still here" that carries it (a line like any other a member says: for that connection,
 * to that member, numbered). A member is IN REACH only while such answers arrive, counted from the moment the number was
 * SENT: an open connection alone says nothing, since whoever carries it can hold it open after the member is gone, and an
 * answer saved up or passed on late is worth no more than the moment its number was asked. This holds for the host and for
 * every member whose presence the take-over rule looks at. Measured in the test: 79 bytes asked and 204 answered as sent,
 * 30 of each a minute each way: 8.5 kB a minute sent and as much received for each connection (a lobby of 10: about 77 kB
 * a minute each way for a member, and 9 signatures made and 9 checked every beat; a lobby of 30: about 250 kB and 29).
 */
export const BEAT_MS = 2_000
/**
 * A member whose own clock jumped (the computer slept, the page got no turn) asks everyone at once and gives each connection
 * that was in reach before the jump this long to answer, once: a connection that has answered nothing since the last such
 * wait gets no second one. So a real sleep costs nobody the lobby, and a member whose turns keep coming late still counts a
 * gone host as gone after its first late turn plus this.
 */
export const GRACE_MS = 6_000
/**
 * The host is offered a member to hand the role to, and can hand it over, only while that member answers: its last answered
 * "are you there" was asked within this long (two beats and a little). A member that is gone stays on the list until its
 * connection closes, which can take much longer.
 */
export const OFFER_MS = 5_000
/**
 * A host that has heard nothing of a member for this long counts it as one that had lost it: its take-over was in good faith. Shorter
 * than `HOST_GONE_MS`, as the two sides count from different questions, each up to a beat old.
 */
export const LOST_MS = HOST_GONE_MS - 2 * BEAT_MS
const MOST_HEARD = 512
/** Most members on a host's list, and most hand-overs and take-overs in a lobby's chain. */
export const MOST_MEMBERS = 64
export const MOST_LINKS = 50
/**
 * A host that is still there answers a false take-over with a hand-over to itself, and each answer is a link. The last few
 * links are kept for hand-overs the host means: members who join only to sign take-overs cannot use the chain up and leave
 * the host unable to pass the role on. Past this many links a take-over is not answered any more (members who reach the host
 * do not follow it anyway; one who cannot is asked whether it trusts the new host).
 */
export const MOST_ANSWERED_LINKS = MOST_LINKS - 10
const TOPIC_LENGTH = 16
const ID_LENGTH = 32
const KEY = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGN = { name: 'ECDSA', hash: 'SHA-256' }

const toBase64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
const fromBase64 = (text) => Uint8Array.from(atob(String(text)), (c) => c.charCodeAt(0))
const toHex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
const utf8 = (text) => new TextEncoder().encode(text)
/**
 * A public key's one spelling: the 65 bytes of an uncompressed P-256 point in base64, exactly as `toBase64` writes them.
 * Base64 lets the same bytes be spelled in more than one way (its unused last bits), and a point has a short form too; either
 * would give one key two texts, so a key could pass a "this is not my own key" look or stand twice on a list.
 */
const isKeyText = (text) => {
  if (typeof text !== 'string' || !/^[A-Za-z0-9+/]{87}=$/.test(text)) return false
  try {
    const bytes = fromBase64(text)
    return bytes.length === 65 && bytes[0] === 4 && toBase64(bytes) === text
  } catch (_) {
    return false
  }
}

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
const proofText = (code, signerId, forId, nonce) => ['shiro-lobby', 'proof', code, signerId, forId, nonce].join('|')
// A line a member says on one connection: to the member that connection proved to be (`forId`), for the fresh number that
// member gave the connection, with a running number. Who it is said to is inside what is signed: a member picks the number it
// states, so two members' numbers can be made equal, and without the name a line the host said to one would read as said to
// the other (security audit 2026-11-12: a genuine "turned away" handed on to another viewer).
const saidText = (code, signerId, forId, nonce, seq, what, words) => ['shiro-lobby', 'said', code, signerId, forId, nonce, seq, what, JSON.stringify(words)].join('|')
// The fresh number of a hello, in the one form the app makes it (`random`): 32 hex letters. Nothing else is signed as one, so
// no number can carry a "|" into a text this member signs.
const isFreshNumber = (text) => typeof text === 'string' && text.length === 32 && [...text].every((letter) => '0123456789abcdef'.includes(letter))
/** Longest line a member may say (its words as JSON). */
export const MOST_SAID = 8192
const listText = (code, list) => ['shiro-lobby', 'list', code, list.term, list.seq, JSON.stringify(list.members)].join('|')
const pickText = (code, pick) => ['shiro-lobby', 'pick', code, pick.term, pick.seq, JSON.stringify(pick.magnet)].join('|')
// A hand-over the host signs on its way out says so (`left`), inside what is signed: nobody else can add or remove the word.
const handoverText = (code, link) => ['shiro-lobby', 'handover', code, link.term, link.to, ...(link.left === true ? ['left'] : [])].join('|')
/** Why the host changed, from the link that changed it: handed over by choice, handed over on leaving, or taken over. */
const whyOf = (link) => !link ? 'start' : link.kind === 'handover' ? (link.left === true ? 'left' : 'handover') : link.kind
const takeoverText = (code, link) => ['shiro-lobby', 'takeover', code, link.term, link.list?.seq, link.list?.sig, link.by].join('|')
const wholeNumber = (value) => Number.isInteger(value) && value >= 1 && value < 1e9

/**
 * The host of every term a chain establishes, when the chain is sound: the creator's key matches the code, and each link is
 * a hand-over signed by the host of its term, or a take-over signed by a member of a list that host signed. null otherwise.
 * @param {string} code @param {{ creator: string, links: any[] }} chain
 * @param {{ subtle?: SubtleCrypto, known?: Map<string, boolean> }} [o] `known`: signatures already checked (kept by the caller)
 * @returns {Promise<string[] | null>} hosts[0] is the first term's host (the creator's key)
 */
const MAX_KNOWN_SIGNATURES = 2_000
const MAX_SIGNATURE_LEN = 256
const MAX_PENDING_PER_PEER = 32
const MAX_PENDING_STATE_PER_PEER = 4

export async function chainHosts (code, chain, { subtle = globalThis.crypto.subtle, known = new Map() } = {}) {
  const check = async (key, text, signature) => {
    if (typeof signature !== 'string' || !signature || signature.length > MAX_SIGNATURE_LEN) return false
    const name = `${key}|${text}|${signature}`
    if (known.get(name) === true) return true
    const ok = await signedBy(key, text, signature, subtle)
    if (ok) {
      if (known.size >= MAX_KNOWN_SIGNATURES) {
        const oldest = known.keys().next().value
        if (oldest !== undefined) known.delete(oldest)
      }
      known.set(name, true)
    }
    return ok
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
 *   onHost?: (host: { id: string, mine: boolean, term: number, why: 'start' | 'handover' | 'left' | 'takeover', creator: boolean }) => void,
 *   onPick?: (pick: { magnet: string, hostId: string, term: number, seq: number }) => void,
 *   onMembers?: (ids: string[]) => void,
 *   onProven?: (peer: any, id: string) => void,
 *   onSaid?: (peer: any, id: string, what: string, words: any) => void,
 *   now?: () => number,
 *   random?: () => string,
 *   sleptMs?: number,
 *   subtle?: SubtleCrypto
 * }} o `send`: hand a message to one connection; `onHost`: the host is known or changed; `onPick`: the host named a
 *   download (never called for one the host did not sign); `onMembers`: the host's list changed (ids in join order)
 */
export function makeLobbyHost ({ code, key, send, onHost = () => {}, onPick = () => {}, onMembers = () => {}, onProven = () => {}, onSaid = () => {}, now = Date.now, random = () => toHex(globalThis.crypto.getRandomValues(new Uint8Array(16))), sleptMs = 5_000, subtle = globalThis.crypto.subtle }) {
  const known = new Map()
  /** @type {Map<any, { nonce: string, key?: string, id?: string, proven: boolean, told?: string }>} */
  const peers = new Map()
  /**
   * Members whose take-over this member, as host and present, had to answer: they are not put on its lists again. One that had really
   * lost this member (`true`; `wasLost`) is, once it holds the chain with that answer: it follows this host again.
   * @type {Map<string, boolean>}
   */
  const barred = new Map()
  /** By key: when a member was last heard for certain, and when it was last seen to have been out of reach. @type {Map<string, { at: number, lostAt: number }>} */
  const heard = new Map()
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
  /**
   * A member that has just joined and was told a chain holding a take-over follows only the part before it, and has not yet
   * seen that part's host itself: until it has (or the take-over is followed in its turn) it names no host, takes no list
   * and no download from anyone, and so asks the viewer nothing.
   */
  let provisional = false
  let closed = false
  /** One thing at a time: every step checks signatures, which waits. */
  let line = Promise.resolve()
  const queued = (step) => { line = line.then(step).catch(() => {}); return line }
  /** @type {Map<any, number>} */
  const pendingByPeer = new Map()
  const pendingStateByPeer = new Map()

  const term = () => hosts.length
  const hostKey = () => hosts.at(-1) || null
  const iAmHost = () => !!chain && hostKey() === key.publicKey
  const proven = () => [...peers].filter(([, peer]) => peer.proven)
  const reachable = (publicKey) => publicKey === key.publicKey || proven().some(([, peer]) => peer.key === publicKey)
  // In reach: a connection that proved the member's key is open AND it answered a number this member asked it within the
  // wait (`ask`; the time counted is when the number was sent). `hostSeenAt` is the host's last such sign of life (or the
  // moment this member began to follow it), never merely "the connection is open".
  const fresh = (publicKey) => publicKey === key.publicKey || proven().some(([, peer]) => peer.key === publicKey && now() - peer.freshAt < HOST_GONE_MS)
  const hostHere = () => iAmHost() || fresh(hostKey())
  /** Whether a member answers right now (`OFFER_MS`). */
  const answers = (publicKey) => proven().some(([, peer]) => peer.key === publicKey && now() - peer.freshAt < OFFER_MS)
  /** Before anything new is heard of a member: notes that nothing was for too long (its line, this computer's sleep). */
  const noteLost = (publicKey) => {
    const last = heard.get(publicKey)
    if (last && now() - last.at >= LOST_MS) last.lostAt = now()
  }
  /** A member was there at `at` (the moment it was asked). */
  const noteHeard = (publicKey, at) => {
    noteLost(publicKey)
    const last = heard.get(publicKey)
    heard.delete(publicKey)
    heard.set(publicKey, { at: Math.max(last?.at ?? -Infinity, at), lostAt: last?.lostAt ?? -Infinity })
    if (heard.size > MOST_HEARD) heard.delete(heard.keys().next().value)
  }
  /** Whether a member is, or until just now was, out of this member's reach. */
  const wasLost = (publicKey) => {
    noteLost(publicKey)
    return now() - (heard.get(publicKey)?.lostAt ?? -Infinity) < HOST_GONE_MS
  }
  let askedAt = -Infinity
  let tickedAt = now()
  /** Whether the host was given its one short wait after a jump of this member's clock and has not answered since. */
  let hostGraced = false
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
    if (!hostKey() || provisional) return
    const id = await memberId(hostKey(), subtle)
    const name = `${id}|${term()}`
    if (said.host === name) return
    // The first host this member names is no change for it, however the lobby came to have that host: a member that has
    // just joined was not there when an earlier host left or was replaced.
    const first = said.host === ''
    said.host = name
    onHost({ id, mine: iAmHost(), term: term(), why: first ? 'start' : why, creator: id === creatorOf(code) })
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
    const before = hostKey()
    chain = next
    hosts = nextHosts
    // Another host, or another term: what the earlier one listed and named is not this one's, whatever its numbers say. (A
    // false host's records, numbered as high as numbers go, would otherwise outrank everything the real host signs after.)
    if (before !== hostKey() || list?.term !== term()) list = null
    if (before !== hostKey() || pick?.term !== term()) pick = null
    hostSeenAt = now()
    hostGraced = false
    if (iAmHost()) await signList(order)
    await announce(why)
  }

  /** A state another member sent: its chain, and the present host's list and pick. */
  const takeState = async (from, message) => {
    let moved = false
    const theirs = message?.chain
    if (theirs && (!chain || JSON.stringify(theirs) !== JSON.stringify(chain))) {
      const theirHosts = await chainHosts(code, theirs, { subtle, known })
      if (theirHosts) moved = await considerChain(theirs, theirHosts, { list: message?.list, pick: message?.pick })
    }
    if (await takeRecords(message)) moved = true
    const sender = from && peers.get(from)?.key
    if (barred.get(sender) && chain && JSON.stringify(theirs) === JSON.stringify(chain)) {
      barred.delete(sender)
      if (iAmHost() && await signList()) moved = true
    }
    // What was news here is news to the others: passed on, so it reaches members the host has no connection to.
    if (moved) tellAll()
    else if (from && chain && (JSON.stringify(theirs) !== JSON.stringify(chain))) tell(from)
  }

  /** The present host's list and pick out of a state (or out of what was kept with a chain that had to wait). @returns {Promise<boolean>} whether either was news */
  const takeRecords = async (message) => {
    if (!chain || provisional) return false
    let moved = false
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
    return moved
  }

  /** A provisional member that reaches its chain's host has seen it: the host is named, and its records are taken from now on. */
  const hostSeen = async () => {
    if (!provisional || !reachable(hostKey())) return
    provisional = false
    await announce('start')
  }

  /** Whether `theirs` goes on from the chain held here with a take-over of the present host's term. */
  const takesOverNow = (theirs) => !!chain && theirs.links.length > chain.links.length && theirs.links[chain.links.length].kind === 'takeover' &&
    chain.links.every((mine, index) => mine.sig === theirs.links[index].sig)

  /** A sound chain from another member: followed (as far as this member may), kept for later, or answered. @returns {Promise<boolean>} whether anything changed here */
  const considerChain = async (theirs, theirHosts, records) => {
    if (iAmHost() && takesOverNow(theirs)) {
      // A take-over of this member's own term while it is here. It answers with a hand-over to itself, which every member puts
      // above a take-over, and leaves that member off its lists from now on (it cannot sign another), or, when it had really lost
      // this host, until it follows it again.
      const by = theirs.links[chain.links.length].by
      barred.set(by, barred.get(by) !== false && wasLost(by))
      if (chain.links.length >= MOST_ANSWERED_LINKS) return false
      return handTo(key.publicKey)
    }
    if (chain && !chainWins(theirs, chain)) return false
    return advance(theirs, theirHosts, records)
  }

  /** Follow as much of a winning chain as this member may now; the rest waits for `tick`. @returns {Promise<boolean>} whether the chain held here changed */
  const advance = async (theirs, theirHosts, records) => {
    const count = mayFollowTo(theirs)
    const whole = count === theirs.links.length
    waiting = whole ? null : { theirs, theirHosts, records }
    const part = whole ? theirs : { creator: theirs.creator, links: theirs.links.slice(0, count) }
    const moved = !chain || chainWins(part, chain)
    if (moved) {
      // The first chain of a member that has just joined, cut before a take-over: followed, but its host is not named yet.
      provisional = !chain && !whole && !reachable(theirHosts[count])
      await follow(part, theirHosts.slice(0, count + 1), whyOf(part.links.at(-1)))
    }
    if (!whole) passToHost(theirs)
    return moved
  }

  /** How many links two chains have in common from the start. */
  const shared = (a, b) => {
    let count = 0
    while (count < a.links.length && count < b.links.length && a.links[count].sig === b.links[count].sig && a.links[count].kind === b.links[count].kind) count++
    return count
  }

  /**
   * How many links of a sound chain this member may follow now.
   * A hand-over is the host's own word and is followed at once. A take-over is another member's word that the host is gone,
   * and any member on the host's list can sign one: it is followed only when it is of the very term this member is in (so it
   * has watched that host itself), and `mayTake` says so. So a member who has just joined, and has watched nobody yet,
   * follows a chain only up to its first take-over and looks at the rest again on `tick`; and a chain with a hand-over and
   * then a take-over is followed one host at a time. (A take-over that takes the place of one this member already follows,
   * of the same term, needs no second wait: `chainWins` chose between the two.)
   */
  const mayFollowTo = (theirs) => {
    const held = chain ? chain.links.length : -1
    const same = chain ? shared(theirs, chain) : 0
    let count = same
    for (let index = same; index < theirs.links.length; index++) {
      if (theirs.links[index].kind === 'takeover') {
        const replaces = index === same && index < held && chain.links[index].kind === 'takeover'
        const ofMyTerm = index === held && same === held
        if (!replaces && !(ofMyTerm && mayTake(theirs.links[index]))) break
      }
      count = index + 1
    }
    return count
  }

  /** Whether the turns of `ahead` members in reach earlier on the list are over: the host gone long enough for all of them. */
  const turnsOver = (ahead) => now() - hostSeenAt >= HOST_GONE_MS + TURN_MS * ahead

  /**
   * Whether this member itself may follow a take-over of the term it is in: only once the host has been out of its own reach
   * for a while, and nobody standing earlier on that host's list is in reach.
   */
  const mayTake = (link) => {
    if (iAmHost()) return false
    if (now() - hostSeenAt < HOST_GONE_MS) return false // the host's last signed sign of life is that recent
    const order = (list && list.term === link.term && list.seq >= link.list.seq ? list : link.list).members
    const place = order.indexOf(link.by)
    return place >= 0 && turnsOver(order.slice(0, place).filter((member) => member !== hostKey() && member !== key.publicKey && fresh(member)).length) &&
      !(order.indexOf(key.publicKey) >= 0 && order.indexOf(key.publicKey) < place)
  }

  /** Take-overs already passed to the host (by their signature), so one is passed once. */
  const passedOn = new Set()
  /**
   * A member that reaches its host and is told a take-over of that host's term does not follow it, and hands it to the host:
   * the host answers (a hand-over to itself), this member passes the answer on, and so it reaches members who cannot connect
   * to the host themselves.
   */
  const passToHost = (theirs) => {
    if (!chain || iAmHost() || !takesOverNow(theirs)) return
    const host = proven().find(([, peer]) => peer.key === hostKey())
    const sig = theirs.links[chain.links.length].sig
    if (!host || passedOn.has(sig)) return
    if (passedOn.size >= 200) passedOn.clear()
    passedOn.add(sig)
    send(host[0], { kind: 'state', chain: theirs, list: null, pick: null })
  }

  /** As host: sign the hand-over to a member's key and follow it. `left`: signed on the way out of the lobby. */
  const handTo = async (publicKey, { left = false } = {}) => {
    if (!iAmHost() || chain.links.length >= MOST_LINKS) return false
    const link = { kind: 'handover', term: term(), to: publicKey, ...(left ? { left: true } : {}) }
    const next = { creator: chain.creator, links: [...chain.links, { ...link, sig: await key.sign(handoverText(code, link)) }] }
    await follow(next, [...hosts, publicKey], whyOf(link))
    tellAll()
    return true
  }

  /** Say a line to one connection that has proved its key (`say`, below). */
  const sayTo = async (peer, what, words) => {
    const entry = peers.get(peer)
    if (closed || !entry?.proven) return false
    const text = saidText(code, key.id, entry.id, entry.theirNonce, entry.sent + 1, what, words)
    if (text.length > MOST_SAID) return false // longer than the other side takes
    const seq = ++entry.sent
    send(peer, { kind: 'said', what, words, seq, sig: await key.sign(text) })
    return true
  }
  /** Ask every connection that proved its key whether it is there: a fresh number, answered with a signed "still here". */
  const ask = () => {
    const at = now()
    for (const [peer, entry] of proven()) {
      const number = random()
      entry.asked.set(number, at)
      if (entry.asked.size > 8) entry.asked.delete(entry.asked.keys().next().value)
      send(peer, { kind: 'ask', n: number })
    }
  }

  /**
   * What `tick` looks at, and what is looked at again the moment the host's line closes: a take-over that had to wait, and
   * whether this member is the one to take over.
   */
  const look = async () => {
    if (hostHere()) {
      // A take-over told while the host is here is handed to the host to answer, and KEPT until it is answered or overtaken:
      // if the host has in truth gone silent, it is followed once this member has waited the wait itself.
      if (waiting && !chainWins(waiting.theirs, chain)) waiting = null // answered, or overtaken
      if (waiting) passToHost(waiting.theirs)
      await hostSeen()
      return
    }
    // A take-over that came too early for this member is looked at again now, with the list and pick that came with it.
    if (waiting && !chainWins(waiting.theirs, chain)) waiting = null
    const kept = waiting
    if (kept && await advance(kept.theirs, kept.theirHosts, kept.records)) {
      await takeRecords(kept.records)
      tellAll()
      return
    }
    if (iAmHost() || !list || list.term !== term() || now() - hostSeenAt < HOST_GONE_MS || chain.links.length >= MOST_LINKS) return
    const place = list.members.indexOf(key.publicKey)
    if (place < 0 || !turnsOver(list.members.slice(0, place).filter((member) => member !== hostKey() && fresh(member)).length)) return
    const link = { kind: 'takeover', term: term(), list, by: key.publicKey }
    const next = { creator: chain.creator, links: [...chain.links, { ...link, sig: await key.sign(takeoverText(code, link)) }] }
    await follow(next, [...hosts, key.publicKey], 'takeover')
    tellAll()
  }

  /** Whether this member, as host, can hand the role to the member of this connection: it is on the list and answers. */
  const canTake = (peer) => iAmHost() && !!peer.proven && peer.key !== key.publicKey && !!list?.members.includes(peer.key) && answers(peer.key) && chain.links.length < MOST_LINKS

  return {
    get id () { return key.id },
    get isHost () { return iAmHost() },
    /** The host's key fingerprint, or null while none is known (a newcomer before anyone told it). */
    async hostId () { return hostKey() && !provisional ? memberId(hostKey(), subtle) : null },
    get term () { return term() },
    /**
     * Whether nobody in reach is the host or can become it: a lobby everybody had left (its creator's key is gone with the creator),
     * or one whose host is gone with nobody here on its list. Not while a connection has still to prove its key or to say its first
     * word, which comes after all it knows of the host: it may only be slow.
     */
    get isHostless () {
      if (closed || iAmHost() || [...peers.values()].some((peer) => !peer.proven || !peer.got)) return false
      if (!chain) return true
      if (waiting || hostHere() || now() - hostSeenAt < HOST_GONE_MS) return false
      return chain.links.length >= MOST_LINKS || !list?.members.some((member) => member !== hostKey() && fresh(member))
    },
    /** Whether the host is known and in reach. */
    get isHostHere () { return !!chain && !provisional && hostHere() },
    /** The id a connection proved to be, or null. */
    idOf (peer) { return peers.get(peer)?.proven ? peers.get(peer).id : null },
    /** The connections that proved to be this member (one member can have several: the network gives one per tracker). */
    connectionsOf (id) { return proven().filter(([, entry]) => entry.id === id).map(([peer]) => peer) },

    /** A connection opened: say hello with this member's key and a fresh number for the other side to sign. */
    connected (peer) {
      const nonce = random()
      peers.set(peer, { nonce, proven: false, sent: 0, got: 0, at: now(), freshAt: -Infinity, asked: new Map(), answeredAt: -Infinity })
      send(peer, { kind: 'hello', key: key.publicKey, nonce })
    },

    /** A connection closed. As host the list is signed anew without that member. */
    disconnected (peer) {
      return queued(async () => {
        const was = peers.get(peer)
        peers.delete(peer)
        if (was?.proven && iAmHost() && await signList()) tellAll()
        // The host's line closed: what was kept for later is looked at again now, not at the next tick. (The wait still
        // counts from the host's last signed sign of life.)
        if (was?.proven && was.key === hostKey() && !closed && chain && !iAmHost()) await look()
      })
    },

    /** A message of this module's kind from a connection. Anything unsigned, unproven or malformed changes nothing. */
    receive (peer, message) {
      if (closed || !message || typeof message !== 'object') return line
      const inflight = pendingByPeer.get(peer) || 0
      if (inflight >= MAX_PENDING_PER_PEER) return line
      const isState = message.kind === 'state'
      if (isState) {
        const stateInflight = pendingStateByPeer.get(peer) || 0
        if (stateInflight >= MAX_PENDING_STATE_PER_PEER) return line
        pendingStateByPeer.set(peer, stateInflight + 1)
      }
      pendingByPeer.set(peer, inflight + 1)
      return queued(async () => {
        try {
          if (closed || !message || typeof message !== 'object') return
          const entry = peers.get(peer)
          if (!entry) return
          if (message.kind === 'hello') {
            // Never this member's own key: it would be made to sign the proof for itself and have it handed back.
            if (entry.key || !isKeyText(message.key) || message.key === key.publicKey || !isFreshNumber(message.nonce)) return
            const id = await memberId(message.key, subtle)
            if (id === key.id) return // the same key by its fingerprint, however it was spelled
            entry.key = message.key
            entry.id = id
            entry.theirNonce = message.nonce
            send(peer, { kind: 'proof', sig: await key.sign(proofText(code, key.id, entry.id, message.nonce)) })
          } else if (message.kind === 'proof') {
            if (entry.proven || entry.proofTried || !entry.key) return
            entry.proofTried = true
            if (!await signedBy(entry.key, proofText(code, entry.id, key.id, entry.nonce), message.sig, subtle)) return
            entry.proven = true
            // The proof answers the number of this member's hello: the other side was there when that was sent.
            entry.freshAt = entry.at
            noteHeard(entry.key, entry.at)
            if (entry.key === hostKey()) hostSeenAt = Math.max(hostSeenAt, entry.at)
            await hostSeen()
            if (waiting) passToHost(waiting.theirs) // a take-over it was told before it could reach the host
            if (iAmHost()) await signList()
            tellAll()
            // After this member's own state is on its way to it: what the caller sends a proven connection comes after.
            onProven(peer, entry.id)
          } else if (message.kind === 'state') {
            if (!entry.proven) return
            await takeState(peer, message)
          } else if (message.kind === 'said') {
            // A line of the member this connection proved to be: signed by that member's key, to THIS member, for the number
            // this side gave the connection, so a line said to somebody else, or made by whoever carries the connection, is
            // nobody's; and numbered, so an earlier line is not taken twice.
            if (!entry.proven || typeof message.what !== 'string' || message.what.length > 32 || !wholeNumber(message.seq) || message.seq <= entry.got) return
            let text
            try { text = saidText(code, entry.id, key.id, entry.nonce, message.seq, message.what, message.words) } catch (_) { return }
            if (text.length > MOST_SAID || !await signedBy(entry.key, text, message.sig, subtle)) return
            entry.got = message.seq
            if (message.what === 'here') {
              // The answer to a number this member asked on this connection: the other side was there when it was asked.
              // A number never asked here, or answered before, counts for nothing. Nothing of it is for the caller.
              const at = entry.asked.get(message.words)
              if (at === undefined) return
              entry.asked.delete(message.words)
              entry.freshAt = Math.max(entry.freshAt, at)
              noteHeard(entry.key, at)
              entry.graced = false
              if (entry.key === hostKey()) { hostSeenAt = Math.max(hostSeenAt, at); hostGraced = false }
              return
            }
            onSaid(peer, entry.id, message.what, message.words)
          } else if (message.kind === 'ask') {
            // "Are you there": answered with a signed "still here" carrying the number; twice a second at most for a connection.
            if (!entry.proven || !isFreshNumber(message.n) || now() - entry.answeredAt < 500) return
            entry.answeredAt = now()
            await sayTo(peer, 'here', message.n)
          }
        } finally {
          const left = (pendingByPeer.get(peer) || 1) - 1
          if (left <= 0) pendingByPeer.delete(peer)
          else pendingByPeer.set(peer, left)
          if (isState) {
            const leftState = (pendingStateByPeer.get(peer) || 1) - 1
            if (leftState <= 0) pendingStateByPeer.delete(peer)
            else pendingStateByPeer.set(peer, leftState)
          }
        }
      })
    },

    /**
     * Say a line to one connection that has proved its key: the member's name, a chat line, "you are turned away". It is
     * signed for that connection (`saidText`), so the other side takes it as this member's and nobody in between can make one.
     * False when the connection has proved nothing (there is nobody to say it to).
     * @param {any} peer @param {string} what the kind of line @param {any} words
     */
    say (peer, what, words) {
      return queued(() => sayTo(peer, what, words))
    },

    /** As host: name the download the lobby watches, or none any more (''). False for anyone else. */
    pick (magnet) {
      return queued(async () => {
        if (!iAmHost() || typeof magnet !== 'string') return false
        const next = { kind: 'pick', term: term(), seq: pick && pick.term === term() ? pick.seq + 1 : 1, magnet }
        pick = { ...next, sig: await key.sign(pickText(code, next)) }
        tellAll()
        return true
      })
    },

    /**
     * As host: hand the role to a member by its id. False when this member is not the host, the id is not on its list, or
     * that member does not answer (the role is never handed to a member that is gone).
     */
    handOver (id) {
      return queued(async () => {
        if (!iAmHost() || !list) return false
        const to = [...peers.values()].find((peer) => peer.id === id && canTake(peer))
        return to ? handTo(to.key) : false
      })
    },
    /** Whether `handOver` to the member of this id would be done now: what "Make host" is offered for. @param {string} id */
    canHandOver (id) { return [...peers.values()].some((peer) => peer.id === id && canTake(peer)) },
    /** Whether the member of this id answers right now. @param {string} id */
    answering (id) { return proven().some(([, peer]) => peer.id === id && now() - peer.freshAt < OFFER_MS) },

    /** Whether the member of this id is back from having been out of reach: it may have followed another host meanwhile. @param {string} id */
    wasLost (id) { return proven().some(([, peer]) => peer.id === id && wasLost(peer.key)) },

    /** Leaving the lobby: a host hands the role to the first member of its list that is in reach. */
    leaving () {
      return queued(async () => {
        if (closed) return
        const next = iAmHost() && list ? list.members.find((member) => member !== key.publicKey && fresh(member)) : null
        if (next) await handTo(next, { left: true })
        closed = true
      })
    },

    /**
     * Called every second or so. At its beat the member asks every connection whether it is there. A member whose host has
     * given no sign of life for long enough, and who is the first member of the host's list in reach (itself), takes over.
     */
    tick () {
      return queued(async () => {
        if (closed) return
        // This member's own clock jumped (the computer slept, the page got no turn): it would wake up, find every answer
        // old and take the lobby over from a host that is there. So whoever was in reach before the jump gets one short
        // wait (`GRACE_MS`) to answer the question asked just below; once, until it has answered again.
        const before = tickedAt
        tickedAt = now()
        if (tickedAt - before > sleptMs) {
          const asIf = tickedAt - (HOST_GONE_MS - GRACE_MS)
          for (const [, entry] of peers) {
            if (entry.graced || before - entry.freshAt >= HOST_GONE_MS) continue
            entry.freshAt = Math.max(entry.freshAt, asIf)
            entry.graced = true
          }
          if (!hostGraced && before - hostSeenAt < HOST_GONE_MS) {
            hostSeenAt = Math.max(hostSeenAt, asIf)
            hostGraced = true
          }
        }
        if (now() - askedAt >= BEAT_MS) { askedAt = now(); ask() }
        if (chain) await look()
      })
    },

    /** For tests with a clock moved by hand: ask every connection now, whatever the beat. */
    ask () {
      return queued(async () => { if (!closed) { askedAt = now(); ask() } })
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
