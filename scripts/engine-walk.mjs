// A walk through the download engine in the running desktop app, as a viewer meets it: releases are played and queued from the
// release list, paused, resumed and removed from the Downloads drawer, and the settings are changed in Settings. What the screen
// shows is read next to what the torrent worker holds and what is on disk.
//
//   node scripts/engine-walk.mjs <point> [--work <dir>] [--shots <dir>] [--build-dir <dir>] [--skip-build]
//   node scripts/engine-walk.mjs serve   (the app and the local swarm stay up until <work>/stop exists; for looking around)
//
// It stands on `pnpm smoke` (scripts/smoke.mjs): the same production build (scripts/smoke-webpack.cjs), the same Electron start on a
// throwaway profile with a debug port, the same way of reading errors from the window and the torrent worker. On top of it:
// - a local swarm: test-pattern videos made with ffmpeg, seeded by a WebTorrent client on 127.0.0.1 behind a local tracker;
// - a release list stand-in that answers POST /rank for Sousou no Frieren (AniList 154587) with those releases, and serves their
//   .torrent files, so every play and download starts from the release list like a viewer's;
// - in the throwaway profile the app's DHT and peer exchange are off and its tracker list (Settings -> Client -> Custom Trackers) is
//   the local tracker alone, so nothing leaves this machine. A download loaded again after a restart asks only that list.
//   µTP is off as well: the local seeder speaks TCP only, and with µTP on the app dials a peer over µTP for most of a minute
//   before it tries TCP (on this walk a release then sat without a connection for minutes, four times; cause not found).
// Nothing of the owner's profile, download folders or accounts is used: every folder is under --work (default: the OS temp dir).
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, lstatSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer as createNetServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const argv = process.argv.slice(2)
const flag = (k) => argv.includes(k)
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
export const WORK = resolve(arg('--work', join(tmpdir(), 'shiru-engine-walk')))
export const SHOTS = resolve(arg('--shots', join(WORK, 'shots')))
const buildDirDefault = join(root, '.local/smoke/build')
mkdirSync(WORK, { recursive: true })
mkdirSync(SHOTS, { recursive: true })
const started = Date.now()
export const log = (m) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(7)}s ${m}`)
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// The main checkout holds node_modules when this runs from a git worktree that has none (as in smoke.mjs).
let mainCheckout = root
try { mainCheckout = resolve(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root }).toString().trim(), '..') } catch {}
const pkgRoot = [root, mainCheckout].find((d) => existsSync(join(d, 'electron/node_modules'))) || root
const clientRoot = [root, mainCheckout].find((d) => existsSync(join(d, 'client/node_modules/webtorrent'))) || root
const req = createRequire(join(pkgRoot, 'electron/package.json'))

const children = []
const closers = []
/** Stop an app this walk started, with the processes under it (each window is one). */
function stopTree (child) {
  if (!child?.pid || child.exitCode != null) return
  try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }) } catch { try { child.kill() } catch {} }
}
async function shutdown () {
  for (const close of closers.splice(0).reverse()) { try { await close() } catch {} }
  for (const c of children) stopTree(c)
}
process.on('exit', () => { for (const c of children) stopTree(c) })

const freePort = () => new Promise((resolve) => { const s = createNetServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)) }) })

function run (cmd, args, opts) {
  return new Promise((resolve) => {
    const c = spawn(cmd, args, { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
    let tail = ''
    const keep = (d) => { tail = (tail + d.toString()).slice(-4000) }
    c.stdout.on('data', keep); c.stderr.on('data', keep)
    c.on('close', (code) => resolve({ code, tail }))
  })
}

// ---------- build (smoke.mjs's, for any checkout) ----------
const codeState = (checkout) => {
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: checkout }).toString().trim()
    const dirty = execFileSync('git', ['diff', 'HEAD', '--', 'common', 'electron', 'client', 'capacitor'], { cwd: checkout, maxBuffer: 64 << 20 }).toString()
    return `${head}:${createHash('sha1').update(dirty).digest('hex')}`
  } catch { return 'unknown' }
}
/** Build `checkout` into `buildDir` unless a build of the same code is there. */
export async function build (checkout = root, buildDir = buildDirDefault) {
  const stampFile = join(buildDir, 'smoke-build-of.txt')
  const state = codeState(checkout)
  let built = null
  try { built = readFileSync(stampFile, 'utf8').trim() } catch {}
  if (built === state && existsSync(join(buildDir, 'main.js')) && existsSync(join(buildDir, 'app.html'))) { log(`build of ${state.slice(0, 8)} is in ${buildDir}`); return buildDir }
  if (flag('--skip-build')) throw new Error(`--skip-build: ${buildDir} holds a build of other code`)
  log(`building ${checkout} (production) into ${buildDir}`)
  const packages = [checkout, mainCheckout].find((d) => existsSync(join(d, 'electron/node_modules'))) || checkout
  const r = await run(process.execPath, [req.resolve('webpack-cli/bin/cli.js'), 'build', '--config', join(checkout, 'scripts/smoke-webpack.cjs')], {
    cwd: join(packages, 'electron'),
    env: { ...process.env, NODE_ENV: 'production', SMOKE_OUT: buildDir, SMOKE_MAIN_CHECKOUT: mainCheckout }
  })
  if (r.code !== 0) throw new Error(`build failed:\n${r.tail}`)
  writeFileSync(stampFile, state)
  return buildDir
}

// ---------- fixtures: test-pattern videos ----------
const SHOW = 'Sousou no Frieren'
const ep = (group, n) => `[${group}] ${SHOW} - ${String(n).padStart(2, '0')} [720p].mkv`
/** Every release of the local swarm. `seconds` x about 31 kB/s is a file's size. */
export const RELEASES = {
  packA: { group: 'WalkA', folder: `[WalkA] ${SHOW} (01-03) [720p]`, files: [1, 2, 3].map((n) => ep('WalkA', n)), seconds: 300 },
  packB: { group: 'WalkB', folder: `[WalkB] ${SHOW} (01-03) [720p]`, files: [1, 2, 3].map((n) => ep('WalkB', n)), seconds: 300 },
  packL: { group: 'WalkL', folder: `[WalkL] ${SHOW} (01-06) [720p]`, files: [1, 2, 3, 4, 5, 6].map((n) => ep('WalkL', n)), seconds: 300 },
  packC: { group: 'WalkC', folder: `[WalkC] ${SHOW} (01-03) [720p]`, files: [1, 2, 3].map((n) => ep('WalkC', n)), seconds: 120 },
  folderF: { group: 'WalkF', folder: `[WalkF] ${SHOW} (01-02) [720p]`, files: [ep('WalkF', 1), ep('WalkF', 2), `Extras/[WalkF] ${SHOW} - NCOP [720p].mkv`], seconds: 60 },
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`single${n}`, { group: `WalkS${n}`, file: ep(`WalkS${n}`, 1), seconds: 60 }])),
  other7: { group: 'WalkT', file: ep('WalkT', 7), seconds: 120 },
  half: { group: 'WalkH', file: ep('WalkH', 1), seconds: 300 },
  paused: { group: 'WalkP', file: ep('WalkP', 1), seconds: 300 }
}
const fixtureDir = join(WORK, 'fixtures')
async function makeVideo (file, seconds, variant) {
  if (existsSync(file) && statSync(file).size > 10_000) return
  mkdirSync(dirname(file), { recursive: true })
  // Noise keeps the encoder from shrinking a test pattern to nothing: the file comes out near the asked bitrate.
  const r = await run(arg('--ffmpeg', 'ffmpeg'), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=24,hue=h=${(variant * 47) % 360},noise=alls=30:allf=t`,
    '-f', 'lavfi', '-i', `sine=frequency=${220 + variant * 20}:sample_rate=44100`, '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-b:v', '200k', '-maxrate', '220k', '-bufsize', '400k', '-g', '48', '-c:a', 'aac', '-b:a', '48k', file], {})
  if (r.code !== 0) throw new Error(`ffmpeg failed for ${file}:\n${r.tail}`)
}
export async function makeFixtures () {
  let variant = 0
  for (const [id, release] of Object.entries(RELEASES)) {
    release.id = id
    release.source = release.folder ? join(fixtureDir, id, release.folder) : join(fixtureDir, id, release.file)
    release.name = release.folder || release.file
    for (const name of release.files || [release.file]) await makeVideo(release.folder ? join(release.source, name) : release.source, release.seconds, ++variant)
  }
  log(`fixtures in ${fixtureDir}`)
}

// ---------- a torrent that is far larger than the free space (never seeded: only its file list matters) ----------
const bencode = (v) => {
  if (typeof v === 'number') return Buffer.from(`i${v}e`)
  if (typeof v === 'string') v = Buffer.from(v)
  if (Buffer.isBuffer(v)) return Buffer.concat([Buffer.from(`${v.length}:`), v])
  if (Array.isArray(v)) return Buffer.concat([Buffer.from('l'), ...v.map(bencode), Buffer.from('e')])
  return Buffer.concat([Buffer.from('d'), ...Object.keys(v).sort().flatMap((k) => [bencode(k), bencode(v[k])]), Buffer.from('e')])
}
function hugeTorrent (announce, bytes) {
  const pieceLength = 16 * 1024 * 1024
  const info = { name: ep('WalkHuge', 1), length: bytes, 'piece length': pieceLength, pieces: randomBytes(20 * Math.ceil(bytes / pieceLength)) }
  return { id: 'huge', name: info.name, title: info.name.replace(/\.mkv$/, ''), group: 'WalkHuge', size: bytes, infoHash: createHash('sha1').update(bencode(info)).digest('hex'), torrentFile: bencode({ announce, 'announce-list': [[announce]], info }), files: [info.name] }
}

// ---------- the local swarm: tracker, seeder, release list ----------
/** @returns {Promise<any>} tracker + seeder + the release list stand-in, with every release's hash and files */
export async function startSwarm ({ uploadLimit = -1, hugeBytes = 0, only = null, sintel = false } = {}) {
  await makeFixtures()
  const { default: WebTorrent } = await import(pathToFileURL(join(clientRoot, 'client/node_modules/webtorrent/index.js')).href)
  const { default: TrackerServer } = await import(pathToFileURL(join(clientRoot, 'client/node_modules/bittorrent-tracker/server.js')).href)
  const tracker = new TrackerServer({ udp: false, ws: false, http: true, stats: false, interval: 15_000 })
  tracker.on('error', (e) => log(`tracker error: ${e.message}`))
  tracker.on('warning', () => {})
  const trackerPort = await freePort()
  await new Promise((resolve) => tracker.listen(trackerPort, '127.0.0.1', resolve))
  const announce = `http://127.0.0.1:${trackerPort}/announce`
  const seeder = new WebTorrent({ dht: false, lsd: false, utp: false, natUpnp: false, natPmp: false, uploadLimit })
  seeder.on('error', (e) => log(`seeder error: ${e.message}`))
  const releases = {}
  for (const release of Object.values(RELEASES)) {
    if (only && !only.includes(release.id)) continue
    const torrent = await new Promise((resolve) => seeder.seed(release.source, { announce: [announce], pieceLength: 65536, name: release.name }, resolve))
    releases[release.id] = { ...release, title: release.name.replace(/\.mkv$/, ''), infoHash: torrent.infoHash, torrentFile: Buffer.from(torrent.torrentFile), size: torrent.length, files: torrent.files.map((f) => f.path.replace(/\\/g, '/')), lengths: torrent.files.map((f) => f.length), torrent }
  }
  if (hugeBytes) releases.huge = hugeTorrent(announce, hugeBytes)
  // The one release of a public swarm: Sintel, the Blender Foundation's open film (CC BY 3.0), from webtorrent.io.
  // Its .torrent file is fetched here and handed out by the release list like the others (the app's worker cannot fetch it from
  // webtorrent.io itself: that site sends no cross-origin header).
  if (sintel) {
    const torrentFile = Buffer.from(await (await fetch('https://webtorrent.io/torrents/sintel.torrent')).arrayBuffer())
    releases.sintel = { id: 'sintel', name: 'Sintel', title: 'Sintel', group: 'Blender', cardKey: 'Sintel', folder: 'Sintel', size: 129_241_752, infoHash: '08ada5a7a6183aae1e09d831df6748d566095a10', torrentFile, files: ['Sintel/Sintel.mp4'] }
  }

  // The release list: one recorded row of the real list as the mould, one row per local release.
  const recorded = JSON.parse(gunzipSync(readFileSync(join(root, 'scripts/rank-stub.fixture.json.gz'))).toString('utf8'))
  const mould = recorded.answers['1'].body
  const stubPort = await freePort()
  const rowOf = (release, index) => ({
    ...mould.sections.recommended[Math.min(index, 1)],
    key: `torrent:${release.infoHash}`, copyKey: `torrent:walk${release.id.toLowerCase()}`, hash: release.infoHash,
    title: release.title, displayName: release.title,
    link: release.link || `http://127.0.0.1:${stubPort}/t/${release.id}.torrent`, pageUrl: null, toshoUrl: null, host: 'walk', hostLabel: 'Local',
    size: release.size, sizeIsPerFile: !release.folder, episodesCovered: release.folder ? release.files.length : 1, packSize: null,
    group: release.group, groupName: release.group, groupCategory: null, fansub: false, ladderSection: '', sectionLabel: '', terms: [{ text: '720p', kind: 'resolution', chip: '#4ade80' }],
    labels: [], scoreBreakdown: { rows: [], total: 100 - index }, uploaded: new Date(Date.UTC(2026, 0, 1 + index)).toISOString()
  })
  let listed = Object.keys(releases)
  const stub = createHttpServer((request, response) => {
    const send = (status, body, type = 'application/json') => { response.writeHead(status, { 'content-type': type, 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' }); response.end(body) }
    if (request.method === 'OPTIONS') return send(204, '')
    const file = /^\/t\/(\w+)\.torrent$/.exec(request.url || '')
    if (request.method === 'GET' && file && releases[file[1]]?.torrentFile) return send(200, releases[file[1]].torrentFile, 'application/x-bittorrent')
    if (request.method === 'POST' && request.url === '/rank') {
      let raw = ''
      request.on('data', (c) => { raw += c })
      request.on('end', () => {
        let b = null
        try { b = JSON.parse(raw) } catch {}
        if (Number(b?.anilistId) !== recorded.anilistId) return send(404, JSON.stringify({ error: 'no grab target' }))
        const rows = listed.map((id, index) => rowOf(releases[id], index))
        send(200, JSON.stringify({ ...mould, episode: Number(b.episode), sections: { ...Object.fromEntries(Object.keys(mould.sections).map((k) => [k, []])), recommended: rows }, pick: { btih: null, pass: false, unknownSwarm: false, reason: 'walk' }, autoplay: null, resolution: { relaxed: false, matched: rows.length, wanted: '1080' } }))
      })
      return
    }
    send(404, JSON.stringify({ error: 'not served by the walk' }))
  })
  await new Promise((resolve) => stub.listen(stubPort, '127.0.0.1', resolve))
  closers.push(() => new Promise((resolve) => { stub.close(); tracker.close(() => {}); seeder.destroy(() => resolve()); setTimeout(resolve, 3000) }))
  log(`swarm up: tracker ${trackerPort}, release list ${stubPort}, ${Object.keys(releases).length} releases`)
  return { releases, seeder, tracker, announce, WebTorrent, stubUrl: `http://127.0.0.1:${stubPort}`, setListed: (ids) => { listed = ids }, throttle: (rate) => seeder.throttleUpload(rate) }
}

// ---------- the app (smoke.mjs's start and debug-port client) ----------
async function connect (url) {
  const ws = new WebSocket(url)
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
  let id = 0
  const pending = new Map()
  const handlers = []
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) } else if (m.method) for (const h of handlers) h(m)
  }
  ws.onclose = () => { for (const answer of pending.values()) answer({ error: { message: 'the debug connection closed' } }); pending.clear() }
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (ws.readyState !== 1) return reject(new Error(`${method}: the debug connection is closed`))
    const n = ++id
    const timer = setTimeout(() => { if (pending.delete(n)) reject(new Error(`${method}: no answer in 30 s`)) }, 30_000)
    pending.set(n, (m) => { clearTimeout(timer); m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result) })
    ws.send(JSON.stringify({ id: n, method, params }))
  })
  return { send, on: (h) => handlers.push(h), ws }
}
const benign = (text) => /ResizeObserver loop/.test(text)
/** Every distinct error the walk's app starts recorded: text -> how often. */
export const errors = new Map()
function watchErrors (client, where) {
  const note = (text) => { const key = `${where} ${text}`; errors.set(key, (errors.get(key) || 0) + 1); log(`  ! ${key.slice(0, 260)}`) }
  client.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails
      const text = d.exception?.description || d.text
      // A thrown plain object says nothing by itself: read what it holds.
      if (text === 'Object' && d.exception?.objectId) {
        client.send('Runtime.getProperties', { objectId: d.exception.objectId, ownProperties: true }).then((r) => {
          note(`uncaught: Object ${JSON.stringify(Object.fromEntries((r.result || []).filter((p) => p.value && p.value.type !== 'function').slice(0, 6).map((p) => [p.name, p.value.value ?? p.value.description ?? p.value.type]))).slice(0, 240)}`)
        }).catch(() => note('uncaught: Object'))
      } else if (!benign(text)) note(`uncaught: ${String(text).split('\n').slice(0, 3).join(' | ')}`)
    } else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) {
      const text = m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')
      if (!benign(text)) note(`console.error: ${text.slice(0, 300)}`)
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      const e = m.params.entry
      if (String(e.url || '').startsWith('file:') && !benign(e.text)) note(`failed load: ${e.url} ${e.text}`)
    }
  })
}

/**
 * Pressing a window's close button sends it the close message (WM_CLOSE). This does the same from outside, for the process this
 * walk started: a few lines of Python (ctypes), written into the walk's folder. Prints sent, refused (the window is disabled) or
 * no window.
 */
function closeWindowScript () {
  const file = join(WORK, 'close-window.py')
  if (!existsSync(file)) {
    writeFileSync(file, [
      'import ctypes, sys',
      'from ctypes import wintypes',
      'pid = int(sys.argv[1])',
      'user32 = ctypes.windll.user32',
      'found = []',
      '@ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)',
      'def each(hwnd, _):',
      '    owner = wintypes.DWORD()',
      '    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))',
      '    if owner.value == pid and user32.IsWindowVisible(hwnd) and not user32.GetWindow(hwnd, 4):',
      '        found.append(hwnd)',
      '    return True',
      'user32.EnumWindows(each, 0)',
      'if not found:',
      "    print('no window')",
      'elif not user32.IsWindowEnabled(found[0]):',
      "    print('refused')",
      'else:',
      '    user32.PostMessageW(found[0], 0x0010, 0, 0)',
      "    print('sent')",
      ''
    ].join('\n'))
  }
  return file
}

/**
 * Start the app on a profile folder (made when missing) and connect to its window and its torrent worker.
 * @param {{ buildDir?: string, profileDir: string, settings?: object | null }} opts `settings`: merged into the profile's settings
 *   (the app's own store) before the screens are used; pass null to leave the profile's settings as they are.
 */
export async function startApp ({ buildDir = buildDirDefault, profileDir, settings = {} }) {
  buildDir ||= buildDirDefault
  mkdirSync(profileDir, { recursive: true })
  const debugPort = await freePort()
  const electron = spawn(req('electron'), [join(buildDir, 'main.js'), `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(profileDir, 'profile')}`], {
    env: { ...process.env, NODE_ENV: 'production', NODE_PATH: [join(pkgRoot, 'electron/node_modules'), join(pkgRoot, 'node_modules')].join(process.platform === 'win32' ? ';' : ':') },
    stdio: 'ignore'
  })
  children.push(electron)
  const exited = new Promise((resolve) => electron.once('exit', resolve))
  log(`app started from ${buildDir} (pid ${electron.pid}, debug port ${debugPort}, profile ${profileDir})`)
  const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json() } catch { return [] } }
  let page = null
  for (let t0 = Date.now(); !page && Date.now() - t0 < 60_000; await sleep(200)) page = (await targets()).find((t) => t.type === 'page' && /\/app\.html/.test(t.url))
  if (!page) throw new Error('the window never opened (60 s)')
  const cdp = await connect(page.webSocketDebuggerUrl)
  watchErrors(cdp, 'window')
  await cdp.send('Runtime.enable'); await cdp.send('Log.enable'); await cdp.send('Page.enable')
  // "Remove from disk" asks with a system question box: its text is kept and it is answered (`app.answer`, yes unless set to false).
  const dialogs = []
  cdp.on((m) => {
    if (m.method !== 'Page.javascriptDialogOpening') return
    dialogs.push(m.params.message)
    cdp.send('Page.handleJavaScriptDialog', { accept: app.answer !== false }).catch(() => {})
  })
  let workerCdp = null
  const attachWorker = async () => {
    const target = (await targets()).find((t) => t.type === 'page' && /\/background\.html/.test(t.url))
    if (!target) return null
    workerCdp = await connect(target.webSocketDebuggerUrl)
    watchErrors(workerCdp, 'torrent worker')
    await workerCdp.send('Runtime.enable'); await workerCdp.send('Log.enable')
    return workerCdp
  }
  for (let t0 = Date.now(); !workerCdp && Date.now() - t0 < 20_000; await sleep(300)) await attachWorker()
  const evalIn = async (client, expr) => {
    const r = await client.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  const app = {
    pid: electron.pid, debugPort, cdp, profileDir, exited, dialogs, answer: true,
    evaluate: (expr) => evalIn(cdp, expr),
    /** Read-only looks into the torrent worker (`globalThis.client`). */
    async worker (expr) {
      if (!workerCdp || workerCdp.ws.readyState !== 1) {
        workerCdp = null
        for (let t0 = Date.now(); !workerCdp && Date.now() - t0 < 10_000; await sleep(300)) await attachWorker().catch(() => null)
        if (!workerCdp) throw new Error('the torrent worker has no window')
        log('  connected to a new torrent worker window')
      }
      return evalIn(workerCdp, expr)
    },
    async waitFor (expr, ms = 20_000) {
      const t0 = Date.now()
      while (Date.now() - t0 < ms) { try { if (await app.evaluate(`!!(${expr})`)) return Date.now() - t0 } catch {} await sleep(150) }
      return null
    },
    async clickAt (x, y, button = 'left') {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: 1 })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: 1 })
    },
    async shot (name) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' })
      const file = join(SHOTS, `${name}.png`)
      writeFileSync(file, Buffer.from(data, 'base64'))
      log(`  screenshot ${file}`)
      return file
    },
    async key (name) {
      const code = { Escape: 27, Enter: 13, Tab: 9 }[name] || 0
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name, windowsVirtualKeyCode: code })
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name, windowsVirtualKeyCode: code })
    },
    type: (text) => cdp.send('Input.insertText', { text }),
    /** Every toast the window showed since it loaded, oldest first. */
    toasts: () => app.evaluate('window.__walkToasts || []'),
    /**
     * Quit as a viewer does: the window's close button (the same close message Windows sends for it), then "Exit" in the
     * question the app asks. The worker saves and the process ends by itself; `true` when it did.
     */
    async quit (patience = 40_000) {
      // The close message is refused while Windows has the window disabled; it is sent again until it is taken (at most a minute).
      let said = ''
      let closing = true
      ;(async () => {
        for (let i = 0; i < 30 && closing; i++) {
          const r = await run(arg('--python', 'python'), [closeWindowScript(), String(electron.pid)], {})
          said += `${r.tail.trim()} `
          if (/sent|no process/.test(r.tail)) break
          await sleep(2000)
        }
      })()
      const closer = { kill: () => { closing = false } }
      const t0 = Date.now()
      const exitButton = '[...document.querySelectorAll("button")].some((b) => b.getBoundingClientRect().width > 0 && b.textContent.trim() === "Exit")'
      // After a question box answered through the debug port ("Remove from disk") Windows keeps the window disabled and the close
      // message is refused for good: a harness effect, so the wait is short then.
      const asked = await app.waitFor(exitButton, dialogs.length ? 12_000 : 90_000).catch(() => null)
      const refused = (said.match(/refused/g) || []).length
      let presses = 0
      if (asked != null) {
        // The question slides in: press Exit once it stands still, and again for as long as it is still shown.
        for (let i = 0; i < 6; i++) {
          let at = await centreOf(app, 'Exit', 'button').catch(() => null)
          for (let n = 0; at && n < 10; n++) { await sleep(250); const now = await centreOf(app, 'Exit', 'button').catch(() => null); if (!now || (Math.abs(now.x - at.x) < 1 && Math.abs(now.y - at.y) < 1)) break; at = now }
          if (!at) break
          await app.clickAt(at.x, at.y).catch(() => {})
          presses++
          await sleep(1500)
          const still = await Promise.race([app.evaluate(exitButton).catch(() => false), sleep(2000).then(() => false)])
          if (!still) break
        }
      } else {
        log(`  the app did not ask "Minimize or Exit?" (close message: ${said.trim().replace(/\s+/g, ' ') || 'not sent yet'}); quitting it through the debug port`)
        await Promise.race([cdp.send('Browser.close').catch(() => {}), sleep(3000)])
      }
      try { closer.kill() } catch {}
      const pressed = Date.now()
      const gone = await Promise.race([exited.then(() => true), sleep(patience).then(() => false)])
      const seconds = Math.round((Date.now() - pressed) / 100) / 10
      let left = null
      if (!gone) {
        // What is still there, for the report: the windows the debug port lists and whether the worker's client was destroyed.
        const kinds = await run('wmic', ['process', 'where', `ParentProcessId=${electron.pid}`, 'get', 'CommandLine'], {})
        left = { windows: (await targets()).map((t) => t.url.split('/').pop()), workerDestroyed: await Promise.race([app.worker('!!globalThis.client?.destroyed').catch(() => 'no answer'), sleep(3000).then(() => 'no answer')]),
          processesUnderIt: (kinds.tail.match(/--type=[\w-]+(?: --utility-sub-type=[\w.]+)?/g) || []).map((k) => k.replace('--type=', '').replace(' --utility-sub-type=', ':')) }
        log(`  the app did not exit in ${patience / 1000} s (${JSON.stringify(left)}); stopping it`)
        stopTree(electron)
        await Promise.race([exited, sleep(5000)])
      }
      await sleep(1500)
      return { asked: asked != null, presses, gone, secondsToExit: seconds, secondsToAsk: Math.round((pressed - t0) / 100) / 10, ...(refused ? { closeRefused: refused } : {}), ...(left ? { left } : {}) }
    }
  }
  // Toasts come and go: keep each one's text as it appears.
  const toastWatch = `(() => { if (window.__walkToasts) return; window.__walkToasts = []; const seen = new WeakSet()
    const look = () => { for (const t of document.querySelectorAll('[data-sonner-toast]')) { const text = t.innerText.replace(/\\n+/g, ' | ').trim(); if (text && !seen.has(t)) { seen.add(t); window.__walkToasts.push(text) } } }
    const start = () => new MutationObserver(look).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
    if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start) })()`
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: toastWatch })
  await app.evaluate(toastWatch).catch(() => {})
  if (settings) {
    // The app writes its first settings a moment after start (smoke.mjs); seed, then reload so every screen reads them.
    await app.waitFor('document.body.innerText.length > 200 && !document.body.innerText.includes("Migrating Your Data")', 45_000)
    await sleep(3000)
    const seed = `(() => { const open = indexedDB.open('default'); open.onsuccess = () => { const db = open.result; if (!db.objectStoreNames.contains('general')) return db.close()
      const tx = db.transaction('general', 'readwrite'); const st = tx.objectStore('general'); const get = st.get('settings')
      get.onsuccess = () => { const v = get.result?.value || {}; const add = ${JSON.stringify(settings)}; st.put({ key: 'settings', value: { ...v, ...add, seasonal: { ...(v.seasonal || {}), ...(add.seasonal || {}) } } }) }
      tx.oncomplete = () => { db.close(); window.__walkSeeded = true } } })()`
    await app.evaluate(seed)
    await app.waitFor('window.__walkSeeded', 5000)
    await cdp.send('Page.reload')
    await sleep(1500)
  }
  await app.waitFor('document.body.innerText.includes("Settings") && document.body.innerText.includes("Library")', 45_000)
  await sleep(4000)
  // The window's reload gives the worker a new torrent client: wait until it is there.
  // On a busy machine this takes a while: the app's own start of the worker timed out twice before a client was there
  // ("WebTorrent heartbeat timeout" in the main process), about 25 s in. Loading the window again only restarts that.
  let client = false
  for (let t0 = Date.now(); !client && Date.now() - t0 < 120_000; await sleep(500)) client = await app.worker('!!globalThis.client && !globalThis.client.destroyed').catch(() => false)
  if (!client) log('  the torrent worker has no client 120 s after the window loaded')
  startApp.last = app
  return app
}

/** The settings every walk profile starts from: the local release list, AutoGrab off, no public network, no Discord presence. */
export const walkSettings = (swarm, downloads, extra = {}) => ({
  releaseIndexUrl: swarm.stubUrl, rssAutoplay: false, torrentPathNew: downloads.replace(/\\/g, '/'), torrentDHT: true, torrentPeX: true, torrentUTP: true, trackers: [swarm.announce], enableRPC: 'disabled',
  seasonal: { enabled: true, autoGrab: false, homeMode: 'seasonal', scheduleView: 'week' }, ...extra
})

// ---------- screen helpers ----------
/** The centre of the smallest visible element whose text is exactly `text` (of tag `tag` when given). */
export const centreOf = (app, text, tag = '*', scope = 'document') => app.evaluate(`(() => { const els = [...${scope}.querySelectorAll(${JSON.stringify(tag)})].filter((e) => e.textContent.trim() === ${JSON.stringify(text)} && e.getBoundingClientRect().width > 0)
  .sort((a, b) => a.querySelectorAll('*').length - b.querySelectorAll('*').length); const e = els[0]; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
export async function clickText (app, text, tag = '*', scope = 'document') {
  const p = await centreOf(app, text, tag, scope)
  if (!p) throw new Error(`nothing on screen reads "${text}"`)
  await app.clickAt(p.x, p.y)
}
export async function nav (app, label) {
  const p = await app.evaluate(`(() => { const e = [...document.querySelectorAll('body *')].find((x) => x.children.length === 0 && x.textContent.trim() === ${JSON.stringify(label)} && x.getBoundingClientRect().left < 80 && x.getBoundingClientRect().width > 0); if (!e) return null; const r = (e.closest('a,button,[role=button]') || e.parentElement).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  if (!p) throw new Error(`no "${label}" in the sidebar`)
  await app.clickAt(p.x, p.y)
  await sleep(600)
}

/** What a folder holds, as { 'relative/path': bytes }. Links are listed, never followed. */
export function diskOf (dir, base = dir, out = {}) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const stats = lstatSync(full)
    const rel = full.slice(base.length + 1).replace(/\\/g, '/')
    if (stats.isSymbolicLink()) out[`${rel} (link)`] = 0
    else if (stats.isDirectory()) { out[`${rel}/`] = 0; diskOf(full, base, out) } else out[rel] = stats.size
  }
  return out
}

export { root, shutdown, freePort, buildDirDefault, flag, arg }

// ---------- what a viewer does on the screens ----------
const PIECE = 65536
const mode = argv[0]
const result = { point: mode, checks: [], notes: [], shots: [], toasts: [], errors: [] }
function check (label, ok, detail) {
  result.checks.push({ label, ok: !!ok, ...(detail !== undefined ? { detail } : {}) })
  log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
  return !!ok
}
const note = (text) => { result.notes.push(text); log(`  note: ${text}`) }
async function shot (app, name) { result.shots.push(await app.shot(name)) }
async function until (read, label, ms = 30_000, every = 300) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await read().catch(() => null)
    if (value) return value
    await sleep(every)
  }
  throw new Error(`timed out: ${label}`)
}

/** Remove a folder this walk made. Links inside it are unlinked first, never followed. */
function safeRemove (dir) {
  if (!existsSync(dir)) return
  if (!resolve(dir).startsWith(WORK) || resolve(dir) === WORK) throw new Error(`not removing ${dir}: outside the walk's folder`)
  const unlink = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name)
      const stats = lstatSync(full)
      if (stats.isSymbolicLink()) rmSync(full, { recursive: false, force: true })
      else if (stats.isDirectory()) unlink(full)
    }
  }
  unlink(dir)
  rmSync(dir, { recursive: true, force: true })
}

/** A fresh profile, a download folder, the swarm and the app. */
async function setup (name, { settings = {}, upload = -1, huge = 0, only = null, sintel = false, publicNetwork = false, buildDir = null } = {}) {
  const dir = join(WORK, name)
  safeRemove(dir)
  const downloads = join(dir, 'downloads')
  mkdirSync(downloads, { recursive: true })
  const swarm = await startSwarm({ uploadLimit: upload, hugeBytes: huge, only, sintel })
  const seed = walkSettings(swarm, downloads, settings)
  // The public swarm needs the app's own way of finding peers: its default trackers, DHT and peer exchange.
  if (publicNetwork) { delete seed.trackers; delete seed.torrentDHT; delete seed.torrentPeX; delete seed.torrentUTP }
  const app = await startApp({ buildDir, profileDir: dir, settings: seed })
  setup.swarm = swarm
  return { dir, downloads, swarm, app }
}
async function finish (apps = []) {
  for (const app of apps) {
    try { result.toasts.push(...await app.toasts()) } catch {}
    try { const quit = await app.quit(); note(`quit at the end: ${JSON.stringify(quit)}`) } catch {}
  }
  await shutdown()
  result.errors = [...errors].map(([text, count]) => ({ text, count }))
  result.ok = result.checks.every((c) => c.ok)
  writeFileSync(join(WORK, `report-${mode}.json`), JSON.stringify(result, null, 1))
  console.log(`\n${mode}: ${result.checks.filter((c) => c.ok).length}/${result.checks.length} checks ok; ${result.errors.length} distinct console errors; report ${join(WORK, `report-${mode}.json`)}`)
  for (const c of result.checks.filter((c) => !c.ok)) console.log(`  FAILED: ${c.label} ${JSON.stringify(c.detail ?? '')}`)
  for (const e of result.errors) console.log(`  ERROR x${e.count}: ${e.text.slice(0, 300)}`)
  process.exit(result.ok ? 0 : 1)
}

/** Every loaded torrent as the worker holds it (read only). */
async function engine (app) {
  return JSON.parse(await app.worker(`JSON.stringify((globalThis.client?.torrents || []).map((t) => ({ hash: t.infoHash, name: t.name, current: !!t.current, staging: !!t.staging, seeding: !!t.seeding,
    userPaused: !!t._userPaused, held: !!t._priorityPaused, seedStopped: !!t._seedStopped, enginePaused: !!t.paused, streamOnly: !!t._streamOnly, done: !!t.done, wanted: [...(t._wantedFileIndexes || [])],
    peers: t.numPeers || 0, wires: (t.wires || []).map((w) => w.type), down: Math.round(t.downloadSpeed || 0), path: t.path, pieceLength: t.pieceLength || 0,
    announce: t.announce || [], watched: !!globalThis.client.currentFile && (t.files || []).indexOf(globalThis.client.currentFile),
    files: (t.files || []).map((f) => ({ name: f.name, length: f.length, downloaded: f.downloaded, done: !!f.done })) })))`))
}
const tor = async (app, release) => (await engine(app)).find((t) => t.hash === release.infoHash) || null
const untouched = (file) => !file.done && file.downloaded <= 2 * PIECE
const fetched = (t) => t.files.reduce((sum, f) => sum + f.downloaded, 0)
const video = (app) => app.evaluate('(() => { const v = document.querySelector("video"); return v ? { t: v.currentTime, paused: v.paused, ready: v.readyState, error: v.error?.message || null } : null })()')

/** Search -> the show -> its episode: the release list for that episode. */
async function releaseList (app, episode) {
  await app.key('Escape'); await sleep(300)
  await app.key('Escape'); await sleep(300)
  const titleSeen = `[...document.querySelectorAll('.title')].some((e) => e.textContent.trim() === ${JSON.stringify(SHOW)} && e.getBoundingClientRect().width > 0)`
  for (let attempt = 1; ; attempt++) {
    await nav(app, 'Search')
    await sleep(1200)
    if ((await app.waitFor(titleSeen, 1500)) != null) break
    // The Search page's title field: the first search box that is really on screen (other pages keep their fields in the document).
    const input = await app.evaluate(`(() => { for (const i of document.querySelectorAll('input[type=search]')) { const r = i.getBoundingClientRect(); if (r.width < 20 || r.top < 0 || r.top > 300) continue
      const x = r.x + r.width / 2; const y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); if (top === i || i.contains(top) || top?.contains(i)) return { x, y } } return null })()`)
    if (input) {
      await app.clickAt(input.x, input.y)
      await app.evaluate('document.activeElement?.select?.()')
      await app.type(SHOW)
      // AniList answers slowly when it is limiting this address (other sessions use it too): the app tries again by itself.
      if ((await app.waitFor(titleSeen, 80_000)) != null) break
    }
    if (attempt === 3) throw new Error(`Search found no "${SHOW}"`)
    log(`  Search showed no "${SHOW}" yet; trying again`)
    await nav(app, 'Home')
    await sleep(1500)
  }
  await sleep(600)
  await clickText(app, SHOW, '.title')
  // The row is pressed at its title. A toast can lie over the title of the first rows: it is closed first (`covered`).
  const episodeAt = `(() => { const e = [...document.querySelectorAll('.title')].find((x) => /^${episode}\\. /.test(x.textContent.trim()) && x.getBoundingClientRect().width > 0); if (!e) return null; e.scrollIntoView({ block: 'center' })
    const r = e.getBoundingClientRect(); const x = Math.round(r.x + Math.min(r.width / 2, 120)); const y = Math.round(r.y + r.height / 2); const top = document.elementFromPoint(x, y)
    return { x, y, covered: !!top?.closest?.('[data-sonner-toast], [data-sonner-toaster]') } })()`
  if ((await app.waitFor(episodeAt, 25_000)) == null) throw new Error(`the show page lists no episode ${episode}`)
  // The show page slides in: click only once the row stands still and nothing lies over it.
  let at = await app.evaluate(episodeAt)
  for (let i = 0; i < 40; i++) {
    await sleep(300)
    const now = await app.evaluate(episodeAt)
    if (now?.covered) {
      const close = await app.evaluate(`(() => { const b = document.querySelector('[data-sonner-toast] [data-close-button], [data-sonner-toast] button[aria-label="Close toast"]'); if (!b) return null; const r = b.getBoundingClientRect(); return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })()`)
      if (close) await app.clickAt(close.x, close.y)
      at = null
      continue
    }
    if (now && at && now.x === at.x && now.y === at.y) break
    at = now
  }
  if (!at) throw new Error(`episode ${episode}'s row stayed covered`)
  await app.clickAt(at.x, at.y)
  const listReady = '[...document.querySelectorAll(".modal-soft .card.bg-dark.p-15")].filter((c) => c.getBoundingClientRect().width > 0 && c.innerText.trim().length > 20).length > 0'
  if ((await app.waitFor(listReady, 40_000)) == null) throw new Error(`the release list for episode ${episode} did not open`)
  await sleep(500)
}
/** Right-click a release in the open list and take a menu entry ("Play now", "Download as torrent"). */
async function fromList (app, release, label) {
  const p = await centreOf(app, release.title)
  if (!p) throw new Error(`the release list has no "${release.title}"`)
  await app.clickAt(p.x, p.y, 'right')
  if ((await app.waitFor('document.querySelector(".route-menu-item")', 5000)) == null) throw new Error('the release menu did not open')
  await sleep(200)
  await clickText(app, label, '.route-menu-item span')
  await sleep(800)
}
async function playFromList (app, episode, release) {
  await releaseList(app, episode)
  await fromList(app, release, 'Play now')
  await until(async () => (await tor(app, release))?.current, `${release.name} is loaded in the player`, 30_000)
  log(`  playing ${release.name}, episode ${episode}`)
}
async function queueFromList (app, episode, release) {
  await releaseList(app, episode)
  await fromList(app, release, 'Download as torrent')
  log(`  queued ${release.name} for episode ${episode}`)
  await app.key('Escape'); await sleep(300)
}

/** Library, with the Downloads drawer open. */
async function openDrawer (app) {
  await app.key('Escape'); await sleep(300)
  await nav(app, 'Library')
  if ((await app.waitFor('document.querySelector(".drawer-bar")', 15_000)) == null) throw new Error('no Downloads bar on the Library page')
  if (!(await app.evaluate('!!document.querySelector(".download-drawer.expanded")'))) {
    const p = await app.evaluate('(() => { const r = document.querySelector(".drawer-bar").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()')
    await app.clickAt(p.x, p.y)
    await app.waitFor('document.querySelector(".download-drawer.expanded")', 5000)
  }
  await sleep(700)
}
const cardKey = (release) => release.cardKey || `[${release.group}]`
const drawerLabel = (app) => app.evaluate('document.querySelector(".drawer-bar")?.innerText.trim() || null')
const cards = (app) => app.evaluate('[...document.querySelectorAll(".torrent-card")].filter((c) => c.getBoundingClientRect().width > 0).map((c) => c.innerText.replace(/\\n+/g, " | "))')
const card = async (app, release) => (await cards(app)).find((text) => text.includes(cardKey(release))) || null
/** Right-click a download's row and take a menu entry; returns the entries the menu offered. */
async function cardMenu (app, release, label) {
  const p = await app.evaluate(`(() => { const c = [...document.querySelectorAll('.torrent-card')].find((c) => c.getBoundingClientRect().width > 0 && c.innerText.includes(${JSON.stringify(cardKey(release))})); if (!c) return null
    const n = c.querySelector('.row-name') || c; n.scrollIntoView({ block: 'center' }); const r = n.getBoundingClientRect(); return { x: r.x + Math.min(r.width / 2, 160), y: r.y + r.height / 2 } })()`)
  if (!p) throw new Error(`no row for ${release.name} in Downloads`)
  await app.clickAt(p.x, p.y, 'right')
  if ((await app.waitFor('document.querySelector(".card-menu-item")', 5000)) == null) throw new Error('the row menu did not open')
  await sleep(200)
  const offered = await app.evaluate('[...document.querySelectorAll(".card-menu-item")].map((b) => b.innerText.replace(/\\n+/g, " ").trim())')
  if (label) { await clickText(app, label, '.card-menu-item .menu-item-label'); await sleep(600) } else { await app.key('Escape'); await sleep(200) }
  return offered
}

async function clientSettings (app) {
  await app.key('Escape'); await sleep(300)
  await nav(app, 'Settings')
  await sleep(500)
  await clickText(app, 'Client')
  if ((await app.waitFor('document.querySelector("#torrent-persist")', 10_000)) == null) throw new Error('Settings -> Client did not open')
  await sleep(300)
}
/** A setting's card: its title and description as shown, its switch or number. */
const settingText = (app, title) => app.evaluate(`(() => { const t = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(title)} && e.getBoundingClientRect().width > 0); if (!t) return null
  const cardEl = t.parentElement.parentElement; t.scrollIntoView({ block: 'center' }); const box = cardEl.querySelector('input'); return { text: t.parentElement.innerText.replace(/\\n+/g, ' | '), value: box ? (box.type === 'checkbox' ? box.checked : box.value) : null } })()`)
async function setSwitch (app, id, on) {
  if ((await app.evaluate(`document.querySelector('#${id}').checked`)) === on) return
  const p = await app.evaluate(`(() => { const l = document.querySelector('label[for="${id}"]'); l.scrollIntoView({ block: 'center' }); const r = l.getBoundingClientRect(); return { x: r.x + 14, y: r.y + r.height / 2 } })()`)
  await app.clickAt(p.x, p.y)
  if ((await app.waitFor(`document.querySelector('#${id}').checked === ${on}`, 4000)) == null) throw new Error(`the switch ${id} did not change`)
  await sleep(600)
}
async function setNumber (app, title, value) {
  const p = await app.evaluate(`(() => { const t = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent.trim() === ${JSON.stringify(title)} && e.getBoundingClientRect().width > 0)
    const i = t.parentElement.parentElement.querySelector('input[type=number]'); i.scrollIntoView({ block: 'center' }); const r = i.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
  await app.clickAt(p.x, p.y)
  await app.evaluate('document.activeElement?.select?.()')
  await app.type(String(value))
  await app.key('Tab')
  await sleep(800)
}

/** A second client that asks the app for a release: how many bytes the app gave it in `ms`. */
async function leech (swarm, app, release, ms = 6000) {
  const port = await app.worker('globalThis.client.torrentPort')
  const dir = join(WORK, `leech-${Date.now()}`)
  const client = new swarm.WebTorrent({ dht: false, lsd: false, tracker: false, utp: false, natUpnp: false, natPmp: false })
  client.on('error', () => {})
  const torrent = await new Promise((resolve) => { const t = client.add(release.torrentFile, { path: dir, announce: [] }); t.once('ready', () => resolve(t)) })
  torrent.addPeer(`127.0.0.1:${port}`)
  await sleep(ms)
  const got = torrent.downloaded
  await new Promise((resolve) => client.destroy(() => resolve()))
  await sleep(300)
  safeRemove(dir)
  return got
}
/**
 * How many bytes of a file hold data (are not zero). The store writes a neighbour's shared edge piece at its place in the file, so a
 * file before the wanted one shows at its full size in the folder while holding one piece of data.
 */
function dataBytes (file) {
  try { const bytes = readFileSync(file); let n = 0; for (let i = 0; i < bytes.length; i++) if (bytes[i]) n++; return n } catch { return 0 }
}
/** A file of a release that was not wanted holds at most its shared edge pieces. */
const edgeOnly = (downloads, release, index) => dataBytes(join(downloads, release.files[index])) <= 2 * PIECE
const sizesOf = (downloads, release) => Object.fromEntries(Object.entries(diskOf(downloads)).filter(([path]) => path.startsWith(release.folder || release.name)))

// ---------- the points ----------
const points = {
  // 1. An episode of pack A plays; pack B is queued for one episode. With "Streamed Download" on B waits until the watched
  // episode is whole, with it off B downloads at once; either way B fetches only that episode's file.
  async p1 () {
    const { app, swarm, downloads } = await setup('p1', { only: ['packA', 'packB', 'packC', 'packL'], upload: 60_000 })
    const { packA: A, packB: B, packC: C, packL: L } = swarm.releases
    await clientSettings(app)
    const streamed = await settingText(app, 'Streamed Download')
    note(`Settings: ${streamed.text} = ${streamed.value ? 'On' : 'Off'}`)
    check('Streamed Download is on in a fresh profile', streamed.value === true)

    await playFromList(app, 1, A)
    await until(async () => (await video(app))?.t > 1, 'the episode of pack A plays', 150_000)
    await queueFromList(app, 1, B)
    await until(() => tor(app, B), 'pack B is in the engine', 20_000)
    await sleep(10_000)
    let a = await tor(app, A)
    let b = await tor(app, B)
    check('pack A: the watched episode is still downloading', !a.files[0].done, `${a.files[0].downloaded} of ${a.files[0].length} bytes`)
    check('Streamed Download on: pack B waits while the episode is watched', fetched(b) <= 2 * PIECE, `${fetched(b)} bytes of B fetched after 10 s`)
    await openDrawer(app)
    note(`Downloads while B waits: ${JSON.stringify(await cards(app))}; bar "${await drawerLabel(app)}"`)
    await shot(app, '01a-streamed-on-B-waits')
    check('the video keeps playing meanwhile', (await video(app))?.paused === false, await video(app))
    swarm.throttle(-1)
    await until(async () => (await tor(app, A)).files[0].done, 'the watched episode is whole', 180_000)
    await until(async () => (await tor(app, B)).files[0].done, "pack B's episode downloads once the watched one is whole", 120_000)
    await sleep(3000)
    a = await tor(app, A); b = await tor(app, B)
    check('pack B fetched only episode 1', b.wanted.join() === '0' && untouched(b.files[1]) && untouched(b.files[2]), b.files.map((f) => f.downloaded))
    check('pack A fetched only the watched episode', untouched(a.files[1]) && untouched(a.files[2]), a.files.map((f) => f.downloaded))
    const diskB = sizesOf(downloads, B)
    note(`pack B on disk: ${JSON.stringify(diskB)}`)
    check("on disk: B's episode 1 whole, the others hold at most an edge piece of data", diskB[B.files[0]] === B.lengths[0] && [1, 2].every((i) => edgeOnly(downloads, B, i)), [1, 2].map((i) => dataBytes(join(downloads, B.files[i]))))
    await openDrawer(app)
    note(`Downloads after: ${JSON.stringify(await cards(app))}`)
    await shot(app, '01b-streamed-on-B-done')

    // The other state of the setting.
    await clientSettings(app)
    await setSwitch(app, 'torrent-streamed-download', false)
    await until(async () => (await app.worker('globalThis.client.settings.torrentStreamedDownload')) === false, 'the worker has the setting', 5000)
    swarm.throttle(60_000)
    await playFromList(app, 1, C)
    await until(async () => (await video(app))?.t > 0.5, 'the episode of pack C plays', 150_000)
    await queueFromList(app, 1, L)
    await until(() => tor(app, L), 'pack L is in the engine', 20_000)
    // The seeder gives 60 kB/s in all, so the queued pack gets its share slowly: up to 40 s for its first pieces, while the watched
    // episode (3.8 MB) is still far from whole.
    let c = await tor(app, C)
    let l = await tor(app, L)
    for (let t0 = Date.now(); Date.now() - t0 < 40_000 && fetched(l) <= PIECE && !c.files[0].done; await sleep(1000)) { c = await tor(app, C); l = await tor(app, L) }
    check('Streamed Download off: the queued pack downloads while an episode is watched', !c.files[0].done && fetched(l) > PIECE, `watched episode ${c.files[0].downloaded}/${c.files[0].length}, queued pack ${fetched(l)} bytes (peers ${l.peers}, ${l.down} B/s, held ${l.held}, paused ${l.enginePaused})`)
    note(`Streamed Download off: the played pack wants files ${JSON.stringify(c.wanted)} (every episode of the batch, as the setting says)`)
    await openDrawer(app)
    note(`Downloads with the setting off: ${JSON.stringify(await cards(app))}`)
    await shot(app, '01c-streamed-off-both-download')
    swarm.throttle(-1)
    await until(async () => (await tor(app, L)).files[0].done, "pack L's episode finishes", 120_000)
    await sleep(3000)
    l = await tor(app, L)
    check('pack L (queued for episode 1) fetched only episode 1', l.wanted.join() === '0' && l.files.slice(1).every(untouched), l.files.map((f) => f.downloaded))
    const diskL = sizesOf(downloads, L)
    check("on disk: L's episode 1 whole, the others hold at most an edge piece of data", diskL[L.files[0]] === L.lengths[0] && [1, 2, 3, 4, 5].every((i) => edgeOnly(downloads, L, i)), diskL)
    await finish([app])
  },

  // 2. File 3 of a large pack is played, then a different release: only file 3 of the pack stays wanted.
  async p2 () {
    // The other release is for episode 7, which the pack does not hold: an episode the loaded pack holds is played from that pack
    // when its row is pressed on the show page (seen on this walk: pressing episode 1 played file 1 of the pack).
    const { app, swarm, downloads } = await setup('p2', { only: ['packL', 'other7'], upload: 100_000 })
    const { packL: L, other7: C } = swarm.releases
    await playFromList(app, 3, L)
    await until(async () => (await video(app))?.t > 1, 'episode 3 of the pack plays', 150_000)
    let l = await tor(app, L)
    check('the pack wants only file 3 while it plays', l.wanted.join() === '2', l.wanted)
    await sleep(4000)
    l = await tor(app, L)
    note(`moving on with episode 3 at ${l.files[2].downloaded} of ${l.files[2].length} bytes`)
    await playFromList(app, 7, C)
    await until(async () => (await video(app))?.t > 0.5, 'the other release plays', 150_000)
    swarm.throttle(-1)
    await until(async () => (await tor(app, C)).files[0].done, 'the other release finishes its episode', 120_000)
    await until(async () => (await tor(app, L))?.files[2].done, 'file 3 of the pack still finishes', 120_000)
    await sleep(4000)
    l = await tor(app, L)
    check('the pack is still loaded and wants only file 3', l && l.wanted.join() === '2', l?.wanted)
    check('no other file of the pack was downloaded', [0, 1, 3, 4, 5].every((i) => untouched(l.files[i])), l.files.map((f) => f.downloaded))
    const before = fetched(l)
    await sleep(6000)
    l = await tor(app, L)
    check('and nothing of it keeps downloading', fetched(l) === before && l.down === 0, { bytes: fetched(l), speed: l.down })
    const disk = sizesOf(downloads, L)
    note(`pack L in the folder (sizes as the folder shows them): ${JSON.stringify(disk)}; bytes of data in each: ${JSON.stringify(L.files.map((f) => dataBytes(join(downloads, f))))}`)
    check('on disk: file 3 whole, the others hold at most an edge piece of data', disk[L.files[2]] === L.lengths[2] && [0, 1, 3, 4, 5].every((i) => edgeOnly(downloads, L, i)), L.files.map((f) => dataBytes(join(downloads, f))))
    // What each file really takes (Explorer's "Size on disk"): a file that was not wanted takes the room of its edge pieces,
    // not its whole length. A file system keeps such a file in units of up to 64 KiB per piece written.
    const room = L.files.map((f) => { try { return statSync(join(downloads, f)).blocks * 512 } catch { return 0 } })
    note(`room each file of pack L takes on disk: ${JSON.stringify(room)}`)
    check('on disk: a file that was not wanted takes the room of its edge pieces, not its length', [0, 1, 3, 4, 5].every((i) => room[i] <= 4 * 65_536), room)
    await openDrawer(app)
    note(`Downloads: ${JSON.stringify(await cards(app))}`)
    check('the pack reads finished', /100%/.test(await card(app, L) || ''), await card(app, L))
    await shot(app, '02-played-file-3-then-another-release')
    await finish([app])
  },

  // 3. A pack queued for one episode reads finished at 100% of what was wanted; a second episode queued later downloads.
  async p3 () {
    const { app, swarm, downloads } = await setup('p3', { only: ['packA'] })
    const { packA: A } = swarm.releases
    await queueFromList(app, 1, A)
    await until(async () => { const t = await tor(app, A); return t?.seeding && t.files[0].done }, 'the pack is finished with episode 1', 60_000)
    await openDrawer(app)
    await until(async () => /100%/.test(await card(app, A) || ''), 'the row reads 100%', 15_000)
    let a = await tor(app, A)
    check('the row reads 100% and Seeding', /100% \| Seeding/.test(await card(app, A)), await card(app, A))
    check('with two of three episodes never fetched', untouched(a.files[1]) && untouched(a.files[2]), a.files.map((f) => f.downloaded))
    note(`bar "${await drawerLabel(app)}"`)
    await shot(app, '03a-pack-finished-for-episode-1')
    await queueFromList(app, 2, A)
    await until(async () => (await tor(app, A))?.files[1].done, 'episode 2 of the same pack downloads', 60_000)
    await until(async () => (await tor(app, A))?.seeding, 'the pack is finished again', 20_000)
    await sleep(2000)
    a = await tor(app, A)
    check('the pack now wants episodes 1 and 2', a.wanted.sort().join() === '0,1', a.wanted)
    check('episode 3 was not fetched', untouched(a.files[2]), a.files.map((f) => f.downloaded))
    const disk = sizesOf(downloads, A)
    check('on disk: episodes 1 and 2 whole, episode 3 holds at most an edge piece of data', disk[A.files[0]] === A.lengths[0] && disk[A.files[1]] === A.lengths[1] && edgeOnly(downloads, A, 2), disk)
    await openDrawer(app)
    await until(async () => /100%/.test(await card(app, A) || ''), 'the row reads 100% again', 15_000)
    check('the row reads 100% and Seeding again', /100% \| Seeding/.test(await card(app, A)), await card(app, A))
    await shot(app, '03b-second-episode-of-the-pack')
    await finish([app])
  },

  // 4. Pause, quit, start again: the row is there, reads Paused, and Resume continues from the bytes it had (local swarm).
  async p4 () {
    const { app, swarm, downloads, dir } = await setup('p4', { only: ['half'], upload: 100_000 })
    const { half: H } = swarm.releases
    await pauseQuitResume(app, swarm, dir, downloads, H, { pauseAt: 2_500_000, shots: '04' })
  },
  // 4, public swarm: the same with Sintel, to see that peers are found again after the restart and Resume.
  async p4pub () {
    const { app, swarm, downloads, dir } = await setup('p4pub', { only: [], sintel: true, publicNetwork: true })
    await pauseQuitResume(app, swarm, dir, downloads, swarm.releases.sintel, { pauseAt: 4_000_000, shots: '04pub', publicSwarm: true })
  },

  // 5. "Remove from disk": a single file, a folder release, and a folder release that holds a file and a link of the viewer's.
  async p5 () {
    const { app, swarm, downloads, dir } = await setup('p5', { only: ['single6', 'packC', 'folderF'] })
    const { single6: S, packC: C, folderF: F } = swarm.releases
    for (const release of [S, C, F]) {
      await queueFromList(app, 1, release)
      await until(async () => (await tor(app, release))?.seeding, `${release.name} is finished`, 60_000)
    }
    const mine = join(downloads, 'my own notes.txt')
    writeFileSync(mine, 'mine')
    await openDrawer(app)
    note(`before: ${JSON.stringify(await cards(app))}`)
    note(`disk before: ${JSON.stringify(diskOf(downloads))}`)
    await shot(app, '05a-before-remove')

    // A single-file download, still loaded.
    note(`row menu: ${JSON.stringify(await cardMenu(app, S, 'Remove from disk'))}`)
    await until(async () => !(await card(app, S)), 'the single-file row is gone', 15_000)
    await sleep(1000)
    check('single file: the question names the release and the deletion', /delete its files from disk/.test(app.dialogs.at(-1) || ''), app.dialogs.at(-1))
    check('single file: its file is gone', !existsSync(join(downloads, S.name)), Object.keys(diskOf(downloads)))

    // A folder release with nothing else in its folder.
    await cardMenu(app, C, 'Remove from disk')
    await until(async () => !(await card(app, C)), 'the folder release row is gone', 15_000)
    await sleep(1000)
    check('folder release: its files and its folder are gone', !existsSync(join(downloads, C.folder)), Object.keys(diskOf(downloads)).filter((p) => p.startsWith(C.folder)))

    // A folder release in the finished list, with the viewer's own file inside and a link where its Extras folder was.
    await cardMenu(app, F, 'Stop Seeding')
    await until(async () => !(await tor(app, F)) && /Completed/.test(await card(app, F) || ''), 'the folder release is stopped and listed as Completed', 20_000)
    const folder = join(downloads, F.folder)
    const outside = join(dir, 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, `[WalkF] ${SHOW} - NCOP [720p].mkv`), 'mine, outside the download folder')
    writeFileSync(join(folder, 'my subtitle notes.txt'), 'mine')
    const extras = join(folder, 'Extras')
    note(`the release folder before the link: ${JSON.stringify(sizesOf(downloads, F))}`)
    if (existsSync(extras)) rmSync(extras, { recursive: true })
    const { symlinkSync } = await import('node:fs')
    symlinkSync(outside, extras, 'junction')
    await cardMenu(app, F, 'Remove from disk')
    await until(async () => !(await card(app, F)), 'the row is gone', 15_000)
    await sleep(1000)
    const after = diskOf(downloads)
    note(`disk after: ${JSON.stringify(after)}`)
    check('folder with a link: the episode it downloaded is gone', !existsSync(join(folder, ep('WalkF', 1))), after)
    check("the viewer's file inside the release folder stays", existsSync(join(folder, 'my subtitle notes.txt')) && readFileSync(join(folder, 'my subtitle notes.txt'), 'utf8') === 'mine')
    check('the link stays and is not followed', lstatSync(extras).isSymbolicLink() && readFileSync(join(outside, `[WalkF] ${SHOW} - NCOP [720p].mkv`), 'utf8') === 'mine, outside the download folder')
    check('the file placed beside the releases stays', readFileSync(mine, 'utf8') === 'mine')
    check('the download folder itself stays', existsSync(downloads))
    note(`questions asked: ${JSON.stringify(app.dialogs)}`)
    await openDrawer(app)
    note(`after: ${JSON.stringify(await cards(app))}; bar "${await drawerLabel(app)}"`)
    await shot(app, '05b-after-remove')
    await finish([app])
  },

  // 6. Seeding limit: 4 finished, limit 2 -> the 2 newest share; a fifth rotates the set; limit 0 -> all share. No file is deleted.
  async p6 () {
    const ids = ['single1', 'single2', 'single3', 'single4', 'single5']
    const { app, swarm, downloads } = await setup('p6', { only: ids })
    const [s1, s2, s3, s4, s5] = ids.map((id) => swarm.releases[id])
    for (const release of [s1, s2, s3, s4]) {
      await queueFromList(app, 1, release)
      await until(async () => (await tor(app, release))?.seeding, `${release.name} is finished`, 60_000)
      await sleep(1200)
    }
    // A finished download past the limit is no longer loaded into the engine (client/lib/finishedShelf.js): not loaded = stopped.
    const stoppedOf = async (list) => (await Promise.all(list.map((r) => tor(app, r)))).map((t) => !t)
    const allThere = (list) => list.every((r) => { try { return statSync(join(downloads, r.name)).size === r.size } catch { return false } })
    await openDrawer(app)
    check('no limit (the default 0): all four share', (await stoppedOf([s1, s2, s3, s4])).every((v) => v === false), await cards(app))
    await clientSettings(app)
    const limit = await settingText(app, 'Seeding Limit')
    note(`Settings: ${limit.text} = ${limit.value}`)
    await setNumber(app, 'Seeding Limit', 2)
    await shot(app, '06a-settings-seeding-limit-2')
    await until(async () => (await app.worker('globalThis.client.settings.seedingLimit')) === 2, 'the worker has the limit', 8000)
    await until(async () => (await stoppedOf([s1, s2, s3, s4])).join() === 'true,true,false,false', 'the two older ones stop', 15_000)
    await openDrawer(app)
    await sleep(5500) // the lists are sent every 5 s
    let rows = await Promise.all([s1, s2, s3, s4].map((r) => card(app, r)))
    note(`limit 2: ${JSON.stringify(rows)}; bar "${await drawerLabel(app)}"`)
    check('limit 2: the two newest read Seeding, the two older read Completed', /Completed/.test(rows[0]) && /Completed/.test(rows[1]) && /Seeding/.test(rows[2]) && /Seeding/.test(rows[3]), rows)
    check('limit 2: all four files are on disk', allThere([s1, s2, s3, s4]), diskOf(downloads))
    const older = await leech(swarm, app, s1)
    const newer = await leech(swarm, app, s4)
    check('limit 2: another peer gets nothing of an older one and all of a newer one', older === 0 && newer === s4.size, { older, newer })
    await shot(app, '06b-limit-2')
    note(`menu of a row the limit stopped: ${JSON.stringify(await cardMenu(app, s1, null))}; of one that shares: ${JSON.stringify(await cardMenu(app, s4, null))}`)

    await queueFromList(app, 1, s5)
    await until(async () => (await tor(app, s5))?.seeding, 'the fifth is finished', 60_000)
    await until(async () => (await stoppedOf([s1, s2, s3, s4, s5])).join() === 'true,true,true,false,false', 'the set rotates', 15_000)
    await openDrawer(app)
    await sleep(5500)
    rows = await Promise.all([s1, s2, s3, s4, s5].map((r) => card(app, r)))
    note(`a fifth: ${JSON.stringify(rows)}; bar "${await drawerLabel(app)}"`)
    check('a fifth: the two newest read Seeding, the three older read Completed', rows.slice(0, 3).every((r) => /Completed/.test(r)) && rows.slice(3).every((r) => /Seeding/.test(r)), rows)
    check('a fifth: all five files are on disk', allThere([s1, s2, s3, s4, s5]), diskOf(downloads))
    await shot(app, '06c-fifth-rotates')

    await clientSettings(app)
    await setNumber(app, 'Seeding Limit', 0)
    await until(async () => (await app.worker('globalThis.client.settings.seedingLimit')) === 0, 'the worker has no limit', 8000)
    await until(async () => (await stoppedOf([s1, s2, s3, s4, s5])).every((v) => v === false), 'all share again', 15_000)
    await openDrawer(app)
    await sleep(5500)
    rows = await Promise.all([s1, s2, s3, s4, s5].map((r) => card(app, r)))
    check('limit 0: all five read Seeding', rows.every((r) => /Seeding/.test(r)), rows)
    check('limit 0: another peer gets an older one again', (await leech(swarm, app, s1)) === s1.size)
    check('limit 0: all five files are on disk', allThere([s1, s2, s3, s4, s5]))
    await shot(app, '06d-limit-0')
    await finish([app])
  },

  // 7. A download that does not fit on the disk: a plain message, and it does not start.
  async p7 () {
    const { statfsSync } = await import('node:fs')
    const { app, swarm, downloads } = await setup('p7', { only: ['single1'], huge: 400_000_000_000 })
    const { huge: G, single1: S } = swarm.releases
    const disk = statfsSync(downloads)
    note(`free on the download drive: ${Math.round(disk.bsize * disk.bavail / 1e9)} GB; the release is ${G.size / 1e9} GB`)
    await queueFromList(app, 1, G)
    const said = await until(async () => (await app.toasts()).find((t) => /Not enough free space/.test(t)), 'the viewer is told', 30_000)
    await shot(app, '07a-not-enough-space-message')
    note(`message: ${said}`)
    check('the message names the release, what it needs, what is free and what to do', /Not enough free space for .*WalkHuge.*it needs .* and .* is free\. It is paused\. Free up space, then resume it\./.test(said), said)
    await openDrawer(app)
    await until(() => card(app, G), 'its row is listed', 10_000)
    await sleep(5500)
    let g = await tor(app, G)
    check('the row reads Paused', /Paused/.test(await card(app, G)), await card(app, G))
    check('nothing of it was fetched or written', g.userPaused && fetched(g) === 0 && !existsSync(join(downloads, G.name)), { paused: g.userPaused, bytes: fetched(g) })
    const offered = await cardMenu(app, G, 'Resume')
    note(`row menu: ${JSON.stringify(offered)}`)
    await until(async () => (await app.toasts()).filter((t) => /Not enough free space/.test(t)).length >= 2, 'Resume says it again', 15_000)
    await sleep(5500)
    g = await tor(app, G)
    check('Resume: told again, still paused, still nothing fetched', g.userPaused && fetched(g) === 0 && /Paused/.test(await card(app, G)), await card(app, G))
    await shot(app, '07b-still-paused-after-resume')
    // A download that fits is not held up by it.
    await queueFromList(app, 1, S)
    await until(async () => (await tor(app, S))?.seeding, 'a download that fits finishes', 60_000)
    check('a download that fits starts and finishes beside it', true)
    await finish([app])
  },

  // 8. Downloads made by the engine before this branch (--old-build <dir>: a build of 79218ae4), then this build on the same profile.
  async p8 () {
    const oldBuild = resolve(arg('--old-build', join(WORK, 'old-build')))
    if (!existsSync(join(oldBuild, 'app.html'))) throw new Error(`no old build in ${oldBuild} (node scripts/engine-walk.mjs build-old --old-checkout <worktree>)`)
    const { app: old, swarm, downloads, dir } = await setup('p8', { only: ['single1', 'half', 'paused'], upload: 100_000, buildDir: oldBuild })
    const { single1: S, half: H, paused: P } = swarm.releases
    note(`old build settings in a fresh profile: ${await old.worker('JSON.stringify({ persist: globalThis.client.settings.torrentPersist, seedingLimit: globalThis.client.settings.seedingLimit, streamed: globalThis.client.settings.torrentStreamedDownload })')}`)
    await queueFromList(old, 1, S)
    await until(async () => (await tor(old, S))?.done, 'old engine: one download finishes', 90_000)
    await queueFromList(old, 1, P)
    await until(async () => (await tor(old, P))?.files[0].downloaded > 2_500_000, 'old engine: the one to pause is a quarter done', 90_000)
    await openDrawer(old)
    const pausedAt = (await tor(old, P)).files[0].downloaded
    await cardMenu(old, P, 'Pause Download')
    await until(async () => !(await tor(old, P)), 'old engine: the paused one is unloaded', 15_000)
    await queueFromList(old, 1, H)
    await until(async () => (await tor(old, H))?.files[0].downloaded > 4_000_000, 'old engine: one download is half done', 120_000)
    await openDrawer(old)
    await sleep(5500)
    const oldRows = await cards(old)
    const halfAt = (await tor(old, H)).files[0].downloaded
    note(`old build Downloads: ${JSON.stringify(oldRows)}; bar "${await drawerLabel(old)}"`)
    note(`old engine: paused at ${pausedAt} bytes, half-done at ${halfAt} bytes when quitting`)
    await shot(old, '08a-old-build-before-update')
    result.toasts.push(...await old.toasts())
    const quit = await old.quit()
    note(`old build quit: ${JSON.stringify(quit)}`)
    const diskOld = diskOf(downloads)
    const uploadedOld = Object.fromEntries([S, H, P].map((r) => [r.id, r.torrent.uploaded]))
    note(`disk after the old build: ${JSON.stringify(diskOld)}`)
    note(`the seeder had sent: ${JSON.stringify(uploadedOld)}`)

    // The update: this build on the same profile and the same download folder.
    swarm.throttle(40_000)
    const app = await startApp({ profileDir: dir, settings: null })
    await sleep(4000)
    await openDrawer(app)
    await sleep(5500)
    const rows = { finished: await card(app, S), half: await card(app, H), paused: await card(app, P) }
    note(`new build Downloads at start: ${JSON.stringify(await cards(app))}; bar "${await drawerLabel(app)}"`)
    await shot(app, '08b-new-build-first-start')
    check('every download is listed', rows.finished && rows.half && rows.paused, rows)
    const s = await tor(app, S)
    const h = await tor(app, H)
    check('the finished one reads 100%', /100%/.test(rows.finished || ''), rows.finished)
    // (The seeder counts what it sends in all: a new connection's greeting is about a kilobyte.)
    check('the finished one is whole in the engine with no piece fetched again', (!s || s.done) && S.torrent.uploaded - uploadedOld.single1 < 16 * 1024, { loaded: !!s, sentBefore: uploadedOld.single1, sentNow: S.torrent.uploaded })
    check('the half-done one goes on from what it had, not from zero', h && h.files[0].downloaded >= halfAt - 16 * PIECE, { before: halfAt, now: h?.files[0].downloaded })
    check('the one paused the old way reads Paused and is not downloading', /Paused/.test(rows.paused || '') && !(await tor(app, P)), rows.paused)
    const diskNew = diskOf(downloads)
    check('nothing was deleted or shrunk', Object.entries(diskOld).every(([path, size]) => path.endsWith('/') || (diskNew[path] ?? -1) >= size), { missing: Object.keys(diskOld).filter((p) => !(p in diskNew)) })
    const offered = await cardMenu(app, P, 'Resume')
    note(`paused row menu: ${JSON.stringify(offered)}`)
    const p = await until(() => tor(app, P), 'the paused one loads again on Resume', 20_000)
    await sleep(1500)
    const resumedAt = (await tor(app, P)).files[0].downloaded
    check('Resume goes on from the bytes it had', resumedAt >= pausedAt - 16 * PIECE, { before: pausedAt, now: resumedAt, first: p.files[0].downloaded })
    swarm.throttle(-1)
    await until(async () => (await tor(app, H))?.files[0].done && (await tor(app, P))?.files[0].done, 'both finish', 180_000)
    await sleep(6000)
    const sent = Object.fromEntries([S, H, P].map((r) => [r.id, r.torrent.uploaded]))
    note(`the seeder sent in all: ${JSON.stringify(sent)} (sizes ${S.size}, ${H.size}, ${P.size})`)
    check('across both builds no download was fetched twice', sent.single1 <= S.size * 1.1 && sent.half <= H.size * 1.15 && sent.paused <= P.size * 1.15, sent)
    await openDrawer(app)
    note(`new build Downloads at the end: ${JSON.stringify(await cards(app))}`)
    check('all three are on disk whole', [S, H, P].every((r) => statSync(join(downloads, r.name)).size === r.size), diskOf(downloads))
    await clientSettings(app)
    note(`settings this profile has after the update: Persist Files ${(await settingText(app, 'Persist Files')).value ? 'On' : 'Off'}, Seeding Limit ${(await settingText(app, 'Seeding Limit')).value}, Streamed Download ${(await settingText(app, 'Streamed Download')).value ? 'On' : 'Off'}`)
    await openDrawer(app)
    await shot(app, '08c-new-build-all-finished')
    await finish([app])
  },

  // 9. Persist Files: on in a fresh profile, and what its description says when it is off.
  async p9 () {
    const { app, swarm, downloads } = await setup('p9', { only: ['packA', 'packB', 'packC', 'packL', 'single1'] })
    const { packA: A, packB: B, packC: C, packL: L, single1: S } = swarm.releases
    await clientSettings(app)
    const persist = await settingText(app, 'Persist Files')
    note(`Settings: ${persist.text} = ${persist.value ? 'On' : 'Off'}`)
    check('Persist Files is on in a fresh profile', persist.value === true)
    await shot(app, '09a-persist-files-default')
    await playFromList(app, 1, A)
    await until(async () => (await tor(app, A)).files[0].done, 'the played episode of A is whole', 200_000)
    await playFromList(app, 1, C)
    await until(async () => (await tor(app, C)).files[0].done, 'the played episode of C is whole', 200_000)
    await sleep(4000)
    check('on: the episode played before is still on disk', sizesOf(downloads, A)[A.files[0]] === A.lengths[0], sizesOf(downloads, A))
    await openDrawer(app)
    check('on: and still listed', !!(await card(app, A)), await cards(app))
    await shot(app, '09b-persist-on-played-release-kept')

    await clientSettings(app)
    await setSwitch(app, 'torrent-persist', false)
    await until(async () => (await app.worker('globalThis.client.settings.torrentPersist')) === false, 'the worker has the setting', 5000)
    await shot(app, '09c-persist-off')
    // A queued download, then two played-only releases one after the other.
    await queueFromList(app, 1, S)
    await until(async () => (await tor(app, S))?.seeding, 'the queued download finishes', 60_000)
    await playFromList(app, 1, B)
    await until(async () => (await tor(app, B)).files[0].done, 'the played episode of B is whole', 200_000)
    await sleep(3000)
    note(`off, after playing B: C (played before B) on disk: ${JSON.stringify(sizesOf(downloads, C))}; loaded: ${!!(await tor(app, C))}`)
    check('off: the release played before (C) is deleted once something else is played', !existsSync(join(downloads, C.folder, ep('WalkC', 1))) && !(await tor(app, C)), sizesOf(downloads, C))
    await playFromList(app, 1, L)
    await until(async () => (await tor(app, L)).files[0].done, 'the played episode of L is whole', 200_000)
    await sleep(3000)
    check('off: B, played only, is deleted once L is played', !existsSync(join(downloads, B.folder, ep('WalkB', 1))) && !(await tor(app, B)), sizesOf(downloads, B))
    check('off: the queued download is kept on disk', statSync(join(downloads, S.name)).size === S.size)
    await openDrawer(app)
    const rows = await cards(app)
    note(`off: Downloads ${JSON.stringify(rows)}`)
    check('off: the queued download is still listed, the played-only ones are not', !!(await card(app, S)) && !(await card(app, B)) && !(await card(app, C)), rows)
    note(`off: A, played while the setting was on, is ${existsSync(join(downloads, A.folder, ep('WalkA', 1))) ? 'still on disk' : 'gone from disk'} and ${(await card(app, A)) ? 'listed' : 'not listed'}`)
    note(`disk: ${JSON.stringify(diskOf(downloads))}`)
    await shot(app, '09d-persist-off-played-deleted-queued-kept')
    await finish([app])
  }
}

// How long the process lives after "Exit", with nothing downloaded, with a finished download, and with a paused one
// (--probe-build <dir> for another build, such as the old engine's).
points.pquit = async () => {
  const buildDir = arg('--probe-build') ? resolve(arg('--probe-build')) : null
  const { app, swarm, dir } = await setup('pquit', { only: ['single1', 'half'], upload: 100_000, buildDir })
  const { single1: S, half: H } = swarm.releases
  await sleep(5000)
  note(`no downloads: ${JSON.stringify(await app.quit(180_000))}`)
  let again = await startApp({ buildDir, profileDir: dir, settings: null })
  await queueFromList(again, 1, S)
  await until(async () => (await tor(again, S))?.done, 'one download finishes', 90_000)
  await sleep(3000)
  note(`one finished download: ${JSON.stringify(await again.quit(180_000))}`)
  again = await startApp({ buildDir, profileDir: dir, settings: null })
  await queueFromList(again, 1, H)
  await until(async () => fetched(await tor(again, H) || { files: [] }) > 1_500_000, 'a second download is under way', 120_000)
  await openDrawer(again)
  await cardMenu(again, H, 'Pause Download')
  await sleep(4000)
  note(`one finished and one paused: ${JSON.stringify(await again.quit(180_000))}`)
  await finish([])
}

// Sintel from the public swarm for two minutes: whether the torrent worker stays up (it crashed once on this walk).
points.pcrash = async () => {
  const buildDir = arg('--probe-build') ? resolve(arg('--probe-build')) : null
  const { app, swarm } = await setup('pcrash', { only: [], sintel: true, publicNetwork: true, buildDir })
  const S = swarm.releases.sintel
  await queueFromList(app, 1, S)
  const t0 = Date.now()
  let kinds = new Set()
  while (Date.now() - t0 < 120_000) {
    await sleep(3000)
    const t = await tor(app, S).catch(() => null)
    for (const kind of t?.wires || []) kinds.add(kind)
    if ((await app.toasts()).some((text) => /crashed/.test(text))) break
  }
  const toasts = await app.toasts()
  const t = await tor(app, S).catch(() => null)
  note(`after ${Math.round((Date.now() - t0) / 1000)} s: ${t ? fetched(t) : 'no'} bytes, peer kinds seen ${JSON.stringify([...kinds])}, toasts ${JSON.stringify(toasts)}`)
  check('the torrent worker did not crash', !toasts.some((text) => /crashed/.test(text)), toasts)
  await openDrawer(app)
  await cardMenu(app, S, 'Remove from disk').catch(() => {})
  await sleep(4000)
  await finish([app])
}

/** Point 4's steps for one release. */
async function pauseQuitResume (app, swarm, dir, downloads, release, { pauseAt, shots, publicSwarm = false }) {
  await queueFromList(app, 1, release)
  await until(async () => fetched(await tor(app, release) || { files: [] }) > pauseAt, `${release.name} has downloaded ${pauseAt} bytes`, 240_000, 150)
  await openDrawer(app)
  const offered = await cardMenu(app, release, 'Pause Download')
  note(`row menu: ${JSON.stringify(offered)}`)
  await until(async () => (await tor(app, release))?.userPaused, 'the engine has it paused', 10_000)
  await sleep(1500)
  let t = await tor(app, release)
  const before = fetched(t)
  // Pieces still arriving when it was paused are not whole yet and are not kept: at most a few pieces' worth.
  const allowance = 16 * (t.pieceLength || PIECE)
  if (publicSwarm) note(`before the pause: ${t.peers} peers (${JSON.stringify(t.wires)})`)
  check('paused: not finished yet, so there is something to resume', !t.files.every((f) => f.done), `${before} bytes`)
  await sleep(5500)
  t = await tor(app, release)
  check('paused: the row reads Paused and nothing more is fetched', /Paused/.test(await card(app, release) || '') && fetched(t) === before, { row: await card(app, release), bytes: fetched(t) })
  await shot(app, `${shots}a-paused`)
  const diskBefore = sizesOf(downloads, release)
  result.toasts.push(...await app.toasts())
  const quit = await app.quit()
  check('the app asks "Minimize or Exit?" and exits by itself after Exit', quit.asked && quit.gone, quit)

  const again = await startApp({ profileDir: dir, settings: null })
  await sleep(3000)
  await openDrawer(again)
  const row = await until(() => card(again, release), 'the row is there after the restart', 20_000)
  await sleep(5500)
  t = await tor(again, release)
  const after = t ? fetched(t) : null
  check('after the restart the row is there and reads Paused', /Paused/.test(await card(again, release) || ''), await card(again, release))
  check('it kept the bytes it had (but for pieces that were still arriving)', t && after >= before - allowance && after > 0, { before, after, pieceLength: t?.pieceLength })
  await sleep(4000)
  check('and fetches nothing until resumed', fetched(await tor(again, release)) === after)
  note(`trackers it asks after the restart: ${await again.worker(`JSON.stringify(globalThis.client.torrents.find((t) => t.infoHash === '${release.infoHash}')?.announce || [])`)}`)
  note(`on disk before the quit ${JSON.stringify(diskBefore)}, after the restart ${JSON.stringify(sizesOf(downloads, release))}`)
  await shot(again, `${shots}b-after-restart-paused`)
  const offered2 = await cardMenu(again, release, 'Resume')
  note(`row menu after the restart: ${JSON.stringify(offered2)} (first row text: ${row})`)
  let least = Infinity
  await until(async () => { const now = fetched(await tor(again, release)); least = Math.min(least, now); return now > after + 4 * PIECE }, 'Resume downloads more', publicSwarm ? 180_000 : 60_000, 200)
  check('Resume continues from the bytes it had (the count never fell back)', least >= after, { after, least })
  t = await tor(again, release)
  if (publicSwarm) {
    note(`after Resume: ${t.peers} peers (${JSON.stringify(t.wires)}), ${t.down} B/s`)
    check('peers are found again after Resume', t.peers > 0, { peers: t.peers, kinds: t.wires })
  }
  await sleep(2500)
  note(`row while it downloads again: ${await card(again, release)}`)
  await shot(again, `${shots}c-resumed`)
  if (!publicSwarm) {
    swarm.throttle(-1)
    await until(async () => (await tor(again, release))?.seeding, 'it finishes', 120_000)
    await sleep(5500)
    check('it finishes and reads 100% Seeding', /100% \| Seeding/.test(await card(again, release) || ''), await card(again, release))
    check('the file on disk is the release, byte for byte', readFileSync(join(downloads, release.name)).equals(readFileSync(release.source)))
  } else {
    // Enough seen: take it off the disk again.
    await cardMenu(again, release, 'Remove from disk')
    await until(async () => !(await card(again, release)), 'the row is gone', 20_000)
    note(`removed again; disk: ${JSON.stringify(diskOf(downloads))}`)
  }
  await finish([again])
}

// ---------- run ----------
if (mode === 'fixtures') {
  const swarm = await startSwarm({ hugeBytes: Number(arg('--huge', 0)) })
  for (const r of Object.values(swarm.releases)) console.log(r.id, r.infoHash, r.size, JSON.stringify(r.files))
  await shutdown()
  process.exit(0)
} else if (mode === 'build') {
  await build(root, resolve(arg('--build-dir', buildDirDefault)))
  process.exit(0)
} else if (mode === 'build-old') {
  // The engine before this branch: a build of another checkout (a scratch worktree of 79218ae4) for point 8.
  await build(resolve(arg('--old-checkout')), resolve(arg('--old-build', join(WORK, 'old-build'))))
  process.exit(0)
} else if (mode === 'serve') {
  // The app and the swarm stay up for looking around, until <work>/stop exists.
  const buildDir = await build(root, resolve(arg('--build-dir', buildDirDefault)))
  const { app, swarm, downloads } = await setup('serve', { upload: Number(arg('--upload', -1)), huge: Number(arg('--huge', 0)), buildDir })
  writeFileSync(join(WORK, 'session.json'), JSON.stringify({ debugPort: app.debugPort, pid: app.pid, stubUrl: swarm.stubUrl, downloads }, null, 1))
  rmSync(join(WORK, 'stop'), { force: true })
  log(`serving; create ${join(WORK, 'stop')} to end`)
  while (!existsSync(join(WORK, 'stop'))) await sleep(500)
  await finish([app])
} else if (points[mode]) {
  await build(root, resolve(arg('--build-dir', buildDirDefault)))
  const guard = setTimeout(() => { console.log(`${mode}: took over 15 minutes`); process.exit(3) }, 15 * 60_000)
  guard.unref()
  try {
    await points[mode]()
  } catch (error) {
    console.log(`${mode}: stopped — ${error.stack || error.message}`)
    // What was on the screen and in the engine when it stopped.
    try {
      const app = startApp.last
      if (app) {
        await app.shot(`stopped-${mode}`)
        console.log(`  video ${JSON.stringify(await video(app))}; engine ${JSON.stringify(await engine(app))}`)
        console.log(`  screen: ${(await app.evaluate('document.body.innerText')).replace(/\n+/g, ' | ').slice(0, 600)}`)
        console.log(`  toasts: ${JSON.stringify(await app.toasts())}`)
        // The local swarm's side: who the seeder is connected to, and who the tracker lists, for each release.
        const swarm = setup.swarm
        if (swarm) console.log(`  swarm: ${JSON.stringify(Object.values(swarm.releases).filter((r) => r.torrent).map((r) => ({ id: r.id, seederWires: r.torrent.wires.length, sent: r.torrent.uploaded, trackerLists: swarm.tracker.torrents[r.infoHash]?.peers?.length ?? null })))}; the app listens on ${await app.worker('globalThis.client.torrentPort').catch(() => '?')}`)
      }
    } catch {}
    check(`the point ran to its end`, false, error.message)
    await finish([])
  }
} else {
  console.log(`engine-walk: one of ${Object.keys(points).join(', ')}, serve, build-old, fixtures`)
  process.exit(2)
}
