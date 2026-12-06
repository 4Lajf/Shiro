// Watch Together's online lobby asks before it joins from an outside link and before it adds what the host names (security
// audit 2026-11-11, second pass, row 25). The real functions, with a stand-in for the app's toast; and the main process, driven
// with a stand-in for Electron, says which invites the viewer pasted inside the app.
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

await ok('the host\'s first download asks one thing, whether the viewer trusts this host; nothing is added before the answer', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A }), 'asked')
  assert.deepEqual(added, [])
  assert.equal(shown.length, 1)
  assert.equal(shown[0].title, 'Do you trust this lobby\'s host?')
  // Who plays what and what a yes means; no code of the download by default (the host's screen shows none to compare it with).
  assert.equal(shown[0].description, 'The host is playing [Group] Show - 05.mkv. Shiru will download what they choose.')
  assert.equal(shown[0].lead, 'The host is playing [Group] Show - 05.mkv.')
  assert.equal(shown[0].showCode, false)
  assert.ok(!/fingerprint/i.test(shown[0].description) && !shown[0].description.includes(HASH.slice(0, 8)))
  assert.deepEqual(shown[0].fingerprint, { short: `${HASH.slice(0, 8)}…${HASH.slice(-4)}`, full: HASH, shown: `${HASH.slice(0, 8)}…${HASH.slice(-4)}` })
  assert.equal(shown[0].name, '[Group] Show - 05.mkv')
  assert.deepEqual([shown[0].action.label, shown[0].cancel.label], ['Yes', 'No'])
  assert.equal(shown[0].duration, Infinity, 'it stays until answered')
  // A pick with no name; and with the app's "Show Error Details" on, the whole code is written out.
  const bare = display()
  makeLobbyDownloads({ add: () => {}, show: bare.show, details: () => true }).offer(`magnet:?xt=urn:btih:${OTHER}`, { hostId: HOST_A, hostName: 'Alice' })
  assert.equal(bare.shown[0].description, `Alice is playing a download with no name. Download code ${OTHER}. Shiru will download what they choose.`)
  assert.equal(bare.shown[0].showCode, true)
})

await ok('after a yes the host\'s later picks are added by themselves: no question, no button, at once', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.offer(MAGNET, { hostId: HOST_A })
  shown[0].action.onClick()
  assert.deepEqual(added, [BUILT], 'the yes adds what the lobby is watching')
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'added')
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A }), 'added')
  assert.deepEqual(added, [BUILT, BUILT2, BUILT], 'each later pick of that host is added as it comes (the lobby switches files together)')
  assert.equal(shown.length, 1, 'and nothing more is asked')
  shown[0].action.onClick()
  assert.deepEqual(added, [BUILT, BUILT2, BUILT], 'the old button adds nothing more')
  // A pick the lobby no longer wants at that moment is not added.
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A, wanted: () => false }), 'added')
  assert.equal(added.length, 3)
})

await ok('the host picks again while the question is open: the yes adds what the lobby is watching then, once', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.offer(MAGNET, { hostId: HOST_A })
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'asked')
  assert.equal(shown.length, 2)
  assert.equal(shown[0].id, shown[1].id, 'the same question, with the new download in it')
  assert.equal(shown[1].fingerprint.full, OTHER)
  // Either button is the question "this host": it adds the present pick, and only once.
  shown[0].action.onClick()
  shown[1].action.onClick()
  assert.deepEqual(added, [BUILT2])
})

await ok('the yes is for that host only: a new host is asked about again, and the question says the host is new', () => {
  const { show, shown, dismissed } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.host(HOST_A)
  lobby.offer(MAGNET, { hostId: HOST_A })
  shown[0].action.onClick()
  assert.deepEqual(added, [BUILT])
  // The role passes on (a hand-over, or the next person after the host left).
  lobby.host(HOST_B)
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_B }), 'asked', 'the new host\'s pick is not covered by the yes to the old one')
  assert.deepEqual(added, [BUILT])
  assert.equal(shown[1].title, 'This lobby has a new host. Do you trust them?')
  // The old host is not the host any more: a pick under its id changes the host back only when the lobby client says so. Here the
  // client hands every pick in with the id of the key that signed it, so this is what a return of the old host looks like.
  shown[1].action.onClick()
  assert.deepEqual(added, [BUILT, BUILT2])
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A }), 'asked', 'back to the first host: asked again, the earlier yes is gone')
  assert.deepEqual(dismissed, [], 'no question was open when the host changed')
  // The host changes while its question is open: the question goes away and its button does nothing.
  const open = shown.at(-1)
  lobby.host(HOST_B)
  assert.deepEqual(dismissed, [open.id])
  open.action.onClick()
  assert.deepEqual(added, [BUILT, BUILT2])
  // The same host again (a new term of the same key) keeps the answer.
  lobby.offer(MAGNET2, { hostId: HOST_B })
  shown.at(-1).action.onClick()
  lobby.host(HOST_B)
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_B }), 'added')
})

await ok('"Don\'t download" turns that host\'s picks down without asking again; closing the question counts the same; a new host asks again', () => {
  for (const answer of ['cancel', 'dismiss']) {
    const { show, shown } = display()
    const added = []
    const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
    lobby.offer(MAGNET, { hostId: HOST_A })
    if (answer === 'cancel') shown[0].cancel.onClick()
    else shown[0].onDismiss()
    assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'declined', answer)
    shown[0].action.onClick()
    assert.deepEqual(added, [], answer)
    assert.equal(shown.length, 1, answer)
    assert.equal(lobby.offer(MAGNET2, { hostId: HOST_B }), 'asked', `${answer}: the no was for that host`)
  }
})

await ok('the question names the host when the lobby knows a name (owner: "do you trust the host"); the name is words only', () => {
  const { show, shown } = display()
  const lobby = makeLobbyDownloads({ add: () => {}, show })
  lobby.offer(MAGNET, { hostId: HOST_A, hostName: 'Alice' })
  assert.equal(shown[0].title, 'Do you trust Alice?')
  assert.ok(shown[0].description.endsWith('Shiru will download what they choose.'), shown[0].description)
  shown[0].action.onClick()
  // Another host with the same name is another host: asked again, and told the host is new.
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_B, hostName: 'Alice' }), 'asked')
  assert.equal(shown[1].title, 'Alice is the host now. Do you trust them?')
})

await ok('a host who did not create the lobby is asked about in other words, also as the first host the viewer hears of', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  // The first host this viewer hears of is not the creator (a newcomer told so by a member, or one who joined after a hand-over).
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_B, hostName: 'Bob', creator: false }), 'asked')
  assert.equal(shown[0].title, "Bob is now this lobby's host. They did not create it. Do you trust them?")
  assert.ok(shown[0].description.endsWith('Shiru will download what they choose.'), shown[0].description)
  assert.deepEqual([shown[0].action.label, shown[0].cancel.label], ['Yes', 'No'])
  assert.deepEqual(added, [], 'nothing is added while the question is up')
  // The creator, host after that: the plain "is the host now".
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A, hostName: 'Alice', creator: true }), 'asked')
  assert.equal(shown[1].title, 'Alice is the host now. Do you trust them?')
  // With no name known.
  const other = makeLobbyDownloads({ add: () => {}, show })
  other.offer(MAGNET, { hostId: HOST_B, creator: false })
  assert.equal(shown[2].title, 'This lobby has a new host. They did not create it. Do you trust them?')
})

await ok('after a "No" nothing is added by itself, and the host\'s latest pick stays one press away', () => {
  const { show, shown } = display()
  const added = []
  const told = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show, onDeclined: (pick) => told.push(pick) })
  assert.equal(lobby.declinedPick(), null)
  lobby.offer(MAGNET, { hostId: HOST_A })
  shown[0].cancel.onClick()
  assert.deepEqual(added, [])
  assert.deepEqual(lobby.declinedPick(), { name: '[Group] Show - 05.mkv', hash: HASH }, 'what the lobby is playing is known to the page')
  assert.deepEqual(told.at(-1), { name: '[Group] Show - 05.mkv', hash: HASH })
  // The host picks again: still no question and nothing added; the pick that can be taken is the new one.
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'declined')
  assert.deepEqual(added, [])
  assert.equal(lobby.declinedPick().hash, OTHER)
  assert.equal(shown.length, 1)
  // "Download": that one pick is added, once; the no to the host stands for the next pick.
  assert.equal(lobby.downloadDeclined(), true)
  assert.deepEqual(added, [BUILT2])
  assert.equal(lobby.declinedPick(), null)
  assert.equal(told.at(-1), null)
  assert.equal(lobby.downloadDeclined(), false, 'nothing to take a second time')
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_A }), 'declined')
  assert.deepEqual(added, [BUILT2])
  // A pick the lobby no longer wants is not added by the press.
  let wanted = true
  lobby.offer(MAGNET2, { hostId: HOST_A, wanted: () => wanted })
  wanted = false
  assert.equal(lobby.downloadDeclined(), false)
  assert.deepEqual(added, [BUILT2])
  // A new host: the old host's pick is no longer offered, and the new host is asked about.
  lobby.offer(MAGNET, { hostId: HOST_A })
  assert.ok(lobby.declinedPick())
  lobby.host(HOST_B)
  assert.equal(lobby.declinedPick(), null)
  assert.equal(lobby.offer(MAGNET, { hostId: HOST_B }), 'asked')
  // Leaving the lobby takes it away too.
  shown.at(-1).cancel.onClick()
  assert.ok(lobby.declinedPick())
  lobby.close()
  assert.equal(lobby.declinedPick(), null)
  assert.equal(lobby.downloadDeclined(), false)
})

await ok('only a magnet link with a fingerprint is taken from a host, trusted or not; and never a pick with no host named', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  for (const text of ['https://evil.example/a.torrent', 'C:\\Users\\x\\a.torrent', '', null, {}, 'magnet:?xt=urn:btih:zz', `magnet:?xt=urn:btih:${HASH}`.replace('btih', 'ed2k')]) {
    assert.equal(lobby.offer(text, { hostId: HOST_A }), 'refused', String(text))
  }
  assert.equal(lobby.offer(MAGNET), 'refused', 'no host named')
  assert.equal(lobby.offer(MAGNET, { hostId: '' }), 'refused')
  assert.equal(shown.length, 0)
  lobby.offer(MAGNET, { hostId: HOST_A })
  shown[0].action.onClick()
  assert.equal(lobby.offer('https://evil.example/a.torrent', { hostId: HOST_A }), 'refused', 'a trusted host\'s link that is no magnet link is still not added')
  assert.deepEqual(added, [BUILT])
  // What is added is the link rebuilt from its fingerprint, name and ordinary trackers (linkDownload.js), not the text sent.
  assert.ok(!added[0].includes('evil'))
})

await ok('a download the lobby no longer wants when the viewer answers is not added', () => {
  const { show, shown } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  let current = HASH
  lobby.offer(MAGNET, { hostId: HOST_A, wanted: () => current === HASH })
  current = null
  shown[0].action.onClick()
  assert.deepEqual(added, [])
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'added', 'the yes itself stands')
})

await ok('leaving the lobby takes its question down and adds nothing afterwards', () => {
  const { show, shown, dismissed } = display()
  const added = []
  const lobby = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  lobby.offer(MAGNET, { hostId: HOST_A })
  lobby.close()
  assert.deepEqual(dismissed, [shown[0].id])
  shown[0].action.onClick()
  assert.equal(lobby.offer(MAGNET2, { hostId: HOST_A }), 'refused')
  assert.deepEqual(added, [])
  // Also after a yes: nothing more is added once the lobby was left.
  const again = display()
  const trusted = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show: again.show })
  trusted.offer(MAGNET, { hostId: HOST_A })
  again.shown[0].action.onClick()
  trusted.close()
  assert.equal(trusted.offer(MAGNET2, { hostId: HOST_A }), 'refused')
  assert.deepEqual(added, [BUILT])
})

await ok('each lobby asks for itself', () => {
  const { show, shown } = display()
  const added = []
  const first = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  const second = makeLobbyDownloads({ add: (magnet) => added.push(magnet), show })
  first.offer(MAGNET, { hostId: HOST_A })
  shown[0].action.onClick()
  assert.equal(second.offer(MAGNET2, { hostId: HOST_A }), 'asked', 'a yes in one lobby is no yes in the next, whoever its host is')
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
  electron.ipc.get('common:handleProtocol')({ sender: window.webContents, senderFrame: { parent: null } }, `shiru://w2g/${CODE}`)
  got = take()
  assert.deepEqual(got, [[CODE, true]], 'the viewer pasted it inside the app')
  assert.equal(asksFirst(got[0]), false, 'which joins without a question')
})

console.log(`lobbyAsks selftest: ${passed} passed`)
