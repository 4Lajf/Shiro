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
//   one local tracker, so nothing leaves this machine. The releases name a second local tracker of their own, where the
//   seeder is; each tracker's announces are kept, so a point can say who heard of which release.
//   µTP is off as well: the local seeder speaks TCP only, and with µTP on the app dials a peer over µTP for most of a minute
//   before it tries TCP (on this walk a release then sat without a connection for minutes, four times; cause not found).
// Nothing of the owner's profile, download folders or accounts is used: every folder is under --work (default: the OS temp dir).
import { spawn, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync, lstatSync, openSync, closeSync, copyFileSync } from 'node:fs'
import { emptyBuildDir } from './smoke-build-dir.mjs'
import { createHash, randomBytes } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { tmpdir, cpus } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer as createNetServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'

// What the app says when the download engine crashed and came back, and while it is not there (common/modules/torrent.js; old and
// new words, plain-words sweep 2026-11-11).
const CRASH_SAID = /crashed|stopped and were started again/i
const ENGINE_AWAY_SAID = /unavailable|not ready yet/i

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
  // Nothing of an earlier build stays beside this one (smoke-build-dir.mjs).
  emptyBuildDir(buildDir)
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
  // A pack with other files than its videos (`extras`, written as small plain files): a subtitle that belongs to episode 1, a
  // booklet, and an archive.
  packX: { group: 'WalkX', folder: `[WalkX] ${SHOW} (01-02) [720p]`, files: [1, 2].map((n) => ep('WalkX', n)), seconds: 60, extras: [`[WalkX] ${SHOW} - 01 [720p].eng.ass`, 'Extras/Booklet.pdf', 'Extras/Scans.zip'] },
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`single${n}`, { group: `WalkS${n}`, file: ep(`WalkS${n}`, 1), seconds: 60 }])),
  other7: { group: 'WalkT', file: ep('WalkT', 7), seconds: 120 },
  half: { group: 'WalkH', file: ep('WalkH', 1), seconds: 300 },
  paused: { group: 'WalkP', file: ep('WalkP', 1), seconds: 300 },
  // A private release: its torrent file carries the private flag.
  private1: { group: 'WalkPrv', file: ep('WalkPrv', 1), seconds: 60, private: true },
  // Forty small finished downloads for the start of the app with many of them.
  ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => String(i + 1).padStart(2, '0')).map((n) => [`many${n}`, { group: `WalkM${n}`, file: ep(`WalkM${n}`, 1), seconds: 8 }]))
}
const fixtureDir = resolve(arg('--fixtures', join(WORK, 'fixtures')))
async function makeVideo (file, seconds, variant) {
  if (existsSync(file) && statSync(file).size > 10_000) return
  mkdirSync(dirname(file), { recursive: true })
  // Noise keeps the encoder from shrinking a test pattern to nothing: the file comes out near the asked bitrate.
  const r = await run(arg('--ffmpeg', 'ffmpeg'), ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=640x360:rate=24,hue=h=${(variant * 47) % 360},noise=alls=30:allf=t`,
    '-f', 'lavfi', '-i', `sine=frequency=${220 + variant * 20}:sample_rate=44100`, '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-b:v', '200k', '-maxrate', '220k', '-bufsize', '400k', '-g', '48', '-c:a', 'aac', '-b:a', '48k', file], {})
  if (r.code !== 0) throw new Error(`ffmpeg failed for ${file}:\n${r.tail}`)
}
export async function makeFixtures (only = null) {
  let variant = 0
  for (const [id, release] of Object.entries(RELEASES)) {
    release.id = id
    release.source = release.folder ? join(fixtureDir, id, release.folder) : join(fixtureDir, id, release.file)
    release.name = release.folder || release.file
    for (const name of release.files || [release.file]) {
      variant++
      if (!only || only.includes(id)) await makeVideo(release.folder ? join(release.source, name) : release.source, release.seconds, variant)
    }
    for (const name of release.extras || []) {
      const file = join(release.source, name)
      if ((only && !only.includes(id)) || existsSync(file)) continue
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, Buffer.alloc(200_000, name))
    }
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
  await makeFixtures(only)
  const { default: WebTorrent } = await import(pathToFileURL(join(clientRoot, 'client/node_modules/webtorrent/index.js')).href)
  const { default: TrackerServer } = await import(pathToFileURL(join(clientRoot, 'client/node_modules/bittorrent-tracker/server.js')).href)
  // Two trackers: the releases' own (in their torrent files; the seeder is there) and the one in the app's Settings list (where
  // nobody seeds). Every announce either hears is kept: which release, from whom, started / update / completed / stopped.
  /** @type {Array<{ at: number, tracker: 'own' | 'settings', event: string, infoHash: string, peerId: string }>} */
  const heard = []
  const trackerOn = async (name) => {
    const server = new TrackerServer({ udp: false, ws: false, http: true, stats: false, interval: 15_000 })
    server.on('error', (e) => log(`tracker error: ${e.message}`))
    server.on('warning', () => {})
    for (const event of ['start', 'update', 'complete', 'stop']) server.on(event, (addr, params) => heard.push({ at: Date.now(), tracker: name, event, infoHash: String(params?.info_hash || ''), peerId: String(params?.peer_id || '') }))
    const port = await freePort()
    await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
    return { server, port, url: `http://127.0.0.1:${port}/announce` }
  }
  const own = await trackerOn('own')
  const inSettings = await trackerOn('settings')
  const tracker = own.server
  const trackerPort = own.port
  const announce = own.url
  const seeder = new WebTorrent({ dht: false, lsd: false, utp: false, natUpnp: false, natPmp: false, uploadLimit })
  seeder.on('error', (e) => log(`seeder error: ${e.message}`))
  const releases = {}
  for (const release of Object.values(RELEASES)) {
    if (only && !only.includes(release.id)) continue
    const torrent = await new Promise((resolve) => seeder.seed(release.source, { announce: [announce], pieceLength: 65536, name: release.name, ...(release.private ? { private: true } : {}) }, resolve))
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
  closers.push(() => new Promise((resolve) => { stub.close(); tracker.close(() => {}); inSettings.server.close(() => {}); seeder.destroy(() => resolve()); setTimeout(resolve, 3000) }))
  log(`swarm up: trackers ${trackerPort} (the releases' own) and ${inSettings.port} (the app's Settings list), release list ${stubPort}, ${Object.keys(releases).length} releases`)
  /** What a tracker heard of a release from anyone but the seeder: the app. */
  const fromApp = (release, { tracker: which = null, since = 0, event = null } = {}) => heard.filter((h) => h.infoHash === release.infoHash && h.peerId !== seeder.peerId && (!which || h.tracker === which) && h.at >= since && (!event || h.event === event))
  /** Every release the app announced since `since`, per tracker. */
  const appAnnounced = (since = 0) => { const out = { own: new Set(), settings: new Set() }; for (const h of heard) if (h.peerId !== seeder.peerId && h.at >= since) out[h.tracker].add(h.infoHash); return out }
  return { releases, seeder, tracker, announce, settingsAnnounce: inSettings.url, heard, fromApp, appAnnounced, WebTorrent, stubUrl: `http://127.0.0.1:${stubPort}`, setListed: (ids) => { listed = ids }, throttle: (rate) => seeder.throttleUpload(rate) }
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
/**
 * AniList allows a fixed number of requests a minute per address, shared with every other app or run on this machine. As
 * smoke.mjs does, the app starts once the minute is full again (or after 3 minutes).
 */
async function anilistAllowance () {
  const t0 = Date.now()
  while (Date.now() - t0 < 180_000) {
    try {
      const res = await fetch('https://graphql.anilist.co', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ query: '{ Media(id: 1) { id } }' }) })
      const limit = Number(res.headers.get('x-ratelimit-limit'))
      const left = Number(res.headers.get('x-ratelimit-remaining'))
      if (res.ok && (!limit || left >= limit - 3)) return true
      log(`waiting for AniList's allowance (${left} of ${limit} left)`)
    } catch (e) { log(`AniList did not answer (${e.message}); asking again`) }
    await sleep(15_000)
  }
  log('starting with AniList\'s allowance not full after 3 minutes')
  return false
}

export async function startApp ({ buildDir = buildDirDefault, profileDir, settings = {}, quick = false, workerDebug = true, env = {}, cwd = undefined, inspectMain = false, allowance = true }) {
  buildDir ||= buildDirDefault
  mkdirSync(profileDir, { recursive: true })
  startApp.profiles = [...new Set([...(startApp.profiles || []), profileDir])]
  if (allowance) await anilistAllowance()
  const debugPort = await freePort()
  // `inspectMain`: Node's inspector on the app's main process, for `app.main()` (what holds the process when an exit is slow).
  const inspectPort = inspectMain ? await freePort() : 0
  // What the app's processes write to their error output is kept beside the profile, and a process that dies writes where it
  // died there (ELECTRON_ENABLE_STACK_DUMPING): the torrent engine's process has ended with 0xC0000005 in some runs.
  const errOut = openSync(join(profileDir, 'app-stderr.log'), 'a')
  // Electron keeps a dump of a process that dies only when its crash reporter is on, and the app does not turn it on. A module
  // loaded before the app (`electron -r`) turns it on, keeping dumps in the throwaway profile and sending them nowhere.
  const dumpsOn = join(profileDir, 'keep-crash-dumps.cjs')
  // WALK_DROP_SWITCHES (a comma list): Chromium switches the app would set are left out, for trying an exit without them.
  writeFileSync(dumpsOn, ["require('electron').crashReporter.start({ uploadToServer: false, submitURL: '', compress: false })",
    "const drop = (process.env.WALK_DROP_SWITCHES || '').split(',').filter(Boolean)",
    "if (drop.length) { const line = require('electron').app.commandLine; const add = line.appendSwitch.bind(line); line.appendSwitch = (name, value) => (drop.includes(name) ? undefined : add(name, value)) }",
    ''].join('\n'))
  const electron = spawn(req('electron'), [...(inspectPort ? [`--inspect=${inspectPort}`] : []), '-r', dumpsOn, join(buildDir, 'main.js'), `--remote-debugging-port=${debugPort}`, `--user-data-dir=${join(profileDir, 'profile')}`, '--enable-logging'], {
    env: { ...process.env, ...env, NODE_ENV: 'production', ELECTRON_ENABLE_STACK_DUMPING: '1', NODE_PATH: [join(pkgRoot, 'electron/node_modules'), join(pkgRoot, 'node_modules')].join(process.platform === 'win32' ? ';' : ':') },
    stdio: ['ignore', errOut, errOut],
    ...(cwd ? { cwd } : {})
  })
  closeSync(errOut)
  children.push(electron)
  const exited = new Promise((resolve) => electron.once('exit', resolve))
  exited.then(() => { app.exitedAt = Date.now() })
  log(`app started from ${buildDir} (pid ${electron.pid}, debug port ${debugPort}, profile ${profileDir})`)
  const targets = async () => { try { return await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json() } catch { return [] } }
  let page = null
  for (let t0 = Date.now(); !page && Date.now() - t0 < 60_000; await sleep(quick ? 50 : 200)) page = (await targets()).find((t) => t.type === 'page' && /\/app\.html/.test(t.url))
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
  for (let t0 = Date.now(); workerDebug && !workerCdp && Date.now() - t0 < 20_000; await sleep(300)) await attachWorker()
  const evalIn = async (client, expr) => {
    const r = await client.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
    return r.result.value
  }
  const app = {
    pid: electron.pid, debugPort, inspectPort, cdp, profileDir, exited, dialogs, answer: true,
    evaluate: (expr) => evalIn(cdp, expr),
    /** Evaluate in the app's main process (`inspectMain`). Connects for the one question: Node waits at exit for an inspector that is still connected. */
    async main (expr) {
      if (!inspectPort) throw new Error('this start has no inspector on the main process')
      const list = await (await fetch(`http://127.0.0.1:${inspectPort}/json/list`, { signal: AbortSignal.timeout(3000) })).json()
      const client = await connect(list[0].webSocketDebuggerUrl)
      try { return await Promise.race([evalIn(client, expr), sleep(5000).then(() => { throw new Error('the main process did not answer in 5 s') })]) } finally { try { client.ws.close() } catch {} }
    },
    /** Read-only looks into the torrent worker (`globalThis.client`). */
    async worker (expr) {
      if (!workerDebug) throw new Error('this start does not look into the torrent worker')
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
    /** Rest the pointer on a spot (coming in from beside it, as a hand does). */
    async hoverAt (x, y) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 8, y })
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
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
    /** Crash the torrent engine's process as a fault would (reason "crashed" in the app's log). */
    async crashWorker () {
      if (!workerCdp || workerCdp.ws.readyState !== 1) await attachWorker()
      const gone = workerCdp
      workerCdp = null
      await Promise.race([gone.send('Page.crash').catch(() => {}), sleep(1500)])
    },
    /** Every toast the window showed since it loaded, oldest first. */
    toasts: () => app.evaluate('window.__walkToasts || []'),
    /**
     * Quit as a viewer does: the window's close button (the same close message Windows sends for it), then "Exit" in the
     * question the app asks. The worker saves and the process ends by itself; `true` when it did.
     */
    async quit (patience = 40_000, slow = null) {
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
      // `slow`: when the process is still there after `slow.after` ms, `slow.look()` reads what is left while the wait goes on.
      let looked = null
      if (slow && !(await Promise.race([exited.then(() => true), sleep(slow.after).then(() => false)]))) looked = await slow.look().catch((e) => ({ error: e.message }))
      const gone = await Promise.race([exited.then(() => true), sleep(Math.max(0, patience - (Date.now() - pressed))).then(() => false)])
      const seconds = Math.round(((gone && app.exitedAt ? app.exitedAt : Date.now()) - pressed) / 100) / 10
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
      return { asked: asked != null, presses, gone, secondsToExit: seconds, secondsToAsk: Math.round((pressed - t0) / 100) / 10, ...(refused ? { closeRefused: refused } : {}), ...(left ? { left } : {}), ...(looked ? { looked } : {}) }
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
    await app.waitFor('document.body.innerText.includes("Settings") && document.body.innerText.includes("Library") && !/Migrating Your Data|Moving your data/.test(document.body.innerText)', 45_000)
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
  // For timing what the first seconds show: the caller takes over as soon as the window is there.
  if (quick) { startApp.last = app; return app }
  await app.waitFor('document.body.innerText.includes("Settings") && document.body.innerText.includes("Library")', 45_000)
  await sleep(4000)
  // The window's reload gives the worker a new torrent client: wait until it is there.
  // On a busy machine this takes a while: the app's own start of the worker timed out twice before a client was there
  // ("WebTorrent heartbeat timeout" in the main process), about 25 s in. Loading the window again only restarts that.
  let client = false
  if (!workerDebug) { await sleep(8000); startApp.last = app; return app }
  for (let t0 = Date.now(); !client && Date.now() - t0 < 120_000; await sleep(500)) client = await app.worker('!!globalThis.client && !globalThis.client.destroyed').catch(() => false)
  if (!client) log('  the torrent worker has no client 120 s after the window loaded')
  startApp.last = app
  return app
}

/** The settings every walk profile starts from: the local release list, AutoGrab off, no public network, no Discord presence. */
export const walkSettings = (swarm, downloads, extra = {}) => ({
  releaseIndexUrl: swarm.stubUrl, rssAutoplay: false, torrentPathNew: downloads.replace(/\\/g, '/'), torrentDHT: true, torrentPeX: true, torrentUTP: true, trackers: [swarm.settingsAnnounce], enableRPC: 'disabled',
  seasonal: { enabled: true, autoGrab: false }, ...extra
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
const result = { point: mode, checks: [], notes: [], shots: [], toasts: [], errors: [], engineEnded: [] }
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
async function setup (name, { settings = {}, upload = -1, huge = 0, only = null, sintel = false, publicNetwork = false, buildDir = null, workerDebug = true, sameSession = false } = {}) {
  const dir = join(WORK, name)
  safeRemove(dir)
  const downloads = join(dir, 'downloads')
  mkdirSync(downloads, { recursive: true })
  const swarm = await startSwarm({ uploadLimit: upload, hugeBytes: huge, only, sintel })
  const seed = walkSettings(swarm, downloads, settings)
  // The public swarm needs the app's own way of finding peers: its default trackers, DHT and peer exchange.
  if (publicNetwork) { delete seed.trackers; delete seed.torrentDHT; delete seed.torrentPeX; delete seed.torrentUTP }
  // The settings are written into the new profile, the app is closed, and the walk starts it again as a viewer would: on a
  // profile that exists, with nothing loaded twice. Writing them needs the window loaded again a few seconds into the profile's
  // first start, and in sessions that began that way the torrent engine's process died (0xC0000005, 20 to 90 s in) in about
  // four of ten on 2026-11-10; in sessions started on an existing profile it never did. `sameSession` keeps the old way (the
  // runs that are about that crash).
  let app
  if (sameSession) app = await startApp({ buildDir, profileDir: dir, settings: seed, workerDebug })
  else {
    const first = await startApp({ buildDir, profileDir: dir, settings: seed, workerDebug: false })
    await sleep(1500)
    await first.quit().catch(() => {})
    app = await startApp({ buildDir, profileDir: dir, settings: null, workerDebug })
  }
  setup.swarm = swarm
  return { dir, downloads, swarm, app }
}
async function finish (apps = []) {
  for (const app of apps) {
    try { result.toasts.push(...await app.toasts()) } catch {}
    try { const quit = await app.quit(); note(`quit at the end: ${JSON.stringify(quit)}`) } catch {}
  }
  await shutdown()
  // The app's own log names why its torrent engine's process ended, when it did (electron/src/main/workerExit.js).
  for (const profileDir of startApp.profiles || []) {
    try {
      for (const line of readFileSync(join(profileDir, 'profile', 'logs', 'main.log'), 'utf8').split('\n')) {
        if (/torrent engine's process ended|heartbeat timeout/.test(line) && !result.engineEnded.includes(line.trim())) result.engineEnded.push(line.trim())
      }
    } catch {}
  }
  for (const line of result.engineEnded) console.log(`  APP LOG: ${line.slice(0, 600)}`)
  if (result.engineEnded.length) {
    for (const profileDir of startApp.profiles || []) {
      try {
        const lines = readFileSync(join(profileDir, 'app-stderr.log'), 'utf8').split('\n')
        const at = lines.findIndex((l) => /Backtrace|Received fatal exception|CONTEXT|Access violation|exception code/i.test(l))
        if (at >= 0) for (const line of lines.slice(Math.max(0, at - 3), at + 45)) console.log(`  APP STDERR: ${line.slice(0, 300)}`)
        else console.log(`  APP STDERR: no stack in ${join(profileDir, 'app-stderr.log')} (${lines.length} lines)`)
      } catch {}
      try {
        const reports = join(profileDir, 'profile', 'Crashpad', 'reports')
        for (const name of readdirSync(reports)) console.log(`  CRASH DUMP: ${join(reports, name)} (${statSync(join(reports, name)).size} bytes)`)
      } catch { console.log(`  CRASH DUMP: none under ${join(profileDir, 'profile', 'Crashpad')}`) }
    }
  }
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
    announce: t.announce || [], private: !!t.private, watched: !!globalThis.client.currentFile && (t.files || []).indexOf(globalThis.client.currentFile),
    files: (t.files || []).map((f) => ({ name: f.name, length: f.length, downloaded: f.downloaded, done: !!f.done })) })))`))
}
const tor = async (app, release) => (await engine(app)).find((t) => t.hash === release.infoHash) || null
const untouched = (file) => !file.done && file.downloaded <= 2 * PIECE
const fetched = (t) => t.files.reduce((sum, f) => sum + f.downloaded, 0)
const video = (app) => app.evaluate('(() => { const v = document.querySelector("video"); return v ? { t: v.currentTime, paused: v.paused, ready: v.readyState, error: v.error?.message || null } : null })()')

/** Search with the show among its results (typed again when the page does not hold it yet). */
async function showInSearch (app) {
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
}

/** Search -> the show -> its episode: the release list for that episode. */
async function releaseList (app, episode) {
  await showInSearch(app)
  await sleep(600)
  // The show is pressed once its title stands still, and the press is checked: the show's page (the details window) must open.
  // The title is scrolled into view first: Search's own first list can hold the show below the window's edge, and a press there
  // lands outside the window and opens nothing (ppress, 2026-11-10: nothing lay under the pointer in the one dead press of 14).
  // Seen three times on 2026-11-10: the press did nothing, the Search results stayed on screen, and the walk then reported
  // "the show page lists no episode". A press that opens nothing is noted (how often the app meets it) and made again.
  const titleAt = `(() => { const e = [...document.querySelectorAll('.title')].find((x) => x.textContent.trim() === ${JSON.stringify(SHOW)} && x.getBoundingClientRect().width > 0); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`
  const pageOpen = `!!document.querySelector('.modal.modal-full.show')`
  for (let press = 1; ; press++) {
    let spot = await app.evaluate(titleAt)
    for (let i = 0; i < 20; i++) {
      await sleep(250)
      const now = await app.evaluate(titleAt)
      if (now && spot && now.x === spot.x && now.y === spot.y) break
      spot = now
    }
    if (!spot) throw new Error(`"${SHOW}" is no longer among the Search results`)
    const cards = await app.evaluate(`document.querySelectorAll('.small-card, .large-card').length`).catch(() => null)
    await app.clickAt(spot.x, spot.y)
    if ((await app.waitFor(pageOpen, 6000)) != null) break
    const after = await app.evaluate(`({ cards: document.querySelectorAll('.small-card, .large-card').length, title: ${titleAt} })`).catch(() => null)
    note(`pressing "${SHOW}" in Search opened nothing (press ${press}): ${cards} cards before the press, after it ${JSON.stringify(after)}`)
    if (press === 3) throw new Error(`pressing "${SHOW}" in Search did not open its page (3 presses)`)
  }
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
/** Right-click a release in the open list and take a menu entry ("Play now", "Download (torrent)"). */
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
async function queueFromList (app, episode, release, { seen = true } = {}) {
  for (let attempt = 1; ; attempt++) {
    await releaseList(app, episode)
    await fromList(app, release, 'Download (torrent)')
    log(`  queued ${release.name} for episode ${episode}`)
    if (!seen) { await app.key('Escape'); return }
    await app.key('Escape'); await sleep(300)
    // The engine has it within moments. When it does not (seen: the torrent engine's process had just crashed and was being
    // started again, and the request went nowhere while the app said "Queued for download"), that is noted and it is queued again.
    const taken = await until(() => tor(app, release), 'the engine has it', 20_000).catch(() => null)
    if (taken || attempt === 2) return
    note(`the engine's side of its link to the window: ${await app.worker('JSON.stringify({ client: !!globalThis.client, destroyed: !!globalThis.client?.destroyed, connectedToTheWindow: typeof globalThis.client?.message === "function" })').catch((e) => e.message)}`)
    note(`"${release.name}" was queued and never reached the torrent engine (toasts so far: ${JSON.stringify(await app.toasts().catch(() => []))}); queued again`)
  }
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
/** What a download's row says when its status is pointed at (the status's tooltip), or null. */
const cardStatusTip = (app, release) => app.evaluate(`(() => { const c = [...document.querySelectorAll('.torrent-card')].find((c) => c.getBoundingClientRect().width > 0 && c.innerText.includes(${JSON.stringify(cardKey(release))})); return c?.querySelector('.row-stat.status')?.getAttribute('title') ?? null })()`)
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
// The limit's setting is named "Sharing Limit" since 2026-11-11 and "Seeding Limit" in the older build this walk also starts:
// either name finds it.
const titleIs = (title) => (title === 'Seeding Limit' ? "['Seeding Limit', 'Sharing Limit'].includes(e.textContent.trim())" : `e.textContent.trim() === ${JSON.stringify(title)}`)
// A shared download's row reads "Sharing" now and "Seeding" in the older build.
const SHARED_WORD = 'Sharing|Seeding'
const settingText = (app, title) => app.evaluate(`(() => { const t = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && ${titleIs(title)} && e.getBoundingClientRect().width > 0); if (!t) return null
  const cardEl = t.parentElement.parentElement; t.scrollIntoView({ block: 'center' }); const box = cardEl.querySelector('input'); return { text: t.parentElement.innerText.replace(/\\n+/g, ' | '), value: box ? (box.type === 'checkbox' ? box.checked : box.value) : null } })()`)
async function setSwitch (app, id, on) {
  if ((await app.evaluate(`document.querySelector('#${id}').checked`)) === on) return
  const p = await app.evaluate(`(() => { const l = document.querySelector('label[for="${id}"]'); l.scrollIntoView({ block: 'center' }); const r = l.getBoundingClientRect(); return { x: r.x + 14, y: r.y + r.height / 2 } })()`)
  await app.clickAt(p.x, p.y)
  if ((await app.waitFor(`document.querySelector('#${id}').checked === ${on}`, 4000)) == null) throw new Error(`the switch ${id} did not change`)
  await sleep(600)
}
async function setNumber (app, title, value) {
  const p = await app.evaluate(`(() => { const t = [...document.querySelectorAll('*')].find((e) => e.children.length === 0 && ${titleIs(title)} && e.getBoundingClientRect().width > 0)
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
    // Node's `blocks` is not the room on Windows (it gave 70 MB for a 9 MB file), so Windows is asked: whether the file is
    // marked sparse, and which ranges of it hold room (`fsutil sparse`). A file not marked sparse takes its whole length.
    const roomOf = (path) => {
      if (!existsSync(path)) return { length: 0, room: 0, sparse: false, there: false }
      const length = statSync(path).size
      if (process.platform !== 'win32') return { length, room: statSync(path).blocks * 512, sparse: false, there: true }
      const win = path.replace(/\//g, '\\')
      const sparse = /is set as sparse/i.test(execFileSync('fsutil', ['sparse', 'queryflag', win], { encoding: 'utf8' }))
      if (!sparse) return { length, room: length, sparse, there: true }
      const ranges = execFileSync('fsutil', ['sparse', 'queryrange', win], { encoding: 'utf8' })
      return { length, room: [...ranges.matchAll(/Length:\s*0x([0-9a-f]+)/gi)].reduce((sum, m) => sum + parseInt(m[1], 16), 0), sparse, there: true }
    }
    const room = L.files.map((f) => roomOf(join(downloads, f)))
    note(`room each file of pack L takes on disk (length / room taken / marked sparse): ${JSON.stringify(room.map((r) => r.there ? `${r.length} / ${r.room} / ${r.sparse}` : 'no file'))}`)
    check('on disk: a file that was not wanted takes the room of its edge pieces, not its length', [0, 1, 3, 4, 5].every((i) => room[i].room <= 4 * 65_536) && room[2].room === L.lengths[2], room.map((r) => r.room))
    check('a not-wanted neighbour that has its full length is marked sparse', [1, 3].every((i) => !room[i].there || room[i].length < L.lengths[i] || room[i].sparse) && [1, 3].some((i) => room[i].there && room[i].length === L.lengths[i] && room[i].sparse), room.map((r) => `${r.length}:${r.sparse}`))
    await openDrawer(app)
    note(`Downloads: ${JSON.stringify(await cards(app))}`)
    check('the pack reads finished', /100%/.test(await card(app, L) || ''), await card(app, L))
    await shot(app, '02-played-file-3-then-another-release')
    await finish([app])
  },

  // 3. A pack queued for one episode reads finished at 100% of what was wanted; a second episode queued later downloads.
  async p3 () {
    const { app, swarm, downloads } = await setup('p3', { only: ['packA', 'single1'], upload: 1_000_000 })
    const { packA: A, single1: S } = swarm.releases
    await queueFromList(app, 1, A)
    await until(async () => { const t = await tor(app, A); return t?.seeding && t.files[0].done }, 'the pack is finished with episode 1', 60_000)
    await openDrawer(app)
    await until(async () => /100%/.test(await card(app, A) || ''), 'the row reads 100%', 15_000)
    let a = await tor(app, A)
    check('the row reads 100% and Seeding', /100% \| (Sharing|Seeding)/.test(await card(app, A)), await card(app, A))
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
    check('the row reads 100% and Seeding again', /100% \| (Sharing|Seeding)/.test(await card(app, A)), await card(app, A))
    await shot(app, '03b-second-episode-of-the-pack')

    // The same from a finished row that is not loaded in the engine: a newer download and a seeding limit of 1 take the pack
    // out of the engine (its row and files stay); then its third episode is queued from the release list.
    await queueFromList(app, 1, S)
    await until(async () => (await tor(app, S))?.seeding, 'a newer download finishes', 60_000)
    await clientSettings(app)
    await setNumber(app, 'Seeding Limit', 1)
    await until(async () => !(await tor(app, A)), 'the pack is no longer loaded in the engine', 20_000)
    await openDrawer(app)
    await until(async () => /Completed/.test(await card(app, A) || ''), 'the pack\'s row reads Completed', 15_000)
    check('past the limit the pack is not loaded, and its row reads 100% Completed', !(await tor(app, A)) && /100% \| Completed/.test(await card(app, A)), await card(app, A))
    await shot(app, '03c-pack-not-loaded')
    // Past the limit the pack is in the engine only while it fetches.
    await queueFromList(app, 3, A, { seen: false })
    const loadedFor3 = await until(() => tor(app, A), 'the pack is loaded again for episode 3', 15_000, 60).catch(() => null)
    check('the pack is back in the engine while episode 3 downloads', !!loadedFor3, loadedFor3 ? `wants files ${JSON.stringify(loadedFor3.wanted)}` : 'never seen in the engine in 15 s')
    await openDrawer(app)
    const during = await until(async () => { const c = await card(app, A); return /Downloading|Queued/.test(c || '') ? c : null }, 'the row reads Downloading', 6_000, 150).catch(() => null)
    note(`the pack's row while episode 3 downloads: ${JSON.stringify(during || await card(app, A))}`)
    if (during) await shot(app, '03d-third-episode-downloading')
    await until(async () => { const t = await tor(app, A); return !t ? existsSync(join(downloads, A.files[2])) && statSync(join(downloads, A.files[2])).size === A.lengths[2] && dataBytes(join(downloads, A.files[2])) > A.lengths[2] * 0.9 : t.files[2].done }, 'episode 3 downloads', 90_000)
    await sleep(3000)
    const disk3 = sizesOf(downloads, A)
    check('queued from a row that was not loaded: episode 3 is on disk whole, beside 1 and 2', [0, 1, 2].every((i) => disk3[A.files[i]] === A.lengths[i]) && readFileSync(join(downloads, A.files[2])).equals(readFileSync(join(A.source, A.files[2].split('/').pop()))), disk3)
    note(`${loadedFor3 ? `when it was loaded for episode 3 it wanted files ${JSON.stringify(loadedFor3.wanted)}` : 'it was not seen in the engine while it fetched episode 3'}; now ${JSON.stringify((await tor(app, A))?.wanted ?? 'not loaded')}`)
    await openDrawer(app)
    await sleep(5500)
    note(`Downloads after episode 3: ${JSON.stringify(await cards(app))}; bar "${await drawerLabel(app)}"`)
    check('its row reads 100% again', /100%/.test(await card(app, A) || ''), await card(app, A))
    check('and names the three episodes it now holds', /^1 ~ 3 /.test(await card(app, A) || ''), await card(app, A))
    await shot(app, '03e-third-episode-from-a-row-not-loaded')
    await finish([app])
  },

  // A pack with other files, queued for one episode: only the episode and what belongs to it come; the opened Downloads row
  // lists the rest, "Download this file too" brings one in, and an archive is blocked or asked about first, never brought in
  // by the plain button (owner 2026-11-11: "only download the episode ... other files ... with option to bring them in too").
  async pfiles () {
    const { app, swarm, downloads } = await setup('pfiles', { only: ['packX'], upload: 1_000_000 })
    const { packX: X } = swarm.releases
    const indexOf = (part) => X.files.findIndex((f) => f.includes(part))
    const onDiskWhole = (part) => { const f = join(downloads, X.files[indexOf(part)]); return existsSync(f) && statSync(f).size === X.lengths[indexOf(part)] && dataBytes(f) > X.lengths[indexOf(part)] * 0.9 }
    await queueFromList(app, 1, X)
    await until(async () => { const t = await tor(app, X); return t?.seeding && t.files[indexOf('- 01 [720p].mkv')].done }, 'the pack is finished with episode 1', 60_000)
    await sleep(2500)
    check('only the episode and its subtitle came: episode 2, the booklet and the archive are not on disk whole',
      onDiskWhole('- 01 [720p].mkv') && onDiskWhole('.eng.ass') && !onDiskWhole('- 02 [720p].mkv') && !onDiskWhole('Booklet.pdf') && !onDiskWhole('Scans.zip'), sizesOf(downloads, X))
    await openDrawer(app)
    await until(async () => /100%/.test(await card(app, X) || ''), 'the row reads 100%', 15_000)
    // Unfold the row.
    const toggle = await app.evaluate(`(() => { const c = [...document.querySelectorAll('.torrent-card')].find((c) => c.getBoundingClientRect().width > 0 && c.innerText.includes(${JSON.stringify(cardKey(X))})); const b = c?.querySelector('.row-toggle'); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    check('the row can be unfolded', !!toggle, toggle)
    if (toggle) await app.clickAt(toggle.x, toggle.y)
    const others = () => app.evaluate("[...document.querySelectorAll('.other-row')].filter((r) => r.getBoundingClientRect().width > 0).map((r) => ({ name: r.querySelector('.other-name')?.innerText.trim(), kind: r.querySelector('.other-kind')?.innerText.trim(), status: r.querySelector('.other-status')?.innerText.trim(), button: r.querySelector('button')?.innerText.trim() ?? null }))")
    await until(async () => (await others()).length >= 3, 'the row lists its other files', 15_000)
    await sleep(5500) // the lists are sent every 5 s
    let rows = await others()
    const rowOf = (part) => rows.find((r) => (r.name || '').includes(part)) || null
    note(`other files: ${JSON.stringify(rows)}`)
    check('the list has the three other files under "Other files of this download"', rows.length === 3 && (await app.evaluate("document.querySelector('.other-head')?.innerText.trim()")) === 'Other files of this download', rows.map((r) => r.name))
    check('the subtitle that belongs to the episode came with it: "Downloaded", no button', rowOf('.eng.ass')?.status === 'Downloaded' && rowOf('.eng.ass')?.kind === 'Subtitles' && rowOf('.eng.ass')?.button === null, rowOf('.eng.ass'))
    check('the booklet was left out: "Not downloaded" with "Download this file too"', rowOf('Booklet.pdf')?.status === 'Not downloaded' && rowOf('Booklet.pdf')?.button === 'Download this file too', rowOf('Booklet.pdf'))
    const zip = rowOf('Scans.zip')
    check('the archive is blocked with no button, or left out and asked about first', (/^Blocked/.test(zip?.status || '') && zip.button === null) || (zip?.status === 'Not downloaded' && zip.button === 'Download this file too'), zip)
    const episodes = await app.evaluate("[...document.querySelectorAll('.episode-row')].filter((r) => r.getBoundingClientRect().width > 0).map((r) => r.innerText.replace(/\\s+/g, ' ').trim())")
    // The row lists its episodes only when it knows them (it did not here, 2026-11-11: the opened row showed the other files alone).
    note(`episode rows of the opened row: ${JSON.stringify(episodes)}`)
    if (episodes.length) check('a left-out episode of the pack reads "Not downloaded" with the same button', episodes.some((e) => /Not downloaded/.test(e) && /Download this file too/.test(e)), episodes)
    await shot(app, 'files-a-other-files-listed')

    // Bring the booklet in.
    const press = async (part, label) => {
      const p = await app.evaluate(`(() => { const r = [...document.querySelectorAll('.other-row')].find((r) => r.getBoundingClientRect().width > 0 && r.innerText.includes(${JSON.stringify(part)})); const b = [...(r?.querySelectorAll('button') || [])].find((b) => b.innerText.trim() === ${JSON.stringify(label)}); if (!b) return null; b.scrollIntoView({ block: 'center' }); const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } })()`)
      if (p) await app.clickAt(p.x, p.y)
      return !!p
    }
    await press('Booklet.pdf', 'Download this file too')
    // Since the security audit of 2026-11-12 a file of any type but video, subtitles, fonts, audio, pictures and plain text asks
    // first (a build from before it starts the booklet at once: no question to answer).
    await sleep(800)
    const questionNow = () => app.evaluate("[...document.querySelectorAll('.other-ask')].filter((r) => r.getBoundingClientRect().width > 0).map((r) => ({ text: r.querySelector('span')?.innerText.trim(), buttons: [...r.querySelectorAll('button')].map((b) => b.innerText.trim()) }))[0] ?? null")
    const fileQuestion = await questionNow()
    if (fileQuestion) {
      await shot(app, 'files-a2-file-question')
      // The type named (otherFilesWords.js `fileQuestionFor`), or the plain words of the build before that.
      check('a file Shiru cannot check asks first, naming its type: "This is a .pdf file. Shiru can\'t check what is inside it." with "Download it" / "Don\'t download"', ["This is a .pdf file. Shiru can't check what is inside it.", "Shiru can't check what is inside this file."].includes(fileQuestion.text) && fileQuestion.buttons.join('|') === "Download it|Don't download", fileQuestion)
      check('nothing of the booklet is written while the question is up', !onDiskWhole('Booklet.pdf'), sizesOf(downloads, X))
      const yes = await app.evaluate("(() => { const b = [...document.querySelectorAll('.other-ask button')].find((b) => b.innerText.trim() === 'Download it'); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } })()")
      if (yes) await app.clickAt(yes.x, yes.y)
    } else note('the booklet was started with no question (a build from before the security audit of 2026-11-12)')
    await until(async () => onDiskWhole('Booklet.pdf'), 'the booklet downloads after "Download this file too"', 60_000)
    await openDrawer(app)
    await until(async () => { rows = await others(); return rowOf('Booklet.pdf')?.status === 'Downloaded' }, 'its row reads Downloaded', 20_000)
    check('brought in: the booklet is on disk whole and its row reads "Downloaded" with no button', onDiskWhole('Booklet.pdf') && rowOf('Booklet.pdf')?.button === null, rowOf('Booklet.pdf'))
    check('nothing else came with it: episode 2 and the archive are still not on disk whole', !onDiskWhole('- 02 [720p].mkv') && !onDiskWhole('Scans.zip'), sizesOf(downloads, X))
    await shot(app, 'files-b-booklet-brought-in')

    // The archive: blocked, or one question first; "Don't download" writes nothing.
    rows = await others()
    if (rowOf('Scans.zip')?.button === 'Download this file too') {
      await press('Scans.zip', 'Download this file too')
      await sleep(800)
      const question = await app.evaluate("[...document.querySelectorAll('.other-ask')].filter((r) => r.getBoundingClientRect().width > 0).map((r) => ({ text: r.querySelector('span')?.innerText.trim(), buttons: [...r.querySelectorAll('button')].map((b) => b.innerText.trim()) }))[0] ?? null")
      await shot(app, 'files-c-archive-question')
      check('the archive asks first: "This is an archive. Shiru can\'t check what is inside it." with "Download it" / "Don\'t download"', question?.text === "This is an archive. Shiru can't check what is inside it." && question.buttons.join('|') === "Download it|Don't download", question)
      const no = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.other-ask button')].find((b) => b.innerText.trim() === ${JSON.stringify("Don't download")}); if (!b) return null; const q = b.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 } })()`)
      if (no) await app.clickAt(no.x, no.y)
      await sleep(6000)
      check('"Don\'t download" closes the question and the archive is not written', (await app.evaluate("document.querySelectorAll('.other-ask').length")) === 0 && !onDiskWhole('Scans.zip'), sizesOf(downloads, X))
    } else {
      note('the archive is reported as blocked by this build: no question to look at')
      check('a blocked file is not written', !onDiskWhole('Scans.zip'), sizesOf(downloads, X))
    }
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
    const { app, swarm, downloads, dir } = await setup('p5', { only: ['single6', 'packC', 'folderF', 'single5'] })
    const { single6: S, packC: C, folderF: F, single5: N } = swarm.releases
    for (const release of [S, C, F]) {
      await queueFromList(app, 1, release)
      await until(async () => (await tor(app, release))?.seeding, `${release.name} is finished`, 60_000)
      await sleep(1200)
    }
    const mine = join(downloads, 'my own notes.txt')
    writeFileSync(mine, 'mine')
    // A seeding limit of 1: only the newest finished download stays in the engine; the two older rows are not loaded.
    await clientSettings(app)
    await setNumber(app, 'Seeding Limit', 1)
    await until(async () => !(await tor(app, S)) && !(await tor(app, C)) && !!(await tor(app, F)), 'the two older ones are no longer loaded', 20_000)
    await openDrawer(app)
    await sleep(5500)
    note(`before: ${JSON.stringify(await cards(app))}; bar "${await drawerLabel(app)}"`)
    note(`disk before: ${JSON.stringify(diskOf(downloads))}`)
    await shot(app, '05a-before-remove')

    // A single-file download whose row is not loaded.
    note(`menu of a finished row that is not loaded: ${JSON.stringify(await cardMenu(app, S, 'Delete the file'))}`)
    await until(async () => !(await card(app, S)), 'the single-file row is gone', 15_000)
    await sleep(1000)
    check('not loaded, single file: the question names the release and the deletion', /delete its files from disk/.test(app.dialogs.at(-1) || ''), app.dialogs.at(-1))
    check('not loaded, single file: its file is gone', !existsSync(join(downloads, S.name)), Object.keys(diskOf(downloads)))

    // A folder release whose row is not loaded, with nothing else in its folder.
    await cardMenu(app, C, 'Delete the file')
    await until(async () => !(await card(app, C)), 'the folder release row is gone', 15_000)
    await sleep(1000)
    check('not loaded, folder release: its files and its folder are gone', !existsSync(join(downloads, C.folder)), Object.keys(diskOf(downloads)).filter((p) => p.startsWith(C.folder)))

    // A newer download takes the folder release F out of the engine; then the viewer's own file goes inside F's folder and a
    // link takes the place of its Extras folder.
    await queueFromList(app, 1, N)
    await until(async () => (await tor(app, N))?.seeding, 'a newer download finishes', 60_000)
    await until(async () => !(await tor(app, F)), 'the folder release is no longer loaded', 20_000)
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
    await openDrawer(app)
    await cardMenu(app, F, 'Delete the file')
    await until(async () => !(await card(app, F)), 'the row is gone', 15_000)
    await sleep(1000)
    const after = diskOf(downloads)
    note(`disk after: ${JSON.stringify(after)}`)
    check('not loaded, folder with a link: the episode it downloaded is gone', !existsSync(join(folder, ep('WalkF', 1))), after)
    check("the viewer's file inside the release folder stays", existsSync(join(folder, 'my subtitle notes.txt')) && readFileSync(join(folder, 'my subtitle notes.txt'), 'utf8') === 'mine')
    check('the link stays and is not followed', lstatSync(extras).isSymbolicLink() && readFileSync(join(outside, `[WalkF] ${SHOW} - NCOP [720p].mkv`), 'utf8') === 'mine, outside the download folder')

    // A finished download that is loaded (the newest, sharing).
    check('the newest is loaded and reads Seeding', !!(await tor(app, N)) && /Sharing|Seeding/.test(await card(app, N) || ''), await card(app, N))
    await cardMenu(app, N, 'Delete the file')
    await until(async () => !(await card(app, N)), 'the loaded row is gone', 15_000)
    await sleep(1500)
    check('loaded, single file: its file is gone and it left the engine', !existsSync(join(downloads, N.name)) && !(await tor(app, N)), Object.keys(diskOf(downloads)))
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
    check('limit 2: the two newest read Seeding, the two older read Completed', /Completed/.test(rows[0]) && /Completed/.test(rows[1]) && /Sharing|Seeding/.test(rows[2]) && /Sharing|Seeding/.test(rows[3]), rows)
    check('limit 2: all four files are on disk', allThere([s1, s2, s3, s4]), diskOf(downloads))
    // Owner 2026-11-10 (seeding limit keeps the rarest sharing): a row the limit stopped says why; one that shares says nothing extra.
    const tips = await Promise.all([s1, s4].map((r) => cardStatusTip(app, r)))
    check('limit 2: a stopped row\'s status word says why on hover ("Not shared right now: the Seeding Limit is 2 downloads at a time, and others are rarer."); a sharing row says nothing',
      tips[0] === 'Not shared right now: the Seeding Limit is 2 downloads at a time, and others are rarer.' && tips[1] == null, tips)
    // With a mouse the reason takes no room: no line under the row (owner 2026-11-11), and the pointer on the status word shows it.
    const lines = await app.evaluate("[...document.querySelectorAll('.torrent-card .row-note')].filter((n) => n.getBoundingClientRect().width > 0).length")
    check('limit 2: no row carries the reason as a line of text', lines === 0, lines)
    const word = await app.evaluate(`(() => { const c = [...document.querySelectorAll('.torrent-card')].find((c) => c.getBoundingClientRect().width > 0 && c.innerText.includes(${JSON.stringify(cardKey(s1))})); const w = c?.querySelector('.row-stat.status'); if (!w) return null; w.scrollIntoView({ block: 'center' }); const r = w.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
    if (word) {
      await app.hoverAt(word.x, word.y)
      await sleep(1800)
      await shot(app, '06c-not-shared-hover')
      await app.hoverAt(6, 6)
    }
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
    check('a fifth: the two newest read Seeding, the three older read Completed', rows.slice(0, 3).every((r) => /Completed/.test(r)) && rows.slice(3).every((r) => /Sharing|Seeding/.test(r)), rows)
    check('a fifth: all five files are on disk', allThere([s1, s2, s3, s4, s5]), diskOf(downloads))
    await shot(app, '06c-fifth-rotates')

    await clientSettings(app)
    await setNumber(app, 'Seeding Limit', 0)
    await until(async () => (await app.worker('globalThis.client.settings.seedingLimit')) === 0, 'the worker has no limit', 8000)
    await until(async () => (await stoppedOf([s1, s2, s3, s4, s5])).every((v) => v === false), 'all share again', 15_000)
    await openDrawer(app)
    await sleep(5500)
    rows = await Promise.all([s1, s2, s3, s4, s5].map((r) => card(app, r)))
    check('limit 0: all five read Seeding', rows.every((r) => /Sharing|Seeding/.test(r)), rows)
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
    check('the message names the release, what it needs, what is free and what to do', /Not enough free space for .*WalkHuge.*it needs .* and .* is free\. It is paused, and goes on by itself once there is room\./.test(said), said)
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
    const { app: old, swarm, downloads, dir } = await setup('p8', { only: ['single1', 'single2', 'single3', 'half', 'paused'], upload: 100_000, buildDir: oldBuild })
    const { single1: S, single2: S2, single3: S3, half: H, paused: P } = swarm.releases
    note(`old build settings in a fresh profile: ${await old.worker('JSON.stringify({ persist: globalThis.client.settings.torrentPersist, seedingLimit: globalThis.client.settings.seedingLimit, streamed: globalThis.client.settings.torrentStreamedDownload })')}`)
    await queueFromList(old, 1, S)
    await until(async () => (await tor(old, S))?.done, 'old engine: one download finishes', 90_000)
    for (const more of [S2, S3]) {
      await queueFromList(old, 1, more)
      await until(async () => (await tor(old, more))?.done, 'old engine: another download finishes', 90_000)
    }
    await queueFromList(old, 1, P)
    await until(async () => (await tor(old, P))?.files[0].downloaded > 2_500_000, 'old engine: the one to pause is a quarter done', 90_000)
    await openDrawer(old)
    const pausedAt = (await tor(old, P)).files[0].downloaded
    const heldOldP = await heldPieces(old, P)
    await cardMenu(old, P, 'Pause Download')
    await until(async () => !(await tor(old, P)), 'old engine: the paused one is unloaded', 15_000)
    await queueFromList(old, 1, H)
    await until(async () => (await tor(old, H))?.files[0].downloaded > 4_000_000, 'old engine: one download is half done', 120_000)
    await openDrawer(old)
    await sleep(5500)
    const oldRows = await cards(old)
    const halfAt = (await tor(old, H)).files[0].downloaded
    const heldOldH = await heldPieces(old, H)
    note(`old build Downloads: ${JSON.stringify(oldRows)}; bar "${await drawerLabel(old)}"`)
    note(`old engine: paused at ${pausedAt} bytes, half-done at ${halfAt} bytes when quitting`)
    await shot(old, '08a-old-build-before-update')
    result.toasts.push(...await old.toasts())
    const quit = await old.quit()
    note(`old build quit: ${JSON.stringify(quit)}`)
    const diskOld = diskOf(downloads)
    const uploadedOld = Object.fromEntries([S, S2, S3, H, P].map((r) => [r.id, r.torrent.uploaded]))
    const savedOld = { half: savedPieces(downloads, H).pieces, paused: savedPieces(downloads, P).pieces }
    note(`whole pieces: the old engine held ${heldOldH} of the half-done one a moment before quitting and ${heldOldP} of the other when it was paused; the entries it saved hold ${savedOld.half} and ${savedOld.paused}`)
    note(`the old build left no summary of finished downloads: ${existsSync(join(downloads, 'shiru-cache', 'finished.json')) ? 'finished.json is there' : 'no finished.json'}`)
    note(`disk after the old build: ${JSON.stringify(diskOld)}`)
    note(`the seeder had sent: ${JSON.stringify(uploadedOld)}`)

    // The update: this build on the same profile and the same download folder.
    swarm.throttle(40_000)
    const app = await startApp({ profileDir: dir, settings: null, quick: true })
    // Straight to Library and its Downloads bar: when all five rows are listed, counted from the start of the window's page.
    await app.waitFor('document.body.innerText.includes("Library")', 30_000)
    await openDrawer(app)
    const listedAt = await until(async () => (await Promise.all([S, S2, S3, H, P].map((r) => card(app, r)))).every(Boolean) && app.evaluate('Math.round(performance.now())'), 'all five rows are listed', 60_000, 100)
    const firstRows = await cards(app)
    note(`new build, first start: all five rows listed ${listedAt} ms after the window's page began to load: ${JSON.stringify(firstRows)}`)
    await shot(app, '08b-new-build-first-start')
    await until(async () => await app.worker('!!globalThis.client && !globalThis.client.destroyed').catch(() => false), 'the worker has its client', 120_000)
    await sleep(8000)
    check('the summary of finished downloads is written on this first start', existsSync(join(downloads, 'shiru-cache', 'finished.json')), existsSync(join(downloads, 'shiru-cache', 'finished.json')) ? Object.keys(JSON.parse(readFileSync(join(downloads, 'shiru-cache', 'finished.json'), 'utf8'))).length + ' rows' : 'missing')
    const rows = { finished: await card(app, S), half: await card(app, H), paused: await card(app, P) }
    check('the two other finished ones are listed at 100% too', /100%/.test(await card(app, S2) || '') && /100%/.test(await card(app, S3) || ''), [await card(app, S2), await card(app, S3)])
    check('no finished download had a piece fetched again', [S, S2, S3].every((r) => r.torrent.uploaded - uploadedOld[r.id] < 16 * 1024), Object.fromEntries([S, S2, S3].map((r) => [r.id, r.torrent.uploaded - uploadedOld[r.id]])))
    note(`new build Downloads a few seconds in: ${JSON.stringify(await cards(app))}; bar "${await drawerLabel(app)}"`)
    check('every download is listed', rows.finished && rows.half && rows.paused, rows)
    const s = await tor(app, S)
    const h = await tor(app, H)
    check('the finished one reads 100%', /100%/.test(rows.finished || ''), rows.finished)
    // (The seeder counts what it sends in all: a new connection's greeting is about a kilobyte.)
    check('the finished one is whole in the engine with no piece fetched again', (!s || s.done) && S.torrent.uploaded - uploadedOld.single1 < 16 * 1024, { loaded: !!s, sentBefore: uploadedOld.single1, sentNow: S.torrent.uploaded })
    // In whole pieces: the byte count also holds pieces that were still arriving, which no restart keeps.
    const heldNewH = h ? await heldPieces(app, H) : null
    check('the half-done one goes on from the pieces it had, not from zero', h && heldNewH >= savedOld.half && heldNewH >= heldOldH - 10, { heldByTheOldEngine: heldOldH, savedByIt: savedOld.half, heldNow: heldNewH, bytesBefore: halfAt, bytesNow: h?.files[0].downloaded })
    check('the one paused the old way reads Paused and is not downloading', /Paused/.test(rows.paused || '') && !(await tor(app, P)), rows.paused)
    const diskNew = diskOf(downloads)
    check('nothing was deleted or shrunk', Object.entries(diskOld).every(([path, size]) => path.endsWith('/') || (diskNew[path] ?? -1) >= size), { missing: Object.keys(diskOld).filter((p) => !(p in diskNew)) })
    // The old build's settings stay in the profile (Persist Files off, a limit of 5): with three finished downloads and one
    // downloading the Downloads screen says the seeding limit is reached. The paused download must still offer Resume.
    const screen = await app.evaluate('document.body.innerText')
    note(`on the old profile the Downloads screen ${/Seeding limit reached|as many downloads as your limit allows/.test(screen) ? 'says the sharing limit is reached' : 'shows no sharing-limit message'}`)
    await shot(app, '08c-old-profile-paused-row')
    const offered = await cardMenu(app, P, 'Resume').catch((e) => { check('the paused download offers Resume', false, e.message); throw e })
    check('the paused download offers Resume', offered.includes('Resume'), offered)
    note(`paused row menu: ${JSON.stringify(offered)}`)
    const p = await until(() => tor(app, P), 'the paused one loads again on Resume', 20_000)
    await sleep(1500)
    const resumedAt = (await tor(app, P)).files[0].downloaded
    const heldNewP = await heldPieces(app, P)
    check('Resume goes on from the pieces it had', heldNewP >= savedOld.paused && heldNewP >= heldOldP - 10, { heldByTheOldEngine: heldOldP, savedByIt: savedOld.paused, heldNow: heldNewP, bytesBefore: pausedAt, bytesNow: resumedAt, first: p.files[0].downloaded })
    swarm.throttle(-1)
    await until(async () => (await tor(app, H))?.files[0].done && (await tor(app, P))?.files[0].done, 'both finish', 180_000)
    await sleep(6000)
    const sent = Object.fromEntries([S, H, P].map((r) => [r.id, r.torrent.uploaded]))
    note(`the seeder sent in all: ${JSON.stringify(sent)} (sizes ${S.size}, ${H.size}, ${P.size})`)
    // Pieces that were still arriving when the old build quit (or paused) are not kept by any restart and come again; nothing
    // that was held does. So each download costs its size, those arriving bytes, and a few percent of protocol.
    const arriving = { half: halfAt - heldOldH * PIECE, paused: pausedAt - heldOldP * PIECE }
    note(`bytes that were still arriving (in pieces not yet whole) when the old build let go: ${JSON.stringify(arriving)}`)
    check('across both builds nothing that was held was fetched again', sent.single1 <= S.size * 1.1 && sent.half <= H.size * 1.05 + arriving.half && sent.paused <= P.size * 1.05 + arriving.paused, { sent, sizes: { half: H.size, paused: P.size }, arriving })
    await openDrawer(app)
    note(`new build Downloads at the end: ${JSON.stringify(await cards(app))}`)
    check('all three are on disk whole', [S, H, P].every((r) => statSync(join(downloads, r.name)).size === r.size), diskOf(downloads))
    await clientSettings(app)
    note(`settings this profile has after the update: Persist Files ${(await settingText(app, 'Persist Files')).value ? 'On' : 'Off'}, Seeding Limit ${(await settingText(app, 'Seeding Limit')).value}, Streamed Download ${(await settingText(app, 'Streamed Download')).value ? 'On' : 'Off'}`)
    await openDrawer(app)
    await shot(app, '08d-new-build-all-finished')
    await finish([app])
  },

  // 9. Persist Files: on in a fresh profile, and what its description says when it is off.
  async p9 () {
    const { app, swarm, downloads, dir } = await setup('p9', { only: ['packA', 'packB', 'packC', 'packL', 'single1'] })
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
    check('off: the release played before (C) is deleted once something else is played, and its emptied folder with it', !existsSync(join(downloads, C.folder)) && !(await tor(app, C)), sizesOf(downloads, C))
    // The viewer's link inside the played release B's folder, to a folder outside the download folder.
    const outside = join(dir, 'outside')
    mkdirSync(outside, { recursive: true })
    writeFileSync(join(outside, 'kept.txt'), 'mine, outside the download folder')
    const { symlinkSync } = await import('node:fs')
    symlinkSync(outside, join(downloads, B.folder, 'my link'), 'junction')
    await playFromList(app, 1, L)
    await until(async () => (await tor(app, L)).files[0].done, 'the played episode of L is whole', 200_000)
    await sleep(3000)
    check('off: B, played only, is deleted once L is played', !existsSync(join(downloads, B.folder, ep('WalkB', 1))) && !(await tor(app, B)), sizesOf(downloads, B))
    check('off: the link inside B\'s folder stays and is not followed', lstatSync(join(downloads, B.folder, 'my link')).isSymbolicLink() && readFileSync(join(outside, 'kept.txt'), 'utf8') === 'mine, outside the download folder', diskOf(join(downloads, B.folder)))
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

// 10. Forty finished downloads: at start all forty rows are listed at once and read Completed, then turn to Seeding in groups,
// the newest first, in an order that never changes. With a seeding limit of 5 only the five newest are ever loaded or announced.
// Playing one that is not loaded works at once.
points.p10 = async () => {
  const ids = Array.from({ length: 40 }, (_, i) => `many${String(i + 1).padStart(2, '0')}`)
  const { app, swarm, dir } = await setup('p10', { only: ids })
  const many = ids.map((id) => swarm.releases[id])
  const hashOf = new Map(many.map((r, i) => [r.infoHash, i + 1]))
  // The first through the release list, like a viewer. The other 39 through the call the release list itself makes
  // (window.torrent.stage), one after the other, so each is newer than the one before.
  await queueFromList(app, 1, many[0])
  await until(async () => (await tor(app, many[0]))?.seeding, 'the first finishes', 60_000)
  for (const r of many.slice(1)) {
    await app.evaluate(`window.torrent.stage(${JSON.stringify(`${swarm.stubUrl}/t/${r.id}.torrent`)}, ${JSON.stringify(r.infoHash)}, undefined, [1])`)
    await until(async () => JSON.parse(await app.worker(`JSON.stringify(!!globalThis.client.torrents.find((t) => t.infoHash === '${r.infoHash}')?.seeding)`)), `${r.name} finishes`, 60_000, 150)
  }
  await openDrawer(app)
  await sleep(5500)
  check('all forty are listed as finished', (await cards(app)).length === 40 && (await cards(app)).every((text) => /100%/.test(text)), `${(await cards(app)).length} rows; bar "${await drawerLabel(app)}"`)
  await shot(app, '10a-forty-finished')
  result.toasts.push(...await app.toasts())
  note(`quit: ${JSON.stringify(await app.quit())}`)

  // One look at the rows: [number of the release, S(eeding) / C(ompleted)] in the order on screen, and the page's own clock.
  const look = (a) => a.evaluate(`(() => ({ at: Math.round(performance.now()), rows: [...document.querySelectorAll('.torrent-card')].filter((c) => c.getBoundingClientRect().width > 0).map((c) => { const text = c.innerText; const n = /\\[WalkM(\\d\\d)\\]/.exec(text); return [n ? Number(n[1]) : 0, /${SHARED_WORD}/.test(text) ? 'S' : /Completed/.test(text) ? 'C' : '?'] }) }))()`)
  /** Start, go straight to Library, open the Downloads bar; times are ms since the window's page began to load. */
  const startAndOpen = async () => {
    const a = await startApp({ profileDir: dir, settings: null, quick: true })
    const at = () => a.evaluate('Math.round(performance.now())')
    const times = {}
    // Where the time to the first rows goes, on the window's clock: when the engine's process began to load, when it had its
    // torrent client, and when that client knew the finished downloads.
    const engineSeen = { client: null, rows: null, pageStart: null }
    const engineWatch = (async () => {
      for (const t0 = Date.now(); Date.now() - t0 < 60_000 && engineSeen.rows === null; await sleep(100)) {
        const seen = await a.worker('JSON.stringify({ client: !!globalThis.client && !globalThis.client.destroyed, rows: globalThis.client?.finished?.rows?.size || 0, origin: performance.timeOrigin })').then(JSON.parse).catch(() => null)
        if (!seen) continue
        const now = await at().catch(() => null)
        if (now === null) continue
        if (engineSeen.pageStart === null) engineSeen.pageStart = Math.round(seen.origin - await a.evaluate('performance.timeOrigin'))
        if (seen.client && engineSeen.client === null) engineSeen.client = now
        if (seen.rows > 0) engineSeen.rows = now
      }
    })()
    const libraryAt = `(() => { const e = [...document.querySelectorAll('body *')].find((x) => x.children.length === 0 && x.textContent.trim() === 'Library' && x.getBoundingClientRect().left < 80 && x.getBoundingClientRect().width > 0); if (!e) return null; const r = (e.closest('a,button,[role=button]') || e.parentElement).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`
    const where = await until(() => a.evaluate(libraryAt), 'the sidebar is there', 60_000, 50)
    times.sidebar = await at()
    await a.clickAt(where.x, where.y)
    const bar = await until(() => a.evaluate('(() => { const b = document.querySelector(".drawer-bar"); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: b.innerText.trim() } })()'), 'the Downloads bar is there', 30_000, 50)
    times.bar = await at()
    times.barSaid = bar.label
    await a.clickAt(bar.x, bar.y)
    const first = await until(async () => { const seen = await look(a); return seen.rows.length ? seen : null }, 'rows are listed', 30_000, 50)
    times.firstRows = first.at
    times.firstRowCount = first.rows.length
    const all = first.rows.length >= 40 ? first : await until(async () => { const seen = await look(a); return seen.rows.length >= 40 ? seen : null }, 'all forty rows are listed', 60_000, 50)
    times.allRows = all.at
    await engineWatch
    times.enginePageStart = engineSeen.pageStart
    times.engineHasClient = engineSeen.client
    times.engineKnowsRows = engineSeen.rows
    return { a, times, first: all }
  }
  /** Looks every 400 ms for `ms`: how many read Seeding, and whether the order ever changed. */
  const watch = async (a, ms) => {
    const seen = []
    for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(400)) seen.push(await look(a))
    return seen
  }
  const newestFirst = Array.from({ length: 40 }, (_, i) => 40 - i).join()

  // ---- no limit ----
  const one = await startAndOpen()
  await shot(one.a, '10b-start-all-rows-at-once')
  note(`start with no limit, ms since the window's page began to load: sidebar ${one.times.sidebar}, Downloads bar ${one.times.bar} ("${one.times.barSaid}"), first rows ${one.times.firstRows} (${one.times.firstRowCount} rows), all forty ${one.times.allRows}; the engine's process began to load at ${one.times.enginePageStart}, had its client by ${one.times.engineHasClient}, knew the finished downloads by ${one.times.engineKnowsRows} (looked at every 100 ms)`)
  note(`rows on screen ${one.times.firstRows - one.times.sidebar} ms after the sidebar showed`)
  check('at start all forty rows are listed at once (the first look that shows rows shows forty)', one.times.firstRowCount === 40, one.times)
  // Before the engine's first lists the bar said "No downloads" above a profile with forty (walk 2026-11-11, about 1 s here).
  check('at start the Downloads bar never reads "No downloads" (it reads Loading downloads… until the rows come)', one.times.barSaid !== 'No downloads', one.times.barSaid)
  note(`the first look: ${one.first.rows.filter((r) => r[1] === 'C').length} read Completed, ${one.first.rows.filter((r) => r[1] === 'S').length} Seeding`)
  check('at start they read Completed', one.first.rows.filter((r) => r[1] === 'C').length >= 36, one.first.rows.map((r) => r[1]).join(''))
  const seenOne = [one.first, ...await watch(one.a, 30_000)]
  const steps = []
  for (const look1 of seenOne) { const n = look1.rows.filter((r) => r[1] === 'S').length; if (!steps.length || steps.at(-1)[1] !== n) steps.push([look1.at, n]) }
  note(`how many read Seeding, as it changed [ms, rows]: ${JSON.stringify(steps)}`)
  check('the order never changes: newest first in every look', seenOne.every((l) => l.rows.map((r) => r[0]).join() === newestFirst), seenOne.find((l) => l.rows.map((r) => r[0]).join() !== newestFirst)?.rows.map((r) => r[0]).join())
  check('they turn to Seeding newest first: the Seeding rows are always the top of the list', seenOne.every((l) => /^S*C*$/.test(l.rows.map((r) => r[1]).join(''))), seenOne.find((l) => !/^S*C*$/.test(l.rows.map((r) => r[1]).join('')))?.rows.map((r) => r[1]).join(''))
  check('in groups, and all forty within 30 s', steps.length >= 3 && steps.at(-1)[1] === 40, steps)
  await shot(one.a, '10c-all-seeding')
  await until(() => one.a.worker('!!globalThis.client && !globalThis.client.destroyed').catch(() => false), 'the worker has its client', 60_000)
  const heardOne = swarm.appAnnounced(Date.now() - 120_000)
  note(`with no limit the releases' own tracker heard ${heardOne.own.size} of the forty from the app in this start, the Settings one ${heardOne.settings.size}`)
  await clientSettings(one.a)
  const sessionAge = Math.round(await one.a.evaluate('performance.now()') / 1000)
  const setAt = Date.now()
  await setNumber(one.a, 'Seeding Limit', 5)
  // How long the change takes to reach the profile: a setting changed just before the app is closed is kept only if it did.
  let engineHadItAfter = null
  let storedAfter = null
  for (const t0 = Date.now(); Date.now() - t0 < 40_000 && storedAfter === null; await sleep(200)) {
    if (engineHadItAfter === null && (await one.a.worker('globalThis.client.settings.seedingLimit').catch(() => null)) === 5) engineHadItAfter = Date.now() - setAt
    if ((await storedSetting(one.a, 'seedingLimit')) === 5) storedAfter = Date.now() - setAt
  }
  note(`Seeding Limit set to 5 in a session ${sessionAge} s old: the engine had it after ${engineHadItAfter} ms, the stored settings after ${storedAfter ?? 'more than 40 000'} ms (measured from just before the number was typed; typing and leaving the field take about 1 s)`)
  check('a setting changed in Settings is in the stored settings within 3 s', storedAfter !== null && storedAfter < 3000 + 1500, storedAfter)
  await until(async () => JSON.parse(await one.a.worker('JSON.stringify(globalThis.client.torrents.filter((t) => !t.destroyed).length)')) === 5, 'only five stay in the engine', 30_000)
  result.toasts.push(...await one.a.toasts())
  note(`quit: ${JSON.stringify(await one.a.quit())}`)

  // ---- a seeding limit of 5 ----
  const startedTwo = Date.now()
  const two = await startAndOpen()
  note(`start with a limit of 5, ms since the window's page began to load: sidebar ${two.times.sidebar}, Downloads bar ${two.times.bar} ("${two.times.barSaid}"), first rows ${two.times.firstRows} (${two.times.firstRowCount} rows), all forty ${two.times.allRows}; the engine's process began to load at ${two.times.enginePageStart}, had its client by ${two.times.engineHasClient}, knew the finished downloads by ${two.times.engineKnowsRows}`)
  note(`rows on screen ${two.times.firstRows - two.times.sidebar} ms after the sidebar showed`)
  check('limit 5: at start the Downloads bar never reads "No downloads"', two.times.barSaid !== 'No downloads', two.times.barSaid)
  const seenTwo = [two.first, ...await watch(two.a, 30_000)]
  const everSeeding = [...new Set(seenTwo.flatMap((l) => l.rows.filter((r) => r[1] === 'S').map((r) => r[0])))].sort((x, y) => y - x)
  check('limit 5: only the five newest ever read Seeding', everSeeding.join() === '40,39,38,37,36', everSeeding)
  check('limit 5: the order is the same', seenTwo.every((l) => l.rows.map((r) => r[0]).join() === newestFirst))
  await until(() => two.a.worker('!!globalThis.client && !globalThis.client.destroyed').catch(() => false), 'the worker has its client', 60_000)
  const loaded = JSON.parse(await two.a.worker('JSON.stringify(globalThis.client.torrents.filter((t) => !t.destroyed).map((t) => t.infoHash))')).map((h) => hashOf.get(h)).sort((x, y) => y - x)
  note(`after the restart: the stored settings say Seeding Limit ${JSON.stringify(await storedSetting(two.a, 'seedingLimit'))}, the engine has ${await two.a.worker('globalThis.client.settings.seedingLimit')}`)
  check('limit 5: only those five are loaded in the engine', loaded.join() === '40,39,38,37,36', loaded)
  const heardTwo = swarm.appAnnounced(startedTwo)
  const heardNumbers = (set) => [...set].map((h) => hashOf.get(h) ?? h).sort((x, y) => y - x)
  note(`limit 5: since this start the releases' own tracker heard ${JSON.stringify(heardNumbers(heardTwo.own))}, the Settings one ${JSON.stringify(heardNumbers(heardTwo.settings))}`)
  check('limit 5: the trackers heard only those five', heardNumbers(heardTwo.own).join() === '40,39,38,37,36' && heardNumbers(heardTwo.settings).every((n) => n >= 36), { own: heardNumbers(heardTwo.own), settings: heardNumbers(heardTwo.settings) })
  await shot(two.a, '10d-limit-5-only-five-seed')

  // Play the oldest, which is not loaded.
  const oldest = many[0]
  const pressed = Date.now()
  const offeredNotLoaded = await cardMenu(two.a, oldest, 'Play')
  note(`menu of the oldest row (not loaded): ${JSON.stringify(offeredNotLoaded)}`)
  // A row that is not loaded shares nothing: its menu offers only what works on it (engine walk 2026-11-10, #215).
  check('limit 5: a row that is not loaded offers no Pause, Stop Seeding or Reannounce, and offers Play', offeredNotLoaded.some((t) => /^Play\b/.test(t)) && !offeredNotLoaded.some((t) => /Pause Download|Stop Seeding|Stop Sharing|Reannounce|Look Again for People Sharing/.test(t)), offeredNotLoaded)
  await until(async () => (await tor(two.a, oldest))?.current, 'the oldest is loaded in the player', 30_000, 100)
  const inPlayer = Date.now() - pressed
  // What the player's video says on the way: [ms since Play, how much it has loaded (0-4), paused, seconds played].
  const stages = []
  let playing = null
  let shotWaiting = false
  for (const t0 = Date.now(); Date.now() - t0 < 150_000 && playing === null; await sleep(200)) {
    const v = await video(two.a).catch(() => null)
    const now = [Date.now() - pressed, v?.ready ?? -1, v?.paused ?? null, Math.round((v?.t ?? 0) * 10) / 10]
    const last = stages.at(-1)
    if (!last || last[1] !== now[1] || last[2] !== now[2]) stages.push(now)
    if (v?.t > 0.3) playing = Date.now() - pressed
    else if (!shotWaiting && Date.now() - pressed > 6000) {
      shotWaiting = true
      await shot(two.a, '10e0-six-seconds-after-play')
      note(`6 s after Play the screen reads: ${(await two.a.evaluate('document.body.innerText')).replace(/\s*\n\s*/g, ' | ').slice(0, 400)}; toasts ${JSON.stringify(await two.a.toasts())}`)
    }
  }
  note(`playing a finished download that was not loaded: in the player after ${inPlayer} ms, the picture moving after ${playing ?? 'more than 150 000'} ms; the video on the way ${JSON.stringify(stages)}; ${JSON.stringify(await video(two.a))}`)
  check('playing one that is not loaded: it is in the player within 3 s and plays', inPlayer < 3000 && playing != null, { inPlayer, playing })
  await shot(two.a, '10e-playing-one-that-was-not-loaded')
  await finish([two.a])
}

// 11. A private release (its torrent file says so) with a tracker of its own, while the app's Settings list names another
// tracker: the Settings tracker never hears of it, when it is added and after a restart.
points.p11 = async () => {
  const { app, swarm, dir } = await setup('p11', { only: ['private1', 'single1'] })
  const { private1: P, single1: S } = swarm.releases
  for (const release of [S, P]) {
    await queueFromList(app, 1, release)
    await until(async () => (await tor(app, release))?.seeding, `${release.name} is finished`, 60_000)
  }
  // One more round of announces (the trackers ask every 15 s).
  await sleep(18_000)
  const said = (release, since = 0) => Object.fromEntries(['own', 'settings'].map((which) => [which, swarm.fromApp(release, { tracker: which, since }).map((h) => h.event)]))
  let t = await tor(app, P)
  note(`as added: the private release has trackers ${JSON.stringify(t.announce)} (private: ${t.private}); the ordinary one ${JSON.stringify((await tor(app, S)).announce)}`)
  note(`heard as added: private ${JSON.stringify(said(P))}; ordinary ${JSON.stringify(said(S))}`)
  check('the engine has it as private', t.private === true)
  check('as added: it downloaded, by its own tracker', said(P).own.length > 0 && statSync(join(dir, 'downloads', P.name)).size === P.size, said(P))
  check('as added: the tracker from Settings never heard of it', said(P).settings.length === 0, said(P).settings)
  check('as added: the tracker from Settings did hear of the ordinary release', said(S).settings.length > 0, said(S).settings)
  check('as added: its tracker list is its own tracker alone', JSON.stringify(t.announce) === JSON.stringify([swarm.announce]), t.announce)
  await openDrawer(app)
  await shot(app, '11a-private-release-added')
  result.toasts.push(...await app.toasts())
  note(`quit: ${JSON.stringify(await app.quit())}`)

  const restartedAt = Date.now()
  const again = await startApp({ profileDir: dir, settings: null })
  await until(() => tor(again, P), 'the private release is loaded again', 60_000)
  await sleep(20_000)
  t = await tor(again, P)
  note(`after the restart: the private release has trackers ${JSON.stringify(t.announce)} (private: ${t.private}); the ordinary one ${JSON.stringify((await tor(again, S))?.announce)}`)
  note(`heard after the restart: private ${JSON.stringify(said(P, restartedAt))}; ordinary ${JSON.stringify(said(S, restartedAt))}`)
  check('after a restart: its own tracker hears it again', said(P, restartedAt).own.length > 0, said(P, restartedAt))
  check('after a restart: the tracker from Settings still never heard of it', said(P, restartedAt).settings.length === 0 && said(P).settings.length === 0, said(P, restartedAt).settings)
  check('after a restart: the tracker from Settings hears the ordinary release', said(S, restartedAt).settings.length > 0, said(S, restartedAt).settings)
  check('after a restart: its tracker list is its own tracker alone', JSON.stringify(t.announce) === JSON.stringify([swarm.announce]), t.announce)
  await openDrawer(again)
  await shot(again, '11b-private-release-after-restart')
  await finish([again])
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

// How long the process lives after "Exit", over and over on one profile that holds a finished download:
//   node scripts/engine-walk.mjs pexit [--exits 12] [--idle 15] [--patience 60] [--look-after 12] [--inspect-main] [--stacks <script>] [--minutes 30]
// One line per exit: PEXIT n=<i> seconds=<s> gone=<bool>. An exit that is not done after 12 s is looked at while the wait goes
// on: the processes under the app with their command lines, the end of the app's log, whether the debug port still answers.
// `--inspect-main` starts the main process with Node's inspector and puts a recorder into it: each step of the exit (Exit
// chosen, the engine's "destroyed", app.quit(), will-quit, quit, each window closing) with its time, a beat every half second
// (a gap is the main process not running JavaScript), and what the process still holds (handles, requests, windows).
// `--stacks scripts/engine-walk-thread-stacks.py` adds where every thread of the app's processes is at that moment, and
// `--watch scripts/engine-walk-process-watch.py` when each process under the app lost its threads and went.
// scripts/engine-walk-frame-strings.py names a frame inside electron.exe from the texts its function refers to.
// `--drop-switches a,b` starts the app without those Chromium switches of its own.
//
// What the long exits were (2026-11-10, this PC with every processor busy with other work): the app's own part is over 1 to
// 2 s after "Exit" (the engine saves, app.quit(); 5 s when the engine does not answer in time). After that the main process
// waits inside Chromium for its GPU process to be gone, and each process is only gone once every one of its threads has run
// one more time. Some of those threads have a low priority (the graphics driver's at 1, Chromium's own at 4), and while no
// processor is idle Windows runs such a thread only once every few seconds. A window of bare Electron on the same PC took
// 16 to 63 s (scripts/engine-walk-plain-exit.mjs --bare), a small Python program with low-priority threads up to 10 s, and
// the two exits measured while a processor was idle 0.2 and 1.3 s. So each PEXIT line carries the machine's load during
// the exit: a long exit at 100% says how busy the PC was, not what the app did.
/** The whole machine's processor load between two readings, in percent. */
const cpuNow = () => cpus().reduce((a, c) => { a.idle += c.times.idle; a.all += c.times.idle + c.times.user + c.times.sys + c.times.irq + c.times.nice; return a }, { idle: 0, all: 0 })
const loadSince = (a) => { const b = cpuNow(); return Math.round(100 * (1 - (b.idle - a.idle) / Math.max(1, b.all - a.all))) }
const processTreeScript = () => {
  const file = join(WORK, 'process-tree.ps1')
  if (!existsSync(file)) {
    writeFileSync(file, [
      'param([int]$Root)',
      '$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine',
      '$ids = New-Object System.Collections.Generic.HashSet[int]',
      '[void]$ids.Add($Root)',
      'do { $added = $false; foreach ($p in $all) { if ($ids.Contains([int]$p.ParentProcessId) -and -not $ids.Contains([int]$p.ProcessId)) { [void]$ids.Add([int]$p.ProcessId); $added = $true } } } while ($added)',
      'foreach ($p in $all) { if ($ids.Contains([int]$p.ProcessId)) { $c = [string]$p.CommandLine; if ($c.Length -gt 330) { $c = $c.Substring(0, 330) }; Write-Output ("{0} parent={1} {2} :: {3}" -f $p.ProcessId, $p.ParentProcessId, $p.Name, $c) } }',
      // Is the main process working or waiting: its processor time, twice, a second apart.
      '$a = Get-Process -Id $Root -ErrorAction SilentlyContinue',
      'if ($a) { $t1 = $a.TotalProcessorTime.TotalMilliseconds; Start-Sleep -Milliseconds 1000; $b = Get-Process -Id $Root -ErrorAction SilentlyContinue; if ($b) { Write-Output ("main process: {0} threads, {1} ms of processor time in the last second" -f $b.Threads.Count, [int]($b.TotalProcessorTime.TotalMilliseconds - $t1)) } }',
      ''
    ].join('\n'))
  }
  return file
}
const tailOf = (file, lines = 12) => { try { return readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).slice(-lines).map((l) => l.trim().slice(0, 300)) } catch { return [] } }
/** What is still there of an app that was told to exit (read only). The slow readers start at once, side by side. */
async function stillAlive (app) {
  const out = { at: new Date().toISOString() }
  // The process list takes PowerShell 5 to 15 s on this machine; the exit may be over by then (then it lists nothing).
  const processes = run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', processTreeScript(), String(app.pid)], {})
  // `--stacks <script>`: where each thread of the app's processes is (a script that prints it for a pid; kept with the screenshots).
  let stacks = null
  if (arg('--stacks')) {
    out.stacks = join(SHOTS, `exit-stacks-${Date.now()}.txt`)
    const to = openSync(out.stacks, 'w')
    stacks = new Promise((done) => spawn(arg('--python', 'python'), [resolve(arg('--stacks')), String(app.pid), '60'], { stdio: ['ignore', to, to] }).on('close', done).on('error', done)).then(() => closeSync(to))
  }
  out.debugPort = await fetch(`http://127.0.0.1:${app.debugPort}/json/list`, { signal: AbortSignal.timeout(3000) }).then(async (r) => (await r.json()).map((t) => `${t.type} ${t.url.split('/').pop()}`)).catch((e) => `no answer (${e.message})`)
  if (app.inspectPort) out.main = await app.main('globalThis.__walkExit ? globalThis.__walkExit.what() : "no recorder"').catch((e) => `no answer (${e.message})`)
  out.mainLog = tailOf(join(app.profileDir, 'profile', 'logs', 'main.log'), 60).filter((l) => /^\[\d{4}-/.test(l)).slice(-6)
  out.stderr = tailOf(join(app.profileDir, 'app-stderr.log'), 8)
  await stacks
  out.processes = (await processes).tail.split('\n').map((l) => l.trim()).filter(Boolean)
  out.processesReadAfterMs = Date.now() - Date.parse(out.at)
  return out
}
/** The recorder `--inspect-main` puts into the main process; it writes to `file` as things happen. */
const exitRecorder = (file) => `(() => {
  if (globalThis.__walkExit) return 'already there'
  const need = process.mainModule ? process.mainModule.require.bind(process.mainModule) : require
  const { app, BrowserWindow, ipcMain } = need('electron')
  const fs = need('fs')
  const nl = String.fromCharCode(10)
  const mark = (m) => { try { fs.appendFileSync(${JSON.stringify(file)}, Date.now() + ' ' + m + nl) } catch (e) {} }
  const one = (h) => { let s = h && h.constructor ? h.constructor.name : typeof h; try {
    if (h.remoteAddress) s += ' to ' + h.remoteAddress + ':' + h.remotePort
    else if (h._host) s += ' to ' + h._host
    else if (h.connecting) s += ' connecting'
    if (typeof h.address === 'function') { const a = h.address(); if (a && a.port) s += ' on ' + a.port }
    if (h.hostname) s += ' ' + h.hostname
    if (h.spawnfile) s += ' ' + h.spawnfile + ' pid ' + h.pid
    if (h.destroyed) s += ' (destroyed)'
  } catch (e) {} return s }
  const count = (list) => { const n = {}; for (const k of list) n[k] = (n[k] || 0) + 1; return n }
  const what = () => { try { return JSON.stringify({ windows: BrowserWindow.getAllWindows().map((w) => { try { return w.webContents.getURL().split('/').pop() } catch (e) { return 'window' } }), handles: process._getActiveHandles().map(one), requests: process._getActiveRequests().map(one), resources: process.getActiveResourcesInfo ? count(process.getActiveResourcesInfo()) : null }) } catch (e) { return 'could not read: ' + e.message } }
  globalThis.__walkExit = { what }
  let beat = null
  const begin = (why) => { mark(why + ' ' + what()); if (beat) return; let n = 0; beat = setInterval(() => { n++; mark(n % 4 ? 'beat' : 'beat ' + what()) }, 500); if (beat.unref) beat.unref() }
  ipcMain.on('electron:Exit', () => begin('Exit chosen'))
  ipcMain.on('destroyed', () => mark('the engine said destroyed'))
  ipcMain.on('torrent:reload', () => mark('the window asked for the engine to be reloaded'))
  app.on('before-quit', () => begin('before-quit'))
  app.on('will-quit', () => mark('will-quit ' + what()))
  app.on('quit', () => mark('quit ' + what()))
  process.on('exit', () => mark('process exit ' + what()))
  for (const w of BrowserWindow.getAllWindows()) {
    const name = w.webContents.getURL().split('/').pop()
    for (const ev of ['close', 'closed', 'unresponsive', 'responsive']) w.on(ev, () => mark(name + ' window ' + ev))
    w.webContents.on('destroyed', () => mark(name + ' contents destroyed'))
    w.webContents.on('render-process-gone', (e, d) => mark(name + ' process gone: ' + (d && d.reason)))
  }
  const quit = app.quit
  // Can the app's own code still act once app.quit() was called? Two timers say: one set then, one set at 'quit'.
  try { app.quit = function () { mark('app.quit() called ' + what()); setTimeout(() => mark('a timer set when app.quit() was called ran, 3 s later'), 3000); return quit.apply(this, arguments) } } catch (e) { mark('app.quit could not be wrapped') }
  app.on('quit', () => setTimeout(() => mark('a timer set at quit ran, 2 s later'), 2000))
  return 'recording'
})()`
/** The recorder's file as steps since "Exit chosen", with how the beats went. */
function exitRecord (file, exitedAt) {
  let lines
  try { lines = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { const at = l.indexOf(' '); return { at: Number(l.slice(0, at)), text: l.slice(at + 1) } }) } catch { return null }
  const start = lines.find((l) => /^(Exit chosen|before-quit)/.test(l.text))
  if (!start) return null
  const off = (at) => `${at < start.at ? '' : '+'}${((at - start.at) / 1000).toFixed(1)}s`
  const beats = lines.filter((l) => l.text.startsWith('beat'))
  let gap = 0
  for (let i = 1; i < beats.length; i++) gap = Math.max(gap, beats[i].at - beats[i - 1].at)
  const steps = lines.filter((l) => !l.text.startsWith('beat'))
  return {
    startAt: start.at,
    short: [...steps.map((l) => `${off(l.at)} ${l.text.split(' {')[0]}`), ...(exitedAt ? [`${off(exitedAt)} the process was gone`] : [])].join('; '),
    full: steps.map((l) => `${off(l.at)} ${l.text}`),
    beats: beats.length, lastBeat: beats.length ? off(beats.at(-1).at) : null, longestBeatGapMs: gap,
    lastHeld: beats.filter((b) => b.text.length > 5).map((b) => `${off(b.at)} ${b.text.slice(5)}`).at(-1) || null
  }
}
points.pexit = async () => {
  const buildDir = resolve(arg('--probe-build', arg('--build-dir', buildDirDefault)))
  const exits = Number(arg('--exits', 12))
  const idle = Number(arg('--idle', 15)) * 1000
  const patience = Number(arg('--patience', 60)) * 1000
  const inspectMain = flag('--inspect-main')
  const lookAfter = Number(arg('--look-after', 12)) * 1000
  // `--watch <script>`: a script that prints, for a pid, each process under the app as it loses its threads and goes (kept
  // beside the profile). `--reopen`: when an exit is slow, the app is started again while the old process is still there, as
  // a viewer who closes it and opens it again would: does a window come, does the engine start.
  const watchScript = arg('--watch') ? resolve(arg('--watch')) : null
  const reopen = flag('--reopen')
  // `--drop-switches a,b`: the app runs without those Chromium switches of its own (electron/src/main/util.js).
  if (arg('--drop-switches')) process.env.WALK_DROP_SWITCHES = arg('--drop-switches')
  const { app: first, swarm, dir } = await setup('pexit', { only: ['single1'], buildDir })
  const S = swarm.releases.single1
  // From the release list as a viewer does; when the show's page does not come up (AniList limiting this address), by the call under the list.
  await queueFromList(first, 1, S).catch(async (e) => {
    note(`queued by the call under the release list (${String(e.message).slice(0, 80)})`)
    // What the screen showed when the list could not be reached, for the report.
    note(`at that moment: toasts ${JSON.stringify(await first.toasts().catch(() => []))}; episode area: ${JSON.stringify(await first.evaluate("document.querySelector('.episode-list, [class*=episode]')?.innerText.slice(0, 300) ?? null").catch(() => null))}; screen: ${JSON.stringify(await first.evaluate('document.body.innerText.slice(0, 300)').catch(() => null))}`)
    await shot(first, 'pexit-no-episode-list').catch(() => {})
    await first.evaluate(`window.torrent.stage(${JSON.stringify(`${swarm.stubUrl}/t/${S.id}.torrent`)}, ${JSON.stringify(S.infoHash)}, undefined, [1])`)
  })
  await until(async () => (await tor(first, S))?.done, 'the download finishes', 90_000)
  await sleep(3000)
  note(`the exit after the download finished (not counted): ${JSON.stringify(await first.quit(patience))}`)
  const seconds = []
  const loads = []
  let notEnded = 0
  for (let i = 1; i <= exits; i++) {
    const app = await startApp({ buildDir, profileDir: dir, settings: null, inspectMain })
    const record = join(dir, `exit-${i}.log`)
    if (inspectMain) note(`exit ${i}: recorder in the main process: ${await app.main(exitRecorder(record)).catch((e) => `not placed (${e.message})`)}`)
    if (inspectMain && i === 1) note(`switches: ${await app.main(`JSON.stringify(Object.fromEntries(['disable-gpu-sandbox', 'force_high_performance_gpu', 'ignore-gpu-blocklist', 'enable-zero-copy', 'double-buffer-compositing', 'enable-hardware-overlays', 'in-process-gpu', 'disable-gpu'].map((k) => [k, process.mainModule.require('electron').app.commandLine.hasSwitch(k)])))`).catch((e) => e.message)}`)
    await sleep(idle)
    const held = await tor(app, S).then((t) => (t ? (t.seeding ? 'seeding' : t.done ? 'done' : 'loaded') : 'not loaded')).catch(() => 'engine did not answer')
    let watching = null
    const watched = join(dir, `exit-watch-${i}.txt`)
    if (watchScript) {
      const to = openSync(watched, 'w')
      watching = new Promise((done) => spawn(arg('--python', 'python'), [watchScript, String(app.pid), String(patience / 1000 + 90)], { stdio: ['ignore', to, to] }).on('close', done).on('error', done)).then(() => closeSync(to))
    }
    let second = null
    const loadAt = cpuNow()
    const quit = await app.quit(patience, { after: lookAfter, look: async () => {
      // The second start comes first: reading what is left takes longer than most slow exits last.
      const reading = stillAlive(app)
      if (reopen && app.exitedAt == null) {
        const t0 = Date.now()
        const again = await startApp({ buildDir, profileDir: dir, settings: null, quick: true, allowance: false }).catch((e) => e)
        if (again instanceof Error) second = { window: false, why: again.message, oldStillThere: app.exitedAt == null }
        else {
          second = { window: true, startedAt: t0, windowAfterMs: Date.now() - t0, oldStillThereWhenItOpened: app.exitedAt == null, app: again }
          second.screen = (await again.waitFor('document.body.innerText.includes("Settings") && document.body.innerText.includes("Library")', 45_000)) != null
          let client = false
          for (let c0 = Date.now(); !client && Date.now() - c0 < 60_000; await sleep(500)) client = await again.worker('!!globalThis.client && !globalThis.client.destroyed').catch(() => false)
          second.engine = client
          second.download = client ? await tor(again, S).then((t) => (t ? (t.seeding ? 'seeding' : 'loaded') : 'not loaded')).catch(() => 'engine did not answer') : null
          second.toasts = await again.toasts().catch(() => [])
        }
      }
      return reading
    } })
    await watching
    if (second) {
      const { app: again, ...seen } = second
      if (seen.startedAt && app.exitedAt) seen.oldProcessLivedOnForMs = app.exitedAt - seen.startedAt
      console.log(`PEXIT n=${i} opened again while the old process was still there: ${JSON.stringify(seen)}`)
      if (again) { await sleep(5000); note(`exit ${i}: the second start's own exit (not counted): ${JSON.stringify(await again.quit(patience))}`) }
    }
    seconds.push(quit.secondsToExit)
    loads.push(loadSince(loadAt))
    if (!quit.gone) notEnded++
    console.log(`PEXIT n=${i} seconds=${quit.secondsToExit} gone=${quit.gone} asked=${quit.asked} presses=${quit.presses} finishedDownload=${held} machineLoad=${loads.at(-1)}%`)
    const rec = inspectMain ? exitRecord(record, app.exitedAt) : null
    if (rec) console.log(`PEXIT n=${i} steps: ${rec.short} (beats ${rec.beats}, last ${rec.lastBeat}, longest gap ${rec.longestBeatGapMs} ms)`)
    // When each process under the app lost its threads and went, in seconds since "Exit" was chosen (or since the watch began).
    const watchLines = watchScript ? tailOf(watched, 200) : []
    if (watchLines.length) {
      const first = Number(watchLines[0].split(' ')[0])
      const zero = rec?.startAt ?? first
      const shown = watchLines.filter((l) => Number(l.split(' ')[0]) >= zero - 1500).map((l) => { const at = l.indexOf(' '); return `${((Number(l.slice(0, at)) - zero) / 1000).toFixed(1)}s ${l.slice(at + 1)}` })
      console.log(`PEXIT n=${i} processes (${rec ? 'since Exit was chosen' : 'since the watch began'}): ${shown.join('; ')}`)
    }
    if (quit.looked) {
      console.log(`PEXIT n=${i} still there ${lookAfter / 1000} s after Exit (${quit.looked.at}):`)
      console.log(`  debug port: ${JSON.stringify(quit.looked.debugPort)}`)
      if (quit.looked.main !== undefined) console.log(`  main process holds: ${quit.looked.main}`)
      for (const line of quit.looked.processes || []) console.log(`  process: ${line}`)
      if (!(quit.looked.processes || []).length) console.log(`  process: none listed (the list was read ${quit.looked.processesReadAfterMs} ms after the look began)`)
      if (quit.looked.stacks) {
        // The main process's first thread (its main thread), and each other process's first threads; the file holds every thread.
        const all = tailOf(quit.looked.stacks, 5000)
        console.log(`  stacks in ${quit.looked.stacks}`)
        for (let at = 0; at < all.length; at++) if (/^process \d/.test(all[at])) for (const line of all.slice(at, at + (at < 3 ? 36 : 14))) console.log(`  stack: ${line}`)
      }
      for (const line of quit.looked.mainLog || []) console.log(`  app log: ${line}`)
      for (const line of quit.looked.stderr || []) console.log(`  app stderr: ${line}`)
      if (quit.looked.error) console.log(`  could not look: ${quit.looked.error}`)
      if (rec) { for (const line of rec.full) console.log(`  step: ${line.slice(0, 1500)}`); console.log(`  last held: ${rec.lastHeld}`) }
      if (quit.left) console.log(`  when the wait ended: ${JSON.stringify(quit.left)}`)
    }
  }
  const over = (s) => seconds.filter((x) => x > s).length
  console.log(`PEXIT summary exits=${seconds.length} over5=${over(5)} over12=${over(12)} notEnded=${notEnded} longest=${Math.max(...seconds)} all=${JSON.stringify(seconds)} machineLoad=${JSON.stringify(loads)} inspectMain=${inspectMain}`)
  check(`each of ${seconds.length} exits ended within 5 s of "Exit"`, over(5) === 0, seconds)
  await finish([])
}

// Does the torrent engine's process die by itself, or only while this walk looks into it? The same minute both ways: an
// episode of a pack is played from the release list; with `--no-worker-debug` nothing connects to the
// engine's process (what the engine did is read from the window and the app's log), without it the walk reads the engine three
// times a second as its points do. (The engine's process has died in runs where nothing was played or queued too.)
points.pdebugger = async () => {
  const workerDebug = !process.argv.includes('--no-worker-debug')
  // `--utp-on`: uTP stays on, as in the app's defaults (the walk's settings turn it off, so the engine's second torrent client of
  // a fresh profile, made when the seeded settings are loaded, has no uTP while its first one had).
  const utpOn = process.argv.includes('--utp-on')
  // `--probe-build <dir>`: another build (master's, the old engine's). Its app log has no line about the engine's process ending,
  // so a crash is also read from the window's "WebTorrent Crashed" in the app log and from the dumps the crash reporter kept.
  const buildDir = arg('--probe-build') ? resolve(arg('--probe-build')) : null
  const { app, swarm, dir } = await setup('pdebugger', { only: ['packL', 'single1'], upload: 100_000, workerDebug, buildDir, sameSession: true, settings: utpOn ? { torrentUTP: false } : {} })
  const { packL: L, single1: S } = swarm.releases
  await releaseList(app, 3)
  await fromList(app, L, 'Play now')
  log(`  asked to play ${L.name}, episode 3 (${workerDebug ? 'reading the engine as the walk does' : 'no debug connection to the engine'})`)
  const t0 = Date.now()
  // What the viewer has on screen, once a second: [s since Play, seconds of video played, paused, how much is loaded (0-4)], and
  // when the message about the engine first shows.
  const seenOnScreen = []
  let crashSaidAt = null
  let lastLook = 0
  while (Date.now() - t0 < 60_000) {
    if (workerDebug) await tor(app, L).catch(() => null)
    await sleep(300)
    if (Date.now() - lastLook < 1000) continue
    lastLook = Date.now()
    const now = await video(app).catch(() => null)
    seenOnScreen.push([Math.round((Date.now() - t0) / 1000), Math.round((now?.t ?? 0) * 10) / 10, now?.paused ?? null, now?.ready ?? -1])
    if (crashSaidAt === null && (await app.toasts().catch(() => [])).some((text) => CRASH_SAID.test(text))) crashSaidAt = Math.round((Date.now() - t0) / 1000)
  }
  const v = await video(app).catch(() => null)
  const toasts = await app.toasts().catch(() => [])
  let ended = []
  try { ended = readFileSync(join(dir, 'profile', 'logs', 'main.log'), 'utf8').split(String.fromCharCode(10)).filter((l) => /torrent engine's process ended: reason "crashed"|WebTorrent Crashed/.test(l)) } catch {}
  let dumps = []
  try { dumps = readdirSync(join(dir, 'profile', 'Crashpad', 'reports')).filter((name) => name.endsWith('.dmp')) } catch {}
  if (dumps.length && !ended.length) ended = dumps.map((name) => `a process of the app died (dump ${name})`)
  // The profile is wiped by the next run: its dumps are kept beside the walk's other folders.
  try {
    mkdirSync(join(WORK, 'dumps'), { recursive: true })
    for (const name of dumps) copyFileSync(join(dir, 'profile', 'Crashpad', 'reports', name), join(WORK, 'dumps', `cmp-${buildDir ? 'probe' : 'this'}-${name}`))
  } catch {}
  if (crashSaidAt !== null) note(`the screen said the engine crashed ${crashSaidAt} s after Play; the video before and after [s, played, paused, loaded]: ${JSON.stringify(seenOnScreen.filter((row) => row[0] >= crashSaidAt - 3 && row[0] <= crashSaidAt + 25))}; at the end ${JSON.stringify(v)}; screen: ${(await app.evaluate('document.body.innerText').catch(() => '')).replace(/\s*\n\s*/g, ' | ').slice(0, 300)}`)
  note(`${workerDebug ? 'with' : 'without'} the walk's debug connection: video ${JSON.stringify(v)}, toasts ${JSON.stringify(toasts)}`)
  check(`the torrent engine's process stayed up (${workerDebug ? 'walk reading it' : 'left alone'})`, !ended.length && !toasts.some((text) => CRASH_SAID.test(text)), ended.map((l) => l.slice(0, 200)))
  console.log(`PDEBUGGER ${buildDir ? 'probe-build' : 'this-build'} ${workerDebug ? 'debug' : 'alone'}${utpOn ? ' utp-on' : ''} ${ended.length || toasts.some((text) => CRASH_SAID.test(text)) ? 'CRASHED' : 'stayed-up'} dumps=${dumps.length} playing=${!!(v && v.t > 1)}`)
  await finish([app])
}

// A first start as a new install has it: a new profile, the app's own settings, nothing seeded, no reload, nothing of this walk
// connected to the engine's process, no torrent. The app is left alone for 100 s; whether its torrent engine's process died is
// read from the app's own log. (The system's temp folder is pointed into the walk's folder for the app, so the default download
// folder is a throwaway one.)
points.pfresh = async () => {
  const dir = join(WORK, 'pfresh')
  safeRemove(dir)
  // The app's default download folder is `\tmp\webtorrent` on the drive it is started from when that drive has a `\tmp`, else
  // `webtorrent` in the system's temp folder. So it is started from a folder on the system drive's temp (no `\tmp` there on
  // this PC) with the temp folder pointed into the walk's folder: its default download folder is then a throwaway one.
  // `--reload`: the window is loaded again once, three seconds after it first shows its sidebar, as the walk's seeding of
  // settings does and as the app does itself after a sign-in.
  const reload = process.argv.includes('--reload')
  const temp = join(tmpdir(), `shiru-walk-pfresh-${Date.now()}`)
  mkdirSync(temp, { recursive: true })
  closers.push(async () => { try { rmSync(temp, { recursive: true, force: true }) } catch {} })
  const app = await startApp({ profileDir: dir, settings: null, workerDebug: false, quick: reload, env: { TEMP: temp, TMP: temp }, cwd: temp })
  if (reload) {
    await app.waitFor('document.body.innerText.includes("Settings") && document.body.innerText.includes("Library")', 45_000).catch(() => {})
    await sleep(3000)
    await app.evaluate('location.reload()').catch(() => {})
    log('  the window was loaded again once')
  }
  const ended = () => { try { return readFileSync(join(dir, 'profile', 'logs', 'main.log'), 'utf8').split(String.fromCharCode(10)).filter((l) => /torrent engine's process ended: reason "crashed"/.test(l)) } catch { return [] } }
  const t0 = Date.now()
  while (Date.now() - t0 < 100_000 && !ended().length) await sleep(1000)
  const lines = ended()
  const toasts = await app.toasts().catch(() => [])
  note(`a new profile, nothing seeded${reload ? ', the window loaded again once' : ''}: ${lines.length ? lines[0].slice(0, 230) : "the engine's process stayed up for 100 s"}; toasts ${JSON.stringify(toasts)}; in the temp folder: ${JSON.stringify(readdirSync(temp))}${existsSync(join(temp, 'webtorrent')) ? `; its webtorrent folder: ${JSON.stringify(readdirSync(join(temp, 'webtorrent')))}` : ''}`)
  check("a first start: the torrent engine's process stayed up for 100 s", !lines.length, lines.map((l) => l.slice(0, 200)))
  console.log(`PFRESH ${reload ? 'reload' : 'no-reload'} ${lines.length ? 'CRASHED' : 'stayed-up'} default-folder-in-temp=${existsSync(join(temp, 'webtorrent'))}`)
  await finish([app])
}

// Does the torrent engine's process die after the window reloads? The app reloads its own window when the viewer signs in or out,
// resets or imports settings, or clears its caches (`location.reload()`); the engine then ends its torrent client and makes a new
// one in the same process. (Every fresh profile of this walk has such a reload: the settings are seeded, then the window is
// loaded again.) Here a profile is made and the app quit; it is started again with nothing of this walk connected to the engine's
// process; then the window is reloaded once (`--reload`) or not, and the app is left alone for 70 s. What happened is read from
// the app's own log.
points.preload = async () => {
  const reload = process.argv.includes('--reload')
  // `--default-network`: the app's own network settings (uTP, DHT and peer exchange on, its default trackers), as a viewer has
  // them; without it the walk's (all three off, one local tracker). No torrent is added either way.
  const defaultNetwork = process.argv.includes('--default-network')
  const first = await setup('preload', { only: ['single1'], workerDebug: false, publicNetwork: defaultNetwork, sameSession: true })
  await sleep(2000)
  await first.app.quit()
  const ended = () => { try { return readFileSync(join(first.dir, 'profile', 'logs', 'main.log'), 'utf8').split(String.fromCharCode(10)).filter((l) => /torrent engine's process ended: reason "crashed"/.test(l)) } catch { return [] } }
  const before = ended().length
  const app = await startApp({ profileDir: first.dir, settings: null, workerDebug: false })
  await sleep(10_000)
  if (reload) { await app.evaluate('location.reload()').catch(() => {}); log('  the window was reloaded (as the app does after a sign-in)') }
  const t0 = Date.now()
  let seen = null
  while (Date.now() - t0 < 70_000 && seen === null) { await sleep(1000); if (ended().length > before) seen = Math.round((Date.now() - t0) / 1000) }
  const lines = ended().slice(before)
  const toasts = await app.toasts().catch(() => [])
  note(`${reload ? 'after a window reload' : 'with no reload'}: ${lines.length ? `the engine's process died ${seen} s later: ${lines[0].slice(0, 220)}` : "the engine's process stayed up for 70 s"}; toasts ${JSON.stringify(toasts)}`)
  check(`the torrent engine's process stayed up (${reload ? 'window reloaded once' : 'no reload'}, nothing connected to it)`, !lines.length, lines.map((l) => l.slice(0, 200)))
  console.log(`PRELOAD ${reload ? 'reload' : 'no-reload'} ${defaultNetwork ? 'default-network' : 'walk-network'} ${lines.length ? 'CRASHED' : 'stayed-up'} ${seen ?? ''}`)
  await finish([app])
}

// The torrent engine's process is made to crash (the debugger's own "crash this page"); downloads are then asked for while it
// is away, from the release list as a viewer does ("Download (torrent)"). Each must be in the new engine, the engine must
// come back by itself, and the app must not be left saying "Torrent engine unavailable".
// `--direct`: the call under the release list instead (window.torrent.stage), which skips the app's own keeping of asks.
// `--busy`: every core is kept busy from the crash on, so the reconnect needs several tries: the case in which, on 2026-11-10,
// what was asked in the gap never arrived and the app gave up after five tries.
// `--probe-build <dir>`: another build (the one from before the fix) instead of this checkout's.
points.pgap = async () => {
  const busy = process.argv.includes('--busy')
  const direct = process.argv.includes('--direct')
  const buildDir = arg('--probe-build') ? resolve(arg('--probe-build')) : null
  const ids = ['many01', 'many02', 'many03', 'many04', 'many05', 'many06']
  const { app, swarm } = await setup('pgap', { only: ids, buildDir })
  const rel = ids.map((id) => swarm.releases[id])
  const stage = (r) => app.evaluate(`window.torrent.stage(${JSON.stringify(`${swarm.stubUrl}/t/${r.id}.torrent`)}, ${JSON.stringify(r.infoHash)}, undefined, [1])`)
  const up = () => app.worker('!!globalThis.client && !globalThis.client.destroyed').catch(() => false)
  await stage(rel[0])
  await until(() => tor(app, rel[0]), 'the engine has the first one (before the crash)', 30_000)

  const burners = []
  const stopBurners = () => { for (const b of burners.splice(0)) stopTree(b) }
  closers.push(async () => stopBurners())
  if (busy) {
    const { spawn } = await import('node:child_process')
    const { cpus } = await import('node:os')
    for (let i = 0; i < cpus().length; i++) burners.push(spawn(process.execPath, ['-e', 'const end = Date.now() + 150000; while (Date.now() < end) {}'], { stdio: 'ignore' }))
    await sleep(1500)
  }
  await app.crashWorker()
  const t0 = Date.now()
  const asked = []
  for (const r of rel.slice(1)) {
    const atMs = Date.now() - t0
    const done = direct
      ? await stage(r).then(() => true).catch(() => false)
      : await queueFromList(app, 1, r, { seen: false }).then(() => true).catch((e) => { note(`could not queue ${r.name} from the list: ${String(e.message).slice(0, 120)}`); return false })
    if (done) asked.push({ name: r.name, hash: r.infoHash, atMs })
    await sleep(direct ? (busy ? 5000 : 800) : 500)
  }
  let backMs = null
  for (; Date.now() - t0 < 240_000; await sleep(500)) if (await up()) { backMs = Date.now() - t0; break }
  stopBurners()
  const arrived = []
  for (const a of asked) {
    const got = await until(async () => (await engine(app).catch(() => [])).some((t) => t.hash === a.hash), `${a.name} is in the engine`, 40_000).catch(() => false)
    if (got) arrived.push(a)
  }
  await sleep(2000)
  const toasts = await app.toasts().catch(() => [])
  const missing = asked.filter((a) => !arrived.includes(a))
  note(`the engine was back ${backMs === null ? 'never (240 s)' : `after ${(backMs / 1000).toFixed(1)} s`}; asked at ${asked.map((a) => (a.atMs / 1000).toFixed(1)).join(', ')} s after the crash; toasts ${JSON.stringify(toasts)}`)
  check('the engine came back by itself', backMs !== null)
  check('every download asked for while the engine was away reached it', asked.length > 0 && !missing.length, missing.map((a) => `${a.name} (asked ${(a.atMs / 1000).toFixed(1)} s after the crash)`))
  const last = toasts.at(-1) || ''
  check('the app is not left saying the downloader is not ready', !ENGINE_AWAY_SAID.test(JSON.stringify(last)), [JSON.stringify(last)])
  console.log(`PGAP ${buildDir ? 'probe-build' : 'this-build'} ${busy ? 'busy' : 'quiet'} ${direct ? 'direct' : 'list'} back=${backMs === null ? 'never' : Math.round(backMs / 100) / 10 + 's'} asked=${asked.length} arrived=${arrived.length} unavailable-toast=${toasts.some((t) => /unavailable/i.test(JSON.stringify(t)))}`)
  await finish([app])
}

// A setting changed in Settings: how soon it is in the stored settings, and whether one changed a second before the app is closed
// is still there at the next start. (The store wrote the first change of a session 10 s late and nothing wrote it at quit:
// measured 9.9 s on 2026-11-10, and an app closed 7 s after the change started without it.)
points.psettings = async () => {
  const { app, dir } = await setup('psettings', { only: ['single1'] })
  await clientSettings(app)
  const sessionAge = Math.round(await app.evaluate('performance.now()') / 1000)
  const setAt = Date.now()
  await setNumber(app, 'Seeding Limit', 5)
  let storedAfter = null
  for (const t0 = Date.now(); Date.now() - t0 < 20_000 && storedAfter === null; await sleep(100)) if ((await storedSetting(app, 'seedingLimit')) === 5) storedAfter = Date.now() - setAt
  note(`Seeding Limit set to 5 in a session ${sessionAge} s old: in the stored settings after ${storedAfter ?? 'more than 20 000'} ms (from just before the number was typed)`)
  check('a setting changed in Settings is in the stored settings within 3 s', storedAfter !== null && storedAfter < 3000 + 1500, storedAfter)
  await setNumber(app, 'Seeding Limit', 7)
  await sleep(1000)
  note(`quit one second after setting it to 7: ${JSON.stringify(await app.quit())}`)
  const again = await startApp({ profileDir: dir, settings: null, workerDebug: false })
  const kept = await storedSetting(again, 'seedingLimit')
  check('a setting changed one second before the app was closed is there at the next start', kept === 7, kept)
  console.log(`PSETTINGS stored-after=${storedAfter ?? 'never'}ms kept-after-quit=${kept}`)
  await finish([again])
}

// The show page while ani.zip (the outside episode data) does not answer: its requests are held for 40 s. The episodes must
// still be listed (from AniList's own count) and the release list of episode 1 must open. Twice on 2026-11-10, on a busy PC,
// "the show page lists no episode 1": the list waited for ani.zip with no limit.
points.pepisodes = async () => {
  const HOLD_MS = 40_000
  const { app } = await setup('pepisodes', { only: ['single1'] })
  let held = 0
  app.cdp.on((m) => {
    if (m.method !== 'Fetch.requestPaused') return
    held++
    setTimeout(() => { app.cdp.send('Fetch.continueRequest', { requestId: m.params.requestId }).catch(() => {}) }, HOLD_MS)
  })
  await app.cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*api.ani.zip*' }] })
  const t0 = Date.now()
  let failure = null
  await releaseList(app, 1).catch((e) => { failure = String(e.message) })
  const seconds = Math.round((Date.now() - t0) / 100) / 10
  const rows = await app.evaluate(`[...document.querySelectorAll('.title')].filter((x) => /^\\d+\\. /.test(x.textContent.trim()) && x.getBoundingClientRect().width > 0).length`).catch(() => null)
  note(`ani.zip held for ${HOLD_MS / 1000} s (${held} request(s) held): from Search to the release list of episode 1 in ${seconds} s${failure ? `, stopped: ${failure}` : ''}; episode rows on the page behind: ${rows}`)
  check('the show page lists its episodes and episode 1 opens while ani.zip does not answer', !failure && held > 0, failure || (held ? '' : 'no ani.zip request was seen: nothing was held'))
  console.log(`PEPISODES held=${held} ${failure ? 'FAILED' : 'listed'} seconds=${seconds}`)
  await app.cdp.send('Fetch.disable').catch(() => {})
  await finish([app])
}

// A search result pressed many times in one start: how often a press opens nothing, and what lay under the pointer then.
// Two kinds of press, in turn: "moved" = the pointer goes to the result and presses (a viewer who moves and clicks);
// "resting" = the pointer already rests on the result while the results are drawn again, then presses without moving.
//   node scripts/engine-walk.mjs ppress [--presses 15]
points.ppress = async () => {
  const at = process.argv.indexOf('--presses')
  const PRESSES = at > 0 ? Number(process.argv[at + 1]) || 15 : 15
  const cpu0 = cpuNow()
  const { app } = await setup('ppress', { only: ['single1'] })
  const titleSeen = `[...document.querySelectorAll('.title')].some((e) => e.textContent.trim() === ${JSON.stringify(SHOW)} && e.getBoundingClientRect().width > 0)`
  const titleAt = `(() => { const e = [...document.querySelectorAll('.title')].find((x) => x.textContent.trim() === ${JSON.stringify(SHOW)} && x.getBoundingClientRect().width > 0); if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) } })()`
  const pageOpen = `!!document.querySelector('.modal.modal-full.show')`
  const underAt = (p) => `(() => { const e = document.elementFromPoint(${p.x}, ${p.y}); if (!e) return null
    const c = (x) => x ? x.tagName.toLowerCase() + (typeof x.className === 'string' && x.className.trim() ? '.' + x.className.trim().split(' ').filter(Boolean).slice(0, 4).join('.') : '') : null
    const card = e.closest('.small-card-ct, .full-card-ct, .episode-card')
    return { el: c(e), card: c(card), cardTitle: card?.querySelector('.title')?.textContent.trim() || null, toast: !!e.closest('[data-sonner-toast], [data-sonner-toaster]'), modal: c(e.closest('.modal')), cards: document.querySelectorAll('.small-card-ct, .full-card-ct').length } })()`
  const still = async () => {
    let spot = await app.evaluate(titleAt)
    for (let i = 0; i < 20; i++) {
      await sleep(250)
      const now = await app.evaluate(titleAt)
      if (now && spot && now.x === spot.x && now.y === spot.y) return now
      spot = now
    }
    return spot
  }
  const tally = { moved: { opened: 0, dead: 0 }, resting: { opened: 0, dead: 0 } }
  const times = []
  for (let n = 1; n <= PRESSES; n++) {
    const kind = n % 2 ? 'moved' : 'resting'
    await app.key('Escape'); await sleep(300)
    await app.key('Escape'); await sleep(300)
    await showInSearch(app)
    let spot = await still()
    if (!spot) throw new Error(`"${SHOW}" is not among the Search results (press ${n})`)
    if (kind === 'resting') {
      // The pointer rests on the result; the results are drawn again under it (the title typed again, keys only); then the press, no move.
      await app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y })
      await sleep(500)
      await app.evaluate(`(() => { for (const i of document.querySelectorAll('input[type=search]')) { const r = i.getBoundingClientRect(); if (r.width < 20 || r.top < 0 || r.top > 300) continue; i.focus(); i.select(); return true } return false })()`)
      await app.type(SHOW.slice(0, -1))
      await sleep(900)
      await app.type(SHOW.slice(-1))
      if ((await app.waitFor(titleSeen, 80_000)) == null) throw new Error(`Search lost "${SHOW}" after it was typed again (press ${n})`)
      spot = await still()
      if (!spot) throw new Error(`"${SHOW}" is not among the Search results after typing again (press ${n})`)
    }
    const before = await app.evaluate(underAt(spot)).catch(() => null)
    const t0 = Date.now()
    if (kind === 'moved') await app.clickAt(spot.x, spot.y)
    else {
      await app.cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: spot.x, y: spot.y, button: 'left', clickCount: 1 })
      await app.cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: spot.x, y: spot.y, button: 'left', clickCount: 1 })
    }
    const open = (await app.waitFor(pageOpen, 8000)) != null
    const ms = Date.now() - t0
    if (open) { tally[kind].opened++; times.push(ms) } else {
      tally[kind].dead++
      const after = await app.evaluate(underAt(spot)).catch(() => null)
      await app.shot(`ppress-dead-${n}`).catch(() => {})
      note(`press ${n} (${kind}) opened nothing in 8 s: under the pointer before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`)
      // The same spot pressed once more, moved: does a second press open it?
      await app.clickAt(spot.x, spot.y)
      const second = (await app.waitFor(pageOpen, 8000)) != null
      note(`press ${n}: a second press ${second ? 'opened the page' : 'opened nothing either'}`)
    }
    log(`  press ${n} ${kind}: ${open ? `page in ${ms} ms` : 'NOTHING'} (under the pointer: ${before?.el}, card "${before?.cardTitle}", toast ${before?.toast})`)
  }
  const dead = tally.moved.dead + tally.resting.dead
  times.sort((a, b) => a - b)
  note(`${PRESSES} presses on "${SHOW}" in Search: moved ${JSON.stringify(tally.moved)}, resting ${JSON.stringify(tally.resting)}; page open in ${times[0] ?? '-'} to ${times[times.length - 1] ?? '-'} ms`)
  check('every press on a Search result opens the show page', dead === 0, dead ? `${dead} of ${PRESSES} opened nothing` : '')
  console.log(`PPRESS presses=${PRESSES} dead=${dead} moved=${JSON.stringify(tally.moved)} resting=${JSON.stringify(tally.resting)} machineLoad=${loadSince(cpu0)}%`)
  await finish([app])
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
    if ((await app.toasts()).some((text) => CRASH_SAID.test(text))) break
  }
  const toasts = await app.toasts()
  const t = await tor(app, S).catch(() => null)
  note(`after ${Math.round((Date.now() - t0) / 1000)} s: ${t ? fetched(t) : 'no'} bytes, peer kinds seen ${JSON.stringify([...kinds])}, toasts ${JSON.stringify(toasts)}`)
  check('the torrent worker did not crash', !toasts.some((text) => CRASH_SAID.test(text)), toasts)
  await openDrawer(app)
  await cardMenu(app, S, 'Delete the file').catch(() => {})
  await sleep(4000)
  await finish([app])
}

/** Point 4's steps for one release. */
/** A setting as the app has it stored (its settings record in the profile), read from the window. */
const storedSetting = (app, key) => app.evaluate(`new Promise((resolve) => { const open = indexedDB.open('default'); open.onerror = () => resolve('no store'); open.onsuccess = () => { const db = open.result
  if (!db.objectStoreNames.contains('general')) { db.close(); return resolve('no store') }
  const get = db.transaction('general').objectStore('general').get('settings'); get.onsuccess = () => { db.close(); resolve(get.result?.value?.[${JSON.stringify(key)}] ?? null) }; get.onerror = () => { db.close(); resolve('unreadable') } } })`)

/** How many pieces a download's saved entry says it holds (`shiru-cache/<hash>`, its `_bitfield`), and when it was written. */
function savedPieces (downloads, release) {
  try {
    const path = join(downloads, 'shiru-cache', release.infoHash)
    const data = readFileSync(path)
    const head = /^d9:_bitfield(\d+):/.exec(data.subarray(0, 40).toString('latin1'))
    if (!head) return { pieces: null, writtenSecondsAgo: Math.round((Date.now() - statSync(path).mtimeMs) / 1000) }
    let pieces = 0
    for (const byte of data.subarray(head[0].length, head[0].length + Number(head[1]))) for (let bit = byte; bit; bit >>= 1) pieces += bit & 1
    return { pieces, writtenSecondsAgo: Math.round((Date.now() - statSync(path).mtimeMs) / 1000) }
  } catch (e) { return { pieces: null, error: e.code || e.message } }
}
/** How many pieces the engine holds of a loaded download. */
const heldPieces = async (app, release) => JSON.parse(await app.worker(`JSON.stringify((() => { const t = globalThis.client.torrents.find((t) => t.infoHash === '${release.infoHash}'); if (!t?.bitfield) return null; let n = 0; for (let i = 0; i < t.pieces.length; i++) if (t.bitfield.get(i)) n++; return n })())`))

async function pauseQuitResume (app, swarm, dir, downloads, release, { pauseAt, shots, publicSwarm = false }) {
  await queueFromList(app, 1, release)
  await until(async () => fetched(await tor(app, release) || { files: [] }) > pauseAt, `${release.name} has downloaded ${pauseAt} bytes`, 240_000, 150)
  await openDrawer(app)
  if (!publicSwarm) {
    // Each tracker hears of a new download once (it was twice: a second tracker client only read the seeder counts).
    const starts = { own: swarm.fromApp(release, { tracker: 'own', event: 'start' }).length, settings: swarm.fromApp(release, { tracker: 'settings', event: 'start' }).length }
    check('added: its own tracker and the one from Settings each heard it start once', starts.own === 1 && starts.settings === 1, starts)
  }
  const pausedAt = Date.now()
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
  // The engine saves what a download holds every 5 s while that changes; 7 s into the pause the saved entry holds it all.
  const held = await heldPieces(app, release)
  const savedPaused = savedPieces(downloads, release)
  check('paused: every piece it holds is in its saved entry 7 s later', savedPaused.pieces !== null && savedPaused.pieces >= held, { held, saved: savedPaused })
  await shot(app, `${shots}a-paused`)
  if (!publicSwarm) {
    // The trackers ask for an announce every 15 s: over 35 s a download that still announced would be heard twice more.
    await sleep(Math.max(0, 35_000 - (Date.now() - pausedAt)))
    // (A regular announce can fall in the second between this walk opening the row's menu and the pause itself: what counts is
    // that each tracker is told it stopped and hears nothing after that.)
    const since = swarm.fromApp(release, { since: pausedAt }).map((h) => `${h.tracker}:${h.event}`)
    const firstStop = since.findIndex((e) => /:stop$/.test(e))
    check('paused: it tells its trackers it stopped and announces nothing more (35 s)', firstStop >= 0 && since.slice(firstStop).every((e) => /:stop$/.test(e)) && since.slice(0, firstStop).every((e) => /:update$/.test(e)), since)
  }
  const diskBefore = sizesOf(downloads, release)
  result.toasts.push(...await app.toasts())
  const savedBeforeQuit = savedPieces(downloads, release)
  const quit = await app.quit()
  check('the app asks "Minimize or Exit?" and exits by itself after Exit', quit.asked && quit.gone, quit)
  note(`pieces: the engine held ${held}; its saved entry held ${savedPaused.pieces} 7 s into the pause, ${savedBeforeQuit.pieces} before the quit (written ${savedBeforeQuit.writtenSecondsAgo} s earlier), ${savedPieces(downloads, release).pieces} after the quit`)

  const restartedAt = Date.now()
  const again = await startApp({ profileDir: dir, settings: null })
  await sleep(3000)
  await openDrawer(again)
  const row = await until(() => card(again, release), 'the row is there after the restart', 20_000)
  await sleep(5500)
  t = await tor(again, release)
  const after = t ? fetched(t) : null
  check('after the restart the row is there and reads Paused', /Paused/.test(await card(again, release) || ''), await card(again, release))
  const heldAfter = t ? await heldPieces(again, release) : null
  check('it kept every whole piece it had (pieces still arriving when it was paused are not kept)', t && heldAfter >= held && after > 0, { piecesBefore: held, piecesAfter: heldAfter, bytesBefore: before, bytesAfter: after, pieceLength: t?.pieceLength })
  await sleep(4000)
  check('and fetches nothing until resumed', fetched(await tor(again, release)) === after)
  const asks = JSON.parse(await again.worker(`JSON.stringify(globalThis.client.torrents.find((t) => t.infoHash === '${release.infoHash}')?.announce || [])`))
  note(`trackers it has after the restart: ${JSON.stringify(asks)}`)
  if (publicSwarm) check('after the restart it has the release\'s own trackers again, beside the list from Settings', asks.some((url) => /explodie|btorrent|fastcast|leechers-paradise|empire-js/.test(url)) && asks.some((url) => /opentrackr|stealth\.si/.test(url)), asks)
  else {
    check('after the restart it has the release\'s own tracker again, beside the one from Settings', asks.includes(swarm.announce) && asks.includes(swarm.settingsAnnounce), asks)
    // Still paused: 20 s more with no announce (what it said while loading is noted).
    const quietFrom = Date.now()
    await sleep(20_000)
    note(`heard from it since the restart, while paused: ${JSON.stringify(swarm.fromApp(release, { since: restartedAt }).map((h) => `${h.tracker}:${h.event}@${Math.round((h.at - restartedAt) / 1000)}s`))}`)
    check('after the restart, paused: no announce in 20 s', swarm.fromApp(release, { since: quietFrom }).length === 0, swarm.fromApp(release, { since: quietFrom }).map((h) => `${h.tracker}:${h.event}`))
  }
  note(`on disk before the quit ${JSON.stringify(diskBefore)}, after the restart ${JSON.stringify(sizesOf(downloads, release))}`)
  await shot(again, `${shots}b-after-restart-paused`)
  const resumedAt = Date.now()
  const offered2 = await cardMenu(again, release, 'Resume')
  note(`row menu after the restart: ${JSON.stringify(offered2)} (first row text: ${row})`)
  let least = Infinity
  await until(async () => { const now = fetched(await tor(again, release)); least = Math.min(least, now); return now > after + 4 * PIECE }, 'Resume downloads more', publicSwarm ? 180_000 : 60_000, 200)
  check('Resume continues from the bytes it had (the count never fell back)', least >= after, { after, least })
  if (!publicSwarm) {
    const said = swarm.fromApp(release, { since: resumedAt }).map((h) => `${h.tracker}:${h.event}`)
    check('Resume: it announces itself again, to its own tracker too (the seeder is only there)', said.includes('own:start'), said)
  }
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
    check('it finishes and reads 100% Seeding', /100% \| (Sharing|Seeding)/.test(await card(again, release) || ''), await card(again, release))
    check('the file on disk is the release, byte for byte', readFileSync(join(downloads, release.name)).equals(readFileSync(release.source)))
  } else {
    // Enough seen: take it off the disk again.
    await cardMenu(again, release, 'Delete the file')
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
  const minutes = Number(arg('--minutes', 15))
  const guard = setTimeout(() => { console.log(`${mode}: took over ${minutes} minutes`); process.exit(3) }, minutes * 60_000)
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
        console.log(`  the engine's side of its link to the window: ${await app.worker('JSON.stringify({ client: !!globalThis.client, destroyed: !!globalThis.client?.destroyed, connectedToTheWindow: typeof globalThis.client?.message === "function" })').catch((e) => e.message)}`)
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
