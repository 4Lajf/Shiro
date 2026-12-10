// Watch Together's online lobby asks before it joins from an outside link (`askLobbyJoin`),
// and automatically adds valid signed host picks (`makeLobbyDownloads`) with no trust prompt
// (downloaded ephemerally so they auto-delete after watching).
// Run: node --experimental-default-type=module common/modules/lobbyAsks.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { lobbyCode, typedLobbyCode, askLobbyJoin, makeLobbyDownloads } from './lobbyAsks.js'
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

await ok('the lobby page\'s own field joins on a whole code, typed or pasted, and on a pasted link', () => {
  // A code of this version: 16 characters and its creator's key (32 more).
  const WHOLE = `0123456789abcdef${'a1b2c3d4'.repeat(4)}`
  assert.equal(typedLobbyCode(WHOLE), WHOLE)
  assert.equal(typedLobbyCode(`  ${WHOLE}\n`), WHOLE, 'spaces around a pasted code')
  assert.equal(typedLobbyCode(WHOLE.toUpperCase()), WHOLE, 'a code is the same in capitals')
  // While it is being typed there is no code yet: not at 16 characters (what the field took before), not one short.
  for (const part of [WHOLE.slice(0, 1), WHOLE.slice(0, 16), WHOLE.slice(0, 47), `${WHOLE}0`, '', null, undefined, 7]) assert.equal(typedLobbyCode(part), '', String(part))
  // The invite as the app copies it, and the web invite link from anithing.moe.
  assert.equal(typedLobbyCode(`shiru://w2g/${WHOLE}`), WHOLE)
  assert.equal(typedLobbyCode(`shiru://w2g/${WHOLE}/`), WHOLE)
  assert.equal(typedLobbyCode(`https://anime.anithing.moe/#/watch/${WHOLE}`), WHOLE)
  assert.equal(typedLobbyCode(`https://anithing.moe/#/watch/${WHOLE}/`), WHOLE)
  // An invite from before hosts had keys: its code is given, so joining it says "Lobby is outdated" instead of nothing.
  assert.equal(typedLobbyCode('shiru://w2g/0123456789abcdef'), '0123456789abcdef')
  // Not a lobby link.
  for (const text of ['shiru://w2g/', 'shiru://w2g/../x', `https://example.com/${WHOLE}`, `${WHOLE} and more`]) assert.equal(typedLobbyCode(text), '', text)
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

const HOST_A = 'a'.repeat(32)
const HOST_B = 'b'.repeat(32)

await ok('valid signed host picks are added immediately with no trust prompt', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A }), 'added')
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'added')
  assert.deepEqual(added, [BUILT, BUILT2])
  assert.equal(shown.length, 0, 'no trust prompt is shown')
  assert.equal(lobby.declinedPick(), null)
  assert.equal(lobby.downloadDeclined(), false)
  // A pick the lobby no longer wants at that moment is not added.
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A, wanted: () => false }), 'added')
  assert.deepEqual(added, [BUILT, BUILT2])
})

await ok('host handoff or takeover continues auto-adding valid picks without prompting', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.host(HOST_A)
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A, hostName: 'Alice', creator: true }), 'added')
  lobby.host(HOST_B)
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_B, hostName: 'Bob', creator: false }), 'added')
  assert.deepEqual(added, [BUILT, BUILT2])
  assert.equal(shown.length, 0)
  assert.equal(lobby.hostNamed(HOST_B, 'Bobby'), false)
})

await ok('only a magnet link with a fingerprint is taken from a host; never a pick with no host named or after close()', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  for (const text of ['https://evil.example/a.torrent', 'C:\\Users\\x\\a.torrent', '', null, {}, 'magnet:?xt=urn:btih:zz', `magnet:?xt=urn:btih:${HASH}`.replace('btih', 'ed2k')]) {
    assert.equal(lobby.offer(text, { hostId: HOST_A }), 'refused', String(text))
  }
  assert.equal(lobby.offer(MAGNET), 'refused', 'no host named')
  assert.equal(lobby.offer(MAGNET, { hostId: '' }), 'refused')
  assert.equal(shown.length, 0)
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A }), 'added')
  assert.deepEqual(added, [BUILT])
  assert.ok(!added[0].includes('evil'))
  lobby.close()
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'refused', 'closed lobby adds nothing')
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
  electron.ipc.get('common:handleProtocol')({ sender: window.webContents, senderFrame: { parent: null } }, `shiru://w2g/${CODE}`)
  got = take()
  assert.deepEqual(got, [[CODE, true]], 'the viewer pasted it inside the app')
  assert.equal(asksFirst(got[0]), false, 'which joins without a question')
})

console.log(`lobbyAsks selftest: ${passed} passed`)
