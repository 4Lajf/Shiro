// Watch Together's online lobby asks before it joins from an outside link and before it adds what the host names (security
// audit 2026-11-11, second pass, row 25). The real functions, with a stand-in for the app's toast; and the main process, driven
// with a stand-in for Electron, says which invites the viewer pasted inside the app.
// Run: node --experimental-default-type=module common/modules/lobbyAsks.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { lobbyCode, askLobbyJoin, makeLobbyDownloads, SWAPPED_QUESTION_DEAD_MS } from './lobbyAsks.js'
import { linkedMagnet } from './linkDownload.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const HASH = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a'
const OTHER = '0123456789abcdef0123456789abcdef01234567'
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=%5BGroup%5D+Show+-+05.mkv&tr=udp%3A%2F%2Ftracker.example.org%3A1337`
const MAGNET2 = `magnet:?xt=urn:btih:${OTHER}&dn=Show+-+06.mkv`
// What is added is the link built anew from the host's (same fingerprint, name and trackers), never the host's own text.
const BUILT = linkedMagnet(MAGNET).magnet
const BUILT2 = linkedMagnet(MAGNET2).magnet
const CODE = '0a1b2c3d4e5f6071'

/** A stand-in for the app's toast that records what was shown and what was taken down. */
function display () {
  const shown = []
  const dismissed = []
  const show = (title, options) => { shown.push({ title, ...options }) }
  show.error = (title, options) => { shown.push({ error: true, title, ...options }) }
  show.dismiss = (id) => { dismissed.push(id) }
  return { show, shown, dismissed }
}

await ok('a lobby code is letters and digits; anything else is no code', () => {
  assert.equal(lobbyCode(CODE), CODE)
  assert.equal(lobbyCode(`${CODE}/`), CODE, 'the slash some systems add')
  for (const text of ['', 'abc', '../../etc/passwd', 'https://evil.example/', `${CODE} x`, `${CODE}?a=b`, 'x'.repeat(65), null, undefined, 42, { syncplay: true }]) assert.equal(lobbyCode(text), '', String(text))
})

await ok('a lobby link opened outside the app asks, and joins only on "Join"', () => {
  const { show, shown } = display()
  const joined = []
  assert.equal(askLobbyJoin(CODE, { join: (code) => joined.push(code), show }), 'asked')
  assert.equal(shown.length, 1)
  assert.equal(shown[0].title, 'Join this lobby?')
  assert.ok(shown[0].description.includes(CODE), 'the question names the lobby')
  assert.deepEqual(joined, [], 'asking joins nothing')
  shown[0].cancel.onClick()
  assert.deepEqual(joined, [], 'declining joins nothing')
  shown[0].action.onClick()
  assert.deepEqual(joined, [CODE])
})

await ok('an invite the viewer pasted inside the app joins at once; an unmarked one is asked about', () => {
  const { show, shown } = display()
  const joined = []
  assert.equal(askLobbyJoin(CODE, { fromApp: true, join: (code) => joined.push(code), show }), 'joined')
  assert.deepEqual(joined, [CODE])
  assert.equal(shown.length, 0)
  for (const mark of [undefined, false, 'true', 1]) assert.equal(askLobbyJoin(CODE, { fromApp: mark, join: (code) => joined.push(code), show }), 'asked', `mark ${String(mark)}`)
  assert.deepEqual(joined, [CODE], 'only the exact mark skips the question')
})

await ok('a link with no lobby code joins nothing and says so', () => {
  const { show, shown } = display()
  const joined = []
  assert.equal(askLobbyJoin('../../x', { join: (code) => joined.push(code), show }), 'refused')
  assert.equal(askLobbyJoin('https://evil.example/', { fromApp: true, join: (code) => joined.push(code), show }), 'refused')
  assert.deepEqual(joined, [])
  assert.equal(shown.length, 2)
  assert.ok(shown.every((toast) => toast.error && !toast.action))
})

await ok('the host\'s first download is asked about; nothing is added before the answer', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  assert.equal(lobby.offer(MAGNET), 'asked')
  assert.deepEqual(added, [])
  assert.equal(shown.length, 1)
  assert.equal(shown[0].title, 'Download what this lobby is watching?')
  assert.match(shown[0].description, /^\[Group\] Show - 05\.mkv\. /, 'the question names the download')
  assert.equal(shown[0].duration, Infinity, 'it stays until answered')
  // A link with no name: the fingerprint in the form a person can compare, never all 40 characters.
  const bare = display()
  makeLobbyDownloads({ add: () => {}, show: bare.show }).offer(`magnet:?xt=urn:btih:${HASH}`)
  assert.equal(bare.shown[0].description, `Fingerprint ${HASH.slice(0, 8)}…${HASH.slice(-4)}. The lobby's host chose it. "Don't download" also turns down what this host picks next.`)
})

await ok('"Download" adds that one pick; the host\'s next pick is asked about again, naming the new download', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.offer(MAGNET)
  shown[0].action.onClick()
  assert.deepEqual(added, [BUILT])
  // The next pick (the host's, or a member's who states the host's id: the lobby cannot tell them apart) is not covered by that yes.
  assert.equal(lobby.offer(MAGNET2), 'asked')
  assert.deepEqual(added, [BUILT], 'nothing added on the earlier answer')
  assert.equal(shown.length, 2)
  assert.match(shown[1].description, /^Show - 06\.mkv\. /, 'the question names the new download')
  shown[0].action.onClick()
  assert.deepEqual(added, [BUILT], 'the earlier question\'s button adds nothing more')
  shown[1].action.onClick()
  assert.deepEqual(added, [BUILT, BUILT2], 'the new question\'s own button adds the pick it names')
  shown[1].action.onClick()
  assert.deepEqual(added, [BUILT, BUILT2], 'a second press adds nothing more')
  // And the one after that asks again too.
  assert.equal(lobby.offer(MAGNET), 'asked')
  assert.equal(shown.length, 3)
  assert.deepEqual(added, [BUILT, BUILT2])
  assert.ok(!/covers what the host picks next/.test(shown[2].description), 'the question no longer promises to cover later picks')
})

await ok('"Don\'t download" refuses this lobby\'s downloads, now and later, without asking again', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.offer(MAGNET)
  shown[0].cancel.onClick()
  assert.equal(lobby.offer(MAGNET2), 'declined')
  shown[0].action.onClick()
  assert.deepEqual(added, [])
  assert.equal(shown.length, 1)
})

await ok('closing the question counts as "Don\'t download"', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.offer(MAGNET)
  shown[0].onDismiss()
  assert.equal(lobby.offer(MAGNET), 'declined')
  assert.deepEqual(added, [])
})

await ok('only a magnet link with a fingerprint is taken from a host, asked or not', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  for (const text of ['https://evil.example/x.torrent', 'C:\\Users\\me\\x.torrent', '\\\\evil.example\\share\\x.torrent', HASH, 'magnet:?dn=name-only', '', null, undefined, { magnet: MAGNET }]) {
    assert.equal(lobby.offer(text), 'refused', String(text))
  }
  assert.equal(shown.length, 0, 'no question for what can never be added')
  lobby.offer(MAGNET)
  shown[0].action.onClick()
  assert.equal(lobby.offer('https://evil.example/x.torrent'), 'refused', 'also after the viewer agreed')
  assert.deepEqual(added, [BUILT])
})

await ok('the question shows the download\'s fingerprint: short in its text, whole behind it', () => {
  const { show, shown } = display()
  const lobby = makeLobbyDownloads({ add: () => {}, show })
  lobby.offer(MAGNET)
  assert.equal(shown[0].description, `[Group] Show - 05.mkv. Fingerprint ${HASH.slice(0, 8)}…${HASH.slice(-4)}. The lobby's host chose it. "Don't download" also turns down what this host picks next.`)
  assert.deepEqual(shown[0].fingerprint, { short: `${HASH.slice(0, 8)}…${HASH.slice(-4)}`, full: HASH, shown: `${HASH.slice(0, 8)}…${HASH.slice(-4)}` })
  assert.equal(shown[0].name, '[Group] Show - 05.mkv')
  assert.match(shown[0].ending, /^The lobby's host chose it\. /)
  // A pick with no name: the fingerprint alone. With the app's "Show Error Details" on, the whole fingerprint is written out.
  const bare = makeLobbyDownloads({ add: () => {}, show, details: () => true })
  bare.offer(`magnet:?xt=urn:btih:${OTHER}`)
  assert.ok(shown[1].description.startsWith(`Fingerprint ${OTHER}. `), shown[1].description)
  assert.equal(shown[1].fingerprint.shown, OTHER)
})

await ok('a second pick while the question is open: "Download" adds the pick its own question was shown for, never the later one', () => {
  // The audit's case: the question names aaaa "Show - 05"; before the answer another pick arrives under the host's id.
  for (const [what, second] of [['under the same name', `magnet:?xt=urn:btih:${OTHER}&dn=%5BGroup%5D+Show+-+05.mkv`], ['under another name', MAGNET2]]) {
    const { show, shown } = display()
    const added = []
    let time = 10_000
    const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show, now: () => time })
    lobby.offer(MAGNET)
    const first = shown[0]
    time += 5_000
    lobby.offer(second)
    assert.equal(shown.length, 2, what)
    assert.equal(shown[0].id, shown[1].id, 'the same question, replaced in place')
    assert.equal(shown[1].fingerprint.full, OTHER, `${what}: the new question shows the new fingerprint`)
    assert.notEqual(shown[1].description, first.description, `${what}: its words changed`)
    // The button the viewer was looking at (the first question's) adds nothing now: not its own pick, not the later one.
    first.action.onClick()
    time += 60_000
    first.action.onClick()
    assert.deepEqual(added, [], `${what}: the earlier button adds nothing`)
    // The new question's own button adds the new pick, and only that.
    shown[1].action.onClick()
    assert.deepEqual(added, [linkedMagnet(second).magnet], what)
  }
})

await ok('for a second after the question changed its "Download" does nothing; after that it adds the pick it names', () => {
  const { show, shown } = display()
  const added = []
  let time = 50_000
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show, now: () => time })
  lobby.offer(MAGNET)
  time += 3_000
  lobby.offer(MAGNET2)
  // A press that was on its way to the earlier words lands on the new question.
  for (const after of [0, 200, 999]) {
    time = 53_000 + after
    shown[1].action.onClick()
    assert.deepEqual(added, [], `${after} ms after the swap: nothing`)
  }
  time = 53_000 + SWAPPED_QUESTION_DEAD_MS
  shown[1].action.onClick()
  assert.deepEqual(added, [BUILT2], 'a second later the same button adds the pick its question names')
  // A first question (nothing was replaced) answers at once.
  const fresh = display()
  const quick = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show: fresh.show, now: () => time })
  quick.offer(MAGNET)
  fresh.shown[0].action.onClick()
  assert.deepEqual(added, [BUILT2, BUILT])
  // "Don't download" on a swapped question is taken at once: turning a download down needs no wait.
  const third = display()
  const careful = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show: third.show, now: () => time })
  careful.offer(MAGNET)
  careful.offer(MAGNET2)
  third.shown[1].cancel.onClick()
  time += 5_000
  third.shown[1].action.onClick()
  assert.equal(careful.offer(MAGNET), 'declined')
  assert.deepEqual(added, [BUILT2, BUILT])
})

await ok('a download the lobby no longer wants when the viewer answers is not added', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  let current = HASH
  lobby.offer(MAGNET, () => current === HASH)
  current = null
  shown[0].action.onClick()
  assert.deepEqual(added, [])
})

await ok('leaving the lobby takes its question down and adds nothing afterwards', () => {
  const { show, shown, dismissed } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.offer(MAGNET)
  lobby.close()
  assert.deepEqual(dismissed, [shown[0].id])
  shown[0].action.onClick()
  assert.equal(lobby.offer(MAGNET2), 'declined')
  assert.deepEqual(added, [])
})

await ok('each lobby asks for itself', () => {
  const { show, shown } = display()
  const added = []
  const first = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  const second = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  first.offer(MAGNET)
  shown[0].action.onClick()
  assert.equal(second.offer(MAGNET2), 'asked', 'a yes in one lobby is no yes in the next')
  assert.notEqual(shown[0].id, shown[1].id)
  assert.deepEqual(added, [BUILT])
})

// The main process, with a stand-in for Electron: a lobby link is passed on with a mark only when the app itself sent it.
await ok('the main process marks a lobby invite the viewer pasted in the app, and no other', async () => {
  const stub = `
    export const ipc = new Map()
    export const appEvents = new Map()
    export const app = { setAsDefaultProtocolClient () {}, on: (name, fn) => { appEvents.set(name, fn) }, getPath: () => '', isPackaged: true, commandLine: { appendSwitch () {} } }
    export const ipcMain = { on: (name, fn) => { ipc.set(name, fn) }, once () {}, emit () {}, handle () {} }
    export const protocol = { handle () {} }
    export const net = {}
    export const shell = { openExternal () {} }
    export default { app, ipcMain, protocol, net, shell }
  `
  const stubUrl = 'data:text/javascript,' + encodeURIComponent(stub)
  const utilUrl = 'data:text/javascript,' + encodeURIComponent('export const development = false')
  register('data:text/javascript,' + encodeURIComponent(`
    export async function resolve (specifier, context, next) {
      if (specifier === 'electron') return { shortCircuit: true, url: ${JSON.stringify(stubUrl)} }
      if (specifier === './util.js' && /main\\/protocol\\.js$/.test(context.parentURL || '')) return { shortCircuit: true, url: ${JSON.stringify(utilUrl)} }
      return next(specifier, context)
    }
  `))
  const electron = await import(stubUrl)
  const { default: Protocol } = await import('../../electron/src/main/protocol.js')
  const invites = []
  const window = { webContents: { send: (channel, ...args) => { if (channel === 'common:onLobbyInvite') invites.push(args) } } }
  // eslint-disable-next-line no-new
  new Protocol(window)
  const take = () => invites.splice(0)
  const asksFirst = ([link, fromApp]) => {
    const { show, shown } = display()
    const joined = []
    askLobbyJoin(link, { fromApp: fromApp === true, join: (code) => joined.push(code), show })
    return joined.length === 0 && shown.length === 1 && shown[0].title === 'Join this lobby?'
  }

  electron.appEvents.get('open-url')({ preventDefault () {} }, `shiru://w2g/${CODE}`)
  let got = take()
  assert.deepEqual(got, [[CODE, false]], 'a lobby link the system opened')
  assert.equal(asksFirst(got[0]), true, 'and the app asks before joining it')
  electron.appEvents.get('second-instance')({}, ['shiru.exe', `shiru://w2g/${CODE}`])
  got = take()
  assert.deepEqual(got, [[CODE, false]], 'a second start with the link')
  assert.equal(asksFirst(got[0]), true)
  electron.ipc.get('common:handleProtocol')({}, `shiru://w2g/${CODE}`)
  got = take()
  assert.deepEqual(got, [[CODE, true]], 'the viewer pasted it inside the app')
  assert.equal(asksFirst(got[0]), false, 'which joins without a question')
})

console.log(`lobbyAsks selftest: ${passed} passed`)
