// Watch Together's online lobby, end to end in one process (owner 2026-11-12, R150 and R155; security audit 2026-11-12): the
// creator is the host, the host can hand the role on, it passes to the next person in line when the host leaves, and the
// viewer is asked once per host whether they trust it, after which that host's picks are added by themselves. No member can
// become the host by saying so, by naming a download, or by copying an id.
//
// The app's real lobby client (common/routes/w2g/components/w2g.js) with the real host rules (lobbyHost.js, real keys and
// signatures) and the real question (lobbyAsks.js). Stand-ins: the peer network (a hub in this file joins the clients and lets
// the test speak as a made-up member), the toast, and the torrent engine's `add`. The wait before a vanished host is replaced
// is tested with a clock in common/modules/lobbyHost.selftest.mjs, not here.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/lobby-host-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const bySpecifier = {
  // The peer network, in the shape of the real one where the lobby client keys on it (p2pt 1.6.2, src/p2pt.js): a network holds
  // its connections as `peers[network id the other side states][connection name]`; several connections may state one network
  // id (one member's own, one per tracker; or anybody's: the id is the tracker's to hand out and any member's to state);
  // 'peerconnect' comes once per network id, with the first; 'msg' comes with the object of the connection that carried it;
  // 'peerclose' comes when the last connection under an id closed; a message sent on a closed connection goes out on another
  // one under the same id. The hub in this file (`wire`) joins two networks by one connection.
  p2pt: stub(`let n = 0
  export default class P2PT {
    constructor (announce, code) { this.code = code; this.handlers = {}; this.id = 'net' + (++n); this.peers = {}; globalThis.__lobby.nets.push(this) }
    on (name, fn) { this.handlers[name] = fn }
    start () { return Promise.resolve() }
    requestMorePeers () {}
    send (peer, text) {
      if (!peer.connected) for (const other of Object.values(this.peers[peer.id] || {})) { peer = other; if (peer.connected) break }
      const far = peer.far
      if (!this.destroyed && peer.connected && far) setImmediate(() => { if (far.connected && !far.owner.destroyed) far.owner.handlers.msg?.(far, text) })
      // As the library's: its promise is kept for an ANSWER to this message (p2pt.js:228-256), and nothing here answers.
      return new Promise(() => {})
    }
    destroy () {
      this.destroyed = true
      for (const connections of Object.values(this.peers)) for (const peer of Object.values(connections)) globalThis.__lobby.close(peer)
    }
  }`),
  // The pop-ups, in the shape of the real library where the lobby keys on it (svelte-sonner 0.3.28, dist/state.js): one shown
  // under an id that is on the screen takes its place; dismiss(id) takes it off.
  'svelte-sonner': stub('const x = globalThis.__lobby; const toast = (title, o) => { if (o?.id != null) x.shown = x.shown.filter((s) => s.id !== o.id); x.shown.push({ title, ...o }) }; toast.error = (title, o) => { x.shown.push({ error: true, title, ...o }) }; toast.dismiss = (id) => { x.dismissed.push(id); x.shown = x.shown.filter((s) => s.id !== id) }; toast.message = (title, o) => { x.lines.push({ title, ...o }) }; toast.custom = (component, o) => { x.shown.push({ ...o }) }; export { toast }'),
  '@/modules/torrent.js': stub('export const add = (magnet) => { globalThis.__lobby.added.push(magnet) }'),
  '@/modules/providers/helper.js': stub('export default class Helper { static getUser () { return globalThis.__lobby.user || { id: "viewer" } } }'),
  '@/modules/util.js': stub('let n = 0; export const generateRandomHexCode = (len) => (++n).toString(16).padStart(len, "0")')
}
const relayStub = stub('export const createWatchRelay = () => null')
register(stub(`
const bySpecifier = ${JSON.stringify(bySpecifier)}
const relayStub = ${JSON.stringify(relayStub)}
export async function resolve (specifier, context, next) {
  if (bySpecifier[specifier]) return { shortCircuit: true, url: bySpecifier[specifier] }
  if (specifier === './relayTransport.js' || specifier.endsWith('/relayTransport.js')) return { shortCircuit: true, url: relayStub }
  return next(specifier, context)
}`))

const x = globalThis.__lobby = { nets: [], shown: [], dismissed: [], added: [], lines: [] }
let wires = 0
/**
 * One connection between two networks, as the library holds it: an object at each end, listed under the network id the OTHER
 * end states (its own, unless the test makes it state another's). Returns the two objects; announcing is the caller's.
 */
function wire (aNet, bNet, { aStates = aNet.id, bStates = bNet.id } = {}) {
  const name = 'wire' + (++wires)
  const atA = { id: bStates, channelName: name, connected: true, owner: aNet }
  const atB = { id: aStates, channelName: name, connected: true, owner: bNet }
  atA.far = atB
  atB.far = atA
  for (const end of [atA, atB]) { end.destroy = () => x.close(end); (end.owner.peers[end.id] ||= {})[name] = end }
  return { atA, atB }
}
/** A connection closes at both ends; the end whose network has no other connection under that id is told 'peerclose'. */
x.close = (peer) => {
  for (const end of [peer, peer.far]) {
    if (!end?.connected) continue
    end.connected = false
    const under = end.owner.peers?.[end.id]
    if (!under) continue
    delete under[end.channelName]
    if (!Object.keys(under).length) { delete end.owner.peers[end.id]; setImmediate(() => end.owner.handlers.peerclose?.(end)) }
  }
}
const { W2GClient } = await import('../common/routes/w2g/components/w2g.js')
const { linkedMagnet } = await import('../common/modules/linkDownload.js')
const { makeMemberKey, creatorOf, lobbyCodeFor, HOST_GONE_MS } = await import('../common/modules/lobbyHost.js')

let passed = 0
// Every case runs twice: with one connection between two members, and with two (`x.channels`: the real network gives one per
// tracker), where each side is told of a different one first, so what one side sends on "its" connection arrives on a
// connection the other side was never told of. The engine's first tests had only the first shape, and two real apps never
// learned the host (2026-11-12, found by a look with two real copies of the app): a stand-in must copy the real library where
// the code keys on it.
const ok = async (name, fn) => {
  for (const channels of [false, true]) {
    x.channels = channels
    try {
      await fn()
    } catch (error) {
      console.error(`  FAIL ${name} (${channels ? 'more than one channel per member' : 'one channel per member'})`)
      throw error
    } finally {
      x.channels = false
    }
  }
  passed++
  console.log(`  ok ${name}`)
}
const hash = (c) => c.repeat(40)
const magnetOf = (c, name) => ({ hash: hash(c), magnet: `magnet:?xt=urn:btih:${hash(c)}&dn=${name}` })
const built = (m) => linkedMagnet(m.magnet).magnet
const A = magnetOf('a', 'Show+-+01.mkv')
const B = magnetOf('b', 'Show+-+02.mkv')
const C = magnetOf('c', 'Show+-+03.mkv')
const EVIL = magnetOf('e', 'not+what+you+think.mkv')

let clients = 0
const made = []
/** A member of a lobby: the app's real client. With no code it creates the lobby. `user`: who is signed in (nobody: no name). */
async function member (code, user = null) {
  x.user = user
  const client = new W2GClient(code)
  x.user = null
  await client.ready
  const net = x.nets.at(-1)
  const questionId = `lobby-download-${++clients}`
  const m = {
    client,
    net,
    /** This member's questions put since last read (its own toast id tells them from the other members'). */
    questions: () => { const mine = x.shown.filter((s) => s.id === questionId && s.action); x.shown = x.shown.filter((s) => s.id !== questionId); globalThis.__lobby.shown = x.shown; return mine },
    /** The same without taking them: whether a question with this title is waiting for this member. */
    asked: (title) => x.shown.some((s) => s.id === questionId && s.action && s.title === title),
    hosts: []
  }
  client.addEventListener('host', ({ detail }) => m.hosts.push(detail))
  made.push(m)
  return m
}
/**
 * Join two members' networks: one connection, or two in the `x.channels` shape. As the library does, a side is told
 * ('peerconnect') only when the other's network id is new to it, and of one connection only: `a` of the first, `b` of the last.
 */
function connect (a, b) {
  const newToA = !a.net.peers[b.net.id]
  const newToB = !b.net.peers[a.net.id]
  const made = Array.from({ length: x.channels ? 2 : 1 }, () => wire(a.net, b.net))
  if (newToA) a.net.handlers.peerconnect(made[0].atA)
  if (newToB) b.net.handlers.peerconnect(made.at(-1).atB)
  return made
}
const until = async (what, check, ms = 5000) => {
  const from = Date.now()
  while (!check()) {
    if (Date.now() - from > ms) assert.fail(`never happened: ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
const quiet = (ms = 150) => new Promise((resolve) => setTimeout(resolve, ms))
const theQuestion = (m, why) => { const asked = m.questions(); assert.equal(asked.length, 1, why); return asked[0] }
const namedBy = (question) => [question.componentProps?.name, question.componentProps?.fingerprint?.full]
const reset = () => { x.shown.length = 0; x.dismissed.length = 0; x.added.length = 0; x.lines.length = 0 }
/**
 * A made-up member the test speaks as: one connection to `to`, stating the network id `id` (anybody's: the real host's too);
 * what the client sends on that connection is kept. `to` is told of it only when that network id is new to it.
 */
function stranger (to, id = 'evil') {
  const got = []
  const net = { id: `made-up-${++wires}`, peers: {}, handlers: { msg: (_peer, text) => got.push(JSON.parse(text)) } }
  const newTo = !to.net.peers[id]
  const { atB: atVictim } = wire(net, to.net, { aStates: id })
  if (newTo) to.net.handlers.peerconnect(atVictim)
  return { got, atVictim, say: (event) => to.net.handlers.msg(atVictim, JSON.stringify(event)), leave: () => x.close(atVictim) }
}

await ok('whoever creates a lobby is its host; its code carries the creator\'s key, and those who join learn the host from it', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  assert.equal(host.client.isHost, true)
  assert.equal(host.client.code.length, 48)
  assert.equal(creatorOf(host.client.code), host.client.memberId)
  assert.equal(host.client.inviteLink, `shiru://w2g/${host.client.code}`)
  assert.equal(viewer.client.isHost, false)
  assert.equal(viewer.client.hostId, null, 'not known before anyone is reached')
  connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  await until('the list reached the viewer', () => viewer.client.memberOrder.length === 2)
  assert.deepEqual(viewer.client.memberOrder, [host.client.memberId, viewer.client.memberId])
  // (A member's row comes with its signed hello, a moment after its key is proved.)
  await until('the host has its row in the viewer\'s list', () => !!viewer.client.peers.value[host.client.memberId])
  assert.equal(viewer.client.memberIdOf(host.client.memberId), host.client.memberId, 'the screen can tell which member is which: its row is the id it proved')
  assert.deepEqual(Object.keys(viewer.client.peers.value).sort(), [host.client.memberId, 'viewer'].sort(), 'one row for the viewer, one for the host')
  assert.deepEqual(viewer.hosts, [{ id: host.client.memberId, mine: false, term: 1, why: 'start', creator: true }])
  host.client.destroy(); viewer.client.destroy()
})

await ok('two members that reach each other over more than one channel still learn the host, and its pick asks the question', async () => {
  reset()
  x.channels = true
  try {
    const host = await member()
    const viewer = await member(host.client.code)
    connect(host, viewer)
    await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
    await until('the list reached the viewer', () => viewer.client.memberOrder.length === 2)
    await until('each has the other\'s row', () => !!viewer.client.peers.value[host.client.memberId] && !!host.client.peers.value[viewer.client.memberId])
    assert.equal(viewer.client.memberIdOf(host.client.memberId), host.client.memberId, 'the viewer\'s list can mark the host')
    assert.equal(host.client.memberIdOf(viewer.client.memberId), viewer.client.memberId, 'the host\'s list can offer "Make host"')
    assert.deepEqual(Object.keys(host.client.peers.value).sort(), [viewer.client.memberId, 'viewer'].sort(), 'two connections of one member are one row')
    host.client.magnetLink(A)
    await until('the viewer is asked', () => viewer.asked('Do you trust this lobby\'s host?'))
    // The hand-over works over it too.
    assert.equal(await host.client.makeHost(viewer.client.memberId), true)
    await until('both follow the new host', () => [host, viewer].every((m) => m.client.hostId === viewer.client.memberId))
    // One member, one line in the list: a second channel is not a second member.
    assert.deepEqual(viewer.client.memberOrder.slice().sort(), [host.client.memberId, viewer.client.memberId].sort())
    host.client.destroy(); viewer.client.destroy()
  } finally {
    x.channels = false
  }
})

await ok('the host\'s first pick asks the viewer once whether they trust the host; after a yes its later picks are added by themselves', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  host.client.magnetLink(A)
  await until('the viewer is asked', () => x.shown.some((s) => s.action))
  const asked = theQuestion(viewer, 'one question')
  assert.equal(asked.title, 'Do you trust this lobby\'s host?')
  assert.deepEqual(namedBy(asked), ['Show - 01.mkv', A.hash])
  assert.deepEqual(x.added, [], 'nothing is added before the answer')
  asked.action.onClick()
  assert.deepEqual(x.added, [built(A)])
  host.client.magnetLink(B)
  await until('the next pick is added by itself', () => x.added.length === 2)
  host.client.magnetLink(C)
  await until('and the one after', () => x.added.length === 3)
  assert.deepEqual(x.added, [built(A), built(B), built(C)])
  assert.deepEqual(viewer.questions(), [], 'with no further question')
  assert.deepEqual(host.questions(), [], 'the host itself is asked nothing')
  host.client.destroy(); viewer.client.destroy()
})

await ok('a member cannot be the host by saying so, by naming a download, or by signing with its own key: also after the viewer trusted the host', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  host.client.magnetLink(A)
  await until('the viewer is asked', () => x.shown.some((s) => s.action))
  theQuestion(viewer).action.onClick()
  x.added.length = 0
  const evil = stranger(viewer)
  const key = await makeMemberKey()
  // The old ways: a hello that says "I am the host", and a download named in a plain message (also under the host's ids).
  evil.say({ type: 'init', payload: { id: 'user-evil', isHost: true, version: 3 } })
  evil.say({ type: 'magnet', payload: EVIL })
  evil.say({ type: 'magnet', payload: { ...EVIL, hostId: host.client.memberId, id: host.net.id } })
  // The new way, without the host's key: its own key in a hello, a chain that starts at its own key, a pick it signed itself.
  evil.say({ type: 'host', payload: { kind: 'hello', key: key.publicKey, nonce: 'ab'.repeat(16) } })
  await until('the client answered the hello', () => evil.got.some((event) => event.type === 'host' && event.payload.kind === 'proof'))
  const mine = evil.got.find((event) => event.type === 'host' && event.payload.kind === 'hello').payload
  evil.say({ type: 'host', payload: { kind: 'proof', sig: await key.sign(['shiru-lobby', 'proof', viewer.client.code, key.id, viewer.client.memberId, mine.nonce].join('|')) } })
  await sayAs(evil, viewer, key, 'init', { id: 'user-evil', isHost: true, version: 3 })
  await until('the stranger is a proven member (as itself)', () => viewer.client.memberIdOf(key.id) === key.id)
  const pick = { kind: 'pick', term: 1, seq: 99, magnet: EVIL.magnet }
  const signedPick = { ...pick, sig: await key.sign(['shiru-lobby', 'pick', viewer.client.code, 1, 99, JSON.stringify(pick.magnet)].join('|')) }
  const real = evil.got.findLast((event) => event.type === 'host' && event.payload.kind === 'state').payload
  evil.say({ type: 'host', payload: { kind: 'state', chain: real.chain, list: real.list, pick: signedPick } })
  evil.say({ type: 'host', payload: { kind: 'state', chain: { creator: key.publicKey, links: [] }, list: null, pick: signedPick } })
  await quiet()
  assert.deepEqual(x.added, [], 'nothing of it is added on the yes the viewer gave the host')
  assert.deepEqual(viewer.questions(), [], 'and nothing is asked')
  assert.equal(viewer.client.hostId, host.client.memberId)
  assert.equal(viewer.client.magnet.hash, A.hash, 'the lobby still watches what the host named')
  // A member's own client cannot take the role by naming a download either.
  viewer.client.magnetLink(EVIL)
  await quiet()
  assert.equal(host.client.hostId, host.client.memberId)
  assert.equal(viewer.client.isHost, false)
  // The real host's next pick still arrives and is added.
  host.client.magnetLink(B)
  await until('the host\'s pick is added', () => x.added.length === 1)
  assert.deepEqual(x.added, [built(B)])
  host.client.destroy(); viewer.client.destroy()
})

await ok('the host hands the role on: the viewer\'s yes does not pass to the new host, whose first pick asks again and says the host is new', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  const next = await member(host.client.code)
  connect(host, viewer); connect(host, next); connect(viewer, next)
  host.client.magnetLink(A)
  await until('the viewer is asked', () => viewer.questions.length >= 0 && x.shown.filter((s) => s.action).length >= 2)
  theQuestion(viewer).action.onClick()
  next.questions()
  x.added.length = 0
  assert.equal(await viewer.client.makeHost(next.client.memberId), false, 'a member cannot hand over a role it does not have')
  await until('the host knows its members', () => host.client.memberOrder.length === 3)
  const linesBefore = x.lines.length
  assert.equal(await host.client.makeHost(next.client.memberId), true)
  await until('everyone follows the new host', () => [host, viewer, next].every((m) => m.client.hostId === next.client.memberId))
  assert.deepEqual([host.client.isHost, next.client.isHost, viewer.client.isHost], [false, true, false])
  assert.deepEqual(viewer.hosts.at(-1), { id: next.client.memberId, mine: false, term: 2, why: 'handover', creator: false })
  // Every member reads one line (lobbyHostWords.js; nobody is signed in here, so no names): the new host its own, the others theirs.
  const lines = x.lines.slice(linesBefore).map((l) => l.title)
  assert.equal(lines.filter((t) => t === 'You are now the host.').length, 1, JSON.stringify(lines))
  assert.equal(lines.filter((t) => t === 'Another member is now the host.').length, 2, JSON.stringify(lines))
  // The old host names a download: it is the host no more, nothing happens.
  host.client.magnetLink(EVIL)
  await quiet()
  assert.deepEqual(x.added, [])
  next.client.magnetLink(B)
  // Wait for the VIEWER's own question: every member's questions land in the same list, and another member's can come first
  // (2026-11-12: the whole test failed here once under load with "asked again", and passed three times alone).
  // The new host did not create the lobby: the question says so (lobbyHostWords.js).
  await until('the viewer is asked about the new host', () => viewer.asked('This lobby has a new host. They did not create it. Do you trust them?'))
  const asked = viewer.questions().find((s) => s.title === 'This lobby has a new host. They did not create it. Do you trust them?')
  assert.ok(asked, 'asked again')
  assert.deepEqual(namedBy(asked), ['Show - 02.mkv', B.hash])
  assert.deepEqual(x.added, [], 'nothing is added on the yes given to the host before')
  asked.action.onClick()
  assert.deepEqual(x.added, [built(B)])
  for (const m of [host, viewer, next]) m.client.destroy()
})

await ok('on the lobby page the lobby says its lines in the page\'s own message column with no pop-up; elsewhere in the app it is a pop-up too', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  const next = await member(host.client.code)
  connect(host, viewer); connect(host, next); connect(viewer, next)
  await until('both know the host', () => [viewer, next].every((m) => m.client.hostId === host.client.memberId))
  await until('the host has both on its list', () => host.client.memberOrder.length === 3)
  // The viewer looks at the lobby page (Lobby.svelte says so while it is drawn); the two others are elsewhere (the player).
  viewer.client.shownInPage(true)
  const noticesOf = (m) => m.client.messages.value.filter((entry) => entry.type === 'notice').map((entry) => entry.message)
  const before = x.lines.length
  assert.equal(await host.client.makeHost(next.client.memberId), true)
  await until('everyone follows the new host', () => [host, viewer, next].every((m) => m.client.hostId === next.client.memberId))
  await until('every member has its line', () => [host, viewer, next].every((m) => noticesOf(m).length === 1))
  assert.deepEqual([noticesOf(host), noticesOf(viewer), noticesOf(next)], [['Another member is now the host.'], ['Another member is now the host.'], ['You are now the host.']])
  assert.deepEqual(x.lines.slice(before).map((l) => l.title).sort(), ['Another member is now the host.', 'You are now the host.'], 'a pop-up for the two members that are elsewhere, none for the one on the lobby page')
  // A member's own message and the lobby's lines are kept apart: the line is nobody's message.
  viewer.client.message('hello')
  assert.deepEqual(viewer.client.messages.value.map((entry) => entry.type), ['notice', 'outgoing'])

  // The new host picks. The QUESTION is a pop-up for everyone (it must be answered wherever the viewer is).
  const question = 'This lobby has a new host. They did not create it. Do you trust them?'
  next.client.magnetLink(A)
  await until('both are asked', () => viewer.asked(question) && host.asked(question))
  const linesBefore = x.lines.length
  // "No" on the lobby page: the page's own line with its Download (declinedPick), and no pop-up over the list.
  theQuestion(viewer, 'the viewer is asked once').cancel.onClick()
  assert.deepEqual(viewer.client.declinedPick.value, { name: 'Show - 01.mkv', hash: A.hash })
  assert.deepEqual(x.lines.slice(linesBefore), [], 'no pop-up for a viewer who is looking at the lobby page')
  // "No" elsewhere in the app: the pop-up, with the same words and the pick's name.
  theQuestion(host, 'the old host is asked once').cancel.onClick()
  assert.deepEqual(host.client.declinedPick.value, { name: 'Show - 01.mkv', hash: A.hash })
  const raised = x.lines.slice(linesBefore)
  assert.deepEqual(raised.map((l) => [l.id, l.title, l.description, l.action?.label]), [['lobby-not-downloaded', 'The host is playing something you have not downloaded.', 'Show - 01.mkv', 'Download']])
  // That member opens the lobby page: the pop-up goes away (the page says it), and the pick is still one press away.
  x.dismissed.length = 0
  host.client.shownInPage(true)
  assert.ok(x.dismissed.includes('lobby-not-downloaded'))
  assert.equal(host.client.downloadDeclined(), true)
  assert.deepEqual(x.added, [built(A)])
  for (const m of [host, viewer, next]) m.client.destroy()
})

await ok('the host leaves the lobby: the next person in line is the host, and is asked about like any new host', async () => {
  reset()
  const host = await member()
  const second = await member(host.client.code)
  const third = await member(host.client.code)
  connect(host, second)
  await until('second is on the list', () => host.client.memberOrder.length === 2)
  connect(host, third); connect(second, third)
  await until('third is on the list', () => third.client.memberOrder.length === 3)
  host.client.magnetLink(A)
  await until('both are asked', () => x.shown.filter((s) => s.action).length >= 2)
  theQuestion(third).action.onClick()
  second.questions()
  x.added.length = 0
  host.client.destroy()
  await until('the next in line is the host', () => second.client.isHost && third.client.hostId === second.client.memberId)
  assert.deepEqual(third.hosts.at(-1), { id: second.client.memberId, mine: false, term: 2, why: 'left', creator: false })
  second.client.magnetLink(B)
  await until('third is asked about the new host', () => x.shown.some((s) => s.action && s.title.startsWith('This lobby has a new host')))
  assert.deepEqual(x.added, [])
  theQuestion(third).action.onClick()
  assert.deepEqual(x.added, [built(B)])
  second.client.destroy(); third.client.destroy()
})

/** The hello a client said to a made-up member on its connection (its key and the fresh number it wants signed). */
function helloTo (made) { return made.got.find((event) => event.type === 'host' && event.payload.kind === 'hello')?.payload }
/**
 * A line a made-up member says the way a real one does: signed with its key, to the client, for the client's fresh number on
 * that connection, and numbered (lobbyHost.js `say`). `as`: the key that signs (a member can only sign with its own).
 */
async function sayAs (made, to, key, what, words, { seq = (made.seq = (made.seq || 0) + 1), nonce = helloTo(made).nonce, forId = to.client.memberId } = {}) {
  const sig = await key.sign(['shiru-lobby', 'said', to.client.code, key.id, forId, nonce, seq, what, JSON.stringify(words)].join('|'))
  const line = { kind: 'said', what, words, seq, sig }
  made.say({ type: 'host', payload: line })
  return line
}
/**
 * A made-up member proves its key to the client it is connected to, the way a real member does; no hello with a name yet.
 * `number`: the fresh number it states for the client to sign (a member picks its own).
 */
async function proveToAny (made, to, key, { number = 'ab'.repeat(16) } = {}) {
  made.say({ type: 'host', payload: { kind: 'hello', key: key.publicKey, nonce: number } })
  await until('the client answered the hello', () => made.got.some((event) => event.type === 'host' && event.payload.kind === 'proof'))
  made.say({ type: 'host', payload: { kind: 'proof', sig: await key.sign(['shiru-lobby', 'proof', to.client.code, key.id, to.client.memberId, helloTo(made).nonce].join('|')) } })
}
/** The same, and then its signed hello (this version; a name when given): it is a member of the lobby, listed under the id it proved. */
async function proveTo (made, to, key, id = 'evil', name = undefined) {
  await proveToAny(made, to, key)
  await sayAs(made, to, key, 'init', { id: 'user-' + id, ...(name === undefined ? {} : { name }), version: 3 })
  await until('the made-up member is a proven member', () => to.client.memberIdOf(key.id) === key.id)
}

await ok('a viewer who has just joined hears a member\'s take-over before the host: no host, no question, nothing added; the real host is then the host', async () => {
  reset()
  const host = await member()
  const code = host.client.code
  const key = await makeMemberKey()
  // The attacker joins like anyone, so it is on the host's signed list: its take-over checks out against the invite link.
  const atHost = stranger(host)
  await proveTo(atHost, host, key)
  const lastState = () => atHost.got.findLast((event) => event.type === 'host' && event.payload.kind === 'state')?.payload
  await until('the host lists the attacker', () => lastState()?.list?.members.includes(key.publicKey))
  const told = lastState()
  const link = { kind: 'takeover', term: 1, list: told.list, by: key.publicKey }
  const chain = { creator: told.chain.creator, links: [{ ...link, sig: await key.sign(['shiru-lobby', 'takeover', code, 1, told.list.seq, told.list.sig, key.publicKey].join('|')) }] }
  const pick = { kind: 'pick', term: 2, seq: 999999999, magnet: EVIL.magnet }
  const signedPick = { ...pick, sig: await key.sign(['shiru-lobby', 'pick', code, 2, pick.seq, JSON.stringify(pick.magnet)].join('|')) }
  // The viewer joins and hears the attacker first. The host is in the lobby the whole time.
  const viewer = await member(code)
  const atViewer = stranger(viewer)
  await proveTo(atViewer, viewer, key)
  atViewer.say({ type: 'host', payload: { kind: 'state', chain, list: null, pick: signedPick } })
  await quiet(400)
  assert.equal(viewer.client.hostId, null, 'no host is named')
  assert.deepEqual(viewer.hosts, [])
  assert.deepEqual(viewer.questions(), [], 'nothing is asked')
  assert.deepEqual(x.added, [], 'nothing is added')
  assert.equal(viewer.client.magnet, null, 'and the lobby watches nothing of the attacker\'s')
  // It reaches the real host.
  connect(host, viewer)
  await until('the viewer knows the real host', () => viewer.client.hostId === host.client.memberId)
  assert.equal(viewer.client.hostIsCreator, true)
  await until('the host answered the take-over the viewer handed it', () => host.client.hostId === host.client.memberId && viewer.hosts.at(-1)?.term === 2)
  assert.deepEqual(viewer.hosts.at(-1), { id: host.client.memberId, mine: false, term: 2, why: 'handover', creator: true })
  host.client.magnetLink(A)
  await until('the viewer is asked about the host', () => viewer.asked('Do you trust this lobby\'s host?'))
  const asked = theQuestion(viewer, 'one question, the ordinary first one')
  assert.deepEqual(namedBy(asked), ['Show - 01.mkv', A.hash])
  assert.equal(asked.hostIsCreator, true, 'the question is told the host is the lobby\'s creator')
  asked.action.onClick()
  assert.deepEqual(x.added, [built(A)])
  // The attacker's download, numbered above anything the host will ever sign, does not make the viewer deaf to the host.
  host.client.magnetLink(B)
  await until('the host\'s next pick is added by itself', () => x.added.length === 2)
  assert.deepEqual(x.added, [built(A), built(B)])
  host.client.destroy(); viewer.client.destroy()
})

// ---------- a member is the key a connection proved, never the network id it states (security audit 2026-11-12, batch 18) ----------
await ok('the host\'s network id stated by another connection first does not keep a newcomer from the host', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  // The attacker's connection: the first one the viewer hears under the HOST's network id (the id the tracker hands out, which
  // any member sees and can state). It says nothing at all.
  stranger(viewer, host.net.id)
  // The real host's own connection to the viewer: another object under the same id, and no second 'peerconnect' for the viewer.
  connect(host, viewer)
  await until('the viewer learns who the host is, over the host\'s own connection', () => viewer.client.hostId === host.client.memberId)
  host.client.magnetLink(A)
  await until('and is asked about the host\'s pick', () => viewer.asked('Do you trust this lobby\'s host?'))
  host.client.destroy(); viewer.client.destroy()
})

await ok('both network ids held by someone else first: the two members still find each other (the network\'s own list is read)', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  // Neither side is ever told of the other's real connection: each already has a connection under the other's network id.
  stranger(viewer, host.net.id)
  stranger(host, viewer.net.id)
  connect(host, viewer)
  await until('the viewer learns who the host is', () => viewer.client.hostId === host.client.memberId)
  await until('and the host lists the viewer', () => host.client.memberOrder.includes(viewer.client.memberId))
  host.client.destroy(); viewer.client.destroy()
})

await ok('a connection that only states the host\'s network id cannot rename the host or write in chat as the host', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  await until('and lists it', () => !!viewer.client.peers.value[host.client.memberId])
  const shownAs = JSON.stringify(viewer.client.peers.value[host.client.memberId].user)
  const rows = Object.keys(viewer.client.peers.value).length
  const lines = viewer.client.messages.value.length
  // Another connection under the host's network id; it has proved no key.
  const evil = stranger(viewer, host.net.id)
  evil.say({ type: 'init', payload: { id: 'user-evil', name: 'The host', version: 3 } })
  evil.say({ type: 'message', payload: 'I am handing the lobby over. Say yes when it asks.' })
  await quiet()
  assert.equal(JSON.stringify(viewer.client.peers.value[host.client.memberId].user), shownAs, 'the host is still shown under its own name')
  assert.equal(Object.keys(viewer.client.peers.value).length, rows, 'and nobody new is listed')
  assert.equal(viewer.client.messages.value.length, lines, 'no chat line is shown')
  assert.equal(viewer.client.memberIdOf(host.client.memberId), host.client.memberId, 'and the host is still the host\'s key')
  // Once it proves a key (its own: it has no other), it is a member like any other: a row of its own, under its own id, and
  // its chat lines under that row's name. The host's row and the host stay what they were.
  const key = await makeMemberKey()
  await proveTo(evil, viewer, key)
  evil.say({ type: 'message', payload: 'Plain, so nobody\'s.' })
  await sayAs(evil, viewer, key, 'message', 'Hello from me.')
  await until('its chat line is shown', () => viewer.client.messages.value.length === lines + 1)
  assert.equal(viewer.client.messages.value.at(-1).message, 'Hello from me.')
  // A member keeps the name its key said first in this lobby: saying hello again as "The host" changes nothing.
  await sayAs(evil, viewer, key, 'init', { id: 'user-evil', name: 'The host', version: 3 })
  await sayAs(evil, viewer, key, 'message', 'Second line.')
  await until('its second line is shown', () => viewer.client.messages.value.length === lines + 2)
  assert.equal(viewer.client.messages.value.at(-1).user.name, undefined, 'still under the name it came with (none)')
  assert.equal(viewer.client.messages.value.at(-1).user.id, 'user-evil', 'under its own row')
  assert.equal(JSON.stringify(viewer.client.peers.value[host.client.memberId].user), shownAs)
  assert.equal(viewer.client.hostId, host.client.memberId)
  // The host's real chat line still arrives, as the host's.
  host.client.message('Starting in a minute.')
  await until('the host\'s line is shown', () => viewer.client.messages.value.length === lines + 3)
  assert.equal(JSON.stringify(viewer.client.messages.value.at(-1).user), shownAs)
  host.client.destroy(); viewer.client.destroy()
})

await ok('"turned away" from a member that is not the host does not make the app leave the lobby', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  let turnedAway = 0
  viewer.client.addEventListener('reject', () => turnedAway++)
  const words = { reason: 'outdated_host', peerVersion: 99, hostVersion: 3 }
  const turnAway = { type: 'reject', payload: words }
  // From a connection that proved nothing, from one that states the host's network id, and from a member that proved its own
  // key: said plainly, and as that member's own signed line.
  const evil = stranger(viewer)
  evil.say(turnAway)
  stranger(viewer, host.net.id).say(turnAway)
  const key = await makeMemberKey()
  await proveTo(evil, viewer, key)
  evil.say(turnAway)
  await sayAs(evil, viewer, key, 'reject', words)
  await quiet()
  assert.equal(turnedAway, 0, 'the page is not told the viewer was turned away')
  assert.equal(viewer.client.hostId, host.client.memberId, 'the viewer is still in the lobby, with its host')
  host.client.magnetLink(A)
  await until('and the host\'s pick still reaches it', () => viewer.asked('Do you trust this lobby\'s host?'))
  host.client.destroy(); viewer.client.destroy()
})

await ok('"turned away" by the host itself, on the connection that proved the host\'s key: the page is told and the lobby is left', async () => {
  reset()
  // A lobby whose creator the test speaks as (its key is the one the code names), so it can say what a host of another version says.
  const key = await makeMemberKey()
  const viewer = await member(lobbyCodeFor('0123456789abcdef', key.id))
  const told = []
  viewer.client.addEventListener('reject', ({ detail }) => told.push(detail))
  const hostMade = stranger(viewer, 'host-net')
  const words = { reason: 'outdated_host', peerVersion: 3, hostVersion: 4 }
  // Said before the key is proved, it counts for nothing.
  hostMade.say({ type: 'reject', payload: words })
  await quiet()
  assert.deepEqual(told, [])
  await proveTo(hostMade, viewer, key)
  hostMade.say({ type: 'host', payload: { kind: 'state', chain: { creator: key.publicKey, links: [] }, list: null, pick: null } })
  await until('the viewer knows its host', () => viewer.client.hostId === key.id)
  // Said plainly by the host's connection it still counts for nothing; as the host's own signed line it does.
  hostMade.say({ type: 'reject', payload: words })
  await quiet()
  assert.deepEqual(told, [])
  await sayAs(hostMade, viewer, key, 'reject', words)
  await until('the page is told', () => told.length === 1)
  assert.deepEqual(told[0], { peerId: key.id, peerVersion: 3, hostVersion: 4, isNewer: true })
  assert.equal(viewer.client.hostId, null, 'and the lobby is left')
})

await ok('the host turns a member of another version away once that member\'s connection has proved the host\'s key to it', async () => {
  reset()
  const host = await member()
  const other = stranger(host)
  const key = await makeMemberKey()
  const turnedAway = () => other.got.filter((event) => (event.type === 'host' && event.payload.kind === 'said' && event.payload.what === 'reject') || event.type === 'reject')
  // A plain hello of another version, before and after the keys are proved: it counts for nothing, so nobody is turned away on it.
  other.say({ type: 'init', payload: { id: 'user-old', version: 2 } })
  await proveToAny(other, host, key)
  other.say({ type: 'init', payload: { id: 'user-old', version: 2 } })
  await quiet()
  assert.deepEqual(turnedAway(), [], 'not on a hello anybody could have written')
  // Its own signed hello says its version: the host turns it away, in a line the host signs for that connection.
  await sayAs(other, host, key, 'init', { id: 'user-old', version: 2 })
  await until('it is turned away', () => turnedAway().length > 0)
  await quiet()
  assert.deepEqual(turnedAway().map((event) => [event.type, event.payload.words]), [['host', { reason: 'outdated_peer', peerVersion: 2, hostVersion: 3 }]], 'once, signed, with the two versions')
  const kinds = other.got.map((event) => event.type === 'host' ? (event.payload.kind === 'said' ? event.payload.what : event.payload.kind) : event.type)
  assert.ok(kinds.indexOf('reject') > kinds.lastIndexOf('proof') && kinds.indexOf('reject') > kinds.indexOf('state'), 'after the host\'s proof and its signed word on who the host is')
  assert.equal(Object.keys(host.client.peers.value).length, 1, 'and it is not listed')
  host.client.destroy()
})

// ---------- the proof says who is at the far end of a connection, not who carries it (security audit 2026-11-12, 16:20) ----------
await ok('a connection that only passes the host\'s proof through cannot name the host, write as the host or turn the viewer away', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  await until('and lists it', () => !!viewer.client.peers.value[host.client.memberId])
  const shownAs = JSON.stringify(viewer.client.peers.value[host.client.memberId].user)
  const lines = viewer.client.messages.value.length
  let turnedAway = 0
  viewer.client.addEventListener('reject', () => turnedAway++)
  // One party with a connection to each of the two. It holds no key of its own and signs nothing.
  const atViewer = stranger(viewer, 'between-1')
  const atHost = stranger(host, 'between-2')
  const proofOf = (side) => side.got.find((event) => event.type === 'host' && event.payload.kind === 'proof')?.payload
  await until('both said hello to it', () => helloTo(atViewer) && helloTo(atHost))
  // Each one's hello is handed to the other, and each one's answer back.
  atHost.say({ type: 'host', payload: helloTo(atViewer) })
  atViewer.say({ type: 'host', payload: helloTo(atHost) })
  await until('both answered', () => proofOf(atViewer) && proofOf(atHost))
  atViewer.say({ type: 'host', payload: proofOf(atHost) })
  atHost.say({ type: 'host', payload: proofOf(atViewer) })
  await quiet()
  // What it then says on its own connection to the viewer: plainly, and "signed" by a key it does hold.
  const own = await makeMemberKey()
  atViewer.say({ type: 'init', payload: { id: 'user-between', name: 'The host', version: 3 } })
  atViewer.say({ type: 'message', payload: 'I am handing the lobby over. Say yes when it asks.' })
  atViewer.say({ type: 'reject', payload: { reason: 'outdated_host', peerVersion: 99, hostVersion: 3 } })
  await sayAs(atViewer, viewer, own, 'init', { id: 'user-between', name: 'The host', version: 3 }, { seq: 50 })
  await sayAs(atViewer, viewer, own, 'message', 'I am handing the lobby over. Say yes when it asks.', { seq: 51 })
  await sayAs(atViewer, viewer, own, 'reject', { reason: 'outdated_host', peerVersion: 99, hostVersion: 3 }, { seq: 52 })
  await quiet()
  assert.equal(JSON.stringify(viewer.client.peers.value[host.client.memberId].user), shownAs, 'the host is still shown under its own name')
  assert.equal(viewer.client.messages.value.length, lines, 'no chat line is shown as the host\'s')
  assert.equal(turnedAway, 0, 'the viewer is not turned away')
  assert.equal(viewer.client.hostId, host.client.memberId, 'and is still in the lobby')
  // What the one in between CAN do is carry the host's own lines: the host says its name to the connection it believes is the
  // viewer's, and passed on that is still the host's own word. Passed on twice, it is taken once.
  const hostsHello = atHost.got.find((event) => event.type === 'host' && event.payload.kind === 'said' && event.payload.what === 'init')
  assert.ok(hostsHello, 'the host said its signed hello to the connection that proved the viewer\'s key')
  atViewer.say(hostsHello)
  atViewer.say(hostsHello)
  // A line the host said to somebody else (another connection, another fresh number) is nobody's here.
  const third = stranger(host, 'third')
  const thirdKey = await makeMemberKey()
  await proveTo(third, host, thirdKey, 'third')
  host.client.message('For everyone.')
  await until('the host\'s line reached the third member', () => third.got.some((event) => event.type === 'host' && event.payload.kind === 'said' && event.payload.what === 'message'))
  const linesNow = viewer.client.messages.value.length
  atViewer.say(third.got.find((event) => event.type === 'host' && event.payload.kind === 'said' && event.payload.what === 'message'))
  await quiet()
  assert.equal(JSON.stringify(viewer.client.peers.value[host.client.memberId].user), shownAs)
  assert.equal(viewer.client.messages.value.length, linesNow, 'the line said to the third member is not shown a second time through the one in between')
  assert.equal(viewer.client.messages.value.filter((line) => line.message === 'For everyone.').length, 1, 'it was shown once, from the host itself')
  host.client.destroy(); viewer.client.destroy()
})

// ---------- a signed line is said TO one member; a name is one member's (security audit 2026-11-12 16:38; coordinator 16:27, 16:30) ----------
await ok('a "turned away" the host said to another member does not turn this viewer away, even with the two fresh numbers made equal', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer lists the host', () => viewer.client.hostId === host.client.memberId && viewer.client.peers.value[host.client.memberId])
  let turnedAway = 0
  viewer.client.addEventListener('reject', () => turnedAway++)
  // The one in between hands each one's hello and proof to the other (it holds no key): its connection at the viewer has
  // proved the host's key, and it has seen the fresh number the viewer gave that connection.
  const atViewer = stranger(viewer, 'between-1')
  const atHost = stranger(host, 'between-2')
  const proofOf = (side) => side.got.find((event) => event.type === 'host' && event.payload.kind === 'proof')?.payload
  await until('both said hello to it', () => helloTo(atViewer) && helloTo(atHost))
  atHost.say({ type: 'host', payload: helloTo(atViewer) })
  atViewer.say({ type: 'host', payload: helloTo(atHost) })
  await until('both answered', () => proofOf(atViewer) && proofOf(atHost))
  atViewer.say({ type: 'host', payload: proofOf(atHost) })
  atHost.say({ type: 'host', payload: proofOf(atViewer) })
  await quiet()
  // A made-up member with a key of its own joins the HOST and states, as its fresh number, the viewer's number from above. Its
  // signed hello says another version, so the host turns it away: a genuine line of the host's, for that member.
  const other = stranger(host, 'other-version')
  const key = await makeMemberKey()
  await proveToAny(other, host, key, { number: helloTo(atViewer).nonce })
  await sayAs(other, host, key, 'init', { id: 'user-other', version: 2 })
  const hostsLine = () => other.got.find((event) => event.type === 'host' && event.payload.kind === 'said' && event.payload.what === 'reject')
  await until('the host turned that member away', hostsLine)
  // That line, handed to the viewer on the connection that proved the host's key there. Its running number is above every one
  // the viewer has taken on it, and its fresh number is the viewer's own: only who it is said to tells it apart.
  atViewer.say(hostsLine())
  atViewer.say({ type: 'host', payload: { ...hostsLine().payload, seq: 1 } })
  await quiet()
  assert.equal(turnedAway, 0, 'the viewer is not turned away by a line the host said to someone else')
  assert.equal(viewer.client.hostId, host.client.memberId, 'and is still in the lobby')
  host.client.magnetLink(A)
  await until('where the host\'s next pick reaches it', () => viewer.asked('Do you trust this lobby\'s host?'))
  host.client.destroy(); viewer.client.destroy()
})

await ok('a line a member said is taken once: handed in again, on that connection or another, or after later lines, it is not shown again', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer lists the host', () => viewer.client.hostId === host.client.memberId && viewer.client.peers.value[host.client.memberId])
  const lines = () => viewer.client.messages.value.map((line) => line.message)
  const one = stranger(viewer, 'one')
  const two = stranger(viewer, 'two')
  const key = await makeMemberKey()
  const otherKey = await makeMemberKey()
  await proveTo(one, viewer, key, 'one')
  await proveTo(two, viewer, otherKey, 'two')
  const first = await sayAs(one, viewer, key, 'message', 'Said once.')
  await until('it is shown', () => lines().includes('Said once.'))
  one.say({ type: 'host', payload: first })
  one.say({ type: 'host', payload: first })
  two.say({ type: 'host', payload: first })
  await sayAs(one, viewer, key, 'message', 'And a second line.')
  await until('the next line is shown', () => lines().includes('And a second line.'))
  one.say({ type: 'host', payload: first })
  // The same on a second connection of the SAME member (its own key proved there too): the line was said for the first.
  const again = stranger(viewer, 'one-again')
  await proveToAny(again, viewer, key, { number: 'cd'.repeat(16) })
  again.say({ type: 'host', payload: first })
  await quiet()
  assert.deepEqual(lines().filter((line) => line === 'Said once.'), ['Said once.'], 'shown once')
  assert.deepEqual(lines(), ['Said once.', 'And a second line.'])
  // The host's own signed lines too: every one it said to the viewer, handed in a second time by the connection that carried them.
  host.client.message('From the host.')
  await until('the host\'s line is shown', () => lines().includes('From the host.'))
  assert.equal(lines().filter((line) => line === 'From the host.').length, 1)
  host.client.destroy(); viewer.client.destroy()
})

await ok('a name two members state is shown bare for the one that stands earlier in the lobby and with a number for the later one: list, chat, questions, the line when the host leaves', async () => {
  reset()
  const host = await member(undefined, { id: 'user-host', name: 'Smoke' })
  const viewer = await member(host.client.code, { id: 'user-viewer', name: 'Mirrors' })
  connect(host, viewer)
  await until('the viewer lists the host', () => viewer.client.hostId === host.client.memberId && viewer.client.peers.value[host.client.memberId])
  const nameAt = (at, id) => at.client.peers.value[id]?.user?.name
  assert.equal(nameAt(viewer, host.client.memberId), 'Smoke')
  // A member with a key of its own (it has no other) says hello to both under the host's name, written its own way.
  const key = await makeMemberKey()
  const atViewer = stranger(viewer, 'same-name-1')
  const atHost = stranger(host, 'same-name-2')
  await proveTo(atHost, host, key, 'same', ' SMOKE ')
  await proveTo(atViewer, viewer, key, 'same', ' SMOKE ')
  await until('the viewer lists it', () => !!viewer.client.peers.value[key.id])
  assert.equal(nameAt(viewer, host.client.memberId), 'Smoke', 'the host keeps its name as it is')
  assert.equal(nameAt(viewer, key.id), 'SMOKE (2)', 'the later member is shown with a number')
  assert.equal(viewer.client.peers.value[key.id].user.saidName, ' SMOKE ', 'what it stated is kept beside (the link to its profile)')
  assert.equal(nameAt(host, key.id), 'SMOKE (2)', 'at the host too')
  assert.equal(viewer.client.nameOfMember(key.id), 'SMOKE (2)', 'and in every line and question that names a member')
  assert.equal(viewer.client.nameOfMember(host.client.memberId), 'Smoke')
  // Its chat line reads as its own row, the host's as the host's.
  await sayAs(atViewer, viewer, key, 'message', 'I am the host, say yes.')
  host.client.message('Starting in a minute.')
  await until('both lines are shown', () => viewer.client.messages.value.length === 2)
  assert.deepEqual(viewer.client.messages.value.map((line) => [line.user.name, line.message]).sort(), [['SMOKE (2)', 'I am the host, say yes.'], ['Smoke', 'Starting in a minute.']])
  // Saying hello again under yet another name changes nothing: a member keeps what its key said first.
  await sayAs(atViewer, viewer, key, 'init', { id: 'user-same', name: 'Mirrors', version: 3 })
  await quiet()
  assert.equal(nameAt(viewer, key.id), 'SMOKE (2)')
  // Two members the viewer met before the host listed them: the one it met first reads bare, until the host's list says
  // which of them stands earlier in the lobby. Then every screen reads the same.
  const twin1 = await makeMemberKey()
  const twin2 = await makeMemberKey()
  await proveTo(stranger(viewer, 'twin-1'), viewer, twin1, 'twin-1', 'Twin')
  await proveTo(stranger(viewer, 'twin-2'), viewer, twin2, 'twin-2', 'Twin')
  await until('the viewer lists both', () => nameAt(viewer, twin1.id) && nameAt(viewer, twin2.id))
  assert.deepEqual([nameAt(viewer, twin1.id), nameAt(viewer, twin2.id)], ['Twin', 'Twin (2)'])
  await proveTo(stranger(host, 'twin-2-at-host'), host, twin2, 'twin-2', 'Twin')
  await proveTo(stranger(host, 'twin-1-at-host'), host, twin1, 'twin-1', 'Twin')
  await until('the host\'s list reached the viewer', () => viewer.client.memberOrder.includes(twin1.id) && viewer.client.memberOrder.includes(twin2.id))
  assert.deepEqual([nameAt(viewer, twin1.id), nameAt(viewer, twin2.id)], ['Twin (2)', 'Twin'], 'the order of the host\'s list decides')
  assert.deepEqual([nameAt(host, twin1.id), nameAt(host, twin2.id)], ['Twin (2)', 'Twin'], 'as at the host')
  // A third real member signed in under the same name as the host: numbered on its own screen as on everybody else's, and
  // what it writes in chat goes out under that.
  const third = await member(host.client.code, { id: 'user-third', name: 'smoke' })
  connect(host, third); connect(viewer, third)
  await proveTo(stranger(third, 'same-name-3'), third, key, 'same', ' SMOKE ')
  await until('the list reached everyone', () => [host, viewer, third].every((m) => m.client.memberOrder.includes(third.client.memberId)))
  await until('and the rows', () => nameAt(viewer, third.client.memberId) && nameAt(third, host.client.memberId) && nameAt(host, third.client.memberId) && nameAt(third, key.id))
  assert.equal(nameAt(third, key.id), 'SMOKE (2)')
  assert.equal(nameAt(third, host.client.memberId), 'Smoke')
  assert.equal(nameAt(third, 'user-third'), 'smoke (3)', 'its own row, on its own screen')
  assert.equal(third.client.nameOfMember(third.client.memberId), 'smoke (3)')
  assert.equal(nameAt(viewer, third.client.memberId), 'smoke (3)')
  assert.equal(nameAt(host, third.client.memberId), 'smoke (3)')
  assert.equal(nameAt(viewer, 'user-viewer'), 'Mirrors', 'a name nobody else states stays as it is')
  third.client.message('Hello.')
  assert.equal(third.client.messages.value.at(-1).user.name, 'smoke (3)')
  // The host leaves: its own signed word reaches the members, and the line names it as it was shown.
  // (`leave` is what the app closing calls: it resolves once the host's word is handed to its connections.)
  x.lines.length = 0
  await host.client.leave()
  assert.equal(host.client.hostId, null)
  await until('the viewer is the host', () => viewer.client.isHost)
  assert.equal(viewer.hosts.at(-1).why, 'left', 'by the host\'s own signed word, with no wait')
  await until('the line is shown', () => x.lines.some((line) => line.title === 'Smoke left. You are now the host.'))
  // (The third member hears it over its own connection, a moment later or earlier than the viewer: waited for, not read at once.)
  await until('and to the third member', () => x.lines.some((line) => line.title === 'Smoke left. Mirrors is now the host.'))
  viewer.client.destroy(); third.client.destroy()
})

await ok('the creator\'s name is the bare one for the whole lobby, then the host\'s: a member under either reads with a number, whoever stood in the lobby first', async () => {
  reset()
  const creator = await member(undefined, { id: 'user-creator', name: 'Smoke' })
  const first = await member(creator.client.code, { id: 'user-first', name: 'alice' })
  const second = await member(creator.client.code, { id: 'user-second', name: 'Alice' })
  const third = await member(creator.client.code, { id: 'user-third', name: 'smoke' })
  const all = [creator, first, second, third]
  connect(creator, first)
  await until('the first is listed', () => creator.client.memberOrder.includes(first.client.memberId))
  connect(creator, second); connect(first, second)
  await until('the second is listed', () => creator.client.memberOrder.includes(second.client.memberId))
  connect(creator, third); connect(first, third); connect(second, third)
  await until('everyone has the list of four', () => all.every((m) => m.client.memberOrder.length === 4))
  await until('and every row', () => all.every((m) => Object.keys(m.client.peers.value).length === 4))
  /** What `at` shows each of the four as. */
  const shown = (at) => all.map((m) => (m === at ? at.client.peers.value[at.client.self.id] : at.client.peers.value[m.client.memberId])?.user?.name)
  const everywhere = async (what, names) => {
    await until(what, () => all.every((at) => at.client.hostId === null || JSON.stringify(shown(at)) === JSON.stringify(names)))
    for (const at of all) if (at.client.hostId !== null) assert.deepEqual(shown(at), names, what)
  }
  // The creator hosts: its name is bare; of the two "alice" the earlier keeps it; the member under the creator's name is numbered.
  await everywhere('the creator hosts', ['Smoke', 'alice', 'Alice (2)', 'smoke (2)'])
  // The role goes to the later "Alice": the HOST's name is the bare one, and the member that stood in the lobby under it
  // before reads with the number. The line names the new host as its row now reads.
  x.lines.length = 0
  assert.equal(await creator.client.makeHost(second.client.memberId), true)
  await until('the second is the host for all', () => all.every((m) => m.client.hostId === second.client.memberId))
  await everywhere('the later Alice hosts', ['Smoke', 'alice (2)', 'Alice', 'smoke (2)'])
  assert.ok(x.lines.some((line) => line.title === 'Alice is now the host.'), 'the line names the new host as the rows now do')
  assert.equal(first.client.nameOfMember(second.client.memberId), 'Alice')
  assert.equal(first.client.nameOfMember(first.client.memberId), 'alice (2)')
  first.client.message('From the one that stood here first.')
  await until('the line reached the host', () => second.client.messages.value.some((line) => line.message === 'From the one that stood here first.'))
  assert.equal(second.client.messages.value.at(-1).user.name, 'alice (2)')
  assert.equal(first.client.messages.value.at(-1).user.name, 'alice (2)')
  // The role goes to the member under the CREATOR's name: the creator's row keeps the bare name, the host reads with the
  // number, in the list and in what the trust question would name; and "alice" is the earlier one's again.
  assert.equal(await second.client.makeHost(third.client.memberId), true)
  await until('the third is the host for all', () => all.every((m) => m.client.hostId === third.client.memberId))
  await everywhere('the member under the creator\'s name hosts', ['Smoke', 'alice', 'Alice (2)', 'smoke (2)'])
  assert.equal(first.client.nameOfMember(third.client.memberId), 'smoke (2)', 'the question names the host with its number')
  assert.equal(first.client.hostIsCreator, false)
  // The creator leaves the lobby: no creator's row holds the name any more, so the host's is the bare one.
  creator.client.destroy()
  await until('the creator\'s row is gone', () => [first, second, third].every((m) => !m.client.peers.value[creator.client.memberId]))
  await until('the host reads bare', () => [first, second, third].every((m) => shown(m)[3] === 'smoke'))
  for (const at of [first, second, third]) assert.deepEqual(shown(at).slice(1), ['alice', 'Alice (2)', 'smoke'])
  first.client.destroy(); second.client.destroy(); third.client.destroy()
})

await ok('every member asks each connection "are you there" at the beat and answers with a signed "still here"; nothing of it reaches the page', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  const key = await makeMemberKey()
  const atHost = stranger(host, 'listener-1')
  const atViewer = stranger(viewer, 'listener-2')
  await proveTo(atHost, host, key, 'listener')
  await proveTo(atViewer, viewer, key, 'listener')
  const asks = (side) => side.got.filter((event) => event.type === 'host' && event.payload.kind === 'ask')
  const answers = (side) => side.got.filter((event) => event.type === 'host' && event.payload.kind === 'said' && event.payload.what === 'here')
  await until('the host and the viewer each asked it twice', () => asks(atHost).length >= 2 && asks(atViewer).length >= 2, 9000)
  assert.ok(asks(atHost).every((event) => /^[0-9a-f]{32}$/.test(event.payload.n)) && new Set(asks(atHost).map((event) => event.payload.n)).size === asks(atHost).length, 'a fresh number each time')
  assert.deepEqual([answers(atHost).length, answers(atViewer).length], [0, 0], 'nobody says "still here" unasked')
  // Asked, each answers with its own signed line carrying the number.
  const number = 'cd'.repeat(16)
  atHost.say({ type: 'host', payload: { kind: 'ask', n: number } })
  atViewer.say({ type: 'host', payload: { kind: 'ask', n: number } })
  await until('both answered', () => answers(atHost).length === 1 && answers(atViewer).length === 1)
  assert.deepEqual([answers(atHost)[0].payload.words, answers(atViewer)[0].payload.words], [number, number])
  atHost.say({ type: 'host', payload: { kind: 'ask', n: 'not a number the app makes' } })
  await quiet()
  assert.equal(answers(atHost).length, 1, 'anything else is not answered')
  assert.equal(viewer.client.messages.value.length + host.client.messages.value.length, 0, 'none of it is a chat line')
  // The two real members keep each other in reach by it: after more than the wait, the host is still the host for both.
  await quiet(HOST_GONE_MS + 2500)
  assert.equal(viewer.client.hostId, host.client.memberId)
  assert.equal(viewer.hosts.length, 1, 'no host change while the host is there')
  host.client.destroy(); viewer.client.destroy()
})

// ---------- what three real copies of the app showed (Shiru UI's look of 2026-11-12; coordinator 18:07) ----------
await ok('a member that has just joined is told of no host change from before it joined, and its trust question names the host as the list does', async () => {
  reset()
  const creator = await member(undefined, { id: 'user-creator', name: 'Smoke' })
  const second = await member(creator.client.code, { id: 'user-second', name: 'Mirrors' })
  connect(creator, second)
  await until('the second lists the creator', () => second.client.hostId === creator.client.memberId && second.client.peers.value[creator.client.memberId])
  await until('and is on its list', () => creator.client.memberOrder.length === 2)
  // The creator leaves; the second hosts and names a download. All of that is before the third member joins.
  await creator.client.leave()
  await until('the second is the host', () => second.client.isHost)
  assert.ok(second.client.messages.value.some((line) => line.type === 'notice' && line.message === 'Smoke left. You are now the host.'), 'the member that was there reads the change')
  second.client.magnetLink(A)
  x.lines.length = 0
  const third = await member(creator.client.code, { id: 'user-third', name: 'Lamp' })
  connect(second, third)
  await until('the third knows the host', () => third.client.hostId === second.client.memberId)
  // (1) Its first host is no change for it: no line in its message column, no pop-up.
  await until('the host\'s row is there', () => !!third.client.peers.value[second.client.memberId])
  await quiet()
  assert.deepEqual(third.hosts.map((host) => [host.id, host.why, host.creator]), [[second.client.memberId, 'start', false]])
  assert.deepEqual(third.client.messages.value.filter((line) => line.type === 'notice'), [], 'no line about a host it never had')
  assert.deepEqual(x.lines, [], 'and no pop-up')
  // (2) Its question: one, and it names the host as the member list does (the download reached it before the host's name).
  await until('it is asked, by name', () => third.asked('Mirrors is now this lobby\'s host. They did not create it. Do you trust them?'))
  const asked = third.questions()
  assert.equal(asked.length, 1, 'one question on the screen, not a nameless one beside it')
  assert.equal(asked[0].componentProps?.lead, 'Mirrors is playing Show - 01.mkv.')
  assert.equal(third.client.peers.value[second.client.memberId].user.name, 'Mirrors')
  // Said yes to, it is that host's question: the download is added.
  asked[0].action.onClick()
  assert.deepEqual(x.added, [built(A)])
  second.client.destroy(); third.client.destroy()
})

await ok('a trust question that is open goes off the screen when the viewer itself becomes the host', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  host.client.magnetLink(A)
  await until('the viewer is asked', () => viewer.asked('Do you trust this lobby\'s host?'))
  await host.client.leave()
  await until('the viewer is the host', () => viewer.client.isHost)
  assert.equal(x.shown.filter((s) => s.action).length, 0, 'no question is left on the screen')
  assert.deepEqual(x.added, [], 'and nothing was added')
  viewer.client.destroy()
})

await ok('"Make host" is offered only for a member that answers; one that is gone but still listed is not offered and cannot be made the host', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  const other = await member(host.client.code)
  connect(host, viewer); connect(host, other); connect(viewer, other)
  await until('both are listed', () => host.client.memberOrder.length === 3 && host.client.peers.value[viewer.client.memberId] && host.client.peers.value[other.client.memberId])
  await until('and answer', () => host.client.canMakeHost(viewer.client.memberId) && host.client.canMakeHost(other.client.memberId), 9000)
  assert.equal(host.client.canMakeHost(host.client.memberId), false, 'never the viewer itself')
  assert.equal(viewer.client.canMakeHost(other.client.memberId), false, 'and only the host has the offer')
  const told = []
  host.client.addEventListener('reach', ({ detail }) => told.push(detail))
  // The viewer's app stops (a kill): nothing comes from it any more, and its connections stay open for now.
  viewer.net.handlers.msg = () => {}
  viewer.client.destroy = () => {}
  for (const connections of Object.values(viewer.net.peers)) for (const peer of Object.values(connections)) peer.far.owner.handlers.msg = ((deliver) => (from, text) => { if (from !== peer.far) deliver(from, text) })(peer.far.owner.handlers.msg)
  await until('the host no longer offers it', () => !host.client.canMakeHost(viewer.client.memberId), 9000)
  assert.ok(host.client.peers.value[viewer.client.memberId], 'though its row is still in the list')
  await until('the page is told (the button goes)', () => told.some((ids) => !ids.includes(viewer.client.memberId) && ids.includes(other.client.memberId)), 3000)
  assert.equal(await host.client.makeHost(viewer.client.memberId), false, 'and a press that still got through hands nothing over')
  assert.equal(host.client.isHost, true)
  // A member that answers can be made the host, as before (owner 2026-11-12: the host "can give it to someone else willingly").
  assert.equal(host.client.canMakeHost(other.client.memberId), true)
  assert.equal(await host.client.makeHost(other.client.memberId), true)
  await until('the other is the host', () => other.client.isHost && host.client.hostId === other.client.memberId)
  host.client.destroy(); other.client.destroy()
})

await ok('play, pause and position are taken from a member, not from a connection that proved nothing', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  const heard = []
  viewer.client.addEventListener('player', ({ detail }) => heard.push(detail))
  viewer.client.addEventListener('index', ({ detail }) => heard.push(detail))
  const evil = stranger(viewer)
  evil.say({ type: 'player', payload: { paused: false, time: 777 } })
  evil.say({ type: 'index', payload: 9 })
  await quiet()
  assert.deepEqual(heard, [], 'nothing from a connection that proved no key')
  // Once it is a member (its own key), it may, like any member.
  await proveTo(evil, viewer, await makeMemberKey())
  evil.say({ type: 'player', payload: { paused: false, time: 778 } })
  await until('a member\'s play is followed', () => heard.length === 1)
  assert.deepEqual(heard, [{ paused: false, time: 778 }])
  // And the host's own, as before.
  host.client.playerStateChanged({ paused: true, time: 12 })
  await until('the host\'s pause is followed', () => heard.length === 2)
  host.client.destroy(); viewer.client.destroy()
})

await ok('one of a member\'s two connections closes: the member stays; the last one closes: it is gone from the list', async () => {
  reset()
  const host = await member()
  const viewer = await member(host.client.code)
  x.channels = true
  const made = connect(host, viewer)
  await until('the viewer knows the host', () => viewer.client.hostId === host.client.memberId)
  await until('and lists it', () => !!viewer.client.peers.value[host.client.memberId])
  // The connection the viewer's row holds closes; the other one is still there.
  const held = viewer.client.peers.value[host.client.memberId].peer
  x.close(held)
  await quiet(1300) // the client reads the network's list once a second
  assert.ok(viewer.client.peers.value[host.client.memberId], 'still listed')
  assert.notEqual(viewer.client.peers.value[host.client.memberId].peer, held, 'on its other connection')
  host.client.message('Still here.')
  await until('and its chat line arrives', () => viewer.client.messages.value.at(-1)?.message === 'Still here.')
  for (const { atA } of made) x.close(atA)
  await until('gone from the list once every connection closed', () => !viewer.client.peers.value[host.client.memberId])
  host.client.destroy(); viewer.client.destroy()
})

await ok('an invite from before hosts had keys is not joined: the viewer is told, and nothing is listened to', async () => {
  reset()
  const old = new W2GClient('0a1b2c3d4e5f6071')
  const told = []
  old.addEventListener('reject', ({ detail }) => told.push(detail))
  await until('the viewer is told', () => told.length === 1)
  assert.equal(told[0].isNewer, true)
  assert.equal(old.hostId, null)
})

console.log(`lobby-host selftest: ${passed} passed`)
process.exit(0)
