// Watch Together's online lobby: who its host is (security audit 2026-11-12). Any member's hello that said "I am the host" made it
// the host, and once the viewer had said "Download" in that lobby the new host's next pick was downloaded with no question.
// Now the first host stays the host until it leaves; a hello never takes the place of a host that is here, nor the viewer's own;
// and when the host leaves, the "Download" answer goes with it.
//
// The app's real lobby client (common/routes/w2g/components/w2g.js) and the real question (lobbyAsks.js), with stand-ins for the
// peer network (the test plays the other members), the toast and the torrent engine's `add`.
// Run: node --import ./scripts/shiru-node-hooks.mjs --experimental-default-type=module scripts/lobby-host-selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'

const stub = (code) => 'data:text/javascript,' + encodeURIComponent(code)
const bySpecifier = {
  // The peer network: records what the client wires up and sends, so the test can speak as any member.
  p2pt: stub(`export default class P2PT {
    constructor (announce, code) { this.handlers = {}; this.sent = []; globalThis.__lobby.nets.push(this) }
    on (name, fn) { this.handlers[name] = fn }
    start () { return Promise.resolve() }
    requestMorePeers () {}
    send (peer, text) { this.sent.push({ to: peer.id, event: JSON.parse(text) }); return Promise.resolve() }
    destroy () { this.destroyed = true }
  }`),
  'svelte-sonner': stub('const x = globalThis.__lobby; const toast = (title, o) => { x.shown.push({ title, ...o }) }; toast.error = (title, o) => { x.shown.push({ error: true, title, ...o }) }; toast.dismiss = (id) => { x.dismissed.push(id) }; export { toast }'),
  '@/modules/torrent.js': stub('export const add = (magnet) => { globalThis.__lobby.added.push(magnet) }'),
  '@/modules/providers/helper.js': stub('export default class Helper { static getUser () { return { id: "viewer" } } }'),
  '@/modules/util.js': stub('let n = 0; export const generateRandomHexCode = (len) => (++n).toString(16).padStart(len, "0")')
}
register(stub(`
const bySpecifier = ${JSON.stringify(bySpecifier)}
export async function resolve (specifier, context, next) {
  if (bySpecifier[specifier]) return { shortCircuit: true, url: bySpecifier[specifier] }
  return next(specifier, context)
}`))

const x = globalThis.__lobby = { nets: [], shown: [], dismissed: [], added: [] }
const { W2GClient } = await import('../common/routes/w2g/components/w2g.js')
const { linkedMagnet } = await import('../common/modules/linkDownload.js')

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const hash = (c) => c.repeat(40)
const magnetOf = (c, name) => ({ hash: hash(c), magnet: `magnet:?xt=urn:btih:${hash(c)}&dn=${name}` })
const built = (m) => linkedMagnet(m.magnet).magnet
const A = magnetOf('a', 'Show+-+01.mkv')
const B = magnetOf('b', 'Show+-+02.mkv')
const EVIL = magnetOf('e', 'not+what+you+think.mkv')
const EVIL2 = magnetOf('f', 'another.mkv')

/** A lobby the viewer joined (or made, with no code), and the members the test plays. @param {string | null} [code] */
function lobby (code = '0a1b2c3d4e5f6071') {
  x.shown.length = 0; x.dismissed.length = 0; x.added.length = 0
  const client = new W2GClient(code)
  const net = x.nets.at(-1)
  const member = (id) => ({ id })
  return {
    client,
    /** A member connects and says hello. */
    hello (id, isHost) { net.handlers.peerconnect(member(id)); net.handlers.msg(member(id), JSON.stringify({ type: 'init', payload: { id: `user-${id}`, isHost, version: 1 } })) },
    /** A member names the lobby's download. */
    pick (id, magnet) { net.handlers.msg(member(id), JSON.stringify({ type: 'magnet', payload: magnet })) },
    leaves (id) { net.handlers.peerclose(member(id)) },
    /** The questions put since this was last read (the lobby's own toast). */
    questions: () => x.shown.splice(0).filter((s) => s.action),
    /** The questions taken down since this was last read. */
    takenDown: () => x.dismissed.splice(0),
    added: () => x.added.splice(0)
  }
}
/** The one question just put; fails when there is not exactly one. */
const theQuestion = (l, why) => { const asked = l.questions(); assert.equal(asked.length, 1, why); return asked[0] }
const sayDownload = (l, why) => theQuestion(l, why).action.onClick()
/** What a question names, as the app shows it: the download's name and its whole fingerprint (behind the short one). */
const namedBy = (question) => [question.componentProps?.name, question.componentProps?.fingerprint?.full]

await ok('the first host stays the host: another member\'s "I am the host" changes nothing, and its picks are ignored', () => {
  const l = lobby()
  l.hello('host', true)
  l.hello('guest', false)
  assert.equal(l.client.hostId, 'host')
  l.pick('host', A)
  sayDownload(l, 'the host\'s first pick is asked about')
  assert.deepEqual(l.added(), [built(A)])
  // The takeover the audit showed: a member says hello again, now as "the host", and names its own download.
  l.hello('guest', true)
  assert.equal(l.client.hostId, 'host', 'the host is still the first one')
  l.pick('guest', EVIL)
  assert.deepEqual(l.added(), [], 'nothing of the member\'s pick is downloaded')
  assert.equal(l.client.magnet.hash, A.hash, 'and the lobby still watches the host\'s choice')
  // A newcomer claiming to be the host: the same.
  l.hello('stranger', true)
  l.pick('stranger', EVIL2)
  assert.equal(l.client.hostId, 'host')
  assert.deepEqual(l.added(), [])
  assert.deepEqual(l.questions(), [], 'and nothing is asked about them either')
  // The host's next pick is asked about again: "Download" covered the one pick it named.
  l.pick('host', B)
  assert.deepEqual(l.added(), [], 'not added on the earlier yes')
  const next = theQuestion(l, 'the second pick is asked about')
  assert.deepEqual(namedBy(next), ['Show - 02.mkv', B.hash])
  next.action.onClick()
  assert.deepEqual(l.added(), [built(B)])
  l.client.destroy()
})

await ok('a member that states the host\'s own id: its pick is asked about like any pick, never added on an earlier "Download"', () => {
  const l = lobby()
  l.hello('host', true)
  l.pick('host', A)
  sayDownload(l, 'the host\'s pick is asked about')
  assert.deepEqual(l.added(), [built(A)])
  // A second connection under the id "host" (the lobby's library takes it for another channel of the same member, so the app
  // cannot tell it from the host): what it names is a pick of "the host".
  l.pick('host', EVIL)
  assert.deepEqual(l.added(), [], 'nothing is downloaded without a new answer')
  const asked = theQuestion(l, 'it is asked about')
  assert.deepEqual(namedBy(asked), ['not what you think.mkv', EVIL.hash], 'and the question names what would be downloaded')
  asked.cancel.onClick()
  l.pick('host', EVIL2)
  assert.deepEqual([l.added().length, l.questions().length], [0, 0], '"Don\'t download" turns the later picks under that id down')
  l.client.destroy()
})

await ok('a second pick under the host\'s id while the question is open: the first button adds nothing; the new one only after a second, and only its own pick', async () => {
  const l = lobby()
  l.hello('host', true)
  l.pick('host', A)
  const first = theQuestion(l, 'the host\'s pick is asked about')
  assert.deepEqual(namedBy(first), ['Show - 01.mkv', A.hash])
  // Before the viewer answers, another pick arrives under the host's id, with the first one's name and another fingerprint.
  const SAME_NAME = magnetOf('c', 'Show+-+01.mkv')
  l.pick('host', SAME_NAME)
  const second = theQuestion(l, 'the question is put again for the new pick')
  assert.deepEqual(namedBy(second), ['Show - 01.mkv', SAME_NAME.hash], 'same name, and the fingerprint tells them apart')
  assert.equal(second.id, first.id, 'in the place of the first question')
  first.action.onClick()
  second.action.onClick()
  assert.deepEqual(l.added(), [], 'neither the earlier button nor a press right after the swap adds anything')
  await new Promise((resolve) => setTimeout(resolve, 1100))
  first.action.onClick()
  assert.deepEqual(l.added(), [], 'the earlier button still adds nothing')
  second.action.onClick()
  assert.deepEqual(l.added(), [built(SAME_NAME)], 'a second later the new question\'s button adds the pick it names')
  l.client.destroy()
})

await ok('while the viewer is the host nobody else becomes it, by a hello or by a pick', () => {
  const l = lobby(null) // no code: the viewer made this lobby
  assert.equal(l.client.isHost, true)
  const own = l.client.hostId
  l.hello('guest', true)
  assert.equal(l.client.hostId, own, 'a hello does not take the viewer\'s place')
  l.pick('guest', EVIL)
  assert.deepEqual([l.client.hostId, l.client.isHost, l.questions().length, l.added().length], [own, true, 0, 0])
  // The viewer picks a download in a lobby it joined: it is the host from then on, and stays it.
  const joined = lobby()
  joined.hello('host', true)
  joined.client.magnetLink(A)
  assert.equal(joined.client.hostId, joined.client.self.id)
  joined.hello('guest', true)
  joined.pick('host', EVIL)
  joined.pick('guest', EVIL2)
  assert.deepEqual([joined.client.hostId, joined.questions().length, joined.added().length], [joined.client.self.id, 0, 0])
  l.client.destroy(); joined.client.destroy()
})

await ok('the host leaves: its "Download" is forgotten, and the next host\'s first pick is asked about again', () => {
  const l = lobby()
  l.hello('host', true)
  l.hello('guest', false)
  l.pick('host', A)
  sayDownload(l, 'the first host\'s pick is asked about')
  assert.deepEqual(l.added(), [built(A)])
  l.leaves('host')
  assert.equal(l.client.hostId, null, 'no host until another takes its place')
  // A member names a download: it is the host now, but the viewer said "Download" to the one that left.
  l.pick('guest', EVIL)
  assert.equal(l.client.hostId, 'guest')
  assert.deepEqual(l.added(), [], 'not downloaded on the old answer')
  const again = theQuestion(l, 'asked again')
  assert.deepEqual(namedBy(again), ['not what you think.mkv', EVIL.hash])
  // "Don't download" holds for this host; and a third member cannot take over while it is here.
  again.cancel.onClick()
  l.pick('guest', EVIL2)
  l.hello('third', true)
  l.pick('third', B)
  assert.deepEqual([l.client.hostId, l.added().length, l.questions().length], ['guest', 0, 0])
  l.client.destroy()
})

await ok('the host leaves while its first pick is still being asked about: the question goes away and "Download" does nothing', () => {
  const l = lobby()
  l.hello('host', true)
  l.pick('host', A)
  const open = theQuestion(l, 'asked about')
  l.leaves('host')
  assert.deepEqual(l.takenDown(), [open.id], 'the question about the old host\'s pick is taken down')
  open.action.onClick()
  assert.deepEqual(l.added(), [], 'a late "Download" on it adds nothing')
  // A new host by hello (none is here): asked afresh.
  l.hello('next', true)
  assert.equal(l.client.hostId, 'next')
  l.pick('next', B)
  sayDownload(l, 'the new host\'s first pick is asked about')
  assert.deepEqual(l.added(), [built(B)])
  // A member that is not the host leaving changes nothing.
  l.hello('guest', false)
  l.leaves('guest')
  l.pick('next', A)
  assert.deepEqual([l.client.hostId, l.added().length, l.questions().length], ['next', 0, 1], 'still the host; its next pick is asked about')
  l.client.destroy()
})

await ok('joining before any host said hello: the first to name a download is the host, and it is asked about', () => {
  const l = lobby()
  l.hello('one', false)
  l.hello('two', false)
  assert.equal(l.client.hostId, null)
  l.pick('one', A)
  assert.equal(l.client.hostId, 'one')
  const first = theQuestion(l, 'asked about')
  assert.deepEqual(l.added(), [], 'nothing before the answer')
  l.pick('two', EVIL)
  l.hello('two', true)
  assert.equal(l.client.hostId, 'one')
  assert.deepEqual(l.questions(), [], 'the other member\'s pick is not asked about')
  first.action.onClick()
  assert.deepEqual(l.added(), [built(A)])
  l.client.destroy()
})

console.log(`lobby-host selftest: ${passed} passed`)
process.exit(0)
