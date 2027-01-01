// A link opened outside the app asks before it adds a download, and only a magnet link is accepted (security audit 2026-11-11,
// row 9). Checked at both ends: the main process marks what came from outside (electron/src/main/protocol.js, driven here with a
// stand-in for Electron), and the app asks about exactly those (linkDownload.js).
// Run: node --experimental-default-type=module common/modules/linkDownload.selftest.mjs
import assert from 'node:assert/strict'
import { register } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import bencode from 'bencode'
import { linkedMagnet, askLinkDownload, ownDownload, isOwnNetworkHost, shortFingerprint } from './linkDownload.js'
import { createOwnLinks, isLocalTorrentFile } from './ownLinks.js'

let passed = 0
const ok = async (name, fn) => { await fn(); passed++; console.log(`  ok ${name}`) }
const HASH = 'c12fe1c06bba254a9dc9f519b335aa7c1367a88a'
const MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=%5BGroup%5D+Show+-+05+%281080p%29.mkv&tr=udp%3A%2F%2Ftracker.example.org%3A1337`
// What is added for it: built anew from the fingerprint, the name and the tracker.
const REBUILT = `magnet:?xt=urn:btih:${HASH}&dn=${encodeURIComponent('[Group] Show - 05 (1080p).mkv')}&tr=${encodeURIComponent('udp://tracker.example.org:1337')}`

/** A stand-in for the app's toast that records what was shown. */
function display () {
  const shown = []
  const show = (title, options) => { shown.push({ title, ...options }) }
  show.error = (title, options) => { shown.push({ error: true, title, ...options }) }
  return { show, shown }
}

await ok('a magnet link is read: its fingerprint and its name as one line of text', () => {
  assert.deepEqual(linkedMagnet(MAGNET), { magnet: REBUILT, hash: HASH, name: '[Group] Show - 05 (1080p).mkv' })
  assert.equal(linkedMagnet(`magnet:?dn=x&xt=urn:btih:${HASH.toUpperCase()}`).hash, HASH)
  assert.deepEqual(linkedMagnet('magnet:?xt=urn:btih:YEX6DQDLXISUVHOJ6UM3GNNKPQJWPKEK'), { magnet: `magnet:?xt=urn:btih:${HASH}`, hash: HASH, name: '' },
    'the 32-letter form names the same 20 bytes, and is shown and added in the 40-character form')
  assert.equal(linkedMagnet(encodeURIComponent(MAGNET)).hash, HASH, 'percent-encoded, as shiro://torrent/ may carry it')
  assert.equal(linkedMagnet(`magnet:?xt=urn:btih:${HASH}&dn=a%0Ab%09c`).name, 'a b c', 'no line break reaches the question')
  assert.equal(linkedMagnet(`magnet:?xt=urn:btih:${HASH}&dn=${'x'.repeat(500)}`).name.length, 120)
})

await ok('what is added is built anew: nothing but the fingerprint, the name and ordinary trackers is passed on', () => {
  const extras = [
    'xs=' + encodeURIComponent('http://evil.example/other.torrent'), // an address to fetch the torrent from
    'as=' + encodeURIComponent('http://evil.example/again.torrent'),
    'ws=' + encodeURIComponent('http://192.168.1.1/admin'), // a web seed: an address the engine would request
    'x.pe=10.0.0.5:6881', // a peer address
    'so=0,2', // a file choice
    'kt=x', 'xl=5',
    'tr=' + encodeURIComponent('wss://tracker.example'), // a tracker reached like a web page
    'tr=' + encodeURIComponent('http://ok.example.org/announce'),
    'tr.1=' + encodeURIComponent('udp://ok.example.org:6969'),
    'tr=' + encodeURIComponent('https://ok.example.org/announce'),
    'tr=' + encodeURIComponent('http://ok.example.org/announce'), // a repeat
    'tr=' + encodeURIComponent('javascript:alert(1)'),
    'tr=' + encodeURIComponent('file:///C:/x'),
    'tr=' + encodeURIComponent('http://user:secret@ok.example.org/announce'),
    'tr=not-an-address', 'tr=%E0%A4%A'
  ]
  const link = linkedMagnet(`magnet:?xt=urn:btih:${HASH.toUpperCase()}&dn=Show&${extras.join('&')}`)
  assert.equal(link.magnet, `magnet:?xt=urn:btih:${HASH}&dn=Show` + ['http://ok.example.org/announce', 'udp://ok.example.org:6969', 'https://ok.example.org/announce'].map((t) => `&tr=${encodeURIComponent(t)}`).join(''))
  for (const gone of ['evil.example', '192.168.1.1', '10.0.0.5', 'wss', 'javascript', 'file:', 'secret', 'so=', 'xs=', 'ws=', 'as=', 'x.pe']) assert.ok(!link.magnet.includes(gone), gone)
  const many = linkedMagnet(`magnet:?xt=urn:btih:${HASH}` + Array.from({ length: 60 }, (_, i) => `&tr=${encodeURIComponent(`udp://t${i}.example.org:1`)}`).join(''))
  assert.equal(many.magnet.split('&tr=').length - 1, 24, 'at most 24 trackers')
})

await ok('a tracker on this computer or on the viewer\'s own network is dropped from an outside link, whichever way it is written', () => {
  const own = [
    // IPv4: private ranges, loopback, link-local, "this network", carrier NAT
    'http://192.168.0.1/announce', 'http://10.1.2.3:8080/announce', 'https://172.16.5.5/announce', 'http://127.0.0.1:9117/announce', 'udp://127.0.0.1:6969',
    'http://169.254.169.254/latest/meta-data', 'http://0.0.0.0/announce', 'http://100.64.0.1/announce',
    // the same loopback written as one number, in hex, shortened
    'http://2130706433/announce', 'http://0x7f.1/announce', 'http://127.1/announce', 'udp://2130706433:6969', 'udp://0x7f.0.0.1:6969',
    // IPv6: loopback, link-local, unique local, an IPv4 address inside an IPv6 one
    'http://[::1]/announce', 'udp://[::1]:6969', 'http://[fe80::1]/announce', 'http://[fd00::1]:8080/announce', 'http://[::ffff:192.168.0.1]/announce', 'http://[::]/announce',
    // the same carried in hex, as the web writes it, and through the other ways an IPv6 address holds an IPv4 one
    'http://[::ffff:c0a8:1]/announce', 'http://[::ffff:7f00:1]/announce', 'http://[::c0a8:1]/announce', 'http://[64:ff9b::c0a8:1]/announce', 'http://[2002:c0a8:1::1]/announce', 'http://[2002:7f00:1::]/announce', 'http://[2002:808:808::1]/announce',
    // third re-attack: the ::ffff:0:a.b.c.d form, the local NAT64 prefix, the old site-local range, Teredo
    'http://[::ffff:0:c0a8:1]/announce', 'http://[::ffff:0:192.168.0.1]/announce', 'http://[64:ff9b:1::c0a8:1]/announce', 'http://[fec0::1]/announce', 'http://[feff::1]/announce', 'http://[2001:0:c0a8:1::1]/announce',
    // names
    'http://localhost/announce', 'http://LOCALHOST:8080/announce', 'udp://localhost:6969', 'http://localhost./announce', 'http://app.localhost/announce', 'http://nas.local/announce',
    'http://router/announce', 'udp://printer.lan:80', 'http://fritz.box.home.arpa/announce', 'http://intranet.corp/announce',
    // names with no public internet ending, a well-known router name, an address in numbers with a dot at its end
    'http://my.router/announce', 'http://kubernetes.default.svc/announce', 'http://host.docker.internal/announce', 'http://tracker.test/announce', 'http://fritz.box/announce', 'udp://myfritz.fritz.box:6969',
    'http://127.0.0.1./announce', 'http://1.1.1.1./announce'
  ]
  const open = ['udp://tracker.example.org:1337', 'http://tracker.example.org/announce', 'http://tracker.example.org./announce', 'udp://open.stealth.si:80', 'http://tracker.torrent.eu.org:451/announce', 'http://[fe7f::1]/announce', 'https://[2001:4860:4860::8888]/announce', 'http://8.8.8.8/announce', 'udp://93.184.216.34:6969', 'http://local.example.com/announce']
  for (const tracker of own) {
    // Judged as the address reader gives the host, or as the link wrote it (the reader tidies "1.1.1.1." into "1.1.1.1").
    const written = tracker.slice(tracker.indexOf('//') + 2).split('/')[0].replace(/:\d+$/, '')
    assert.equal(isOwnNetworkHost(new URL(tracker).hostname) || isOwnNetworkHost(written), true, tracker)
    assert.equal(linkedMagnet(`magnet:?xt=urn:btih:${HASH}&dn=Show&tr=${encodeURIComponent(tracker)}`).magnet, `magnet:?xt=urn:btih:${HASH}&dn=Show`, `${tracker} is not passed on`)
  }
  for (const tracker of open) {
    assert.equal(isOwnNetworkHost(new URL(tracker).hostname), false, tracker)
    assert.equal(linkedMagnet(`magnet:?xt=urn:btih:${HASH}&dn=Show&tr=${encodeURIComponent(tracker)}`).magnet, `magnet:?xt=urn:btih:${HASH}&dn=Show&tr=${encodeURIComponent(tracker)}`, `${tracker} stays`)
  }
  // Mixed: the public ones stay in the link's order, and the question's magnet is the cleaned one.
  const mixed = linkedMagnet(`magnet:?xt=urn:btih:${HASH}&dn=Show&tr=${encodeURIComponent(own[0])}&tr=${encodeURIComponent(open[0])}&tr=${encodeURIComponent('http://[::1]/announce')}&tr=${encodeURIComponent(open[1])}`)
  assert.equal(mixed.magnet, `magnet:?xt=urn:btih:${HASH}&dn=Show&tr=${encodeURIComponent(open[0])}&tr=${encodeURIComponent(open[1])}`)
  const { show, shown } = display()
  const added = []
  askLinkDownload(`magnet:?xt=urn:btih:${HASH}&dn=Show&tr=${encodeURIComponent('http://192.168.0.1/cgi-bin/reboot')}`, { add: (magnet) => added.push(magnet), show })
  shown[0].action.onClick()
  assert.deepEqual(added, [`magnet:?xt=urn:btih:${HASH}&dn=Show`], 'what "Add" adds names no address of the viewer\'s network')
  // As a name look-up gives them, without brackets.
  for (const address of ['2606:4700::6810:84e5', '2001:4860:4860::8888']) assert.equal(isOwnNetworkHost(address), false, address)
  for (const address of ['::1', '::', 'fe80::1', 'fe80::1%eth0', 'fd12:3456::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2001::1']) assert.equal(isOwnNetworkHost(address), true, address)
  for (const nothing of ['', null, undefined, ' ', '[', 'a b']) assert.equal(isOwnNetworkHost(nothing), true, 'no host is no public host')
})

await ok('anything that is not a magnet link with a fingerprint is no download', () => {
  for (const text of ['https://evil.example/file.torrent', 'http://192.168.1.1/admin', 'C:\\Users\\me\\secret.torrent', '/etc/passwd', 'file:///C:/x.torrent',
    HASH, 'magnet:?dn=only-a-name', `magnet:?xt=urn:btih:${HASH.slice(0, 39)}`, `magnet:?xt=urn:btih:${HASH}0`, 'magnet:?xt=urn:sha1:abc', '', null, undefined, 42, new Uint8Array(4)]) {
    assert.equal(linkedMagnet(text), null, String(text))
  }
})

await ok('the viewer is asked, and nothing is added until they choose Add', () => {
  const { show, shown } = display()
  const added = []
  assert.equal(askLinkDownload(MAGNET, { add: (magnet) => added.push(magnet), show }), 'asked')
  assert.equal(shown.length, 1)
  assert.equal(shown[0].title, 'Add this download?')
  const SHORT = `${HASH.slice(0, 8)}…${HASH.slice(-4)}`
  assert.equal(shown[0].description, `[Group] Show - 05 (1080p).mkv. Download code ${SHORT}. A link outside Shiro asked to add it.`, 'the question names the download and shows its fingerprint in the short form')
  assert.equal(shown[0].name, '[Group] Show - 05 (1080p).mkv')
  assert.deepEqual(shown[0].fingerprint, { short: SHORT, full: HASH, shown: SHORT }, 'the whole fingerprint goes with the question, for the hover text and the copy')
  assert.equal(shortFingerprint(HASH), SHORT)
  assert.equal(SHORT.length, 13, '8 characters, the mark, 4 characters')
  assert.equal(shortFingerprint('abc'), 'abc', 'nothing that short is cut')
  assert.equal(shortFingerprint(undefined), '')
  // "Show Error Details" on: the whole fingerprint is written out.
  const detailed = display()
  assert.equal(askLinkDownload(MAGNET, { add: () => {}, show: detailed.show, details: true }), 'asked')
  assert.equal(detailed.shown[0].description, `[Group] Show - 05 (1080p).mkv. Download code ${HASH}. A link outside Shiro asked to add it.`)
  assert.equal(detailed.shown[0].fingerprint.shown, HASH)
  assert.deepEqual(added, [], 'asking adds nothing')
  shown[0].cancel.onClick()
  assert.deepEqual(added, [], 'declining adds nothing')
  shown[0].action.onClick()
  assert.deepEqual(added, [REBUILT], 'Add adds the magnet built anew')
  // A link with no name: the fingerprint alone.
  const bare = display()
  askLinkDownload(`magnet:?xt=urn:btih:${HASH}`, { add: () => {}, show: bare.show })
  assert.equal(bare.shown[0].description, `Download code ${HASH.slice(0, 8)}…${HASH.slice(-4)}. A link outside Shiro asked to add it.`)
  assert.equal(bare.shown[0].name, '')
})

await ok('a link that is not a magnet is refused and said so; nothing can be added from it', () => {
  const { show, shown } = display()
  const added = []
  assert.equal(askLinkDownload('https://evil.example/file.torrent', { add: (magnet) => added.push(magnet), show }), 'refused')
  assert.equal(shown.length, 1)
  assert.equal(shown[0].error, true)
  assert.equal(shown[0].action, undefined, 'no Add button')
  assert.deepEqual(added, [])
})

// The main process, with a stand-in for Electron: what comes from outside is marked, what the app itself sends is not.
await ok('the main process marks a link from outside (opened by the system, a second start, the command line), not one the app sends', async () => {
  const stub = `
    export const sent = []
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
  const requests = []
  const other = []
  const window = { webContents: { send: (channel, ...data) => { if (channel === 'torrent:onRequest') requests.push(data[0]); else other.push([channel, ...data]) } } }
  // eslint-disable-next-line no-new
  new Protocol(window)
  const take = () => requests.splice(0)

  electron.appEvents.get('open-url')({ preventDefault () {} }, MAGNET)
  assert.deepEqual(take(), [{ magnet: MAGNET, outside: true }], 'a magnet link the system opened')
  electron.appEvents.get('open-url')({ preventDefault () {} }, `shiro://torrent/${MAGNET}`)
  assert.deepEqual(take(), [{ magnet: MAGNET, outside: true }], 'a shiro://torrent/ link the system opened')
  electron.appEvents.get('open-url')({ preventDefault () {} }, 'shiro://torrent/https://evil.example/x.torrent')
  assert.deepEqual(take(), [{ magnet: 'https://evil.example/x.torrent', outside: true }], 'whatever it names is marked, so the app refuses it')
  electron.appEvents.get('second-instance')({}, ['shiro.exe', MAGNET])
  assert.deepEqual(take(), [{ magnet: MAGNET, outside: true }], 'a second start with the link')
  // The app's own request (the viewer pasted a magnet): not marked, added as before.
  electron.ipc.get('common:handleProtocol')({ sender: window.webContents, senderFrame: { parent: null } }, MAGNET)
  assert.deepEqual(take(), [{ magnet: MAGNET }], 'what the viewer does inside the app is not asked about')
  // Requests from other windows or subframes are ignored.
  electron.ipc.get('common:handleProtocol')({ sender: {}, senderFrame: { parent: null } }, MAGNET)
  electron.ipc.get('common:handleProtocol')({ sender: window.webContents, senderFrame: { parent: {} } }, MAGNET)
  assert.deepEqual(take(), [], 'foreign senders and subframes cannot invoke common:handleProtocol')

  // The app's own "Watch Now" button in a notification. The system opens its address like any outside link, so before the
  // notification is shown the download link is swapped for a one-time pass (ownLinks.js, the main process's one set).
  const { ownLinks } = await import('../../electron/src/main/ownLinks.js')
  const TORRENT_URL = 'https://nyaa.si/download/2104724.torrent'
  for (const [kind, link] of [['a magnet', MAGNET], ['a .torrent address', TORRENT_URL]]) {
    const notification = { id: 4242, title: 'Show', button: [{ text: 'Watch Now', activation: `shiro://torrent/${link}` }, { text: 'View Anime', activation: 'shiro://anime/4242' }] }
    const shown = ownLinks.mark(notification)
    assert.equal(notification.button[0].activation, `shiro://torrent/${link}`, 'the notification given is not changed')
    assert.match(shown.button[0].activation, /^shiro:\/\/notified\/[0-9a-f]{48}\/4242$/, 'the shown button carries a pass, not the link')
    assert.ok(!JSON.stringify(shown).includes(link), `${kind} is not in what the system is given`)
    assert.equal(shown.button[1].activation, 'shiro://anime/4242', 'other buttons as they were')
    // The system opens the button's address (Windows starts the app a second time with it).
    electron.appEvents.get('second-instance')({}, ['shiro.exe', shown.button[0].activation])
    assert.deepEqual(take(), [{ magnet: link }], `${kind}: added as the app's own, with no question and no refusal`)
    // A pass works once: the same address again opens the show's page and adds nothing.
    other.length = 0
    electron.appEvents.get('open-url')({ preventDefault () {} }, shown.button[0].activation)
    assert.deepEqual(take(), [])
    assert.deepEqual(other, [['common:onRequestModal', 'anime_details', { id: '4242' }]])
  }
  // A pass a web page makes up names nothing: no download.
  other.length = 0
  electron.appEvents.get('open-url')({ preventDefault () {} }, `shiro://notified/${'ab'.repeat(24)}`)
  electron.appEvents.get('open-url')({ preventDefault () {} }, `shiro://notified/${MAGNET}`)
  electron.appEvents.get('open-url')({ preventDefault () {} }, 'shiro://notified/')
  assert.deepEqual(take(), [])
  assert.deepEqual(other, [], 'and nothing else happens in the window')
  // "Choose a download" in a note: that episode's downloads, to choose from. Without an episode, the show's next one as before.
  electron.appEvents.get('second-instance')({}, ['shiro.exe', 'shiro://search/4242?episode=5'])
  electron.appEvents.get('second-instance')({}, ['shiro.exe', 'shiro://search/4242'])
  electron.appEvents.get('second-instance')({}, ['shiro.exe', 'shiro://search/4242?episode=x'])
  assert.deepEqual(other.splice(0), [['common:onRequestPlay', { id: '4242', episode: 5, torrentOnly: true, choose: true }], ['common:onRequestPlay', { id: '4242' }], ['common:onRequestPlay', { id: '4242' }]])
  // The same link opened from outside is still an outside link.
  electron.appEvents.get('open-url')({ preventDefault () {} }, `shiro://torrent/${TORRENT_URL}`)
  assert.deepEqual(take(), [{ magnet: TORRENT_URL, outside: true }])

  // A link that merely ENDS in ".torrent", handed to the running app by the system (a second start): it used to be taken for a
  // file on this computer, the read failed without a word, and nothing was shown. It is a link: marked as from outside, so the
  // app refuses it and says so.
  for (const link of ['https://example.com/file.torrent', 'http://192.168.1.1/x.TORRENT', 'C:\\Users\\me\\secret.torrent', 'file:///C:/x.torrent']) {
    electron.appEvents.get('second-instance')({}, ['shiro.exe', `shiro://torrent/${link}`])
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.deepEqual(take(), [{ magnet: link, outside: true }], link)
    const { show, shown } = display()
    assert.equal(askLinkDownload(link, { add: () => { throw new Error('nothing may be added') }, show }), 'refused')
    assert.deepEqual([shown[0].title, shown[0].description], ["Shiro didn't add that link", 'Only magnet links can be added from outside the app.'])
  }
  assert.deepEqual([isLocalTorrentFile('shiro://torrent/https://example.com/file.torrent'), isLocalTorrentFile('https://example.com/file.torrent'), isLocalTorrentFile('magnet:?xt=urn:btih:x&dn=a.torrent'),
    isLocalTorrentFile('file:///C:/x.torrent'), isLocalTorrentFile('C:\\Users\\me\\Show - 01.torrent'), isLocalTorrentFile('/home/me/show.TORRENT'), isLocalTorrentFile('show.torrent'), isLocalTorrentFile('show.mkv'), isLocalTorrentFile(null)],
  [false, false, false, false, true, true, true, false, false])
  // A real .torrent file the viewer opens (a double click starts the app with its path): read and added as before.
  const folder = mkdtempSync(join(tmpdir(), 'shiro-link-selftest-'))
  try {
    const file = join(folder, 'Show - 01.torrent')
    writeFileSync(file, Buffer.from('d4:infod6:lengthi1e4:name1:xee'))
    electron.appEvents.get('second-instance')({}, ['shiro.exe', file])
    await new Promise((resolve) => setTimeout(resolve, 100))
    const opened = take()
    assert.equal(opened.length, 1)
    assert.equal(Buffer.from(opened[0].magnet).toString(), 'd4:infod6:lengthi1e4:name1:xee', 'the file\'s own bytes')
    assert.equal(opened[0].outside, undefined, 'the viewer\'s own act: not asked about')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }

  // The app's own button with the fingerprint it was shown for (AutoGrab's "ready to watch"): the fingerprint stays with the pass
  // in the main process, and comes back with the link when the button is clicked.
  const ready = ownLinks.mark({ id: 4242, button: [{ text: 'Watch Now', activation: `shiro://torrent/${TORRENT_URL}`, hash: HASH.toUpperCase() }] })
  assert.deepEqual(Object.keys(ready.button[0]).sort(), ['activation', 'text'], 'the system is given the pass alone')
  assert.ok(!JSON.stringify(ready).toLowerCase().includes(HASH))
  electron.appEvents.get('second-instance')({}, ['shiro.exe', ready.button[0].activation])
  assert.deepEqual(take(), [{ magnet: TORRENT_URL, own: HASH }])
})

await ok('the app\'s own button adds only the release it was shown for: the .torrent when it is that one, else a magnet for its fingerprint', async () => {
  const info = { length: 16384, name: 'Show - 03.mkv', 'piece length': 16384, pieces: createHash('sha1').update(Buffer.alloc(16384)).digest() }
  const bytes = new Uint8Array(bencode.encode({ info }))
  const hash = createHash('sha1').update(bencode.encode(info)).digest('hex')
  const other = new Uint8Array(bencode.encode({ info: { ...info, name: 'Something else.mkv' } }))
  const URL_ = 'https://nyaa.si/download/2104724.torrent'
  const asked = []
  const realFetch = globalThis.fetch
  const answer = { body: bytes, status: 200 }
  globalThis.fetch = async (url) => { asked.push(String(url)); return new Response(answer.body, { status: answer.status }) }
  try {
    // The address answers with the very torrent: its bytes are handed over.
    const same = await ownDownload(URL_, hash)
    assert.ok(same instanceof Uint8Array && Buffer.from(same).equals(Buffer.from(bytes)))
    assert.deepEqual(asked, [URL_])
    // It answers with another torrent (a swapped file, a redirect): not used; a magnet for the fingerprint instead.
    answer.body = other
    const swapped = await ownDownload(URL_, hash, { trackers: ['udp://tracker.example:1337'] })
    assert.equal(swapped, `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent('udp://tracker.example:1337')}`)
    // It does not answer: the same magnet.
    answer.body = 'not found'
    answer.status = 404
    assert.equal(await ownDownload(URL_, hash), `magnet:?xt=urn:btih:${hash}`)
    // A magnet for that fingerprint goes on as it is; one for another torrent hands over nothing.
    asked.length = 0
    assert.equal(await ownDownload(`magnet:?xt=urn:btih:${hash}&dn=Show`, hash), `magnet:?xt=urn:btih:${hash}&dn=Show`)
    assert.equal(await ownDownload(`magnet:?xt=urn:btih:${'b'.repeat(40)}`, hash), '')
    assert.deepEqual(asked, [], 'a magnet fetches nothing')
    // A button that states no fingerprint: its link, as the app's Inbox hands it on.
    assert.equal(await ownDownload(` ${MAGNET} `, null), MAGNET)
    assert.equal(await ownDownload(null, null), '')
  } finally {
    globalThis.fetch = realFetch
  }
})

await ok('passes: random, one per button, held in memory up to a limit', () => {
  const links = createOwnLinks({ max: 3 })
  const marked = [1, 2, 3, 4].map((n) => links.mark({ id: 'not-a-number', button: [{ activation: `shiro://torrent/magnet:?xt=urn:btih:${HASH}&n=${n}` }] }).button[0].activation)
  assert.equal(new Set(marked).size, 4, 'every pass differs')
  for (const address of marked) assert.match(address, /^shiro:\/\/notified\/[0-9a-f]{48}$/, 'no show id when the notification has none')
  assert.equal(links.size, 3)
  assert.deepEqual(links.take(marked[0].slice('shiro://notified/'.length)), { link: null, hash: null, id: null }, 'the oldest pass was let go')
  assert.equal(links.take(marked[3].slice('shiro://notified/'.length) + '/').link, `magnet:?xt=urn:btih:${HASH}&n=4`, 'a trailing slash the system adds is fine')
  assert.equal(links.mark({ title: 'no buttons' }).title, 'no buttons')
  assert.deepEqual(links.mark({ button: [{ activation: 'https://example.com' }, { activation: 'shiro://search/7' }, {}] }).button, [{ activation: 'https://example.com' }, { activation: 'shiro://search/7' }, {}])
})

console.log(`linkDownload selftest: ${passed} passed`)
