/**
 * Whether the app works by itself on a real Android device: its engine comes up, its search index answers, and a torrent is downloaded and
 * played by the device, without a PC's library. A film sent from a PC needs none of these, so it says nothing of them.
 *
 * The torrent is a short test picture made here and seeded from this computer. (The app tells its fingerprint to the public trackers, as
 * that of any torrent; there is nobody else to have it from.)
 * Run it for each version before it is used on a TV or phone:
 *
 *   node scripts/android-device-check.mjs <address of the device in adb> [--package watch.shiro.dev]
 *
 * With `--picture <file>` it keeps a picture of the screen with the subtitles.
 * It does nothing while something is played, or when somebody used the device in the last 10 minutes.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const [device] = process.argv.slice(2)
const PACKAGE = process.argv.includes('--package') ? process.argv[process.argv.indexOf('--package') + 1] : 'watch.shiro.dev'
if (!device || device.startsWith('--')) { console.error('Usage: node scripts/android-device-check.mjs <address of the device in adb> [--package name]'); process.exit(2) }
const sdk = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA || os.homedir(), 'Android/Sdk')
const adbBin = fs.existsSync(path.join(sdk, 'platform-tools')) ? path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb') : 'adb'
const adb = (...args) => execFileSync(adbBin, ['-s', device, ...args], { timeout: 30_000, maxBuffer: 6e7 }).toString()
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (what, ms, look) => { for (const end = Date.now() + ms; Date.now() < end; await wait(500)) { const seen = await look(); if (seen) return seen } throw new Error(`Not within ${Math.round(ms / 1000)} s: ${what}`) }
const pids = () => { try { return adb('shell', 'pidof', PACKAGE).trim().split(/\s+/).filter(Boolean) } catch { return [] } }
const pid = () => pids()[0] || ''
/** Asked more than once: a busy device can fail to answer, and for a moment a second process can go by the same name. */
const isGone = async (id) => { for (let n = 0; n < 5; n++) { if (pids().includes(id)) return false; await wait(1000) } return true }
// Another one each time, or the app goes on where it left the film the last time, and waits there to be asked.
const TITLE = `Shiro engine check ${Date.now().toString(36)}`
const NAME = `${TITLE} - 01.mkv`
const SUBTITLE = 'Zażółć gęślą jaźń'
const FOLDER = path.join(os.tmpdir(), 'shiru-device-check')

if (/active=true/.test(adb('shell', 'dumpsys media_session'))) { console.error('Something is played there: nothing was done.'); process.exit(3) }
const idleMs = Number(/mLastUserActivityTime=\d+ \((\d+) ms ago\)/.exec(adb('shell', 'dumpsys power'))?.[1] ?? NaN)
if (!(idleMs >= 600_000) && !process.argv.includes('--mine')) { console.error(`${idleMs >= 0 ? `Somebody used it ${Math.round(idleMs / 1000)} s ago` : 'It does not say when it was last used'}: nothing was done.`); process.exit(3) }

let page = null
let seeder = null
/** The fingerprint of the test film, once the device may have it. */
let leftBehind = ''
/** Runs a piece of code in the app's page. */
async function connect () {
  const socket = await until('the page of the app', 30_000, () => adb('shell', 'cat /proc/net/unix').match(/webview_devtools_remote_\d+/g)?.find((name) => name.endsWith(`_${pid()}`)))
  adb('forward', 'tcp:19222', `localabstract:${socket}`)
  const target = await until('the page of the app', 30_000, async () => (await (await fetch('http://127.0.0.1:19222/json')).json()).find((one) => one.url.startsWith('https://localhost')))
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let count = 0
  const answers = new Map()
  const errors = []
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    if (message.id) answers.get(message.id)?.(message.result)
    else if (message.method === 'Runtime.exceptionThrown') errors.push(String(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text).slice(0, 300))
  }
  const send = (method, params = {}) => new Promise((resolve) => { const id = ++count; answers.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
  await send('Runtime.enable')
  return { errors, run: async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))?.result?.value, close: () => ws.close() }
}
const player = (name) => page.run(`Capacitor.Plugins.MpvPlayer.getProperty({ name: ${JSON.stringify(name)} }).then((one) => one.value).catch(() => null)`)
/** Takes what the app remembers of the test film out of its memory: how far it was watched, and what it was to tell a PC of it. */
const forget = (title) => page.run(`(async () => {
  const names = ${JSON.stringify([title, title.replaceAll(' ', '+'), encodeURIComponent(title)])} // as it stands in a link as well
  const about = (one) => names.some((name) => (JSON.stringify(one) || '').includes(name))
  const done = (request) => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = reject })
  let count = 0
  for (const { name } of await indexedDB.databases()) {
    const db = await done(indexedDB.open(name))
    for (const store of db.objectStoreNames) {
      for (const key of await done(db.transaction(store).objectStore(store).getAllKeys())) {
        const objects = db.transaction(store, 'readwrite').objectStore(store)
        const record = await done(objects.get(key))
        if (about(key)) { objects.delete(key); count++; continue }
        if (!about(record)) continue
        const { value } = record
        if (Array.isArray(value)) record.value = value.filter((one) => !about(one))
        else if (value && typeof value === 'object') { for (const [part, one] of Object.entries(value)) if (about(one) || about(part)) delete value[part] } else continue
        await done(objects.keyPath ? objects.put(record) : objects.put(record, key))
        count++
      }
    }
    db.close()
  }
  return count
})()`)
const passed = (what) => console.log(`  ok - ${what}`)

try {
  fs.rmSync(FOLDER, { recursive: true, force: true })
  fs.mkdirSync(FOLDER, { recursive: true })
  const share = path.join(FOLDER, path.parse(NAME).name)
  fs.mkdirSync(share)
  const film = path.join(share, NAME)
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24', '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '90', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '4M', '-pix_fmt', 'yuv420p', '-g', '48', '-c:a', 'aac', film])

  // Beside it as most Polish subtitles are saved, in Windows-1250.
  const letters = { ą: 0xb9, ć: 0xe6, ę: 0xea, ł: 0xb3, ń: 0xf1, ó: 0xf3, ś: 0x9c, ź: 0x9f, ż: 0xbf }
  const time = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`
  const lines = Array.from({ length: 18 }, (_, i) => `${i + 1}\r\n${time(i * 5)} --> ${time(i * 5 + 5)}\r\n${SUBTITLE}\r\n\r\n`).join('')
  fs.writeFileSync(film.replace(/mkv$/, 'srt'), Buffer.from([...lines].map((one) => letters[one] ?? one.charCodeAt(0))))

  const { default: WebTorrent } = await import(pathToFileURL(path.join(root, 'client/node_modules/webtorrent/index.js')).href)
  const address = /inet (\d+(?:\.\d+){3}).* (?:wlan|eth)/.exec(adb('shell', 'ip -4 addr'))?.[1] || device.split(':')[0]
  seeder = new WebTorrent({ dht: false, lsd: false, utp: false, secure: 0 }) // the engine on Android takes plain connections only
  const torrent = await new Promise((resolve) => seeder.seed(share, { announce: [] }, resolve))

  adb('shell', 'logcat', '-c')
  adb('shell', 'am', 'force-stop', PACKAGE)
  adb('shell', 'am', 'start', '-n', `${PACKAGE}/watch.shiro.MainActivity`)
  await until('the start of the app', 20_000, pid)
  const started = pid()
  page = await connect()
  await until('the interface', 60_000, () => page.run("document.querySelectorAll('button, [tabindex]').length > 5"))

  // A TV starts its engine only for the first torrent, a phone at once.
  await page.run("Capacitor.Plugins.CapacitorNodeJS.start({ env: { NODE_OPTIONS: '--max-old-space-size=96' } }).catch(() => {}); 1")
  await until('the engine', 30_000, () => page.run("Promise.race([Capacitor.Plugins.CapacitorNodeJS.whenReady().then(() => true, () => false), new Promise((resolve) => setTimeout(resolve, 3000))])"))
  await wait(5000)
  if (await isGone(started)) throw new Error('The app ended when its engine was started')
  passed('the engine comes up and the app stays')

  // Its settings are left as they are: the index is only on for as long as it is asked here.
  const index = (method, payload) => page.run(`new Promise((resolve) => {
    const N = Capacitor.Plugins.CapacitorNodeJS, reqId = 'check-' + Math.random()
    const heard = N.addListener('localIndex:res', ({ args }) => { if (args[0]?.reqId === reqId) { Promise.resolve(heard).then((one) => one.remove()); resolve(args[0].error ? { error: args[0].error } : args[0].result) } })
    N.send({ eventName: 'localIndex:req', args: [{ reqId, method: ${JSON.stringify(method)}, payload: ${JSON.stringify(payload || {})} }] })
    setTimeout(() => resolve({ error: 'no answer' }), 20000)
  })`)
  const before = await index('getStatus')
  if (!before || before.error) throw new Error(`The index does not answer: ${before?.error}`)
  if (!before.running) await index('configure', { ...before.config, enabled: true, port: 8799, downloadSeed: false })
  try {
    const { running, port, error } = await index('getStatus')
    const health = adb('shell', `echo -e 'GET /health.json HTTP/1.0\\r\\n\\r\\n' | nc -w 5 127.0.0.1 ${port}`)
    if (!running || !/"mode":"shiru-embedded"/.test(health)) throw new Error(`The index does not answer on port ${port}: ${error || health.slice(0, 200)}`)
  } finally { if (!before.running) await index('configure', { ...before.config, enabled: before.config?.enabled === true, downloadSeed: false }) }
  passed('the search index answers')

  // As a viewer does it who pastes a link in the app. The engine leaves out trackers in a home
  // network, and addresses in a link, so this computer calls the device instead, at whatever ports the app listens.
  await page.run(`{ const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', ${JSON.stringify(`magnet:?xt=urn:btih:${torrent.infoHash}&dn=${encodeURIComponent(NAME)}`)}); window.dispatchEvent(new ClipboardEvent('paste', { clipboardData })) } 1`)
  leftBehind = torrent.infoHash
  const uid = /userId=(\d+)/.exec(adb('shell', 'dumpsys', 'package', PACKAGE))?.[1]
  const ports = () => [...new Set(adb('shell', 'cat /proc/net/tcp /proc/net/tcp6').split('\n').map((line) => line.trim().split(/\s+/)).filter((part) => part[3] === '0A' && part[7] === uid).map((part) => parseInt(part[1].split(':').at(-1), 16)))]
  const first = await until('the film is played', 90_000, async () => {
    if (!torrent.numPeers) for (const port of ports()) torrent.addPeer(`${address}:${port}`)
    // It is no show the app knows, so it asks.
    await page.run("[...document.querySelectorAll('button, [role=button]')].find((one) => one.textContent.trim() === 'Watch anyway')?.click(); 1")
    const [at, isPaused] = [await player('time-pos'), await player('pause')]
    return at > 1 && isPaused === false && at
  })
  // While the film still comes in a TV has little to spare and can stand still for a moment: that is said, not judged. Then it has to keep up.
  let still = 0
  const began = performance.now()
  for (let before = first; torrent.uploaded < torrent.length || performance.now() - began < 8000;) {
    if (performance.now() - began > 60_000) throw new Error(`Only ${torrent.uploaded} of ${torrent.length} bytes came in a minute`)
    await wait(1000)
    const now = await player('time-pos')
    if (now - before < 0.5) still++
    before = now
  }
  await wait(3000)
  const seen = []
  for (let n = 0; n < 12; n++) { seen.push([performance.now(), await player('time-pos')]); await wait(1000) }
  const [[from, start], [to, at]] = [seen[0], seen.at(-1)]
  const pace = (at - start) / ((to - from) / 1000)
  if (!(pace > 0.95)) throw new Error(`The film does not keep up: ${pace.toFixed(2)} of its pace, ${seen.map(([, time]) => time).join(' ')}`)
  if (!torrent.uploaded) throw new Error('Nothing of it came by torrent')
  if (await isGone(started)) throw new Error('The app ended while it played')
  passed(`a torrent is downloaded and played by the device (${(torrent.uploaded / 1e6).toFixed(1)} MB sent, from ${first.toFixed(1)} to ${at.toFixed(1)} s, at ${pace.toFixed(2)} of its pace${still ? `; it stood still for about ${still} s while it was still coming in` : ''})`)

  const tracks = JSON.parse(await page.run("Capacitor.Plugins.MpvPlayer.getProperty({ name: 'track-list', format: 'node' }).then((one) => JSON.stringify(one.value)).catch(() => 'null')") || 'null')
  const list = typeof tracks === 'string' ? JSON.parse(tracks) : tracks
  const beside = list?.find?.((one) => one.type === 'sub' && one.external)
  if (!beside) throw new Error(`The subtitles beside the film did not come: ${JSON.stringify(list)?.slice(0, 400)}`)
  const read = adb('shell', `run-as ${PACKAGE} cat '${beside['external-filename']}'`)
  if (read.split(SUBTITLE).length - 1 !== 18) throw new Error(`The subtitles are not read right: ${JSON.stringify(read.slice(0, 200))}`)
  if (!beside.selected) throw new Error('The subtitles are not shown')
  if (process.argv.includes('--picture')) {
    const picture = execFileSync(adbBin, ['-s', device, 'exec-out', 'screencap', '-p'], { timeout: 30_000, maxBuffer: 6e7 })
    fs.writeFileSync(process.argv[process.argv.indexOf('--picture') + 1], picture.subarray(Math.max(0, picture.indexOf('\x89PNG', 0, 'latin1')))) // some devices say something first
  }
  passed(`the subtitles beside it are shown, from an old Polish encoding: ${SUBTITLE}`)

  const faults = (adb('shell', 'logcat', '-d').match(/GPU fault/g) || []).length
  if (faults || page.errors.length) throw new Error(`${faults} faults of the picture chip, errors of the page: ${page.errors.join(' | ')}`)
  passed('no fault of the picture chip, no error of the page')
  console.log('Device check passed.')
} catch (err) {
  process.exitCode = 1
  console.error(`Device check FAILED: ${err?.message || err}`)
  const [seeded] = seeder?.torrents || []
  if (seeded) console.error(`Sent by torrent: ${seeded.uploaded} of ${seeded.length} bytes, to ${seeded.numPeers} devices`)
  try { console.error(`On the screen: ${String(await page?.run('document.body.innerText')).replace(/\s+/g, ' ').slice(0, 600)}\nErrors of the page: ${page?.errors.join(' | ')}`) } catch {}
  try { console.error(adb('shell', 'logcat', '-d').split('\n').filter((line) => /SyntaxError|E nodejs|FATAL EXCEPTION|GPU fault/.test(line)).slice(-12).map((line) => line.slice(0, 300)).join('\n')) } catch {}
} finally {
  page?.close()
  for (const clean of [() => adb('forward', '--remove', 'tcp:19222'), () => adb('shell', 'am', 'force-stop', PACKAGE), () => leftBehind && adb('shell', `run-as ${PACKAGE} sh -c 'cd cache && rm -rf "${path.parse(NAME).name}" shiru-cache/${leftBehind} shiru-subs/*"${path.parse(NAME).name}"*'`), () => adb('shell', 'am', 'start', '-n', `${PACKAGE}/watch.shiro.MainActivity`)]) try { clean() } catch {}
  // The app writes down where a film was when it is left, so its memory is only cleared in a new one, that is ended at once.
  if (leftBehind) try {
    await until('the start of the app', 20_000, pid)
    page = await connect()
    await until('the interface', 60_000, () => page.run("document.querySelectorAll('button, [tabindex]').length > 5"))
    await forget(TITLE)
    page.close()
    adb('forward', '--remove', 'tcp:19222')
    adb('shell', 'am', 'force-stop', PACKAGE)
    adb('shell', 'am', 'start', '-n', `${PACKAGE}/watch.shiro.MainActivity`)
  } catch (err) { console.error(`What the app remembers of "${TITLE}" is still there: ${err?.message || err}`) }
  await new Promise((resolve) => (seeder ? seeder.destroy(resolve) : resolve()))
  fs.rmSync(FOLDER, { recursive: true, force: true, maxRetries: 5 })
}
process.exit()
